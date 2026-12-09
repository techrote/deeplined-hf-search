'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const intelligence = require('../src/intelligence.js');
const bundle = require('../fixtures/metadata/index.json');

const clone = value => JSON.parse(JSON.stringify(value));
const fixture = key => clone(bundle.fixtures.find(item => item.key === key).input);
const report = key => intelligence.analyzeModel(fixture(key));
const sha = character => character.repeat(40);
const liveShape = () => { const input = fixture('gqa'); delete input.acquisition.fixture; return input; };
const hasEvidence = (result, field, status) => result.evidence.some(item => item.field === field && item.status === status);
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('exports the same API in browser and CommonJS without dependencies', () => {
  const browser = {};
  const source = fs.readFileSync(path.join(__dirname, '../src/intelligence.js'), 'utf8');
  new Function('module', 'globalThis', source)(undefined, browser);
  assert.equal(browser.DeeplinedIntelligence.SCHEMA_VERSION, 1);
  assert.deepEqual(Object.keys(browser.DeeplinedIntelligence), Object.keys(intelligence));
  assert.equal(browser.DeeplinedIntelligence.analyzeModel({}).parameters.total, null);
});

test('empty input leaves unknown dimensions and counts null', () => {
  const result = intelligence.analyzeModel();
  assert.equal(result.id, null);
  assert.equal(result.parameters.total, null);
  assert.equal(result.architecture.numLayers, null);
  assert.equal(result.context.maxTokens, null);
  assert.equal(result.pinned, false);
  assert.equal(result.completeness.known, 0);
});

test('model IDs preserve case and reject unsafe or ambiguous paths', () => {
  for (const id of ['Org/Model', 'org/model.v1', 'user/_model-2']) assert.ok(intelligence.validModelId(id));
  for (const id of ['model', 'a/b/c', '../x', 'a/..', 'a/<img>', 'a/b?x', 'a/b\\c', 'a/\n', 'a/' + 'x'.repeat(129)]) assert.equal(intelligence.validModelId(id), false);
  const input = liveShape(); input.id = input.model.id.toLowerCase();
  const result = intelligence.analyzeModel(input);
  assert.equal(result.pinned, false);
  assert.ok(hasEvidence(result, 'identity.id', 'conflicting'));
});

test('repository file validation rejects traversal, controls and backslashes', () => {
  for (const filename of ['model.safetensors', 'Q4_K_M/model.gguf', '<b>literal</b>.gguf', 'a b.gguf', 'model%20.gguf']) assert.ok(intelligence.validFilePath(filename));
  for (const filename of ['../model.gguf', 'a/../model.gguf', '/model.gguf', 'a//b', 'a\\b', 'a/\u0000b', '']) assert.equal(intelligence.validFilePath(filename), false);
});

test('GQA uses explicit KV heads, not the larger number of query heads', () => {
  const result = report('gqa');
  assert.equal(result.architecture.numLayers, 32);
  assert.equal(result.architecture.attentionHeads, 32);
  assert.equal(result.architecture.kvHeads, 8);
  assert.equal(result.architecture.headDim, 128);
  assert.equal(result.architecture.attentionType, 'gqa');
  assert.equal(result.architecture.kvCacheKind, 'standard');
});

test('known conventional MHA default and derived head dimension are labelled inferred', () => {
  const result = report('mha');
  assert.equal(result.architecture.kvHeads, 12);
  assert.equal(result.architecture.headDim, 64);
  assert.equal(result.architecture.attentionType, 'mha');
  assert.ok(hasEvidence(result, 'architecture.kvHeads', 'inferred'));
  assert.ok(hasEvidence(result, 'architecture.headDim', 'inferred'));
});

test('explicit multi-query flag provides one KV head with inference provenance', () => {
  const input = liveShape();
  input.config.model_type = 'falcon'; delete input.config.num_key_value_heads; input.config.multi_query = true;
  const result = intelligence.analyzeModel(input);
  assert.equal(result.architecture.kvHeads, 1);
  assert.equal(result.architecture.attentionType, 'mqa');
  assert.ok(hasEvidence(result, 'architecture.kvHeads', 'inferred'));
});

