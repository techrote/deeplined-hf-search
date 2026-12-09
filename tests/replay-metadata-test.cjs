'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const intelligence = require('../src/intelligence.js');
const replay = require('../scripts/replay-metadata.cjs');

const SHA = 'a'.repeat(40), OTHER = 'b'.repeat(40);
const ANALYZER = 'src/intelligence.js';
const SOURCE = { sourceCommit: 'c'.repeat(40), sourceDirty: false, sourceHashes: { [ANALYZER]: 'd'.repeat(64) } };
const clone = value => JSON.parse(JSON.stringify(value));
function artifact(options = {}) {
  // Synthetic inputs test replay mechanics; they are not public model evidence.
  const rawInput = {
    model: { id: 'test/Replay-Model', sha: SHA, safetensors: { total: 1000, parameters: { F16: 1000 } }, siblings: [{ rfilename: 'model.safetensors', size: 2000 }] },
    config: { model_type: 'llama', architectures: ['LlamaForCausalLM'], num_hidden_layers: 2, hidden_size: 128, num_attention_heads: 4, num_key_value_heads: 2, head_dim: 32, max_position_embeddings: 1024, torch_dtype: 'float16' },
    tokenizerConfig: { tokenizer_class: 'ExampleTokenizer', model_max_length: 1024 },
    files: [{ path: 'model.safetensors', size: 2000 }],
    revision: SHA, acquiredAt: '2026-12-08T23:00:00.000Z',
    acquisition: {
      model: { status: 'available', revision: SHA, url: 'https://huggingface.co/api/models/test/Replay-Model/revision/' + SHA + '?blobs=true', acquiredAt: '2026-12-08T23:00:00.000Z' },
      config: { status: 'available', revision: SHA },
      tokenizerConfig: { status: 'available', revision: SHA },
      tree: { status: 'available', revision: SHA, pages: 1, truncated: false },
      manifestComplete: options.partial !== true
    }
  };
  if (options.unpinned) { delete rawInput.model.sha; delete rawInput.revision; rawInput.acquisition.model.revision = null; }
  const report = intelligence.analyzeModel(rawInput);
  report.sourceKind = 'live';
  report.acquisition = clone(rawInput.acquisition);
  report.benchmarks = [];
  if (options.partial) report.warnings.push(replay.WRAPPER_WARNINGS.partial);
  if (options.unpinned) report.warnings.push(replay.WRAPPER_WARNINGS.unpinned);
  return { schemaVersion: 1, kind: replay.KIND, ...clone(SOURCE), rawInput, report, estimate: { executionTested: false } };
}
function run(value, options = {}) { return replay.replayArtifact(value, { sourceIdentity: SOURCE, ...options }); }

