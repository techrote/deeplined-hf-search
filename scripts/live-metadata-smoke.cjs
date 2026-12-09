const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const vm = require('node:vm');
const acquisition = require('../src/acquisition.js');
const intelligence = require('../src/intelligence.js');
const deployment = require('../src/deployment.js');

const root = path.resolve(__dirname, '..');
const output = path.resolve(process.argv[2] || path.join(root, 'artifacts', 'live-metadata'));
const ids = ['Qwen/Qwen2.5-0.5B-Instruct', 'openai-community/gpt2', 'bartowski/Qwen2.5-7B-Instruct-GGUF',
  'distilbert/distilbert-base-uncased-finetuned-sst-2-english'];
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const sourceFiles = ['src/intelligence.js', 'src/acquisition.js', 'src/deployment.js', 'scripts/live-metadata-smoke.cjs', 'streamlined-hf-model-search.html'];
const sourceDirty = Boolean(execFileSync('git', ['diff', 'HEAD', '--name-only', '--', ...sourceFiles], { cwd: root, encoding: 'utf8' }).trim());
const sourceHashes = Object.fromEntries(sourceFiles.map(file => [file, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, file))).digest('hex')]));
const standalone = fs.readFileSync(path.join(root, 'streamlined-hf-model-search.html'), 'utf8');
const extractorStart = standalone.indexOf('function stableBenchmarkJSON('), extractorEnd = standalone.indexOf('function registerBenchmarks(', extractorStart);
if (extractorStart < 0 || extractorEnd <= extractorStart) throw new Error('The qualified benchmark extractor is missing.');
const benchmarkContext = vm.createContext({});
vm.runInContext(standalone.slice(extractorStart, extractorEnd) + '\nglobalThis.extract = extractBenchmarks;', benchmarkContext);
let lastRequest = 0, rawInput = null;
const client = acquisition.createClient({
  request: async (url, { signal, maxBytes }) => {
    const delay = Math.max(0, lastRequest + 1000 - Date.now());
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    lastRequest = Date.now();
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]), credentials: 'omit' });
    if (!response.ok) { await response.body?.cancel(); throw new Error('HTTP ' + response.status); }
    const reader = response.body.getReader();
    let bytes = 0, content = '';
    const decoder = new TextDecoder();
    try {
      while (true) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > maxBytes) throw new Error('Metadata byte limit exceeded');
        content += decoder.decode(part.value, { stream: true });
      }
      content += decoder.decode();
    } catch (error) { await reader.cancel().catch(() => {}); throw error; }
    finally { reader.releaseLock(); }
    return { data: JSON.parse(content), link: response.headers.get('link'), paginationVisible: true,
      revisionHeader: response.headers.get('x-repo-commit') };
  },
  analyze: input => { rawInput = JSON.parse(JSON.stringify(input)); return intelligence.analyzeModel(input); },
  extractBenchmarks: benchmarkContext.extract
});

(async () => {
  fs.mkdirSync(output, { recursive: true });
  const results = [];
  for (const id of ids) {
    const startedAt = new Date().toISOString();
    rawInput = null;
    try {
      const report = await client.acquireModel(id);
      if (!report.pinned || !/^[a-f0-9]{40}$/.test(report.revision)) throw new Error('Live acquisition did not qualify a revision');
      const selectedVariantId = report.files.variants.find(variant => /Q4_K_M/i.test(variant.label))?.id || '';
      const estimate = deployment.analyzeDeployment(report, { selectedVariantId }, 'titan-rtx-24');
      fs.writeFileSync(path.join(output, id.replace('/', '--') + '.json'), JSON.stringify({ schemaVersion: 1,
        kind: 'deeplined-observed-metadata', sourceCommit, sourceDirty, sourceHashes, rawInput, report, estimate }, null, 2));
      const result = { id, startedAt, status: 'PASS', revision: report.revision, modelType: report.architecture.modelType,
        parameters: report.parameters.total, kvCacheKind: report.architecture.kvCacheKind, manifestComplete: report.files.manifestComplete,
        variants: report.files.variants.length, evidencePercent: report.completeness.percent, configuration: report.acquisition.config.status,
        tokenizer: report.acquisition.tokenizerConfig.status, benchmarkRecords: report.benchmarks.length,
        estimateStatus: estimate.status, executionTested: false };
      results.push(result); console.log(JSON.stringify(result));
    } catch (error) {
      const result = { id, startedAt, status: 'UNAVAILABLE', error: error.message, executionTested: false };
      results.push(result); console.log(JSON.stringify(result));
    }
  }
  fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify({ checkedAt: new Date().toISOString(), sourceCommit, sourceDirty, sourceHashes, results,
    note: 'Optional live public-metadata exercise; external availability is separate from deterministic qualification. No model weights or inference.' }, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