test('unknown decoder family does not receive a default KV layout', () => {
  const result = report('unknown');
  assert.equal(result.architecture.kind, 'decoder-only');
  assert.equal(result.architecture.kvHeads, null);
  assert.equal(result.architecture.headDim, null);
  assert.equal(result.architecture.kvCacheKind, 'unknown');
  assert.equal(result.parameters.total, null);
});

test('missing KV heads are not automatically equated to query heads in a GQA family', () => {
  const input = liveShape(); delete input.config.num_key_value_heads;
  const result = intelligence.analyzeModel(input);
  assert.equal(result.architecture.kvHeads, null);
  assert.equal(result.architecture.kvCacheKind, 'unknown');
});

test('head dimension derivation requires an integral division', () => {
  const input = liveShape(); input.config.hidden_size = 4097;
  assert.equal(intelligence.analyzeModel(input).architecture.headDim, null);
  input.config.head_dim = 256;
  assert.equal(intelligence.analyzeModel(input).architecture.headDim, 256);
});

test('conflicting numeric aliases remain null instead of being replaced by defaults', () => {
  const input = fixture('mha'); input.config.num_key_value_heads = 8; input.config.n_head_kv = 12;
  input.config.head_dim = 64; input.config.attention_head_dim = 128;
  const result = intelligence.analyzeModel(input);
  assert.equal(result.architecture.kvHeads, null);
  assert.equal(result.architecture.headDim, null);
  assert.ok(result.completeness.conflicting.includes('architecture.kvHeads'));
});

test('incoherent conventional head counts withhold a standard cache layout', () => {
  const input = liveShape(); input.config.num_key_value_heads = 7;
  const result = intelligence.analyzeModel(input);
  assert.equal(result.architecture.attentionType, 'unknown');
  assert.equal(result.architecture.kvCacheKind, 'unknown');
  assert.ok(result.warnings.some(value => /inconsistent/.test(value)));
});

test('non-integer, nonfinite, string and zero dimensions are unavailable', () => {
  const input = liveShape(); input.config.num_hidden_layers = 0; input.config.hidden_size = '4096';
  input.config.num_attention_heads = 32.5; input.config.num_key_value_heads = Infinity;
  const result = intelligence.analyzeModel(input);
  for (const field of ['numLayers', 'hiddenSize', 'attentionHeads', 'kvHeads']) assert.equal(result.architecture[field], null);
});

test('name suffixes and active expert parameters never supply a missing total', () => {
  const input = { model: { id: 'example/7B-A2B' }, config: { active_parameters: 2000000000, num_experts: 64 } };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.total, null);
  assert.equal(result.parameters.active, 2000000000);
});

test('MoE preserves total and active parameters as different quantities', () => {
  const result = report('moe');
  assert.equal(result.parameters.total, 70000000000);
  assert.equal(result.parameters.active, 4000000000);
  assert.equal(result.parameters.isMoE, true);
  assert.ok(result.warnings.some(value => /active parameters do not replace/.test(value)));
});

test('complete safetensors dtype counts supply an explicitly inferred parameter-count proxy', () => {
  const input = liveShape(); delete input.model.safetensors.total;
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.total, 8000000000);
  assert.equal(result.parameters.source, 'model-api.safetensors');
  assert.equal(result.parameters.totalBasis, 'stored-tensor-proxy');
  assert.equal(result.parameters.totalIsProxy, true);
  assert.ok(hasEvidence(result, 'parameters.total', 'inferred'));
  assert.ok(result.completeness.unverified.includes('parameters.total'));
  assert.match(result.warnings.join(' '), /stored-tensor proxy/);
});

