(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeeplinedIntelligence = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';

  const SCHEMA_VERSION = 1;
  const MAX_FILES = 20000;
  const MAX_CONTEXT_TOKENS = 1000000000;
  const SHA = /^[a-f0-9]{40}$/i;
  const ID_PART = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
  const DECODERS = new Set(['llama', 'mistral', 'mixtral', 'qwen2', 'qwen2_moe', 'qwen3', 'qwen3_moe', 'gemma', 'gemma2', 'gemma3_text', 'phi', 'phi3', 'phi4', 'gpt2', 'gpt_neo', 'gpt_neox', 'gptj', 'opt', 'bloom', 'falcon', 'mpt', 'stablelm', 'starcoder2', 'olmo', 'olmo2', 'olmoe', 'cohere', 'cohere2', 'granite', 'granitemoe', 'internlm', 'internlm2', 'baichuan', 'dbrx']);
  const MHA_DEFAULTS = new Set(['gpt2', 'gpt_neo', 'gpt_neox', 'gptj', 'opt', 'bloom', 'phi', 'olmo']);
  const HEAD_DIM_FROM_HIDDEN = new Set(['llama', 'mistral', 'mixtral', 'qwen2', 'qwen2_moe', 'phi', 'phi3', 'gpt2', 'gpt_neo', 'gpt_neox', 'gptj', 'opt', 'bloom', 'falcon', 'mpt', 'starcoder2', 'olmo', 'olmo2', 'stablelm', 'granite', 'granitemoe']);
  const ENCODERS = new Set(['bert', 'roberta', 'distilbert', 'albert', 'electra', 'deberta', 'deberta-v2', 'modernbert', 'vit', 'clip']);
  const ENCODER_DECODERS = new Set(['t5', 'mt5', 'bart', 'mbart', 'pegasus', 'marian', 'whisper', 'encoder-decoder']);
  const STATE_SPACE = new Set(['mamba', 'mamba2', 'rwkv', 'rwkv6', 'recurrentgemma']);
  const HYBRIDS = new Set(['jamba', 'zamba', 'zamba2', 'bamba', 'falcon_h1', 'granitemoehybrid', 'nemotron_h', 'qwen3_next']);
  const SOURCES = Object.freeze({
    modelCards: 'https://huggingface.co/docs/hub/model-cards',
    configuration: 'https://huggingface.co/docs/transformers/main_classes/configuration',
    tokenizer: 'https://huggingface.co/docs/transformers/main_classes/tokenizer',
    heterogeneous: 'https://huggingface.co/docs/transformers/main/en/heterogeneous_configurations',
    llama: 'https://huggingface.co/docs/transformers/model_doc/llama',
    gemma2: 'https://huggingface.co/docs/transformers/model_doc/gemma2',
    qwen3: 'https://huggingface.co/docs/transformers/model_doc/qwen3',
    gguf: 'https://github.com/ggml-org/ggml/blob/master/docs/gguf.md',
    safetensors: 'https://huggingface.co/docs/safetensors/index#format'
  });

  function record(value) { return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
  function own(value, key) { return Object.prototype.hasOwnProperty.call(record(value), key); }
  function text(value, limit = 512) { return typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null; }
  function integer(value, min = 1, max = Number.MAX_SAFE_INTEGER) { return Number.isSafeInteger(value) && value >= min && value <= max ? value : null; }
  function finite(value, min = 0, max = Number.MAX_SAFE_INTEGER) { return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : null; }
  function bool(value) { return typeof value === 'boolean' ? value : null; }
  function list(value, limit = 128) { return Array.isArray(value) ? value.slice(0, limit) : []; }
  function strings(value, limit = 128) { return [...new Set(list(value, limit).map(item => text(item)).filter(Boolean))]; }
  function unique(values) { return [...new Set(values.filter(value => value !== null && value !== undefined))]; }
  function validModelId(value) {
    if (typeof value !== 'string' || value.length > 257) return false;
    const parts = value.split('/');
    return parts.length === 2 && parts.every(part => ID_PART.test(part) && part !== '.' && part !== '..');
  }
  function validFilePath(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
      value.split('/').every(part => part && part !== '.' && part !== '..' && !/[\u0000-\u001f\u007f\\]/.test(part));
  }
  function revision(value) { return typeof value === 'string' && SHA.test(value) ? value.toLowerCase() : null; }
  function isoDate(value) {
    if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d\d-\d\dT/.test(value)) return null;
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time).toISOString() : null;
  }
  function boundedValue(value, depth = 0) {
    if (value === null || value === undefined) return null;
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string') return value.slice(0, 2000);
    if (depth >= 4) return null;
    if (Array.isArray(value)) return value.slice(0, 32).map(item => boundedValue(item, depth + 1));
    const result = {};
    for (const key of Object.keys(record(value)).slice(0, 32)) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
      result[key.slice(0, 100)] = boundedValue(value[key], depth + 1);
    }
    return result;
  }
  function safeUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) return null;
    try {
      const url = new URL(value);
      return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }
  function candidate(value, source, path, status = 'reported', note = null) { return { value, source, path, status, note }; }
  function readAliases(object, keys, source, transform) {
    return keys.filter(key => own(object, key)).map(key => candidate(transform(object[key]), source, key)).filter(item => item.value !== null);
  }
  function canonical(value) { return JSON.stringify(value); }
  function dtype(value) {
    const v = text(value, 64);
    if (!v) return null;
    const normalized = v.toLowerCase().replace(/^torch\./, '');
    const aliases = { f16: 'float16', fp16: 'float16', bf16: 'bfloat16', f32: 'float32', fp32: 'float32', f64: 'float64', fp64: 'float64' };
    return own(aliases, normalized) ? aliases[normalized] : normalized;
  }

  function analyzeModel(rawInput) {
    const input = record(rawInput);
    const model = record(input.model);
    const acquisition = record(input.acquisition);
    const card = record(model.cardData || model.card_data);
    const apiConfig = record(model.config);
    const warnings = [];
    const evidence = [];
    const warn = message => { if (!warnings.includes(message) && warnings.length < 80) warnings.push(message); };
    const id = validModelId(model.id) ? model.id : validModelId(model.modelId) ? model.modelId : validModelId(input.id) ? input.id : null;
    const requestedId = validModelId(input.id) ? input.id : null;
    const identityMalformed = own(model, 'id') && !validModelId(model.id);
    const identityConflict = Boolean(identityMalformed || requestedId && id && requestedId !== id || validModelId(model.id) && validModelId(model.modelId) && model.id !== model.modelId);
    const apiRevision = revision(model.sha);
    const requestedRevision = revision(input.revision);
    const snapshotRevision = requestedRevision || apiRevision;
    const revisionConflict = Boolean(apiRevision && requestedRevision && apiRevision !== requestedRevision);
    const acquiredAt = isoDate(input.acquiredAt || acquisition.acquiredAt);
    const fixtureInput = acquisition.fixture ? boundedValue(acquisition.fixture) : null;
    const sourceRevisionConflicts = [];
    function sourceAllowed(name) {
      const status = text(record(acquisition[name]).status, 100);
      if (['error', 'failed', 'unavailable', 'cancelled', 'not-found', 'not-acquired', 'skipped', 'missing', 'aborted'].includes(status)) {
        if (name === 'tree' ? Array.isArray(input.files) && input.files.length : Object.keys(record(input[name])).length) warn(name + ' payload was excluded because its acquisition status is ' + status + '.');
        return false;
      }
      const rev = revision(record(acquisition[name]).revision);
      if (rev && snapshotRevision && rev !== snapshotRevision) {
        sourceRevisionConflicts.push(name);
        warn(name + ' was reported at a different revision and was excluded.');
        return false;
      }
      return true;
    }
    const suppliedConfig = sourceAllowed('config') ? record(input.config) : {};
    const tokenizerConfig = sourceAllowed('tokenizerConfig') ? record(input.tokenizerConfig) : {};
    const generation = sourceAllowed('generationConfig') ? record(input.generationConfig) : {};
    const adapterConfig = sourceAllowed('adapterConfig') ? record(input.adapterConfig) : {};
    const treeAllowed = sourceAllowed('tree');
    const modelAllowed = sourceAllowed('model');
    const pinned = Boolean(id && modelAllowed && snapshotRevision && apiRevision && !revisionConflict && !identityConflict && !sourceRevisionConflicts.length && !fixtureInput);
    const rootConfig = Object.keys(suppliedConfig).length ? suppliedConfig : apiConfig;
    const configSource = Object.keys(suppliedConfig).length ? 'config.json' : 'model-api.config';
    const nestedText = record(rootConfig.text_config);
    const cfg = Object.keys(nestedText).length ? nestedText : rootConfig;
    const cfgSource = configSource + (Object.keys(nestedText).length ? '.text_config' : '');
    const gguf = record(model.gguf);
    const safetensors = record(model.safetensors);
    function evidenceUrl(source) {
      if (!id || !pinned || fixtureInput) return null;
      const base = 'https://huggingface.co/' + id.split('/').map(encodeURIComponent).join('/');
      for (const file of ['config.json', 'tokenizer_config.json', 'generation_config.json', 'adapter_config.json']) {
        if (source && source.startsWith(file)) return snapshotRevision ? base + '/blob/' + snapshotRevision + '/' + file : null;
      }
      if (source && source.startsWith('model-api')) return 'https://huggingface.co/api/models/' + id.split('/').map(encodeURIComponent).join('/') + (snapshotRevision ? '/revision/' + snapshotRevision : '');
      if (source === 'model-card') return snapshotRevision ? base + '/blob/' + snapshotRevision + '/README.md' : null;
      if (source === 'revision-tree' || source === 'file manifest') return snapshotRevision ? base + '/tree/' + snapshotRevision : null;
      return null;
    }
    function emit(field, value, status, source, path, note) {
      if (evidence.length >= 160) return;
      evidence.push({ field, status, source: source || null, path: path || null, value: boundedValue(value), note: note || null, revision: pinned ? snapshotRevision : null, url: evidenceUrl(source) });
    }
    function pick(field, candidates, missingNote) {
      const available = candidates.filter(item => item && item.value !== null && item.value !== undefined);
      if (!available.length) {
        emit(field, null, 'missing', null, null, missingNote || 'Not available in acquired metadata.');
        return null;
      }
      if (unique(available.map(item => canonical(item.value))).length > 1) {
        for (const item of available) emit(field, item.value, 'conflicting', item.source, item.path, item.note);
        warn(field + ' has conflicting metadata; no value was selected.');
        return null;
      }
      for (const item of available.slice(0, 4)) emit(field, item.value, item.status, item.source, item.path, item.note);
      return available[0].value;
    }
    function conflicted(field) { return evidence.some(item => item.field === field && item.status === 'conflicting'); }
    function numberField(field, keys, max = 1000000000) { return pick(field, readAliases(cfg, keys, cfgSource, value => integer(value, 1, max))); }
    emit('identity.id', id, identityConflict ? 'conflicting' : id ? 'reported' : 'missing', 'model-api', 'id', id ? null : 'A case-sensitive owner/model identifier is required.');
    emit('identity.revision', snapshotRevision, revisionConflict || sourceRevisionConflicts.length ? 'conflicting' : pinned ? 'reported' : 'missing', 'model-api', 'sha', revisionConflict ? 'Requested revision and API SHA differ.' : pinned ? 'Repository revision observed in the API response.' : 'No matching, consistent API-qualified immutable revision.');
    if (revisionConflict) warn('Requested revision differs from the API SHA. This snapshot is not revision-consistent and download pins must not be trusted.');
    if (!pinned) warn('The metadata snapshot is not qualified by a matching repository SHA. Mutable or imported metadata is not proof of an immutable revision.');
    if (!id) warn('Invalid or missing model identifier. Model links and downloads must be disabled.');
    if (identityConflict) warn('Requested and reported model identifiers differ. Case-sensitive repository identity is not qualified.');

    const classNames = unique(strings(rootConfig.architectures, 16).concat(strings(cfg.architectures, 16)));
    const typeCandidates = readAliases(cfg, ['model_type'], cfgSource, value => text(value, 100));
    if (!typeCandidates.length && !Object.keys(nestedText).length && text(gguf.architecture, 100)) typeCandidates.push(candidate(text(gguf.architecture, 100), 'model-api.gguf', 'architecture'));
    const modelType = pick('architecture.modelType', typeCandidates);
    emit('architecture.classNames', classNames, classNames.length ? 'reported' : 'missing', configSource, 'architectures', null);
    const architecture = {
      name: classNames[0] || modelType, modelType, classNames, configScope: cfgSource,
      kind: 'unknown', attentionType: 'unknown', kvCacheKind: 'unknown',
      isEncoderDecoder: bool(rootConfig.is_encoder_decoder) ?? bool(cfg.is_encoder_decoder),
      numLayers: numberField('architecture.numLayers', ['num_hidden_layers', 'n_layer', 'num_layers', 'n_layers']),
      hiddenSize: numberField('architecture.hiddenSize', ['hidden_size', 'n_embd', 'd_model', 'dim']),
      attentionHeads: numberField('architecture.attentionHeads', ['num_attention_heads', 'n_head', 'num_heads', 'n_heads']),
      kvHeads: numberField('architecture.kvHeads', ['num_key_value_heads', 'num_kv_heads', 'n_head_kv', 'n_kv_heads']),
      headDim: numberField('architecture.headDim', ['head_dim', 'attention_head_dim']),
      numExperts: numberField('architecture.numExperts', ['num_local_experts', 'num_experts', 'n_routed_experts']),
      expertsPerToken: numberField('architecture.expertsPerToken', ['num_experts_per_tok', 'num_experts_per_token', 'moe_top_k']),
      customCode: Object.keys(record(rootConfig.auto_map)).length > 0 || Object.keys(record(cfg.auto_map)).length > 0,
      heterogeneous: false,
      multimodal: Object.keys(nestedText).length > 0 || Object.keys(record(rootConfig.vision_config)).length > 0 || Object.keys(record(rootConfig.audio_config)).length > 0
    };
    const mt = (modelType || '').toLowerCase();
    const configClass = classNames.join(' ');
    if (architecture.isEncoderDecoder === true || ENCODER_DECODERS.has(mt)) {
      architecture.kind = 'encoder-decoder'; architecture.isEncoderDecoder = true; architecture.kvCacheKind = 'encoder-decoder';
    } else if (STATE_SPACE.has(mt)) {
      architecture.kind = 'state-space'; architecture.attentionType = 'none'; architecture.kvCacheKind = 'none';
    } else if (HYBRIDS.has(mt)) {
      architecture.kind = 'hybrid'; architecture.attentionType = 'hybrid'; architecture.kvCacheKind = 'hybrid';
    } else if (ENCODERS.has(mt) && !/ForCausalLM/.test(configClass)) {
      architecture.kind = 'encoder-only'; architecture.kvCacheKind = 'none';
    } else if (DECODERS.has(mt) || /ForCausalLM|GPT2LMHeadModel|LMHeadModel/.test(configClass)) {
      architecture.kind = 'decoder-only'; architecture.isEncoderDecoder = false;
    }
    const layerTypes = strings(cfg.layer_types, 4096);
    if (Object.keys(record(cfg.per_layer_config)).length || list(cfg.block_configs, 4096).length || layerTypes.length && unique(layerTypes).length > 1) {
      architecture.heterogeneous = true;
      if (architecture.kind === 'decoder-only') architecture.kvCacheKind = 'hybrid';
      warn('Layer-specific or mixed attention configuration is present. A uniform full-stack KV-cache formula is not sufficient.');
    }
    const mla = integer(cfg.kv_lora_rank) !== null || integer(cfg.qk_rope_head_dim) !== null || /deepseek_v[23]/.test(mt);
    if (mla) {
      architecture.attentionType = 'mla'; architecture.kvCacheKind = 'mla';
      warn('Latent attention requires a runtime-specific cache representation. Conventional key/value-head sizing must not be used.');
    } else if (architecture.kind === 'decoder-only' && DECODERS.has(mt)) {
      const multiQuery = bool(cfg.multi_query);
      const mptHeads = integer(record(cfg.attn_config).kv_n_heads);
      if (architecture.kvHeads === null && !conflicted('architecture.kvHeads') && mptHeads !== null) {
        architecture.kvHeads = mptHeads; emit('architecture.kvHeads', mptHeads, 'reported', cfgSource, 'attn_config.kv_n_heads', null);
      }
      if (architecture.kvHeads === null && !conflicted('architecture.kvHeads') && multiQuery === true && cfg.new_decoder_architecture !== true) {
        architecture.kvHeads = 1; emit('architecture.kvHeads', 1, 'inferred', cfgSource, 'multi_query', 'One KV head follows from the explicit multi-query flag.');
      }
      if (architecture.kvHeads === null && !conflicted('architecture.kvHeads') && architecture.attentionHeads !== null && MHA_DEFAULTS.has(mt) && multiQuery !== true) {
        architecture.kvHeads = architecture.attentionHeads; emit('architecture.kvHeads', architecture.kvHeads, 'inferred', cfgSource, 'model_type', 'Known conventional MHA family default; confirm the target runtime configuration.');
      }
      if (architecture.headDim === null && !conflicted('architecture.headDim') && HEAD_DIM_FROM_HIDDEN.has(mt) && architecture.hiddenSize && architecture.attentionHeads && architecture.hiddenSize % architecture.attentionHeads === 0) {
        architecture.headDim = architecture.hiddenSize / architecture.attentionHeads; emit('architecture.headDim', architecture.headDim, 'inferred', cfgSource, 'hidden_size / num_attention_heads', 'Conventional attention projection assumption for the declared model family.');
      }
      if (architecture.attentionHeads && architecture.kvHeads) {
        if (architecture.kvHeads > architecture.attentionHeads || architecture.attentionHeads % architecture.kvHeads !== 0) {
          warn('Attention and key/value head counts are inconsistent; conventional KV-cache analysis is unavailable.');
          emit('architecture.attentionType', null, 'conflicting', cfgSource, 'num_attention_heads,num_key_value_heads', 'KV heads must divide query heads for this supported conventional layout.');
        } else {
          architecture.attentionType = architecture.kvHeads === architecture.attentionHeads ? 'mha' : architecture.kvHeads === 1 ? 'mqa' : 'gqa';
          if (!architecture.heterogeneous) architecture.kvCacheKind = 'standard';
        }
      }
    }
    if (architecture.kind === 'unknown') warn('Architecture family is unknown. No runtime compatibility or conventional KV-cache layout is inferred from the repository name.');
    if (architecture.customCode) warn('The configuration advertises custom code. This reader does not execute it; runtime support requires separate review.');
    if (architecture.multimodal) warn('Text-backbone dimensions do not account for all vision, audio, projector, or other modality components.');
    if (architecture.numExperts !== null && architecture.expertsPerToken !== null && architecture.expertsPerToken > architecture.numExperts) warn('Experts selected per token exceed the reported expert count.');
    emit('architecture.kind', architecture.kind, architecture.kind === 'unknown' ? 'missing' : 'inferred', cfgSource, 'model_type,architectures,is_encoder_decoder', 'Classification of reported configuration, not a runtime execution test.');
    if (architecture.attentionType !== 'unknown') emit('architecture.attentionType', architecture.attentionType, 'inferred', cfgSource, 'attention configuration', null);

    const quantConfig = record(cfg.quantization_config || rootConfig.quantization_config || apiConfig.quantization_config);
    const quantSource = own(cfg, 'quantization_config') ? cfgSource + '.quantization_config' : own(rootConfig, 'quantization_config') ? configSource + '.quantization_config' : 'model-api.config.quantization_config';
    const methodAliases = { autoawq: 'awq', auto_gptq: 'gptq', bnb: 'bitsandbytes', bitsandbytes_4bit: 'bitsandbytes', bitsandbytes_8bit: 'bitsandbytes' };
    let method = pick('quantization.method', readAliases(quantConfig, ['quant_method', 'quantization_method', 'method'], quantSource, value => {
      const name = text(value, 100);
      return name ? own(methodAliases, name.toLowerCase()) ? methodAliases[name.toLowerCase()] : name.toLowerCase() : null;
    }));
    if (!method && !conflicted('quantization.method') && [quantConfig.load_in_4bit, quantConfig.load_in_8bit, quantConfig._load_in_4bit, quantConfig._load_in_8bit].includes(true)) method = 'bitsandbytes';
    const bitCandidates = readAliases(quantConfig, ['bits', 'w_bit', 'weight_bits'], quantSource, value => finite(value, 1, 64));
    if (quantConfig.load_in_4bit === true || quantConfig._load_in_4bit === true) bitCandidates.push(candidate(4, quantSource, 'load_in_4bit'));
    if (quantConfig.load_in_8bit === true || quantConfig._load_in_8bit === true) bitCandidates.push(candidate(8, quantSource, 'load_in_8bit'));
    const quantBits = pick('quantization.bits', bitCandidates);
    const quantization = { method, bits: quantBits, families: [], variants: [], groupSize: integer(quantConfig.group_size, 1), computeDtype: text(quantConfig.bnb_4bit_compute_dtype || quantConfig.compute_dtype, 100) };
    if (method === 'bitsandbytes' && !text(quantConfig.quant_method)) emit('quantization.method', method, 'inferred', quantSource, 'load_in_4bit,load_in_8bit', 'Derived from explicit bitsandbytes loading flags.');

    const dtypeCounts = {};
    const dtypeKeys = Object.keys(record(safetensors.parameters));
    const incompleteDtypeCounts = dtypeKeys.length > 64 || dtypeKeys.some(key => key.length > 32 || ['__proto__', 'constructor', 'prototype'].includes(key) || integer(safetensors.parameters[key], 0) === null);
    for (const key of dtypeKeys.slice(0, 64)) {
      if (key.length > 32 || ['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      const count = integer(safetensors.parameters[key], 0);
      if (count !== null) dtypeCounts[key] = count;
    }
    const counts = Object.values(dtypeCounts);
    const sumCount = counts.length && !incompleteDtypeCounts ? counts.reduce((sum, value) => sum + value, 0) : null;
    if (incompleteDtypeCounts) warn('Safetensors dtype counts are malformed or exceed the analysis bound; partial counts are not summed into a model total.');
    const reportedStored = integer(safetensors.total);
    const storedTensorElements = reportedStored || (Number.isSafeInteger(sumCount) && sumCount > 0 ? sumCount : null);
    const packedQuant = Object.keys(quantConfig).length > 0 || Object.keys(dtypeCounts).some(key => /^(?:I|U)\d/.test(key));
    const rawWeightPaths = list(input.files, MAX_FILES).concat(list(model.siblings, MAX_FILES)).map(item => record(item).path || record(item).rfilename).filter(path => typeof path === 'string' && fileFormat(path));
    const adapterOnlyFiles = rawWeightPaths.length > 0 && rawWeightPaths.every(path => /(?:^|\/)(?:adapter_model|adapter[._-])/i.test(path));
    const adapterOnly = Boolean(text(adapterConfig.peft_type) || card.base_model_relation === 'adapter' || adapterOnlyFiles);
    const paramCandidates = [];
    if (!adapterOnly && integer(gguf.total) !== null) paramCandidates.push(candidate(gguf.total, 'model-api.gguf', 'total'));
    if (!adapterOnly && integer(cfg.num_parameters) !== null) paramCandidates.push(candidate(cfg.num_parameters, cfgSource, 'num_parameters'));
    if (!adapterOnly && integer(cfg.total_parameters) !== null) paramCandidates.push(candidate(cfg.total_parameters, cfgSource, 'total_parameters'));
    const usingStoredTensorProxy = paramCandidates.length === 0 && storedTensorElements !== null && !packedQuant && !adapterOnly;
    if (usingStoredTensorProxy) {
      paramCandidates.push(candidate(storedTensorElements, 'model-api.safetensors', reportedStored ? 'total' : 'parameters', 'inferred', 'Reported stored tensor elements are used as a parameter-count proxy for an uncompressed checkpoint. Buffers and shared tensors can make this differ from unique model or trainable parameters; no correction is inferred.'));
      if (reportedStored && Number.isSafeInteger(sumCount) && sumCount > 0 && sumCount !== reportedStored) paramCandidates.push(candidate(sumCount, 'model-api.safetensors', 'parameters', 'inferred', 'Dtype counts conflict with the separately reported stored-tensor total.'));
    }
    const totalParameters = pick('parameters.total', paramCandidates, adapterOnly ? 'Adapter weights require a separately qualified base model; no full deployment parameter total is inferred.' : packedQuant ? 'Packed tensor counts are not the original model parameter count.' : 'No explicit total parameter metadata. Repository name sizes are not accepted as totals.');
    const totalIsProxy = totalParameters === null ? null : usingStoredTensorProxy;
    const totalBasis = totalParameters === null ? null : totalIsProxy ? 'stored-tensor-proxy' : 'reported-parameter-count';
    if (totalIsProxy) warn('The parameter count is a stored-tensor proxy, not an independently established unique model or trainable parameter count. Buffers and shared tensors can change its relationship to resident weights.');
    if (totalParameters !== null && !totalIsProxy && storedTensorElements !== null && totalParameters !== storedTensorElements) warn('Reported model parameters and stored tensor elements have different counts. The explicit parameter total is retained separately; buffers, shared tensors or quantization can explain different counting bases.');
    if (reportedStored && Number.isSafeInteger(sumCount) && sumCount > 0 && sumCount !== reportedStored) warn('Safetensors total differs from the sum of reported dtype counts. Stored-tensor metadata is inconsistent.');
    if (packedQuant && storedTensorElements !== null) warn('Safetensors includes a packed quantization method or integer tensor storage. Tensor elements are retained separately and not substituted for the original parameter count.');
    const activeParameters = pick('parameters.active', readAliases(cfg, ['num_active_parameters', 'active_parameters'], cfgSource, value => integer(value)));
    let dtypeCandidates = readAliases(cfg, ['dtype', 'torch_dtype'], cfgSource, dtype);
    if (!dtypeCandidates.length && cfg !== rootConfig) dtypeCandidates = readAliases(rootConfig, ['dtype', 'torch_dtype'], configSource, dtype);
    const parameterDtype = pick('parameters.dtype', dtypeCandidates);
    const parameters = { total: totalParameters, totalBasis, totalIsProxy, active: activeParameters, storedTensorElements, dtypeCounts, dtype: parameterDtype, source: totalParameters === null ? null : paramCandidates[0].source, scope: adapterOnly ? 'adapter' : totalParameters !== null ? 'model' : 'unknown', adapterParameters: adapterOnly && !packedQuant ? storedTensorElements : null, isMoE: architecture.numExperts !== null ? architecture.numExperts > 1 : /moe|mixtral|dbrx|deepseek_v[23]/.test(mt) ? true : null };
    if (activeParameters && totalParameters && activeParameters > totalParameters) warn('Reported active parameter count exceeds the total parameter count.');
    if (adapterOnly) warn('This is an adapter checkpoint. Its own tensor count and files exclude the required base model.');
    if (parameters.isMoE) warn('Mixture-of-experts active parameters do not replace total resident model weights.');

    const contextCandidates = readAliases(cfg, ['max_position_embeddings', 'n_positions', 'max_seq_len', 'max_sequence_length', 'max_seq_length', 'seq_length'], cfgSource, value => integer(value, 1, MAX_CONTEXT_TOKENS));
    if (integer(gguf.context_length, 1, MAX_CONTEXT_TOKENS) !== null) contextCandidates.push(candidate(gguf.context_length, 'model-api.gguf', 'context_length'));
    const configuredContext = pick('context.maxTokens', contextCandidates);
    const tokenizerMaxTokens = integer(tokenizerConfig.model_max_length, 1, MAX_CONTEXT_TOKENS);
    const rawTokenizerLimit = tokenizerConfig.model_max_length;
    if (typeof rawTokenizerLimit === 'number' && rawTokenizerLimit > MAX_CONTEXT_TOKENS) warn('Tokenizer model_max_length is a sentinel or exceeds the supported analysis bound; it is not treated as a usable context length.');
    if (configuredContext && tokenizerMaxTokens && configuredContext !== tokenizerMaxTokens) warn('Tokenizer and model configuration declare different length limits. Neither is a measured usable-context guarantee.');
    const ropeValue = record(cfg.rope_scaling || cfg.rope_parameters);
    const rope = Object.keys(ropeValue).length ? boundedValue(ropeValue) : null;
    const context = {
      maxTokens: configuredContext, tokenizerMaxTokens, rope,
      slidingWindow: integer(cfg.sliding_window, 1, MAX_CONTEXT_TOKENS),
      slidingWindowEnabled: bool(cfg.use_sliding_window),
      generationMaxLength: integer(generation.max_length, 1, MAX_CONTEXT_TOKENS),
      generationMaxNewTokens: integer(generation.max_new_tokens, 1, MAX_CONTEXT_TOKENS),
      interpretation: 'Declared configuration limit; runtime, memory, prompt/output allocation, and model quality require separate validation.'
    };
    if (rope) warn('RoPE scaling is retained as configuration evidence. Its factor is not multiplied into the declared context limit automatically.');
    if (context.slidingWindow) warn('Sliding-window metadata is not used to assume a smaller cache: cache allocation and global-attention layers depend on the runtime.');
    emit('context.tokenizerMaxTokens', tokenizerMaxTokens, tokenizerMaxTokens === null ? 'missing' : 'reported', 'tokenizer_config.json', 'model_max_length', rawTokenizerLimit > MAX_CONTEXT_TOKENS ? 'Sentinel or unsupported bound excluded.' : null);

    const rawTemplate = tokenizerConfig.chat_template;
    const templates = typeof rawTemplate === 'string' ? [{ name: 'default', template: rawTemplate }] : Array.isArray(rawTemplate) ? rawTemplate.slice(0, 32).filter(item => text(record(item).name) && typeof record(item).template === 'string') : [];
    const templateValid = rawTemplate === null || typeof rawTemplate === 'string' || Array.isArray(rawTemplate) && rawTemplate.every(item => text(record(item).name) && typeof record(item).template === 'string');
    const templatePresent = own(tokenizerConfig, 'chat_template') && templateValid ? templates.some(item => item.template.length > 0) : null;
    if (own(tokenizerConfig, 'chat_template') && !templateValid) warn('The chat_template field has an unsupported or malformed representation; template presence remains unknown.');
    const specialTokens = {};
    for (const key of ['bos_token', 'eos_token', 'unk_token', 'pad_token', 'sep_token', 'cls_token', 'mask_token']) {
      const value = tokenizerConfig[key];
      const token = text(value, 512) || text(record(value).content, 512);
      if (token) specialTokens[key] = token;
    }
    function tokenIds(value) {
      if (Array.isArray(value)) return value.length <= 128 && value.every(item => integer(item, 0) !== null) ? value.slice() : null;
      return integer(value, 0);
    }
    const specialTokenIds = {}, generationSpecialTokenIds = {};
    for (const key of ['bos_token_id', 'eos_token_id', 'pad_token_id', 'decoder_start_token_id']) {
      const configured = tokenIds(cfg[key]), generated = tokenIds(generation[key]);
      if (configured !== null) specialTokenIds[key] = configured;
      if (generated !== null) generationSpecialTokenIds[key] = generated;
    }
    const tokenizer = {
      className: text(tokenizerConfig.tokenizer_class || cfg.tokenizer_class || record(apiConfig.tokenizer_config).tokenizer_class, 128),
      vocabSize: integer(cfg.vocab_size) || integer(tokenizerConfig.vocab_size),
      modelMaxLength: tokenizerMaxTokens,
      chatTemplatePresent: templatePresent,
      chatTemplateNames: templates.map(item => text(item.name, 128)).filter(Boolean),
      chatTemplateCharacters: templates.length ? templates.reduce((sum, item) => sum + item.template.length, 0) : null,
      specialTokens, specialTokenIds, generationSpecialTokenIds,
      paddingSide: ['left', 'right'].includes(tokenizerConfig.padding_side) ? tokenizerConfig.padding_side : null,
      truncationSide: ['left', 'right'].includes(tokenizerConfig.truncation_side) ? tokenizerConfig.truncation_side : null,
      trustRemoteCodeRequested: tokenizerConfig.trust_remote_code === true || Object.keys(record(tokenizerConfig.auto_map)).length > 0
    };
    emit('tokenizer.className', tokenizer.className, tokenizer.className ? 'reported' : 'missing', 'tokenizer_config.json', 'tokenizer_class', null);
    emit('tokenizer.vocabSize', tokenizer.vocabSize, tokenizer.vocabSize ? 'reported' : 'missing', integer(cfg.vocab_size) ? cfgSource : 'tokenizer_config.json', 'vocab_size', 'Configuration vocabulary size may include padding and differ from the tokenizer vocabulary plus added tokens.');
    emit('tokenizer.chatTemplate', templatePresent, templatePresent === null ? 'missing' : 'reported', 'tokenizer_config.json', 'chat_template', 'Presence only; templates are not executed and their suitability is not certified.');
    if (tokenizer.trustRemoteCodeRequested) warn('Tokenizer metadata requests custom code; no tokenizer code or template is executed by this workstation.');

    const files = analyzeFiles(treeAllowed ? input.files : null, model.siblings, {
      method, bits: quantBits,
      manifestComplete: treeAllowed && typeof acquisition.manifestComplete === 'boolean' ? acquisition.manifestComplete : null,
      warn
    });
    quantization.variants = files.variants;
    quantization.families = unique((method ? [method] : []).concat(files.variants.map(item => item.format === 'gguf' ? 'gguf' : item.quantization)));
    if (!method && !conflicted('quantization.method') && files.variants.length === 1 && files.variants[0].quantization) {
      quantization.method = files.variants[0].quantization;
      emit('quantization.method', quantization.method, 'inferred', 'file manifest', 'filenames', 'Label inferred from the filename, not inspected tensor types.');
    }
    if (quantBits === null && !conflicted('quantization.bits') && files.variants.length === 1 && files.variants[0].bits !== null) {
      quantization.bits = files.variants[0].bits;
      emit('quantization.bits', quantization.bits, 'inferred', 'file manifest', 'filenames', 'Nominal filename bit class; effective storage includes mixed tensor types and overhead.');
    }
    emit('files.manifest', files.totalFiles, files.totalFiles ? 'reported' : 'missing', treeAllowed && Array.isArray(input.files) ? 'revision-tree' : 'model-api', treeAllowed && Array.isArray(input.files) ? 'files' : 'siblings', files.manifestComplete === true ? 'Caller reports complete manifest traversal.' : 'Manifest completeness is not established.');
    if (files.variants.length) emit('files.variants', files.variants.map(item => ({ id: item.id, format: item.format, quantization: item.quantization, bytes: item.bytes, complete: item.complete })), 'inferred', 'file manifest', 'paths,sizes', 'Filename grouping is a research aid; it does not certify that all runtime files are present.');

    const lineage = analyzeLineage(card, cfg, adapterConfig, id, snapshotRevision, acquiredAt, acquisition, warn);
    emit('lineage.parents', lineage.parents.map(item => ({ id: item.id, relation: item.relation })), lineage.parents.length ? 'reported' : 'missing', 'model-card', 'base_model,base_model_relation', 'Publisher-declared relationships; no parent parameters, tokenizer, scores, license, or revision are inherited.');
    if (lineage.parents.some(parent => parent.relation === 'unknown')) warn('A base-model relation is reported without a qualified relation type. It is not assumed to be a fine-tune or a quantization.');

    const required = ['identity.id', 'identity.revision', 'architecture.modelType', 'architecture.kind', 'parameters.total', 'architecture.numLayers', 'architecture.attentionHeads', 'architecture.kvHeads', 'architecture.headDim', 'context.maxTokens', 'tokenizer.className', 'tokenizer.chatTemplate', 'files.manifest'];
    const missing = [], conflicting = [], unverified = [];
    for (const field of required) {
      const entries = evidence.filter(item => item.field === field);
      if (entries.some(item => item.status === 'conflicting')) conflicting.push(field);
      else if (!entries.some(item => item.status === 'reported' || item.status === 'inferred')) missing.push(field);
      else if (entries.some(item => item.status === 'inferred')) unverified.push(field);
    }
    const known = required.length - missing.length - conflicting.length;
    const completeness = { known, total: required.length, percent: Math.round(100 * known / required.length), missing, conflicting, unverified, interpretation: 'Availability of selected research fields, not correctness, model quality, or deployment confidence. Inferred fields are identified separately; reported fields are not independently verified.' };
    const fixture = fixtureInput;
    if (fixture) warn('Fixture evidence is an offline example and must not be presented as a live Hub acquisition.');
    return {
      schemaVersion: SCHEMA_VERSION, id, revision: snapshotRevision, pinned, acquiredAt,
      architecture, parameters, context, tokenizer, quantization, lineage, files,
      evidence, warnings, completeness, fixture,
      libraryName: text(model.library_name || card.library_name, 100),
      pipelineTag: text(model.pipeline_tag, 100),
      license: text(card.license, 200),
      acquisition: compactAcquisition(acquisition)
    };
  }

  function compactAcquisition(value) {
    const result = {};
    for (const key of ['model', 'config', 'tokenizerConfig', 'generationConfig', 'adapterConfig', 'tree']) {
      const entry = record(value[key]);
      if (!Object.keys(entry).length) continue;
      result[key] = { status: text(entry.status, 100), url: safeUrl(entry.url), revision: revision(entry.revision), error: text(entry.error, 1000), pages: integer(entry.pages, 0, 100), bytes: integer(entry.bytes, 0), truncated: bool(entry.truncated) };
    }
    result.manifestComplete = bool(value.manifestComplete);
    if (value.fixture) result.fixture = boundedValue(value.fixture);
    return result;
  }

  function fileFormat(path) {
    if (/\.gguf$/i.test(path)) return 'gguf';
    if (/\.safetensors$/i.test(path)) return 'safetensors';
    if (/\.bin$/i.test(path)) return 'pytorch';
    if (/\.onnx(?:_data)?$/i.test(path)) return 'onnx';
    if (/\.(?:pt|pth|ckpt)$/i.test(path)) return 'checkpoint';
    if (/\.(?:h5|msgpack)$/i.test(path)) return 'other-weights';
    return null;
  }
  function filenameQuantization(path) {
    const name = path.split('/').pop().toUpperCase();
    const match = name.match(/(?:^|[._-])((?:IQ[1-4]_[A-Z0-9_]+)|(?:Q[2-8]_[A-Z0-9_]+)|(?:BF16|F16|FP16|F32|FP32))(?:[.-]|$)/);
    if (!match) return { label: null, bits: null };
    const label = match[1].replace(/_(?:OF|[0-9]{5}).*$/, '');
    const nominal = label.match(/^(?:I?Q)([1-8])/);
    const bits = nominal ? Number(nominal[1]) : /(?:BF|FP|F)16$/.test(label) ? 16 : /(?:FP|F)32$/.test(label) ? 32 : null;
    return { label, bits };
  }
  function analyzeFiles(rawFiles, rawSiblings, options) {
    const { method, bits, warn } = options;
    let manifestComplete = options.manifestComplete;
    const map = new Map();
    let invalid = 0;
    for (const rawEntries of [rawSiblings, rawFiles]) {
      for (const raw of list(rawEntries, MAX_FILES)) {
        const entry = record(raw);
        const path = entry.path || entry.rfilename;
        if (!validFilePath(path) || (entry.type && entry.type !== 'file')) { invalid++; continue; }
        const previous = map.get(path);
        if (!previous && map.size >= MAX_FILES) { manifestComplete = false; continue; }
        const size = integer(entry.size, 0) ?? integer(record(entry.lfs).size, 0);
        const format = fileFormat(path);
        const canonicalModel = !path.includes('/') && /^(?:model|pytorch_model)(?:[._-]|$)/i.test(path) || format === 'gguf';
        const role = /(?:^|\/)(?:adapter_model|adapter[._-])/i.test(path) ? 'adapter' : /(?:^|\/)(?:mmproj|projector)[._-]/i.test(path) ? 'projector' : format ? (canonicalModel ? 'model' : 'unknown') : 'support';
        const sizeConflict = previous && (previous.sizeConflict || size !== null && previous.size !== null && size !== previous.size);
        if (sizeConflict) warn('Conflicting file sizes for ' + path + '; size is unavailable.');
        const oid = text(record(entry.lfs).oid, 72);
        const lfsSha256 = oid && /^(?:sha256:)?[a-f0-9]{64}$/i.test(oid) ? oid.replace(/^sha256:/i, '').toLowerCase() : null;
        const blobId = revision(entry.oid || entry.blobId);
        const contentConflict = Boolean(previous && (previous.contentConflict || lfsSha256 && previous.lfsSha256 && lfsSha256 !== previous.lfsSha256 || blobId && previous.blobId && blobId !== previous.blobId));
        if (contentConflict) warn('Conflicting content identities for ' + path + '; hashes are unavailable.');
        map.set(path, { path, size: sizeConflict ? null : size ?? (previous && previous.size) ?? null, format, weight: Boolean(format), role, sizeConflict: Boolean(sizeConflict), contentConflict, lfsSha256: contentConflict ? null : lfsSha256 || previous && previous.lfsSha256 || null, blobId: contentConflict ? null : blobId || previous && previous.blobId || null });
      }
      if (Array.isArray(rawEntries) && rawEntries.length > MAX_FILES) {
        manifestComplete = false;
        warn('File manifest was truncated at the analysis bound of ' + MAX_FILES + ' entries.');
      }
    }
    if (invalid) warn(invalid + ' invalid or non-file manifest entries were excluded.');
    const entries = [...map.values()].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    const groups = new Map();
    for (const entry of entries) {
      if (!entry.weight || /(?:^|\/)(?:optimizer|training_args|scheduler|rng_state)(?:[._-]|$)/i.test(entry.path)) continue;
      const split = entry.path.match(/^(.*?)[.-](\d{5})-of-(\d{5})(\.[^.]+)$/i);
      const groupPath = split ? split[1] + '-*-of-' + split[3] + split[4] : entry.path;
      const key = entry.format + ':' + groupPath;
      if (!groups.has(key)) groups.set(key, { key, groupPath, entries: [], splitTotal: split ? Number(split[3]) : null, shardNumbers: [], invalidSplit: false });
      const group = groups.get(key);
      group.entries.push(entry);
      if (split) {
        group.shardNumbers.push(Number(split[2]));
        if (Number(split[2]) < 1 || Number(split[2]) > Number(split[3]) || Number(split[3]) > MAX_FILES) group.invalidSplit = true;
      }
    }
    const variants = [];
    for (const group of groups.values()) {
      const entry = group.entries[0];
      const nameQuant = filenameQuantization(group.groupPath);
      const variantMethod = entry.format === 'gguf' ? nameQuant.label : method;
      const variantBits = entry.format === 'gguf' ? nameQuant.bits : bits;
      const knownBytes = group.entries.reduce((sum, item) => sum + (item.size || 0), 0);
      const allSizes = group.entries.every(item => item.size !== null);
      const shardComplete = group.splitTotal !== null ? !group.invalidSplit && group.entries.length === group.splitTotal && new Set(group.shardNumbers).size === group.splitTotal : null;
      let complete = group.splitTotal !== null ? shardComplete : entry.format === 'gguf' ? true : null;
      if (group.entries.some(item => item.size === 0 || item.sizeConflict || item.contentConflict)) complete = false;
      variants.push({
        id: group.key, label: group.groupPath, format: entry.format,
        quantization: variantMethod, bits: variantBits,
        files: group.entries.map(item => item.path),
        bytes: allSizes && Number.isSafeInteger(knownBytes) && complete !== false ? knownBytes : null,
        knownBytes: Number.isSafeInteger(knownBytes) ? knownBytes : null,
        complete, role: entry.role, expectedShards: group.splitTotal, presentShards: group.entries.length,
        evidenceStatus: 'filename-inferred',
        notes: [
          entry.format === 'gguf' && nameQuant.label ? 'Quantization label and nominal bits come from filenames, not parsed tensor types; mixed tensor encodings and block overhead can differ.' : 'Format comes from filenames; checkpoint contents have not been inspected.',
          complete === false ? 'Shard sequence is incomplete, invalid, empty, or has conflicting file-size or content evidence.' : 'Grouping does not establish that tokenizer, configuration, adapters, or auxiliary components are complete.'
        ]
      });
      if (complete === false) warn('Incomplete or invalid weight group: ' + group.groupPath + '.');
    }
    if (variants.length > 1) warn('The repository contains multiple weight candidates. Alternate formats, quantizations, adapters, and components are not summed into one deployment.');
    const knownBytes = entries.reduce((sum, entry) => sum + (entry.size || 0), 0);
    return { entries, variants, manifestComplete, knownBytes: Number.isSafeInteger(knownBytes) ? knownBytes : null, totalFiles: entries.length };
  }

  function analyzeLineage(card, cfg, adapterConfig, id, currentRevision, acquiredAt, acquisition, warn) {
    const parents = new Map();
    const validRelations = new Set(['adapter', 'merge', 'quantized', 'finetune']);
    const rawRelation = text(card.base_model_relation, 100);
    const relation = validRelations.has(rawRelation) ? rawRelation : 'unknown';
    function addParent(parentId, parentRelation, parentRevision, source) {
      if (!validModelId(parentId)) { warn('An invalid base-model identifier was excluded from lineage.'); return; }
      if (parentId === id) { warn('The model declares itself as its own base; this self-cycle was excluded.'); return; }
      const previous = parents.get(parentId);
      if (!previous) { parents.set(parentId, { id: parentId, relation: parentRelation, revision: parentRevision, source, evidenceStatus: 'reported', sources: [source] }); return; }
      if (!previous.sources.includes(source)) previous.sources.push(source);
      if (previous.relation === 'unknown' && previous.evidenceStatus !== 'conflicting') previous.relation = parentRelation;
      else if (parentRelation !== 'unknown' && previous.relation !== parentRelation) { previous.relation = 'unknown'; previous.evidenceStatus = 'conflicting'; warn('Conflicting relation types for base model ' + parentId + '.'); }
      if (parentRevision && previous.revision && previous.revision !== parentRevision) { previous.revision = null; previous.evidenceStatus = 'conflicting'; warn('Conflicting base-model revisions for ' + parentId + '.'); }
      else if (parentRevision && previous.evidenceStatus !== 'conflicting') previous.revision = parentRevision;
    }
    const declared = Array.isArray(card.base_model) ? card.base_model.slice(0, 64) : card.base_model ? [card.base_model] : [];
    for (const base of declared) addParent(typeof base === 'string' ? base : record(base).id || record(base).model, relation, revision(record(base).revision), 'model-card.base_model');
    for (const [source, adapter] of [['adapter_config.json', adapterConfig], ['config', cfg]]) {
      const adapterBase = text(adapter.base_model_name_or_path, 257);
      if (adapterBase) addParent(adapterBase, own(adapter, 'peft_type') ? 'adapter' : 'unknown', revision(adapter.revision), source + '.base_model_name_or_path');
    }
    const newVersion = validModelId(card.new_version) ? card.new_version : null;
    if (newVersion === id) warn('new_version points back to the same model.');
    const observedRevisions = [];
    const seen = new Set();
    for (const observation of list(acquisition.observedRevisions, 100)) {
      const rev = revision(record(observation).revision);
      if (!rev || seen.has(rev)) continue;
      seen.add(rev);
      observedRevisions.push({ revision: rev, acquiredAt: isoDate(record(observation).acquiredAt), source: text(record(observation).source, 100) || 'local observation' });
    }
    if (currentRevision && !seen.has(currentRevision)) observedRevisions.push({ revision: currentRevision, acquiredAt, source: 'current snapshot' });
    return { parents: [...parents.values()], newVersion: newVersion === id ? null : newVersion, observedRevisions, historyComplete: false, interpretation: 'Declared derivation and locally observed revisions. Observations do not establish commit ancestry or a complete history.' };
  }

  function compareSnapshots(previous, next) {
    if (!previous || !next || previous.schemaVersion !== SCHEMA_VERSION || next.schemaVersion !== SCHEMA_VERSION) throw new Error('Two supported metadata reports are required.');
    if (!validModelId(previous.id) || previous.id !== next.id) throw new Error('Revision comparison requires the same exact model identifier.');
    const fields = ['architecture.modelType', 'architecture.kind', 'architecture.attentionType', 'architecture.numLayers', 'architecture.hiddenSize', 'architecture.attentionHeads', 'architecture.kvHeads', 'architecture.headDim', 'parameters.total', 'parameters.active', 'context.maxTokens', 'context.tokenizerMaxTokens', 'tokenizer.className', 'tokenizer.vocabSize', 'tokenizer.chatTemplatePresent', 'quantization.method', 'quantization.bits'];
    const changes = [];
    const at = (report, field) => field.split('.').reduce((value, key) => record(value)[key], report) ?? null;
    for (const field of fields) {
      const before = at(previous, field), after = at(next, field);
      if (canonical(before) !== canonical(after)) changes.push({ field, before, after });
    }
    const oldFiles = new Map(list(record(previous.files).entries, MAX_FILES).filter(file => validFilePath(record(file).path)).map(file => [file.path, file]));
    const newFiles = new Map(list(record(next.files).entries, MAX_FILES).filter(file => validFilePath(record(file).path)).map(file => [file.path, file]));
    const added = [...newFiles.keys()].filter(path => !oldFiles.has(path));
    const removed = [...oldFiles.keys()].filter(path => !newFiles.has(path));
    const resized = [...newFiles].filter(([path, file]) => oldFiles.has(path) && oldFiles.get(path).size !== file.size).map(([path, file]) => ({ path, before: oldFiles.get(path).size, after: file.size }));
    const contentChanged = [...newFiles].filter(([path, file]) => {
      const old = oldFiles.get(path);
      return old && (old.lfsSha256 && file.lfsSha256 && old.lfsSha256 !== file.lfsSha256 || old.blobId && file.blobId && old.blobId !== file.blobId);
    }).map(([path]) => path);
    return { id: next.id, fromRevision: previous.revision || null, toRevision: next.revision || null, changes, files: { added, removed, resized, contentChanged }, ancestryVerified: false, note: 'Observed metadata difference only. Equal sizes are not equal file contents; partial manifests can produce apparent additions/removals.' };
  }

  return Object.freeze({ SCHEMA_VERSION, SOURCES, analyzeModel, compareSnapshots, validModelId, validFilePath });
});
