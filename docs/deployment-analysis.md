# Hardware and deployment research

Deeplined estimates memory under explicit assumptions. It does not load a model, probe local hardware, install a runtime, promise successful execution, or predict throughput. The application reports the capacity calculation and software compatibility separately. A positive capacity result means only **within the assumed memory budget**.

The implementation is the dependency-free `src/deployment.js` module. The build embeds the same source in the standalone evaluator. It exposes `DeeplinedDeployment` in browsers and `module.exports` under Node.

## Start with a model snapshot

Acquire a model's metadata and choose one weight variant. Review its revision, evidence completeness, total parameters, architecture, tokenizer and context limit. Then select a hardware profile and adjust the planning assumptions.

**Auto weight precision** uses available metadata or one complete selected artifact as a proxy. It never silently invents a 16-bit dtype. Multiple alternatives, missing evidence, incomplete shards and component-only checkpoints retain an unknown resident-weight estimate. A manual precision is a labelled **what-if scenario**; it does not convert or requantize the downloaded file.

The module consumes an intelligence report, including these fields:

| Field | Meaning |
| --- | --- |
| `parameters.total` | Evidenced total model parameters; an active MoE count cannot substitute |
| `parameters.active` | Optional active-parameter metadata, kept distinct from resident weights |
| `parameters.scope` | Adapter-only evidence prevents a full deployment conclusion |
| `parameters.dtype` | Reported dtype used by automatic full-precision planning |
| `architecture.kind` / `kvCacheKind` | Classifies the cache formula's applicability |
| `numLayers`, `attentionHeads`, `kvHeads`, `headDim` | Dimensions needed for conventional decoder attention |
| `context.maxTokens` | Declared limit to compare with the requested cache length |
| `files.variants` | Separate alternatives and components, each retaining size and shard evidence |

Missing numerical metadata is `null`, not zero. Unclassified attention, MLA, recurrent/hybrid networks, encoder-decoder networks and embedding-only encoders do not receive a conventional autoregressive KV calculation. In particular, plausible-looking head counts are not sufficient to classify an unfamiliar architecture.

## Hardware profiles

| Preset | Independent GPU capacities | Illustrative host RAM | Default reserve |
| --- | --- | --- | --- |
| TITAN RTX | 1 × 24 GiB | 32 GiB | 2 GiB GPU, 8 GiB host |
| One Tesla K80 board | 2 × 12 GiB | 64 GiB | 1 GiB per GPU, 8 GiB host |
| Three Tesla K80 boards | 6 × 12 GiB | 128 GiB | 1 GiB per GPU, 16 GiB host |
| Tesla P40 | 1 × 24 GiB | 64 GiB | 1 GiB GPU, 8 GiB host |
| CPU only | None | 32 or 128 GiB | 8 or 16 GiB host |