test('stored tensor proxies retain reported counts without guessing buffer or tied-weight corrections', () => {
  const input = liveShape();
  input.model.safetensors = { total: 137022720, parameters: { F32: 137022720 } };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.total, 137022720);
  assert.equal(result.parameters.storedTensorElements, 137022720);
  assert.equal(result.parameters.totalIsProxy, true);
  assert.match(result.evidence.find(item => item.field === 'parameters.total').note, /no correction is inferred/);
});

test('explicit model parameters and stored tensor elements retain distinct counting bases', () => {
  const input = liveShape();
  input.config.num_parameters = 7000000000;
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.total, 7000000000);
  assert.equal(result.parameters.storedTensorElements, 8000000000);
  assert.equal(result.parameters.totalBasis, 'reported-parameter-count');
  assert.equal(result.parameters.totalIsProxy, false);
  assert.ok(hasEvidence(result, 'parameters.total', 'reported'));
  assert.match(result.warnings.join(' '), /different counting bases/);
  input.config.total_parameters = 6000000000;
  const conflicting = intelligence.analyzeModel(input);
  assert.equal(conflicting.parameters.total, null);
  assert.equal(conflicting.parameters.totalBasis, null);
  assert.equal(conflicting.parameters.totalIsProxy, null);
  assert.ok(hasEvidence(conflicting, 'parameters.total', 'conflicting'));
});

test('GGUF totals remain reported counts and unknown totals have no counting basis', () => {
  const input = liveShape(); delete input.model.safetensors;
  input.model.gguf = { total: 8000000000 };
  const reported = intelligence.analyzeModel(input);
  assert.equal(reported.parameters.totalBasis, 'reported-parameter-count');
  assert.equal(reported.parameters.totalIsProxy, false);
  const unknown = intelligence.analyzeModel({});
  assert.equal(unknown.parameters.totalBasis, null);
  assert.equal(unknown.parameters.totalIsProxy, null);
});

test('conflicting safetensors total and dtype counts do not select a total', () => {
  const result = report('conflicts');
  assert.equal(result.parameters.total, null);
  assert.ok(hasEvidence(result, 'parameters.total', 'conflicting'));
  assert.equal(result.architecture.numLayers, null);
  assert.equal(result.context.maxTokens, null);
});

test('packed AWQ tensor elements are not treated as original parameters', () => {
  const result = report('packed-awq');
  assert.equal(result.parameters.total, null);
  assert.equal(result.parameters.storedTensorElements, 1200000000);
  assert.equal(result.quantization.method, 'awq');
  assert.equal(result.quantization.bits, 4);
});

test('explicit total metadata may qualify original parameters for packed weights', () => {
  const input = fixture('packed-awq'); input.config.num_parameters = 8000000000;
  assert.equal(intelligence.analyzeModel(input).parameters.total, 8000000000);
});

test('contradictory quantization bits and methods stay conflicting', () => {
  const input = liveShape();
  input.config.quantization_config = { quant_method: 'awq', method: 'gptq', load_in_4bit: true, load_in_8bit: true };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.quantization.method, null);
  assert.equal(result.quantization.bits, null);
  assert.ok(hasEvidence(result, 'quantization.method', 'conflicting'));
  assert.ok(hasEvidence(result, 'quantization.bits', 'conflicting'));
});

test('quantization aliases are normalized without prototype lookup surprises', () => {
  const input = liveShape();
  for (const name of ['__proto__', 'constructor', 'toString']) {
    input.config.quantization_config = { quant_method: name };
    assert.equal(intelligence.analyzeModel(input).quantization.method, name.toLowerCase());
  }
  input.config.quantization_config = { quant_method: 'auto_gptq', bits: 4 };
  assert.equal(intelligence.analyzeModel(input).quantization.method, 'gptq');
});

test('dtype aliases are normalized and contradictory declarations stay unknown', () => {
  const input = liveShape(); input.config.dtype = 'torch.bfloat16';
  assert.equal(intelligence.analyzeModel(input).parameters.dtype, 'bfloat16');
  input.config.dtype = 'fp16';
  assert.equal(intelligence.analyzeModel(input).parameters.dtype, null);
  delete input.config.torch_dtype; input.config.dtype = '__proto__';
  assert.equal(intelligence.analyzeModel(input).parameters.dtype, '__proto__');
});

