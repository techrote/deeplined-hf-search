# Revision-specific model intelligence

Deeplined's model-intelligence module turns acquired Hub metadata into a bounded, inspectable research report. It does not execute model code, load weights, run a tokenizer, render a model card, or measure inference performance. The output separates reported metadata, explicit derivations, conflicts, and missing evidence.

The main application owns network acquisition and renders this module's data as text. The existing four-level discovery tree remains separate; richer research reports do not expand every search result into a large retained model object.

## Public interface

`src/intelligence.js` is dependency-free. It exports `DeeplinedIntelligence` in the browser and the same API through CommonJS for Node tests:

```js
const report = DeeplinedIntelligence.analyzeModel({
  model: fullHubModelResponse,
  config: parsedConfigJson,
  tokenizerConfig: parsedTokenizerConfigJson,
  generationConfig: parsedGenerationConfigJson,
  adapterConfig: parsedAdapterConfigJson,
  files: pinnedTreeEntries,
  revision: resolvedModelSha,
  acquiredAt: acquisitionTimestamp,
  acquisition: {
    model: { status: "ok", revision: resolvedModelSha, url: modelApiUrl },
    config: { status: "ok", revision: resolvedModelSha, url: configUrl },
    tree: { status: "ok", revision: resolvedModelSha, pages: 1 },
    manifestComplete: true
  }
});
```

Every optional object can be missing. Missing numerical values remain `null`; they do not become zero. Analysis is deterministic for the supplied input and does not mutate it. It does not generate a timestamp when one was not supplied.

A matching 40-hex model API SHA qualifies a revision only when identifiers and supplied source revisions agree. A caller-supplied SHA without a matching API SHA does not establish qualification. A source explicitly marked unavailable, failed, cancelled, skipped, or missing does not contribute an accompanying payload. An optional source at a different revision is excluded and invalidates consistency. Synthetic fixtures retain their deterministic snapshot identity but set `pinned: false`, suppress evidence URLs, and preserve an explicit fixture label.

The report is research evidence, not an authenticity signature. Importing JSON does not prove that a network request occurred or that its publisher's statements are correct. The application labels imports and retains their origin.

## Report schema

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Currently 1; unsupported versions must not be silently interpreted. |
| `id`, `revision`, `pinned`, `acquiredAt` | Exact case-sensitive repository identity, observed SHA, source consistency, and supplied timestamp. |
| `architecture` | Declared type/classes, scoped text-backbone dimensions, attention classification, cache-layout class, custom-code and multimodal indicators. |
| `parameters` | Total parameter evidence and its counting basis, active MoE count, stored tensor elements, dtype, adapter scope, and separate adapter parameter count. |
| `context` | Declared model length, separate tokenizer length, RoPE configuration, sliding-window metadata, and generation limits. |
| `tokenizer` | Tokenizer class, configured vocabulary size, template presence/names, token strings/IDs, and generation token-ID overrides. |
| `quantization` | Declared method/bit count, filename-derived candidates, and format/method families. |
| `files` | Bounded manifest entries, weight candidates, known bytes, traversal completeness, and content identities when supplied. |
| `lineage` | Publisher-declared parent relationships, new-version pointer, and locally observed revisions. |
| `evidence` | Per-field status, source/path, bounded value, explanation, revision and safe evidence URL. |
| `warnings` | Consequences of missing or conflicting evidence and unsupported interpretations. |
| `completeness` | Availability of thirteen selected research fields, with separate missing/conflicting/inferred lists. |
| `fixture` | Explicit offline fixture descriptor, or null. |
| `libraryName`, `pipelineTag`, `license` | Reported metadata, without compatibility or legal approval. |

Completeness is not a model-quality score, deployment probability, trust score, or global ranking. A report can have many available fields and still have an unsupported runtime or an incomplete weight set. A reported value is not independently verified; an inferred value additionally depends on a documented interpretation.

Each evidence item has this shape:

```json
{
  "field": "architecture.headDim",
  "status": "inferred",
  "source": "config.json",
  "path": "hidden_size / num_attention_heads",
  "value": 128,
  "note": "Conventional attention projection assumption for the declared model family.",
  "revision": null,
  "url": null
}
```

The example is illustrative. Real reports attach their observed SHA and constructed HTTPS evidence URL when qualified. Conflicting aliases remain visible as multiple `conflicting` evidence items; the direct field stays unavailable.

## Architecture and cache boundaries

Reported model type and architecture classes come from configuration, or an available Hub GGUF summary. Repository names are not architecture evidence. A nested `text_config` is scoped explicitly; vision/audio/projector components are not assumed to disappear because text dimensions are available.

