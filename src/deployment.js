(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeeplinedDeployment = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';

  const GIB = 1073741824;
  const SCHEMA_VERSION = 1;
  const SOURCES = Object.freeze([
    { id: 'titan', title: 'NVIDIA TITAN RTX specifications', url: 'https://developer.nvidia.com/titan-rtx', checked: '2026-12-08' },
    { id: 'k80', title: 'NVIDIA Tesla K80 board specification, January 2015', url: 'https://www.nvidia.com/content/dam/en-zz/Solutions/Data-Center/tesla-product-literature/Tesla-K80-BoardSpec-07317-001-v05.pdf', checked: '2026-12-08' },
    { id: 'p40', title: 'NVIDIA Tesla P40 data sheet, September 2016', url: 'https://www.nvidia.com/content/dam/en-zz/Solutions/Data-Center/tesla-product-literature/184427-Tesla-P40-Datasheet-NV-Final-Letter-Web.pdf', checked: '2026-12-08' },
    { id: 'legacy-cuda', title: 'NVIDIA legacy GPU compute capabilities', url: 'https://developer.nvidia.com/cuda/gpus/legacy', checked: '2026-12-08' },
    { id: 'cuda-matrix', title: 'NVIDIA CUDA toolkit, driver and architecture matrix', url: 'https://docs.nvidia.com/datacenter/tesla/drivers/latest/cuda-toolkit-driver-and-architecture-matrix.html', checked: '2026-12-08' },
    { id: 'cuda-bf16', title: 'NVIDIA CUDA alternate floating-point Tensor Core requirements', url: 'https://docs.nvidia.com/cuda/cuda-programming-guide/05-appendices/cpp-language-extensions.html', checked: '2026-12-08' },
    { id: 'kv-shape', title: 'Transformers 4.57.1: attention cache tensor shape', url: 'https://huggingface.co/docs/transformers/v4.57.1/cache_explanation', checked: '2026-12-08' },
    { id: 'kv-strategies', title: 'Transformers 4.57.1: cache strategies and offloading', url: 'https://huggingface.co/docs/transformers/v4.57.1/kv_cache', checked: '2026-12-08' },
    { id: 'llama-build', title: 'llama.cpp build and backend documentation', url: 'https://github.com/ggml-org/llama.cpp/blob/master/docs/build.md', checked: '2026-12-08' },
    { id: 'vllm-gpu', title: 'vLLM GPU installation requirements', url: 'https://docs.vllm.ai/en/latest/getting_started/installation/gpu/', checked: '2026-12-08' },
    { id: 'vllm-gguf', title: 'vLLM GGUF support', url: 'https://docs.vllm.ai/en/latest/features/quantization/gguf/', checked: '2026-12-08' },
    { id: 'bnb', title: 'bitsandbytes CUDA hardware and feature requirements', url: 'https://huggingface.co/docs/bitsandbytes/main/installation', checked: '2026-12-08' },
    { id: 'bnb-offload', title: 'Transformers 5.17.0 LLM.int8 CPU offload representation', url: 'https://huggingface.co/docs/transformers/v5.17.0/quantization/bitsandbytes#offloading', checked: '2026-12-08' },
    { id: 'transformers-gguf', title: 'Transformers 5.17.0 GGUF loaders and dequantization', url: 'https://huggingface.co/docs/transformers/v5.17.0/quantization/gguf', checked: '2026-12-08' },
    { id: 'accelerate', title: 'Accelerate big model inference and device maps', url: 'https://huggingface.co/docs/accelerate/main/concept_guides/big_model_inference', checked: '2026-12-08' }
  ].map(Object.freeze));

  function deepFreeze(value) {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
    for (const item of Object.values(value)) deepFreeze(item);
    return Object.freeze(value);
  }

  const HARDWARE_PROFILES = deepFreeze([
    { id: 'titan-rtx-24', label: 'TITAN RTX · 24 GiB', systemRamGiB: 32, systemReserveGiB: 8, gpuReserveGiB: 2, os: 'windows', interconnect: 'pcie-x16', gpus: [{ name: 'TITAN RTX', memoryGiB: 24, count: 1, computeCapability: 7.5, architecture: 'turing' }], sourceIds: ['titan', 'cuda-matrix'] },
    { id: 'tesla-k80-2x12', label: 'Tesla K80 board · 2 × 12 GiB', systemRamGiB: 64, systemReserveGiB: 8, gpuReserveGiB: 1, os: 'linux', interconnect: 'pcie-shared', gpus: [{ name: 'Tesla K80 GPU', memoryGiB: 12, count: 2, computeCapability: 3.7, architecture: 'kepler' }], sourceIds: ['k80', 'legacy-cuda', 'cuda-matrix'] },
    { id: 'tesla-k80-6x12', label: 'Three K80 boards · 6 × 12 GiB · shared ×1 riser', systemRamGiB: 128, systemReserveGiB: 16, gpuReserveGiB: 1, os: 'linux', interconnect: 'pcie-x1-shared', gpus: [{ name: 'Tesla K80 GPU', memoryGiB: 12, count: 6, computeCapability: 3.7, architecture: 'kepler' }], sourceIds: ['k80', 'legacy-cuda', 'cuda-matrix'] },
    { id: 'tesla-p40-24', label: 'Tesla P40 · 24 GiB', systemRamGiB: 64, systemReserveGiB: 8, gpuReserveGiB: 1, os: 'linux', interconnect: 'pcie-x16', gpus: [{ name: 'Tesla P40', memoryGiB: 24, count: 1, computeCapability: 6.1, architecture: 'pascal' }], sourceIds: ['p40', 'legacy-cuda', 'cuda-matrix'] },
    { id: 'cpu-32', label: 'CPU only · 32 GiB RAM', systemRamGiB: 32, systemReserveGiB: 8, gpuReserveGiB: 0, os: 'unspecified', interconnect: 'none', gpus: [], sourceIds: [] },
    { id: 'cpu-128', label: 'CPU only · 128 GiB RAM', systemRamGiB: 128, systemReserveGiB: 16, gpuReserveGiB: 0, os: 'unspecified', interconnect: 'none', gpus: [], sourceIds: [] }
  ]);

  const DEFAULT_OPTIONS = Object.freeze({
    weightPrecision: 'auto', customWeightBits: 4, quantOverheadPercent: 15,
    selectedVariantId: '', contextTokens: 4096, sequences: 1,
    kvPrecision: 'fp16', kvOverheadPercent: 10, kvPlacement: 'follow-weights',
    runtime: 'llama.cpp', gpuOffloadPercent: 100, multiGpuMode: 'single', selectedDeviceIndex: 0,
    runtimeOverheadGiB: 1, runtimeOverheadPercent: 10, retainHostCopy: false
  });
  const WEIGHT_PRECISIONS = Object.freeze(['auto', 'fp32', 'fp16', 'bf16', 'int8', 'int4', 'custom']);
  const KV_PRECISIONS = Object.freeze(['fp32', 'fp16', 'bf16', 'int8', 'int4']);
  const RUNTIMES = Object.freeze(['llama.cpp', 'transformers', 'vllm', 'custom']);
  const PRECISION_BITS = Object.freeze({ fp32: 32, float32: 32, f32: 32, fp16: 16, float16: 16, f16: 16, half: 16, bf16: 16, bfloat16: 16, int8: 8, uint8: 8, int4: 4 });

  function record(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function positive(value) { return finite(value) && value > 0; }
  function integer(value, min, max) { return Number.isSafeInteger(value) && value >= min && value <= max; }
  function boundedText(value, limit) { return typeof value === 'string' ? value.slice(0, limit || 512) : ''; }
  function unique(items) { return Array.from(new Set(items)); }
  function knownSum(items) { const sum = items.every(finite) ? items.reduce((total, value) => total + value, 0) : null; return finite(sum) && sum <= Number.MAX_SAFE_INTEGER ? sum : null; }
  function scaled(value, share) { return share === 0 ? 0 : finite(value) ? value * share : null; }
  function sourceUrl(id) { const source = SOURCES.find(item => item.id === id); return source ? source.url : null; }
  function roundBytes(value) { return finite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? Math.ceil(value) : null; }

  function normalizeOptions(input, errors) {
    const value = record(input);
    const result = Object.assign({}, DEFAULT_OPTIONS);
    for (const key of Object.keys(DEFAULT_OPTIONS)) {
      if (Object.prototype.hasOwnProperty.call(value, key) && value[key] !== undefined) result[key] = value[key];
    }
    const enumCheck = (name, allowed) => {
      if (!allowed.includes(result[name])) errors.push(name + ' must be one of ' + allowed.join(', ') + '.');
    };
    enumCheck('weightPrecision', WEIGHT_PRECISIONS);
    enumCheck('kvPrecision', KV_PRECISIONS);
    enumCheck('runtime', RUNTIMES);
    enumCheck('kvPlacement', ['follow-weights', 'gpu', 'cpu']);
    enumCheck('multiGpuMode', ['single', 'layer-split']);
    const rangeCheck = (name, min, max, whole) => {
      if (!finite(result[name]) || result[name] < min || result[name] > max || (whole && !Number.isSafeInteger(result[name]))) {
        errors.push(name + ' must be ' + (whole ? 'an integer' : 'a number') + ' from ' + min + ' to ' + max + '.');
      }
    };
    rangeCheck('customWeightBits', 1, 64, false);
    rangeCheck('quantOverheadPercent', 0, 400, false);
    rangeCheck('contextTokens', 1, 16777216, true);
    rangeCheck('sequences', 1, 65536, true);
    rangeCheck('kvOverheadPercent', 0, 400, false);
    rangeCheck('gpuOffloadPercent', 0, 100, false);
    rangeCheck('selectedDeviceIndex', 0, 15, true);
    rangeCheck('runtimeOverheadGiB', 0, 1024, false);
    rangeCheck('runtimeOverheadPercent', 0, 400, false);
    if (typeof result.retainHostCopy !== 'boolean') errors.push('retainHostCopy must be true or false.');
    if (typeof result.selectedVariantId !== 'string' || result.selectedVariantId.length > 2048) errors.push('selectedVariantId must be a string no longer than 2048 characters.');
    if (value.gpuSplit !== undefined) {
      if (!Array.isArray(value.gpuSplit) || value.gpuSplit.length > 16 || !value.gpuSplit.every(item => finite(item) && item >= 0 && item <= 1)) {
        errors.push('gpuSplit must contain at most 16 nonnegative shares from 0 to 1.');
      } else result.gpuSplit = value.gpuSplit.slice();
    }
    return result;
  }

  function normalizeHardware(input, errors) {
    let raw = input;
    if (typeof input === 'string') raw = HARDWARE_PROFILES.find(item => item.id === input);
    if (input === undefined) raw = HARDWARE_PROFILES[0];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push('Choose a valid hardware profile or provide a profile object.');
      raw = HARDWARE_PROFILES[0];
    }
    const result = {
      id: boundedText(raw.id, 100) || 'custom', label: boundedText(raw.label, 200) || 'Custom hardware',
      systemRamGiB: raw.systemRamGiB, systemReserveGiB: raw.systemReserveGiB === undefined ? 8 : raw.systemReserveGiB,
      gpuReserveGiB: raw.gpuReserveGiB === undefined ? 1 : raw.gpuReserveGiB,
      os: ['windows', 'linux', 'macos', 'wsl', 'unspecified'].includes(raw.os) ? raw.os : 'unspecified',
      interconnect: boundedText(raw.interconnect, 80) || 'unspecified', gpus: [],
      sourceIds: Array.isArray(raw.sourceIds) ? raw.sourceIds.filter(id => SOURCES.some(source => source.id === id)) : []
    };
    for (const key of ['systemRamGiB', 'systemReserveGiB', 'gpuReserveGiB']) {
      if (!finite(result[key]) || result[key] < 0 || result[key] > 65536 || (key === 'systemRamGiB' && result[key] === 0)) errors.push(key + ' must be a finite positive capacity or nonnegative reserve in GiB.');
    }
    if (result.systemReserveGiB > result.systemRamGiB) errors.push('System reserve exceeds system RAM.');
    if (!Array.isArray(raw.gpus) || raw.gpus.length > 16) {
      errors.push('Hardware gpus must be an array of at most 16 GPU groups.');
      return result;
    }
    let totalCount = 0;
    for (const item of raw.gpus) {
      const group = record(item);
      const normalized = {
        name: boundedText(group.name, 100) || 'Custom GPU', memoryGiB: group.memoryGiB,
        count: group.count === undefined ? 1 : group.count,
        computeCapability: positive(group.computeCapability) && group.computeCapability <= 20 ? group.computeCapability : null,
        architecture: boundedText(group.architecture, 50),
        reserveGiB: group.reserveGiB === undefined ? result.gpuReserveGiB : group.reserveGiB
      };
      if (!positive(normalized.memoryGiB) || normalized.memoryGiB > 8192) errors.push('Each GPU capacity must be greater than 0 and at most 8192 GiB.');
      if (!integer(normalized.count, 1, 16)) errors.push('Each GPU count must be an integer from 1 to 16.');
      if (!finite(normalized.reserveGiB) || normalized.reserveGiB < 0 || normalized.reserveGiB > normalized.memoryGiB) errors.push('Each GPU reserve must be between 0 and that GPU capacity.');
      totalCount += integer(normalized.count, 1, 16) ? normalized.count : 0;
      result.gpus.push(normalized);
    }
    if (totalCount > 16) errors.push('At most 16 independent GPUs may be modelled.');
    return result;
  }

  function selectVariant(report, options, warnings, errors) {
    const variants = Array.isArray(record(report.files).variants) ? report.files.variants.slice(0, 1000) : [];
    const models = variants.filter(item => item && item.role === 'model');
    let selected = null;
    if (options.selectedVariantId) {
      selected = variants.find(item => item && item.id === options.selectedVariantId);
      if (!selected) errors.push('The selected weight variant is absent from this model snapshot.');
      else if (selected.role !== 'model') warnings.push('The selected files are ' + boundedText(selected.role || 'unclassified') + ' assets; their size does not represent a complete model.');
    } else if (models.length === 1) selected = models[0];
    else if (models.length > 1) warnings.push('Select one weight variant. Alternative quantizations and formats are never added together.');
    const componentOnly = variants.length > 0 && !models.length && variants.every(item => item && ['adapter', 'projector'].includes(item.role));
    if (componentOnly) warnings.push('Only adapter/projector components are evidenced; a full base model deployment cannot be sized from component parameter counts.');
    if (selected && selected.complete === false) warnings.push('The selected weight set has missing shards or incomplete file evidence; known bytes are a lower bound only.');
    if (selected && selected.complete !== true && selected.complete !== false) warnings.push('Completeness of the selected weight set is unverified. Conditional parameter-based memory arithmetic does not establish a complete checkpoint or a usable runtime package.');
    return { selected, selectionRequired: !selected && models.length > 1, availableCount: models.length, componentOnly };
  }

  function estimateWeights(report, options, selection, assumptions, warnings) {
    const parameters = record(report.parameters), architecture = record(report.architecture), quantization = record(report.quantization);
    const total = integer(parameters.total, 1, 1000000000000000) ? parameters.total : null;
    const parameterCountIsProxy = total === null ? null : parameters.totalIsProxy === true || parameters.totalBasis === 'stored-tensor-proxy' || (!parameters.totalBasis && parameters.source === 'model-api.safetensors');
    const parameterCountBasis = total === null ? null : parameterCountIsProxy ? 'stored-tensor-proxy' : parameters.totalBasis === 'reported-parameter-count' ? 'reported-parameter-count' : 'provided-total';
    const selected = selection.selected;
    const artifactBytes = selected && Number.isSafeInteger(selected.bytes) && selected.bytes >= 0 ? selected.bytes : null;
    const knownArtifactBytes = selected && Number.isSafeInteger(selected.knownBytes) && selected.knownBytes >= 0 ? selected.knownBytes : artifactBytes;
    const format = boundedText(selected && selected.format || '', 40).toLowerCase();
    const method = boundedText(selected && selected.quantization || quantization.method, 120).toLowerCase();
    const suppliedBits = selected && positive(selected.bits) ? selected.bits : quantization.bits;
    let bits = null, basis = 'unknown', rawBytes = null, estimatedBytes = null, overheadBytes = null;
    const declaredDtype = boundedText(architecture.dtype || parameters.dtype, 80).toLowerCase().replace(/^torch\./, '');
    const selectedValid = parameters.scope !== 'adapter' && !selection.componentOnly && (!selected || (selected.role === 'model' && selected.complete !== false && artifactBytes !== 0));
    if (selected && artifactBytes === 0) warnings.push('The selected weight artifact is empty. Zero-byte files cannot establish model residency.');
    if (parameters.scope === 'adapter') warnings.push('Parameter evidence is adapter-only; acquire the full base model before comparing deployment budgets.');
    const hypothetical = options.weightPrecision !== 'auto';
    let residencyAmbiguous = false;
    if (hypothetical) {
      bits = options.weightPrecision === 'custom' ? options.customWeightBits : PRECISION_BITS[options.weightPrecision];
      basis = 'parameter-formula';
      assumptions.push('Resident weight precision is a user-selected what-if scenario; the repository is not converted or requantized.');
    } else if (!selection.selectionRequired && selectedValid) {
      if (format === 'gguf' && options.runtime === 'transformers') {
        residencyAmbiguous = true;
        warnings.push('Transformers GGUF loading can dequantize weights depending on version, architecture and device. Choose an explicit resident precision after checking the loader; file size alone is insufficient.');
      } else if (artifactBytes !== null && selected && selected.complete === true && ['gguf', 'safetensors', 'bin', 'pytorch'].includes(format) && (options.runtime === 'llama.cpp' || options.runtime === 'vllm' || options.runtime === 'custom')) {
        basis = 'selected-artifact-proxy';
        estimatedBytes = artifactBytes;
        bits = positive(suppliedBits) && suppliedBits <= 64 ? suppliedBits : (PRECISION_BITS[declaredDtype] || null);
        assumptions.push('Selected artifact bytes are used as a resident weight proxy. File metadata, tensor repacking, dequantization and duplicate mappings can change resident memory.');
      } else {
        bits = positive(suppliedBits) && suppliedBits <= 64 ? suppliedBits : (PRECISION_BITS[declaredDtype] || null);
        basis = bits === null ? 'unknown' : 'parameter-formula';
      }
    }
    if (total !== null && positive(bits)) rawBytes = roundBytes(total * bits / 8);
    if (estimatedBytes === null && rawBytes !== null && selectedValid && !residencyAmbiguous && (!selection.selectionRequired || hypothetical)) {
      overheadBytes = roundBytes(rawBytes * (bits < 16 ? options.quantOverheadPercent / 100 : 0));
      estimatedBytes = knownSum([rawBytes, overheadBytes]);
    } else if (estimatedBytes !== null) overheadBytes = null;
    if (bits !== null && bits < 16 && basis === 'parameter-formula') assumptions.push('Low-bit packing allowance: ' + options.quantOverheadPercent + '% of nominal weight bytes, an editable assumption for scales, zero points and mixed-precision tensors.');
    if (basis === 'parameter-formula' && rawBytes !== null) assumptions.push('Nominal weight payload = total parameters × ' + bits + ' bits ÷ 8. This is a storage arithmetic floor, not exact resident memory.');
    if (parameterCountIsProxy) {
      warnings.push('The reported parameter total is a stored-tensor proxy, not a verified count of unique or trainable parameters. Buffers and shared or duplicate serialized tensors may be included.');
      if (basis === 'parameter-formula') assumptions.push('Parameter-based sizing treats every reported stored tensor element at the selected or declared uniform width. Mixed dtypes can differ; no buffer or tied-weight deductions are guessed.');
    }
    if (parameters.active !== undefined && parameters.active !== null) assumptions.push('All ' + (total === null ? 'unknown-total' : total.toLocaleString('en-US')) + ' parameters are budgeted for weights; active MoE parameters do not replace total parameters.');
    if (!selectedValid) estimatedBytes = null;
    if (estimatedBytes === null) warnings.push('Resident weight memory is unknown under these inputs. Provide evidenced total parameters and resident precision, or select one complete artifact with a suitable loading assumption.');
    return {
      known: estimatedBytes !== null, totalParameters: total, parameterCountBasis, parameterCountIsProxy, activeParameters: positive(parameters.active) ? parameters.active : null,
      rawBytes, estimatedBytes, overheadBytes, artifactBytes, knownArtifactBytes, bits, basis, hypothetical,
      selectedVariantId: selected ? boundedText(selected.id, 2048) : null,
      selectionRequired: selection.selectionRequired, artifactComplete: selected && typeof selected.complete === 'boolean' ? selected.complete : null,
      format, method, sourceBits: positive(suppliedBits) && suppliedBits <= 64 ? suppliedBits : null, dtype: hypothetical ? options.weightPrecision : declaredDtype || null, residencyAmbiguous
    };
  }

  function estimateKv(report, options, assumptions, warnings) {
    const architecture = record(report.architecture);
    const result = { known: false, supported: false, bytes: null, rawBytes: null, overheadBytes: null, bytesPerToken: null, bits: PRECISION_BITS[options.kvPrecision], formula: '2 × layers × KV heads × head dimension × context tokens × concurrent sequences × bytes per KV element', contextTokens: options.contextTokens, sequences: options.sequences, dimensions: {} };
    if (architecture.kvCacheKind !== 'standard' || architecture.kind !== 'decoder-only' || architecture.isEncoderDecoder === true || !['mha', 'gqa', 'mqa'].includes(architecture.attentionType)) {
      warnings.push('A conventional decoder KV formula is unavailable for this architecture (' + boundedText(architecture.kvCacheKind || architecture.kind || 'unknown') + '). MLA, recurrent/hybrid, encoder-decoder and unclassified caches need architecture-specific analysis.');
      return result;
    }
    const fields = ['numLayers', 'attentionHeads', 'kvHeads', 'headDim'];
    const missing = fields.filter(field => !integer(architecture[field], 1, 1048576));
    if (missing.length) {
      warnings.push('KV dimensions are missing or invalid: ' + missing.join(', ') + '. No zero-sized cache is assumed.');
      return result;
    }
    if (architecture.kvHeads > architecture.attentionHeads || architecture.attentionHeads % architecture.kvHeads !== 0) {
      warnings.push('KV and query-head counts are inconsistent; the KV estimate is withheld.');
      return result;
    }
    if ((architecture.attentionType === 'mha' && architecture.kvHeads !== architecture.attentionHeads) || (architecture.attentionType === 'mqa' && architecture.kvHeads !== 1)) {
      warnings.push('Attention classification conflicts with its head counts; the KV estimate is withheld.');
      return result;
    }
    result.dimensions = Object.fromEntries(fields.map(field => [field, architecture[field]]));
    result.bytesPerToken = roundBytes(2 * architecture.numLayers * architecture.kvHeads * architecture.headDim * result.bits / 8);
    result.rawBytes = result.bytesPerToken === null ? null : roundBytes(result.bytesPerToken * options.contextTokens * options.sequences);
    result.overheadBytes = result.rawBytes === null ? null : roundBytes(result.rawBytes * (result.bits < 16 ? options.kvOverheadPercent / 100 : 0));
    result.bytes = knownSum([result.rawBytes, result.overheadBytes]);
    result.known = result.bytes !== null;
    result.supported = result.known;
    assumptions.push('KV accounts for both keys and values, every declared decoder layer, and the requested total cached tokens (prompt plus generated tokens) per sequence.');
    assumptions.push('Sequences represent simultaneously retained caches, including beams where applicable; prefix sharing and early stopping are not credited.');
    if (result.bits < 16) {
      assumptions.push('Quantized KV includes an editable ' + options.kvOverheadPercent + '% allowance; full-precision residual caches and backend-specific scaling metadata may need more.');
      warnings.push('The selected quantized KV dtype is a what-if memory assumption. Verify support for the chosen model, cache backend and attention kernel.');
    }
    if (record(report.context).slidingWindow || architecture.slidingWindow) assumptions.push('Sliding-window reuse is not credited: this estimate conservatively budgets the full requested cache for all layers.');
    if (!result.known) warnings.push('The KV calculation exceeds the safe numeric range; no budget result is inferred.');
    return result;
  }

  function compatibilityChecks(report, options, hardware, weights, devices) {
    const checks = [];
    const add = (code, severity, message, source) => checks.push({ code, severity, message, sourceUrl: sourceUrl(source), checked: '2026-12-08' });
    add('execution-unverified', 'notice', 'Memory arithmetic does not verify model loading, architecture support, kernels, tokenizer compatibility, output quality or throughput. Test the exact model revision and runtime build.', 'llama-build');
    const active = devices.filter(device => device.active);
    const knownCc = active.filter(device => positive(device.computeCapability));
    const legacy = knownCc.filter(device => device.computeCapability < 5);
    if (legacy.length) add('legacy-kepler', 'warning', 'Kepler-class devices need a legacy toolchain: NVIDIA lists CUDA 11.x and R470 as the final toolkit/driver branches for CC 3.5/3.7. A modern CUDA build is not evidence of K80 support.', 'cuda-matrix');
    if (knownCc.some(device => device.computeCapability >= 5 && device.computeCapability < 7.5)) add('pre-turing-toolchain', 'warning', 'NVIDIA lists CUDA 12.x and R580 as final branches for Maxwell, Pascal and Volta. Verify the compiled GPU targets and driver for the chosen runtime.', 'cuda-matrix');
    if (active.some(device => device.computeCapability === null)) add('unknown-gpu-target', 'warning', 'GPU compute capability is unspecified; kernel and binary compatibility cannot be evaluated.', 'legacy-cuda');
    if (options.runtime === 'llama.cpp') {
      if (weights.format && weights.format !== 'gguf') add('llama-format-conversion', 'warning', 'The selected artifact is not GGUF. A supported conversion or a suitable GGUF variant is required before standard llama.cpp loading; no conversion is performed here.', 'llama-build');
      add('llama-build-check', 'notice', 'Verify a llama.cpp build that includes this model architecture, quantization and device backend; compiler targets and toolkit constraints are independent of capacity.', 'llama-build');
    }
    if (options.runtime === 'vllm') {
      if (active.length && knownCc.some(device => device.computeCapability < 7.5)) add('vllm-gpu-minimum', 'blocked', 'The documented current NVIDIA vLLM GPU backend requires compute capability 7.5 or newer; this selected GPU is below that requirement.', 'vllm-gpu');
      if (hardware.os === 'windows') add('vllm-native-windows', 'blocked', 'Current vLLM documentation does not support native Windows. Linux or an appropriate WSL environment is a separate deployment target.', 'vllm-gpu');
      if (!active.length) add('vllm-cpu-build', 'warning', 'CPU-only vLLM requires its separate CPU backend/build and supported instruction set; the GPU installation requirements do not qualify this machine.', 'vllm-gpu');
      if (weights.format === 'gguf') add('vllm-gguf-experimental', 'warning', 'vLLM documents GGUF support as experimental and currently uses an out-of-tree plugin. Verify the exact plugin, model and runtime version.', 'vllm-gguf');
    }
    if (options.runtime === 'transformers') {
      add('transformers-backend', 'notice', 'Verify the exact Transformers, PyTorch, quantization backend and device-map support. Changing the estimated precision does not install kernels or rewrite the checkpoint.', 'accelerate');
      if (weights.format === 'gguf') add('transformers-gguf-residency', 'warning', 'Transformers GGUF may dequantize on unsupported packed-kernel paths. File bytes cannot establish resident memory; inspect the exact loader and selected dtype.', 'transformers-gguf');
      if (/bitsandbytes|\bbnb\b|nf4|fp4/.test(weights.method)) {
        const minimum = weights.sourceBits === 8 ? 7.5 : 6;
        if (knownCc.some(device => device.computeCapability < minimum)) add('bnb-gpu-minimum', 'blocked', 'Current bitsandbytes documentation requires CC ' + minimum + '+ for this selected CUDA quantization path; this selected GPU is below that requirement.', 'bnb');
        else add('bnb-version-check', 'notice', 'bitsandbytes feature support and wheel GPU targets vary by CUDA build. Check the exact installed package rather than only the GPU name.', 'bnb');
      }
    }
    if (options.runtime === 'custom') add('custom-runtime', 'warning', 'Custom runtime support has no built-in qualification. All placement and representation choices are explicit assumptions.', null);
    if ((options.weightPrecision === 'bf16' || options.kvPrecision === 'bf16' || weights.bits === 16 && /^(?:bf16|bfloat16)$/.test(weights.dtype || '')) && knownCc.some(device => device.computeCapability < 8)) add('bf16-device-check', 'warning', 'This profile predates Ampere. Native BF16 execution cannot be assumed; kernel fallback, conversion or rejection may change residency and performance.', 'cuda-bf16');
    if (active.length > 1) add('multi-gpu-placement', 'warning', 'The layer split is a planning assumption, not a validated device map. Independent VRAM capacities are checked separately; layers, embeddings, KV placement and scratch buffers can be uneven.', 'accelerate');
    if (active.length > 1 && /shared|x1|×1/i.test(hardware.interconnect)) add('shared-pcie', 'warning', 'The specified shared or ×1 PCIe link can constrain transfers between host and GPUs. Aggregate VRAM does not establish usable throughput; no speed estimate is made.', 'accelerate');
    if (options.gpuOffloadPercent > 0 && options.gpuOffloadPercent < 100 && active.length) add('offload-behaviour', 'warning', 'The offload percentage is a weight-byte allocation assumption. Real runtime layer maps and staging can require extra host/GPU memory and PCIe transfers.', 'accelerate');
    if (usesBnbFp32Offload(weights, options, active.length ? options.gpuOffloadPercent / 100 : 0)) add('bnb-cpu-fp32-offload', 'warning', 'The documented Transformers LLM.int8 CPU-offload path keeps CPU-assigned weights in FP32. This scenario budgets that expanded host representation and requires the explicit FP32 CPU-offload configuration and an appropriate device map.', 'bnb-offload');
    const variants = Array.isArray(record(report.files).variants) ? report.files.variants : [];
    if (record(report.lineage).isAdapter || variants.some(item => item && item.role === 'adapter') && !weights.selectedVariantId) add('adapter-base-required', 'warning', 'Adapter artifacts require their base model and may need additional memory; adapter-only bytes never qualify a standalone deployment.', 'accelerate');
    return { status: checks.some(check => check.severity === 'blocked') ? 'blocked' : 'needs-verification', checks };
  }

  function usesBnbFp32Offload(weights, options, gpuShare) {
    return options.runtime === 'transformers' && gpuShare > 0 && gpuShare < 1 && weights.sourceBits === 8 &&
      /bitsandbytes|\bbnb\b|llm[._-]?int8/.test(weights.method) && ['auto', 'int8'].includes(options.weightPrecision);
  }

  function budgetRecord(name, capacityBytes, reserveBytes, weightsBytes, kvBytes, overheadBytes, active) {
    const estimatedBytes = knownSum([weightsBytes, kvBytes, overheadBytes]);
    const availableBytes = capacityBytes - reserveBytes;
    const knownMinimumBytes = [weightsBytes, kvBytes, overheadBytes].filter(finite).reduce((sum, value) => sum + value, 0);
    const headroomBytes = estimatedBytes === null ? null : availableBytes - estimatedBytes;
    const status = !active ? 'inactive' : knownMinimumBytes > availableBytes ? 'over-budget' : estimatedBytes === null ? 'indeterminate' : 'within-assumed-budget';
    return { name, capacityBytes, reserveBytes, availableBytes, weightsBytes, kvBytes, overheadBytes, estimatedBytes, knownMinimumBytes, headroomBytes, status, active };
  }

  function analyzeDeployment(input, inputOptions, inputHardware) {
    const report = record(input), assumptions = [], warnings = [], errors = [];
    const options = normalizeOptions(inputOptions, errors);
    const hardware = normalizeHardware(inputHardware, errors);
    const identity = { id: boundedText(report.id, 300), revision: boundedText(report.revision, 100) || null };
    const selection = selectVariant(report, options, warnings, errors);
    const expanded = [];
    for (const group of hardware.gpus) {
      if (!integer(group.count, 1, 16) || expanded.length + group.count > 16) continue;
      for (let i = 0; i < group.count; i++) expanded.push(Object.assign({}, group, { index: expanded.length }));
    }
    if (expanded.length && options.selectedDeviceIndex >= expanded.length) errors.push('The selected GPU index is absent from this profile.');
    if (!expanded.length && options.kvPlacement === 'gpu') errors.push('GPU KV placement requires at least one GPU.');
    if (options.gpuSplit) {
      if (options.multiGpuMode !== 'layer-split') errors.push('gpuSplit applies only to explicit layer-split mode.');
      else if (options.gpuSplit.length !== expanded.length || Math.abs(options.gpuSplit.reduce((sum, value) => sum + value, 0) - 1) > 1e-8) errors.push('gpuSplit must have one share per GPU and sum to 1.');
    }
    if (errors.length) return { schemaVersion: SCHEMA_VERSION, ...identity, status: 'invalid-input', label: 'Invalid planning inputs', options, hardware, weights: null, kv: null, runtime: null, memory: null, compatibility: { status: 'needs-verification', checks: [] }, assumptions, warnings: unique(warnings), errors: unique(errors), sources: SOURCES };

    const weights = estimateWeights(report, options, selection, assumptions, warnings);
    const kv = estimateKv(report, options, assumptions, warnings);
    const maxTokens = record(report.context).maxTokens;
    if (integer(maxTokens, 1, Number.MAX_SAFE_INTEGER) && options.contextTokens > maxTokens) warnings.push('Requested context (' + options.contextTokens + ') exceeds the declared model context (' + maxTokens + '). RoPE extension and quality are not assumed.');
    if (!integer(maxTokens, 1, Number.MAX_SAFE_INTEGER)) warnings.push('The effective model context limit is unknown; the requested cache length is a planning input, not an asserted supported context.');
    const gpuShare = expanded.length ? options.gpuOffloadPercent / 100 : 0;
    const kvGpuShare = options.kvPlacement === 'gpu' ? 1 : options.kvPlacement === 'cpu' ? 0 : gpuShare;
    if (!expanded.length) assumptions.push('CPU-only profile: all weight and KV allocations are assigned to system RAM; the requested GPU percentage is not applied.');
    if (options.kvPlacement === 'follow-weights') assumptions.push('KV placement follows the assumed GPU/CPU weight share. Actual layer counts and cache placement must be verified with the runtime.');
    if (options.kvPlacement === 'cpu' && expanded.length && gpuShare > 0) warnings.push('CPU KV placement requires a runtime cache-offload path; device staging and per-layer live buffers are not fully modelled.');
    const useGpu = gpuShare > 0 || kvGpuShare > 0;
    const activeIndices = !useGpu ? [] : options.multiGpuMode === 'single' ? [options.selectedDeviceIndex] : expanded.map(item => item.index);
    const shares = options.gpuSplit || activeIndices.map(() => 1 / activeIndices.length);
    const fixedOverhead = options.runtimeOverheadGiB * GIB;
    const variableOverheadShare = options.runtimeOverheadPercent / 100;
    const overhead = (weightBytes, kvBytes, active) => !active ? 0 : knownSum([weightBytes, kvBytes]) === null ? null : roundBytes(fixedOverhead + (weightBytes + kvBytes) * variableOverheadShare);
    const devices = expanded.map(device => {
      const position = activeIndices.indexOf(device.index);
      const share = position < 0 ? 0 : shares[position];
      const active = share > 0;
      const weightBytes = roundBytes(scaled(weights.estimatedBytes, gpuShare * share));
      const kvBytes = roundBytes(scaled(kv.bytes, kvGpuShare * share));
      const allocation = budgetRecord(device.name, device.memoryGiB * GIB, device.reserveGiB * GIB, weightBytes, kvBytes, overhead(weightBytes, kvBytes, active), active);
      return { index: device.index, computeCapability: device.computeCapability, allocationShare: share, ...allocation };
    });
    const bnbFp32Offload = usesBnbFp32Offload(weights, options, gpuShare);
    let cpuAssignedWeightBytes = roundBytes(scaled(weights.estimatedBytes, 1 - gpuShare));
    if (bnbFp32Offload) cpuAssignedWeightBytes = weights.known && weights.totalParameters !== null ? roundBytes(weights.totalParameters * 4 * (1 - gpuShare)) : null;
    const retainedHostWeightBytes = roundBytes(scaled(weights.estimatedBytes, options.retainHostCopy ? gpuShare : 0));
    const systemWeightBytes = knownSum([cpuAssignedWeightBytes, retainedHostWeightBytes]);
    const systemKvBytes = roundBytes(scaled(kv.bytes, 1 - kvGpuShare));
    const system = budgetRecord('System RAM', hardware.systemRamGiB * GIB, hardware.systemReserveGiB * GIB, systemWeightBytes, systemKvBytes, overhead(systemWeightBytes, systemKvBytes, true), true);
    system.weightsBasis = bnbFp32Offload ? 'transformers-bnb-fp32-offload' : 'same-weight-representation';
    system.cpuAssignedWeightBytes = cpuAssignedWeightBytes;
    system.retainedHostWeightBytes = retainedHostWeightBytes;
    if (bnbFp32Offload) {
      assumptions.push('Transformers LLM.int8 mixed CPU/GPU planning uses FP32 for CPU-assigned parameters. The offload share is assumed proportional to original parameter count; actual module maps and unquantized modules can differ.');
      if (cpuAssignedWeightBytes === null) warnings.push('FP32 CPU-offload memory is unknown because an original total parameter count and a complete weight scenario are required. Packed artifact bytes cannot supply that count.');
    }
    if (options.retainHostCopy && gpuShare > 0) assumptions.push('Host RAM retains a complete copy of GPU-resident weights in addition to CPU-assigned weights.');
    else if (gpuShare > 0) assumptions.push('A full duplicate host copy of GPU weights is not budgeted. Loading-time staging, mmap residency and runtime copies can increase host usage.');
    assumptions.push('Runtime allowance = ' + options.runtimeOverheadGiB + ' GiB per active compute device and host + ' + options.runtimeOverheadPercent + '% of each allocated weight/KV payload. It is an editable scenario, not a measured peak.');
    assumptions.push('Capacities use GiB (2^30 bytes). Preset physical capacities are nominal and editable; OS/driver/ECC usage is represented by the per-device reserve.');
    assumptions.push('Prefill activation peaks, graph capture, temporary kernels, fragmentation, tokenizer/process memory beyond the allowance and disk staging are not independently measured.');
    if (options.multiGpuMode === 'single' && expanded.length > 1) assumptions.push('Single-GPU mode budgets only GPU ' + options.selectedDeviceIndex + '; other independent devices do not enlarge its addressable capacity.');
    if (activeIndices.length > 1) assumptions.push('GPU payload shares: ' + shares.map(share => (share * 100).toFixed(2) + '%').join(', ') + '. Each device must satisfy its own capacity budget.');

    const compatibility = compatibilityChecks(report, options, hardware, weights, devices);
    const allocations = [system, ...devices.filter(device => device.active)];
    let status = allocations.some(item => item.status === 'over-budget') ? 'over-budget' : allocations.some(item => item.status === 'indeterminate') || !weights.known || !kv.known ? 'indeterminate' : 'within-assumed-budget';
    const labels = { 'within-assumed-budget': 'Within the assumed memory budget', 'over-budget': 'Exceeds an assumed memory budget', 'indeterminate': 'Insufficient evidence for a complete budget', 'invalid-input': 'Invalid planning inputs' };
    const gpuEstimatedBytes = knownSum(devices.map(device => device.estimatedBytes));
    const runtimeOverheadBytes = knownSum([system.overheadBytes, ...devices.map(device => device.overheadBytes)]);
    const sourceIds = unique([...hardware.sourceIds, 'kv-shape', 'kv-strategies', ...compatibility.checks.map(check => SOURCES.find(source => source.url === check.sourceUrl)?.id).filter(Boolean)]);
    return {
      schemaVersion: SCHEMA_VERSION, ...identity, status, label: labels[status], options, hardware, weights, kv,
      runtime: { overheadBytes: runtimeOverheadBytes, fixedOverheadGiB: options.runtimeOverheadGiB, variableOverheadPercent: options.runtimeOverheadPercent, measured: false },
      memory: { totalEstimatedBytes: knownSum([gpuEstimatedBytes, system.estimatedBytes]), allocatedWeightBytes: knownSum([systemWeightBytes, ...devices.map(device => device.weightsBytes)]), gpuEstimatedBytes, systemEstimatedBytes: system.estimatedBytes, devices, system,
        totalPhysicalGpuBytes: devices.reduce((sum, device) => sum + device.capacityBytes, 0),
        largestAvailableGpuBytes: devices.length ? Math.max(...devices.map(device => device.availableBytes)) : 0,
        pooledGpuMemory: false, effectiveGpuOffloadPercent: gpuShare * 100, effectiveKvGpuPercent: kvGpuShare * 100,
        aggregateCapacityIsNotContiguous: devices.length > 1 },
      compatibility, assumptions: unique(assumptions), warnings: unique(warnings), errors: unique(errors),
      sources: SOURCES.filter(source => sourceIds.includes(source.id)), throughputEstimate: null, executionTested: false
    };
  }

  function compareProfiles(report, options, profiles) {
    const list = profiles === undefined ? HARDWARE_PROFILES : profiles;
    if (!Array.isArray(list) || list.length > 32) throw new TypeError('Compare at most 32 hardware profiles.');
    return list.map(hardware => analyzeDeployment(report, options, hardware));
  }

  function contextSweep(report, options, hardware, contexts) {
    const values = contexts === undefined ? [1024, 2048, 4096, 8192, 16384, 32768, 65536] : contexts;
    if (!Array.isArray(values) || values.length > 128 || !values.every(value => integer(value, 1, 16777216))) throw new TypeError('Context sweep requires at most 128 positive integer lengths, no larger than 16777216.');
    return unique(values).sort((a, b) => a - b).map(contextTokens => {
      const result = analyzeDeployment(report, Object.assign({}, record(options), { contextTokens }), hardware);
      return { contextTokens, status: result.status, weightsBytes: result.memory ? result.memory.allocatedWeightBytes : null,
        kvBytes: result.kv ? result.kv.bytes : null, runtimeBytes: result.runtime ? result.runtime.overheadBytes : null,
        totalEstimatedBytes: result.memory ? result.memory.totalEstimatedBytes : null,
        gpuEstimatedBytes: result.memory ? result.memory.gpuEstimatedBytes : null,
        systemEstimatedBytes: result.memory ? result.memory.systemEstimatedBytes : null,
        minimumGpuHeadroomBytes: result.memory ? result.memory.devices.filter(device => device.active).reduce((minimum, device) => device.headroomBytes === null || minimum === null ? null : Math.min(minimum, device.headroomBytes), Infinity) : null,
        withinDeclaredContext: integer(record(report.context).maxTokens, 1, Number.MAX_SAFE_INTEGER) ? contextTokens <= report.context.maxTokens : null,
        executionTested: false };
    }).map(point => Object.assign(point, { minimumGpuHeadroomBytes: Number.isFinite(point.minimumGpuHeadroomBytes) ? point.minimumGpuHeadroomBytes : null }));
  }

  function formatBytes(bytes, decimals) {
    if (!finite(bytes)) return 'Unknown';
    const places = integer(decimals, 0, 6) ? decimals : 2;
    return (bytes / GIB).toFixed(places) + ' GiB';
  }

  return Object.freeze({ SCHEMA_VERSION, GIB, SOURCES, HARDWARE_PROFILES, DEFAULT_OPTIONS, WEIGHT_PRECISIONS, KV_PRECISIONS, RUNTIMES, analyzeDeployment, compareProfiles, contextSweep, formatBytes });
});
