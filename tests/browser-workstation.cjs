'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium, firefox } = require('playwright');

const engine = process.env.BROWSER || 'chromium';
const htmlPath = path.resolve(process.env.APP_HTML || path.join(__dirname, '..', 'streamlined-hf-model-search.html'));
const artifactDir = path.resolve(process.env.RESEARCH_BROWSER_ARTIFACT_DIR || path.join(__dirname, '..', 'artifacts', 'browser', engine));
const results = [];
const checks = [];
let browser, server, page;

async function check(name, action) {
  const started = Date.now();
  await action();
  results.push({ name, status: 'PASS', elapsedMs: Date.now() - started });
  console.log('PASS ' + name);
}
async function downloadFrom(button) {
  const pending = page.waitForEvent('download');
  await button.click();
  const file = await pending;
  return fs.readFileSync(await file.path(), 'utf8');
}
async function capture(name) {
  const buffer = await page.screenshot({ path: path.join(artifactDir, name + '.png'), fullPage: false });
  if (process.env.CI_SCREENSHOT_PREVIEW === '1' && engine === 'chromium' && ['desktop', 'deployment'].includes(name)) console.log('DEEPLINED_SCREENSHOT_' + name + '=' + buffer.toString('base64'));
}

(async () => {
  fs.mkdirSync(artifactDir, { recursive: true });
  const html = fs.readFileSync(htmlPath);
  server = http.createServer((request, response) => {
    if (request.method !== 'GET' || !['/', '/index.html'].includes(request.url)) { response.writeHead(404); response.end(); return; }
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); response.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const type = engine === 'firefox' ? firefox : chromium;
  browser = await type.launch({ headless: true, ...(engine === 'chromium' && process.env.CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.CHROMIUM_EXECUTABLE_PATH } : {}) });
  const context = await browser.newContext({ viewport: { width: 1540, height: 1000 }, acceptDownloads: true, reducedMotion: 'reduce' });
  const externalRequests = [];
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin + '/') || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
    externalRequests.push(url); return route.abort();
  });
  page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on('pageerror', error => checks.push(error.message));
  await check('standalone page mounts all workstation tabs without a script error', async () => {
    await page.goto(origin + '/index.html', { waitUntil: 'load' });
    await page.locator('#research-workstation.dlw .dlw-tabs').waitFor();
    assert.equal(await page.locator('#research-workstation [role="tab"]').count(), 4);
    assert.deepEqual(checks, []);
  });
  let fixtureCount = 0;
  await check('offline fixtures produce explicit synthetic snapshots without Hub requests', async () => {
    await page.locator('#research-workstation').getByRole('button', { name: 'Research fixtures', exact: true }).click();
    await page.waitForFunction(() => document.querySelectorAll('#research-workstation .dlw-snapshot').length >= 10);
    fixtureCount = await page.locator('#research-workstation .dlw-snapshot').count();
    assert.ok(fixtureCount >= 10);
    assert.match(await page.locator('#research-workstation .dlw-library-detail').innerText(), /SYNTHETIC FIXTURE/);
    assert.equal(externalRequests.length, 0);
    await page.evaluate(() => document.getElementById('research-workstation').scrollIntoView());
    await capture('desktop');
  });
  await check('local notes survive reload and untrusted markup remains text', async () => {
    const note = '<img id="research-xss" src=x onerror="window.__researchXSS=1"> | [unsafe](javascript:alert(1))';
    const notes = page.locator('#research-workstation').getByLabel('Local research notes', { exact: true });
    assert.equal(await notes.evaluate(control => control.labels?.[0]?.textContent), 'Local research notes');
    assert.match(await notes.evaluate(control => document.getElementById(control.getAttribute('aria-describedby'))?.textContent || ''), /Stored in this browser/);
    await notes.fill(note);
    await page.reload({ waitUntil: 'load' });
    assert.equal(await page.locator('#research-workstation .dlw-snapshot').count(), fixtureCount);
    assert.equal(await page.locator('#research-workstation').getByLabel('Local research notes', { exact: true }).inputValue(), note);
    assert.equal(await page.locator('#research-xss').count(), 0);
    assert.equal(await page.evaluate(() => window.__researchXSS || 0), 0);
  });
  let dossier;
  await check('comparison exports retain source identity, complete snapshots and scenario inputs', async () => {
    await page.locator('#dlw-tab-compare').click();
    await page.locator('#research-workstation .dlw-comparison-table').waitFor();
    const json = await downloadFrom(page.locator('#research-workstation').getByRole('button', { name: 'JSON dossier', exact: true }));
    dossier = JSON.parse(json);
    assert.equal(dossier.kind, 'deeplined-research-dossier');
    assert.ok(dossier.snapshots.length >= 2 && dossier.snapshots.length <= 8);
    assert.ok(dossier.snapshots.every(snapshot => snapshot.sourceKind === 'fixture'));
    assert.ok(dossier.snapshots.every(snapshot => snapshot.report.revision && snapshot.report.evidence));
    assert.ok(dossier.hardware && dossier.options && dossier.build);
    assert.match(dossier.build.sourceDigest || '', /^[a-f0-9]{64}$/);
    if (process.env.EXPECTED_SOURCE_COMMIT) assert.equal(dossier.build.sourceCommit, process.env.EXPECTED_SOURCE_COMMIT);
    assert.equal(dossier.analysis.length, dossier.snapshots.length);
    const md = await downloadFrom(page.locator('#research-workstation').getByRole('button', { name: 'Markdown dossier', exact: true }));
    assert.ok(md.includes('## Estimator inputs') && md.includes('## Source identity'));
    assert.ok(!md.includes('<img id="research-xss"'));
    const csv = await downloadFrom(page.locator('#research-workstation').getByRole('button', { name: 'Comparison CSV', exact: true }));
    assert.ok(csv.includes('"revision"') && csv.includes('"budgetStatus"'));
  });
  await check('hardware controls recompute independent Tesla devices and CPU-only placement', async () => {
    await page.locator('#dlw-tab-deployment').click();
    assert.ok(await page.locator('#research-workstation .dlw-analysis-card').count() >= 2);
    const profile = page.locator('#research-workstation').getByRole('combobox', { name: 'Hardware profile', exact: true });
    assert.equal(await profile.count(), 1, 'Select option text must not become part of the accessible field name.');
    assert.equal(await profile.evaluate(control => control.labels?.[0]?.textContent), 'Hardware profile');
    await page.locator('#research-workstation').getByLabel('Hardware profile', { exact: true }).selectOption('tesla-k80-6x12');
    await page.locator('#research-workstation .dlw-scenario-controls summary').filter({ hasText: 'Offloading & overhead assumptions' }).click();
    await page.locator('#research-workstation').getByLabel('Device allocation', { exact: true }).selectOption('layer-split');
    const memoryRows = page.locator('#research-workstation .dlw-analysis-card').first().locator('.dlw-memory-row');
    assert.ok(await memoryRows.count() >= 7, 'Six separate K80 devices plus system RAM must remain visible.');
    await page.evaluate(() => document.getElementById('research-workstation').scrollIntoView());
    await capture('deployment');
    await page.locator('#research-workstation').getByLabel('Hardware profile', { exact: true }).selectOption('cpu-32');
    assert.equal(await page.locator('#research-workstation').getByLabel('VRAM per device · GiB', { exact: true }).inputValue(), '0');
    await page.locator('#research-workstation').getByLabel('Context per sequence · tokens', { exact: true }).fill('8192');
    await page.locator('#research-workstation').getByLabel('Context per sequence · tokens', { exact: true }).press('Tab');
    assert.equal(await page.locator('#research-workstation').getByLabel('Context per sequence · tokens', { exact: true }).inputValue(), '8192');
  });
  await check('synthetic file plans have no executable download links or live inspector actions', async () => {
    await page.locator('#dlw-tab-delivery').click();
    const raw = await downloadFrom(page.locator('#research-workstation').getByRole('button', { name: 'Export download plan · JSON', exact: true }));
    const plan = JSON.parse(raw);
    assert.equal(plan.actionable, false);
    assert.ok(plan.files.length > 0 && plan.files.every(file => file.url === null));
    assert.equal(await page.locator('#research-workstation a[href*="/resolve/"]').count(), 0);
    assert.equal(await page.locator('#research-workstation').getByRole('button', { name: 'Copy pinned links', exact: true }).isDisabled(), true);
    assert.equal(await page.locator('#research-workstation').getByRole('button', { name: 'Open streaming inspector', exact: true }).isDisabled(), true);
  });
  await check('dossier import creates a separate collection without replacing retained research', async () => {
    const before = await page.locator('#research-workstation').getByLabel('Research collection', { exact: true }).locator('option').count();
    await page.locator('#research-workstation input[type="file"]').setInputFiles({ name: 'comparison.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(dossier)) });
    await page.waitForFunction(count => document.querySelector('#research-workstation select[aria-label="Research collection"]').options.length === count + 1, before);
    assert.match(await page.locator('#research-workstation .dlw-status').innerText(), /Imported/);
    assert.equal(await page.locator('#research-workstation').getByLabel('Research collection', { exact: true }).locator('option').count(), before + 1);
  });
  await check('revision comparison displays observed differences without ancestry claims', async () => {
    const collection = page.locator('#research-workstation').getByLabel('Research collection', { exact: true });
    await collection.selectOption('research-fixtures');
    const selected = page.locator('#research-workstation .dlw-snapshot input[type="checkbox"]');
    for (let i = 0; i < await selected.count(); i++) if (await selected.nth(i).isChecked()) await selected.nth(i).uncheck();
    const names = await page.locator('#research-workstation .dlw-snapshot-open > strong').allTextContents();
    const duplicate = names.find((name, index) => names.indexOf(name) !== index);
    assert.ok(duplicate, 'The fixture set must contain two revisions of one model.');
    const indices = names.map((name, index) => name === duplicate ? index : -1).filter(index => index >= 0);
    await selected.nth(indices[0]).check(); await selected.nth(indices[1]).check();
    await page.locator('#dlw-tab-compare').click();
    assert.match(await page.locator('#research-workstation .dlw-panel').innerText(), /Observed revision changes/);
    assert.match(await page.locator('#research-workstation .dlw-panel').innerText(), /Ancestry not verified/);
    assert.match(await page.locator('#research-workstation .dlw-panel').innerText(), /context.maxTokens/);
  });
  await check('mobile layout keeps workstation controls inside the viewport', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#dlw-tab-library').click();
    await page.evaluate(() => document.getElementById('research-workstation').scrollIntoView());
    const bounds = await page.locator('#research-workstation').boundingBox();
    assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= 391);
    await capture('mobile');
  });
  await check('cancellation, replacement requests and uppercase revisions reject stale results', async () => {
    const values = await page.evaluate(async () => {
      const doc = document, host = doc.createElement('section'); doc.body.append(host);
      const pending = [], saved = JSON.parse(localStorage.getItem('deeplined-research-workstation-v1'));
      const fixture = saved.collections.flatMap(collection => collection.entries)[0].report;
      const make = (id, revision) => ({ ...JSON.parse(JSON.stringify(fixture)), id, revision, pinned: true, sourceKind: 'live', fixture: null });
      const controller = window.DeeplinedResearch.mount(host, { storage: null, acquireModel(id, options) { return new Promise(resolve => pending.push({ id, options, resolve })); } });
      const old = controller.acquire('test/Old');
      controller.cancel(); pending[0].resolve(make('test/Old', 'a'.repeat(40))); await old;
      const afterCancel = controller.getState().collections[0].entries.length;
      const first = controller.acquire('test/First');
      const second = controller.acquire('test/Second', { revision: 'B'.repeat(40) });
      pending[1].resolve(make('test/First', 'a'.repeat(40))); await first;
      pending[2].resolve(make('test/Second', 'b'.repeat(40))); await second;
      const state = controller.getState();
      const result = { afterCancel, finalIds: state.collections[0].entries.map(entry => entry.report.id), requestedRevision: pending[2].options.revision, oldAborted: pending[0].options.signal.aborted, replacementAborted: pending[1].options.signal.aborted };
      controller.destroy(); host.remove(); return result;
    });
    assert.equal(values.afterCancel, 0);
    assert.deepEqual(values.finalIds, ['test/Second']);
    assert.equal(values.requestedRevision, 'b'.repeat(40));
    assert.equal(values.oldAborted, true); assert.equal(values.replacementAborted, true);
  });
  await check('mismatched acquisition identity and revision cannot enter collections', async () => {
    const values = await page.evaluate(async () => {
      const host = document.createElement('section'); document.body.append(host);
      const saved = JSON.parse(localStorage.getItem('deeplined-research-workstation-v1'));
      const fixture = saved.collections.flatMap(collection => collection.entries)[0].report;
      let mode = 0;
      const controller = DeeplinedResearch.mount(host, { storage: null, acquireModel: async id => ({ ...fixture, id: mode ? id : 'wrong/Identity', revision: 'a'.repeat(40), sourceKind: 'live', fixture: null, pinned: true }) });
      await controller.acquire('test/Expected'); mode = 1;
      await controller.acquire('test/Expected', { revision: 'b'.repeat(40) });
      const result = { count: controller.getState().collections[0].entries.length, status: host.querySelector('.dlw-status').textContent };
      controller.destroy(); host.remove(); return result;
    });
    assert.equal(values.count, 0); assert.match(values.status, /revision.*match/i);
  });
  await check('over-budget edits restore visible state and compact backup survives an oversized dossier', async () => {
    const accepted = await page.evaluate(() => {
      const R = DeeplinedResearch, host = document.createElement('section'); host.id = 'budget-recovery-test'; document.body.append(host);
      const controller = R.mount(host, { storage: null, getBuildInfo: () => ({ version: 'synthetic-boundary-test', annotation: Array.from({ length: 4 }, () => 'z'.repeat(140000)) }) });
      const report = { schemaVersion: 1, id: 'fixture/BudgetRecovery', revision: 'c'.repeat(40), pinned: false, sourceKind: 'fixture', fixture: { kind: 'synthetic' }, padding: Array.from({ length: 28 }, () => 'x'.repeat(140000)), files: { entries: [{ path: 'model.gguf', size: 1 }], variants: [{ id: 'weight', role: 'model', format: 'gguf', files: ['model.gguf'], bytes: 1, complete: true }], manifestComplete: true } };
      const entry = R.createRecord(report, { notes: 'Accepted note remains.' }), candidate = controller.getState(); R.upsertRecord(candidate, entry); candidate.activeKey = entry.key;
      const compact = R.exportWorkspace(candidate), recovered = R.mergeImportedWorkspace(R.initialState(), R.parseImport(compact));
      const occupied = Math.max(new Blob([compact]).size, new Blob([JSON.stringify(recovered)]).size);
      const room = R.LIMITS.workspaceBytes - occupied - 1024;
      if (room < 0 || room > 150000) throw new Error('Unexpected test envelope size.');
      entry.report.padding.push('y'.repeat(room)); controller.addReport(entry.report, { notes: entry.notes });
      window.__budgetController = controller;
      return { notes: entry.notes, bytes: new Blob([R.exportWorkspace(controller.getState())]).size };
    });
    assert.ok(accepted.bytes > 3 * 1048576 && accepted.bytes < 3.75 * 1048576);
    const host = page.locator('#budget-recovery-test');
    assert.match(await host.locator('.dlw-storage').innerText(), /session is retained.*Backup all/);
    await host.getByLabel('Local research notes', { exact: true }).evaluate(control => { window.__budgetOldNotes = control; });
    await host.getByLabel('Local research notes', { exact: true }).fill('n'.repeat(8000));
    assert.equal(await host.getByLabel('Local research notes', { exact: true }).inputValue(), accepted.notes);
    assert.equal(await page.evaluate(() => window.__budgetOldNotes.isConnected), false);
    assert.match(await host.locator('.dlw-status').innerText(), /Change rejected:.*Previously accepted work has been retained/);
    await page.evaluate(() => window.__budgetController.showTab('delivery'));
    await host.getByRole('button', { name: 'JSON dossier', exact: true }).click();
    assert.match(await host.locator('.dlw-status').innerText(), /dossier export rejected:.*Backup all/);
    const backup = await downloadFrom(host.getByRole('button', { name: 'Backup all', exact: true }));
    assert.ok(Buffer.byteLength(backup) <= 3.75 * 1048576);
    const recovery = await page.evaluate(raw => {
      const previous = window.__budgetController.getState(), target = document.createElement('section'); document.body.append(target);
      const controller = DeeplinedResearch.mount(target, { storage: null }); controller.importText(raw);
      const restored = controller.getState();
      const result = { count: restored.collections.length, notes: restored.collections[0].entries[0].notes, settingsRestored: JSON.stringify(restored.hardware) === JSON.stringify(previous.hardware) && JSON.stringify(restored.options) === JSON.stringify(previous.options) };
      controller.destroy(); target.remove(); window.__budgetController.destroy(); document.getElementById('budget-recovery-test').remove(); delete window.__budgetController; delete window.__budgetOldNotes; return result;
    }, backup);
    assert.equal(recovery.count, 1); assert.equal(recovery.notes, accepted.notes); assert.equal(recovery.settingsRestored, true);
  });
  await check('all fixture UI workflows remain script-error-free and network-free', async () => {
    assert.deepEqual(checks, []); assert.deepEqual(externalRequests, []);
  });
  fs.writeFileSync(path.join(artifactDir, 'results.json'), JSON.stringify({ browser: engine, browserVersion: browser.version(), htmlPath, fixtureCount, results, pageErrors: checks, externalRequests }, null, 2));
  console.log(JSON.stringify({ browser: engine, checks: results.length, status: 'PASS', fixtureCount }));
})().catch(async error => {
  console.error(error.stack || error.message);
  fs.mkdirSync(artifactDir, { recursive: true });
  if (page) await page.screenshot({ path: path.join(artifactDir, 'failure.png'), fullPage: true }).catch(() => {});
  fs.writeFileSync(path.join(artifactDir, 'results.json'), JSON.stringify({ browser: engine, status: 'FAIL', error: error.message, results, pageErrors: checks }, null, 2));
  process.exitCode = 1;
}).finally(async () => {
  if (browser) await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
});
