'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../src/research-workspace.js');

const SHA_A = 'a'.repeat(40), SHA_B = 'b'.repeat(40);
function report(id = 'research/Orchid-7B', revision = SHA_A, extra = {}) {
  return {
    schemaVersion: 1, id, revision, pinned: true, acquiredAt: '2026-12-08T00:00:00Z',
    architecture: { name: 'Illustrative decoder', modelType: 'llama', attentionType: 'GQA', numLayers: 32, hiddenSize: 4096, attentionHeads: 32, kvHeads: 8, headDim: 128 },
    parameters: { total: 7000000000, active: null }, context: { maxTokens: 8192 },
    tokenizer: { className: 'IllustrativeTokenizer', chatTemplatePresent: true },
    quantization: { method: 'gguf', families: ['gguf'] },
    files: { entries: [
      { path: 'orchid-Q4_K_M.gguf', size: 4200000000, weight: true },
      { path: 'orchid-Q8_0.gguf', size: 7600000000, weight: true },
      { path: 'config.json', size: 1024, weight: false },
      { path: 'tokenizer_config.json', size: null, weight: false },
      { path: 'notes/not automatically selected.md', size: 300, weight: false }
    ], variants: [
      { id: 'q4', label: 'Illustrative Q4_K_M', format: 'gguf', quantization: 'Q4_K_M', files: ['orchid-Q4_K_M.gguf'], bytes: 4200000000, complete: true, role: 'model' },
      { id: 'q8', label: 'Illustrative Q8_0', format: 'gguf', quantization: 'Q8_0', files: ['orchid-Q8_0.gguf'], bytes: 7600000000, complete: true, role: 'model' }
    ], manifestComplete: true },
    lineage: { parents: [] }, evidence: [], warnings: [],
    completeness: { known: 8, total: 10, percent: 80, missing: ['tokenizer.modelMaxLength'], conflicting: [], unverified: [] },
    license: 'apache-2.0', benchmarks: [], ...extra
  };
}
function score(value, overrides = {}) {
  const context = { format: 'model-index', dataset: { name: 'Synthetic test task', split: 'test', revision: SHA_A }, task: { type: 'text-generation' }, metric: { type: 'accuracy' }, source: { name: 'Test-only evidence' }, ...overrides };
  return { key: 'key-is-not-authoritative', label: 'Synthetic test metric', value, context: JSON.stringify(context), sourceURL: 'https://example.test/source' };
}
function record(extra = {}, options = {}) { return R.createRecord(report(undefined, undefined, extra), options); }

