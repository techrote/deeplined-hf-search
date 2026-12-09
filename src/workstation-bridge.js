let _researchClient = null;
let _researchWorkspace = null;

function cancelResearchAcquisitions() {
  if (_researchWorkspace) _researchWorkspace.cancel("Acquisition cancelled because the discovery generation or API source changed.");
  if (_researchClient) _researchClient.cancelAll();
}

function researchObservedRevisions(id) {
  if (!_researchWorkspace) return [];
  const records = _researchWorkspace.getState().collections.flatMap(collection => collection.entries);
  return records.filter(record => record.report.id === id && record.report.revision && record.sourceKind !== "fixture")
    .map(record => ({ revision: record.report.revision, acquiredAt: record.report.acquiredAt, source: "local saved snapshot" }))
    .slice(-99);
}

function setupResearchWorkstation() {
  const root = document.getElementById("research-workstation");
  if (!root || !globalThis.DeeplinedResearch || !globalThis.DeeplinedIntelligence) return;
  _researchClient = DeeplinedAcquisition.createClient({
    request: fetchResearchMetadata,
    analyze: input => {
      input.acquisition.observedRevisions = researchObservedRevisions(input.model.id);
      return DeeplinedIntelligence.analyzeModel(input);
    },
    getGeneration: () => _fetchGeneration,
    extractBenchmarks
  });
  _researchWorkspace = DeeplinedResearch.mount(root, {
    intelligence: DeeplinedIntelligence,
    deployment: DeeplinedDeployment,
    acquireModel: async (id, settings = {}) => {
      const report = await _researchClient.acquireModel(id, {
        ...settings,
        onProgress: event => settings.onProgress?.({ ...event, message: event.detail })
      });
      const imported = leaderboardBenchmarks(report.id);
      const scores = [...(report.benchmarks || []), ...imported];
      report.benchmarks = [...new Map(scores.map(score => [stableBenchmarkJSON({
        key: score.key, value: score.value, context: score.context, sourceURL: score.sourceURL
      }), score])).values()].slice(0, 1000);
      if (scores.length > 1000) report.warnings.push("Benchmark display was bounded to 1,000 records.");
      return report;
    },
    inspectModel: (id, options) => openModelInspector(id, options),
    getBuildInfo: () => ({ ...WORKSTATION_BUILD, version: APP_VERSION }),
    getFixtures: () => DEEPLINED_FIXTURES.fixtures.map(fixture => {
      const report = DeeplinedIntelligence.analyzeModel(fixture.input);
      report.sourceKind = "fixture";
      report.benchmarks = [];
      return report;
    }),
    showDiscovery: () => {
      document.getElementById("discovery-tools").open = true;
      document.getElementById("regex-search").scrollIntoView({ block: "start", behavior: "auto" });
      document.getElementById("regex-name").focus();
    }
  });
  const researchAction = event => {
    const button = event.target.closest("button[data-research-model]");
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    _researchWorkspace.focus();
    _researchWorkspace.acquire(button.dataset.researchModel);
  };
  document.getElementById("main-table").addEventListener("click", researchAction, true);
  document.getElementById("regex-results").addEventListener("click", researchAction, true);
  document.getElementById("inspector-research").addEventListener("click", () => {
    const id = _inspectorState.id, revision = _inspectorState.revision;
    if (!id) return;
    document.getElementById("model-inspector").close();
    _researchWorkspace.focus();
    _researchWorkspace.acquire(id, revision !== "main" ? { revision } : {});
  });
  globalThis.DeeplinedWorkstation = _researchWorkspace;
}