test('alternate GGUF candidates and projector weights are separate', () => {
  const result = report('gguf-alternatives');
  assert.equal(result.files.variants.length, 4);
  const q4 = result.files.variants.find(item => item.quantization === 'Q4_K_M');
  const q8 = result.files.variants.find(item => item.quantization === 'Q8_0');
  assert.equal(q4.bytes, 4800000000);
  assert.equal(q8.bytes, 8600000000);
  assert.equal(q4.presentShards, 2);
  assert.equal(result.files.variants.find(item => item.role === 'projector').bytes, 800000000);
  assert.deepEqual(result.quantization.families, ['gguf']);
  assert.equal(result.quantization.bits, null);
});

test('incomplete shard groups keep only a byte lower bound', () => {
  const result = report('incomplete-shards');
  const group = result.files.variants[0];
  assert.equal(group.complete, false);
  assert.equal(group.bytes, null);
  assert.equal(group.knownBytes, 3200000000);
  assert.equal(group.expectedShards, 3);
});

test('unknown shard sizes do not become a complete byte estimate', () => {
  const input = fixture('gguf-alternatives'); delete input.files[0].size;
  const group = intelligence.analyzeModel(input).files.variants.find(item => item.quantization === 'Q4_K_M');
  assert.equal(group.complete, true);
  assert.equal(group.bytes, null);
  assert.equal(group.knownBytes, 2400000000);
});

test('conflicting file sizes are surfaced and never silently overwritten', () => {
  const input = liveShape(); input.model.siblings = [{ rfilename: input.files[0].path, size: 1 }];
  const result = intelligence.analyzeModel(input);
  assert.equal(result.files.entries.find(item => item.path === input.files[0].path).size, null);
  assert.equal(result.files.variants[0].bytes, null);
  assert.equal(result.files.variants[0].complete, false);
});

test('size-only conflicts remain sticky across repeated observations and invalidate single-file candidates', () => {
  const input = liveShape();
  const path = 'model-Q4_K_M.gguf';
  const digest = 'a'.repeat(64);
  input.model.siblings = [{ rfilename: path }];
  input.files = [100, 200, 100].map(size => ({ path, size, lfs: { oid: digest } }));
  const result = intelligence.analyzeModel(input);
  const file = result.files.entries[0], candidate = result.files.variants[0];
  assert.equal(file.size, null);
  assert.equal(file.sizeConflict, true);
  assert.equal(file.contentConflict, false);
  assert.equal(file.lfsSha256, digest);
  assert.equal(candidate.bytes, null);
  assert.equal(candidate.complete, false);
  assert.match(candidate.notes.join(' '), /conflicting file-size or content evidence/);
});

test('empty weight files invalidate a candidate instead of implying zero memory', () => {
  const input = fixture('gguf-alternatives'); input.files = [{ path: 'empty-Q4_K_M.gguf', size: 0 }];
  const candidate = intelligence.analyzeModel(input).files.variants[0];
  assert.equal(candidate.complete, false);
  assert.equal(candidate.bytes, null);
});

test('single-file nominal quantization bits carry filename inference evidence', () => {
  const input = fixture('gguf-alternatives'); input.files = [{ path: 'Orchid-IQ3_XS.gguf', size: 3600000000 }];
  const result = intelligence.analyzeModel(input);
  assert.equal(result.quantization.bits, 3);
  assert.ok(hasEvidence(result, 'quantization.bits', 'inferred'));
});

test('support/index files and optimizer state are not model weight variants', () => {
  const input = liveShape(); input.files.push({ path: 'optimizer.bin', size: 100 }, { path: 'training_args.bin', size: 100 });
  const result = intelligence.analyzeModel(input);
  assert.equal(result.files.variants.length, 1);
  assert.ok(result.files.entries.some(item => item.path === 'optimizer.bin'));
});

