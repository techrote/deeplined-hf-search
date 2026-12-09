'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/deployment.js');
const scenarios = require('../fixtures/deployment/scenarios.json').cases;
const clone = value => JSON.parse(JSON.stringify(value));
const fixture = id => clone(scenarios.find(item => item.id === id));
const gqa = () => fixture('fixture/gqa-8b');
const precision = { weightPrecision: 'fp16' };
const bare = { weightPrecision: 'fp16', runtimeOverheadGiB: 0, runtimeOverheadPercent: 0, quantOverheadPercent: 0 };
const cpu = { id: 'cpu-test', label: 'Test CPU', systemRamGiB: 32, systemReserveGiB: 0, gpuReserveGiB: 0, gpus: [] };
const profile = id => clone(D.HARDWARE_PROFILES.find(item => item.id === id));

test('profile constants and nested device arrays cannot be changed by a UI consumer', () => {
  assert.throws(() => { D.HARDWARE_PROFILES[0].gpus[0].memoryGiB = 900; }, TypeError);
  assert.throws(() => { D.DEFAULT_OPTIONS.contextTokens = 0; }, TypeError);
});

test('GQA arithmetic budgets 8 KV heads, both K/V, and 4096 total tokens', () => {
  const result = D.analyzeDeployment(gqa(), bare, cpu);
  assert.equal(result.weights.rawBytes, 16000000000);
  assert.equal(result.weights.estimatedBytes, 16000000000);
  assert.equal(result.kv.bytesPerToken, 131072);
  assert.equal(result.kv.bytes, 536870912);
  assert.equal(result.memory.systemEstimatedBytes, 16536870912);
  assert.equal(result.status, 'within-assumed-budget');
});

test('MHA needs four times the GQA KV memory with these independently known dimensions', () => {
  const result = D.analyzeDeployment(fixture('fixture/mha-8b'), bare, cpu);
  assert.equal(result.kv.bytes, 2147483648);
});

test('MQA reduces KV to one head without reducing query heads', () => {
  const model = gqa(); model.architecture.attentionType = 'mqa'; model.architecture.kvHeads = 1;
  const result = D.analyzeDeployment(model, bare, cpu);
  assert.equal(result.kv.bytes, 67108864);
  assert.equal(result.kv.dimensions.attentionHeads, 32);
});

test('context length and parallel sequence count multiply independently', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, contextTokens: 8192, sequences: 3 }, cpu);
  assert.equal(result.kv.bytes, 3221225472);
});

test('FP32 KV doubles FP16; BF16 has the same stored width as FP16', () => {
  assert.equal(D.analyzeDeployment(gqa(), { ...bare, kvPrecision: 'fp32' }, cpu).kv.bytes, 1073741824);
  assert.equal(D.analyzeDeployment(gqa(), { ...bare, kvPrecision: 'bf16' }, cpu).kv.bytes, 536870912);
});

test('quantized KV is an explicit assumption with a separate editable packing allowance', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, kvPrecision: 'int4', kvOverheadPercent: 25 }, cpu);
  assert.equal(result.kv.rawBytes, 134217728);
  assert.equal(result.kv.overheadBytes, 33554432);
  assert.equal(result.kv.bytes, 167772160);
  assert.match(result.warnings.join(' '), /what-if/);
});

test('MoE weight arithmetic uses total, never active parameters', () => {
  const result = D.analyzeDeployment(fixture('fixture/moe-total-48b-active-8b'), { ...bare, weightPrecision: 'int4', quantOverheadPercent: 15 }, cpu);
  assert.equal(result.weights.rawBytes, 24000000000);
  assert.equal(result.weights.estimatedBytes, 27600000000);
  assert.match(result.assumptions.join(' '), /active MoE/);
});

test('an active-only MoE parameter count remains unknown', () => {
  const model = fixture('fixture/moe-total-48b-active-8b'); delete model.parameters.total;
  const result = D.analyzeDeployment(model, precision);
  assert.equal(result.weights.estimatedBytes, null);
  assert.equal(result.status, 'indeterminate');
});

