const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'streamlined-hf-model-search.html'), 'utf8');
const source = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)[1];
const elements = new Map();
const storage = new Map();
function element(id) {
  if (!elements.has(id)) elements.set(id, { value:'', innerHTML:'', dataset:{}, style:{}, addEventListener(){}, classList:{add(){},remove(){}} });
  return elements.get(id);
}
const document = { readyState:'loading', documentElement:{dataset:{}}, addEventListener(){}, getElementById:element, querySelector:element };
const localStorage = {getItem:key=>storage.get(key), setItem:(key,value)=>storage.set(key,value)};
const context = vm.createContext({console, document, localStorage, window:{}, setTimeout, clearTimeout});
const expose = `globalThis.api = {extractBenchmarks, normalizeModel, benchmarkCell, benchmarkValue, sortRows, setTheme, initAppearanceAndBenchmarks,
  choose:key=>{_benchmarkKey=key;}, catalog:_benchmarkCatalog};`;
vm.runInContext(source.replace(/\}\)\(\);\s*$/, expose+'\n})();'),context);
const api = context.api;
const legacy = (value, dataset={type:'mmlu',name:'MMLU',split:'test'}) => ({cardData:{'model-index':[{results:[{task:{type:'text-generation'},dataset,metrics:[{type:'accuracy',value}],source:{name:'Evaluation',url:'https://example.org/results'}}]}]}});
const a = api.extractBenchmarks(legacy(0));
assert.equal(a.length,1);
assert.equal(a[0].value,0);
const index = legacy(0).cardData['model-index'];
assert.equal(api.extractBenchmarks({'model-index':index}).length,1);
assert.equal(api.extractBenchmarks({'model-index':index,cardData:{'model-index':index}}).length,1);
assert.match(a[0].label,/MMLU.*accuracy/);
for (const value of [null,undefined,NaN,Infinity,true,'', '70%']) assert.equal(api.extractBenchmarks(legacy(value)).length,0);
assert.equal(api.extractBenchmarks({cardData:{'model-index':[null,{results:[null,{metrics:[null]}]}]}}).length,0);
const b = api.extractBenchmarks(legacy(85,{split:'test',name:'MMLU',type:'mmlu'}));
assert.equal(a[0].key,b[0].key);
const other = api.extractBenchmarks(legacy(95,{type:'mmlu',name:'MMLU',split:'validation'}));
assert.notEqual(a[0].key,other[0].key);
const differentSetup = legacy(85);
differentSetup.cardData['model-index'][0].results[0].dataset.args = {few_shot:5};
assert.notEqual(a[0].key,api.extractBenchmarks(differentSetup)[0].key);
const modern = api.extractBenchmarks({cardData:{eval_results:[{dataset:{id:'cais/hle',task_id:'hle'},value:12.4,notes:'no tools'}]}});
assert.equal(modern.length,1);
assert.match(modern[0].label,/cais\/hle/);
api.choose(a[0].key);
const rows=[{id:'missing',benchmarks:[]},{id:'zero',benchmarks:a},{id:'high',benchmarks:b},{id:'different',benchmarks:other}];
assert.equal(api.sortRows(rows,'benchmarkScore',false).map(x=>x.id).join(','),'high,zero,different,missing');
assert.equal(api.sortRows(rows,'benchmarkScore',true).map(x=>x.id).join(','),'zero,high,different,missing');
assert.equal(api.benchmarkValue({benchmarks:[...a,...b]}),null);
assert.equal(api.benchmarkValue({benchmarks:[...b,...b]}),85);
const normalized=api.normalizeModel({id:'Org/Model',...legacy(85)});
assert.equal(normalized.benchmarks.length,1);
assert.equal(normalized.cardData['model-index'],undefined);
const bad=api.extractBenchmarks(legacy(3,{type:'evil',name:'<img src=x onerror=alert(1)>'}));
const output=api.benchmarkCell({benchmarks:bad});
assert(output.includes('&lt;img'));
assert(!output.includes('<img'));
bad[0].sourceURL='javascript:alert(1)';
assert(!api.benchmarkCell({benchmarks:bad}).includes('href="javascript:'));
assert.match(api.benchmarkCell({benchmarks:[]}),/No structured evaluation/);
console.log('PASS: legacy/modern scores, zero values, missing/conflicting values, contextual keys, normalization, escaped details and numeric sort');

const copy = value => JSON.parse(JSON.stringify(value));
const resultOf = model => model.cardData['model-index'][0].results[0];
const entryOf = model => model.cardData['model-index'][0];
const shaA = 'a'.repeat(40), shaB = 'b'.repeat(40);