test('component weights are labelled unknown, and adapter counts exclude the base', () => {
  const component = intelligence.analyzeModel({ model: { id: 'example/diffusion' }, files: [{ path: 'unet/model.safetensors', size: 100 }] });
  assert.equal(component.files.variants[0].role, 'unknown');
  const adapter = report('adapter');
  assert.equal(adapter.parameters.scope, 'adapter');
  assert.equal(adapter.parameters.total, null);
  assert.equal(adapter.parameters.adapterParameters, 16000000);
  assert.equal(adapter.files.variants[0].role, 'adapter');
  assert.equal(adapter.lineage.parents[0].relation, 'adapter');
});

test('adapter-only filenames prevent a false whole-model parameter total', () => {
  const input = { model: { id: 'example/adapter', safetensors: { total: 123, parameters: { F16: 123 } } }, files: [{ path: 'adapter_model.safetensors', size: 246 }] };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.scope, 'adapter');
  assert.equal(result.parameters.total, null);
});

test('tokenizer sentinel and generation limit never establish model context', () => {
  const input = fixture('unknown'); input.generationConfig = { max_length: 128, max_new_tokens: 64 };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.context.maxTokens, null);
  assert.equal(result.context.tokenizerMaxTokens, null);
  assert.equal(result.context.generationMaxLength, 128);
});

test('RoPE factors do not multiply the configured context again', () => {
  const result = report('gqa-second-revision');
  assert.equal(result.context.maxTokens, 131072);
  assert.equal(result.context.tokenizerMaxTokens, 32768);
  assert.equal(result.context.rope.factor, 4);
});

test('token IDs preserve zero and list-valued EOS, with generation overrides separate', () => {
  const input = liveShape(); input.config.bos_token_id = 0; input.config.eos_token_id = 2;
  input.generationConfig.eos_token_id = [2, 3]; input.generationConfig.pad_token_id = 0;
  const result = intelligence.analyzeModel(input);
  assert.equal(result.tokenizer.specialTokenIds.bos_token_id, 0);
  assert.equal(result.tokenizer.specialTokenIds.eos_token_id, 2);
  assert.deepEqual(result.tokenizer.generationSpecialTokenIds.eos_token_id, [2, 3]);
  assert.equal(result.tokenizer.generationSpecialTokenIds.pad_token_id, 0);
});

test('named chat templates are recorded but never evaluated', () => {
  const input = liveShape(); input.tokenizerConfig.chat_template = [{ name: 'default', template: '{{ throw_error() }}' }, { name: 'tools', template: '{{ tool_call }}' }];
  const result = intelligence.analyzeModel(input);
  assert.equal(result.tokenizer.chatTemplatePresent, true);
  assert.deepEqual(result.tokenizer.chatTemplateNames, ['default', 'tools']);
});

test('malformed chat-template representations remain unknown', () => {
  const input = liveShape(); input.tokenizerConfig.chat_template = 5;
  assert.equal(intelligence.analyzeModel(input).tokenizer.chatTemplatePresent, null);
  input.tokenizerConfig.chat_template = '';
  assert.equal(intelligence.analyzeModel(input).tokenizer.chatTemplatePresent, false);
});

test('MLA, heterogeneous, state-space and encoder-decoder cache layouts remain distinct', () => {
  assert.equal(report('latent-attention').architecture.kvCacheKind, 'mla');
  assert.equal(report('heterogeneous').architecture.kvCacheKind, 'hybrid');
  assert.equal(report('encoder-decoder').architecture.kvCacheKind, 'encoder-decoder');
  const state = intelligence.analyzeModel({ model: { id: 'example/state' }, config: { model_type: 'mamba2' } });
  assert.equal(state.architecture.kind, 'state-space');
  assert.equal(state.architecture.kvCacheKind, 'none');
});