The module distinguishes decoder-only, encoder-only, encoder–decoder, state-space, hybrid, and unknown models. Attention classification distinguishes MHA, GQA, MQA, MLA, hybrid, none, and unknown. The deployment module must also inspect `kvCacheKind`; a model may have familiar-looking head counts and still require a different cache representation.

Explicit key/value head counts take precedence. Known MHA schema defaults are labelled as inferences. Missing KV heads in a potentially grouped-query family remain unknown. Explicit head dimensions are kept independently of hidden size. The division `hidden_size / num_attention_heads` is allowed only for a narrower set of conventional projection families and only when it divides integrally.

This restriction matters for [Gemma2](https://huggingface.co/docs/transformers/model_doc/gemma2) and [Qwen3](https://huggingface.co/docs/transformers/model_doc/qwen3): their configuration schemas expose an independent `head_dim`. A missing value is not replaced with a potentially incorrect hidden-size quotient.

MLA fields, mixed layer types, and per-layer overrides prevent a uniform conventional cache interpretation. The [Transformers heterogeneous-configuration documentation](https://huggingface.co/docs/transformers/main/en/heterogeneous_configurations) explains why a global head count can be wrong for individual layers. Custom `auto_map` declarations remain metadata; Deeplined never imports the referenced Python modules.

## Parameter counts and quantization

A model's advertised name is not a parameter count. An active-expert count is not the total weight population. A quantized safetensors element count can represent packed integers, scales, zero points, or other state, so it is retained separately from the original model count.

For uncompressed tensor evidence, a safe reported total or a complete valid dtype-element sum can supply a **stored-tensor proxy** when no explicit model parameter count is available. The numerical value remains in `parameters.total` and `parameters.storedTensorElements`, while `parameters.totalBasis` is `"stored-tensor-proxy"` and `parameters.totalIsProxy` is `true`. Its parameter-total evidence is labelled `inferred`, and a prominent warning explains that buffers and shared tensors can make it differ from unique model or trainable parameter counts. Primary summaries and deployment assumptions must retain this qualification.

Explicit GGUF or configuration parameter totals instead use `totalBasis: "reported-parameter-count"` and `totalIsProxy: false`; they remain publisher-reported values, not independently verified counts. Both fields are `null` when the total is unavailable. A different serialized tensor count does not automatically contradict an explicit model count: each is retained under its own counting basis. Conflicting declarations within one basis remain unavailable. Invalid or truncated dtype counts are never silently dropped and summed into a smaller total. For configured quantization or integer-packed storage, the original count requires separate explicit metadata. This follows the distinction between stored tensor shapes/types and model semantics in the [safetensors format](https://huggingface.co/docs/safetensors/index#format).

The live acquisition of `openai-community/gpt2` at [`607a30d783dfa663caf39e06633721c8d4cfcd7e`](https://huggingface.co/api/models/openai-community/gpt2/revision/607a30d783dfa663caf39e06633721c8d4cfcd7e?blobs=true) reported 137,022,720 F32 tensor elements. Deeplined preserves that source value as a proxy. It does not replace it with a familiar published parameter count or subtract presumed buffers. [Legacy Transformers GPT-2 source](https://huggingface.co/transformers/v2.5.0/_modules/transformers/modeling_gpt2.html) demonstrates that float attention-mask buffers can be serialized, but the workstation does not inspect pinned tensor headers or execute a model to establish which stored tensors are unique parameters.

Adapters have their own scope. An adapter's small tensor total does not establish a complete deployment size; required base-model weights remain separate. No parent parameter count, tokenizer, benchmark, context limit, or license is inherited automatically.

Quantization method and bit aliases are conflict-aware. Filename labels such as Q4_K_M or IQ3_XS provide nominal classes, not exact effective bits per parameter. Mixed tensor types, block metadata, alignment and runtime conversion can change resident memory. The [GGUF specification](https://github.com/ggml-org/ggml/blob/master/docs/gguf.md) defines naming and split-file conventions; the workstation does not parse tensor headers or certify their contents from a filename.

## Weight candidates and manifest completeness

`files.entries` contains validated paths, optional byte sizes, format/role, and supplied LFS SHA-256 or Git object IDs. Duplicate paths with conflicting sizes or identities are marked unavailable rather than overwritten.

`files.variants` groups conventional split sequences into candidates:

```js
{
  id: "gguf:Example-Q4_K_M-*-of-00002.gguf",
  label: "Example-Q4_K_M-*-of-00002.gguf",
  format: "gguf",
  quantization: "Q4_K_M",
  bits: 4,
  files: ["Example-Q4_K_M-00001-of-00002.gguf",
          "Example-Q4_K_M-00002-of-00002.gguf"],
  bytes: 4800000000,
  knownBytes: 4800000000,
  complete: true,
  role: "model",
  expectedShards: 2,
  presentShards: 2,
  evidenceStatus: "filename-inferred",
  notes: []
}
```

The example is synthetic. Candidate `complete` describes the observed weight grouping, not all files required by a runtime. It is false for missing/invalid split sequences or empty/conflicting weight artifacts, and can be null where a standalone file's role/completeness is not established. Missing sizes make `bytes` null. `knownBytes` is only a lower bound when information is incomplete.

Alternate GGUF encodings, safetensors versus PyTorch copies, adapters, projectors and unknown components remain separate. Repository-wide known bytes are never substituted for a selected model's resident weights. Training-state files such as optimizer data are excluded from model candidates. Arbitrary nested component names are not assumed to be a complete model.

Manifest traversal completeness is a separate field supplied by the acquisition layer. The analyzer caps input at 20,000 distinct files; truncation cannot preserve a complete-manifest claim. Live acquisition uses a smaller bounded traversal.

## Tokenizer and context interpretation

Model context, tokenizer limits and generation defaults are separate quantities. Generation `max_length` and `max_new_tokens` do not establish the model's architectural context. A tokenizer's extremely large missing-limit sentinel is excluded; the official [tokenizer API documentation](https://huggingface.co/docs/transformers/main_classes/tokenizer) describes the default sentinel.

RoPE scaling is retained without multiplying its factor into `max_position_embeddings`. The configured value may already reflect scaling, and usable quality depends on training and runtime behavior. Sliding-window declarations do not automatically reduce the memory estimate.

Chat templates are represented by presence, names and character count. They are not evaluated. Unsupported or malformed template representations remain unknown. Configured special token IDs preserve zero and list-valued EOS IDs; generation-specific overrides are shown separately. Vocabulary size is reported as configuration metadata and may differ from tokenizer entries plus added tokens.

## Declared relationships and observed revisions

The [Hub model-card schema](https://huggingface.co/docs/hub/model-cards) supports single or multiple base models, relation types and new-version pointers. Deeplined preserves those declarations, exact identifier casing, and any explicitly supplied parent revision. Missing relation types remain unknown. Self-cycles and invalid identifiers are excluded. Conflicting card and adapter declarations are surfaced.

`compareSnapshots(previous, next)` accepts two schema-1 reports for the exact same model ID and returns:

```js
{
  id, fromRevision, toRevision,
  changes: [{ field, before, after }],
  files: {
    added: [path],
    removed: [path],
    resized: [{ path, before, after }],
    contentChanged: [path]
  },
  ancestryVerified: false,
  note
}
```

Changed content IDs are detected even when file sizes are equal. Equal size alone is not proof of equal bytes. Partial manifests can create apparent additions or removals. Locally observed snapshots do not constitute a complete commit history or establish ancestry. The module does not manufacture intermediate revisions.

## Fixtures and verification

`fixtures/metadata/index.json` contains fourteen reproducible raw-input fixtures. Every model identity, revision and numerical model/file value in this bundle is fictional. Documentation URLs are real primary references. No benchmark scores are supplied.

The cases cover dense GQA, conventional MHA, multiple GGUF choices, MoE, packed AWQ, latent attention, heterogeneous layers, an adapter, encoder–decoder configuration, missing/custom metadata, missing shards, conflicting metadata, a second observed revision, and hostile-looking text. The second Orchid fixture shares the first fixture's model ID while changing its revision and context, so revision comparison is observable without network access.

Run:

```sh
node --test tests/intelligence-test.cjs
```

The suite checks schema interpretation, numerical distinctions, unsupported cache layouts, revision/identity consistency, conflicting evidence, packed tensors, adapters, content hashes, filename safety, tokenizer sentinels, template nonexecution, immutable inputs, prototype-shaped metadata, bounded counts, and fixture labelling. It runs the same module in CommonJS and browser-global modes.

Captured public acquisitions can also be replayed from their exact raw inputs without contacting the Hub. See [offline observed-metadata replay](metadata-replay.md) for the artifact contract, source-commit and analyzer-hash checks, field-level comparison, and the explicitly excluded benchmark/deployment wrappers.

The module intentionally does not manufacture evaluation results. The application continues to use its separate benchmark extractor and exact evaluation-context keys. Model metadata availability and hardware estimates must not be used as substitutes for benchmark evidence.
