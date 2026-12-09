#!/usr/bin/env node
'use strict';

// Offline deterministic replay only. This does not authenticate publisher claims,
// rerun benchmarks, execute models, or make any network requests.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const intelligence = require('../src/intelligence.js');

const ROOT = path.resolve(__dirname, '..');
const KIND = 'deeplined-observed-metadata';
const ANALYZER_PATH = 'src/intelligence.js';
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_DIFFERENCES = 100;
const SHA = /^[a-f0-9]{40}$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const WRAPPER_WARNINGS = Object.freeze({
  unpinned: 'No API-qualified revision. Additional configuration files were not fetched; research download plans require a pinned snapshot.',
  partial: 'File manifest may be incomplete; alternative weight sets and required sidecars need review.'
});

function validateJSON(value) {
  let nodes = 0;
  const ancestors = new Set();
  function visit(item, depth) {
    if (++nodes > 500000 || depth > 64) throw new Error('Artifact exceeds the structural replay bound.');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isFinite(item)) return;
    if (!item || typeof item !== 'object') throw new Error('Artifact contains a non-JSON value.');
    if (ancestors.has(item)) throw new Error('Artifact contains a cycle.');
    if (!Array.isArray(item) && ![Object.prototype, null].includes(Object.getPrototypeOf(item))) throw new Error('Artifact contains a non-JSON object.');
    ancestors.add(item);
    for (const key of Object.keys(item)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Artifact contains an unsafe object key.');
      visit(item[key], depth + 1);
    }
    ancestors.delete(item);
  }
  visit(value, 0);
}
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (object(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
function digest(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function copy(value) { return JSON.parse(JSON.stringify(value)); }

function readSourceIdentity(root = ROOT) {
  let sourceCommit = null, sourceDirty = null;
  try {
    sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    if (!SHA.test(sourceCommit)) sourceCommit = null;
    sourceDirty = Boolean(execFileSync('git', ['diff', 'HEAD', '--name-only', '--', ANALYZER_PATH], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim());
  } catch {}
  let hash = null;
  try { hash = digest(fs.readFileSync(path.join(root, ANALYZER_PATH))); } catch {}
  return { sourceCommit, sourceDirty, sourceHashes: { [ANALYZER_PATH]: hash } };
}
function sourceComparison(artifact, current) {
  const artifactHash = artifact.sourceHashes?.[ANALYZER_PATH] || null;
  const evaluatorHash = current.sourceHashes?.[ANALYZER_PATH] || null;
  const commitMatches = typeof current.sourceCommit === 'string' && SHA.test(current.sourceCommit) && artifact.sourceCommit.toLowerCase() === current.sourceCommit.toLowerCase();
  const analyzerMatches = typeof artifactHash === 'string' && SHA256.test(artifactHash) && typeof evaluatorHash === 'string' && SHA256.test(evaluatorHash) && artifactHash.toLowerCase() === evaluatorHash.toLowerCase();
  const differences = [];
  if (!commitMatches) differences.push('Recorded source commit differs from the evaluator checkout or cannot be verified.');
  if (artifact.sourceDirty !== false) differences.push('Recorded acquisition source was dirty or its clean state was not recorded.');
  if (current.sourceDirty !== false) differences.push('Evaluator analyzer source is dirty or its clean state cannot be verified.');
  if (!analyzerMatches) differences.push('Analyzer SHA256 differs or was not recorded.');
  return {
    matched: differences.length === 0, artifactCommit: artifact.sourceCommit,
    evaluatorCommit: current.sourceCommit || null, commitMatches: Boolean(commitMatches),
    artifactDirty: artifact.sourceDirty ?? null, evaluatorDirty: current.sourceDirty ?? null,
    artifactAnalyzerSHA256: artifactHash, evaluatorAnalyzerSHA256: evaluatorHash,
    analyzerMatches: Boolean(analyzerMatches), differences,
    checkedSourceFiles: [ANALYZER_PATH],
    uncheckedSourceFiles: Object.keys(artifact.sourceHashes || {}).filter(key => key !== ANALYZER_PATH).sort()
  };
}
function validateArtifact(artifact) {
  validateJSON(artifact);
  if (!object(artifact) || artifact.schemaVersion !== 1 || artifact.kind !== KIND) throw new Error('Expected a schemaVersion 1 deeplined-observed-metadata artifact.');
  if (typeof artifact.sourceCommit !== 'string' || !SHA.test(artifact.sourceCommit)) throw new Error('Artifact sourceCommit must be a full Git SHA.');
  if (own(artifact, 'sourceDirty') && typeof artifact.sourceDirty !== 'boolean') throw new Error('Artifact sourceDirty must be boolean when supplied.');
  if (own(artifact, 'sourceHashes')) {
    if (!object(artifact.sourceHashes)) throw new Error('Artifact sourceHashes must be an object.');
    for (const hash of Object.values(artifact.sourceHashes)) if (typeof hash !== 'string' || !SHA256.test(hash)) throw new Error('Artifact source hashes must be SHA256 values.');
  }
  if (!object(artifact.rawInput) || !object(artifact.rawInput.model) || !object(artifact.report)) throw new Error('Artifact must contain rawInput.model and report objects.');
}
function summarize(value) {
  if (value === undefined) return { absent: true };
  if (typeof value === 'string') return value.length > 240 ? value.slice(0, 240) + '…' : value;
  if (Array.isArray(value)) return { type: 'array', length: value.length };
  if (object(value)) return { type: 'object', keys: Object.keys(value).slice(0, 20) };
  return value;
}
function differencesBetween(expected, observed) {
  const differences = [];
  let truncated = false;
  function add(field, left, right) {
    if (differences.length >= MAX_DIFFERENCES) { truncated = true; return; }
    differences.push({ field, expected: summarize(left), observed: summarize(right) });
  }
  function compare(left, right, field) {
    if (left === right) return;
    if (differences.length >= MAX_DIFFERENCES) { truncated = true; return; }
    if (Array.isArray(left) && Array.isArray(right)) {
      if (left.length !== right.length) add(field + '.length', left.length, right.length);
      for (let i = 0; i < Math.max(left.length, right.length); i++) {
        if (differences.length >= MAX_DIFFERENCES) { truncated = true; break; }
        compare(left[i], right[i], field + '[' + i + ']');
      }
    } else if (object(left) && object(right)) {
      for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) {
        if (differences.length >= MAX_DIFFERENCES) { truncated = true; break; }
        if (!own(left, key) || !own(right, key)) add(field + '.' + key, left[key], right[key]);
        else compare(left[key], right[key], field + '.' + key);
      }
    } else add(field, left, right);
  }
  compare(expected, observed, 'report');
  return { differences, truncated };
}

function replayArtifact(artifact, options = {}) {
  validateArtifact(artifact);
  const before = canonical(artifact.rawInput);
  const expected = intelligence.analyzeModel(artifact.rawInput);
  if (before !== canonical(artifact.rawInput)) throw new Error('Analyzer mutated its raw acquisition input.');
  const observed = copy(artifact.report);
  const ignored = ['report.sourceKind', 'report.benchmarks', 'estimate'];
  delete observed.sourceKind;
  delete observed.benchmarks;
  const wrapper = { acquisition: 'normalized', addedWarnings: [] };

  // The acquisition client replaces the analyzer's compact acquisition record
  // with the captured transport record. Accept only an exact rawInput match.
  if (object(artifact.rawInput.acquisition) && canonical(observed.acquisition) === canonical(artifact.rawInput.acquisition)) {
    observed.acquisition = copy(expected.acquisition);
    wrapper.acquisition = 'exact-raw-input';
  }
  const modelRevision = artifact.rawInput.model.sha;
  const permittedWarning = typeof modelRevision !== 'string' || !SHA.test(modelRevision) ?
    WRAPPER_WARNINGS.unpinned : !artifact.rawInput.acquisition?.manifestComplete ? WRAPPER_WARNINGS.partial : null;
  if (permittedWarning && canonical(observed.warnings) === canonical([...expected.warnings, permittedWarning])) {
    observed.warnings = copy(expected.warnings);
    wrapper.addedWarnings.push(permittedWarning);
  }
  const comparison = differencesBetween(expected, observed);
  const source = sourceComparison(artifact, options.sourceIdentity || readSourceIdentity());
  const deterministicMatch = comparison.differences.length === 0 && !comparison.truncated;
  const qualifiedReplay = deterministicMatch && source.matched;
  const success = deterministicMatch && (source.matched || options.allowSourceMismatch === true);
  const result = {
    schemaVersion: 1, kind: 'deeplined-metadata-replay',
    status: success ? qualifiedReplay ? 'PASS' : 'PASS_WITH_SOURCE_DIFFERENCE' : 'FAIL',
    success, deterministicMatch, qualifiedReplay, id: expected.id, revision: expected.revision,
    source, normalizedReportSHA256: digest(canonical(expected)),
    observedReportSHA256: digest(canonical(observed)),
    differences: comparison.differences, differencesTruncated: comparison.truncated,
    ignoredFields: ignored, wrapper,
    note: 'Offline deterministic metadata replay only. Publisher claims, acquisition authenticity, benchmarks, deployment estimates and model execution are not independently verified.'
  };
  if (options.includeReport === true) result.replayedReport = expected;
  return result;
}
function readArtifact(filename) {
  const stats = fs.statSync(filename);
  if (!stats.isFile() || stats.size > MAX_BYTES) throw new Error('Artifact must be a regular file no larger than 32 MiB.');
  const data = fs.readFileSync(filename, 'utf8');
  if (Buffer.byteLength(data, 'utf8') > MAX_BYTES) throw new Error('Artifact exceeds 32 MiB.');
  return JSON.parse(data);
}
function inputFiles(paths) {
  const files = new Set();
  for (const item of paths) {
    const resolved = path.resolve(item), stats = fs.statSync(resolved);
    if (stats.isDirectory()) {
      for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith('.json') && entry.name !== 'summary.json') files.add(path.join(resolved, entry.name));
      }
    } else files.add(resolved);
    if (files.size > 1000) throw new Error('At most 1000 artifact files can be replayed per invocation.');
  }
  if (!files.size) throw new Error('No artifact JSON files were found.');
  return [...files].sort();
}
function runCLI(args, io = process) {
  let json = false, allowSourceMismatch = false, literal = false;
  const inputs = [];
  for (const arg of args) {
    if (!literal && arg === '--') { literal = true; continue; }
    if (!literal && arg === '--json') { json = true; continue; }
    if (!literal && arg === '--allow-source-mismatch') { allowSourceMismatch = true; continue; }
    if (!literal && ['--help', '-h'].includes(arg)) {
      io.stdout.write('Usage: node scripts/replay-metadata.cjs [--json] [--allow-source-mismatch] FILE_OR_DIRECTORY...\nDefault replay requires the recorded clean source commit and analyzer SHA256 to match this checkout. No network access is used.\n');
      return 0;
    }
    if (!literal && arg.startsWith('-')) { io.stderr.write('Unknown replay option: ' + JSON.stringify(arg) + '\n'); return 2; }
    inputs.push(arg);
  }
  if (!inputs.length) { io.stderr.write('Supply one or more artifact files or directories. Use --help for usage.\n'); return 2; }
  let files;
  try { files = inputFiles(inputs); }
  catch (error) { io.stderr.write(error.message + '\n'); return 2; }
  const sourceIdentity = readSourceIdentity();
  const results = files.map(file => {
    try { return { file, ...replayArtifact(readArtifact(file), { sourceIdentity, allowSourceMismatch }) }; }
    catch (error) { return { file, status: 'ERROR', success: false, error: error.message }; }
  });
  if (json) io.stdout.write(JSON.stringify({ schemaVersion: 1, results }, null, 2) + '\n');
  else for (const result of results) {
    io.stdout.write(result.status + ' ' + JSON.stringify(result.file) + (result.id ? ' ' + result.id + '@' + (result.revision || 'unresolved') : '') + '\n');
    if (result.error) io.stdout.write('  ' + result.error + '\n');
    for (const difference of result.source?.differences || []) io.stdout.write('  Source: ' + difference + '\n');
    for (const difference of result.differences || []) io.stdout.write('  Changed: ' + difference.field + '\n');
    if (result.differencesTruncated) io.stdout.write('  Additional differences were omitted after the diagnostic bound.\n');
  }
  return results.every(result => result.success) ? 0 : 1;
}

module.exports = Object.freeze({ KIND, MAX_BYTES, WRAPPER_WARNINGS, readSourceIdentity, validateArtifact, replayArtifact, readArtifact, inputFiles, runCLI });
if (require.main === module) process.exitCode = runCLI(process.argv.slice(2));