const fp16 = legacy(0), int4 = legacy(0);
resultOf(fp16).precision = 'fp16';
resultOf(int4).precision = 'int4';
const fp16Score = api.extractBenchmarks(fp16)[0], int4Score = api.extractBenchmarks(int4)[0];
assert.notEqual(fp16Score.key, int4Score.key);
assert.equal(JSON.parse(fp16Score.context).evaluationSettings.result.precision, 'fp16');
api.choose(fp16Score.key);
assert.equal(api.benchmarkValue({benchmarks:[int4Score]}), null);

const zeroShot = legacy(0), fiveShot = legacy(0);
resultOf(zeroShot).num_fewshot = 0; resultOf(fiveShot).num_fewshot = 5;
assert.notEqual(api.extractBenchmarks(zeroShot)[0].key, api.extractBenchmarks(fiveShot)[0].key);
assert.equal(JSON.parse(api.extractBenchmarks(zeroShot)[0].context).evaluationSettings.result.num_fewshot, 0);

for (const [key, before, after] of [
  ['harness', {name:'example-harness',version:'1'}, {name:'example-harness',version:'2'}],
  ['prompt_template', 'Template A', 'Template B'],
  ['batch_size', 1, 8],
  ['quantization', {method:'none'}, {method:'awq',bits:4}]
]) {
  const left = legacy(0), right = legacy(0);
  entryOf(left)[key] = before; entryOf(right)[key] = after;
  assert.notEqual(api.extractBenchmarks(left)[0].key, api.extractBenchmarks(right)[0].key, key);
}

const namedA = legacy(0), namedB = legacy(0);
entryOf(namedA).name = 'Example model A'; entryOf(namedB).name = 'Example model B';
resultOf(namedA).model_revision = shaA; resultOf(namedB).model_revision = shaB;
resultOf(namedA).run_id = 'run-a'; resultOf(namedB).run_id = 'run-b';
const namedAScore = api.extractBenchmarks(namedA)[0], namedBScore = api.extractBenchmarks(namedB)[0];
assert.equal(namedAScore.key, namedBScore.key);
assert.notEqual(namedAScore.context, namedBScore.context);
assert.equal(JSON.parse(namedAScore.context).evaluatedModelRevision, shaA);
assert.equal(JSON.parse(namedBScore.context).evaluatedModelRevision, shaB);
const combinedRuns = api.extractBenchmarks({cardData:{'model-index':[entryOf(namedA),entryOf(namedB)]}});
assert.equal(combinedRuns.length,2);
assert.equal(api.extractBenchmarks({cardData:{'model-index':[entryOf(namedA),entryOf(namedA)]}}).length,1);
api.choose(namedAScore.key);
assert.equal(api.benchmarkValue({benchmarks:combinedRuns}),0);
const conflictingRun = copy(namedB); resultOf(conflictingRun).metrics[0].value = 1;
assert.equal(api.benchmarkValue({benchmarks:[namedAScore,...api.extractBenchmarks(conflictingRun)]}),null);

const apiRevisionOnly = legacy(0); apiRevisionOnly.sha = shaA;
assert.equal(JSON.parse(api.extractBenchmarks(apiRevisionOnly)[0].context).evaluatedModelRevision,null);
const nestedModel = legacy(0);
resultOf(nestedModel).model = {id:'example/model',revision:shaA,precision:'fp16'};
const nestedContext = JSON.parse(api.extractBenchmarks(nestedModel)[0].context);
assert.equal(nestedContext.evaluatedModelRevision,shaA);
assert.equal(nestedContext.evaluationSettings.result.model.precision,'fp16');
assert.equal(nestedContext.provenance.result.model.id,'example/model');
const otherNestedModel = copy(nestedModel); resultOf(otherNestedModel).model.precision = 'int4';
assert.notEqual(api.extractBenchmarks(nestedModel)[0].key,api.extractBenchmarks(otherNestedModel)[0].key);

const runA = legacy(0), runB = legacy(0);
resultOf(runA).run = {id:'run-a',seed:1}; resultOf(runB).run = {id:'run-b',seed:1};
assert.equal(api.extractBenchmarks(runA)[0].key,api.extractBenchmarks(runB)[0].key);
assert.notEqual(api.extractBenchmarks(runA)[0].context,api.extractBenchmarks(runB)[0].context);
resultOf(runB).run.seed = 2;
assert.notEqual(api.extractBenchmarks(runA)[0].key,api.extractBenchmarks(runB)[0].key);

const conflictingRevision = legacy(0);
entryOf(conflictingRevision).model_revision = shaA;
resultOf(conflictingRevision).model_revision = shaB;
const conflictingContext = JSON.parse(api.extractBenchmarks(conflictingRevision)[0].context);
assert.equal(conflictingContext.evaluatedModelRevision,null);
assert.equal(conflictingContext.evaluatedModelRevisions.length,2);
const missingRevision = copy(namedA); resultOf(missingRevision).model_revision = null;
assert.equal(JSON.parse(api.extractBenchmarks(missingRevision)[0].context).evaluatedModelRevision,null);

