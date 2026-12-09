const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { build, INPUTS, inlineJSON } = require('./build-workstation.cjs');
const intelligence = require('../src/intelligence.js');
const deployment = require('../src/deployment.js');
const research = require('../src/research-workspace.js');

const root = path.resolve(__dirname, '..');
const output = path.resolve(process.argv[2] || path.join(root, 'dist', 'deeplined-workstation-002'));
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const sourceCommit = git(['rev-parse', 'HEAD']);
const info = build({ check: true });
const DOCS = ['metadata-intelligence.md', 'deployment-analysis.md', 'research-workspace.md', 'metadata-acquisition.md', 'metadata-replay.md'];
const included = ['streamlined-hf-model-search.html', ...INPUTS, 'scripts/build-workstation.cjs', 'scripts/package-evaluator.cjs',
  'fixtures/deployment/scenarios.json', ...DOCS.map(name => 'docs/' + name)];
git(['ls-files', '--error-unmatch', ...included]);
if (git(['diff', 'HEAD', '--name-only', '--', ...included])) throw new Error('Commit evaluator source before packaging; source files differ from HEAD.');
fs.mkdirSync(output, { recursive: true });
const allowedOutputs = new Set(['index.html', 'source-manifest.json', 'OPEN-ME.txt', ...DOCS.map(name => 'docs/' + name),
  'fixtures/metadata.json', 'fixtures/deployment.json', 'examples/comparison-dossier.json', 'examples/comparison-dossier.md', 'examples/comparison-table.csv']);
function checkOutputDirectory(dir = '') {
  for (const entry of fs.readdirSync(path.join(output, dir), { withFileTypes: true })) {
    const name = path.posix.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Evaluator output contains a symbolic link: ' + name);
    if (entry.isDirectory()) checkOutputDirectory(name);
    else if (!allowedOutputs.has(name)) throw new Error('Evaluator output contains an unrelated file; choose an empty output directory: ' + name);
  }
}
checkOutputDirectory();
const write = (name, value) => {
  const target = path.join(output, name);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, value);
};
let html = fs.readFileSync(path.join(root, 'streamlined-hf-model-search.html'), 'utf8');
const match = html.match(/const WORKSTATION_BUILD = (\{[^\n]+\});/);
if (!match) throw new Error('Missing source identity in standalone evaluator.');
const identity = { ...JSON.parse(match[1]), sourceCommit, buildKind: 'source-matched-evaluator' };
html = html.replace(match[0], 'const WORKSTATION_BUILD = ' + inlineJSON(identity) + ';');
write('index.html', html);
for (const doc of DOCS) {
  write('docs/' + doc, fs.readFileSync(path.join(root, 'docs', doc)));
}
const fixtureBundle = JSON.parse(fs.readFileSync(path.join(root, 'fixtures/metadata/index.json'), 'utf8'));
write('fixtures/metadata.json', JSON.stringify(fixtureBundle, null, 2) + '\n');
write('fixtures/deployment.json', fs.readFileSync(path.join(root, 'fixtures/deployment/scenarios.json')));
const examples = fixtureBundle.fixtures.slice(0, 3).map(fixture => intelligence.analyzeModel(fixture.input));
const secondRevision = fixtureBundle.fixtures.find(fixture => fixture.input.model.id === examples[0].id && fixture.input.model.sha !== examples[0].revision);
if (secondRevision) examples.push(intelligence.analyzeModel(secondRevision.input));
const records = examples.map(report => {
  const variant = report.files.variants.find(candidate => /Q4_K_M/i.test(candidate.label)) || report.files.variants[0];
  return research.createRecord(report, { sourceKind: 'fixture', tags: ['synthetic', 'example'],
    now: '2026-12-08T00:00:00.000Z', selectedVariantId: variant?.id || '',
    notes: 'Fictional fixture for learning the interface. No benchmark or model runtime was measured.' });
});
const hardware = deployment.HARDWARE_PROFILES[0], options = { ...deployment.DEFAULT_OPTIONS };
const analyses = records.map(record => deployment.analyzeDeployment(record.report, { ...options, selectedVariantId: record.selectedVariantId }, hardware));
const comparisons = secondRevision ? [intelligence.compareSnapshots(examples[0], examples.at(-1))] : [];
const dossier = research.buildDossier(records, { title: 'Synthetic model research examples', createdAt: '2026-12-08T00:00:00.000Z', build: identity, hardware, options, analyses, revisionComparisons: comparisons });
write('examples/comparison-dossier.json', JSON.stringify(dossier, null, 2) + '\n');
write('examples/comparison-dossier.md', research.exportMarkdown(dossier));
write('examples/comparison-table.csv', research.exportCSV(dossier));
write('OPEN-ME.txt', [
  'DEEPLINED MODEL INTELLIGENCE WORKSTATION 002', '',
  'Open index.html in Firefox, Chrome, Edge or another modern desktop browser.',
  'No installation, build step, model weights or API key are required.', '',
  'Select Research fixtures to explore the complete interface offline.',
  'Those fixtures are fictional and contain no measured benchmark scores.',
  'Use Acquire metadata with an exact owner/model-name for public Hub metadata.',
  'Metadata requests require internet access and the Hub/browser CORS policy.',
  'Use Discover models for the preserved advanced search and hierarchy.', '',
  'Collections and notes are saved in this browser when storage is available.',
  'Export a backup or dossier to retain research across browsers or origins.',
  'Memory estimates depend on their displayed assumptions; execution is not guaranteed.',
  'Firefox can use pinned links and file-plan export. Browser-native streaming save',
  'requires the File System Access API and compatible CORS behavior.', '',
  'Source commit: ' + sourceCommit,
  'Source digest: ' + info.sourceDigest,
  'Repository: https://github.com/techrote/deeplined-hf-search',
  'Review: https://github.com/techrote/deeplined-hf-search/pull/5', '',
  'See source-manifest.json for artifact hashes and docs/ for the analysis contract.', ''
].join('\n'));
const paths = [];
const walk = dir => {
  for (const entry of fs.readdirSync(path.join(output, dir), { withFileTypes: true })) {
    const name = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) walk(name);
    else if (name !== 'source-manifest.json') paths.push(name);
  }
};
walk('');
const manifest = { schemaVersion: 1, sourceCommit, sourceTree: git(['rev-parse', 'HEAD^{tree}']), sourceDigest: info.sourceDigest,
  appVersion: info.version, buildKind: identity.buildKind, fixtures: 'synthetic; no model executions or benchmark measurements',
  files: paths.sort().map(name => { const bytes = fs.readFileSync(path.join(output, name)); return { path: name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }; }) };
write('source-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ output, sourceCommit, sourceDigest: info.sourceDigest, files: manifest.files.length }, null, 2));
