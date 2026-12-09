(function(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DeeplinedAcquisition = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function() {
  "use strict";
  const HUB = "https://huggingface.co";
  const LIMITS = Object.freeze({ metadataBytes: 5 * 1024 * 1024, configBytes: 1024 * 1024,
    treePages: 3, files: 3000, cacheEntries: 24 });
  const CONFIG_FILES = Object.freeze({ config: "config.json", tokenizerConfig: "tokenizer_config.json",
    generationConfig: "generation_config.json", adapterConfig: "adapter_config.json" });
  const sha = value => typeof value === "string" && /^[a-f0-9]{40}$/i.test(value) ? value.toLowerCase() : null;
  const object = value => value && typeof value === "object" && !Array.isArray(value);
  function modelId(value) {
    const id = String(value || "").trim();
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}\/[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(id)) {
      throw new Error("Enter an exact owner/model-name identifier.");
    }
    return id;
  }
  function filePath(value) {
    return typeof value === "string" && value.length > 0 && value.length <= 1024 &&
      value.split("/").every(part => part && part !== "." && part !== ".." && !/[\\\u0000-\u001f\u007f]/.test(part));
  }
  function abortError(message = "Metadata acquisition cancelled") {
    const error = new Error(message);
    error.name = "AbortError";
    return error;
  }
  function apiUrl(id, revision) {
    if (revision && !sha(revision)) throw new Error("Invalid pinned model revision.");
    return HUB + "/api/models/" + modelId(id).split("/").map(encodeURIComponent).join("/") +
      (revision ? "/revision/" + sha(revision) : "") + "?blobs=true";
  }
  function configUrl(id, revision, filename) {
    if (!sha(revision) || !Object.values(CONFIG_FILES).includes(filename)) throw new Error("Invalid pinned config request.");
    return HUB + "/" + modelId(id).split("/").map(encodeURIComponent).join("/") + "/raw/" + sha(revision) + "/" + filename;
  }
  function nextTreePage(link, firstUrl) {
    if (!link) return null;
    if (typeof link !== "string" || link.length > 8192) throw new Error("Invalid tree pagination header.");
    const relations = [...link.matchAll(/<([^>]+)>\s*;\s*rel="?([^";,]+)"?/g)];
    if (!relations.length) throw new Error("Invalid tree pagination header.");
    const matches = relations.filter(match => match[2].trim() === "next");
    if (!matches.length) return null;
    if (matches.length !== 1) throw new Error("Ambiguous tree pagination header.");
    const first = new URL(firstUrl);
    const next = new URL(matches[0][1], first);
    if (next.origin !== HUB || next.pathname !== first.pathname || next.username || next.password || next.hash) {
      throw new Error("Tree pagination changed model, revision, or origin.");
    }
    const allowed = new Set(["recursive", "limit", "cursor"]);
    if ([...next.searchParams.keys()].some(key => !allowed.has(key)) ||
        [...next.searchParams.keys()].length !== new Set(next.searchParams.keys()).size ||
        next.searchParams.get("recursive") !== "true" ||
        (next.searchParams.has("limit") && next.searchParams.get("limit") !== "1000") ||
        !next.searchParams.get("cursor") || next.searchParams.get("cursor").length > 2048) {
      throw new Error("Invalid tree pagination query.");
    }
    return next.href;
  }
  function mergeFiles(siblings, tree) {
    const paths = new Set(), observations = [];
    for (const entry of [...(Array.isArray(siblings) ? siblings.slice(0, LIMITS.files) : []), ...(Array.isArray(tree) ? tree.slice(0, LIMITS.files) : [])]) {
      if (!object(entry) || (entry.type && entry.type !== "file")) continue;
      const path = entry.path || entry.rfilename;
      if (!filePath(path) || (!paths.has(path) && paths.size >= LIMITS.files)) continue;
      paths.add(path);
      const size = entry.size ?? entry.lfs?.size;
      const lfs = object(entry.lfs) ? entry.lfs : {};
      const digest = lfs.oid || lfs.sha256;
      observations.push({ path, size: Number.isSafeInteger(size) && size >= 0 ? size : null,
        ...(typeof digest === "string" && /^[a-f0-9]{64}$/i.test(digest) ? { sha256: digest, lfs: { oid: digest } } : {}),
        ...(typeof entry.oid === "string" && /^[a-f0-9]{40}$/i.test(entry.oid) ? { gitOid: entry.oid, oid: entry.oid } : {}) });
    }
    return observations.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  }
  function createClient(options) {
    if (!options || typeof options.request !== "function" || typeof options.analyze !== "function") {
      throw new Error("A queued metadata request adapter and analyzer are required.");
    }
    const request = options.request;
    const active = new Set(), cache = new Map();
    const now = options.now || (() => new Date().toISOString());
    const generation = options.getGeneration || (() => 0);
    const copy = value => JSON.parse(JSON.stringify(value));
    function cancelAll() {
      for (const controller of active) controller.abort();
      cache.clear();
    }
    async function acquireModel(value, settings = {}) {
      const id = modelId(value);
      const requested = settings.revision ? sha(settings.revision) : null;
      if (settings.revision && !requested) throw new Error("Research revisions must be full 40-character commit SHAs.");
      if (settings.signal?.aborted) throw abortError();
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      settings.signal?.addEventListener("abort", onAbort, { once: true });
      active.add(controller);
      const gen = generation();
      const check = () => { if (controller.signal.aborted || gen !== generation()) throw abortError(); };
      const progress = (stage, detail, completed, total = 6) => {
        check();
        if (typeof settings.onProgress === "function") settings.onProgress({ stage, detail, completed, total });
      };
      const get = async (url, maxBytes = LIMITS.metadataBytes) => {
        check();
        const response = await request(url, { signal: controller.signal, maxBytes });
        check();
        if (!response || !("data" in response)) throw new Error("Invalid metadata transport response.");
        return response;
      };
      try {
        progress("identity", "Resolving exact repository identity and revision", 0);
        const modelUrl = apiUrl(id, requested);
        let response = await get(modelUrl), model = response.data;
        if (!object(model) || model.id !== id) throw new Error("Model API identity differs from the exact requested repository.");
        const revision = sha(model.sha), acquiredAt = now();
        if (requested && revision !== requested) throw new Error("Model API did not confirm the requested revision.");
        if (revision && response.revisionHeader && sha(response.revisionHeader) !== revision) throw new Error("Model metadata revision header mismatch.");
        const acquisition = { model: { status: "available", url: modelUrl, revision, acquiredAt }, manifestComplete: false };
        if (!revision) {
          const report = options.analyze({ model, files: mergeFiles(model.siblings, []), acquiredAt, acquisition });
          report.sourceKind = "live";
          report.acquisition = acquisition;
          report.benchmarks = typeof options.extractBenchmarks === "function" ? options.extractBenchmarks(model) : [];
          report.warnings = [...(report.warnings || []), "No API-qualified revision. Additional configuration files were not fetched; research download plans require a pinned snapshot."];
          progress("complete", "Partial evidence: the API supplied no revision", 6);
          return report;
        }
        const key = id + "@" + revision;
        if (!settings.refresh && cache.has(key)) {
          const saved = copy(cache.get(key));
          cache.delete(key);
          cache.set(key, copy(saved));
          progress("complete", "Reused this exact revision from the session cache", 6);
          return saved;
        }
        if (!requested) {
          progress("pin", "Reading model details at " + revision.slice(0, 12), 1);
          response = await get(apiUrl(id, revision));
          model = response.data;
          if (!object(model) || model.id !== id || sha(model.sha) !== revision) {
            throw new Error("Pinned model metadata does not match the resolved repository revision.");
          }
          if (response.revisionHeader && sha(response.revisionHeader) !== revision) throw new Error("Pinned model metadata revision header mismatch.");
          acquisition.model.url = apiUrl(id, revision);
        }
        const input = { model, revision, acquiredAt, acquisition };
        progress("manifest", "Reading a bounded revision-pinned file manifest", 2);
        const firstTree = HUB + "/api/models/" + id.split("/").map(encodeURIComponent).join("/") + "/tree/" + revision + "?recursive=true&limit=1000";
        let treeUrl = firstTree, pages = 0, tree = [], truncated = false;
        const visited = new Set();
        try {
          while (treeUrl && pages < LIMITS.treePages && tree.length < LIMITS.files) {
            if (visited.has(treeUrl)) throw new Error("Repeated tree pagination cursor.");
            visited.add(treeUrl);
            const page = await get(treeUrl);
            if (!Array.isArray(page.data)) throw new Error("Unexpected repository tree response.");
            if (page.revisionHeader && sha(page.revisionHeader) !== revision) throw new Error("File manifest revision header mismatch.");
            const room = LIMITS.files - tree.length;
            tree.push(...page.data.slice(0, room));
            pages++;
            if (page.data.length > room) truncated = true;
            treeUrl = nextTreePage(page.link, firstTree);
            if (!treeUrl && !page.link && !page.paginationVisible) truncated = true;
          }
          truncated ||= !!treeUrl;
          acquisition.tree = { status: "available", url: firstTree, pages, truncated, revision };
          acquisition.manifestComplete = !truncated;
        } catch (error) {
          check();
          acquisition.tree = { status: "unavailable", url: firstTree, pages, truncated: true, revision, error: error.message };
        }
        if (Array.isArray(model.siblings) && model.siblings.length > LIMITS.files) acquisition.manifestComplete = false;
        const admittedPaths = new Set([...(Array.isArray(model.siblings) ? model.siblings.slice(0, LIMITS.files) : []), ...tree]
          .filter(entry => object(entry) && (!entry.type || entry.type === "file") && filePath(entry.path || entry.rfilename))
          .map(entry => entry.path || entry.rfilename));
        if (admittedPaths.size > LIMITS.files) {
          acquisition.manifestComplete = false;
          acquisition.tree.truncated = true;
          acquisition.tree.reason = "Combined sibling and tree file manifest exceeded the file-entry bound.";
        }
        input.files = mergeFiles(model.siblings, tree);
        for (const [field, filename] of Object.entries(CONFIG_FILES)) {
          check();
          if (field === "adapterConfig" && !input.files.some(file => file.path === filename)) {
            acquisition[field] = { status: "not-listed", revision };
            continue;
          }
          const url = configUrl(id, revision, filename);
          progress("configuration", "Reading " + filename + " at the same revision", 3);
          try {
            const result = await get(url, LIMITS.configBytes);
            if (!object(result.data)) throw new Error("Configuration must be a JSON object.");
            if (result.revisionHeader && sha(result.revisionHeader) !== revision) throw new Error("Configuration revision header mismatch.");
            input[field] = result.data;
            acquisition[field] = { status: "available", url, revision };
          } catch (error) {
            check();
            acquisition[field] = { status: "unavailable", url, revision, error: error.message };
          }
        }
        progress("analysis", "Reconciling metadata evidence and missing fields", 5);
        const report = options.analyze(input);
        report.sourceKind = "live";
        report.acquisition = acquisition;
        report.benchmarks = typeof options.extractBenchmarks === "function" ? options.extractBenchmarks(model) : [];
        if (!acquisition.manifestComplete) report.warnings = [...(report.warnings || []), "File manifest may be incomplete; alternative weight sets and required sidecars need review."];
        check();
        cache.set(key, copy(report));
        while (cache.size > LIMITS.cacheEntries) cache.delete(cache.keys().next().value);
        progress("complete", "Research snapshot ready at " + revision.slice(0, 12), 6);
        return report;
      } finally {
        settings.signal?.removeEventListener("abort", onAbort);
        active.delete(controller);
      }
    }
    return { acquireModel, cancelAll, clearCache: () => cache.clear(), cacheSize: () => cache.size };
  }
  return Object.freeze({ LIMITS, CONFIG_FILES, modelId, filePath, apiUrl, configUrl, nextTreePage, mergeFiles, createClient });
});
