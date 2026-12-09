(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DeeplinedResearch = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  'use strict';
  const SCHEMA_VERSION = 1;
  const STORAGE_KEY = 'deeplined-research-workstation-v1';
  const LIMITS = Object.freeze({ collections: 16, snapshots: 128, comparison: 8, importBytes: 4194304, storageBytes: 3145728, workspaceBytes: 3932160, notes: 8000, tags: 16, files: 4000, benchmarks: 1000 });
  const SHA = /^[a-f0-9]{40}$/i;
  const MODEL_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
  const DENIED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
  const GiB = 1073741824;
  let mountSequence = 0;
  function fail(message) { throw new Error(message); }
  function text(value, max = 1000) { return typeof value === 'string' ? value.slice(0, max) : ''; }
  function finite(value) { return typeof value === 'number' && Number.isFinite(value); }
  function utf8Size(value) {
    let size = 0;
    for (const char of value) { const code = char.codePointAt(0); size += code < 128 ? 1 : code < 2048 ? 2 : code < 65536 ? 3 : 4; }
    return size;
  }
  function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    return JSON.stringify(value === undefined ? null : value);
  }
  function cloneSafe(value) {
    let count = 0;
    const copy = (input, depth) => {
      if (++count > 120000 || depth > 18) fail('Research data is too complex.');
      if (input === null || input === undefined) return null;
      if (typeof input === 'string') { if (input.length > 150000) fail('A research text field exceeds its size limit.'); return input; }
      if (typeof input === 'boolean') return input;
      if (typeof input === 'number') { if (!Number.isFinite(input)) fail('Research data contains a non-finite number.'); return input; }
      if (Array.isArray(input)) { if (input.length > 10000) fail('A research list exceeds its size limit.'); return input.map(item => copy(item, depth + 1)); }
      if (typeof input !== 'object') fail('Research data must contain JSON values only.');
      const proto = Object.getPrototypeOf(input);
      if (proto !== Object.prototype && proto !== null) fail('Research data must contain plain objects.');
      const out = {};
      for (const key of Object.keys(input)) { if (DENIED_KEYS.has(key)) fail('Research data contains an unsafe property.'); out[key] = copy(input[key], depth + 1); }
      return out;
    };
    return copy(value, 0);
  }
  function preparePortable(value, maxBytes = LIMITS.importBytes) {
    const snapshot = cloneSafe(value), raw = JSON.stringify(snapshot);
    if (utf8Size(raw) > maxBytes) fail('Portable research data exceeds the ' + (maxBytes / 1048576) + ' MiB limit. Export retained work and remove snapshots before adding more.');
    return { snapshot, raw };
  }
  function prepareWorkspace(state) {
    const prepared = preparePortable(state, LIMITS.workspaceBytes);
    const recovered = mergeImportedWorkspace(initialState(), parseImport(prepared.raw));
    preparePortable(recovered, LIMITS.workspaceBytes);
    return prepared;
  }
  function exportWorkspace(state) { return prepareWorkspace(state).raw; }
  function createWorkspaceCheckpoint(state) {
    let accepted;
    const commit = candidate => {
      const next = prepareWorkspace(candidate);
      accepted = next; return next.raw;
    };
    commit(state);
    return Object.freeze({ commit, restore: () => cloneSafe(accepted.snapshot), serialize: () => accepted.raw });
  }
  function validModelId(value) { return typeof value === 'string' && MODEL_ID.test(value) && value.split('/').every(part => part !== '.' && part !== '..'); }
  function validPath(path) { return typeof path === 'string' && path.length > 0 && path.length <= 1024 && !/[\u0000-\u001f\u007f\\]/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..'); }
  function safeURL(value) {
    if (typeof value !== 'string' || value.length > 4096 || !/^https?:\/\/[^/\s]+/i.test(value) || /[\u0000-\u0020\u007f]/.test(value)) return null;
    if (typeof URL === 'undefined') return value;
    try { const url = new URL(value); return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null; } catch { return null; }
  }
  function normalizeTags(value) {
    const list = typeof value === 'string' ? value.split(',') : Array.isArray(value) ? value : [];
    return [...new Set(list.filter(item => typeof item === 'string').map(item => item.trim().slice(0, 40)).filter(Boolean))].slice(0, LIMITS.tags);
  }
  function requireFieldTypes(object, fields, type, prefix) {
    for (const key of fields) {
      const value = object[key];
      if (value !== null && value !== undefined && typeof value !== type) fail('Invalid ' + prefix + '.' + key + ': expected ' + type + ' or unknown.');
    }
  }
  function normalizeReport(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) fail('A model evidence report is required.');
    const report = cloneSafe(input);
    if (report.schemaVersion !== 1) fail('Unsupported model evidence schema.');
    if (!validModelId(report.id)) fail('A report has an invalid owner/model identifier.');
    if (report.revision !== null && report.revision !== undefined && report.revision !== 'main' && !(typeof report.revision === 'string' && SHA.test(report.revision))) fail('A report has an invalid revision.');
    report.revision = report.revision && SHA.test(report.revision) ? report.revision.toLowerCase() : report.revision || null;
    report.pinned = Boolean(report.pinned && SHA.test(report.revision || ''));
    for (const field of ['architecture', 'parameters', 'context', 'tokenizer', 'quantization', 'lineage', 'files', 'completeness']) if (!report[field] || typeof report[field] !== 'object' || Array.isArray(report[field])) report[field] = {};
    requireFieldTypes(report, ['acquiredAt', 'sourceKind'], 'string', 'report');
    requireFieldTypes(report.architecture, ['name', 'modelType', 'kind', 'attentionType', 'kvCacheKind', 'dtype'], 'string', 'architecture');
    requireFieldTypes(report.architecture, ['numLayers', 'hiddenSize', 'attentionHeads', 'kvHeads', 'headDim'], 'number', 'architecture');
    requireFieldTypes(report.parameters, ['total', 'active', 'storedTensorElements', 'adapterParameters'], 'number', 'parameters');
    requireFieldTypes(report.parameters, ['scope', 'source', 'totalBasis'], 'string', 'parameters');
    requireFieldTypes(report.parameters, ['totalIsProxy'], 'boolean', 'parameters');
    requireFieldTypes(report.context, ['maxTokens', 'tokenizerMaxTokens'], 'number', 'context');
    requireFieldTypes(report.context, ['interpretation'], 'string', 'context');
    requireFieldTypes(report.tokenizer, ['className'], 'string', 'tokenizer');
    requireFieldTypes(report.tokenizer, ['chatTemplatePresent'], 'boolean', 'tokenizer');
    requireFieldTypes(report.quantization, ['method'], 'string', 'quantization');
    requireFieldTypes(report.lineage, ['interpretation'], 'string', 'lineage');
    for (const field of ['evidence', 'warnings', 'benchmarks']) if (!Array.isArray(report[field])) report[field] = [];
    if (report.benchmarks.length > LIMITS.benchmarks) fail('A report exceeds the benchmark limit.');
    report.warnings = report.warnings.filter(item => typeof item === 'string').map(item => item.slice(0, 2000));
    const entries = Array.isArray(report.files.entries) ? report.files.entries : [];
    if (entries.length > LIMITS.files) fail('A report exceeds the repository manifest limit.');
    const entryMap = new Map();
    let manifestRejected = 0;
    for (const entry of entries) {
      if (!entry || !validPath(entry.path)) { manifestRejected++; continue; }
      const size = Number.isSafeInteger(entry.size) && entry.size >= 0 ? entry.size : null;
      if (entryMap.has(entry.path)) {
        const existing = entryMap.get(entry.path);
        if (existing.size !== size) {
          existing.size = null; existing.contentConflict = true;
          report.warnings.push('Conflicting manifest sizes for ' + entry.path + '; size is unavailable.');
        }
        manifestRejected++; continue;
      }
      entryMap.set(entry.path, { ...entry, size });
    }
    report.files.entries = [...entryMap.values()];
    if (manifestRejected) {
      report.files.manifestComplete = false;
      report.warnings.push(manifestRejected + ' invalid or duplicate manifest entries were rejected; manifest completeness is unverified.');
    }
    const variants = Array.isArray(report.files.variants) ? report.files.variants : [];
    const variantIds = new Set();
    report.files.variants = variants.filter(variant => variant && typeof variant.id === 'string' && Array.isArray(variant.files)).map(variant => {
      if (!variant.id || variant.id.length > 2048 || variantIds.has(variant.id)) fail('Weight variant IDs must be unique nonempty strings of at most 2048 characters.');
      variantIds.add(variant.id);
      requireFieldTypes(variant, ['label', 'format', 'role', 'evidenceStatus'], 'string', 'weight variant');
      const files = [...new Set(variant.files.filter(path => validPath(path) && entryMap.has(path)))];
      const dropped = files.length !== variant.files.length;
      const knownBytes = files.reduce((sum, path) => sum + (entryMap.get(path).size || 0), 0);
      const allKnown = files.length > 0 && files.every(path => entryMap.get(path).size !== null && !entryMap.get(path).contentConflict);
      const declaredConflict = finite(variant.bytes) && allKnown && variant.bytes !== knownBytes || finite(variant.knownBytes) && variant.knownBytes !== knownBytes;
      const compromised = dropped || declaredConflict || files.length === 0;
      const notes = Array.isArray(variant.notes) ? variant.notes.filter(note => typeof note === 'string') : [];
      if (dropped) notes.push('Invalid, absent or duplicate variant members were removed; completeness is not qualified.');
      if (declaredConflict) notes.push('Declared aggregate bytes contradict the retained manifest; aggregate size is not qualified.');
      if (compromised) report.warnings.push('Variant ' + variant.id + ': inconsistent membership or byte totals; complete model size is unavailable.');
      return { ...variant, files, knownBytes, bytes: !compromised && allKnown && !(variant.bytes === null && variant.complete === false) ? knownBytes : null, complete: compromised ? false : variant.complete, evidenceStatus: declaredConflict ? 'conflicting' : variant.evidenceStatus, notes: [...new Set(notes)] };
    });
    report.quantization.variants = report.files.variants;
    report.warnings = [...new Set(report.warnings.map(warning => warning.slice(0, 2000)))];
    report.benchmarks = report.benchmarks.filter(score => score && finite(score.value) && typeof score.context === 'string' && score.context.length <= 20000 && typeof score.label === 'string').map(score => ({ ...score, label: score.label.slice(0, 500), sourceURL: safeURL(score.sourceURL) || '' }));
    for (const item of report.evidence) if (item && typeof item === 'object') requireFieldTypes(item, ['field', 'status', 'source', 'path', 'note', 'url'], 'string', 'evidence');
    for (const field of ['missing', 'conflicting', 'unverified']) report.completeness[field] = Array.isArray(report.completeness[field]) ? report.completeness[field].filter(item => typeof item === 'string') : [];
    report.lineage.parents = Array.isArray(report.lineage.parents) ? report.lineage.parents.filter(item => item && typeof item === 'object') : [];
    for (const parent of report.lineage.parents) requireFieldTypes(parent, ['id', 'relation', 'revision', 'source', 'evidenceStatus'], 'string', 'lineage parent');
    report.quantization.families = Array.isArray(report.quantization.families) ? report.quantization.families.filter(item => typeof item === 'string') : [];
    return report;
  }
  function snapshotKey(report) { return report.id + '@' + (SHA.test(report.revision || '') ? report.revision.toLowerCase() : report.revision || 'unresolved'); }
  function createRecord(report, options = {}) {
    const normalized = normalizeReport(report);
    const now = typeof options.now === 'string' ? options.now : new Date().toISOString();
    const fixture = normalized.sourceKind === 'fixture' || Boolean(normalized.fixture) || options.sourceKind === 'fixture';
    const sourceKind = fixture ? 'fixture' : options.imported || normalized.sourceKind === 'imported' || options.sourceKind === 'imported' ? 'imported' : 'live';
    return { key: snapshotKey(normalized), report: normalized, sourceKind, imported: Boolean(options.imported), pinQualified: sourceKind === 'live' && normalized.pinned, notes: text(options.notes, LIMITS.notes), tags: normalizeTags(options.tags), addedAt: text(options.addedAt, 80) || now, updatedAt: now, selectedVariantId: text(options.selectedVariantId, 2048) };
  }
  function emptyCollection(title = 'Local research') {
    return { id: 'collection-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8), title: text(title, 80).trim() || 'Untitled collection', entries: [] };
  }
  function initialState() {
    const collection = emptyCollection();
    return { schemaVersion: 1, kind: 'deeplined-research-workspace', pristine: true, collections: [collection], activeCollectionId: collection.id, selectedKeys: [], activeKey: '', hardware: null, options: {} };
  }
  function validateScenarioFields(hardware, options) {
    if (hardware !== null && hardware !== undefined) {
      if (typeof hardware !== 'object' || Array.isArray(hardware)) fail('Hardware settings must be an object.');
      requireFieldTypes(hardware, ['id', 'label', 'os', 'interconnect'], 'string', 'hardware');
      requireFieldTypes(hardware, ['systemRamGiB', 'systemReserveGiB', 'gpuReserveGiB'], 'number', 'hardware');
      if (hardware.gpus !== null && hardware.gpus !== undefined && !Array.isArray(hardware.gpus)) fail('Hardware GPU groups must be an array.');
      for (const gpu of hardware.gpus || []) {
        if (!gpu || typeof gpu !== 'object' || Array.isArray(gpu)) fail('Each hardware GPU group must be an object.');
        requireFieldTypes(gpu, ['name', 'architecture'], 'string', 'hardware GPU');
        requireFieldTypes(gpu, ['memoryGiB', 'count', 'computeCapability', 'reserveGiB'], 'number', 'hardware GPU');
      }
    }
    if (options !== null && options !== undefined) {
      if (typeof options !== 'object' || Array.isArray(options)) fail('Scenario options must be an object.');
      requireFieldTypes(options, ['weightPrecision', 'selectedVariantId', 'kvPrecision', 'kvPlacement', 'runtime', 'multiGpuMode'], 'string', 'options');
      requireFieldTypes(options, ['customWeightBits', 'quantOverheadPercent', 'contextTokens', 'sequences', 'kvOverheadPercent', 'gpuOffloadPercent', 'selectedDeviceIndex', 'runtimeOverheadGiB', 'runtimeOverheadPercent'], 'number', 'options');
      requireFieldTypes(options, ['retainHostCopy'], 'boolean', 'options');
    }
  }
  function validateWorkspace(input) {
    const source = cloneSafe(input);
    if (!source || source.schemaVersion !== 1 || source.kind !== 'deeplined-research-workspace' || !Array.isArray(source.collections)) fail('Unsupported research collection file.');
    if (source.collections.length < 1 || source.collections.length > LIMITS.collections) fail('Invalid number of research collections.');
    validateScenarioFields(source.hardware, source.options);
    let count = 0;
    const ids = new Set();
    const collections = source.collections.map(collection => {
      if (!collection || typeof collection.id !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(collection.id) || ids.has(collection.id)) fail('A collection identifier is invalid or duplicated.');
      ids.add(collection.id);
      if (!Array.isArray(collection.entries)) fail('A collection is missing its snapshots.');
      count += collection.entries.length;
      if (count > LIMITS.snapshots) fail('The research workspace supports at most ' + LIMITS.snapshots + ' snapshots.');
      const keys = new Set();
      const entries = collection.entries.map(entry => {
        if (!entry || !entry.report) fail('A collection contains an invalid snapshot.');
        const record = createRecord(entry.report, { ...entry, now: entry.updatedAt });
        if (keys.has(record.key)) fail('A collection contains duplicate model revisions.');
        keys.add(record.key); return record;
      });
      return { id: collection.id, title: text(collection.title, 80).trim() || 'Untitled collection', entries };
    });
    const activeCollectionId = ids.has(source.activeCollectionId) ? source.activeCollectionId : collections[0].id;
    const active = collections.find(collection => collection.id === activeCollectionId);
    const selectedKeys = [...new Set(Array.isArray(source.selectedKeys) ? source.selectedKeys : [])].filter(key => active.entries.some(entry => entry.key === key)).slice(0, LIMITS.comparison);
    return preparePortable({ schemaVersion: 1, kind: source.kind, pristine: source.pristine === true && collections.length === 1 && collections[0].title === 'Local research' && collections[0].entries.length === 0, collections, activeCollectionId, selectedKeys, activeKey: active.entries.some(entry => entry.key === source.activeKey) ? source.activeKey : active.entries[0]?.key || '', hardware: source.hardware && typeof source.hardware === 'object' ? source.hardware : null, options: source.options && typeof source.options === 'object' ? source.options : {} }).snapshot;
  }
  function storageAdapter(storage, initialize = state => state) {
    let protectedOriginal = false;
    const admitted = state => createWorkspaceCheckpoint(initialize(state)).restore();
    return {
      load() {
        try {
          const raw = storage?.getItem(STORAGE_KEY);
          if (!raw) return { state: admitted(initialState()), persistent: Boolean(storage), message: storage ? 'Saved on this browser.' : 'Session only. Use Backup all to export your work.' };
          if (utf8Size(raw) > LIMITS.storageBytes) fail('Saved research exceeds the local storage limit.');
          return { state: admitted(validateWorkspace(JSON.parse(raw))), persistent: true, message: 'Saved on this browser.' };
        } catch (error) {
          protectedOriginal = true;
          return { state: admitted(initialState()), persistent: false, message: 'Local research could not be restored: ' + error.message + ' Original storage is protected from overwrite; this session can be exported.' };
        }
      },
      save(state) {
        try {
          if (protectedOriginal) fail('Unreadable original storage is protected from overwrite.');
          if (!storage) fail('Browser storage is unavailable.');
          const raw = exportWorkspace(state);
          if (utf8Size(raw) > LIMITS.storageBytes) fail('The local research storage limit was reached.');
          storage.setItem(STORAGE_KEY, raw);
          return { persistent: true, message: 'Saved on this browser.' };
        } catch (error) {
          return { persistent: false, message: error.message + ' Your current session is retained; use Backup all to export it.' };
        }
      }
    };
  }
  function findCollection(state) { return state.collections.find(collection => collection.id === state.activeCollectionId) || state.collections[0]; }
  function upsertRecord(state, record) {
    const collection = findCollection(state);
    const existing = collection.entries.find(entry => entry.key === record.key);
    if (!existing && state.collections.reduce((sum, item) => sum + item.entries.length, 0) >= LIMITS.snapshots) fail('The workspace has reached its ' + LIMITS.snapshots + ' snapshot limit. Export or remove some entries first.');
    const stored = existing ? { ...existing, report: record.report, sourceKind: record.sourceKind, imported: record.imported, pinQualified: record.pinQualified, updatedAt: record.updatedAt } : record;
    const entries = existing ? collection.entries.map(entry => entry === existing ? stored : entry) : [stored, ...collection.entries];
    prepareWorkspace({ ...state, pristine: false, collections: state.collections.map(item => item === collection ? { ...collection, entries } : item) });
    collection.entries = entries; state.pristine = false; return stored;
  }
  function reportedLicense(report) {
    const license = report.license || report.modelCard?.license;
    if (Array.isArray(license)) return license.filter(value => typeof value === 'string').join(', ');
    if (typeof license === 'string') return license;
    const evidence = report.evidence.find(item => item && /(?:^|\.)license$/i.test(item.field || '') && typeof item.value === 'string');
    return evidence?.value || '';
  }
  function filterRecords(records, filters = {}) {
    const query = text(filters.query).toLowerCase().trim();
    const terms = query.match(/(?:"[^"]*"|\S+)/g) || [];
    return records.filter(record => {
      const report = record.report;
      const haystack = [report.id, record.notes, ...record.tags, report.architecture.name, report.architecture.modelType, reportedLicense(report), ...(report.quantization.families || [])].filter(Boolean).join(' ').toLowerCase();
      for (let token of terms) {
        const excluded = token.startsWith('-') && token.length > 1;
        if (excluded) token = token.slice(1);
        token = token.replace(/^"|"$/g, '');
        if (token && (excluded ? haystack.includes(token) : !haystack.includes(token))) return false;
      }
      if (filters.tag && !record.tags.includes(filters.tag)) return false;
      if (filters.architecture && report.architecture.modelType !== filters.architecture) return false;
      if (filters.format && !report.files.variants.some(variant => variant.format === filters.format)) return false;
      if (filters.pin === 'pinned' && !record.pinQualified || filters.pin === 'unresolved' && record.pinQualified) return false;
      if (filters.sourceKind && record.sourceKind !== filters.sourceKind) return false;
      if (filters.evidence === 'conflicting' && !report.completeness.conflicting.length) return false;
      if (filters.evidence === 'missing' && !report.completeness.missing.length) return false;
      if (filters.evidence === 'known' && !(finite(report.completeness.percent) && report.completeness.percent >= 80)) return false;
      if (finite(filters.minParams) && !(finite(report.parameters.total) && report.parameters.total >= filters.minParams)) return false;
      if (finite(filters.maxParams) && !(finite(report.parameters.total) && report.parameters.total <= filters.maxParams)) return false;
      if (filters.license && !reportedLicense(report).toLowerCase().includes(String(filters.license).toLowerCase())) return false;
      return true;
    });
  }
  function benchmarkDescriptor(score) {
    try {
      const context = JSON.parse(score.context);
      if (!context || typeof context !== 'object' || Array.isArray(context) || !context.metric) return null;
      const descriptor = cloneSafe(context);
      if (descriptor.source === 'open-llm-leaderboard/contents' && descriptor.version === 'Open LLM Leaderboard v2') {
        for (const key of ['model', 'evaluatedModelRevision', 'evaluatedModelRevisions', 'evaluation', 'submitted', 'historical', 'note']) delete descriptor[key];
        if (!SHA.test(descriptor.datasetRevision || '') || typeof descriptor.precision !== 'string' || typeof descriptor.weightType !== 'string') return null;
      } else {
        if (!descriptor.dataset || !descriptor.task || !descriptor.source || !descriptor.format) return null;
        if (descriptor.contextSchemaVersion === 2) {
          delete descriptor.provenance;
          delete descriptor.evaluatedModelRevision;
          delete descriptor.evaluatedModelRevisions;
        }
      }
      return { key: stable(descriptor), descriptor, context };
    } catch { return null; }
  }
  function benchmarkSettingScopes(descriptor) {
    return [['', descriptor], ['metric', descriptor.metric], ['evaluationSettings.entry', descriptor.evaluationSettings?.entry], ['evaluationSettings.result', descriptor.evaluationSettings?.result], ['evaluationSettings.metric', descriptor.evaluationSettings?.metric]].filter(([, scope]) => scope && typeof scope === 'object');
  }
  function benchmarkScaleDescriptions(descriptor) {
    const values = [];
    for (const [path, scope] of benchmarkSettingScopes(descriptor)) {
      for (const key of ['scale', 'unit', 'units']) {
        if (scope[key] !== undefined && scope[key] !== null && scope[key] !== '') values.push({ field: path ? path + '.' + key : key, value: scope[key] });
      }
    }
    return values;
  }
  function benchmarkContextGaps(descriptor) {
    if (descriptor.version === 'Open LLM Leaderboard v2') {
      const missing = [];
      if (!descriptor.datasetRevision) missing.push('dataset revision');
      if (!descriptor.precision) missing.push('precision');
      if (descriptor.chatTemplate === null || descriptor.chatTemplate === undefined) missing.push('chat template setting');
      if (!descriptor.scale) missing.push('metric scale');
      return missing;
    }
    const dataset = descriptor.dataset || {};
    const scopes = benchmarkSettingScopes(descriptor).map(([, scope]) => scope);
    const has = names => scopes.some(scope => names.some(name => scope[name] !== undefined && scope[name] !== null && scope[name] !== ''));
    const missing = [];
    if (!dataset.split) missing.push('dataset split');
    if (!dataset.revision) missing.push('dataset revision');
    if (!dataset.config && !dataset.name && !dataset.type) missing.push('dataset identity');
    if (!has(['precision', 'dtype', 'torch_dtype'])) missing.push('evaluation precision');
    if (!has(['harness', 'harnessVersion', 'harness_version', 'evaluation_harness'])) missing.push('harness/version');
    if (!has(['prompt', 'promptTemplate', 'prompt_template', 'chat_template'])) missing.push('prompt setup');
    if (!has(['fewShot', 'few_shot', 'num_fewshot', 'n_shots', 'shots'])) missing.push('few-shot setting');
    if (!benchmarkScaleDescriptions(descriptor).length) missing.push('metric scale/unit');
    return missing;
  }
  function benchmarkContexts(records) {
    const contexts = new Map();
    for (const record of records) {
      for (const score of record.report.benchmarks || []) {
        const identity = benchmarkDescriptor(score); if (!identity) continue;
        if (!contexts.has(identity.key)) contexts.set(identity.key, { key: identity.key, label: score.label, descriptor: identity.descriptor, scaleDescriptions: benchmarkScaleDescriptions(identity.descriptor), missingContext: benchmarkContextGaps(identity.descriptor), models: {} });
        const group = contexts.get(identity.key);
        if (!group.models[record.key]) group.models[record.key] = { scores: [], values: [], value: null, status: 'missing', revisionStatus: 'unreported' };
        const result = group.models[record.key];
        const rawRevisions = Array.isArray(identity.context.evaluatedModelRevisions) ? identity.context.evaluatedModelRevisions.slice() : [];
        if (identity.context.evaluatedModelRevisions !== undefined && !Array.isArray(identity.context.evaluatedModelRevisions)) rawRevisions.push(identity.context.evaluatedModelRevisions);
        if (identity.context.evaluatedModelRevision !== null && identity.context.evaluatedModelRevision !== undefined && identity.context.evaluatedModelRevision !== '') rawRevisions.push(identity.context.evaluatedModelRevision);
        const unresolvedRevision = rawRevisions.length === 0 || rawRevisions.some(value => typeof value !== 'string' || !SHA.test(value));
        const declaredRevisions = [...new Set(rawRevisions.filter(value => typeof value === 'string' && SHA.test(value)).map(value => value.toLowerCase()))];
        result.scores.push({ ...score, evaluatedModelRevision: declaredRevisions.length === 1 ? declaredRevisions[0] : null, evaluatedModelRevisions: declaredRevisions, evaluatedRevisionUnresolved: unresolvedRevision, historical: Boolean(identity.context.historical) });
        result.values = [...new Set(result.scores.map(item => item.value))];
        result.value = result.values.length === 1 ? result.values[0] : null;
        result.status = result.values.length === 1 ? 'reported' : 'conflicting';
        const revisions = [...new Set(result.scores.flatMap(item => item.evaluatedModelRevisions))];
        result.revisionStatus = revisions.length === 0 ? 'unreported' : result.scores.every(item => !item.evaluatedRevisionUnresolved && item.evaluatedModelRevisions.length === 1 && item.evaluatedModelRevision === record.report.revision) ? 'matches' : 'different-or-mixed';
      }
    }
    return [...contexts.values()].sort((a, b) => a.label.localeCompare(b.label));
  }
  function observedRevisionChanges(records, compareSnapshots) {
    if (typeof compareSnapshots !== 'function') return [];
    const groups = new Map(), changes = [];
    for (const record of records) {
      if (!groups.has(record.report.id)) groups.set(record.report.id, []);
      groups.get(record.report.id).push(record);
    }
    for (const group of groups.values()) {
      const first = group[0];
      for (const next of group.slice(1)) {
        if (!first.report.revision || !next.report.revision || first.report.revision === next.report.revision) continue;
        try {
          changes.push({ modelId: first.report.id, fromKey: first.key, toKey: next.key, manifestsComplete: first.report.files.manifestComplete === true && next.report.files.manifestComplete === true, comparison: cloneSafe(compareSnapshots(first.report, next.report)) });
        } catch (error) {
          changes.push({ modelId: first.report.id, fromKey: first.key, toKey: next.key, manifestsComplete: false, error: error.message });
        }
      }
    }
    return changes;
  }
  function pinnedFileURL(report, path) {
    if (!validModelId(report.id) || !report.pinned || !SHA.test(report.revision || '') || !validPath(path)) return null;
    return 'https://huggingface.co/' + report.id.split('/').map(encodeURIComponent).join('/') + '/resolve/' + report.revision + '/' + path.split('/').map(encodeURIComponent).join('/') + '?download=true';
  }
  function createDownloadPlan(record, variantId, options = {}) {
    const report = record.report, variant = report.files.variants.find(item => item.id === variantId);
    if (!variant) fail('Select one weight variant for a download plan.');
    const selected = new Set(variant.files);
    const indexedWeights = variant.files.filter(path => /\.(?:safetensors|bin)$/i.test(path)), expectedIndexes = new Set();
    let unclassifiedWeights = 0;
    for (const path of indexedWeights) {
      const shard = path.match(/^(.+)-(\d+)-of-(\d+)(\.(?:safetensors|bin))$/i);
      if (shard && Number.isSafeInteger(Number(shard[2])) && Number(shard[2]) > 0 && Number.isSafeInteger(Number(shard[3])) && Number(shard[3]) >= Number(shard[2])) expectedIndexes.add(shard[1] + shard[4] + '.index.json');
      else unclassifiedWeights++;
    }
    if (options.includeCompanions !== false) {
      const directories = new Set(variant.files.map(path => path.slice(0, path.lastIndexOf('/') + 1)));
      for (const entry of report.files.entries) {
        const directory = entry.path.slice(0, entry.path.lastIndexOf('/') + 1), basename = entry.path.slice(directory.length);
        if (/^(?:config\.json|generation_config\.json|tokenizer(?:_config)?\.json|special_tokens_map\.json|added_tokens\.json|tokenizer\.model|spiece\.model|vocab\.(?:json|txt)|merges\.txt|README\.md)$/i.test(basename) && (directory === '' || directories.has(directory))) selected.add(entry.path);
        if (expectedIndexes.has(entry.path)) selected.add(entry.path);
        if ((variant.role === 'adapter' || variant.files.some(path => /(?:^|\/)adapter_model\./i.test(path))) && directories.has(directory) && basename === 'adapter_config.json') selected.add(entry.path);
      }
    }
    if (Array.isArray(options.paths)) { selected.clear(); for (const path of options.paths) if (report.files.entries.some(entry => entry.path === path)) selected.add(path); }
    const actionable = Boolean(record.sourceKind === 'live' && !record.imported && record.pinQualified && report.pinned && SHA.test(report.revision || ''));
    const files = report.files.entries.filter(entry => selected.has(entry.path)).map(entry => ({ path: entry.path, bytes: entry.size, url: actionable ? pinnedFileURL(report, entry.path) : null }));
    const warnings = [];
    for (const path of expectedIndexes) if (!files.some(file => file.path === path)) warnings.push('Matching shard index ' + path + ' is not included; this file plan may be incomplete.');
    if (indexedWeights.length > 1 && unclassifiedWeights) warnings.push('Shard index association is unverified for selected nonstandard weight filenames; no unrelated index is assumed, and this file plan may be incomplete.');
    if (!report.pinned) warnings.push('Revision is unresolved. Acquire a 40-character source revision before downloading.');
    if (record.sourceKind === 'fixture') warnings.push('Synthetic fixture: no network download links are generated.');
    if (variant.complete !== true) warnings.push('The selected variant has not been established as a complete weight set.');
    if (report.files.manifestComplete !== true) warnings.push('The repository manifest is partial or completeness is unverified.');
    if (variant.role !== 'model') warnings.push('This variant may be an adapter or auxiliary artifact; additional base weights may be required.');
    if (record.imported || record.sourceKind === 'imported') warnings.push('Imported revision claims are unverified. Refresh the same revision against the source to qualify file links.');
    return { schemaVersion: 1, kind: 'deeplined-download-plan', modelId: report.id, revision: report.revision, sourceKind: record.sourceKind, variantId: variant.id, variantLabel: variant.label, manifestComplete: report.files.manifestComplete === true, variantComplete: variant.complete === true, totalKnownBytes: files.reduce((sum, file) => sum + (file.bytes || 0), 0), unknownSizeFiles: files.filter(file => file.bytes === null).length, actionable, files, warnings, note: 'A pinned URL does not establish access, license suitability, runtime support, or a complete runnable installation. Files are not downloaded by this manifest.' };
  }
  function csvCell(value) {
    let raw = value === null || value === undefined ? '' : String(value);
    if (/^[\s\u0000-\u001f]*[=+\-@]/.test(raw) || /^[\t\r\n]/.test(raw)) raw = "'" + raw;
    return '"' + raw.replace(/"/g, '""') + '"';
  }
  function markdownCell(value) {
    return String(value === null || value === undefined ? 'Unknown' : value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/([\[\]\x60*_])/g, '\\$1');
  }
  function parameterCountInfo(report) {
    const parameters = report.parameters || {}, count = finite(parameters.total) ? parameters.total : null;
    const source = typeof parameters.source === 'string' && parameters.source ? parameters.source : null;
    if (count === null) return { count: null, basis: null, isProxy: null, source, summary: 'Parameter count unknown', description: 'No usable count supplied.' };
    if (parameters.totalIsProxy === true || parameters.totalBasis === 'stored-tensor-proxy' || source === 'model-api.safetensors') return { count, basis: 'stored-tensor-proxy', isProxy: true, source, summary: formatNumber(count) + ' tensor elements (proxy)', description: 'Stored tensor-element proxy; unique or trainable parameter count is unverified.' };
    if (parameters.totalBasis === 'reported-parameter-count' || parameters.totalIsProxy === false) return { count, basis: 'reported-parameter-count', isProxy: false, source, summary: formatNumber(count) + ' reported parameters', description: 'Reported parameter count; not independently verified.' };
    return { count, basis: 'unknown', isProxy: null, source, summary: formatNumber(count) + ' parameters (basis unknown)', description: 'Count basis is not supplied; unique or trainable parameter semantics are unverified.' };
  }
  function summaryRows(records, analyses = []) {
    return records.map((record, index) => {
      const report = record.report, result = analyses[index];
      const allocation = allocatedWeightBytes(result), count = parameterCountInfo(report);
      return { model: report.id, revision: report.revision || 'unresolved', source: record.sourceKind, pinned: report.pinned, architecture: report.architecture.name || report.architecture.modelType || 'Unknown', parameterCount: count.count, parameterCountBasis: count.basis, parameterCountIsProxy: count.isProxy, parameterCountSource: count.source, activeParameters: report.parameters.active ?? null, declaredContext: report.context.maxTokens ?? null, quantization: report.quantization.method || report.quantization.families?.join(', ') || 'Unknown', evidencePercent: report.completeness.percent ?? null, representationWeightGiB: finite(result?.weights?.estimatedBytes) ? result.weights.estimatedBytes / GiB : null, allocatedWeightGiB: finite(allocation) ? allocation / GiB : null, estimatedKVGiB: finite(result?.kv?.bytes) ? result.kv.bytes / GiB : null, estimatedTotalGiB: finite(result?.memory?.totalEstimatedBytes) ? result.memory.totalEstimatedBytes / GiB : null, budgetStatus: result?.status || 'not analyzed', license: reportedLicense(report) || 'Unknown', tags: record.tags.join(', '), notes: record.notes };
    });
  }
  function buildDossier(records, context = {}) {
    if (!Array.isArray(records) || !records.length || records.length > LIMITS.snapshots) fail('Choose at least one model snapshot for the dossier.');
    const normalized = records.map(record => createRecord(record.report, { ...record, now: record.updatedAt }));
    return { schemaVersion: 1, kind: 'deeplined-research-dossier', title: text(context.title, 80) || 'Model research comparison', createdAt: context.createdAt || new Date().toISOString(), build: cloneSafe(context.build || {}), hardware: cloneSafe(context.hardware || null), options: cloneSafe(context.options || {}), snapshots: normalized, analysis: cloneSafe(context.analyses || []), revisionComparisons: cloneSafe(context.revisionComparisons || []), benchmarkContexts: benchmarkContexts(normalized), scope: 'Revision-specific metadata research and conditional memory estimates. No runtime execution or throughput qualification is implied.', notes: ['Missing evidence remains unknown.', 'Benchmarks are publisher reports. Exact contexts remain separate; no synthetic ranking or parent-score inheritance.', 'Synthetic fixture snapshots are examples and cannot establish real model properties.', 'Dossiers may contain private local notes; review before sharing.'] };
  }
  function exportCSV(dossier) {
    const rows = summaryRows(dossier.snapshots, dossier.analysis), keys = Object.keys(rows[0] || {});
    return '\ufeff' + [keys.map(csvCell).join(','), ...rows.map(row => keys.map(key => csvCell(row[key])).join(','))].join('\r\n');
  }
  function exportMarkdown(dossier) {
    const rows = summaryRows(dossier.snapshots, dossier.analysis);
    const lines = ['# ' + markdownCell(dossier.title), '', '**Created:** ' + markdownCell(dossier.createdAt), '', dossier.scope, '', '## Comparison', '', '| Model | Revision | Source | Architecture | Parameter count | Count basis | Context | Evidence coverage | Estimated total GiB | Budget |', '| --- | --- | --- | --- | ---: | --- | ---: | ---: | ---: | --- |'];
    for (const row of rows) lines.push('| ' + [row.model, row.revision, row.source, row.architecture, row.parameterCount, row.parameterCountBasis, row.declaredContext, row.evidencePercent === null ? null : row.evidencePercent + '%', row.estimatedTotalGiB === null ? null : row.estimatedTotalGiB.toFixed(3), row.budgetStatus].map(markdownCell).join(' | ') + ' |');
    const json = value => JSON.stringify(value, null, 2).replace(/~/g, '\\u007e');
    lines.push('', '## Estimator inputs', '', '~~~json', json({ hardware: dossier.hardware, options: dossier.options }), '~~~', '', '## Evidence and local notes');
    dossier.snapshots.forEach((record, index) => {
      const count = parameterCountInfo(record.report);
      lines.push('', '### ' + markdownCell(record.report.id), '', '- Source revision: ' + markdownCell(record.report.revision || 'unresolved'), '- Acquired: ' + markdownCell(record.report.acquiredAt), '- Parameter count: ' + markdownCell(count.summary), '- Count basis: ' + markdownCell(count.description), '- Count source: ' + markdownCell(count.source), '- Tags: ' + markdownCell(record.tags.join(', ') || 'none'), '- License metadata: ' + markdownCell(reportedLicense(record.report) || 'unknown'), '- Local notes: ' + markdownCell(record.notes || 'none'));
      for (const warning of record.report.warnings || []) lines.push('- Evidence warning: ' + markdownCell(warning));
      for (const warning of dossier.analysis[index]?.warnings || []) lines.push('- Estimate warning: ' + markdownCell(warning));
      for (const assumption of dossier.analysis[index]?.assumptions || []) lines.push('- Estimate assumption: ' + markdownCell(assumption));
      lines.push('', '<details><summary>Reported field evidence</summary>', '', '~~~json', json(record.report.evidence), '~~~', '', '</details>');
    });
    if (dossier.revisionComparisons?.length) lines.push('', '## Observed revision changes', '', 'Snapshot differences do not establish commit ancestry. Partial manifests can produce apparent file additions and removals.', '', '~~~json', json(dossier.revisionComparisons), '~~~');
    lines.push('', '## Benchmark contexts', '', 'Scores with different contexts remain separate. Context equality does not establish evaluation completeness or correctness. No overall rank is calculated.');
    if (!dossier.benchmarkContexts.length) lines.push('', 'No comparable structured benchmark contexts were present. No scores were invented.');
    for (const group of dossier.benchmarkContexts) {
      lines.push('', '### ' + markdownCell(group.label), '', 'Missing context: ' + markdownCell(group.missingContext.join(', ') || 'No tracked omissions'), '', '~~~json', json(group.descriptor), '~~~', '', '| Snapshot | Value | State | Evaluated revision |', '| --- | ---: | --- | --- |');
      for (const record of dossier.snapshots) { const result = group.models[record.key]; lines.push('| ' + [record.key, result?.value ?? null, result?.status || 'missing', result?.revisionStatus || 'unreported'].map(markdownCell).join(' | ') + ' |'); }
    }
    lines.push('', '## Source identity', '', '~~~json', json(dossier.build), '~~~', '', ...dossier.notes.map(note => '- ' + markdownCell(note)), '');
    return lines.join('\n');
  }
  function parseImport(raw) {
    if (typeof raw !== 'string' || utf8Size(raw) > LIMITS.importBytes) fail('Import files must be at most 4 MiB.');
    let input;
    try { input = JSON.parse(raw); } catch { fail('This file is not valid JSON.'); }
    input = cloneSafe(input);
    if (!input || input.schemaVersion !== 1) fail('Unsupported research file version.');
    validateScenarioFields(input.hardware, input.options);
    if (input.kind === 'deeplined-research-workspace') {
      const state = validateWorkspace(input);
      for (const collection of state.collections) for (const entry of collection.entries) { entry.imported = true; entry.pinQualified = false; if (entry.sourceKind !== 'fixture') entry.sourceKind = 'imported'; }
      return { kind: input.kind, collections: state.collections, hardware: state.hardware, options: state.options };
    }
    if (input.kind !== 'deeplined-research-dossier' || !Array.isArray(input.snapshots) || input.snapshots.length < 1 || input.snapshots.length > LIMITS.snapshots) fail('Expected a Deeplined comparison dossier or workspace backup.');
    const collection = emptyCollection(input.title || 'Imported research'), keys = new Set();
    collection.entries = input.snapshots.map(entry => {
      if (!entry || !entry.report) fail('The dossier contains an invalid snapshot.');
      const record = createRecord(entry.report, { ...entry, imported: true });
      if (keys.has(record.key)) fail('The dossier contains duplicate model revisions.');
      keys.add(record.key); return record;
    });
    return { kind: input.kind, collections: [collection], hardware: input.hardware && typeof input.hardware === 'object' ? input.hardware : null, options: input.options && typeof input.options === 'object' ? input.options : {} };
  }
  function mergeImportedWorkspace(state, data) {
    const pristine = state.pristine === true && state.collections.length === 1 && state.collections[0].title === 'Local research' && state.collections[0].entries.length === 0;
    if (!data || !Array.isArray(data.collections) || !data.collections.length) fail('The import has no research collections.');
    if ((pristine ? 0 : state.collections.length) + data.collections.length > LIMITS.collections) fail('Import would exceed the ' + LIMITS.collections + ' collection limit.');
    const retainedCount = pristine ? 0 : state.collections.reduce((sum, collection) => sum + collection.entries.length, 0);
    if (retainedCount + data.collections.reduce((sum, collection) => sum + collection.entries.length, 0) > LIMITS.snapshots) fail('Import would exceed the ' + LIMITS.snapshots + ' snapshot limit.');
    const candidate = cloneSafe(state);
    if (pristine) candidate.collections = [];
    const imported = data.collections.map(collection => ({ ...cloneSafe(collection), id: emptyCollection().id }));
    candidate.collections.push(...imported);
    if (pristine && data.kind === 'deeplined-research-workspace') {
      if (data.hardware) candidate.hardware = cloneSafe(data.hardware);
      candidate.options = cloneSafe(data.options || {});
    }
    candidate.pristine = false; candidate.activeCollectionId = imported[0].id; candidate.activeKey = imported[0].entries[0]?.key || ''; candidate.selectedKeys = [];
    return candidate;
  }
  function formatNumber(value) {
    if (!finite(value)) return 'Unknown';
    if (Math.abs(value) >= 1e9) return (value / 1e9).toLocaleString(undefined, { maximumFractionDigits: 2 }) + 'B';
    if (Math.abs(value) >= 1e6) return (value / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 }) + 'M';
    return value.toLocaleString(undefined, { maximumFractionDigits: 3 });
  }
  function formatGiB(value) { return finite(value) ? (value / GiB).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' GiB' : 'Unknown'; }
  function allocatedWeightBytes(result) {
    return result?.memory && Object.prototype.hasOwnProperty.call(result.memory, 'allocatedWeightBytes') ? result.memory.allocatedWeightBytes : result?.weights?.estimatedBytes;
  }
  function compareHardwareScenarios(record, options, profiles, analyze) {
    if (!record || typeof analyze !== 'function') return [];
    return profiles.map(profile => {
      const hasGPU = Array.isArray(profile.gpus) && profile.gpus.some(gpu => gpu.count > 0);
      const scenario = { ...options, selectedVariantId: record.selectedVariantId || options.selectedVariantId || '' };
      if (!hasGPU) { scenario.gpuOffloadPercent = 0; scenario.kvPlacement = 'cpu'; scenario.multiGpuMode = 'single'; scenario.selectedDeviceIndex = 0; delete scenario.gpuSplit; }
      try { return { profileId: profile.id, options: scenario, analysis: analyze(record.report, scenario, profile) }; }
      catch (error) { return { profileId: profile.id, options: scenario, analysis: { hardware: profile, status: 'invalid-input', errors: [error.message], memory: null, compatibility: { status: 'needs-verification', checks: [] } } }; }
    });
  }

  function mount(container, bridge = {}) {
    if (!container || !container.ownerDocument) fail('A research workstation container is required.');
    const doc = container.ownerDocument;
    const instanceId = 'dlw-instance-' + (++mountSequence);
    let fieldSequence = 0;
    const win = doc.defaultView || (typeof globalThis !== 'undefined' ? globalThis : {});
    const deployment = bridge.deployment || win.DeeplinedDeployment;
    const intelligence = bridge.intelligence || win.DeeplinedIntelligence;
    const profiles = deployment?.HARDWARE_PROFILES || [];
    let localStore;
    try { localStore = bridge.storage === undefined ? win.localStorage : bridge.storage; } catch { localStore = null; }
    const store = storageAdapter(localStore, source => {
      if (!source.hardware) source.hardware = cloneSafe(profiles[0] || { id: 'custom', label: 'Custom CPU system', systemRamGiB: 32, systemReserveGiB: 4, gpuReserveGiB: 2, gpus: [] });
      source.options = { ...(deployment?.DEFAULT_OPTIONS || {}), ...source.options }; return source;
    }), restored = store.load();
    let state = restored.state, storageStatus = restored;
    let tab = 'library', activeBenchmark = '', run = null, runSerial = 0, destroyed = false;
    let localFilters = {}, fileFilter = '', profileComparisonKey = '';
    const checkpoint = createWorkspaceCheckpoint(state);
    const refs = {};
    container.classList.add('dlw');
    container.setAttribute('aria-label', 'Model research workstation');
    const el = (tag, className, content) => {
      const node = doc.createElement(tag);
      if (className) node.className = className;
      if (content !== undefined) node.textContent = String(content);
      return node;
    };
    const button = (label, action, className) => {
      const node = el('button', className || 'dlw-button', label);
      node.type = 'button'; if (action) node.dataset.action = action;
      return node;
    };
    const badge = (label, tone = '') => el('span', 'dlw-badge' + (tone ? ' dlw-badge-' + tone : ''), label);
    const paragraph = (content, className = 'dlw-muted') => el('p', className, content);
    const labelField = (label, control, hint) => {
      const wrap = el('div', 'dlw-field'), title = el('label', 'dlw-label', label);
      const id = control.id || instanceId + '-field-' + (++fieldSequence);
      control.id = id; title.htmlFor = id; wrap.append(title, control);
      if (hint) {
        const description = el('small', 'dlw-muted', hint); description.id = id + '-description';
        control.setAttribute('aria-describedby', [control.getAttribute('aria-describedby'), description.id].filter(Boolean).join(' ')); wrap.append(description);
      }
      return wrap;
    };
    const select = (values, current, change) => {
      const node = el('select', 'dlw-select');
      for (const item of values) { const value = Array.isArray(item) ? item[0] : item, label = Array.isArray(item) ? item[1] : item; const option = el('option', '', label); option.value = value; node.append(option); }
      node.value = current || ''; if (change) node.addEventListener('change', () => change(node.value)); return node;
    };
    const input = (type, value, attrs = {}) => {
      const node = el('input', 'dlw-input'); node.type = type; node.value = value ?? '';
      for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
      return node;
    };
    const link = (label, url, className = 'dlw-link') => {
      const valid = safeURL(url); if (!valid) return el('span', 'dlw-muted', label);
      const node = el('a', className, label); node.href = valid; node.target = '_blank'; node.rel = 'noopener noreferrer'; return node;
    };
    const current = () => findCollection(state);
    const active = () => current().entries.find(entry => entry.key === state.activeKey) || null;
    const selected = () => state.selectedKeys.map(key => current().entries.find(entry => entry.key === key)).filter(Boolean);
    const analysisFor = record => {
      if (!record || !deployment?.analyzeDeployment) return null;
      try { return deployment.analyzeDeployment(record.report, { ...state.options, selectedVariantId: record.selectedVariantId || state.options.selectedVariantId || '' }, state.hardware); }
      catch (error) { return { status: 'invalid-input', label: 'Analysis unavailable', errors: [error.message], warnings: [], assumptions: [] }; }
    };
    function status(message, error = false) {
      refs.status.textContent = message;
      refs.status.className = 'dlw-status' + (error ? ' dlw-status-error' : '');
    }
    function persist(raise = false) {
      try { state.pristine = false; checkpoint.commit(state); }
      catch (error) {
        state = checkpoint.restore(); renderPanel(); renderHeader();
        status('Change rejected: ' + error.message + ' Previously accepted work has been retained.', true);
        if (raise) throw error;
        return false;
      }
      storageStatus = store.save(state);
      refs.storage.textContent = storageStatus.message;
      refs.storage.className = 'dlw-storage' + (storageStatus.persistent ? '' : ' dlw-warning-text');
      return true;
    }
    function setTab(next) {
      if (!['library', 'compare', 'deployment', 'delivery'].includes(next)) return;
      tab = next;
      for (const node of refs.tabs.children) { const chosen = node.dataset.tab === tab; node.classList.toggle('is-active', chosen); node.setAttribute('aria-selected', chosen ? 'true' : 'false'); node.tabIndex = chosen ? 0 : -1; }
      renderPanel();
    }
    function renderHeader() {
      const collection = current(), pinned = collection.entries.filter(entry => entry.pinQualified).length;
      refs.counts.replaceChildren(badge(collection.entries.length + ' snapshots'), badge(pinned + ' source-pinned'), badge(state.selectedKeys.length + ' selected', 'accent'));
      refs.collection.replaceChildren(...state.collections.map(collection => { const option = el('option', '', collection.title); option.value = collection.id; return option; }));
      refs.collection.value = state.activeCollectionId;
      refs.tabs.querySelector('[data-tab="compare"]').textContent = 'Compare' + (state.selectedKeys.length ? ' · ' + state.selectedKeys.length : '');
      refs.stop.disabled = !run; refs.acquire.disabled = Boolean(run);
    }
    function renderPanel() {
      refs.panel.replaceChildren();
      refs.panel.setAttribute('aria-labelledby', 'dlw-tab-' + tab);
      if (tab === 'library') renderLibrary();
      if (tab === 'compare') renderComparison();
      if (tab === 'deployment') renderDeployment();
      if (tab === 'delivery') renderDelivery();
      renderHeader();
    }
    function detailList(items) {
      const list = el('dl', 'dlw-facts');
      for (const [label, value] of items) list.append(el('dt', '', label), el('dd', '', value === null || value === undefined || value === '' ? 'Unknown' : String(value)));
      return list;
    }
    function bulletList(items, className = 'dlw-list') {
      const list = el('ul', className); for (const item of items) list.append(el('li', '', typeof item === 'string' ? item : JSON.stringify(item))); return list;
    }
    function expandable(title, content, open = false) {
      const details = el('details', 'dlw-details'); details.open = open; details.append(el('summary', '', title), content); return details;
    }
    function recordHeading(record) {
      const block = el('div', 'dlw-record-heading'); block.append(el('h3', '', record.report.id));
      const identity = el('div', 'dlw-identity');
      identity.append(badge(record.sourceKind === 'fixture' ? 'SYNTHETIC FIXTURE' : record.imported ? 'IMPORTED · UNVERIFIED' : record.report.pinned ? 'PINNED SNAPSHOT' : 'REVISION UNRESOLVED', record.sourceKind === 'fixture' || record.imported || !record.report.pinned ? 'warning' : 'accent'));
      identity.append(el('code', 'dlw-sha', record.report.revision || 'No immutable revision')); block.append(identity); return block;
    }
    function renderLibrary() {
      const toolbar = el('div', 'dlw-filterbar');
      const search = input('search', localFilters.query || '', { placeholder: 'Filter snapshots, notes, tags…', 'aria-label': 'Filter research snapshots', maxlength: '1000' });
      let searchTimer;
      search.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { localFilters.query = search.value; renderLibraryList(); }, 120); });
      toolbar.append(search);
      const advanced = el('details', 'dlw-filter-details'); advanced.append(el('summary', '', 'Refine collection'));
      const controls = el('div', 'dlw-filter-grid'), entries = current().entries;
      const unique = getter => [...new Set(entries.flatMap(getter).filter(Boolean))].sort();
      const addFilter = (name, title, values) => controls.append(labelField(title, select([['', 'Any'], ...values], localFilters[name], value => { localFilters[name] = value; renderLibraryList(); })));
      addFilter('architecture', 'Architecture', unique(entry => entry.report.architecture.modelType));
      addFilter('format', 'Weight format', unique(entry => entry.report.files.variants.map(item => item.format)));
      addFilter('tag', 'Tag', unique(entry => entry.tags));
      addFilter('pin', 'Revision', [['pinned', 'API-qualified pin'], ['unresolved', 'Unqualified revision']]);
      addFilter('sourceKind', 'Source', [['live', 'Acquired'], ['imported', 'Imported'], ['fixture', 'Synthetic fixtures']]);
      addFilter('evidence', 'Evidence', [['known', 'At least 80% fields present'], ['missing', 'Missing fields'], ['conflicting', 'Conflicting fields']]);
      const license = input('text', localFilters.license || '', { placeholder: 'e.g. apache', maxlength: '100' });
      license.addEventListener('change', () => { localFilters.license = license.value; renderLibraryList(); }); controls.append(labelField('License text', license));
      for (const [key, name] of [['minParams', 'Min count · B'], ['maxParams', 'Max count · B']]) {
        const field = input('number', finite(localFilters[key]) ? localFilters[key] / 1e9 : '', { min: '0', max: '100000', step: '0.1', placeholder: 'Any' });
        field.addEventListener('change', () => { localFilters[key] = field.value === '' ? null : Number(field.value) * 1e9; renderLibraryList(); }); controls.append(labelField(name, field));
      }
      controls.append(paragraph('Count filters include stored tensor proxies; inspect each snapshot’s count basis.'));
      const clear = button('Clear filters'); clear.addEventListener('click', () => { localFilters = {}; renderPanel(); }); controls.append(clear);
      advanced.append(controls); toolbar.append(advanced); refs.panel.append(toolbar);
      const split = el('div', 'dlw-library-layout'); refs.libraryList = el('div', 'dlw-library-list'); refs.libraryDetail = el('div', 'dlw-library-detail');
      split.append(refs.libraryList, refs.libraryDetail); refs.panel.append(split); renderLibraryList(); renderLibraryDetail();
    }
    function renderLibraryList() {
      if (!refs.libraryList?.isConnected || destroyed) return;
      refs.libraryList.replaceChildren();
      const entries = filterRecords(current().entries, localFilters);
      const summary = el('div', 'dlw-list-heading'); summary.append(el('span', '', entries.length + ' of ' + current().entries.length + ' snapshots'), button('Select visible', 'select-visible', 'dlw-text-button')); refs.libraryList.append(summary);
      if (!entries.length) {
        const empty = el('div', 'dlw-empty');
        empty.append(el('div', 'dlw-empty-glyph', '◇'), el('h3', '', current().entries.length ? 'No snapshots match' : 'Start with a model, keep the evidence'), paragraph(current().entries.length ? 'Try removing a collection filter.' : 'Enter an exact Hugging Face model ID above, add a discovery result, or explore the offline fixtures. Metadata only; weights stay on the Hub.'));
        if (!current().entries.length) empty.append(button('Explore research fixtures', 'fixtures', 'dlw-button dlw-button-primary'));
        refs.libraryList.append(empty); return;
      }
      for (const record of entries) {
        const row = el('article', 'dlw-snapshot' + (record.key === state.activeKey ? ' is-active' : ''));
        const checked = input('checkbox', '', { 'aria-label': 'Compare ' + record.report.id + ' revision ' + (record.report.revision || 'unresolved') }); checked.checked = state.selectedKeys.includes(record.key);
        checked.addEventListener('change', () => toggleSelected(record.key, checked.checked));
        const open = button('', '', 'dlw-snapshot-open'); open.dataset.key = record.key;
        open.append(el('strong', '', record.report.id), el('span', 'dlw-muted', record.report.architecture.modelType || 'Architecture unknown'));
        const meta = el('div', 'dlw-snapshot-meta');
        meta.append(el('span', '', parameterCountInfo(record.report).summary), el('span', '', finite(record.report.context.maxTokens) ? formatNumber(record.report.context.maxTokens) + ' context' : 'Context unknown'));
        const flags = el('div', 'dlw-tags');
        flags.append(badge(record.sourceKind === 'fixture' ? 'fixture' : record.report.pinned ? record.report.revision.slice(0, 8) : 'unresolved', record.sourceKind === 'fixture' ? 'warning' : ''));
        if (record.report.completeness.conflicting.length) flags.append(badge('conflicting', 'warning'));
        for (const tag of record.tags.slice(0, 3)) flags.append(badge(tag));
        open.append(meta, flags); open.addEventListener('click', () => { state.activeKey = record.key; persist(); renderLibraryList(); renderLibraryDetail(); });
        row.append(checked, open); refs.libraryList.append(row);
      }
    }
    function toggleSelected(key, checked) {
      if (checked && !state.selectedKeys.includes(key)) {
        if (state.selectedKeys.length >= LIMITS.comparison) { status('Compare up to ' + LIMITS.comparison + ' revision snapshots. Deselect one to add another.', true); renderLibraryList(); return; }
        state.selectedKeys.push(key);
      } else if (!checked) state.selectedKeys = state.selectedKeys.filter(item => item !== key);
      persist(); renderHeader();
    }
    function renderLibraryDetail() {
      refs.libraryDetail.replaceChildren(); const record = active();
      if (!record) {
        const intro = el('div', 'dlw-intro'); intro.append(el('span', 'dlw-eyebrow', 'A REPRODUCIBLE RESEARCH LOOP'), el('h3', '', 'Discover. Inspect. Compare.'), paragraph('Keep each model revision with its evidence, test a hardware scenario, and export the decisions behind your shortlist.'));
        const steps = el('ol', 'dlw-steps');
        for (const [title, copy] of [['Acquire a snapshot', 'Architecture, tokenizer, context, weights and lineage, with missing evidence visible.'], ['Model the deployment', 'Choose device memory, context, KV precision and offloading assumptions.'], ['Share a dossier', 'Export source revisions, estimator inputs and separated benchmark contexts.']]) { const item = el('li'); item.append(el('strong', '', title), paragraph(copy)); steps.append(item); }
        intro.append(steps, button('Go to model discovery', 'discover', 'dlw-button')); refs.libraryDetail.append(intro); return;
      }
      const report = record.report; refs.libraryDetail.append(recordHeading(record));
      const actions = el('div', 'dlw-inline-actions');
      actions.append(button('Analyze deployment', 'deployment'), button('File plan', 'delivery'), button('Inspect card & files', 'inspect'));
      if (record.sourceKind === 'fixture') actions.children[2].disabled = true;
      if (record.sourceKind !== 'fixture') actions.append(link('Open source', 'https://huggingface.co/' + report.id + (report.pinned ? '/tree/' + report.revision : '')));
      refs.libraryDetail.append(actions);
      const coverage = el('div', 'dlw-coverage'), pct = finite(report.completeness.percent) ? Math.max(0, Math.min(100, report.completeness.percent)) : 0;
      const meter = el('div', 'dlw-meter'); meter.setAttribute('role', 'img'); meter.setAttribute('aria-label', 'Evidence coverage ' + (finite(report.completeness.percent) ? pct + '%' : 'unknown'));
      const fill = el('span'); fill.style.width = pct + '%'; meter.append(fill);
      coverage.append(el('strong', '', finite(report.completeness.percent) ? pct.toFixed(0) + '% fields present' : 'Evidence coverage unknown'), meter, paragraph('Coverage describes available fields, not the correctness of model claims.')); refs.libraryDetail.append(coverage);
      const count = parameterCountInfo(report);
      refs.libraryDetail.append(detailList([
        ['Architecture', report.architecture.name || report.architecture.modelType], ['Attention', report.architecture.attentionType], ['Parameter count', count.summary], ['Count basis', count.description], ['Count source', count.source], ['Active parameters', formatNumber(report.parameters.active)], ['Declared context', finite(report.context.maxTokens) ? formatNumber(report.context.maxTokens) + ' tokens' : null], ['Tokenizer limit', finite(report.context.tokenizerMaxTokens) ? formatNumber(report.context.tokenizerMaxTokens) + ' tokens' : null], ['Layers / KV heads', (report.architecture.numLayers ?? '?') + ' / ' + (report.architecture.kvHeads ?? '?')], ['Tokenizer', report.tokenizer.className], ['Chat template', report.tokenizer.chatTemplatePresent === true ? 'Reported' : report.tokenizer.chatTemplatePresent === false ? 'Not reported' : null], ['Weight families', report.quantization.families.join(', ') || report.quantization.method], ['License metadata', reportedLicense(report)], ['Acquired', report.acquiredAt]
      ]));
      if (report.context.interpretation) refs.libraryDetail.append(paragraph(report.context.interpretation));
      const lineage = el('div', 'dlw-lineage');
      for (const parent of report.lineage.parents) {
        const row = el('div', 'dlw-lineage-row'); row.append(el('span', 'dlw-muted', (parent.relation || 'Declared base') + ' → '));
        if (validModelId(parent.id) && record.sourceKind !== 'fixture') row.append(link(parent.id, 'https://huggingface.co/' + parent.id)); else row.append(el('span', '', String(parent.id || 'Unknown')));
        row.append(badge(typeof parent.revision === 'string' ? parent.revision.slice(0, 8) : 'parent revision unreported')); lineage.append(row);
      }
      if (!lineage.children.length) lineage.append(paragraph('No explicit base relationship reported. Naming similarity is not treated as lineage.'));
      if (report.lineage.interpretation) lineage.append(paragraph(report.lineage.interpretation));
      const observations = Array.isArray(report.lineage.observedRevisions) ? report.lineage.observedRevisions : [];
      if (observations.length) lineage.append(el('pre', 'dlw-code', JSON.stringify(observations, null, 2)));
      refs.libraryDetail.append(expandable('Base relationships & revision lineage', lineage));
      const warnings = [...report.warnings];
      if (record.imported) warnings.unshift('This locally imported report has not been checked against its source. Refresh metadata to acquire a new observation.');
      if (warnings.length) refs.libraryDetail.append(expandable('Uncertainty & missing evidence · ' + warnings.length, bulletList(warnings), true));
      const evidence = el('div', 'dlw-evidence-table-wrap'), table = el('table', 'dlw-table'), head = el('thead'), hr = el('tr');
      for (const name of ['Field', 'State', 'Reported value', 'Source']) hr.append(el('th', '', name)); head.append(hr); table.append(head);
      const body = el('tbody');
      for (const item of report.evidence.slice(0, 300)) {
        if (!item || typeof item !== 'object') continue;
        const row = el('tr'), provenance = el('td');
        provenance.append(el('span', '', [item.source, item.path].filter(Boolean).join(' · ')));
        if (item.note) provenance.append(paragraph(String(item.note)));
        if (item.url && record.sourceKind !== 'fixture') provenance.append(link('Source evidence', item.url));
        row.append(el('td', '', item.field), el('td', '', item.status), el('td', '', typeof item.value === 'object' ? JSON.stringify(item.value) : item.value ?? 'Unknown'), provenance); body.append(row);
      }
      table.append(body); evidence.append(table); refs.libraryDetail.append(expandable('Field provenance · ' + report.evidence.length, evidence));
      const notes = el('div', 'dlw-notes'), tags = input('text', record.tags.join(', '), { placeholder: 'npc, local inference, shortlisted', maxlength: '800' });
      tags.addEventListener('change', () => { record.tags = normalizeTags(tags.value); record.updatedAt = new Date().toISOString(); persist(); renderLibraryList(); });
      const note = el('textarea', 'dlw-textarea'); note.value = record.notes; note.maxLength = LIMITS.notes; note.rows = 4; note.placeholder = 'Your hypothesis, constraints, test results or next step…';
      note.addEventListener('input', () => { record.notes = note.value; record.updatedAt = new Date().toISOString(); persist(); });
      notes.append(labelField('Research tags · comma separated', tags), labelField('Local research notes', note, 'Stored in this browser and included in dossier exports.')); refs.libraryDetail.append(notes);
      const footer = el('div', 'dlw-inline-actions'); footer.append(button('Refresh same revision', 'refresh'), button('Check latest revision', 'latest'), button('Remove snapshot', 'remove', 'dlw-text-button dlw-danger'));
      for (const node of footer.children) if (record.sourceKind === 'fixture' && node.dataset.action !== 'remove') node.disabled = true;
      refs.libraryDetail.append(footer);
    }
    function renderComparison() {
      const records = selected(), heading = el('div', 'dlw-section-heading'), title = el('div');
      title.append(el('h3', '', 'Compare the evidence'), paragraph('Each column is a specific revision. Unknown fields stay unknown; no model inherits its parent’s scores.')); heading.append(title, button('Choose snapshots', 'library')); refs.panel.append(heading);
      if (records.length < 2) { const empty = el('div', 'dlw-empty'); empty.append(el('h3', '', 'Select two to eight snapshots'), paragraph('Use the checkboxes in your collection to make a comparison. You can keep multiple revisions of the same model.'), button('Choose snapshots', 'library', 'dlw-button dlw-button-primary')); refs.panel.append(empty); return; }
      const analyses = records.map(analysisFor), wrap = el('div', 'dlw-table-scroll'), table = el('table', 'dlw-table dlw-comparison-table'), head = el('thead'), row = el('tr'); row.append(el('th', '', 'Evidence / scenario'));
      for (const record of records) { const cell = el('th'); cell.scope = 'col'; cell.append(el('strong', '', record.report.id), el('code', 'dlw-sha', record.report.revision?.slice(0, 12) || 'unresolved'), badge(record.sourceKind)); row.append(cell); }
      head.append(row); table.append(head);
      const body = el('tbody');
      const rows = [
        ['Architecture', record => record.report.architecture.name || record.report.architecture.modelType],
        ['Attention / KV model', record => [record.report.architecture.attentionType, record.report.architecture.kvCacheKind].filter(Boolean).join(' / ')],
        ['Parameter count', record => parameterCountInfo(record.report).summary], ['Count basis', record => parameterCountInfo(record.report).description], ['Count source', record => parameterCountInfo(record.report).source], ['Active parameters', record => formatNumber(record.report.parameters.active)],
        ['Declared context', record => formatNumber(record.report.context.maxTokens)], ['Tokenizer class', record => record.report.tokenizer.className],
        ['Reported chat template', record => record.report.tokenizer.chatTemplatePresent === true ? 'Yes' : record.report.tokenizer.chatTemplatePresent === false ? 'No' : null],
        ['Weight formats', record => [...new Set(record.report.files.variants.map(item => item.format))].join(', ')],
        ['Quantization family', record => record.report.quantization.method || record.report.quantization.families.join(', ')], ['License metadata', record => reportedLicense(record.report)],
        ['Evidence coverage', record => finite(record.report.completeness.percent) ? record.report.completeness.percent + '% fields present' : null],
        ['Conflicting fields', record => record.report.completeness.conflicting.join(', ') || 'None reported'],
        ['Allocated weight estimate', (_, index) => formatGiB(allocatedWeightBytes(analyses[index]))], ['KV estimate', (_, index) => formatGiB(analyses[index]?.kv?.bytes)],
        ['Total memory estimate', (_, index) => formatGiB(analyses[index]?.memory?.totalEstimatedBytes)], ['Assumed budget', (_, index) => analyses[index]?.label || analyses[index]?.status],
        ['Local notes', record => record.notes || '—']
      ];
      for (const [name, getter] of rows) { const tr = el('tr'), title = el('th', '', name); title.scope = 'row'; tr.append(title); records.forEach((record, index) => tr.append(el('td', '', getter(record, index) || 'Unknown'))); body.append(tr); }
      table.append(body); wrap.append(table); refs.panel.append(wrap);
      refs.panel.append(paragraph('Deployment values use the current hardware scenario (' + (state.hardware.label || 'custom') + '). A value within its assumed budget is not proof that the model can load or run.'), button('Edit hardware assumptions', 'deployment'));
      renderRevisionChanges(records); renderBenchmarkComparison(records); renderExports(records);
    }
    function renderRevisionChanges(records) {
      const changes = observedRevisionChanges(records, intelligence?.compareSnapshots);
      if (!changes.length) return;
      const section = el('section', 'dlw-benchmark-section');
      section.append(el('h3', '', 'Observed revision changes'), paragraph('Compare snapshots of the same exact repository. Direction follows selection order; these observations do not establish commit ancestry.'));
      for (const observed of changes) {
        const details = el('div');
        if (observed.error) { details.append(paragraph(observed.error, 'dlw-warning-text')); section.append(expandable(observed.modelId, details)); continue; }
        const diff = observed.comparison;
        details.append(paragraph((diff.fromRevision || '?') + ' → ' + (diff.toRevision || '?')));
        details.append(badge('Ancestry not verified', 'warning'));
        if (!observed.manifestsComplete) details.append(paragraph('One or both manifests are incomplete or unverified. Apparent additions/removals may reflect acquisition coverage.', 'dlw-warning-text'));
        const table = el('table', 'dlw-table'), head = el('thead'), row = el('tr');
        for (const label of ['Field', 'Earlier selection', 'Later selection']) row.append(el('th', '', label)); head.append(row); table.append(head);
        const body = el('tbody');
        for (const change of diff.changes || []) { const row = el('tr'); row.append(el('td', '', change.field), el('td', '', typeof change.before === 'object' ? JSON.stringify(change.before) : change.before ?? 'Unknown'), el('td', '', typeof change.after === 'object' ? JSON.stringify(change.after) : change.after ?? 'Unknown')); body.append(row); }
        if (body.children.length) { table.append(body); const wrap = el('div', 'dlw-table-scroll'); wrap.append(table); details.append(wrap); }
        else details.append(paragraph('No tracked metadata field changes were observed.'));
        const fileChanges = diff.files || {};
        for (const [key, title] of [['added', 'Added paths'], ['removed', 'Removed paths'], ['resized', 'Changed artifact sizes'], ['contentChanged', 'Changed content hashes']]) {
          const items = fileChanges[key] || [];
          if (!items.length) continue;
          const labels = items.slice(0, 300).map(item => typeof item === 'string' ? item : item.path + ': ' + String(item.before ?? 'unknown') + ' → ' + String(item.after ?? 'unknown') + (key === 'resized' ? ' bytes' : ''));
          const list = bulletList(labels); if (items.length > 300) list.append(el('li', '', 'Showing 300 of ' + items.length + ' changes. The dossier retains all observed changes.'));
          details.append(expandable(title + ' · ' + items.length, list));
        }
        if (diff.note) details.append(paragraph(diff.note));
        section.append(expandable(observed.modelId + ' · ' + (diff.fromRevision || '').slice(0, 8) + ' → ' + (diff.toRevision || '').slice(0, 8), details, true));
      }
      refs.panel.append(section);
    }
    function renderBenchmarkComparison(records) {
      const section = el('section', 'dlw-benchmark-section'); section.append(el('h3', '', 'Benchmark context explorer'), paragraph('Select one reported evaluation context. Scores keep their original scale. Missing and conflicting runs are never averaged into a rank.'));
      const groups = benchmarkContexts(records);
      if (!groups.length) { section.append(paragraph('No structured comparable scores are present in these snapshots. The workstation does not invent scores or scrape arbitrary README tables.')); refs.panel.append(section); return; }
      if (!groups.some(group => group.key === activeBenchmark)) activeBenchmark = groups[0].key;
      const chooser = select(groups.map(group => [group.key, group.label]), activeBenchmark, value => { activeBenchmark = value; renderPanel(); }); section.append(labelField('Evaluation context', chooser));
      const group = groups.find(item => item.key === activeBenchmark);
      const scales = group.scaleDescriptions.map(item => item.field + ': ' + (typeof item.value === 'string' ? item.value : JSON.stringify(item.value)));
      section.append(paragraph('Reported scale / unit: ' + (scales.length ? scales.join(' · ') : 'not supplied; values are shown without conversion.')));
      section.append(paragraph(group.missingContext.length ? 'Context incomplete: ' + group.missingContext.join(', ') + '. Matching reported descriptors do not establish comparable evaluation conditions.' : 'No tracked context omissions detected. These publisher-reported results remain unverified.', group.missingContext.length ? 'dlw-warning-text' : 'dlw-muted'));
      const table = el('table', 'dlw-table'), head = el('thead'), hr = el('tr');
      for (const name of ['Snapshot', 'Reported score', 'Evidence state', 'Evaluated revision']) hr.append(el('th', '', name)); head.append(hr); table.append(head);
      const body = el('tbody');
      for (const record of records) {
        const result = group.models[record.key], row = el('tr');
        row.append(el('td', '', record.report.id), el('td', 'dlw-mono', result?.value === null || result?.value === undefined ? '—' : String(result.value)), el('td', '', result?.status || 'missing'), el('td', '', result?.revisionStatus === 'matches' ? 'Matches this snapshot' : result?.revisionStatus === 'different-or-mixed' ? 'Different or mixed revision' : 'Not reported'));
        body.append(row);
      }
      table.append(body); const wrap = el('div', 'dlw-table-scroll'); wrap.append(table); section.append(wrap);
      section.append(expandable('Full evaluation context', el('pre', 'dlw-code', JSON.stringify(group.descriptor, null, 2))));
      for (const record of records) {
        const scores = group.models[record.key]?.scores || []; if (!scores.length) continue;
        const evidence = el('div', 'dlw-benchmark-evidence');
        for (const score of scores) { evidence.append(paragraph('Reported value ' + score.value + (score.historical ? ' · historical evaluation' : ''))); if (score.sourceURL) evidence.append(link('Published source', score.sourceURL)); evidence.append(el('pre', 'dlw-code', score.context)); }
        section.append(expandable('Run evidence · ' + record.report.id, evidence));
      }
      refs.panel.append(section);
    }

    function renderDeployment() {
      const records = selected().length ? selected() : active() ? [active()] : [];
      refs.panel.append(el('h3', '', 'Deployment scenario'), paragraph('Estimate memory with explicit assumptions. Device capacity, runtime support and execution speed are separate questions.'));
      const grid = el('div', 'dlw-deployment-layout'), controls = el('div', 'dlw-scenario-controls'), results = el('div', 'dlw-scenario-results');
      grid.append(controls, results); refs.panel.append(grid);
      const currentProfile = profiles.some(profile => profile.id === state.hardware.id) ? state.hardware.id : 'custom';
      controls.append(labelField('Hardware profile', select([...profiles.map(profile => [profile.id, profile.label]), ['custom', 'Custom profile']], currentProfile, value => {
        const profile = profiles.find(item => item.id === value); if (profile) state.hardware = cloneSafe(profile); else state.hardware.id = 'custom';
        if (!state.hardware.gpus?.length) { state.options.gpuOffloadPercent = 0; state.options.kvPlacement = 'cpu'; }
        persist(); renderPanel();
      })));
      const fields = el('div', 'dlw-two-col');
      const numberField = (name, value, attrs, update) => {
        const node = input('number', value, attrs);
        node.addEventListener('change', () => { if (!node.checkValidity() || node.value === '') { status('Enter a valid value for ' + name + '.', true); return; } update(Number(node.value)); persist(); renderPanel(); });
        return labelField(name, node);
      };
      fields.append(numberField('System RAM · GiB', state.hardware.systemRamGiB, { min: '1', max: '65536', step: '1' }, value => { state.hardware.systemRamGiB = value; state.hardware.id = 'custom'; state.hardware.label = 'Custom hardware profile'; }));
      fields.append(numberField('System reserve · GiB', state.hardware.systemReserveGiB, { min: '0', max: '65536', step: '0.5' }, value => { state.hardware.systemReserveGiB = value; }));
      const gpu = state.hardware.gpus?.[0];
      fields.append(numberField('VRAM per device · GiB', gpu?.memoryGiB || 0, { min: '0', max: '1024', step: '0.5' }, value => {
        if (!state.hardware.gpus?.length && value > 0) state.hardware.gpus = [{ name: 'Custom GPU', memoryGiB: value, count: 1, computeCapability: null }];
        else if (value === 0) state.hardware.gpus = []; else state.hardware.gpus[0].memoryGiB = value;
        state.hardware.id = 'custom'; state.hardware.label = 'Custom hardware profile';
      }));
      fields.append(numberField('Independent devices', gpu?.count || 0, { min: '0', max: '16', step: '1' }, value => {
        if (!value) state.hardware.gpus = []; else if (!state.hardware.gpus?.length) state.hardware.gpus = [{ name: 'Custom GPU', memoryGiB: 24, count: value, computeCapability: null }]; else state.hardware.gpus[0].count = value;
        state.hardware.id = 'custom'; state.hardware.label = 'Custom hardware profile';
      }));
      fields.append(numberField('Reserve per GPU · GiB', state.hardware.gpuReserveGiB, { min: '0', max: '1024', step: '0.25' }, value => { state.hardware.gpuReserveGiB = value; }));
      controls.append(fields);
      controls.append(labelField('Target operating system', select([['windows', 'Windows'], ['linux', 'Linux'], ['wsl', 'WSL · separate target'], ['macos', 'macOS'], ['unspecified', 'Unspecified']], state.hardware.os || 'unspecified', value => { state.hardware.os = value; persist(); renderPanel(); })));
      controls.append(labelField('Interconnect assumption', select([['pcie-x16', 'PCIe ×16'], ['pcie-shared', 'Shared PCIe connection'], ['pcie-x1-shared', 'Shared ×1 riser'], ['none', 'No GPU interconnect'], ['custom-unverified', 'Other / unverified']], state.hardware.interconnect || 'custom-unverified', value => { state.hardware.interconnect = value; persist(); renderPanel(); })));
      if (state.hardware.interconnect) controls.append(paragraph(typeof state.hardware.interconnect === 'string' ? state.hardware.interconnect : JSON.stringify(state.hardware.interconnect)));
      const optionSelect = (name, key, values) => controls.append(labelField(name, select(values, state.options[key], value => { state.options[key] = value; persist(); renderPanel(); })));
      optionSelect('Runtime under consideration', 'runtime', [['llama.cpp', 'llama.cpp'], ['transformers', 'Transformers'], ['vllm', 'vLLM'], ['custom', 'Other / custom build']]);
      const sizing = el('div', 'dlw-two-col');
      sizing.append(numberField('Context per sequence · tokens', state.options.contextTokens ?? 4096, { min: '1', max: '10000000', step: '1' }, value => { state.options.contextTokens = value; }));
      sizing.append(numberField('Concurrent sequences', state.options.sequences ?? 1, { min: '1', max: '4096', step: '1' }, value => { state.options.sequences = value; })); controls.append(sizing);
      optionSelect('Weights', 'weightPrecision', [['auto', 'Use available metadata'], ['fp32', 'FP32 · 32 bits'], ['fp16', 'FP16 · 16 bits'], ['bf16', 'BF16 · 16 bits'], ['int8', 'Hypothetical INT8'], ['int4', 'Hypothetical INT4'], ['custom', 'Custom effective bits']]);
      if (state.options.weightPrecision === 'custom') controls.append(numberField('Effective weight bits', state.options.customWeightBits ?? 4, { min: '1', max: '64', step: '0.1' }, value => { state.options.customWeightBits = value; }));
      optionSelect('KV precision', 'kvPrecision', [['fp16', 'FP16'], ['bf16', 'BF16'], ['fp32', 'FP32'], ['int8', 'INT8 · support unverified'], ['int4', 'INT4 · support unverified']]);
      const advanced = el('div', 'dlw-scenario-advanced');
      const addAdvancedSelect = (name, key, values) => advanced.append(labelField(name, select(values, state.options[key], value => { state.options[key] = value; persist(); renderPanel(); })));
      addAdvancedSelect('Device allocation', 'multiGpuMode', [['single', 'One device'], ['layer-split', 'Assumed layer split']]);
      addAdvancedSelect('KV placement', 'kvPlacement', [['follow-weights', 'Follow weight offloading'], ['gpu', 'All on GPU'], ['cpu', 'All on CPU']]);
      for (const [label, key, fallback, min, max, step] of [['Weights offloaded to GPU · %', 'gpuOffloadPercent', 100, 0, 100, 1], ['Quantization overhead · %', 'quantOverheadPercent', 15, 0, 400, 1], ['KV cache overhead · %', 'kvOverheadPercent', 10, 0, 400, 1], ['Runtime base overhead · GiB', 'runtimeOverheadGiB', 1, 0, 1024, 0.25], ['Runtime proportional overhead · %', 'runtimeOverheadPercent', 10, 0, 400, 1]]) advanced.append(numberField(label, state.options[key] ?? fallback, { min: String(min), max: String(max), step: String(step) }, value => { state.options[key] = value; }));
      const hostCopy = input('checkbox', ''); hostCopy.checked = Boolean(state.options.retainHostCopy); hostCopy.addEventListener('change', () => { state.options.retainHostCopy = hostCopy.checked; persist(); renderPanel(); });
      advanced.append(labelField('Retain a full weight copy in system RAM', hostCopy)); controls.append(expandable('Offloading & overhead assumptions', advanced));
      controls.append(paragraph('Changing precision models a hypothetical representation. It does not convert files or verify a matching quantization exists.'));
      if (!deployment?.analyzeDeployment) { results.append(paragraph('The deployment analysis module is unavailable.')); return; }
      if (!records.length) { const empty = el('div', 'dlw-empty'); empty.append(el('h3', '', 'Choose a snapshot to analyze'), paragraph('Acquire metadata or explore the fixtures, then select a model in your collection.'), button('Open collection', 'library')); results.append(empty); return; }
      for (const record of records) renderDeploymentResult(results, record);
      if (records.length === 1) renderContextSweep(results, records[0]);
      renderProfileComparison(results, records);
      renderExports(records);
    }
    function renderProfileComparison(target, records) {
      if (!profiles.length || !records.length) return;
      if (!records.some(record => record.key === profileComparisonKey)) profileComparisonKey = records[0].key;
      const record = records.find(item => item.key === profileComparisonKey), section = el('section', 'dlw-sweep');
      section.append(el('h3', '', 'Compare hardware profiles'), paragraph('The same model, context, sequence count and representation across preset systems. GPU profiles retain your offload and allocation settings; CPU profiles use CPU weights and KV cache. Each profile keeps its declared OS and reserves.'));
      if (records.length > 1) section.append(labelField('Reference snapshot', select(records.map(item => [item.key, item.report.id + ' · ' + (item.report.revision?.slice(0, 8) || 'unresolved')]), profileComparisonKey, value => { profileComparisonKey = value; renderPanel(); })));
      else section.append(paragraph(record.report.id));
      const results = compareHardwareScenarios(record, state.options, profiles, deployment.analyzeDeployment);
      const table = el('table', 'dlw-table'), head = el('thead'), row = el('tr');
      for (const title of ['System', 'Allocation', 'GPU headroom per limiting device', 'RAM headroom', 'Memory budget', 'Runtime']) row.append(el('th', '', title)); head.append(row); table.append(head);
      const body = el('tbody');
      for (const item of results) {
        const result = item.analysis, row = el('tr');
        const devices = (result.memory?.devices || []).filter(device => device.active);
        const headroom = devices.length && devices.every(device => finite(device.headroomBytes)) ? Math.min(...devices.map(device => device.headroomBytes)) : null;
        const profile = result.hardware || profiles.find(profile => profile.id === item.profileId);
        const label = el('td'); label.append(el('strong', '', profile.label), paragraph((profile.gpus || []).map(group => group.count + ' × ' + group.memoryGiB + ' GiB').join(' + ') || 'CPU only'), paragraph('OS: ' + (profile.os || 'unspecified')));
        const placement = item.options.gpuOffloadPercent + '% weights on GPU · ' + (item.options.multiGpuMode === 'layer-split' ? 'layer split' : 'one device');
        row.append(label, el('td', '', profile.gpus?.length ? placement : 'CPU weights + KV'), el('td', '', devices.length ? formatGiB(headroom) : '—'), el('td', '', formatGiB(result.memory?.system?.headroomBytes)), el('td', '', result.status));
        const compatibility = el('td'); compatibility.append(badge(result.compatibility?.status || 'needs-verification', result.compatibility?.status === 'blocked' ? 'danger' : 'warning'));
        const messages = [...(result.errors || []), ...(result.compatibility?.checks || []).map(check => check.message)];
        if (messages.length) compatibility.append(expandable('Runtime notes', bulletList(messages)));
        row.append(compatibility); body.append(row);
      }
      table.append(body); const wrap = el('div', 'dlw-table-scroll'); wrap.append(table); section.append(wrap); target.append(section);
    }
    function renderDeploymentResult(target, record) {
      const result = analysisFor(record), card = el('article', 'dlw-analysis-card');
      card.append(recordHeading(record));
      if (record.report.files.variants.length) {
        const variants = [['', 'Automatic / metadata assumption'], ...record.report.files.variants.map(variant => [variant.id, variant.label + (variant.complete === true ? '' : ' · completeness unverified')])];
        card.append(labelField('Weight variant', select(variants, record.selectedVariantId, value => { record.selectedVariantId = value; persist(); renderPanel(); })));
      }
      card.append(badge(result.label || result.status, result.status === 'over-budget' || result.status === 'invalid-input' ? 'danger' : result.status === 'indeterminate' ? 'warning' : 'accent'));
      const totals = el('div', 'dlw-metric-grid');
      for (const [label, value] of [['Allocated weights', allocatedWeightBytes(result)], ['KV cache', result.kv?.bytes], ['Runtime allowance', result.runtime?.overheadBytes], ['Total estimate', result.memory?.totalEstimatedBytes]]) { const box = el('div', 'dlw-metric'); box.append(el('span', 'dlw-muted', label), el('strong', '', formatGiB(value))); totals.append(box); }
      card.append(totals);
      const devices = result.memory?.devices || [];
      for (const device of devices) renderMemoryBar(card, device.name + ' · device ' + (device.index + 1), device);
      if (result.memory?.system) renderMemoryBar(card, 'System RAM', result.memory.system);
      if (!devices.length && !result.memory?.system) card.append(paragraph('No usable memory estimate is available for this evidence and scenario.'));
      const legend = el('div', 'dlw-legend');
      for (const [label, type] of [['Weights', 'weights'], ['KV cache', 'kv'], ['Runtime', 'runtime'], ['Reserved', 'reserve']]) { const item = el('span'); item.append(el('i', 'dlw-swatch dlw-swatch-' + type), doc.createTextNode(label)); legend.append(item); }
      card.append(legend);
      if (result.errors?.length) card.append(bulletList(result.errors, 'dlw-list dlw-warning-text'));
      if (result.compatibility?.checks?.length) {
        const checks = el('div');
        for (const check of result.compatibility.checks) {
          const row = el('div', 'dlw-runtime-check'); row.append(badge(check.severity || 'check', check.severity === 'blocked' || check.severity === 'error' ? 'danger' : 'warning'), paragraph(check.message));
          if (check.sourceUrl) row.append(link('Reference', check.sourceUrl)); checks.append(row);
        }
        card.append(expandable('Runtime & device compatibility · ' + result.compatibility.status, checks, result.compatibility.status === 'blocked'));
      }
      if (result.warnings?.length) card.append(expandable('Uncertainty · ' + result.warnings.length, bulletList(result.warnings), true));
      const assumptions = el('div'); assumptions.append(bulletList(result.assumptions || []));
      if (result.kv?.formula) assumptions.append(el('pre', 'dlw-code', typeof result.kv.formula === 'string' ? result.kv.formula : JSON.stringify(result.kv.formula, null, 2)));
      card.append(expandable('Calculation assumptions', assumptions)); target.append(card);
    }
    function renderMemoryBar(target, label, memory) {
      const row = el('div', 'dlw-memory-row'), summary = el('div', 'dlw-memory-label');
      summary.append(el('strong', '', label), el('span', '', formatGiB(memory.estimatedBytes) + ' / ' + formatGiB(memory.availableBytes) + ' available')); row.append(summary);
      const track = el('div', 'dlw-memory-track'); track.setAttribute('role', 'img'); track.setAttribute('aria-label', label + ': ' + formatGiB(memory.estimatedBytes) + ' estimated of ' + formatGiB(memory.availableBytes) + ' available.');
      const capacity = finite(memory.capacityBytes) && memory.capacityBytes > 0 ? memory.capacityBytes : 1;
      for (const [type, value] of [['weights', memory.weightsBytes], ['kv', memory.kvBytes], ['runtime', memory.overheadBytes], ['reserve', memory.reserveBytes]]) {
        if (!finite(value) || value <= 0) continue;
        const part = el('span', 'dlw-memory-part dlw-memory-' + type); part.style.width = Math.min(100, value / capacity * 100) + '%'; part.title = type + ': ' + formatGiB(value); track.append(part);
      }
      if (finite(memory.headroomBytes) && memory.headroomBytes < 0) track.classList.add('is-over-budget');
      row.append(track, paragraph(finite(memory.headroomBytes) ? memory.headroomBytes >= 0 ? formatGiB(memory.headroomBytes) + ' arithmetic headroom; runtime fit remains unverified.' : formatGiB(-memory.headroomBytes) + ' exceeds the assumed budget.' : 'Unknown components prevent a complete budget check.')); target.append(row);
    }
    function renderContextSweep(target, record) {
      if (!deployment?.contextSweep) return;
      const contexts = [512, 2048, 4096, 8192, 16384, 32768, 65536, 131072];
      let sweep;
      try { sweep = deployment.contextSweep(record.report, { ...state.options, selectedVariantId: record.selectedVariantId || '' }, state.hardware, contexts); } catch { return; }
      if (!Array.isArray(sweep)) sweep = sweep?.points || sweep?.results || [];
      if (!sweep.length) return;
      const section = el('section', 'dlw-sweep'); section.append(el('h3', '', 'Context sensitivity'), paragraph('Recompute the same scenario at different context lengths. Values beyond a model’s declared limit remain marked as hypothetical.'));
      const table = el('table', 'dlw-table'), head = el('thead'), row = el('tr');
      for (const label of ['Context', 'KV estimate', 'Total estimate', 'Budget']) row.append(el('th', '', label)); head.append(row); table.append(head);
      const body = el('tbody');
      for (const point of sweep) {
        const result = point.analysis || point.result || point, row = el('tr'), context = point.contextTokens || result.options?.contextTokens;
        row.append(el('td', '', formatNumber(context) + (finite(record.report.context.maxTokens) && context > record.report.context.maxTokens ? ' · above declared limit' : '')), el('td', '', formatGiB(result.kv?.bytes ?? point.kvBytes)), el('td', '', formatGiB(result.memory?.totalEstimatedBytes ?? point.totalEstimatedBytes)), el('td', '', result.status || point.status)); body.append(row);
      }
      table.append(body); const wrap = el('div', 'dlw-table-scroll'); wrap.append(table); section.append(wrap); target.append(section);
    }
    function renderDelivery() {
      refs.panel.append(el('h3', '', 'Revision-pinned file plans'), paragraph('Choose one weight variant, inspect its files, and export a reproducible manifest. Streaming and cancellation remain available in the model inspector.'));
      const record = active() || selected()[0];
      if (!record) { refs.panel.append(button('Choose a model snapshot', 'library')); return; }
      if (current().entries.length > 1) refs.panel.append(labelField('Snapshot', select(current().entries.map(item => [item.key, item.report.id + ' · ' + (item.report.revision?.slice(0, 8) || 'unresolved')]), record.key, value => { state.activeKey = value; persist(); renderPanel(); })));
      refs.panel.append(recordHeading(record));
      const variants = record.report.files.variants;
      if (!variants.length) { refs.panel.append(paragraph('No weight variant was established from the available manifest. Inspect the repository files or acquire more metadata.'), button('Inspect source files', 'inspect')); return; }
      const variantId = variants.some(variant => variant.id === record.selectedVariantId) ? record.selectedVariantId : variants[0].id;
      refs.panel.append(labelField('Weight variant · alternatives are never summed', select(variants.map(variant => [variant.id, variant.label + ' · ' + (variant.bytes === null || variant.bytes === undefined ? 'size unknown' : formatGiB(variant.bytes))]), variantId, value => { record.selectedVariantId = value; persist(); renderPanel(); })));
      const plan = createDownloadPlan(record, variantId);
      refs.deliveryVariantId = variantId;
      refs.panel.append(detailList([['Selected files', plan.files.length], ['Known artifact bytes', plan.totalKnownBytes + ' (' + formatGiB(plan.totalKnownBytes) + ')'], ['Unknown file sizes', plan.unknownSizeFiles], ['Variant completeness', plan.variantComplete ? 'Reported complete set' : 'Unverified'], ['Repository manifest', plan.manifestComplete ? 'Reported complete' : 'Partial or unverified']]));
      if (plan.warnings.length) refs.panel.append(bulletList(plan.warnings, 'dlw-list dlw-warning-text'));
      const actions = el('div', 'dlw-inline-actions'); actions.append(button('Export download plan · JSON', 'download-plan'), button('Copy pinned links', 'copy-links'), button('Open streaming inspector', 'inspect')); refs.panel.append(actions); actions.children[1].disabled = !plan.actionable; actions.children[2].disabled = record.sourceKind === 'fixture';
      const filter = input('search', fileFilter, { 'aria-label': 'Filter download plan files', placeholder: 'Filter files…' }); filter.addEventListener('input', () => { fileFilter = filter.value; renderFiles(); }); refs.panel.append(filter);
      const wrap = el('div', 'dlw-table-scroll'); refs.panel.append(wrap);
      function renderFiles() {
        wrap.replaceChildren(); const table = el('table', 'dlw-table'), head = el('thead'), row = el('tr');
        for (const label of ['File', 'Artifact size', 'Action']) row.append(el('th', '', label)); head.append(row); table.append(head);
        const body = el('tbody'), files = plan.files.filter(file => file.path.toLowerCase().includes(fileFilter.toLowerCase()));
        for (const file of files.slice(0, 500)) {
          const row = el('tr'); row.append(el('td', 'dlw-file-path', file.path), el('td', '', formatGiB(file.bytes)));
          const action = el('td'); action.append(file.url ? link('Open pinned file', file.url) : el('span', 'dlw-muted', plan.sourceKind === 'fixture' ? 'Fixture · disabled' : 'No pinned revision')); row.append(action); body.append(row);
        }
        table.append(body); wrap.append(table, paragraph('Showing ' + Math.min(500, files.length) + ' of ' + files.length + ' matching files. The JSON plan includes the complete selected set.'));
      }
      renderFiles(); refs.panel.append(paragraph(plan.note)); renderExports([record]);
    }
    function renderExports(records) {
      const section = el('section', 'dlw-export-bar'), title = el('div'); title.append(el('h3', '', 'Keep the research trail'), paragraph(records.length + ' revision snapshot' + (records.length === 1 ? '' : 's') + ', source evidence, hardware inputs and local notes.'));
      const actions = el('div', 'dlw-inline-actions');
      for (const [name, action] of [['JSON dossier', 'export-json'], ['Markdown dossier', 'export-md'], ['Comparison CSV', 'export-csv']]) { const node = button(name, action); node.dataset.exportKeys = JSON.stringify(records.map(record => record.key)); actions.append(node); }
      section.append(title, actions); refs.panel.append(section);
    }
    function download(content, name, type) {
      const blob = new win.Blob([content], { type }), url = win.URL.createObjectURL(blob), anchor = el('a');
      anchor.href = url; anchor.download = name; anchor.hidden = true; doc.body.append(anchor); anchor.click(); anchor.remove();
      win.setTimeout(() => win.URL.revokeObjectURL(url), 2000);
    }
    function exportSelection(format, keys) {
      const records = Array.isArray(keys) ? keys.map(key => current().entries.find(record => record.key === key)).filter(Boolean) : selected().length ? selected() : active() ? [active()] : current().entries;
      let dossier;
      try { dossier = buildDossier(records, { title: current().title, build: bridge.getBuildInfo?.() || {}, hardware: state.hardware, options: state.options, analyses: records.map(analysisFor), revisionComparisons: observedRevisionChanges(records, intelligence?.compareSnapshots) }); }
      catch (error) { fail('Comparison export rejected: ' + error.message + ' Select fewer snapshots, or use Backup all to preserve the complete accepted workspace.'); }
      const name = 'deeplined-' + current().title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
      if (format === 'json') {
        let raw;
        try { raw = preparePortable(dossier).raw; }
        catch (error) { fail('Comparison dossier export rejected: ' + error.message + ' Select fewer snapshots, or use Backup all to preserve the complete accepted workspace.'); }
        download(raw, name + '.json', 'application/json');
      }
      if (format === 'md') download(exportMarkdown(dossier), name + '.md', 'text/markdown');
      if (format === 'csv') download(exportCSV(dossier), name + '.csv', 'text/csv;charset=utf-8');
      status('Exported ' + records.length + ' revision snapshots with the current scenario and source identity.');
    }
    function cancel(message = 'Metadata acquisition cancelled. Existing snapshots are retained.') {
      runSerial++;
      if (run) run.controller.abort();
      run = null; if (!destroyed) { status(message); renderHeader(); }
    }
    async function acquire(id, options = {}) {
      if (destroyed) fail('The research workstation has been closed.');
      id = typeof id === 'string' ? id.trim() : '';
      if (!validModelId(id)) { status('Enter an exact owner/model ID.', true); return null; }
      if (options.revision && !SHA.test(options.revision)) { status('A pinned revision must be a 40-character commit SHA.', true); return null; }
      if (options.revision) options = { ...options, revision: options.revision.toLowerCase() };
      if (!bridge.acquireModel) { status('Metadata acquisition is unavailable in this evaluator.', true); return null; }
      cancel('Starting metadata acquisition…');
      const serial = ++runSerial, collectionId = state.activeCollectionId, controller = new AbortController();
      run = { serial, controller }; renderHeader(); status('Acquiring metadata for ' + id + '…');
      try {
        const report = await bridge.acquireModel(id, { ...options, signal: controller.signal, onProgress: progress => { if (!destroyed && run?.serial === serial && !controller.signal.aborted) status(typeof progress === 'string' ? progress : progress?.message || progress?.stage || 'Acquiring model evidence…'); } });
        if (destroyed || run?.serial !== serial || controller.signal.aborted || state.activeCollectionId !== collectionId) return null;
        if (!report || report.id !== id) fail('Acquired model identity does not match the requested repository.');
        if (options.revision && report.revision !== options.revision) fail('Acquired revision does not match the requested immutable revision.');
        const record = addReport(report);
        status((storageStatus.persistent ? 'Saved ' : 'Added to this session: ') + id + ' · ' + (report.revision?.slice(0, 12) || 'revision unresolved') + '. Missing evidence remains visible.' + (storageStatus.persistent ? '' : ' Browser persistence is unavailable; use Backup all to export your work.')); return record;
      } catch (error) {
        if (!destroyed && run?.serial === serial && !controller.signal.aborted) status('Could not acquire metadata: ' + error.message, true);
        return null;
      } finally { if (run?.serial === serial) { run = null; if (!destroyed) renderHeader(); } }
    }
    function addReport(report, options = {}) {
      const record = createRecord(report, options), stored = upsertRecord(state, record);
      state.activeKey = stored.key; persist(true);
      if (tab === 'library' || tab === 'delivery' || tab === 'deployment') renderPanel(); else renderHeader();
      return cloneSafe(stored);
    }
    async function loadFixtures() {
      if (!bridge.getFixtures) { status('Offline research fixtures are unavailable in this build.', true); return; }
      cancel(); const serial = ++runSerial;
      try {
        const reports = await bridge.getFixtures();
        if (destroyed || serial !== runSerial) return;
        if (!Array.isArray(reports) || reports.length > LIMITS.snapshots) fail('The fixture set is invalid.');
        const records = reports.map(report => createRecord({ ...report, sourceKind: 'fixture' }, { sourceKind: 'fixture', tags: ['synthetic', 'fixture'] }));
        const candidate = cloneSafe(state);
        let collection = candidate.collections.find(item => item.id === 'research-fixtures');
        if (!collection) { if (candidate.collections.length >= LIMITS.collections) fail('The collection limit has been reached.'); collection = { id: 'research-fixtures', title: 'Synthetic research fixtures', entries: [] }; candidate.collections.push(collection); }
        candidate.activeCollectionId = collection.id; candidate.selectedKeys = [];
        for (const record of records.slice().reverse()) upsertRecord(candidate, record);
        candidate.activeKey = collection.entries[0]?.key || '';
        candidate.selectedKeys = collection.entries.slice(0, Math.min(3, LIMITS.comparison)).map(entry => entry.key);
        state = candidate; persist(true); setTab('library'); status('Loaded ' + reports.length + ' synthetic fixtures. These illustrate evidence and arithmetic; they are not real model measurements.');
      } catch (error) { status('Could not load fixtures: ' + error.message, true); }
    }
    function importText(raw) {
      const data = parseImport(raw);
      const freshRecovery = state.pristine === true && state.collections.length === 1 && state.collections[0].title === 'Local research' && state.collections[0].entries.length === 0 && data.kind === 'deeplined-research-workspace';
      const candidate = mergeImportedWorkspace(state, data); prepareWorkspace(candidate);
      cancel(); state = candidate;
      persist(true); setTab('library'); status('Imported ' + data.collections.length + ' collection(s). Source claims require independent review; ' + (freshRecovery ? 'recorded hardware and scenario settings were restored.' : 'current hardware settings were preserved.'));
    }
    function buildShell() {
      container.replaceChildren();
      const hero = el('header', 'dlw-hero'), brand = el('div', 'dlw-brand'); brand.append(el('div', 'dlw-mark', 'd/'));
      const title = el('div'); title.append(el('div', 'dlw-eyebrow', 'DEEPLINED / MODEL INTELLIGENCE'), el('h2', '', 'Model research workstation'), paragraph('Evidence, hardware assumptions, and a shortlist you can explain.')); brand.append(title); hero.append(brand);
      const heroSide = el('div', 'dlw-hero-side'); refs.counts = el('div', 'dlw-counts'); heroSide.append(refs.counts, button('Discover models ↗', 'discover', 'dlw-button')); hero.append(heroSide); container.append(hero);
      const acquireForm = el('form', 'dlw-acquire'), model = input('text', '', { placeholder: 'owner/model-name', 'aria-label': 'Exact Hugging Face model identifier', maxlength: '257', required: 'required', spellcheck: 'false' }); refs.modelInput = model;
      const revision = input('text', '', { placeholder: '40-character commit SHA · optional', 'aria-label': 'Pinned model revision', maxlength: '40', pattern: '[a-fA-F0-9]{40}', spellcheck: 'false' }); refs.revisionInput = revision;
      const revisionDetails = el('details', 'dlw-revision-input'); revisionDetails.append(el('summary', '', 'Pin a revision'), revision);
      refs.acquire = button('Acquire metadata', '', 'dlw-button dlw-button-primary'); refs.acquire.type = 'submit'; refs.stop = button('Cancel', 'cancel', 'dlw-button'); refs.stop.disabled = true;
      acquireForm.append(model, refs.acquire, refs.stop, revisionDetails); acquireForm.addEventListener('submit', event => { event.preventDefault(); acquire(model.value, revision.value.trim() ? { revision: revision.value.trim() } : {}); }); container.append(acquireForm);
      refs.status = el('div', 'dlw-status', 'Ready. Acquire metadata, explore fixtures, or add a model from discovery.'); refs.status.setAttribute('role', 'status'); refs.status.setAttribute('aria-live', 'polite'); container.append(refs.status);
      const toolbar = el('div', 'dlw-workspace-toolbar'), collectionBox = el('div', 'dlw-collection-picker');
      refs.collection = select([], '', value => { cancel('Switched research collection.'); state.activeCollectionId = value; state.selectedKeys = []; state.activeKey = current().entries[0]?.key || ''; localFilters = {}; persist(); renderPanel(); }); refs.collection.setAttribute('aria-label', 'Research collection');
      collectionBox.append(refs.collection, button('+ Collection', 'new-collection', 'dlw-text-button')); toolbar.append(collectionBox);
      const utilities = el('div', 'dlw-inline-actions'); utilities.append(button('Research fixtures', 'fixtures', 'dlw-text-button'), button('Import dossier', 'import', 'dlw-text-button'), button('Backup all', 'backup', 'dlw-text-button')); toolbar.append(utilities); container.append(toolbar);
      refs.collectionForm = el('form', 'dlw-collection-form'); refs.collectionForm.hidden = true;
      const name = input('text', '', { placeholder: 'Collection name', 'aria-label': 'New collection name', maxlength: '80', required: 'required' }), create = button('Create collection'); create.type = 'submit';
      refs.collectionForm.append(name, create); refs.collectionForm.addEventListener('submit', event => {
        event.preventDefault(); if (state.collections.length >= LIMITS.collections) { status('The collection limit has been reached.', true); return; }
        cancel(); const collection = emptyCollection(name.value); state.collections.push(collection); state.activeCollectionId = collection.id; state.activeKey = ''; state.selectedKeys = [];
        if (!persist()) return;
        name.value = ''; refs.collectionForm.hidden = true; setTab('library');
      }); container.append(refs.collectionForm);
      refs.tabs = el('div', 'dlw-tabs'); refs.tabs.setAttribute('role', 'tablist'); refs.tabs.setAttribute('aria-label', 'Research views');
      for (const [id, label] of [['library', 'Collection'], ['compare', 'Compare'], ['deployment', 'Deployment'], ['delivery', 'File plans']]) {
        const node = button(label, '', 'dlw-tab'); node.dataset.tab = id; node.id = 'dlw-tab-' + id; node.setAttribute('role', 'tab'); node.setAttribute('aria-controls', 'dlw-panel'); node.addEventListener('click', () => setTab(id)); refs.tabs.append(node);
      }
      refs.tabs.addEventListener('keydown', event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault(); const nodes = [...refs.tabs.children], index = nodes.indexOf(doc.activeElement), next = event.key === 'Home' ? 0 : event.key === 'End' ? nodes.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + nodes.length) % nodes.length;
        nodes[next].focus(); setTab(nodes[next].dataset.tab);
      }); container.append(refs.tabs);
      refs.panel = el('div', 'dlw-panel'); refs.panel.id = 'dlw-panel'; refs.panel.setAttribute('role', 'tabpanel'); refs.panel.tabIndex = 0; container.append(refs.panel);
      const footer = el('footer', 'dlw-footer'); refs.storage = el('span', 'dlw-storage', storageStatus.message);
      const build = bridge.getBuildInfo?.() || {}, identity = [build.version, build.sourceCommit ? 'source ' + build.sourceCommit.slice(0, 12) : null, build.sourceDigest ? 'digest ' + build.sourceDigest.slice(0, 12) : null].filter(Boolean).join(' · ');
      footer.append(refs.storage, el('code', 'dlw-build-id', identity || 'Source identity not supplied')); container.append(footer);
      refs.importInput = input('file', '', { accept: '.json,application/json', 'aria-label': 'Import research dossier' }); refs.importInput.hidden = true;
      refs.importInput.addEventListener('change', async () => {
        const file = refs.importInput.files?.[0]; if (!file) return;
        try { if (file.size > LIMITS.importBytes) fail('Import files must be at most 4 MiB.'); importText(await file.text()); } catch (error) { status('Import rejected: ' + error.message, true); }
        refs.importInput.value = '';
      }); container.append(refs.importInput); setTab('library'); renderHeader();
    }
    async function onAction(event) {
      const node = event.target.closest('[data-action]'); if (!node || !container.contains(node)) return;
      const action = node.dataset.action, record = active();
      try {
        if (['library', 'compare', 'deployment', 'delivery'].includes(action)) { setTab(action); return; }
        if (action === 'cancel') cancel();
        if (action === 'fixtures') await loadFixtures();
        if (action === 'discover') {
          if (bridge.showDiscovery) bridge.showDiscovery(); else { doc.getElementById('regex-search')?.scrollIntoView({ block: 'start', behavior: 'auto' }); doc.getElementById('regex-name')?.focus(); }
        }
        if (action === 'new-collection') { refs.collectionForm.hidden = !refs.collectionForm.hidden; if (!refs.collectionForm.hidden) refs.collectionForm.querySelector('input').focus(); }
        if (action === 'select-visible') { state.selectedKeys = filterRecords(current().entries, localFilters).slice(0, LIMITS.comparison).map(item => item.key); if (!persist()) return; renderPanel(); status('Selected ' + state.selectedKeys.length + ' visible snapshots for comparison.'); }
        if (action === 'inspect' && record) {
          if (record.sourceKind === 'fixture') status('The fixture is synthetic. Its metadata can be explored here; no live repository is implied.');
          else bridge.inspectModel?.(record.report.id, { revision: record.report.pinned ? record.report.revision : undefined });
        }
        if (action === 'refresh' && record) await acquire(record.report.id, record.report.pinned ? { revision: record.report.revision } : {});
        if (action === 'latest' && record) await acquire(record.report.id);
        if (action === 'remove' && record) {
          current().entries = current().entries.filter(item => item.key !== record.key); state.selectedKeys = state.selectedKeys.filter(key => key !== record.key); state.activeKey = current().entries[0]?.key || '';
          if (!persist()) return; renderPanel(); status('Removed the local snapshot. Source files were not changed.');
        }
        if (action.startsWith('export-')) exportSelection(action.slice(7), node.dataset.exportKeys ? JSON.parse(node.dataset.exportKeys) : null);
        if (action === 'backup') { download(checkpoint.serialize(), 'deeplined-research-backup.json', 'application/json'); status('Exported all accepted local collections, notes and scenario settings as a portable backup.'); }
        if (action === 'import') refs.importInput.click();
        if (action === 'download-plan' && record) {
          const plan = createDownloadPlan(record, refs.deliveryVariantId || record.selectedVariantId); download(JSON.stringify(plan, null, 2), 'deeplined-download-plan.json', 'application/json'); status('Exported the revision-pinned file plan. No model bytes were downloaded.');
        }
        if (action === 'copy-links' && record) {
          const plan = createDownloadPlan(record, refs.deliveryVariantId || record.selectedVariantId); if (!plan.actionable) fail('Pinned links are unavailable for this snapshot.');
          const links = plan.files.map(file => file.url).filter(Boolean).join('\n');
          try { if (!win.navigator?.clipboard?.writeText) fail('Clipboard unavailable'); await win.navigator.clipboard.writeText(links); status('Copied ' + plan.files.length + ' pinned file links.'); }
          catch { const fallback = el('textarea', 'dlw-textarea'); fallback.value = links; fallback.rows = 6; fallback.setAttribute('aria-label', 'Pinned file links to copy'); refs.panel.prepend(fallback); fallback.focus(); fallback.select(); status('Clipboard unavailable. Select and copy the pinned links shown.'); }
        }
      } catch (error) { status(error.message, true); }
    }
    container.addEventListener('click', onAction); buildShell();
    return {
      addReport, acquire, cancel, importText, getState: () => cloneSafe(state),
      focus() { container.scrollIntoView({ block: 'start', behavior: 'auto' }); refs.modelInput.focus(); },
      showTab: setTab,
      destroy() { destroyed = true; cancel(); container.removeEventListener('click', onAction); container.replaceChildren(); }
    };
  }
  return Object.freeze({ SCHEMA_VERSION, STORAGE_KEY, LIMITS, stable, cloneSafe, validModelId, validPath, normalizeReport, createRecord, snapshotKey, initialState, validateWorkspace, exportWorkspace, createWorkspaceCheckpoint, mergeImportedWorkspace, storageAdapter, findCollection, upsertRecord, filterRecords, benchmarkContexts, benchmarkContextGaps, observedRevisionChanges, compareHardwareScenarios, pinnedFileURL, createDownloadPlan, csvCell, markdownCell, parameterCountInfo, buildDossier, exportCSV, exportMarkdown, parseImport, summaryRows, mount });
});