test('auto resident precision uses metadata, never an unlabelled FP16 default', () => {
  const result = D.analyzeDeployment(gqa(), {}, cpu);
  assert.equal(result.weights.bits, 16);
  const model = gqa(); delete model.parameters.dtype;
  assert.equal(D.analyzeDeployment(model, {}, cpu).weights.estimatedBytes, null);
});

test('INT4 nominal bytes remain distinct from the quantization allowance', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, weightPrecision: 'int4', quantOverheadPercent: 25 }, cpu);
  assert.equal(result.weights.rawBytes, 4000000000);
  assert.equal(result.weights.overheadBytes, 1000000000);
  assert.equal(result.weights.estimatedBytes, 5000000000);
  assert.equal(result.weights.hypothetical, true);
});

test('custom fractional bits support mixed representation what-if arithmetic', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, weightPrecision: 'custom', customWeightBits: 4.5 }, cpu);
  assert.equal(result.weights.rawBytes, 4500000000);
});

test('alternative GGUF variants require selection and are never summed', () => {
  const model = fixture('fixture/multi-quant-8b');
  const unselected = D.analyzeDeployment(model, {}, cpu);
  assert.equal(unselected.weights.estimatedBytes, null);
  assert.equal(unselected.weights.selectionRequired, true);
  const selected = D.analyzeDeployment(model, { selectedVariantId: 'q4' }, cpu);
  assert.equal(selected.weights.estimatedBytes, 4800000000);
  assert.equal(selected.weights.artifactBytes, 4800000000);
  assert.equal(selected.weights.basis, 'selected-artifact-proxy');
  assert.notEqual(selected.weights.estimatedBytes, 4800000000 + 8500000000);
});

test('manual precision can compare a hypothetical model while variant selection remains explicit', () => {
  const result = D.analyzeDeployment(fixture('fixture/multi-quant-8b'), bare, cpu);
  assert.equal(result.weights.estimatedBytes, 16000000000);
  assert.equal(result.weights.artifactBytes, null);
  assert.equal(result.weights.selectionRequired, true);
});

test('a missing selected variant is an input error, not silently replaced', () => {
  assert.equal(D.analyzeDeployment(gqa(), { selectedVariantId: 'absent' }).status, 'invalid-input');
});

test('incomplete shard bytes remain a lower bound and cannot establish memory fitness', () => {
  const model = fixture('fixture/multi-quant-8b');
  model.files.variants[0].complete = false;
  model.files.variants[0].bytes = null;
  model.files.variants[0].knownBytes = 2000000000;
  const result = D.analyzeDeployment(model, { selectedVariantId: 'q4' }, cpu);
  assert.equal(result.weights.knownArtifactBytes, 2000000000);
  assert.equal(result.weights.estimatedBytes, null);
  assert.equal(result.status, 'indeterminate');
});

test('an adapter cannot become a full-model artifact proxy', () => {
  const model = fixture('fixture/multi-quant-8b'); model.files.variants[0].role = 'adapter';
  const result = D.analyzeDeployment(model, { selectedVariantId: 'q4' }, cpu);
  assert.equal(result.weights.estimatedBytes, null);
  assert.match(result.warnings.join(' '), /complete model/);
});

test('an adapter-only manifest cannot turn component parameters into a full-model estimate', () => {
  const model = fixture('fixture/multi-quant-8b');
  model.files.variants = [{ ...model.files.variants[0], role: 'adapter' }];
  model.parameters = { total: 1000000, dtype: 'float16' };
  const result = D.analyzeDeployment(model, precision);
  assert.equal(result.weights.estimatedBytes, null);
  assert.equal(result.status, 'indeterminate');
});

test('Transformers GGUF auto memory stays unknown instead of assuming packed residency', () => {
  const model = fixture('fixture/multi-quant-8b');
  const result = D.analyzeDeployment(model, { selectedVariantId: 'q4', runtime: 'transformers' }, cpu);
  assert.equal(result.weights.estimatedBytes, null);
  assert.equal(result.weights.artifactBytes, 4800000000);
  assert.equal(result.weights.residencyAmbiguous, true);
  const explicit = D.analyzeDeployment(model, { ...bare, selectedVariantId: 'q4', runtime: 'transformers', weightPrecision: 'fp32' }, cpu);
  assert.equal(explicit.weights.estimatedBytes, 32000000000);
});