test('multimodal text-backbone dimensions retain a component scope warning', () => {
  const input = liveShape(); input.config = { model_type: 'multimodal', architectures: ['ConditionalVisionModel'], text_config: input.config, vision_config: { hidden_size: 1280 } };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.architecture.modelType, 'qwen2');
  assert.equal(result.architecture.multimodal, true);
  assert.equal(result.architecture.hiddenSize, 4096);
  assert.ok(result.warnings.some(value => /Text-backbone/.test(value)));
});

test('exact matching mocked API revision qualifies identity; mutable and mismatched revisions do not', () => {
  const input = liveShape();
  assert.equal(intelligence.analyzeModel(input).pinned, true);
  input.revision = sha('b');
  assert.equal(intelligence.analyzeModel(input).pinned, false);
  delete input.model.sha;
  assert.equal(intelligence.analyzeModel(input).pinned, false);
});

test('wrong-revision optional payload is excluded instead of mixed into the snapshot', () => {
  const input = liveShape(); input.acquisition.config = { status: 'ok', revision: sha('f') };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.architecture.numLayers, null);
  assert.equal(result.pinned, false);
  assert.ok(result.warnings.some(value => /different revision and was excluded/.test(value)));
});

test('unavailable supplied optional payload is ignored while matching model identity remains qualified', () => {
  const input = liveShape(); input.acquisition.config = { status: 'unavailable' };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.architecture.numLayers, null);
  assert.equal(result.pinned, true);
});

test('unavailable model acquisition never qualifies a synthetic supplied SHA', () => {
  const input = liveShape(); input.acquisition.model = { status: 'unavailable' };
  assert.equal(intelligence.analyzeModel(input).pinned, false);
});

test('synthetic fixtures retain labels, suppress live evidence URLs and never pretend to be live pins', () => {
  for (const entry of bundle.fixtures) {
    const result = intelligence.analyzeModel(entry.input);
    assert.ok(result.fixture);
    assert.equal(result.pinned, false);
    assert.equal(result.evidence.filter(item => item.url).length, 0);
    assert.equal(result.benchmarks, undefined);
  }
});

test('live-shaped provenance URLs include the exact revision and cannot contain unsafe schemes', () => {
  const input = liveShape();
  const result = intelligence.analyzeModel(input);
  const url = result.evidence.find(item => item.field === 'context.maxTokens').url;
  assert.ok(url.includes('/blob/' + input.revision + '/config.json'));
  input.acquisition.config = { status: 'ok', url: 'javascript:alert(1)' };
  assert.equal(intelligence.analyzeModel(input).acquisition.config.url, null);
});

test('source records omit credentials and unknown acquisition fields', () => {
  const input = liveShape(); input.acquisition.secretToken = 'must-not-copy';
  input.acquisition.config = { status: 'ok', url: 'https://user:password@example.com/config.json', access_token: 'must-not-copy' };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.acquisition.secretToken, undefined);
  assert.equal(result.acquisition.config.url, null);
  assert.equal(result.acquisition.config.access_token, undefined);
});

test('declared multiple parents and exact casing remain separate', () => {
  const input = liveShape(); input.model.cardData = { base_model: ['Org/Base', 'org/Base'], base_model_relation: 'merge' };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.lineage.parents.length, 2);
  assert.equal(result.lineage.parents[0].relation, 'merge');
  assert.equal(result.lineage.parents[0].revision, null);
});

test('missing parent relation is not invented, and self cycles are excluded', () => {
  const input = liveShape(); input.model.cardData = { base_model: [input.model.id, 'example/base'] };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.lineage.parents.length, 1);
  assert.equal(result.lineage.parents[0].relation, 'unknown');
});

test('conflicting adapter and card relationships stay unqualified', () => {
  const input = fixture('adapter'); input.model.cardData.base_model_relation = 'finetune';
  const result = intelligence.analyzeModel(input);
  assert.equal(result.lineage.parents[0].relation, 'unknown');
  assert.equal(result.lineage.parents[0].evidenceStatus, 'conflicting');
});

test('local revision observations do not establish ancestry or complete history', () => {
  const result = report('gqa-second-revision');
  assert.equal(result.lineage.observedRevisions.length, 2);
  assert.equal(result.lineage.historyComplete, false);
});

