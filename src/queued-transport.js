function fetchResource(url, responseType) {
  try { url = resolveHubApiUrl(url); }
  catch (error) { return Promise.reject(error); }
  return fetchQueuedResource(url, responseType);
}
function fetchJson(url) {
  try { url = resolveHubApiUrl(url); }
  catch (error) { return Promise.reject(error); }
  return fetchQueuedResource(url, "json");
}
function fetchText(url) {
  try { url = resolveHubApiUrl(url); }
  catch (error) { return Promise.reject(error); }
  return fetchQueuedResource(url, "text");
}
function fetchResearchMetadata(url, options = {}) {
  try { url = resolveHubApiUrl(url); }
  catch (error) { return Promise.reject(error); }
  return fetchQueuedResource(url, "research", options);
}
function queueAbortError() {
  const error = new Error("Metadata request cancelled");
  error.name = "AbortError";
  return error;
}
function fetchQueuedResource(url, responseType, options = {}) {
  if (options.signal?.aborted) return Promise.reject(queueAbortError());
  const baseKey = responseType === "json" ? url : responseType + ":" + url;
  const key = options.signal ? baseKey + ":consumer:" + (++_queueConsumerSerial) : baseKey;
  const existing = _inflightFetches.get(key);
  if (existing) return existing;
  let resolve, reject, settled = false;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  const finish = (callback, value) => {
    if (settled) return;
    settled = true;
    options.signal?.removeEventListener("abort", onAbort);
    if (item.retryTimer !== null) clearTimeout(item.retryTimer);
    _backoffItems.delete(key);
    callback(value);
  };
  const item = { url, key, responseType, generation: _fetchGeneration, retries: 0,
    maxBytes: Number.isSafeInteger(options.maxBytes) && options.maxBytes > 0 ? Math.min(options.maxBytes, 5 * 1024 * 1024) : 5 * 1024 * 1024,
    cancelled: false, retryTimer: null,
    resolve: value => finish(resolve, value), reject: error => finish(reject, error) };
  const onAbort = () => {
    item.cancelled = true;
    const position = _workQueue.indexOf(item);
    if (position >= 0) _workQueue.splice(position, 1);
    _inflightControllers.get(key)?.abort();
    item.reject(queueAbortError());
    _scheduleDequeue();
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  _workQueue.push(item);
  _inflightFetches.set(key, promise);
  const forget = () => {
    if (_inflightFetches.get(key) === promise) _inflightFetches.delete(key);
  };
  promise.then(forget, forget);
  _scheduleDequeue();
  return promise;
}
async function readLimitedTextResponse(response, limit = 1024 * 1024) {
  const contentType = response.headers.get("content-type") || "";
  if (/text\/html/i.test(contentType)) throw new Error("Unexpected HTML response instead of Markdown");
  const advertised = Number(response.headers.get("content-length"));
  if (Number.isFinite(advertised) && advertised > limit) throw new RangeError("README exceeds the 1 MiB display limit");
  if (!response.body || !response.body.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw new RangeError("README exceeds the 1 MiB display limit");
    return new TextDecoder().decode(bytes);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, value = "";
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > limit) throw new RangeError("README exceeds the 1 MiB display limit");
      value += decoder.decode(next.value, { stream: true });
    }
    return value + decoder.decode();
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}
async function readLimitedJsonResponse(response, limit) {
  if (/text\/html/i.test(response.headers.get("content-type") || "")) throw new SyntaxError("Unexpected HTML response instead of JSON metadata");
  const advertised = Number(response.headers.get("content-length"));
  if (Number.isFinite(advertised) && advertised > limit) throw new RangeError("Metadata response exceeds the byte limit");
  if (!response.body || !response.body.getReader) {
    const text = await response.text();
    if (new TextEncoder().encode(text).length > limit) throw new RangeError("Metadata response exceeds the byte limit");
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0, value = "";
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > limit) throw new RangeError("Metadata response exceeds the byte limit");
      value += decoder.decode(part.value, { stream: true });
    }
    return value + decoder.decode();
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
}
function _scheduleDequeue() {
  if (_dequeueScheduled) return;
  _dequeueScheduled = true;
  setTimeout(_dequeueNext, 0);
}
function _dequeueNext() {
  while (_workQueue.length && (_workQueue[0].cancelled || isStale(_workQueue[0].generation))) {
    const old = _workQueue.shift();
    old.reject(old.cancelled ? queueAbortError() : new Error("stale generation"));
  }
  if (_workQueue.length === 0) { _dequeueScheduled = false; return; }
  if (_inflightCount >= CONFIG.INFLIGHT_MAX) return;
  const now = Date.now(), cutoff = now - CONFIG.RATE_WINDOW;
  while (_apiTimestampHead < _apiTimestamps.length && _apiTimestamps[_apiTimestampHead] < cutoff) _apiTimestampHead++;
  if (_apiTimestampHead > 100) {
    _apiTimestamps.splice(0, _apiTimestampHead);
    _apiTimestampHead = 0;
  }
  if (_apiTimestamps.length - _apiTimestampHead >= CONFIG.RATE_LIMIT) {
    setTimeout(_dequeueNext, Math.max(_apiTimestamps[_apiTimestampHead] + CONFIG.RATE_WINDOW - now + 10, 1));
    return;
  }
  const item = _workQueue.shift();
  if (!item) { _dequeueScheduled = false; return; }
  _apiTimestamps.push(Date.now());
  _inflightCount++;
  _dispatchFetchWithRetry(item, item.generation, item.retries);
  if (_workQueue.length) setTimeout(_dequeueNext, 0);
}
async function _dispatchFetchWithRetry(item, gen, retries) {
  if (isStale(gen) || item.cancelled) {
    item.reject(item.cancelled ? queueAbortError() : new Error("stale generation"));
    _inflightCount--;
    _dequeueNext();
    return;
  }
  const controller = new AbortController();
  _inflightControllers.set(item.key, controller);
  const timer = setTimeout(() => controller.abort(), item.responseType === "text" ? 15000 : CONFIG.FETCH_TIMEOUT);
  const maxRetries = item.responseType === "text" ? 0 : CONFIG.MAX_RETRIES;
  let retryDelay = null;
  try {
    const res = await fetch(item.url, { signal: controller.signal, credentials: "omit" });
    if (isStale(gen)) throw new Error("stale generation");
    if (item.cancelled) throw queueAbortError();
    if (!res.ok) {
      const error = new Error("HTTP " + res.status);
      error.httpStatus = res.status;
      const after = res.headers.get("Retry-After");
      if (after && /^\d+$/.test(after)) error.retryAfterMs = Math.min(Number(after) * 1000, 30000);
      throw error;
    }
    _consecutive429s = 0;
    updateRateLimitUI(false);
    const text = item.responseType === "text" ? await readLimitedTextResponse(res) : await readLimitedJsonResponse(res, item.maxBytes);
    if (isStale(gen)) throw new Error("stale generation");
    if (item.cancelled) throw queueAbortError();
    _totalBytesReceived += new TextEncoder().encode(text).length;
    let data;
    try { data = item.responseType === "text" ? text : JSON.parse(text); }
    catch { throw new SyntaxError("Invalid JSON response"); }
    if (item.responseType === "leaderboard") data = { data, revision: res.headers.get("X-Revision") };
    if (item.responseType === "research") data = { data, link: res.headers.get("Link"),
      paginationVisible: res.headers.get("X-Deeplined-Pagination") === "complete" || res.type === "basic" || res.type === "default",
      revisionHeader: res.headers.get("X-Repo-Commit") };
    incApiCalls(1);
    item.resolve(data);
  } catch (error) {
    controller.abort();
    if (isStale(gen) || item.cancelled) {
      item.reject(item.cancelled ? queueAbortError() : new Error("stale generation"));
    } else {
      const retryable = !(error instanceof RangeError || error instanceof SyntaxError) &&
        (!error.httpStatus || error.httpStatus === 429 || error.httpStatus >= 500);
      if (error.httpStatus === 429) {
        _consecutive429s++;
        updateRateLimitUI(_consecutive429s >= 3);
      } else {
        _consecutive429s = 0;
        updateRateLimitUI(false);
      }
      if (retryable && retries < maxRetries) {
        item.retries = retries + 1;
        retryDelay = error.retryAfterMs ?? Math.min(1000 * Math.pow(2, retries), 30000);
      } else {
        incApiCalls(1);
        item.reject(error);
      }
    }
  } finally {
    clearTimeout(timer);
    if (_inflightControllers.get(item.key) === controller) _inflightControllers.delete(item.key);
    _inflightCount--;
    if (retryDelay !== null) {
      item.retryTimer = setTimeout(() => {
        _backoffItems.delete(item.key);
        item.retryTimer = null;
        if (item.cancelled || isStale(gen)) {
          item.reject(item.cancelled ? queueAbortError() : new Error("stale generation"));
          return;
        }
        _workQueue.push(item);
        _scheduleDequeue();
      }, retryDelay);
      _backoffItems.set(item.key, item);
    }
    _dequeueNext();
  }
}
