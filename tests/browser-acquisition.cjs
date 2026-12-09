const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium, firefox } = require('playwright');

const engine = process.env.BROWSER || 'chromium';
const htmlPath = path.resolve(process.env.APP_HTML || path.join(__dirname, '..', 'streamlined-hf-model-search.html'));
const artifactDir = path.join(__dirname, '..', 'artifacts', 'browser', engine, 'controlled-acquisition');
const ID = 'test/Research-Smoke', SLOW = 'test/Slow-Acquisition', SHA = 'a'.repeat(40);
const WEIGHT = 'weights/research.Q4_K_M.gguf';
const config = { model_type: 'llama', architectures: ['LlamaForCausalLM'], num_hidden_layers: 2, hidden_size: 128,
  num_attention_heads: 2, num_key_value_heads: 2, max_position_embeddings: 2048, torch_dtype: 'float16' };
const entries = [
  { path: WEIGHT, type: 'file', size: 4 }, { path: 'config.json', type: 'file', size: 250 },
  { path: 'tokenizer_config.json', type: 'file', size: 120 }, { path: 'generation_config.json', type: 'file', size: 50 },
  { path: 'README.md', type: 'file', size: 160 }
];
const model = { id: ID, sha: SHA, pipeline_tag: 'text-generation', siblings: entries.map(file => ({ rfilename: file.path, size: file.size })),
  cardData: { license: 'test-fixture-only' }, safetensors: { total: 1000, parameters: { F16: 1000 } } };
const results = [], pageErrors = [], requests = [], unexpected = [];
let acquisitionDispatches = [];
let browser, server, page, heldRoute, releaseHeldRequest;
const heldRequest = new Promise(resolve => { releaseHeldRequest = resolve; });
async function check(name, action) {
  const started = Date.now(); await action(); results.push({ name, status: 'PASS', elapsedMs: Date.now() - started }); console.log('PASS ' + name);
}