test('revision comparison identifies changed facts and requires exact model identity', () => {
  const before = report('gqa'), after = report('gqa-second-revision');
  const diff = intelligence.compareSnapshots(before, after);
  assert.equal(diff.ancestryVerified, false);
  assert.ok(diff.changes.some(item => item.field === 'context.maxTokens' && item.before === 32768 && item.after === 131072));
  const wrong = clone(after); wrong.id = wrong.id.toLowerCase();
  assert.throws(() => intelligence.compareSnapshots(before, wrong), /same exact/);
});

test('same-size files with changed content IDs are not assumed identical', () => {
  const oldInput = liveShape(), newInput = liveShape();
  oldInput.files[0].lfs = { oid: 'a'.repeat(64) };
  newInput.files[0].lfs = { oid: 'b'.repeat(64) };
  const diff = intelligence.compareSnapshots(intelligence.analyzeModel(oldInput), intelligence.analyzeModel(newInput));
  assert.deepEqual(diff.files.contentChanged, [oldInput.files[0].path]);
  assert.equal(diff.files.resized.length, 0);
});

test('new-version links are validated and self-links excluded', () => {
  const input = liveShape(); input.model.cardData.new_version = input.model.id;
  assert.equal(intelligence.analyzeModel(input).lineage.newVersion, null);
  input.model.cardData.new_version = 'next/model';
  assert.equal(intelligence.analyzeModel(input).lineage.newVersion, 'next/model');
});

test('model-card HTML remains literal data and no raw card benchmark table is invented', () => {
  const result = report('untrusted');
  assert.equal(result.license, '<img src=x onerror=alert(1)>');
  assert.equal(result.tokenizer.className, "<script>alert('tokenizer')</script>");
  assert.equal(result.files.entries.some(item => item.path.startsWith('..')), false);
  assert.equal(result.lineage.parents.length, 1);
  assert.equal(result.benchmarks, undefined);
});

test('analysis is deterministic and does not mutate deeply frozen raw inputs', () => {
  const input = freeze(fixture('gqa'));
  const before = JSON.stringify(input);
  const first = intelligence.analyzeModel(input), second = intelligence.analyzeModel(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(input), before);
});

test('prototype-pollution-shaped metadata does not alter result or global prototypes', () => {
  const input = JSON.parse('{"model":{"id":"example/test","safetensors":{"parameters":{"__proto__":100,"constructor":200}}},"config":{"rope_scaling":{"__proto__":{"polluted":true}}},"acquisition":{"__proto__":{"polluted":true}}}');
  const result = intelligence.analyzeModel(input);
  assert.equal({}.polluted, undefined);
  assert.equal(result.parameters.total, null);
  assert.equal(Object.prototype.hasOwnProperty.call(result.context.rope, '__proto__'), false);
});

test('completeness reports field availability rather than a model quality score', () => {
  const result = report('conflicts');
  assert.equal(result.completeness.known + result.completeness.missing.length + result.completeness.conflicting.length, result.completeness.total);
  assert.ok(result.completeness.conflicting.includes('parameters.total'));
  assert.match(result.completeness.interpretation, /not correctness, model quality/);
});

test('unusual tensor dtype labels and truncated input counts cannot overflow a known total', () => {
  const input = liveShape();
  input.model.safetensors = { parameters: { F16: Number.MAX_SAFE_INTEGER, F32: Number.MAX_SAFE_INTEGER } };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.total, null);
  assert.equal(result.parameters.storedTensorElements, null);
});

test('fixture bundle is explicit, reproducible and contains no benchmark scores', () => {
  assert.equal(bundle.schemaVersion, 1);
  assert.equal(bundle.fixtures.length, 14);
  assert.ok(bundle.notice.includes('synthetic'));
  for (const item of bundle.fixtures) {
    assert.equal(item.input.acquisition.fixture.kind, 'synthetic');
    assert.ok(item.input.model.id.startsWith('fixture/'));
    assert.equal(item.input.model.eval_results, undefined);
    assert.equal(item.input.model['model-index'], undefined);
  }
});