Host RAM and reserves are editable planning examples, not observations of the user's computer. GPU count means independent GPU devices, not physical boards. One K80 board contains two GPUs, each with its own 12 GB memory; three boards produce six independent devices. NVIDIA's source specifications label physical capacity in GB. The planner uses nominal 12/24 GiB capacities, with explicit reserves; replace them with measured usable capacity when preparing a real deployment. ECC, display use, driver allocations and other applications may reduce available memory. [NVIDIA TITAN RTX](https://developer.nvidia.com/titan-rtx), [K80 board specification](https://www.nvidia.com/content/dam/en-zz/Solutions/Data-Center/tesla-product-literature/Tesla-K80-BoardSpec-07317-001-v05.pdf), [P40 data sheet](https://www.nvidia.com/content/dam/en-zz/Solutions/Data-Center/tesla-product-literature/184427-Tesla-P40-Datasheet-NV-Final-Letter-Web.pdf).

The three-K80 preset explicitly records a shared ×1 PCIe riser scenario. It does not assume a wider link, usable peer-to-peer transfers, or a particular throughput. Its 72 GiB aggregate physical capacity is never treated as one contiguous allocation. A runtime-specific split and each individual device's budget remain necessary.

In **single GPU** mode, only the selected device receives GPU allocations. In **layer split** mode, the default divides payload equally across devices. The API also accepts an explicit `gpuSplit` vector with one nonnegative share per GPU summing to one. A 4 GiB plus 48 GiB pair can still exceed the smaller GPU's budget even if their total capacity is ample. These shares are research assumptions, not validated layer maps. Real embeddings, indivisible layers, output heads, cache layout and workspaces can create uneven allocations. [Accelerate device mapping](https://huggingface.co/docs/accelerate/main/concept_guides/big_model_inference).

## Memory arithmetic

All internal sizes are bytes; the interface uses GiB, where 1 GiB = 1,073,741,824 bytes. A billion parameters means 1,000,000,000 parameters.

### Weights

The nominal uniform-precision payload is:

`weight bytes = total parameters × bits per parameter ÷ 8`

For precisions below 16 bits, a separate editable percentage allows for packing metadata and mixed precision. The default is 15%; it is an illustrative allowance, not a measured quantization ratio. A custom fractional bit width can explore effective representations. Neither the selected bit width nor the allowance establishes the actual quantizer's residency.

A complete, selected GGUF artifact can provide a more concrete storage proxy. Artifact bytes remain separate from the nominal parameter formula. Different quantizations or alternative safetensors/bin exports are not summed. Partial shards retain `knownArtifactBytes` as a lower bound and cannot establish complete model memory.

Unverified candidate completeness remains `null`, distinct from a known incomplete set. Evidenced parameter count, resident width and KV geometry can still support conditional memory arithmetic, with a visible packaging warning. Unknown packaging does not override that arithmetic status. Known incomplete candidates (`complete: false`), adapters and missing numerical evidence still withhold full-model estimates. Artifact-byte residency proxies always require `complete: true`.

Safetensors API element counts are stored-tensor proxies rather than verified unique or trainable parameter counts. They can include buffers or duplicated/shared serialized tensors. The result exposes `weights.parameterCountBasis` and `weights.parameterCountIsProxy`, keeps a visible warning, and never subtracts hypothetical buffers. A parameter formula applies the scenario's uniform width to that proxy count; mixed stored dtypes and the runtime's handling of buffers can differ. Metadata's explicit reported original count remains a separate basis.

A proxy can differ from runtime residency because of metadata, alignment, tensor repacking, dequantization, duplicate mappings and backend-specific buffers. Transformers GGUF paths can unpack into a dense dtype depending on version, architecture and device. Therefore automatic GGUF residency for Transformers stays unknown until an explicit resident precision is selected. This conservative policy does not assume that every future Transformers backend dequantizes, or that every device retains packed weights. [Transformers 5.17.0 GGUF loader documentation](https://huggingface.co/docs/transformers/v5.17.0/quantization/gguf).

### Conventional decoder KV cache

For a qualified MHA/GQA/MQA decoder:

`KV bytes = 2 × layers × KV heads × head dimension × cached tokens × concurrent sequences × bytes per element`

The factor two accounts for both keys and values. Use the number of KV heads rather than query heads for GQA/MQA. Requested cached tokens include prompt and generated tokens. Concurrent sequences include separate retained caches such as beams; prefix sharing is not credited. The tensor-shape explanation is documented in [Transformers 4.57.1 caching](https://huggingface.co/docs/transformers/v4.57.1/cache_explanation).

For the synthetic 32-layer fixture with 8 KV heads, 128 dimensions per head, 4,096 cached tokens and FP16 KV, the calculation gives 536,870,912 bytes, or 0.5 GiB, for one sequence. Increasing KV heads to 32 gives 2 GiB. Doubling context and using three sequences multiplies either cache by six. These are arithmetic fixtures, not measured model runs.

INT8/INT4 KV options are memory scenarios requiring backend support. An independently editable packing allowance defaults to 10%; actual quantized caches may also retain full-precision residual caches. Sliding-window reuse, prefix deduplication and cache eviction are not credited, so the full requested cache is budgeted. Static/dynamic caches, quantization and offloading have different behavior; consult the selected runtime. [Transformers 4.57.1 cache strategies](https://huggingface.co/docs/transformers/v4.57.1/kv_cache).

Requested context beyond metadata's declared limit remains visibly flagged. Memory fitting does not establish valid RoPE scaling, acceptable output quality, or support for a longer context.

### Runtime and host allocations

The editable runtime allowance is a fixed GiB value plus a percentage of the weight/KV payload for every active compute device and the host. Defaults are 1 GiB and 10%. Idle GPUs receive no workload allowance. This is not a universal formula for prefill peaks.

The GPU offload percentage applies to the assumed weight-byte allocation. KV may follow that share or be placed entirely on GPU/CPU as a separate assumption. CPU KV with GPU weights requires a compatible cache-offload implementation. A retained-host-copy option budgets a full host copy of GPU weights.

One runtime-specific representation change is accounted for explicitly: the documented Transformers LLM.int8 mixed CPU/GPU offload path stores CPU-assigned weights in FP32. When metadata identifies bitsandbytes 8-bit weights, the runtime is Transformers, and the precision scenario is automatic or INT8, the planner uses `original total parameters × CPU share × 4 bytes` for CPU-assigned weights. It assumes the selected weight share is proportional to original parameter count. A real device map can allocate different kinds of modules, and the offload configuration still requires verification. Unknown original parameter counts keep this host estimate unknown. Pure CPU backend scenarios and explicit FP16/FP32 what-if scenarios do not silently inherit this mixed-offload rule. [Transformers 5.17.0 LLM.int8 offload documentation](https://huggingface.co/docs/transformers/v5.17.0/quantization/bitsandbytes#offloading).

The synthetic 8-billion-parameter INT8 fixture at 50% GPU placement, with packing/runtime allowances disabled, assigns 4,000,000,000 weight bytes to the GPU and 16,000,000,000 FP32 weight bytes to CPU RAM. Its allocated weight total is 20,000,000,000 bytes. A retained host copy adds a separate copy of the GPU representation; it does not replace the CPU-assigned FP32 allocation. These are planning calculations, not measurements or an assertion that the named runtime will load a model.

OS/display reserves are subtracted from available capacity; they are not added to model payload. Prefill activations, graph capture, temporary kernels, allocator fragmentation, loading-time staging and other process memory can exceed the stated allowance. The module does not derive disk-offload feasibility.

## Runtime evidence and limits

Compatibility checks are dated **8 December 2026** and link directly to their primary documentation. They are not a live package resolver and can become stale. The result never says a runtime is universally supported; it reports either `needs-verification` or a specific `blocked` requirement.

| Runtime or feature | Check retained by the planner |
| --- | --- |
| llama.cpp | Exact architecture, quantizer, backend and compiled GPU targets need verification; non-GGUF artifacts need a suitable conversion or variant |
| vLLM NVIDIA backend | Current documented requirement is compute capability 7.5 or newer |
| vLLM on Windows | Native Windows is not supported by the referenced documentation; WSL is a separate target |
| vLLM GGUF | The documented path is experimental and requires its plugin/version checks |
| bitsandbytes CUDA | Current NF4/FP4 requirement is CC 6.0+; the LLM.int8 path requires CC 7.5+ |
| Pre-Ampere BF16 | A two-byte storage estimate does not establish native BF16 execution |
| CPU-only runtime | ISA, backend build, architecture and quantizer support remain unqualified |

Sources: [llama.cpp build documentation](https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md), [vLLM GPU requirements](https://docs.vllm.ai/en/latest/getting_started/installation/gpu/), [vLLM GGUF](https://docs.vllm.ai/en/latest/features/quantization/gguf/), [bitsandbytes installation](https://huggingface.co/docs/bitsandbytes/main/installation), [NVIDIA CUDA alternate floating-point Tensor Core requirements](https://docs.nvidia.com/cuda/cuda-programming-guide/05-appendices/cpp-language-extensions.html).

NVIDIA lists K80 as CC 3.7 and P40 as CC 6.1. Its architecture matrix lists CUDA 11.x/R470 as the last toolkit/driver branches for Kepler CC 3.5/3.7, and CUDA 12.x/R580 for Maxwell, Pascal and Volta. Thus memory capacity alone cannot establish compatibility with a modern CUDA wheel. [NVIDIA legacy capabilities](https://developer.nvidia.com/cuda/gpus/legacy), [NVIDIA toolkit/driver matrix](https://docs.nvidia.com/datacenter/tesla/drivers/latest/cuda-toolkit-driver-and-architecture-matrix.html).

## Module API

```js
const plan = DeeplinedDeployment.analyzeDeployment(report, {
  weightPrecision: 'fp16',
  contextTokens: 8192,
  sequences: 1,
  runtime: 'llama.cpp',
  gpuOffloadPercent: 100,
  multiGpuMode: 'single'
}, 'titan-rtx-24');
```

Exported constants include `HARDWARE_PROFILES`, `DEFAULT_OPTIONS`, `WEIGHT_PRECISIONS`, `KV_PRECISIONS`, `RUNTIMES`, `SOURCES` and `GIB`. Consumers should clone immutable presets before editing.

`analyzeDeployment(report, options, hardware)` accepts a preset ID or a custom profile. Custom profiles use `systemRamGiB`, `systemReserveGiB`, `gpuReserveGiB`, `os`, `interconnect`, and `gpus: [{name, memoryGiB, count, computeCapability, architecture}]`. A group may override `reserveGiB`.

The result retains its normalized inputs, model identity/revision, source links, assumptions, warnings and errors. Its main sections are:

| Result | Interpretation |
| --- | --- |
| `status` | `within-assumed-budget`, `over-budget`, `indeterminate` or `invalid-input`; capacity only |
| `weights` | Nominal bytes, selected artifact bytes, estimate basis, hypothetical precision and uncertainty |
| `kv` | Dimensions, formula, requested length, sequences and cache bytes |
| `runtime` | Editable unmeasured allowance |
| `memory.devices` | Separate capacity, reserve, payload and headroom for every GPU |
| `memory.system` | Host RAM budget, including offloaded weights and optional duplicate copies |
| `memory.allocatedWeightBytes` | Sum of all GPU and host weight allocations, including CPU representation changes and retained copies; distinct from the single-representation estimate in `weights.estimatedBytes` |
| `compatibility` | Software gates independent from the memory result |
| `executionTested` / `throughputEstimate` | Always false / null |

Invalid inputs return errors and null estimate sections. Optional properties supplied as JavaScript `undefined` retain their defaults. Numerical input strings, non-finite values, impossible ranges, unsupported option values, missing variant selections, invalid device indices and bad split vectors are never silently accepted. Unknown estimates remain null throughout sums and plots.

`compareProfiles(report, options, profiles?)` returns independent plans for up to 32 profiles. `contextSweep(report, options, hardware, contexts?)` returns up to 128 sorted, unique context points, including whether the requested length exceeds the declared context. Sweep `weightsBytes` uses the complete allocated weight total. Neither function ranks runtime throughput or changes model evidence.

## Reproducibility and checks

Run:

```sh
node --test tests/deployment-test.cjs
```

The synthetic arithmetic fixtures live in `fixtures/deployment/scenarios.json`. They contain no invented real revisions and no benchmark scores. Tests cover independently calculated GQA/MHA/MQA constants, active/total MoE separation, artifact alternatives and missing shards, unknown cache layouts, overflow, K80 device independence, heterogeneous GPU splits, CPU/offload accounting, runtime gates, invalid inputs, reproducible sweeps and caller-data immutability.

The development executor became unavailable during implementation. The source was recovered in a separate V8 isolate and the exact test suite was executed with synchronous test/assertion adapters. After the executor recovered, all four source/test/fixture/documentation files were restored and their Git blob identities verified against the recovered checkpoint. The actual Node v24.22.3 suite subsequently passed all 83 tests, including optional-input integration, FP32 CPU-offload, stored-tensor proxies and unverified candidate-completeness regressions, with no failures or skips. These checks are not a GPU, Windows or runtime-loading qualification; browser integration and repository CI remain separate evidence.