test('snapshot identity preserves model case and independent revisions', () => {
  assert.notEqual(R.snapshotKey(report('research/Orchid')), R.snapshotKey(report('research/orchid')));
  assert.notEqual(R.snapshotKey(report(undefined, SHA_A)), R.snapshotKey(report(undefined, SHA_B)));
  assert.equal(R.snapshotKey(report(undefined, null)), 'research/Orchid-7B@unresolved');
});
test('report validation refuses unsafe IDs, schemas and revision strings', () => {
  for (const id of ['owner', '../x', 'a/b/c', 'a/<script>', 'a/b?x=1', ' a/b', 'a\\b']) assert.throws(() => R.normalizeReport(report(id)));
  assert.throws(() => R.normalizeReport(report(undefined, 'refs/heads/evil')));
  assert.throws(() => R.normalizeReport(report(undefined, undefined, { schemaVersion: 9 })));
  assert.equal(R.normalizeReport(report(undefined, 'main')).pinned, false);
  assert.equal(R.normalizeReport(report(undefined, null)).pinned, false);
});
test('normalization does not mutate supplied evidence', () => {
  const input = report(), copy = JSON.stringify(input), out = R.normalizeReport(input);
  out.parameters.total = 1;
  assert.equal(JSON.stringify(input), copy);
});
test('unavailable numerical evidence remains null rather than zero', () => {
  const rows = R.summaryRows([record({ parameters: { total: null, active: null }, context: { maxTokens: null } })]);
  assert.equal(rows[0].parameterCount, null);
  assert.equal(rows[0].declaredContext, null);
  assert.equal(rows[0].estimatedTotalGiB, null);
});
test('non-finite values, unsafe prototype keys and excessive depth are rejected', () => {
  assert.throws(() => R.cloneSafe({ x: Infinity }));
  assert.throws(() => R.cloneSafe(JSON.parse('{"__proto__":{"polluted":true}}')));
  assert.throws(() => R.cloneSafe(JSON.parse('{"safe":{"constructor":{"prototype":{"polluted":true}}}}')));
  let deep = {}; for (let i = 0; i < 30; i++) deep = { next: deep };
  assert.throws(() => R.cloneSafe(deep));
  assert.equal({}.polluted, undefined);
});
test('tags, notes and exact snapshot refresh preserve local research', () => {
  const state = R.initialState(), original = record({}, { notes: 'Retain this hypothesis', tags: ' local , local, npc', selectedVariantId: 'q4' });
  R.upsertRecord(state, original);
  const updated = R.upsertRecord(state, record({ warnings: ['new evidence'] }));
  assert.equal(R.findCollection(state).entries.length, 1);
  assert.equal(updated.notes, 'Retain this hypothesis');
  assert.deepEqual(updated.tags, ['local', 'npc']);
  assert.equal(updated.selectedVariantId, 'q4');
  assert.deepEqual(updated.report.warnings, ['new evidence']);
});
test('workspace round trip retains selection and prunes missing selected snapshots', () => {
  const state = R.initialState(), entry = record(); R.upsertRecord(state, entry);
  state.activeKey = entry.key; state.selectedKeys = [entry.key, 'missing', entry.key];
  const restored = R.validateWorkspace(JSON.parse(JSON.stringify(state)));
  assert.deepEqual(restored.selectedKeys, [entry.key]);
  assert.equal(restored.activeKey, entry.key);
});
test('workspace validation rejects duplicate snapshots and duplicate collection IDs', () => {
  const state = R.initialState(), entry = record(); R.findCollection(state).entries = [entry, entry];
  assert.throws(() => R.validateWorkspace(state), /duplicate/i);
  const state2 = R.initialState(); state2.collections.push({ ...state2.collections[0] });
  assert.throws(() => R.validateWorkspace(state2), /duplicated/i);
});
test('collection bounds reject excess records without removing retained work', () => {
  const state = R.initialState();
  for (let i = 0; i < R.LIMITS.snapshots; i++) R.upsertRecord(state, R.createRecord(report('research/m' + i)));
  assert.throws(() => R.upsertRecord(state, R.createRecord(report('research/overflow'))), /limit/);
  assert.equal(R.findCollection(state).entries.length, R.LIMITS.snapshots);
});
test('storage quota failures retain session state and expose export recovery', () => {
  const adapter = R.storageAdapter({ getItem: () => null, setItem: () => { throw new Error('Quota exceeded'); } });
  const loaded = adapter.load(), entry = record(); R.upsertRecord(loaded.state, entry);
  const saved = adapter.save(loaded.state);
  assert.equal(saved.persistent, false); assert.match(saved.message, /export/i);
  assert.equal(R.findCollection(loaded.state).entries.length, 1);
});
test('unreadable storage remains protected from automatic overwrite', () => {
  let writes = 0;
  const adapter = R.storageAdapter({ getItem: () => '{bad json', setItem: () => writes++ });
  const loaded = adapter.load();
  assert.equal(loaded.persistent, false);
  adapter.save(loaded.state); assert.equal(writes, 0);
});
test('storage unavailable supports a complete session state', () => {
  const adapter = R.storageAdapter(null), loaded = adapter.load();
  assert.equal(loaded.state.collections.length, 1);
  assert.equal(loaded.persistent, false);
  assert.equal(adapter.save(loaded.state).persistent, false);
});
test('a persisted workspace whose pretty JSON exceeds the import cap has a complete portable compact backup', () => {
  let payload = Array.from({ length: 3 }, () => Array.from({ length: 9500 }, () => ({ a: 'x', b: 'y', c: 'z' })));
  for (let index = 0; index < 6; index++) payload = { nested: payload };
  const state = R.initialState(), entry = record({ additionalEvidence: payload }, { notes: 'Preserve all evidence and this note.' });
  R.upsertRecord(state, entry);
  const pretty = JSON.stringify(state, null, 2), compact = R.exportWorkspace(state);
  assert.ok(Buffer.byteLength(compact) < R.LIMITS.storageBytes);
  assert.ok(Buffer.byteLength(pretty) > R.LIMITS.importBytes);
  assert.throws(() => R.parseImport(pretty), /at most 4 MiB/);
  let stored;
  const adapter = R.storageAdapter({ getItem: () => null, setItem: (_key, raw) => { stored = raw; } }); adapter.load();
  assert.equal(adapter.save(state).persistent, true);
  assert.equal(stored, compact);
  const checkpoint = R.createWorkspaceCheckpoint(state), restored = R.parseImport(checkpoint.serialize()).collections[0].entries[0];
  assert.deepEqual(restored.report.additionalEvidence, payload);
  assert.equal(restored.notes, entry.notes);
});
test('aggregate byte and node admission rejects additions and edits while preserving the accepted portable workspace', () => {
  const state = R.initialState(), entry = record({ padding: Array.from({ length: 28 }, () => 'x'.repeat(140000)) }, { notes: 'Keep the accepted note.' });
  R.upsertRecord(state, entry);
  const initialBackup = R.exportWorkspace(state);
  const recoverySize = Buffer.byteLength(JSON.stringify(R.mergeImportedWorkspace(R.initialState(), R.parseImport(initialBackup))));
  const remaining = R.LIMITS.workspaceBytes - Math.max(Buffer.byteLength(initialBackup), recoverySize);
  assert.ok(remaining > 500 && remaining < 150000);
  entry.report.padding.push('y'.repeat(remaining - 103));
  const checkpoint = R.createWorkspaceCheckpoint(state), before = checkpoint.serialize();
  let writes = 0;
  const storage = R.storageAdapter({ getItem: () => null, setItem: () => writes++ }); storage.load();
  const volatile = storage.save(state);
  assert.equal(volatile.persistent, false);
  assert.equal(writes, 0);
  assert.match(volatile.message, /current session is retained.*Backup all/);
  const draft = checkpoint.restore(); draft.collections[0].entries[0].notes = 'n'.repeat(R.LIMITS.notes);
  assert.throws(() => checkpoint.commit(draft), /3.75 MiB/);
  assert.equal(checkpoint.serialize(), before);
  assert.equal(checkpoint.restore().collections[0].entries[0].notes, 'Keep the accepted note.');
  assert.throws(() => R.upsertRecord(state, R.createRecord(report('other/OverBudget'))), /3.75 MiB/);
  assert.equal(R.exportWorkspace(state), before);
  assert.equal(R.parseImport(before).collections[0].entries[0].notes, 'Keep the accepted note.');
  const freshRecovered = R.mergeImportedWorkspace(R.initialState(), R.parseImport(before));
  assert.equal(R.createWorkspaceCheckpoint(freshRecovered).restore().collections[0].entries[0].notes, 'Keep the accepted note.');
  const nodes = () => Array.from({ length: 2 }, () => Array.from({ length: 6000 }, () => ({ a: 1, b: 2, c: 3, d: 4 })));
  const bounded = R.initialState(); R.upsertRecord(bounded, record({ additionalEvidence: nodes() }));
  const accepted = R.exportWorkspace(bounded);
  assert.throws(() => R.upsertRecord(bounded, R.createRecord(report('other/TooManyNodes', SHA_B, { additionalEvidence: nodes() }))), /too complex/);
  assert.equal(R.exportWorkspace(bounded), accepted);
  const nodeCheckpoint = R.createWorkspaceCheckpoint(bounded), excessive = nodeCheckpoint.restore();
  excessive.collections[0].entries[0].report.anotherEvidence = nodes();
  assert.throws(() => nodeCheckpoint.commit(excessive), /too complex/);
  assert.equal(nodeCheckpoint.serialize(), accepted);
  assert.equal(R.parseImport(accepted).collections[0].entries.length, 1);
  let protectedWrites = 0;
  const guarded = R.storageAdapter({ getItem: () => accepted, setItem: () => protectedWrites++ }, value => { value.options.initializationEvidence = nodes(); return value; });
  const failedRestore = guarded.load();
  assert.equal(failedRestore.persistent, false);
  assert.match(failedRestore.message, /Original storage is protected/);
  assert.equal(failedRestore.state.collections[0].entries.length, 0);
  guarded.save(failedRestore.state); assert.equal(protectedWrites, 0);
  const full = R.initialState();
  full.collections = Array.from({ length: R.LIMITS.collections }, (_, index) => ({ id: 'kept-' + index, title: 'Kept collection ' + index, entries: [R.createRecord(report('kept/Model' + index), { notes: 'Retained note ' + index })] }));
  full.activeCollectionId = full.collections[0].id; full.hardware = { id: 'recorded-cpu', systemRamGiB: 128, gpus: [] }; full.options = { contextTokens: 8192 };
  const data = R.parseImport(R.exportWorkspace(full)), recovered = R.mergeImportedWorkspace(R.initialState(), data);
  assert.equal(recovered.collections.length, R.LIMITS.collections);
  assert.deepEqual(recovered.collections.map(collection => collection.entries[0].notes), full.collections.map(collection => collection.entries[0].notes));
  assert.deepEqual(recovered.hardware, full.hardware); assert.deepEqual(recovered.options, full.options);
  R.createWorkspaceCheckpoint(recovered);
  const named = R.initialState(); named.collections[0].title = 'Keep this named empty collection';
  assert.throws(() => R.mergeImportedWorkspace(named, data), /collection limit/);
  assert.equal(named.collections[0].title, 'Keep this named empty collection');
});
test('local filters combine terms, exclusions, tags and architecture', () => {
  const a = record({}, { notes: 'NPC planning', tags: ['shortlist'] });
  const b = R.createRecord(report('other/Experimental', SHA_B, { architecture: { modelType: 'mamba' } }), { notes: 'experimental NPC' });
  assert.deepEqual(R.filterRecords([a, b], { query: 'npc -experimental' }).map(x => x.key), [a.key]);
  assert.equal(R.filterRecords([a, b], { tag: 'shortlist', architecture: 'llama', format: 'gguf', license: 'apache' }).length, 1);
  assert.equal(R.filterRecords([a], { query: '"npc planning"' }).length, 1);
});
test('missing parameter counts do not satisfy numeric filters', () => {
  const a = record(), missing = R.createRecord(report('other/Unknown', SHA_A, { parameters: { total: null } }));
  assert.deepEqual(R.filterRecords([a, missing], { maxParams: 8000000000 }).map(x => x.key), [a.key]);
  assert.equal(R.filterRecords([a], { minParams: 8000000000 }).length, 0);
});
test('evidence and source filters distinguish missing, conflicting and fixtures', () => {
  const a = record(), fixture = record({ sourceKind: 'fixture', pinned: false }), conflict = R.createRecord(report('other/Conflict', SHA_A, { completeness: { percent: 40, missing: [], conflicting: ['parameters.total'] } }));
  assert.equal(R.filterRecords([a, conflict], { evidence: 'conflicting' }).length, 1);
  assert.equal(R.filterRecords([a, conflict], { evidence: 'missing' }).length, 1);
  assert.equal(R.filterRecords([a, fixture], { sourceKind: 'fixture' }).length, 1);
});
test('benchmark zero is retained and acquisition SHA is not an evaluated SHA', () => {
  const a = record({ benchmarks: [score(0)] }), group = R.benchmarkContexts([a])[0];
  assert.equal(group.models[a.key].value, 0);
  assert.equal(group.models[a.key].revisionStatus, 'unreported');
  assert.ok(group.missingContext.includes('evaluation precision'));
  assert.ok(group.missingContext.includes('harness/version'));
});
test('benchmark conflicts cannot become best-of rankings', () => {
  const a = record({ benchmarks: [score(0.5), score(0.6)] }), group = R.benchmarkContexts([a])[0];
  assert.equal(group.models[a.key].value, null);
  assert.equal(group.models[a.key].status, 'conflicting');
  assert.deepEqual(group.models[a.key].values, [0.5, 0.6]);
});
test('different dataset, task, scale, source and precision remain distinct contexts', () => {
  const scores = [score(1), score(2, { dataset: { name: 'Synthetic test task', split: 'validation', revision: SHA_A } }), score(3, { task: { type: 'classification' } }), score(4, { scale: 'percent' }), score(5, { source: { name: 'Different harness' } }), score(6, { precision: 'bf16' })];
  assert.equal(R.benchmarkContexts([record({ benchmarks: scores })]).length, 6);
});
test('untrusted duplicate keys do not merge differing evaluation contexts', () => {
  const a = score(0.4), b = score(0.7, { dataset: { name: 'Other task' } });
  a.key = b.key = 'claimed-identical';
  assert.equal(R.benchmarkContexts([record({ benchmarks: [a, b] })]).length, 2);
});
test('exact-context matching never inherits a base model score', () => {
  const a = record({ benchmarks: [score(0.4)] });
  const b = R.createRecord(report('other/Orchid-Q4', SHA_B, { lineage: { parents: [{ id: a.report.id }] }, benchmarks: [] }));
  const group = R.benchmarkContexts([a, b])[0];
  assert.equal(group.models[b.key], undefined);
});
test('historical leaderboard evaluated revisions remain visible', () => {
  const make = (id, revision, value) => ({ label: 'Synthetic historical unit test', value, sourceURL: 'https://example.test', context: JSON.stringify({ source: 'open-llm-leaderboard/contents', version: 'Open LLM Leaderboard v2', datasetRevision: SHA_A, metric: 'IFEval', precision: 'bfloat16', weightType: 'Original', chatTemplate: true, scale: 'normalized', model: id, evaluatedModelRevision: revision, evaluation: 'run', submitted: '2025-01-01', historical: true }) });
  const a = record({ benchmarks: [make('research/Orchid-7B', SHA_B, 1)] });
  const b = R.createRecord(report('other/Model', SHA_B, { benchmarks: [make('other/Model', SHA_B, 2)] }));
  const groups = R.benchmarkContexts([a, b]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].models[a.key].revisionStatus, 'different-or-mixed');
  assert.equal(groups[0].models[b.key].revisionStatus, 'matches');
});
test('malformed benchmark descriptors remain unavailable', () => {
  const a = record({ benchmarks: [{ label: 'malformed', value: 1, context: 'not json' }, { label: 'vague', value: 2, context: '{}' }, { label: 'bad', value: '99', context: '{}' }] });
  assert.equal(R.benchmarkContexts([a]).length, 0);
});
test('download plan chooses one alternative instead of summing the repository', () => {
  const plan = R.createDownloadPlan(record(), 'q4');
  assert.equal(plan.files.length, 3);
  assert.equal(plan.totalKnownBytes, 4200001024);
  assert.equal(plan.unknownSizeFiles, 1);
  assert.ok(plan.files.every(file => !file.path.includes('Q8')));
  assert.ok(plan.files.every(file => file.url.includes('/resolve/' + SHA_A + '/')));
});
test('synthetic fixture plans never provide actionable URLs', () => {
  const plan = R.createDownloadPlan(record({ sourceKind: 'fixture', pinned: true }), 'q4');
  assert.equal(plan.actionable, false);
  assert.ok(plan.files.every(file => file.url === null));
  assert.ok(plan.warnings.some(x => /synthetic/i.test(x)));
});
test('mutable and unresolved revisions cannot produce pinned plans', () => {
  for (const revision of [null, 'main']) {
    const plan = R.createDownloadPlan(R.createRecord(report(undefined, revision)), 'q4');
    assert.equal(plan.actionable, false);
    assert.ok(plan.files.every(file => file.url === null));
  }
});
test('paths are safely encoded and traversal paths are rejected', () => {
  for (const path of ['../model', 'a/../b', '/root', 'a//b', 'a\\b', 'a/\u0000x']) assert.equal(R.validPath(path), false);
  const url = R.pinnedFileURL(report(), 'weights/part #1?.gguf');
  assert.ok(url.includes('part%20%231%3F.gguf'));
  assert.equal(R.pinnedFileURL(report(), '../escape'), null);
  assert.equal(R.pinnedFileURL(report(undefined, 'main'), 'model.gguf'), null);
});
test('manifest filters reject hostile paths without creating link targets', () => {
  const input = report(); input.files.entries.push({ path: '../secret', size: 1 }, { path: 'a\\b', size: 1 });
  const out = R.normalizeReport(input);
  assert.ok(out.files.entries.every(file => R.validPath(file.path)));
  assert.equal(out.files.entries.length, 5);
});
test('download completeness warnings preserve adverse evidence', () => {
  const input = report(); input.files.manifestComplete = false; input.files.variants[0].complete = false; input.files.variants[0].role = 'adapter';
  const plan = R.createDownloadPlan(R.createRecord(input, { imported: true }), 'q4');
  assert.equal(plan.manifestComplete, false); assert.equal(plan.variantComplete, false);
  assert.ok(plan.warnings.some(x => /additional base/i.test(x)));
  assert.ok(plan.warnings.some(x => /Imported/i.test(x)));
});
test('CSV neutralizes spreadsheet formula prefixes including whitespace', () => {
  for (const text of ['=HYPERLINK("https://x")', '+cmd', '-1+2', '@SUM(A1)', ' \t=1', '\tplain', '\n=1']) assert.ok(R.csvCell(text).startsWith('"\''));
  assert.equal(R.csvCell('a"b'), '"a""b"');
  assert.equal(R.csvCell(0), '"0"');
});
test('Markdown output escapes untrusted HTML, table and link syntax', () => {
  const entry = record({}, { notes: '<img src=x onerror=alert(1)> | [click](javascript:bad)\n# pretend heading' });
  const dossier = R.buildDossier([entry], { title: '<script>alert(1)</script>' }), md = R.exportMarkdown(dossier);
  assert.ok(!md.includes('<img')); assert.ok(!md.includes('<script>'));
  assert.ok(md.includes('&lt;img')); assert.ok(md.includes('\\|')); assert.ok(md.includes('\\[click\\]'));
  assert.ok(md.includes('No comparable structured benchmark contexts'));
});
test('dossiers preserve source identity, hardware inputs, notes and nulls', () => {
  const entry = record({}, { notes: 'Trial needed', tags: ['local'], selectedVariantId: 'q4' });
  const dossier = R.buildDossier([entry], { build: { sourceCommit: SHA_A, sourceDigest: 'digest' }, hardware: { systemRamGiB: 32 }, options: { contextTokens: 8192 } });
  assert.equal(dossier.snapshots[0].report.revision, SHA_A);
  assert.equal(dossier.snapshots[0].selectedVariantId, 'q4');
  assert.equal(dossier.snapshots[0].notes, 'Trial needed');
  assert.equal(dossier.build.sourceCommit, SHA_A);
  assert.equal(dossier.options.contextTokens, 8192);
  assert.ok(R.exportCSV(dossier).includes('Trial needed'));
});
test('fixed-context dossiers preserve saved timestamps and export identical bytes', () => {
  const entry = record({}, { addedAt: '2024-01-02T03:04:05.000Z', now: '2024-02-03T04:05:06.000Z', notes: 'Saved research observation.' });
  const context = { title: 'Reproducible dossier', createdAt: '2026-12-08T00:00:00.000Z', build: { sourceCommit: SHA_A }, hardware: { id: 'cpu', systemRamGiB: 32, gpus: [] }, options: { contextTokens: 4096 } };
  const original = JSON.stringify(entry), first = R.buildDossier([entry], context), second = R.buildDossier([entry], context);
  assert.equal(first.snapshots[0].addedAt, entry.addedAt);
  assert.equal(first.snapshots[0].updatedAt, entry.updatedAt);
  assert.equal(first.createdAt, context.createdAt);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
  assert.equal(R.exportMarkdown(first), R.exportMarkdown(second));
  assert.equal(R.exportCSV(first), R.exportCSV(second));
  assert.equal(JSON.stringify(entry), original);
});
test('dossier import creates an explicitly unverified new collection', () => {
  const dossier = R.buildDossier([record({}, { tags: ['shortlist'], notes: 'notes' })], { title: 'Review these' });
  const imported = R.parseImport(JSON.stringify(dossier));
  assert.equal(imported.collections[0].title, 'Review these');
  assert.equal(imported.collections[0].entries[0].sourceKind, 'imported');
  assert.equal(imported.collections[0].entries[0].imported, true);
  assert.deepEqual(imported.collections[0].entries[0].tags, ['shortlist']);
});
test('fixture identity survives export and import without becoming acquired data', () => {
  const dossier = R.buildDossier([record({ sourceKind: 'fixture', pinned: false })]);
  const entry = R.parseImport(JSON.stringify(dossier)).collections[0].entries[0];
  assert.equal(entry.sourceKind, 'fixture'); assert.equal(entry.imported, true);
  assert.equal(R.createDownloadPlan(entry, 'q4').actionable, false);
});
test('imports reject unsupported schemas, duplicate snapshots and oversized payloads', () => {
  assert.throws(() => R.parseImport('{bad'));
  assert.throws(() => R.parseImport('{"schemaVersion":2}'));
  const dossier = R.buildDossier([record()]); dossier.snapshots.push(dossier.snapshots[0]);
  assert.throws(() => R.parseImport(JSON.stringify(dossier)), /duplicate/);
  assert.throws(() => R.parseImport(' '.repeat(R.LIMITS.importBytes + 1)), /4 MiB/);
});
test('prototype-polluting imports cannot modify the host object prototype', () => {
  assert.throws(() => R.parseImport('{"schemaVersion":1,"kind":"deeplined-research-dossier","__proto__":{"owned":true},"snapshots":[]}'));
  assert.equal({}.owned, undefined);
});
test('backup import marks restored claims unverified and keeps fixtures distinguished', () => {
  const state = R.initialState();
  R.upsertRecord(state, record());
  R.upsertRecord(state, R.createRecord(report('fixture/Model', SHA_B, { sourceKind: 'fixture' })));
  const imported = R.parseImport(JSON.stringify(state));
  assert.equal(imported.collections[0].entries.find(x => x.report.id === 'research/Orchid-7B').sourceKind, 'imported');
  assert.equal(imported.collections[0].entries.find(x => x.report.id === 'fixture/Model').sourceKind, 'fixture');
});