for (const [kind, kvCacheKind] of [['decoder-only', 'mla'], ['hybrid', 'hybrid'], ['encoder-decoder', 'encoder-decoder'], ['state-space', 'none'], ['unknown', 'unknown']]) {
  test('KV stays unknown for ' + kind + '/' + kvCacheKind + ', despite plausible dimensions', () => {
    const model = gqa(); model.architecture.kind = kind; model.architecture.kvCacheKind = kvCacheKind;
    const result = D.analyzeDeployment(model, precision);
    assert.equal(result.kv.bytes, null);
    assert.equal(result.kv.supported, false);
    assert.equal(result.status, 'indeterminate');
  });
}

test('partial geometry is unknown, not zero and not guessed from hidden size', () => {
  const model = gqa(); model.architecture.headDim = null;
  const result = D.analyzeDeployment(model, precision);
  assert.equal(result.kv.bytes, null);
  assert.match(result.warnings.join(' '), /headDim/);
});

test('inconsistent attention heads invalidate only the KV estimate', () => {
  const model = gqa(); model.architecture.kvHeads = 10;
  const result = D.analyzeDeployment(model, precision);
  assert.equal(result.kv.bytes, null);
  assert.equal(result.weights.estimatedBytes, 16000000000);
});

test('contradictory MHA/MQA classification is not trusted', () => {
  for (const attentionType of ['mha', 'mqa']) {
    const model = gqa(); model.architecture.attentionType = attentionType;
    assert.equal(D.analyzeDeployment(model, precision).kv.bytes, null);
  }
});

test('a nominal K80 board exposes two independent 12 GiB devices', () => {
  const result = D.analyzeDeployment(gqa(), bare, 'tesla-k80-2x12');
  assert.equal(result.memory.devices.length, 2);
  assert.equal(result.memory.devices[0].capacityBytes, 12 * D.GIB);
  assert.equal(result.memory.devices[1].capacityBytes, 12 * D.GIB);
  assert.equal(result.memory.devices[1].status, 'inactive');
  assert.equal(result.memory.totalPhysicalGpuBytes, 24 * D.GIB);
  assert.equal(result.memory.largestAvailableGpuBytes, 11 * D.GIB);
  assert.equal(result.memory.pooledGpuMemory, false);
  assert.equal(result.status, 'over-budget');
});

test('explicit K80 layer split checks each 12 GiB device independently', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, multiGpuMode: 'layer-split' }, 'tesla-k80-2x12');
  assert.equal(result.memory.devices[0].weightsBytes, 8000000000);
  assert.equal(result.memory.devices[1].weightsBytes, 8000000000);
  assert.equal(result.memory.devices[0].kvBytes, 268435456);
  assert.equal(result.status, 'within-assumed-budget');
  assert.equal(result.compatibility.status, 'needs-verification');
  assert.match(result.compatibility.checks.map(item => item.message).join(' '), /legacy toolchain/);
});

test('one undersized GPU defeats a split even when aggregate capacity is enough', () => {
  const hardware = profile('titan-rtx-24'); hardware.gpus = [
    { name: 'Small', memoryGiB: 4, count: 1 }, { name: 'Large', memoryGiB: 48, count: 1 }
  ]; hardware.gpuReserveGiB = 0;
  const result = D.analyzeDeployment(gqa(), { ...bare, multiGpuMode: 'layer-split' }, hardware);
  assert.equal(result.status, 'over-budget');
  assert.equal(result.memory.devices[0].status, 'over-budget');
  assert.equal(result.memory.devices[1].status, 'within-assumed-budget');
});

test('explicit asymmetric shares model heterogeneous devices without pooling', () => {
  const hardware = profile('titan-rtx-24'); hardware.gpus = [
    { name: 'Small', memoryGiB: 4, count: 1 }, { name: 'Large', memoryGiB: 48, count: 1 }
  ]; hardware.gpuReserveGiB = 0;
  const result = D.analyzeDeployment(gqa(), { ...bare, multiGpuMode: 'layer-split', gpuSplit: [0.1, 0.9] }, hardware);
  assert.equal(result.status, 'within-assumed-budget');
  assert.equal(result.memory.devices[0].weightsBytes, 1600000000);
  assert.equal(result.memory.devices[1].weightsBytes, 14400000000);
});

