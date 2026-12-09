const test = require("node:test");
const assert = require("node:assert/strict");
const api = require("../src/acquisition.js");
const intelligence = require("../src/intelligence.js");
const SHA = "a".repeat(40), OTHER = "b".repeat(40), ID = "Lab/Example";
function setup(handler, extra = {}) {
  const calls = [];
  const client = api.createClient({
    request: async (url, options) => { calls.push({url, options}); return handler(url, options); },
    analyze: input => ({id: input.model.id, revision: input.revision || null, pinned: !!input.revision, warnings: [], input}),
    now: () => "2026-12-08T23:00:00.000Z", ...extra
  });
  return {client, calls};
}
function defaults(url) {
  if (url.includes("/api/models/") && !url.includes("/tree/")) return {data: {id:ID, sha:SHA, siblings:[{rfilename:"config.json"}]}};
  if (url.includes("/tree/")) return {data:[{type:"file", path:"model.safetensors", size:42}], paginationVisible:true};
  return {data:{model_type:"llama"}, revisionHeader:SHA};
}
test("all detailed evidence is pinned to the one API-qualified revision", async () => {
  const {client,calls} = setup(defaults);
  const report = await client.acquireModel(ID);
  assert.equal(report.revision,SHA);
  assert.equal(calls.length,6);
  assert.equal(calls[0].url, api.apiUrl(ID));
  assert.equal(calls[1].url, api.apiUrl(ID,SHA));
  assert(calls.slice(1).every(call=>call.url.includes(SHA)));
  assert(calls.every(call=>call.options.signal && call.options.maxBytes<=api.LIMITS.metadataBytes));
  assert.equal(report.acquisition.manifestComplete,true);
  assert.equal(report.input.config.model_type,"llama");
  assert(report.input.files.some(f=>f.path==="model.safetensors" && f.size===42));
});
test("explicit old revisions never fall back to the current repository", async () => {
  const {client,calls}=setup(defaults);
  await client.acquireModel(ID,{revision:SHA});
  assert(calls.every(call=>call.url.includes(SHA)));
  await assert.rejects(client.acquireModel(ID,{revision:OTHER}),/confirm/);
  await assert.rejects(client.acquireModel(ID,{revision:"main"}),/full 40/);
  const failed=setup(()=>{throw new Error("HTTP 404");});
  await assert.rejects(failed.client.acquireModel(ID,{revision:SHA}),/404/);
  assert.equal(failed.calls.length,1);
});
test("unqualified snapshots remain partial and do not fetch mutable configs", async () => {
  const {client,calls}=setup(()=>({data:{id:ID,siblings:[{rfilename:"model.gguf"}]}}));
  const report=await client.acquireModel(ID);
  assert.equal(calls.length,1);
  assert.equal(report.pinned,false);
  assert.match(report.warnings.join(" "),/No API-qualified revision/);
});
test("identity and revision mismatches are errors, including case-only identity changes", async () => {
  for (const id of ["lab/example","Other/Example"]) {
    const {client}=setup(()=>({data:{id,sha:SHA}}));
    await assert.rejects(client.acquireModel(ID),/identity/);
  }
  let n=0;
  const {client}=setup(()=>({data:{id:ID,sha:++n===1?SHA:OTHER}}));
  await assert.rejects(client.acquireModel(ID),/does not match/);
});
test("missing optional configuration preserves other evidence and exact failure reason", async () => {
  const {client}=setup(url=>{
    if (url.endsWith("/tokenizer_config.json")) throw new Error("HTTP 403");
    return defaults(url);
  });
  const report=await client.acquireModel(ID);
  assert.equal(report.acquisition.tokenizerConfig.status,"unavailable");
  assert.equal(report.acquisition.tokenizerConfig.error,"HTTP 403");
  assert.equal(report.acquisition.config.status,"available");
  assert.equal(report.input.tokenizerConfig,undefined);
});
test("a wrong configuration revision header is not admitted as evidence",async()=>{
  const {client}=setup(url=>url.endsWith("/config.json")?{data:{model_type:"bad"},revisionHeader:OTHER}:defaults(url));
  const report=await client.acquireModel(ID);
  assert.equal(report.input.config,undefined);
  assert.match(report.acquisition.config.error,/revision header mismatch/);
});
test("conflicting model and tree revision headers cannot produce qualified evidence",async()=>{
  const model=setup(url=>{
    const result=defaults(url);
    if(result.data?.id)result.revisionHeader=OTHER;
    return result;
  });
  await assert.rejects(model.client.acquireModel(ID),/revision header mismatch/);
  const tree=setup(url=>url.includes("/tree/")?{
    data:[{type:"file",path:"wrong-revision.gguf",size:123}],revisionHeader:OTHER
  }:defaults(url));
  const report=await tree.client.acquireModel(ID);
  assert.equal(report.acquisition.tree.status,"unavailable");
  assert.equal(report.acquisition.manifestComplete,false);
  assert(!report.input.files.some(file=>file.path==="wrong-revision.gguf"));
  assert.match(report.acquisition.tree.error,/revision header mismatch/);
});
test("only same-model and same-revision tree pagination is followed", () => {
  const first="https://huggingface.co/api/models/"+ID+"/tree/"+SHA+"?recursive=true&limit=1000";
  const valid=first+"&cursor=next";
  assert.equal(api.nextTreePage("<"+valid+'>; rel="next"',first),valid);
  for (const target of [
    valid.replace("huggingface.co","evil.example"),valid.replace(SHA,OTHER),valid.replace(ID,"Other/Model"),
    valid+"&other=value",valid+"&cursor=twice",valid.replace("recursive=true","recursive=false"),valid+"#frag",
    valid.replace("https://huggingface.co","https://name:pass@huggingface.co")
  ]) assert.throws(()=>api.nextTreePage("<"+target+'>; rel="next"',first));
  assert.throws(()=>api.nextTreePage("x".repeat(8193),first),/header/);
});
test("bounded pagination retains partial evidence, including invisible pagination headers", async () => {
  let pages=0;
  const {client}=setup(url=>{
    if(url.includes("/tree/")){
      pages++;
      const base=url.split("?")[0]+"?recursive=true&limit=1000&cursor="+pages;
      return {data:[{type:"file",path:"file"+pages+".gguf",size:1}],link:"<"+base+'>; rel="next"'};
    }
    return defaults(url);
  });
  const report=await client.acquireModel(ID);
  assert.equal(pages,3);
  assert.equal(report.acquisition.manifestComplete,false);
  assert.equal(report.acquisition.tree.truncated,true);
  const hidden=setup(url=>url.includes("/tree/")?{data:Array.from({length:1000},(_,i)=>({type:"file",path:"file"+i,size:1}))}:defaults(url));
  assert.equal((await hidden.client.acquireModel(ID)).acquisition.manifestComplete,false);
});
test("pagination attacks and repeated cursors do not escape the fixed route", async () => {
  let pages=0;
  const {client,calls}=setup(url=>{
    if(url.includes("/tree/")){
      pages++;
      return {data:[],link:'<https://evil.example/collect>; rel="next"'};
    }
    return defaults(url);
  });
  const report=await client.acquireModel(ID);
  assert.equal(pages,1);
  assert.equal(report.acquisition.tree.status,"unavailable");
  assert(calls.every(call=>call.url.startsWith("https://huggingface.co/")));
});
test("hidden terminal pagination and the combined manifest cap remain explicitly incomplete",async()=>{
  const hidden=setup(url=>url.includes("/tree/")?{data:[]}:defaults(url));
  assert.equal((await hidden.client.acquireModel(ID)).acquisition.manifestComplete,false);
  const union=setup(url=>{
    const result=defaults(url);
    if(result.data?.id)result.data.siblings=Array.from({length:3000},(_,i)=>({rfilename:"sibling-"+i+".json"}));
    if(url.includes("/tree/"))return {data:[{type:"file",path:"extra.gguf",size:10}],paginationVisible:true};
    return result;
  });
  const report=await union.client.acquireModel(ID);
  assert.equal(report.input.files.length,3000);
  assert.equal(report.acquisition.manifestComplete,false);
  assert.equal(report.acquisition.tree.truncated,true);
  assert.match(report.acquisition.tree.reason,/Combined/);
});
test("session cache is revision-specific, copied, bounded, and explicitly clearable", async () => {
  let current=SHA;
  const {client,calls}=setup(url=>{
    const response=defaults(url);
    if(response.data?.id)response.data.sha=current;
    if(response.revisionHeader)response.revisionHeader=current;
    return response;
  });
  const first=await client.acquireModel(ID);
  first.warnings.push("external mutation");
  const before=calls.length;
  const second=await client.acquireModel(ID);
  assert.equal(calls.length,before+1);
  assert(!second.warnings.includes("external mutation"));
  current=OTHER;
  assert.equal((await client.acquireModel(ID)).revision,OTHER);
  assert.equal(client.cacheSize(),2);
  client.clearCache();assert.equal(client.cacheSize(),0);
});
test("pre-cancellation and invalid IDs do not issue requests", async () => {
  const {client,calls}=setup(defaults);
  const controller=new AbortController();controller.abort();
  await assert.rejects(client.acquireModel(ID,{signal:controller.signal}),{name:"AbortError"});
  for(const id of ["a","../repo","owner/..","a/b/c","https://evil.test/a/b"])await assert.rejects(client.acquireModel(id));
  assert.equal(calls.length,0);
});
test("cancellation and generation changes prevent post-fetch publication", async () => {
  for(const mode of ["cancel","generation","cancelAll"]){
    let release,gen=0;
    const {client,calls}=setup(url=>new Promise(resolve=>{release=()=>resolve(defaults(url));}),{getGeneration:()=>gen});
    const controller=new AbortController();
    const pending=client.acquireModel(ID,{signal:controller.signal});
    if(mode==="cancel")controller.abort();else if(mode==="generation")gen++;else client.cancelAll();
    release();
    await assert.rejects(pending,{name:"AbortError"});
    assert.equal(calls.length,1);
    assert.equal(client.cacheSize(),0);
  }
});
test("file metadata keeps unknown sizes and drops unsafe paths without guessing totals",()=>{
  const files=api.mergeFiles([{rfilename:"a.gguf"},{rfilename:"../bad"},{rfilename:"b.gguf",size:-5}],[
    {type:"file",path:"a.gguf",size:123,lfs:{oid:"c".repeat(64)}},
    {type:"directory",path:"dir"},{type:"file",path:"weird\\file",size:1}
  ]);
  assert.equal(files.length,3);
  assert.equal(files[0].size,null);
  assert.equal(files[1].size,123);assert.equal(files[1].sha256,"c".repeat(64));
  assert.equal(files[2].size,null);
  const report = intelligence.analyzeModel({model:{id:ID,sha:SHA},revision:SHA,files});
  assert.equal(report.files.entries.length,2);
  assert.equal(report.files.entries.find(file=>file.path==="a.gguf").size,123);
});

