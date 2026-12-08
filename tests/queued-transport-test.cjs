const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const source=fs.readFileSync(path.join(__dirname,"../src/queued-transport.js"),"utf8");
function setup(fetcher,overrides={}){
  const context=vm.createContext({AbortController,TextEncoder,TextDecoder,Uint8Array,URL,console,setTimeout,clearTimeout,fetch:fetcher});
  vm.runInContext("const CONFIG={INFLIGHT_MAX:5,RATE_LIMIT:1,RATE_WINDOW:1,FETCH_TIMEOUT:200,MAX_RETRIES:0};"+
    "Object.assign(CONFIG,"+JSON.stringify(overrides)+");"+
    "let _fetchGeneration=0,_apiTimestampHead=0,_queueConsumerSerial=0,_inflightCount=0,_dequeueScheduled=false,_totalBytesReceived=0,_consecutive429s=0;"+
    "const _workQueue=[],_apiTimestamps=[],_inflightFetches=new Map(),_inflightControllers=new Map(),_backoffItems=new Map();"+
    "function isStale(gen){return gen!==_fetchGeneration;} function resolveHubApiUrl(url){return url;} function updateRateLimitUI(){} function incApiCalls(){}"+
    source+
    ";globalThis.api={fetchResearchMetadata,fetchJson,readLimitedJsonResponse,CONFIG,bump:()=>{_fetchGeneration++;},stats:()=>({queued:_workQueue.length,inflight:_inflightCount,backoff:_backoffItems.size,dedup:_inflightFetches.size,controllers:_inflightControllers.size})};",context);
  return context.api;
}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await pause(3);}throw new Error("Condition timeout");}
test("cancelled queued consumers issue no HTTP request",async()=>{
  let count=0;const api=setup(async()=>{count++;return new Response("{}");});
  const controller=new AbortController();
  const pending=api.fetchResearchMetadata("https://huggingface.co/api/models/A/B",{signal:controller.signal});
  controller.abort();
  await assert.rejects(pending,{name:"AbortError"});
  await pause(10);
  assert.equal(count,0);
  assert.equal(api.stats().queued,0);assert.equal(api.stats().inflight,0);
});
test("same-URL research consumers cancel independently; legacy dedup still shares",async()=>{
  const pending=[];
  const api=setup((url,{signal})=>new Promise((resolve,reject)=>{
    const one={resolve,reject,signal};pending.push(one);
    signal.addEventListener("abort",()=>reject(Object.assign(new Error("abort"),{name:"AbortError"})),{once:true});
  }), {FETCH_TIMEOUT:5000});
  const a=new AbortController(),b=new AbortController();
  const first=api.fetchResearchMetadata("https://huggingface.co/same",{signal:a.signal});
  const firstResult=assert.rejects(first,{name:"AbortError"});
  const second=api.fetchResearchMetadata("https://huggingface.co/same",{signal:b.signal});
  await until(()=>pending.length===2);
  assert.equal(pending[0].signal.aborted,false,"Second request must start before the first request times out");
  assert.equal(api.stats().inflight,2);
  a.abort();pending[1].resolve(new Response('{"ok":true}'));
  await firstResult;
  assert.equal((await second).data.ok,true);
  await until(()=>api.stats().inflight===0);
  assert.equal(api.stats().controllers,0);
  const x=api.fetchJson("https://huggingface.co/shared"),y=api.fetchJson("https://huggingface.co/shared");
  assert.equal(x,y);
  await until(()=>pending.length===3);
  pending[2].resolve(new Response("{}"));await x;
});
test("body-read cancellation keeps its controller and concurrency slot until cleanup",async()=>{
  let signal,reading=false,cancelled=false;
  const api=setup(async(url,init)=>{
    signal=init.signal;
    return {ok:true,headers:{get:()=>null},body:{getReader:()=>({
      read:()=>new Promise((resolve,reject)=>{
        reading=true;
        signal.addEventListener("abort",()=>reject(Object.assign(new Error("aborted body"),{name:"AbortError"})),{once:true});
      }),
      cancel:async()=>{cancelled=true;},releaseLock(){}
    })}};
  });
  const controller=new AbortController();
  const pending=api.fetchResearchMetadata("https://huggingface.co/body",{signal:controller.signal});
  await until(()=>reading);
  assert.equal(api.stats().inflight,1);assert.equal(api.stats().controllers,1);
  controller.abort();await assert.rejects(pending,{name:"AbortError"});
  await until(()=>api.stats().inflight===0);
  assert.equal(signal.aborted,true);assert.equal(cancelled,true);assert.equal(api.stats().controllers,0);
});
test("cancelling Retry-After backoff clears the timer and prevents resurrection",async()=>{
  let count=0;
  const api=setup(async()=>{count++;return new Response("{}",{status:429,headers:{"Retry-After":"1"}});},{MAX_RETRIES:3});
  const controller=new AbortController();
  const pending=api.fetchResearchMetadata("https://huggingface.co/backoff",{signal:controller.signal});
  await until(()=>api.stats().backoff===1);
  controller.abort();await assert.rejects(pending,{name:"AbortError"});
  assert.equal(api.stats().backoff,0);
  await pause(25);assert.equal(count,1);assert.equal(api.stats().queued,0);
});
test("oversize, HTML and invalid JSON are permanent errors without retries",async()=>{
  for(const response of [
    ()=>new Response("x".repeat(33)),
    ()=>new Response("<html>blocked</html>",{headers:{"content-type":"text/html"}}),
    ()=>new Response("not JSON")
  ]){
    let count=0;const api=setup(async()=>{count++;return response();},{MAX_RETRIES:3});
    await assert.rejects(api.fetchResearchMetadata("https://huggingface.co/bad",{maxBytes:32}));
    assert.equal(count,1);assert.equal(api.stats().inflight,0);assert.equal(api.stats().backoff,0);
  }
});
test("metadata byte limits count bytes rather than UTF-16 code units",async()=>{
  const api=setup(async()=>new Response('"éééé"'));
  await assert.rejects(api.fetchResearchMetadata("https://huggingface.co/unicode",{maxBytes:8}),/byte limit/);
});
test("rejected response headers abort unread network bodies before releasing their slot",async()=>{
  for(const status of [200,403]){
    let signal;
    const api=setup(async(url,options)=>{
      signal=options.signal;
      return {ok:status===200,status,headers:{get:key=>key.toLowerCase()==="content-length"?"1000000000":null},body:{getReader(){throw new Error("Oversized body must not be opened");}}};
    });
    await assert.rejects(api.fetchResearchMetadata("https://huggingface.co/advertised",{maxBytes:32}));
    assert.equal(signal.aborted,true);
    assert.equal(api.stats().controllers,0);assert.equal(api.stats().inflight,0);
  }
});
test("the shared rate window covers research and legacy fetches",async()=>{
  const times=[];
  const api=setup(async()=>{times.push(Date.now());return new Response("{}");},{RATE_WINDOW:20});
  await Promise.all([api.fetchJson("https://huggingface.co/1"),api.fetchResearchMetadata("https://huggingface.co/2"),api.fetchJson("https://huggingface.co/3")]);
  assert.equal(times.length,3);
  for(let i=1;i<times.length;i++)assert(times[i]-times[i-1]>=20,"Requests exceeded rate window");
});
test("generation guards reject responses after their bytes arrive",async()=>{
  let release;
  const api=setup(()=>new Promise(resolve=>{release=resolve;}));
  const pending=api.fetchResearchMetadata("https://huggingface.co/old");
  await until(()=>release);api.bump();release(new Response("{}"));
  await assert.rejects(pending,/stale generation/);
  assert.equal(api.stats().inflight,0);
});
test("response headers preserve pagination without exposing arbitrary payload execution",async()=>{
  const api=setup(async()=>new Response('{"value":"<script>alert(1)</script>"}',{headers:{
    Link:'<https://huggingface.co/api/models/A/B/tree/abc?cursor=1>; rel="next"',
    "X-Deeplined-Pagination":"complete","X-Repo-Commit":"a".repeat(40)
  }}));
  const result=await api.fetchResearchMetadata("https://huggingface.co/headers");
  assert.equal(result.paginationVisible,true);assert.equal(result.revisionHeader,"a".repeat(40));
  assert.match(result.data.value,/<script>/);assert.match(result.link,/cursor/);
});