test('three K80 boards remain six devices and retain the shared-riser caveat', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, multiGpuMode: 'layer-split' }, 'tesla-k80-6x12');
  assert.equal(result.memory.devices.length, 6);
  assert.equal(result.memory.devices.every(item => item.capacityBytes === 12 * D.GIB), true);
  assert.equal(result.compatibility.checks.some(item => item.code === 'shared-pcie'), true);
  assert.equal(result.throughputEstimate, null);
});

test('CPU-only assigns all modelled allocations to RAM', () => {
  const result = D.analyzeDeployment(gqa(), bare, cpu);
  assert.equal(result.memory.effectiveGpuOffloadPercent, 0);
  assert.equal(result.memory.gpuEstimatedBytes, 0);
  assert.equal(result.memory.devices.length, 0);
  assert.equal(result.memory.system.weightsBytes, 16000000000);
  assert.equal(result.memory.system.kvBytes, 536870912);
});

test('offload fraction splits weights and KV without dropping either allocation', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, gpuOffloadPercent: 25 }, 'titan-rtx-24');
  assert.equal(result.memory.devices[0].weightsBytes, 4000000000);
  assert.equal(result.memory.system.weightsBytes, 12000000000);
  assert.equal(result.memory.devices[0].kvBytes, 134217728);
  assert.equal(result.memory.system.kvBytes, 402653184);
  assert.equal(result.memory.totalEstimatedBytes, 16536870912);
});

test('host-copy option accounts for duplicated GPU weights', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, gpuOffloadPercent: 25, retainHostCopy: true }, 'titan-rtx-24');
  assert.equal(result.memory.system.weightsBytes, 16000000000);
  assert.equal(result.memory.totalEstimatedBytes, 20536870912);
});

test('unverified packaging stays separate from calculable conditional memory', () => {
  const model = gqa();
  model.files.variants = [{ id: 'single', label: 'model.safetensors', format: 'safetensors', files: ['model.safetensors'], bytes: 16000001000, knownBytes: 16000001000, complete: null, role: 'model' }];
  const result = D.analyzeDeployment(model, { runtime: 'transformers' }, 'titan-rtx-24');
  assert.equal(result.weights.known, true);
  assert.equal(result.kv.known, true);
  assert.equal(result.weights.artifactComplete, null);
  assert.equal(result.status, 'within-assumed-budget');
  assert.match(result.warnings.join(' '), /Completeness of the selected weight set is unverified/);
  model.files.variants[0].complete = false;
  const partial = D.analyzeDeployment(model, { runtime: 'transformers' }, 'titan-rtx-24');
  assert.equal(partial.weights.known, false);
  assert.equal(partial.status, 'indeterminate');
});

test('stored-tensor proxy counts remain explicit without guessed buffer deductions', () => {
  const model = gqa();
  model.parameters.totalBasis = 'stored-tensor-proxy'; model.parameters.totalIsProxy = true;
  const result = D.analyzeDeployment(model, bare, cpu);
  assert.equal(result.weights.parameterCountBasis, 'stored-tensor-proxy');
  assert.equal(result.weights.parameterCountIsProxy, true);
  assert.equal(result.weights.rawBytes, 16000000000);
  assert.match(result.warnings.join(' '), /not a verified count of unique or trainable parameters/);
  assert.match(result.assumptions.join(' '), /no buffer or tied-weight deductions/);
});

test('older safetensors reports receive proxy qualification while reported original totals do not', () => {
  const model = gqa(); model.parameters.source = 'model-api.safetensors';
  assert.equal(D.analyzeDeployment(model, bare, cpu).weights.parameterCountIsProxy, true);
  model.parameters.totalBasis = 'reported-parameter-count'; model.parameters.totalIsProxy = false;
  assert.equal(D.analyzeDeployment(model, bare, cpu).weights.parameterCountIsProxy, false);
  model.parameters.total = null;
  assert.equal(D.analyzeDeployment(model, bare, cpu).weights.parameterCountIsProxy, null);
});