test('SHA casing is normalized without making repository IDs case-insensitive', () => {
  const a = R.createRecord(report('research/Model', SHA_A.toUpperCase()));
  const b = R.createRecord(report('research/Model', SHA_A));
  assert.equal(a.report.revision, SHA_A);
  assert.equal(a.key, b.key);
  assert.notEqual(a.key, R.createRecord(report('research/model', SHA_A)).key);
});
test('revision observations compare only exact repository IDs and preserve partial-manifest caveats', () => {
  const a = record(), b = R.createRecord(report(undefined, SHA_B, { context: { maxTokens: 16384 } }));
  b.report.files.manifestComplete = false;
  const unrelated = R.createRecord(report('research/orchid-7B', SHA_B));
  const calls = [];
  const changes = R.observedRevisionChanges([a, unrelated, b], (before, after) => {
    calls.push([before.id, after.id]);
    return { fromRevision: before.revision, toRevision: after.revision, ancestryVerified: false, changes: [{ field: 'context.maxTokens', before: before.context.maxTokens, after: after.context.maxTokens }], files: { added: [], removed: [], resized: [], contentChanged: [] } };
  });
  assert.equal(changes.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(changes[0].manifestsComplete, false);
  assert.equal(changes[0].comparison.ancestryVerified, false);
  assert.equal(changes[0].comparison.changes[0].after, 16384);
  const dossier = R.buildDossier([a, b], { revisionComparisons: changes });
  assert.equal(dossier.revisionComparisons.length, 1);
  assert.match(R.exportMarkdown(dossier), /Observed revision changes/);
});
test('variant normalization cannot shrink a large manifest into a fabricated tiny aggregate', () => {
  const input = report();
  input.files.entries = [{ path: 'model.gguf', size: 16000000000 }];
  input.files.variants = [{ id: 'quant', role: 'model', format: 'gguf', bits: 4, files: ['model.gguf', '../missing.gguf'], bytes: 1, knownBytes: 1, complete: true }];
  const entry = R.createRecord(input, { imported: true });
  assert.equal(entry.report.files.variants[0].bytes, null);
  assert.equal(entry.report.files.variants[0].knownBytes, 16000000000);
  assert.equal(entry.report.files.variants[0].complete, false);
  assert.equal(entry.report.files.variants[0].evidenceStatus, 'conflicting');
  const plan = R.createDownloadPlan(entry, 'quant');
  assert.equal(plan.totalKnownBytes, 16000000000);
  assert.equal(plan.variantComplete, false);
  assert.equal(plan.actionable, false);
  assert.ok(plan.files.every(file => file.url === null));
  const normalizedAgain = R.normalizeReport(entry.report);
  assert.equal(normalizedAgain.files.variants[0].bytes, null);
  assert.equal(normalizedAgain.files.variants[0].complete, false);
});
test('duplicate paths with contradictory sizes remain unavailable and invalidate manifest completeness', () => {
  const input = report();
  input.files.entries.push({ path: 'orchid-Q4_K_M.gguf', size: 1 });
  const normalized = R.normalizeReport(input);
  assert.equal(normalized.files.manifestComplete, false);
  assert.equal(normalized.files.entries.find(file => file.path === 'orchid-Q4_K_M.gguf').size, null);
  assert.equal(normalized.files.variants.find(variant => variant.id === 'q4').bytes, null);
});
test('imported immutable revision claims require source reacquisition before download', () => {
  const imported = R.parseImport(JSON.stringify(R.buildDossier([record()]))).collections[0].entries[0];
  assert.equal(imported.report.pinned, true);
  assert.equal(imported.pinQualified, false);
  assert.equal(R.createDownloadPlan(imported, 'q4').actionable, false);
  assert.equal(R.filterRecords([imported], { pin: 'pinned' }).length, 0);
  const state = R.initialState(); R.upsertRecord(state, imported); R.upsertRecord(state, record());
  const refreshed = R.findCollection(state).entries[0];
  assert.equal(refreshed.pinQualified, true);
  assert.equal(R.createDownloadPlan(refreshed, 'q4').actionable, true);
});
test('backup imports never retain acquisition-qualified pin flags', () => {
  const state = R.initialState(); R.upsertRecord(state, record());
  const entry = R.parseImport(JSON.stringify(state)).collections[0].entries[0];
  assert.equal(entry.pinQualified, false);
  assert.equal(R.createDownloadPlan(entry, 'q4').actionable, false);
});
test('sharded variants include their associated weight index without selecting alternate weights', () => {
  const input = report();
  input.files.entries = [
    { path: 'model-00001-of-00002.safetensors', size: 1000 }, { path: 'model-00002-of-00002.safetensors', size: 2000 },
    { path: 'model.safetensors.index.json', size: 200 }, { path: 'pytorch_model.bin.index.json', size: 150 },
    { path: 'pytorch_model.bin', size: 3000 }, { path: 'config.json', size: 100 }
  ];
  input.files.variants = [{ id: 'sharded', role: 'model', format: 'safetensors', files: input.files.entries.slice(0, 2).map(file => file.path), bytes: 3000, complete: true }];
  const plan = R.createDownloadPlan(R.createRecord(input), 'sharded');
  assert.ok(plan.files.some(file => file.path === 'model.safetensors.index.json'));
  assert.ok(!plan.files.some(file => file.path === 'pytorch_model.bin.index.json'));
  assert.ok(!plan.files.some(file => file.path === 'pytorch_model.bin'));
});
test('index companions stay within the selected safetensors or bin shard family', () => {
  for (const [extension, family, alternate] of [['safetensors', 'model-F16', 'model-Q4'], ['bin', 'pytorch_model', 'pytorch_model-Q4']]) {
    const input = report(), shards = ['00001', '00002'].map(number => 'weights/' + family + '-' + number + '-of-00002.' + extension);
    const index = 'weights/' + family + '.' + extension + '.index.json', otherIndex = 'weights/' + alternate + '.' + extension + '.index.json';
    input.files.entries = [
      ...shards.map(path => ({ path, size: 1000 })), { path: index, size: 200 }, { path: otherIndex, size: 200 },
      { path: 'weights/' + alternate + '-00001-of-00002.' + extension, size: 500 }, { path: 'weights/' + alternate + '-00002-of-00002.' + extension, size: 500 }
    ];
    input.files.variants = [{ id: 'selected', role: 'model', format: extension, files: shards, bytes: 2000, complete: true }];
    const selected = R.createDownloadPlan(R.createRecord(input), 'selected');
    assert.deepEqual(selected.files.filter(file => file.path.endsWith('.index.json')).map(file => file.path), [index]);
    assert.ok(!selected.files.some(file => file.path.includes(alternate)));
    input.files.entries = input.files.entries.filter(file => file.path !== index);
    const missing = R.createDownloadPlan(R.createRecord(input), 'selected');
    assert.equal(missing.files.filter(file => file.path.endsWith('.index.json')).length, 0);
    assert.ok(missing.warnings.some(warning => /matching shard index.*not included.*incomplete/i.test(warning)));
    const unclassified = ['weights/chunk-a.' + extension, 'weights/chunk-b.' + extension];
    input.files.entries = [...unclassified.map(path => ({ path, size: 1000 })), { path: index, size: 200 }];
    input.files.variants[0].files = unclassified;
    const unknown = R.createDownloadPlan(R.createRecord(input), 'selected');
    assert.equal(unknown.files.filter(file => file.path.endsWith('.index.json')).length, 0);
    assert.ok(unknown.warnings.some(warning => /index association.*unverified.*incomplete/i.test(warning)));
  }
});
test('adapter plans retain adapter configuration and additional-base warning', () => {
  const input = report();
  input.files.entries = [{ path: 'adapter_model.safetensors', size: 1000 }, { path: 'adapter_config.json', size: 200 }];
  input.files.variants = [{ id: 'adapter', role: 'adapter', format: 'safetensors', files: ['adapter_model.safetensors'], bytes: 1000, complete: true }];
  const plan = R.createDownloadPlan(R.createRecord(input), 'adapter');
  assert.ok(plan.files.some(file => file.path === 'adapter_config.json'));
  assert.ok(plan.warnings.some(warning => /additional base weights/i.test(warning)));
});
test('matching and missing evaluated revision claims stay mixed rather than verified', () => {
  const make = revision => ({ label: 'Synthetic historical test', value: 1, context: JSON.stringify({ source: 'open-llm-leaderboard/contents', version: 'Open LLM Leaderboard v2', datasetRevision: SHA_A, metric: 'IFEval', precision: 'bfloat16', weightType: 'Original', chatTemplate: true, scale: 'normalized', model: 'research/Orchid-7B', evaluatedModelRevision: revision, evaluation: revision ? 'known' : 'unknown' }) });
  const entry = record({ benchmarks: [make(SHA_A), make('')] });
  const group = R.benchmarkContexts([entry])[0];
  assert.equal(group.models[entry.key].value, 1);
  assert.equal(group.models[entry.key].revisionStatus, 'different-or-mixed');
  assert.equal(group.models[entry.key].scores.length, 2);
});
test('comparative hardware scenarios preserve model inputs and separate CPU placement', () => {
  const entry = record({}, { selectedVariantId: 'q4' });
  const options = { contextTokens: 16384, sequences: 2, gpuOffloadPercent: 75, kvPlacement: 'gpu', multiGpuMode: 'layer-split', gpuSplit: [0.5, 0.5], selectedDeviceIndex: 1 };
  const profiles = [{ id: 'gpu', gpus: [{ count: 2 }] }, { id: 'cpu', gpus: [] }];
  const results = R.compareHardwareScenarios(entry, options, profiles, (model, input, hardware) => ({ id: model.id, hardware, options: input, status: 'indeterminate' }));
  assert.equal(results.length, 2);
  assert.equal(results[0].options.gpuOffloadPercent, 75);
  assert.equal(results[0].options.selectedVariantId, 'q4');
  assert.equal(results[1].options.gpuOffloadPercent, 0);
  assert.equal(results[1].options.kvPlacement, 'cpu');
  assert.equal(results[1].options.selectedDeviceIndex, 0);
  assert.equal(results[1].options.gpuSplit, undefined);
  assert.equal(results[1].options.contextTokens, 16384);
  assert.equal(results[1].options.sequences, 2);
  assert.equal(options.gpuOffloadPercent, 75);
});
test('context v2 groups matching settings while retaining distinct evaluated model revisions', () => {
  const make = (revision, run) => score(0.5, { contextSchemaVersion: 2, scale: 'unitless fraction (synthetic test)', evaluatedModelRevision: revision, provenance: { result: { run_id: run } }, evaluationSettings: { result: { precision: 'bf16', num_fewshot: 0, harness: 'explicit-v1', prompt_template: 'plain' } } });
  const a = record({ benchmarks: [make(SHA_A, 'a')] }), b = R.createRecord(report('other/Model', SHA_B, { benchmarks: [make(SHA_B, 'b')] }));
  const groups = R.benchmarkContexts([a, b]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].models[a.key].revisionStatus, 'matches');
  assert.equal(groups[0].models[b.key].revisionStatus, 'matches');
  assert.equal(groups[0].models[a.key].scores[0].context.includes('run_id'), true);
  assert.equal(groups[0].missingContext.length, 0);
});
test('context v2 keeps differing settings separate even with matching values and opaque keys', () => {
  const a = score(1, { contextSchemaVersion: 2, evaluatedModelRevision: SHA_A, evaluationSettings: { result: { precision: 'bf16', num_fewshot: 0 } } });
  const b = score(1, { contextSchemaVersion: 2, evaluatedModelRevision: SHA_B, evaluationSettings: { result: { precision: 'fp16', num_fewshot: 5 } } });
  const groups = R.benchmarkContexts([record({ benchmarks: [a, b] })]);
  assert.equal(groups.length, 2);
});
test('conflicting evaluated revision arrays remain uncertain', () => {
  const a = score(1, { contextSchemaVersion: 2, evaluatedModelRevision: null, evaluatedModelRevisions: [SHA_A, SHA_B] });
  const entry = record({ benchmarks: [a] }), group = R.benchmarkContexts([entry])[0];
  assert.equal(group.models[entry.key].revisionStatus, 'different-or-mixed');
  assert.equal(group.models[entry.key].scores[0].evaluatedModelRevisions.length, 2);
});
test('malformed nested report fields cannot break collection rendering through coercion', () => {
  for (const [section, field] of [['architecture', 'modelType'], ['architecture', 'name'], ['context', 'interpretation'], ['tokenizer', 'className'], ['quantization', 'method']]) {
    const input = report(); input[section][field] = { toString: 'not callable' };
    assert.throws(() => R.createRecord(input), /expected string/);
  }
  const input = report(); input.parameters.total = '7 billion';
  assert.throws(() => R.createRecord(input), /expected number/);
  const evidence = report(); evidence.evidence = [{ field: 'parameters.total', source: { toString: null }, value: 1 }];
  assert.throws(() => R.createRecord(evidence), /expected string/);
  const unsafe = { toString: null, valueOf: null };
  for (const hardware of [{ label: unsafe }, { systemRamGiB: unsafe }, { gpus: unsafe }, { gpus: [{ name: unsafe }] }, { gpus: [{ memoryGiB: unsafe }] }, { interconnect: unsafe }]) {
    const state = R.initialState(); state.hardware = hardware;
    assert.throws(() => R.parseImport(JSON.stringify(state)), /expected|must be/);
    assert.throws(() => R.createWorkspaceCheckpoint(state), /expected|must be/);
  }
  for (const options of [{ runtime: unsafe }, { weightPrecision: unsafe }, { kvPlacement: unsafe }, { contextTokens: unsafe }, { retainHostCopy: unsafe }]) {
    const state = R.initialState(); state.options = options;
    assert.throws(() => R.parseImport(JSON.stringify(state)), /expected/);
  }
  const numeric = R.initialState(); numeric.hardware = { systemRamGiB: -1, gpus: [] }; numeric.options = { contextTokens: -1 };
  assert.equal(R.parseImport(JSON.stringify(numeric)).options.contextTokens, -1, 'Numeric range errors remain available to the estimator.');
});
test('malformed imported variant labels and duplicate IDs are rejected atomically', () => {
  const input = report(); input.files.variants[0].label = { toString: 'bad' };
  assert.throws(() => R.createRecord(input), /expected string/);
  const duplicate = report(); duplicate.files.variants[1].id = duplicate.files.variants[0].id;
  assert.throws(() => R.createRecord(duplicate), /unique/);
});
test('long but bounded selected variant identities survive a dossier round trip', () => {
  const input = report(), id = 'nested-'.repeat(100);
  input.files.variants[0].id = id;
  const entry = R.createRecord(input, { selectedVariantId: id });
  const dossier = R.buildDossier([entry]);
  assert.equal(dossier.snapshots[0].selectedVariantId, id);
  assert.equal(R.parseImport(JSON.stringify(dossier)).collections[0].entries[0].selectedVariantId, id);
});
test('headline allocation estimates retain host expansion and do not turn unknown allocation into raw weights', () => {
  const entry = record();
  const expanded = R.summaryRows([entry], [{ weights: { estimatedBytes: 1073741824 }, memory: { allocatedWeightBytes: 4294967296, totalEstimatedBytes: 6000000000 } }])[0];
  assert.equal(expanded.representationWeightGiB, 1);
  assert.equal(expanded.allocatedWeightGiB, 4);
  const unknown = R.summaryRows([entry], [{ weights: { estimatedBytes: 1073741824 }, memory: { allocatedWeightBytes: null } }])[0];
  assert.equal(unknown.allocatedWeightGiB, null);
});
test('invalid and missing evaluated revision declarations cannot disappear into a matching SHA', () => {
  for (const declarations of [[SHA_A, null], [SHA_A, 'main'], [SHA_A, 42]]) {
    const item = score(1, { contextSchemaVersion: 2, evaluatedModelRevision: null, evaluatedModelRevisions: declarations });
    const entry = record({ benchmarks: [item] }), value = R.benchmarkContexts([entry])[0].models[entry.key];
    assert.equal(value.revisionStatus, 'different-or-mixed');
    assert.equal(value.scores[0].evaluatedRevisionUnresolved, true);
  }
  const legacy = record({ benchmarks: [score(1, { contextSchemaVersion: 2, evaluatedModelRevision: SHA_A })] });
  assert.equal(R.benchmarkContexts([legacy])[0].models[legacy.key].revisionStatus, 'matches');
});
test('generic benchmark contexts expose unknown metric scale instead of guessing normalization', () => {
  const unknown = R.benchmarkContexts([record({ benchmarks: [score(0.5)] })])[0];
  assert.ok(unknown.missingContext.includes('metric scale/unit'));
  const explicit = R.benchmarkContexts([record({ benchmarks: [score(50, { metric: { type: 'accuracy', unit: 'percent' } })] })])[0];
  assert.ok(!explicit.missingContext.includes('metric scale/unit'));
});
test('nested and structured benchmark scale descriptions survive compact display without conversion', () => {
  const cases = [
    [{ evaluationSettings: { result: { unit: '%' } } }, { field: 'evaluationSettings.result.unit', value: '%' }],
    [{ evaluationSettings: { entry: { units: 'points' } } }, { field: 'evaluationSettings.entry.units', value: 'points' }],
    [{ evaluationSettings: { metric: { scale: { minimum: 0, maximum: 1 } } } }, { field: 'evaluationSettings.metric.scale', value: { minimum: 0, maximum: 1 } }],
    [{ scale: [0, 100] }, { field: 'scale', value: [0, 100] }]
  ];
  for (const [context, expected] of cases) {
    const group = R.benchmarkContexts([record({ benchmarks: [score(0.5, context)] })])[0];
    assert.deepEqual(group.scaleDescriptions, [expected]);
    assert.ok(!group.missingContext.includes('metric scale/unit'));
  }
});
test('stored tensor counts remain numerically available with a visible parameter-proxy qualification', () => {
  const count = 137022720;
  for (const parameters of [
    { total: count, totalBasis: 'stored-tensor-proxy', totalIsProxy: true },
    { total: count, source: 'model-api.safetensors' },
    { total: count, totalBasis: 'reported-parameter-count', totalIsProxy: false, source: 'model-api.safetensors' }
  ]) {
    const entry = record({ parameters }), info = R.parameterCountInfo(entry.report);
    assert.equal(info.count, count);
    assert.equal(info.basis, 'stored-tensor-proxy');
    assert.equal(info.isProxy, true);
    assert.match(info.summary, /tensor elements \(proxy\)/);
    assert.match(info.description, /unique or trainable parameter count is unverified/);
    assert.equal(R.filterRecords([entry], { minParams: 137000000, maxParams: 138000000 }).length, 1);
    const row = R.summaryRows([entry])[0];
    assert.equal(row.parameterCount, count);
    assert.equal(row.parameterCountBasis, 'stored-tensor-proxy');
    assert.equal(row.parameterCountIsProxy, true);
    const dossier = R.buildDossier([entry]);
    assert.match(R.exportCSV(dossier), /"parameterCountBasis"/);
    assert.match(R.exportCSV(dossier), /"137022720","stored-tensor-proxy","true"/);
    assert.match(R.exportMarkdown(dossier), /Count basis/);
    assert.match(R.exportMarkdown(dossier), /Stored tensor-element proxy/);
    assert.equal(dossier.snapshots[0].report.parameters.total, count);
  }
});
test('reported, unavailable and unknown parameter-count bases remain distinct', () => {
  const reported = R.parameterCountInfo({ parameters: { total: 124000000, totalBasis: 'reported-parameter-count', totalIsProxy: false, source: 'config.json.num_parameters' } });
  assert.equal(reported.isProxy, false);
  assert.match(reported.summary, /reported parameters/);
  assert.equal(reported.source, 'config.json.num_parameters');
  const unknownBasis = R.parameterCountInfo({ parameters: { total: 124000000 } });
  assert.equal(unknownBasis.isProxy, null);
  assert.equal(unknownBasis.basis, 'unknown');
  assert.match(unknownBasis.summary, /basis unknown/);
  const unavailable = R.parameterCountInfo({ parameters: { total: null, totalBasis: 'stored-tensor-proxy', totalIsProxy: true } });
  assert.equal(unavailable.count, null);
  assert.equal(unavailable.isProxy, null);
  assert.equal(unavailable.summary, 'Parameter count unknown');
  assert.throws(() => record({ parameters: { total: 1, totalIsProxy: 'false' } }), /parameters.totalIsProxy/);
  assert.throws(() => record({ parameters: { total: 1, totalBasis: {} } }), /parameters.totalBasis/);
});