test('exact raw inputs reproduce all normalized report fields and evidence under the same source', () => {
  const input = artifact(), before = JSON.stringify(input);
  const result = run(input, { includeReport: true });
  assert.equal(result.status, 'PASS');
  assert.equal(result.deterministicMatch, true);
  assert.equal(result.qualifiedReplay, true);
  assert.equal(result.source.analyzerMatches, true);
  assert.equal(result.wrapper.acquisition, 'exact-raw-input');
  assert.equal(result.normalizedReportSHA256, result.observedReportSHA256);
  assert.deepEqual(result.replayedReport.evidence, intelligence.analyzeModel(input.rawInput).evidence);
  assert.equal(JSON.stringify(input), before);
});
test('model-specific report and raw-input changes cause concrete field differences', () => {
  const changedInput = artifact(); changedInput.rawInput.config.num_key_value_heads = 1;
  const inputResult = run(changedInput);
  assert.equal(inputResult.success, false);
  assert(inputResult.differences.some(item => item.field === 'report.architecture.kvHeads'));
  const changedReport = artifact(); changedReport.report.parameters.total = 999;
  const reportResult = run(changedReport);
  assert.equal(reportResult.status, 'FAIL');
  assert(reportResult.differences.some(item => item.field === 'report.parameters.total'));
});
test('provenance URLs and revision identity are compared, not discarded with wrapper fields', () => {
  const changed = artifact();
  const index = changed.report.evidence.findIndex(item => item.url);
  changed.report.evidence[index].url = 'https://example.test/unrelated';
  changed.report.revision = OTHER;
  const result = run(changed);
  assert.equal(result.success, false);
  assert(result.differences.some(item => item.field === 'report.evidence[' + index + '].url'));
  assert(result.differences.some(item => item.field === 'report.revision'));
});
test('transport acquisition wrapper must exactly match rawInput or normalized analyzer provenance', () => {
  const input = artifact();
  input.report.acquisition.model.revision = OTHER;
  const failed = run(input);
  assert.equal(failed.success, false);
  assert(failed.differences.some(item => item.field === 'report.acquisition.model.revision'));
  const normalized = artifact();
  normalized.report.acquisition = intelligence.analyzeModel(normalized.rawInput).acquisition;
  assert.equal(run(normalized).success, true);
  assert.equal(run(normalized).wrapper.acquisition, 'normalized');
});
test('only justified client-added warnings are stripped; core warnings remain mandatory', () => {
  const partial = run(artifact({ partial: true }));
  assert.equal(partial.success, true);
  assert.deepEqual(partial.wrapper.addedWarnings, [replay.WRAPPER_WARNINGS.partial]);
  const unpinned = run(artifact({ unpinned: true }));
  assert.equal(unpinned.success, true);
  assert.deepEqual(unpinned.wrapper.addedWarnings, [replay.WRAPPER_WARNINGS.unpinned]);
  const unjustified = artifact(); unjustified.report.warnings.push(replay.WRAPPER_WARNINGS.partial);
  assert.equal(run(unjustified).success, false);
  const removed = artifact(); removed.report.warnings = [];
  assert.equal(run(removed).success, false);
  const invented = artifact(); invented.report.warnings.push('This model is guaranteed to run.');
  assert.equal(run(invented).success, false);
});
test('benchmarks and deployment estimates are explicitly outside metadata replay qualification', () => {
  const input = artifact();
  input.report.benchmarks = [{ value: 123, context: 'synthetic test-only data that replay does not validate' }];
  input.estimate = { inventedForTest: true };
  const result = run(input);
  assert.equal(result.success, true);
  assert.deepEqual(result.ignoredFields, ['report.sourceKind', 'report.benchmarks', 'estimate']);
  assert.match(result.note, /benchmarks, deployment estimates and model execution are not independently verified/);
  assert.equal(result.replayedReport, undefined);
});
test('different commits, modified sources and missing or mismatched analyzer hashes fail strict replay', () => {
  for (const mutate of [
    input => { input.sourceCommit = OTHER; },
    input => { input.sourceDirty = true; },
    input => { delete input.sourceDirty; },
    input => { input.sourceHashes[ANALYZER] = 'e'.repeat(64); },
    input => { delete input.sourceHashes; }
  ]) {
    const input = artifact(); mutate(input);
    const result = run(input);
    assert.equal(result.deterministicMatch, true);
    assert.equal(result.qualifiedReplay, false);
    assert.equal(result.success, false);
    assert(result.source.differences.length > 0);
  }
  assert.equal(run(artifact(), { sourceIdentity: { ...SOURCE, sourceDirty: true } }).success, false);
});
test('explicit source mismatch mode never labels another source as a qualified replay', () => {
  const input = artifact(); input.sourceCommit = OTHER;
  const result = run(input, { allowSourceMismatch: true });
  assert.equal(result.status, 'PASS_WITH_SOURCE_DIFFERENCE');
  assert.equal(result.success, true);
  assert.equal(result.qualifiedReplay, false);
  assert.equal(result.source.commitMatches, false);
  input.report.context.maxTokens = 999;
  assert.equal(run(input, { allowSourceMismatch: true }).success, false);
});
test('only the analyzer source hash is checked; other recorded module hashes remain disclosed', () => {
  const input = artifact(); input.sourceHashes['src/deployment.js'] = 'e'.repeat(64);
  const result = run(input);
  assert.equal(result.success, true);
  assert.deepEqual(result.source.checkedSourceFiles, [ANALYZER]);
  assert.deepEqual(result.source.uncheckedSourceFiles, ['src/deployment.js']);
});
test('schema, source identity and non-JSON structures are rejected before analysis', () => {
  for (const mutate of [
    input => { input.kind = 'other'; },
    input => { input.schemaVersion = 2; },
    input => { input.sourceCommit = 'main'; },
    input => { input.sourceDirty = 'false'; },
    input => { input.sourceHashes[ANALYZER] = 'not-a-digest'; },
    input => { input.rawInput.model = null; },
    input => { input.report = []; },
    input => { input.rawInput.config.num_hidden_layers = Infinity; },
    input => { input.rawInput.config.extra = JSON.parse('{"__proto__":{"polluted":true}}'); }
  ]) {
    const input = artifact(); mutate(input);
    assert.throws(() => run(input));
  }
  const cyclic = artifact(); cyclic.rawInput.self = cyclic.rawInput;
  assert.throws(() => run(cyclic), /cycle/);
  const deep = artifact(); let cursor = deep.rawInput;
  for (let i = 0; i < 70; i++) cursor = cursor.nested = {};
  assert.throws(() => run(deep), /structural/);
  assert.equal({}.polluted, undefined);
});
test('additional analyzer-owned fields are not silently ignored and differences are bounded', () => {
  const input = artifact();
  input.report.unexpected = true;
  let result = run(input);
  assert.equal(result.success, false);
  assert(result.differences.some(item => item.field === 'report.unexpected'));
  for (let i = 0; i < 200; i++) input.report['extra' + i] = i;
  result = run(input);
  assert.equal(result.differences.length, 100);
  assert.equal(result.differencesTruncated, true);
});
test('replay does not issue requests or consult a current Hub revision', () => {
  const previous = global.fetch;
  global.fetch = () => { throw new Error('Network access must not occur during replay'); };
  try { assert.equal(run(artifact()).success, true); }
  finally { global.fetch = previous; }
});
test('CLI replays captured directories, skips summary and returns nonzero for report mismatches', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deeplined-replay-'));
  const filename = path.join(directory, 'test--Replay-Model.json');
  try {
    const input = artifact();
    Object.assign(input, replay.readSourceIdentity());
    fs.writeFileSync(filename, JSON.stringify(input));
    fs.writeFileSync(path.join(directory, 'summary.json'), JSON.stringify({ results: [] }));
    fs.writeFileSync(path.join(directory, 'README.txt'), 'Not an artifact');
    const script = path.join(__dirname, '..', 'scripts', 'replay-metadata.cjs');
    const passed = spawnSync(process.execPath, [script, '--json', directory], { encoding: 'utf8' });
    assert.equal(passed.status, 0, passed.stderr + passed.stdout);
    const output = JSON.parse(passed.stdout);
    assert.equal(output.results.length, 1);
    assert.equal(output.results[0].status, 'PASS');
    input.report.id = 'test/Changed';
    fs.writeFileSync(filename, JSON.stringify(input));
    const failed = spawnSync(process.execPath, [script, '--json', directory], { encoding: 'utf8' });
    assert.equal(failed.status, 1);
    assert.equal(JSON.parse(failed.stdout).results[0].deterministicMatch, false);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
test('CLI rejects missing inputs and oversized artifacts without attempting analysis', () => {
  let stdout = '', stderr = '';
  const io = { stdout: { write: value => { stdout += value; } }, stderr: { write: value => { stderr += value; } } };
  assert.equal(replay.runCLI([], io), 2);
  assert.match(stderr, /Supply/);
  assert.equal(replay.runCLI(['--help'], io), 0);
  assert.match(stdout, /No network/);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'deeplined-replay-size-'));
  try {
    const filename = path.join(directory, 'large.json');
    fs.writeFileSync(filename, '');
    fs.truncateSync(filename, replay.MAX_BYTES + 1);
    assert.throws(() => replay.readArtifact(filename), /32 MiB/);
    assert.equal(replay.runCLI([filename], io), 1);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