test('Transformers LLM.int8 mixed offload budgets CPU-assigned parameters at FP32', () => {
  const result = D.analyzeDeployment(fixture('fixture/bnb-int8-8b'), { ...bare, weightPrecision: 'auto', runtime: 'transformers', gpuOffloadPercent: 50 }, 'titan-rtx-24');
  assert.equal(result.weights.estimatedBytes, 8000000000);
  assert.equal(result.memory.devices[0].weightsBytes, 4000000000);
  assert.equal(result.memory.system.cpuAssignedWeightBytes, 16000000000);
  assert.equal(result.memory.system.weightsBytes, 16000000000);
  assert.equal(result.memory.system.weightsBasis, 'transformers-bnb-fp32-offload');
  assert.equal(result.memory.allocatedWeightBytes, 20000000000);
  assert.equal(result.memory.totalEstimatedBytes, 20536870912);
  assert.equal(result.compatibility.checks.some(check => check.code === 'bnb-cpu-fp32-offload' && check.sourceUrl.includes('#offloading')), true);
});

test('quantization allowance stays on the GPU representation while CPU offload expands', () => {
  const result = D.analyzeDeployment(fixture('fixture/bnb-int8-8b'), { ...bare, weightPrecision: 'int8', runtime: 'transformers', gpuOffloadPercent: 50, quantOverheadPercent: 15 }, 'titan-rtx-24');
  assert.equal(result.memory.devices[0].weightsBytes, 4600000000);
  assert.equal(result.memory.system.weightsBytes, 16000000000);
  assert.equal(result.memory.allocatedWeightBytes, 20600000000);
});

test('CPU offload without an original parameter count remains unknown', () => {
  const model = fixture('fixture/bnb-int8-8b'); model.parameters.total = null;
  model.parameters.storedTensorElements = 2000000000;
  const result = D.analyzeDeployment(model, { ...bare, weightPrecision: 'auto', runtime: 'transformers', gpuOffloadPercent: 50 }, 'titan-rtx-24');
  assert.equal(result.memory.system.weightsBytes, null);
  assert.equal(result.memory.allocatedWeightBytes, null);
  assert.equal(result.memory.totalEstimatedBytes, null);
  assert.equal(result.status, 'indeterminate');
  assert.match(result.warnings.join(' '), /original total parameter count/);
});

test('retained host copies remain separate from expanded CPU-assigned weights', () => {
  const result = D.analyzeDeployment(fixture('fixture/bnb-int8-8b'), { ...bare, weightPrecision: 'auto', runtime: 'transformers', gpuOffloadPercent: 50, retainHostCopy: true }, 'titan-rtx-24');
  assert.equal(result.memory.system.cpuAssignedWeightBytes, 16000000000);
  assert.equal(result.memory.system.retainedHostWeightBytes, 4000000000);
  assert.equal(result.memory.system.weightsBytes, 20000000000);
  assert.equal(result.memory.allocatedWeightBytes, 24000000000);
});

test('FP32 CPU expansion can exceed host RAM while GPU allocation remains within budget', () => {
  const hardware = profile('titan-rtx-24'); hardware.systemRamGiB = 12; hardware.systemReserveGiB = 0;
  const result = D.analyzeDeployment(fixture('fixture/bnb-int8-8b'), { ...bare, weightPrecision: 'auto', runtime: 'transformers', gpuOffloadPercent: 50 }, hardware);
  assert.equal(result.memory.devices[0].status, 'within-assumed-budget');
  assert.equal(result.memory.system.status, 'over-budget');
  assert.equal(result.status, 'over-budget');
});

test('explicit FP16 what-if precision does not silently retain an INT8 offload representation', () => {
  const result = D.analyzeDeployment(fixture('fixture/bnb-int8-8b'), { ...bare, runtime: 'transformers', gpuOffloadPercent: 50 }, 'titan-rtx-24');
  assert.equal(result.weights.hypothetical, true);
  assert.equal(result.memory.system.weightsBytes, 8000000000);
  assert.equal(result.memory.system.weightsBasis, 'same-weight-representation');
  assert.equal(result.memory.allocatedWeightBytes, 16000000000);
});