test('malformed dtype counts cannot be silently dropped to fabricate a partial total', () => {
  const input = liveShape(); input.model.safetensors = { parameters: { F16: 7000000000, BF16: 'unknown' } };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.total, null);
  assert.equal(result.parameters.storedTensorElements, null);
  assert.ok(result.warnings.some(value => /partial counts are not summed/.test(value)));
});

test('overlong dtype keys cannot collide through truncation and fabricate a smaller total', () => {
  const input = liveShape();
  const prefix = 'UNREGISTERED_DTYPE_'.padEnd(32, 'X');
  input.model.safetensors = { parameters: { [prefix + 'A']: 100, [prefix + 'B']: 200 } };
  const result = intelligence.analyzeModel(input);
  assert.equal(result.parameters.total, null);
  assert.equal(result.parameters.storedTensorElements, null);
  assert.deepEqual(result.parameters.dtypeCounts, {});
  assert.ok(result.warnings.some(value => /partial counts are not summed/.test(value)));
});

test('unknown quantization layouts keep packed-tensor counts separate', () => {
  const input = liveShape(); input.config.quantization_config = { quant_method: 'unregistered_packing' };
  assert.equal(intelligence.analyzeModel(input).parameters.total, null);
});

test('conflicting manifest content hashes cannot be overwritten by later metadata', () => {
  const input = liveShape();
  input.model.siblings = [{ rfilename: input.files[0].path, size: input.files[0].size, lfs: { oid: 'a'.repeat(64) } }];
  input.files[0].lfs = { oid: 'b'.repeat(64) };
  const result = intelligence.analyzeModel(input);
  const file = result.files.entries.find(item => item.path === input.files[0].path);
  assert.equal(file.lfsSha256, null);
  assert.equal(file.contentConflict, true);
  assert.equal(result.files.variants[0].complete, false);
});
test('Gemma and Qwen3 need explicit head dimensions instead of hidden/query-head division', () => {
  const input = liveShape();
  input.config.model_type = 'gemma2'; input.config.hidden_size = 2304; input.config.num_attention_heads = 8; input.config.num_key_value_heads = 4;
  assert.equal(intelligence.analyzeModel(input).architecture.headDim, null);
  input.config.head_dim = 256;
  assert.equal(intelligence.analyzeModel(input).architecture.headDim, 256);
  input.config.model_type = 'qwen3'; input.config.hidden_size = 1024; input.config.num_attention_heads = 16; delete input.config.head_dim;
  assert.equal(intelligence.analyzeModel(input).architecture.headDim, null);
  input.config.head_dim = 128;
  assert.equal(intelligence.analyzeModel(input).architecture.headDim, 128);
});

test('Falcon new decoder architecture does not use a legacy multi-query shortcut', () => {
  const input = liveShape(); input.config.model_type = 'falcon'; delete input.config.num_key_value_heads;
  input.config.multi_query = true; input.config.new_decoder_architecture = true;
  assert.equal(intelligence.analyzeModel(input).architecture.kvHeads, null);
});

test('a SHA without valid model identity never qualifies a pinned report', () => {
  const result = intelligence.analyzeModel({ model: { sha: sha('a') } });
  assert.equal(result.pinned, false);
  assert.equal(result.id, null);
  const malformed = intelligence.analyzeModel({ id: 'example/requested', model: { id: '../invalid', sha: sha('a') } });
  assert.equal(malformed.pinned, false);
  assert.ok(hasEvidence(malformed, 'identity.id', 'conflicting'));
});

test('unqualified evidence does not link a conflicting or mutable revision as its source', () => {
  const input = liveShape(); input.revision = sha('f');
  const result = intelligence.analyzeModel(input);
  assert.equal(result.pinned, false);
  assert.equal(result.evidence.filter(item => item.url).length, 0);
});