const modernSetup = {cardData:{eval_results:[{dataset:{id:'example/task',revision:shaA},task:{type:'text-generation'},metric:{type:'accuracy',config:{normalization:'raw'}},value:0,precision:'fp16',num_fewshot:0,model_revision:shaB,source:{name:'Example evaluation'}}]}};
const modernScore = api.extractBenchmarks(modernSetup)[0], modernContext = JSON.parse(modernScore.context);
assert.equal(modernContext.metric.type,'accuracy');
assert.equal(modernContext.evaluationSettings.result.num_fewshot,0);
assert.equal(modernContext.evaluatedModelRevision,shaB);
const modernOther = copy(modernSetup); modernOther.cardData.eval_results[0].precision = 'int4';
assert.notEqual(modernScore.key,api.extractBenchmarks(modernOther)[0].key);
const modernConflict = copy(modernSetup); modernConflict.cardData.eval_results[0].metric.value = 1;
assert.equal(api.extractBenchmarks(modernConflict).length,0);
const nestedValue = copy(modernSetup); delete nestedValue.cardData.eval_results[0].value; nestedValue.cardData.eval_results[0].metric.value = 0;
assert.equal(api.extractBenchmarks(nestedValue)[0].value,0);

const hugeContext = legacy(0); resultOf(hugeContext).prompt_template = 'x'.repeat(4097);
assert.equal(api.extractBenchmarks(hugeContext).length,0);
const deepContext = legacy(0); let nested = resultOf(deepContext);
for (let i=0;i<20;i++) nested = nested.options = {};
assert.equal(api.extractBenchmarks(deepContext).length,0);
const longList = legacy(0); resultOf(longList).evaluation_options = Array(513).fill(0);
assert.equal(api.extractBenchmarks(longList).length,0);
const invalidSetting = legacy(0); resultOf(invalidSetting).temperature = Infinity;
assert.equal(api.extractBenchmarks(invalidSetting).length,0);
const unsafeSetting = legacy(0); resultOf(unsafeSetting).options = JSON.parse('{"__proto__":{"benchmarkPolluted":true}}');
assert.equal(api.extractBenchmarks(unsafeSetting).length,0);
assert.equal({}.benchmarkPolluted,undefined);
const manyScores = legacy(0); resultOf(manyScores).metrics = Array.from({length:1001},(_,i)=>({type:'metric-'+i,value:0}));
assert.equal(api.extractBenchmarks(manyScores).length,0);

const verifiedMetadata = legacy(0); resultOf(verifiedMetadata).metrics[0].verifyToken = 'fictional-test-token'; resultOf(verifiedMetadata).metrics[0].verified = true;
const verifiedScore = api.extractBenchmarks(verifiedMetadata)[0];
assert(!verifiedScore.context.includes('fictional-test-token'));
assert.equal(verifiedScore.key,api.extractBenchmarks(legacy(0))[0].key);
assert.equal(JSON.parse(verifiedScore.context).provenance.metric.verified,true);
assert.equal(api.extractBenchmarks(null).length,0);
console.log('PASS: result/entry evaluation settings, run/revision provenance, exact deduplication, modern metric contexts and bounded rejection');

for(const theme of ['dark','light','midnight','forest']) {
  api.setTheme(theme);
  assert.equal(document.documentElement.dataset.theme,theme);
  assert.equal(element('theme-select').value,theme);
  assert.equal(storage.get('deeplined-hf-theme'),theme);
}
api.setTheme('invalid');
assert.equal(document.documentElement.dataset.theme,'dark');
storage.set('deeplined-hf-theme','forest');
api.initAppearanceAndBenchmarks();
assert.equal(document.documentElement.dataset.theme,'forest');
localStorage.getItem=()=>{throw new Error('Storage denied');};
localStorage.setItem=()=>{throw new Error('Storage denied');};
api.initAppearanceAndBenchmarks();
api.setTheme('light');
assert.equal(document.documentElement.dataset.theme,'light');
const definitions=new Set([...html.matchAll(/--(c-[\da-f]+):/g)].map(x=>x[1]));
for(const [,variable] of html.matchAll(/var\(--(c-[\da-f]+)\)/g)) assert(definitions.has(variable),variable);
for(const theme of ['light','midnight','forest']) assert(html.includes(`:root[data-theme="${theme}"]`));
console.log('PASS: theme validation, saved selection, blocked storage fallback, and complete colour variable definitions');
console.log('All benchmark and theme tests passed.');