test('the mixed INT8 offload rule is not applied to a CPU backend or a fully GPU allocation', () => {
  const model = fixture('fixture/bnb-int8-8b');
  const options = { ...bare, weightPrecision: 'auto', runtime: 'transformers' };
  const host = D.analyzeDeployment(model, options, cpu);
  const gpu = D.analyzeDeployment(model, options, 'titan-rtx-24');
  assert.equal(host.memory.system.weightsBytes, 8000000000);
  assert.equal(host.memory.system.weightsBasis, 'same-weight-representation');
  assert.equal(gpu.memory.system.weightsBytes, 0);
  assert.equal(gpu.memory.allocatedWeightBytes, 8000000000);
});

test('another INT8 quantization method is not assigned bitsandbytes CPU behavior', () => {
  const model = fixture('fixture/bnb-int8-8b'); model.quantization.method = 'other-int8';
  const result = D.analyzeDeployment(model, { ...bare, weightPrecision: 'auto', runtime: 'transformers', gpuOffloadPercent: 50 }, 'titan-rtx-24');
  assert.equal(result.memory.system.weightsBytes, 4000000000);
  assert.equal(result.memory.system.weightsBasis, 'same-weight-representation');
});

test('context-sweep weight totals include expanded CPU offload allocations', () => {
  const sweep = D.contextSweep(fixture('fixture/bnb-int8-8b'), { ...bare, weightPrecision: 'auto', runtime: 'transformers', gpuOffloadPercent: 50 }, 'titan-rtx-24', [2048, 4096]);
  assert.equal(sweep[0].weightsBytes, 20000000000);
  assert.equal(sweep[1].weightsBytes, 20000000000);
  assert.equal(sweep[1].totalEstimatedBytes, 20536870912);
});

test('CPU KV on a GPU model is accounted for and labelled runtime-dependent', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, kvPlacement: 'cpu' }, 'titan-rtx-24');
  assert.equal(result.memory.devices[0].kvBytes, 0);
  assert.equal(result.memory.system.kvBytes, 536870912);
  assert.match(result.warnings.join(' '), /cache-offload/);
});

test('runtime allowance is charged to active GPUs and host, not idle devices', () => {
  const result = D.analyzeDeployment(gqa(), { ...bare, weightPrecision: 'int4', runtimeOverheadGiB: 1 }, 'tesla-k80-2x12');
  assert.equal(result.memory.devices[0].overheadBytes, D.GIB);
  assert.equal(result.memory.devices[1].overheadBytes, 0);
  assert.equal(result.memory.system.overheadBytes, D.GIB);
  assert.equal(result.runtime.overheadBytes, 2 * D.GIB);
});

test('reserve is removed from capacity rather than added to workload totals', () => {
  const hardware = profile('titan-rtx-24'); hardware.gpuReserveGiB = 23;
  const result = D.analyzeDeployment(gqa(), bare, hardware);
  assert.equal(result.memory.devices[0].availableBytes, D.GIB);
  assert.equal(result.memory.devices[0].estimatedBytes, 16536870912);
  assert.equal(result.status, 'over-budget');
});

test('vLLM capacity cannot overrule the K80/P40 documented GPU capability gate', () => {
  for (const id of ['tesla-k80-2x12', 'tesla-p40-24']) {
    const result = D.analyzeDeployment(gqa(), { ...bare, weightPrecision: 'int4', runtime: 'vllm' }, id);
    assert.equal(result.status, 'within-assumed-budget');
    assert.equal(result.compatibility.status, 'blocked');
    assert.equal(result.compatibility.checks.some(item => item.code === 'vllm-gpu-minimum'), true);
  }
});

test('native Windows and vLLM are an explicitly blocked combination', () => {
  const result = D.analyzeDeployment(gqa(), { ...precision, runtime: 'vllm' }, 'titan-rtx-24');
  assert.equal(result.compatibility.checks.some(item => item.code === 'vllm-native-windows'), true);
  const hardware = profile('titan-rtx-24'); hardware.os = 'wsl';
  assert.equal(D.analyzeDeployment(gqa(), { ...precision, runtime: 'vllm' }, hardware).compatibility.status, 'needs-verification');
});

test('bitsandbytes 8-bit path does not inherit generic Pascal 4-bit support', () => {
  const model = gqa(); model.quantization = { method: 'bitsandbytes', bits: 8 };
  const result = D.analyzeDeployment(model, { runtime: 'transformers' }, 'tesla-p40-24');
  assert.equal(result.compatibility.status, 'blocked');
  assert.equal(result.compatibility.checks.some(item => item.code === 'bnb-gpu-minimum'), true);
});