(async () => {
  fs.mkdirSync(artifactDir, { recursive: true });
  const html = fs.readFileSync(htmlPath);
  server = http.createServer((request, response) => {
    if (request.method !== 'GET' || !['/', '/index.html'].includes(request.url)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await (engine === 'firefox' ? firefox : chromium).launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === origin || ['data:', 'blob:'].includes(url.protocol)) return route.continue();
    requests.push({ url: url.href, method: route.request().method(), time: Date.now() });
    if (url.origin !== 'https://huggingface.co') { unexpected.push(url.href); return route.abort(); }
    if (url.pathname === '/api/models/' + SLOW) { heldRoute = route; releaseHeldRequest(); return; }
    const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'X-Repo-Commit,X-Deeplined-Pagination',
      'x-repo-commit': SHA, 'x-deeplined-pagination': 'complete', 'content-type': 'application/json' };
    let data;
    if (url.pathname === '/api/models/' + ID || url.pathname === '/api/models/' + ID + '/revision/' + SHA) data = model;
    else if (url.pathname === '/api/models/' + ID + '/tree/' + SHA) data = entries;
    else if (url.pathname === '/' + ID + '/raw/' + SHA + '/config.json') data = config;
    else if (url.pathname === '/' + ID + '/raw/' + SHA + '/tokenizer_config.json') data = { tokenizer_class: 'TestTokenizer', model_max_length: 2048 };
    else if (url.pathname === '/' + ID + '/raw/' + SHA + '/generation_config.json') data = { bos_token_id: 1, eos_token_id: 2 };
    else if (url.pathname === '/' + ID + '/raw/' + SHA + '/README.md') {
      return route.fulfill({ status: 200, headers: { ...headers, 'content-type': 'text/plain' },
        body: '# Controlled test card\n\n<script id="unsafe-card">window.__cardExecuted = true</script>\n\n[unsafe](javascript:alert(1))\n\nNo actual model or benchmark measurement.' });
    } else { unexpected.push(url.href); return route.abort(); }
    return route.fulfill({ status: 200, headers, body: JSON.stringify(data) });
  });
  await context.addInitScript(({ id, sha, weight }) => {
    const originalFetch = window.fetch.bind(window);
    const target = 'https://huggingface.co/' + id + '/resolve/' + sha + '/' + weight + '?download=true';
    window.__metadataDispatches = [];
    window.__streamTest = { mode: 'complete', calls: [], sinks: [], requests: [] };
    window.showSaveFilePicker = async options => {
      const sink = { chunks: [], closed: false, aborted: false };
      window.__streamTest.calls.push(options); window.__streamTest.sinks.push(sink);
      return { createWritable: async () => ({ write: async bytes => sink.chunks.push(Array.from(bytes)),
        close: async () => { sink.closed = true; }, abort: async () => { sink.aborted = true; } }) };
    };
    window.fetch = (url, options) => {
      if (String(url) !== target) {
        if (String(url).startsWith('https://huggingface.co/')) window.__metadataDispatches.push({ url: String(url), time: Date.now(), monotonicMs: performance.now() });
        return originalFetch(url, options);
      }
      const state = window.__streamTest;
      state.requests.push({ url: String(url), method: options.method, credentials: options.credentials, redirect: options.redirect });
      const body = new ReadableStream({ start(controller) {
        controller.enqueue(new Uint8Array([1, 2]));
        if (state.mode === 'complete') { controller.enqueue(new Uint8Array([3, 4])); controller.close(); }
        else options.signal.addEventListener('abort', () => controller.error(new DOMException('Controlled cancellation', 'AbortError')), { once: true });
      } });
      return Promise.resolve(new Response(body, { headers: { 'content-length': '4', 'content-type': 'application/octet-stream' } }));
    };
  }, { id: ID, sha: SHA, weight: WEIGHT });
  page = await context.newPage(); page.setDefaultTimeout(15000); page.on('pageerror', error => pageErrors.push(error.message));
  await page.goto(origin + '/index.html');
  await check('actual acquisition UI qualifies one revision and shares the application limiter', async () => {
    await page.getByLabel('Exact Hugging Face model identifier', { exact: true }).fill(ID);
    await page.locator('#research-workstation').getByRole('button', { name: 'Acquire metadata', exact: true }).click();
    await page.waitForFunction(() => window.DeeplinedWorkstation.getState().collections.flatMap(collection => collection.entries).length === 1);
    const record = await page.evaluate(() => window.DeeplinedWorkstation.getState().collections.flatMap(collection => collection.entries)[0]);
    assert.equal(record.report.id, ID); assert.equal(record.report.revision, SHA); assert.equal(record.pinQualified, true);
    assert.equal(record.report.acquisition.config.status, 'available');
    assert.equal(record.report.files.manifestComplete, true);
    assert.equal(requests.length, 6);
    assert.equal(requests[0].url, 'https://huggingface.co/api/models/' + ID + '?blobs=true');
    assert.ok(requests.slice(1).every(request => request.url.includes(SHA)));
    acquisitionDispatches = await page.evaluate(() => window.__metadataDispatches);
    assert.deepEqual(acquisitionDispatches.map(request => request.url), requests.map(request => request.url));
    for (let i = 1; i < acquisitionDispatches.length; i++) {
      const gap = acquisitionDispatches[i].monotonicMs - acquisitionDispatches[i - 1].monotonicMs;
      assert.ok(gap >= 250, 'Shared rate gate browser fetch gap was ' + gap + ' ms.');
    }
  });
  await check('single-snapshot context sensitivity displays real estimator outputs and limits', async () => {
    await page.locator('#dlw-tab-deployment').click();
    const sweep = page.locator('#research-workstation .dlw-sweep').filter({ has: page.getByRole('heading', { name: 'Context sensitivity', exact: true }) });
    assert.equal(await sweep.locator('tbody tr').count(), 8);
    assert.match(await sweep.innerText(), /above declared limit/);
    assert.match(await sweep.innerText(), /GiB/);
  });
  await check('qualified file-plan export and inspector stay on the acquired revision', async () => {
    await page.locator('#dlw-tab-delivery').click();
    const pending = page.waitForEvent('download');
    await page.locator('#research-workstation').getByRole('button', { name: 'Export download plan · JSON', exact: true }).click();
    const file = await pending, plan = JSON.parse(fs.readFileSync(await file.path(), 'utf8'));
    assert.equal(plan.actionable, true); assert.equal(plan.modelId, ID); assert.equal(plan.revision, SHA);
    assert.ok(plan.files.some(file => file.path === WEIGHT));
    assert.ok(plan.files.every(file => file.url.startsWith('https://huggingface.co/' + ID + '/resolve/' + SHA + '/')));
    await page.locator('#research-workstation').getByRole('button', { name: 'Open streaming inspector', exact: true }).click();
    await page.locator('#model-inspector[open] button[data-save-path="' + WEIGHT + '"]').waitFor();
    await page.waitForFunction(() => document.getElementById('inspector-readme-status').textContent.includes('rendered locally'));
    assert.ok(requests.slice(1).every(request => request.url.includes(SHA)));
    assert.equal(await page.locator('#unsafe-card').count(), 0);
    assert.equal(await page.evaluate(() => Boolean(window.__cardExecuted)), false);
  });
  await check('a user-initiated save writes separate chunks to the chosen destination', async () => {
    await page.locator('#model-inspector button[data-save-path="' + WEIGHT + '"]').click();
    await page.waitForFunction(() => window.__streamTest.sinks[0]?.closed === true);
    await page.locator('#inspector-cancel-save').waitFor({ state: 'hidden' });
    const state = await page.evaluate(() => window.__streamTest);
    assert.equal(state.calls[0].suggestedName, 'research.Q4_K_M.gguf');
    assert.deepEqual(state.sinks[0].chunks, [[1, 2], [3, 4]]); assert.equal(state.sinks[0].aborted, false);
    assert.equal(state.requests[0].credentials, 'omit'); assert.equal(state.requests[0].method, 'GET');
    assert.match(await page.locator('#inspector-download-status').innerText(), /Saved research\.Q4_K_M\.gguf/);
  });
  await check('stream cancellation aborts the destination without reporting a completed save', async () => {
    await page.evaluate(() => { window.__streamTest.mode = 'hold'; });
    await page.locator('#model-inspector button[data-save-path="' + WEIGHT + '"]').click();
    await page.waitForFunction(() => window.__streamTest.sinks[1]?.chunks.length === 1);
    await page.locator('#inspector-cancel-save').click();
    await page.waitForFunction(() => window.__streamTest.sinks[1]?.aborted === true);
    const sink = await page.evaluate(() => window.__streamTest.sinks[1]);
    assert.equal(sink.closed, false); assert.match(await page.locator('#inspector-download-status').innerText(), /cancelled.*discarded/i);
    await page.locator('#inspector-close').click();
  });
  await check('cancelling a queued acquisition cannot publish a delayed response', async () => {
    await page.getByLabel('Exact Hugging Face model identifier', { exact: true }).fill(SLOW);
    await page.locator('#research-workstation').getByRole('button', { name: 'Acquire metadata', exact: true }).click();
    await Promise.race([heldRequest, new Promise((_, reject) => { setTimeout(() => reject(new Error('Controlled acquisition was not dispatched')), 15000).unref(); })]);
    await page.locator('#research-workstation').getByRole('button', { name: 'Cancel', exact: true }).click();
    assert.ok(heldRoute);
    await heldRoute.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...model, id: SLOW }) }).catch(() => {});
    await page.waitForFunction(() => document.querySelector('#research-workstation .dlw-status').textContent.includes('cancelled'));
    const ids = await page.evaluate(() => window.DeeplinedWorkstation.getState().collections.flatMap(collection => collection.entries).map(entry => entry.report.id));
    assert.deepEqual(ids, [ID]);
    assert.equal(requests.filter(request => request.url.includes(SLOW)).length, 1);
  });
  assert.deepEqual(pageErrors, []); assert.deepEqual(unexpected, []);
  fs.writeFileSync(path.join(artifactDir, 'results.json'), JSON.stringify({ status: 'PASS', browser: engine, browserVersion: browser.version(),
    sourceCommit: process.env.EXPECTED_SOURCE_COMMIT || null, results, pageErrors, requests, acquisitionDispatches,
    timingBasis: 'Initial acquisition pacing uses performance.now at synchronous browser fetch invocation. Test-driver route arrival timestamps are retained separately and include browser/network/IPC delay.',
    qualification: 'Controlled test responses and in-memory writable sinks. No live Hub or real model weight transfer; no native file-permission qualification.' }, null, 2));
  console.log(JSON.stringify({ status: 'PASS', browser: engine, checks: results.length, interceptedMetadataRequests: requests.length }));
})().catch(async error => {
  console.error(error.stack || error.message); fs.mkdirSync(artifactDir, { recursive: true });
  if (page) await page.screenshot({ path: path.join(artifactDir, 'failure.png'), fullPage: true }).catch(() => {});
  fs.writeFileSync(path.join(artifactDir, 'results.json'), JSON.stringify({ status: 'FAIL', browser: engine, error: error.message, results, pageErrors, requests, acquisitionDispatches, unexpected }, null, 2));
  process.exitCode = 1;
}).finally(async () => { if (browser) await browser.close(); if (server) await new Promise(resolve => server.close(resolve)); });