test("repeated tree observations retain size and content conflicts across pages", async()=>{
  for(const sizes of [[100,200],[100,200,100]]){
    let page=0;
    const {client}=setup(url=>{
      if(url.includes("/tree/")){
        const index=page++, size=sizes[index], value=size===100?"b":"c";
        const next=url.split("?")[0]+"?recursive=true&limit=1000&cursor="+page;
        return {data:[{type:"file",path:"model-Q4_K_M.gguf",size,lfs:{oid:value.repeat(64)},oid:value.repeat(40)}],
          paginationVisible:true,link:page<sizes.length?"<"+next+'>; rel="next"':null};
      }
      return defaults(url);
    },{analyze:intelligence.analyzeModel});
    const report=await client.acquireModel(ID), file=report.files.entries.find(item=>item.path==="model-Q4_K_M.gguf");
    assert.equal(page,sizes.length);
    assert.equal(file.size,null);assert.equal(file.sizeConflict,true);assert.equal(file.contentConflict,true);
    assert.equal(file.lfsSha256,null);assert.equal(file.blobId,null);
    const variant=report.files.variants.find(item=>item.files.includes(file.path));
    assert.equal(variant.bytes,null);assert.equal(variant.complete,false);
  }
});
test("adapter sidecar acquisition is explicit and still revision-pinned",async()=>{
  const {client,calls}=setup(url=>{
    const response=defaults(url);
    if(response.data?.siblings)response.data.siblings.push({rfilename:"adapter_config.json"});
    return response;
  });
  const report=await client.acquireModel(ID);
  assert(calls.some(call=>call.url.endsWith("/"+SHA+"/adapter_config.json")));
  assert.equal(report.acquisition.adapterConfig.status,"available");
});