test('context above declared metadata is not claimed as supported', () => {
  assert.match(D.analyzeDeployment(gqa(), { ...precision, contextTokens: 16384 }).warnings.join(' '), /exceeds the declared model context/);
});

test('scenario does not invent execution or throughput evidence', () => {
  const result = D.analyzeDeployment(gqa(), precision);
  assert.equal(result.executionTested, false);
  assert.equal(result.throughputEstimate, null);
  assert.equal(result.runtime.measured, false);
  assert.equal(result.compatibility.status, 'needs-verification');
});

for (const [name, value] of [['contextTokens', 0], ['contextTokens', -1], ['contextTokens', '4096'], ['contextTokens', Infinity], ['sequences', 1.5], ['gpuOffloadPercent', 101], ['customWeightBits', NaN], ['runtimeOverheadGiB', -1], ['quantOverheadPercent', null], ['retainHostCopy', 'false'], ['runtime', 'unreviewed-command'], ['weightPrecision', '__proto__'], ['kvPrecision', 'FP16'], ['multiGpuMode', 'pool']]) {
  test('invalid ' + name + '=' + String(value) + ' produces an explicit input error', () => {
    const result = D.analyzeDeployment(gqa(), { [name]: value });
    assert.equal(result.status, 'invalid-input');
    assert.ok(result.errors.length);
  });
}

test('invalid hardware cannot silently borrow a working capacity', () => {
  assert.equal(D.analyzeDeployment(gqa(), precision, 'unknown-profile').status, 'invalid-input');
  assert.equal(D.analyzeDeployment(gqa(), precision, { ...cpu, systemReserveGiB: 33 }).status, 'invalid-input');
  assert.equal(D.analyzeDeployment(gqa(), precision, { ...cpu, gpus: [{ name: 'x', memoryGiB: 12, count: 17 }] }).status, 'invalid-input');
  assert.equal(D.analyzeDeployment(gqa(), { kvPlacement: 'gpu' }, cpu).status, 'invalid-input');
});

test('invalid split ratios and GPU indices are rejected', () => {
  assert.equal(D.analyzeDeployment(gqa(), { ...precision, selectedDeviceIndex: 8 }).status, 'invalid-input');
  assert.equal(D.analyzeDeployment(gqa(), { ...precision, multiGpuMode: 'layer-split', gpuSplit: [0.5, 0.4] }, 'tesla-k80-2x12').status, 'invalid-input');
  assert.equal(D.analyzeDeployment(gqa(), { ...precision, gpuSplit: [1] }).status, 'invalid-input');
});

test('empty and poisoned metadata yield unknown allocations rather than zero', () => {
  const empty = D.analyzeDeployment({}, precision);
  assert.equal(empty.status, 'indeterminate');
  assert.equal(empty.weights.estimatedBytes, null);
  assert.equal(empty.kv.bytes, null);
  assert.equal(empty.memory.totalEstimatedBytes, null);
  const model = gqa(); model.parameters.total = Infinity;
  assert.equal(D.analyzeDeployment(model, precision).weights.estimatedBytes, null);
  model.files.variants = 'not-an-array';
  assert.doesNotThrow(() => D.analyzeDeployment(model, precision));
});

test('overflowing dimensions cannot yield Infinity or a zero cache', () => {
  const model = gqa(); Object.assign(model.architecture, { numLayers: 1048576, kvHeads: 1048576, attentionHeads: 1048576, headDim: 1048576 });
  const result = D.analyzeDeployment(model, { ...precision, contextTokens: 16777216, sequences: 65536 });
  assert.equal(result.kv.bytes, null);
  assert.equal(result.status, 'indeterminate');
  assert.doesNotMatch(JSON.stringify(result), /Infinity|NaN/);
});

test('comparison retains separate capacity and software evidence per profile', () => {
  const results = D.compareProfiles(gqa(), precision);
  assert.equal(results.length, 6);
  assert.equal(new Set(results.map(result => result.hardware.id)).size, 6);
  assert.equal(results.find(result => result.hardware.id === 'tesla-k80-2x12').status, 'over-budget');
  assert.equal(results.find(result => result.hardware.id === 'cpu-32').memory.devices.length, 0);
});

