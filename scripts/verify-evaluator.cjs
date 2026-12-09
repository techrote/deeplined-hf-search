const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { build, INPUTS, inlineJSON } = require('./build-workstation.cjs');

const root = path.resolve(__dirname, '..');
const directory = path.resolve(process.argv[2] || path.join(root, 'dist', 'deeplined-workstation-002'));
const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const sources = ['streamlined-hf-model-search.html', ...INPUTS, 'scripts/build-workstation.cjs',
  'scripts/package-evaluator.cjs', 'scripts/verify-evaluator.cjs', 'fixtures/deployment/scenarios.json',
  ...['metadata-intelligence.md', 'deployment-analysis.md', 'research-workspace.md', 'metadata-acquisition.md', 'metadata-replay.md'].map(name => 'docs/' + name)];
git(['ls-files', '--error-unmatch', ...sources]);
if (git(['diff', 'HEAD', '--name-only', '--', ...sources])) throw new Error('Evaluator source differs from the committed checkout.');
const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'source-manifest.json'), 'utf8'));
if (manifest.schemaVersion !== 1 || manifest.buildKind !== 'source-matched-evaluator' ||
    !/^[a-f0-9]{40}$/.test(manifest.sourceCommit) || !/^[a-f0-9]{40}$/.test(manifest.sourceTree) ||
    !/^[a-f0-9]{64}$/.test(manifest.sourceDigest)) throw new Error('Invalid evaluator source manifest.');
if (manifest.sourceCommit !== git(['rev-parse', 'HEAD']) || manifest.sourceTree !== git(['rev-parse', 'HEAD^{tree}'])) {
  throw new Error('Evaluator source identity differs from the current checkout.');
}
const built = build({ check: true });
if (manifest.sourceDigest !== built.sourceDigest || manifest.appVersion !== built.version) throw new Error('Evaluator application source digest differs.');
const expectedPaths = new Set(['index.html', 'OPEN-ME.txt', 'docs/metadata-intelligence.md', 'docs/deployment-analysis.md',
  'docs/research-workspace.md', 'docs/metadata-acquisition.md', 'docs/metadata-replay.md', 'fixtures/metadata.json', 'fixtures/deployment.json',
  'examples/comparison-dossier.json', 'examples/comparison-dossier.md', 'examples/comparison-table.csv']);
if (!Array.isArray(manifest.files) || manifest.files.length !== expectedPaths.size) throw new Error('Unexpected evaluator file set.');
const seen = new Set();
for (const file of manifest.files) {
  if (!file || !expectedPaths.has(file.path) || seen.has(file.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 0 ||
      !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error('Invalid evaluator file manifest entry.');
  seen.add(file.path);
  const bytes = fs.readFileSync(path.join(directory, file.path));
  if (bytes.length !== file.bytes || crypto.createHash('sha256').update(bytes).digest('hex') !== file.sha256) {
    throw new Error('Evaluator artifact hash mismatch: ' + file.path);
  }
}
function inspectDirectory(dir = '') {
  for (const entry of fs.readdirSync(path.join(directory, dir), { withFileTypes: true })) {
    const name = path.posix.join(dir, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Unexpected symbolic link in evaluator: ' + name);
    if (entry.isDirectory()) inspectDirectory(name);
    else if (name !== 'source-manifest.json' && !seen.has(name)) throw new Error('Unmanifested evaluator file: ' + name);
  }
}
inspectDirectory();
const source = fs.readFileSync(path.join(root, 'streamlined-hf-model-search.html'), 'utf8');
const match = source.match(/const WORKSTATION_BUILD = (\{[^\n]+\});/);
const identity = { ...JSON.parse(match[1]), sourceCommit: manifest.sourceCommit, buildKind: manifest.buildKind };
const expectedHtml = source.replace(match[0], 'const WORKSTATION_BUILD = ' + inlineJSON(identity) + ';');
if (fs.readFileSync(path.join(directory, 'index.html'), 'utf8') !== expectedHtml) throw new Error('Evaluator HTML differs from the committed standalone source.');
const dossier = JSON.parse(fs.readFileSync(path.join(directory, 'examples/comparison-dossier.json'), 'utf8'));
if (JSON.stringify(dossier.build) !== JSON.stringify(identity)) throw new Error('Example dossier build identity differs from evaluator.');
if (dossier.snapshots.some(snapshot => snapshot.sourceKind !== 'fixture' || !snapshot.report.fixture || snapshot.report.pinned || snapshot.report.benchmarks?.length)) {
  throw new Error('Example dossier lost its synthetic provenance or contains benchmark claims.');
}
console.log(JSON.stringify({ status: 'PASS', sourceCommit: manifest.sourceCommit, sourceDigest: manifest.sourceDigest,
  filesVerified: seen.size, exampleSnapshots: dossier.snapshots.length }, null, 2));