test('context sweep is monotone, deduplicated, bounded, and marks unsupported lengths', () => {
  const results = D.contextSweep(gqa(), bare, cpu, [16384, 4096, 8192, 4096]);
  assert.deepEqual(results.map(item => item.contextTokens), [4096, 8192, 16384]);
  assert.deepEqual(results.map(item => item.kvBytes), [536870912, 1073741824, 2147483648]);
  assert.deepEqual(results.map(item => item.withinDeclaredContext), [true, true, false]);
  assert.equal(results.every(item => item.minimumGpuHeadroomBytes === null), true);
  assert.throws(() => D.contextSweep(gqa(), precision, cpu, new Array(129).fill(1024)), TypeError);
  assert.throws(() => D.contextSweep(gqa(), precision, cpu, [-1]), TypeError);
});

test('all caller-owned data is unchanged', () => {
  const model = gqa(), options = { ...precision, contextTokens: 2048 }, hardware = profile('titan-rtx-24');
  const before = JSON.stringify({ model, options, hardware });
  D.analyzeDeployment(model, options, hardware);
  D.contextSweep(model, options, hardware, [1024, 2048]);
  assert.equal(JSON.stringify({ model, options, hardware }), before);
});

test('formatting labels unknown values and binary units explicitly', () => {
  assert.equal(D.formatBytes(null), 'Unknown');
  assert.equal(D.formatBytes(Infinity), 'Unknown');
  assert.equal(D.formatBytes(D.GIB), '1.00 GiB');
  assert.equal(D.formatBytes(1000000000, 3), '0.931 GiB');
});

test('explicit adapter scope with unrelated files never qualifies full-model residency', () => {
  const model = gqa(); model.parameters.scope = 'adapter';
  const result = D.analyzeDeployment(model, precision);
  assert.equal(result.weights.estimatedBytes, null);
  assert.equal(result.status, 'indeterminate');
});

test('auto BF16 metadata warns about pre-Ampere execution independently of width', () => {
  const result = D.analyzeDeployment(gqa(), {}, 'titan-rtx-24');
  assert.equal(result.weights.dtype, 'bfloat16');
  assert.equal(result.compatibility.checks.some(item => item.code === 'bf16-device-check'), true);
});

test('hypothetical precision cannot rewrite the checkpoint backend requirement', () => {
  const model = gqa(); model.quantization = { method: 'bitsandbytes', bits: 8 };
  const result = D.analyzeDeployment(model, { runtime: 'transformers', weightPrecision: 'fp16' }, 'tesla-p40-24');
  assert.equal(result.weights.bits, 16);
  assert.equal(result.weights.sourceBits, 8);
  assert.equal(result.compatibility.status, 'blocked');
});

test('zero-byte artifact metadata cannot yield a zero-weight deployment success', () => {
  const model = fixture('fixture/multi-quant-8b'); model.files.variants[0].bytes = 0; model.files.variants[0].knownBytes = 0;
  const result = D.analyzeDeployment(model, { selectedVariantId: 'q4' });
  assert.equal(result.weights.artifactBytes, 0);
  assert.equal(result.weights.estimatedBytes, null);
  assert.equal(result.status, 'indeterminate');
});

test('explicit null hardware reserves are invalid rather than quietly defaulted', () => {
  assert.equal(D.analyzeDeployment(gqa(), precision, { ...cpu, systemReserveGiB: null }).status, 'invalid-input');
  assert.equal(D.analyzeDeployment(gqa(), precision, { ...cpu, gpuReserveGiB: null }).status, 'invalid-input');
});

test('optional undefined values behave as omitted without accepting null or strings', () => {
  const options = Object.fromEntries(Object.keys(D.DEFAULT_OPTIONS).map(key => [key, undefined]));
  const result = D.analyzeDeployment(gqa(), options);
  assert.equal(result.status, 'within-assumed-budget');
  assert.deepEqual(result.options, D.DEFAULT_OPTIONS);
  assert.equal(D.analyzeDeployment(gqa(), { selectedVariantId: null }).status, 'invalid-input');
});
