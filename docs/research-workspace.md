# Model research workstation

The workstation keeps revision-specific model evidence next to explicit deployment assumptions. It is part of the standalone HTML application: no account, application server, external UI library, model execution, or automatic weight transfer is required.

## Research workflow

Enter an exact Hugging Face `owner/model-name` and choose **Acquire metadata**. An optional 40-character commit SHA requests that immutable revision. Acquisition uses the application's existing shared transport and rate limiter. **Cancel** stops this research request; completed snapshots remain in the collection. Changing collections or starting a replacement acquisition cannot allow an older request to publish into the new view.

The acquisition bridge returns a metadata intelligence report. Each snapshot preserves the exact case-sensitive model ID and canonical lowercase revision SHA. A revision-less observation remains explicitly unresolved. Different revisions of the same repository coexist. Refreshing an existing snapshot updates evidence while retaining its local notes, tags, and selected weight variant.

**Discover models** returns to the original advanced search. Its bounded name/card search, hierarchy, controls and historical benchmark importer remain separate. Models can be added to research from their search result or inspector. Research filters apply to the local collection only; they do not imply a full-Hub index.

## Collections and evidence

The Collection view supports text and quoted-phrase matching across IDs, notes, tags, architecture and license metadata. A leading minus excludes a term. Additional controls filter architecture, weight format, tag, pinned/unresolved revision, acquisition/import/fixture source, evidence gaps or conflicts, license text, and parameter count.

Unknown parameter counts do not pass a numerical minimum or maximum. Count filters retain stored tensor-element proxies, and primary summaries identify them as proxies; they are not verified unique or trainable parameter counts. The count basis and source remain visible in snapshot detail, comparison tables and dossiers. Explicitly reported counts stay distinct from proxies and unknown bases. For older snapshots, a `model-api.safetensors` source is conservatively treated as a stored-tensor proxy. Evidence coverage describes the fraction of tracked fields with information, rather than a probability that model claims are correct. Field provenance, missing evidence, conflicts, explicitly declared parents, and observed revisions remain available alongside the compact summary.

Notes and tags stay in the browser. Local storage failures retain the current session and identify **Backup all** as the recovery path. An unreadable original stored workspace is protected from automatic overwrite; the session can still acquire, compare and export. The app bounds collection count to 16, total snapshots to 128, comparison columns to 8, notes to 8,000 characters, tags to 16, imported files to 4 MiB and persisted JSON to 3 MiB.

Accepted workspaces are also bounded in aggregate: at most 3.75 MiB of compact UTF-8 JSON, 120,000 JSON values and the same nesting/string/list limits used by imports. Admission checks both the current representation and its canonical fresh-import representation, including imported provenance and generated collection identifiers. Additions, refreshes, imports, note edits and scenario changes advance an accepted-state checkpoint only after this preflight. A rejected change restores the prior accepted state and its displayed values before any storage write; no accepted reports or notes are removed to make room. States between the 3 MiB persistence limit and the 3.75 MiB session limit remain explicitly session-only and can still be backed up. Initialization of restored storage, including hardware/options defaults, also passes admission inside the protected-storage recovery boundary.

**Research fixtures** creates a clearly named synthetic collection. Every fixture is marked in the model header and exports. Deterministic fixture revisions identify examples, not real Hub commits. Live inspector actions and file links are disabled for fixtures. They are a way to explore incomplete metadata, alternative weight sets, attention layouts, uncertain context limits and revision changes without contacting the Hub. They contain no invented real-model benchmark scores.

## Comparisons and revision observations

Select two to eight snapshots to compare architecture, parameter counts with their source and basis, active-parameter metadata, declared context, tokenizer, chat template presence, weight families, license claims, evidence coverage and the current memory scenario. Missing values remain unknown. CSV exports use `parameterCount`, `parameterCountBasis`, `parameterCountIsProxy` and `parameterCountSource`; JSON retains the original metadata report including `parameters.total` and its qualification.

When the selection includes multiple revisions of the same exact repository, **Observed revision changes** compares reported fields and repository manifests using the intelligence module. It shows added and removed paths, changed sizes and changed content hashes when observed. The comparison direction follows the selection order. It does not establish commit ancestry, chronology of training, or a complete repository history. Partial manifests may make files appear added or removed; equal file sizes do not establish equal file contents.

## Benchmark context explorer

The workstation only consumes structured benchmark records supplied by the existing extractor. It does not scrape arbitrary tables in model-card prose, compute a synthetic overall score, infer missing results, or inherit results from a base model.

Context groups are derived from the complete supplied context descriptor, not a user-supplied display label or opaque key. Dataset split/revision, metric setup, task, source, precision, scale, and other supplied fields stay separate. Historical Open LLM Leaderboard contexts exclude only known per-model run identity fields when grouping, while retaining dataset revision, precision, weight type, template setting and metric scale. Per-model evaluated revisions remain visible.

Different values for the same snapshot and context are conflicting evidence, not an opportunity to select the best score. Zero scores remain zero. An acquisition SHA is never represented as an evaluated-model SHA. A historical evaluated revision that differs from the snapshot is marked accordingly.

Matching descriptors do not establish a sufficiently specified evaluation. The UI explicitly identifies tracked omissions such as dataset split/revision, precision, harness/version, prompt setup and few-shot settings. The explorer presents reported values and source evidence without an aggregate ranking.

## Deployment scenarios

The Deployment view calls `DeeplinedDeployment.analyzeDeployment` with the selected report, selected artifact variant, current hardware profile and the visible estimator inputs. It never substitutes zero for an unavailable component.

Controls include RAM, system reserve, VRAM per independent device, device count, GPU reserve, runtime, context per sequence, concurrent sequences, weight representation, KV precision, offloading fraction, KV placement, allocation mode, fixed and proportional runtime overhead, quantization overhead, and a retained host copy. The preset profiles are supplied by the deployment module.

The memory display separates weights, KV cache, runtime allowance and reserves. Each physical device receives its own capacity row; multi-device memory is not presented as one contiguous allocation. Runtime compatibility appears separately from arithmetic capacity. A calculation that falls within the assumed budget does not establish that a model can load, execute correctly, or achieve a particular speed.

The context sensitivity table recalculates a single selected snapshot at several context lengths. Values above its declared metadata limit remain explicitly hypothetical. Changing the nominal precision models a hypothetical representation and does not convert the source files or prove that such a quantization exists.

**Compare hardware profiles** holds model/context/representation inputs constant while showing each preset's capacity constraints and independent runtime result. GPU profiles retain the current offload/allocation choice; CPU profiles use CPU weights and KV placement. Per-profile OS, device count and reserves remain explicit. Target OS and interconnect assumptions can also be edited in the current scenario, without changing anything on the host computer.

## File plans and streaming

The File plans view chooses one weight variant at a time. Its artifact sizes do not sum alternative quantizations. Known companion configuration/tokenizer files can be included, but the plan does not claim that those files constitute a complete runtime installation.

Every actionable link is built from a validated exact repository ID, an immutable 40-character revision and a validated repository path. Path components are individually encoded. Mutable or missing revisions and synthetic fixtures produce no actionable links. Imported revision claims require successful source reacquisition before file links are qualified. Unverified variant completeness, partial manifests, unknown sizes, adapter/auxiliary roles and imported metadata remain visible in the plan.

Aggregate variant bytes are checked against retained manifest members. Missing, invalid or duplicate members and contradictory sizes invalidate completeness and aggregate-size qualification; they cannot turn a large model into an artificially small deployment estimate. Selected safetensors or PyTorch shard families include only an index with the same directory and basename family: for example, `model-F16-00001-of-00002.safetensors` can add `model-F16.safetensors.index.json`, never a neighboring `model-Q4.safetensors.index.json`. This association comes from filenames; it does not verify an index weight map. Missing matching indexes and unclassified multi-file weight names produce an explicit warning that the plan may be incomplete. Adapter plans include their matching adapter configuration and retain the requirement for any additional base model.

The JSON download plan contains selected paths, known bytes, unknown-size count, revision, provenance, completeness and direct pinned URLs where permitted. Exporting a plan does not download model bytes. **Open streaming inspector** delegates to the existing revision-aware model inspector, which retains its explicit user-initiated streaming path and cancellation. Browser support, access controls and CORS remain independent of the generated URL's syntax.

## Dossiers and imports

Comparison dossiers are available as JSON, Markdown and CSV. JSON retains complete reports, per-snapshot notes and selected variants, hardware/options, computed analysis, observed revision comparisons, benchmark context groups, and build identity. Markdown carries the comparison, evidence trail, assumptions and separated benchmark contexts. CSV is a compact comparison table with source revisions and budget columns; JSON is the format for complete reproducibility.

**Backup all** exports compact JSON directly from the accepted checkpoint. Its complete data stays below the 4 MiB import cap and satisfies the import complexity limits; formatting whitespace cannot make a valid backup too large to read back. JSON comparison dossiers are also compact and checked against the bounded import envelope. If duplicated benchmark evidence or computed analysis makes a dossier too large or complex, the export is explicitly rejected; select fewer snapshots or use **Backup all**, which remains independent of dossier construction. Neither path silently truncates retained evidence.

All text in the browser is inserted using DOM text content or text nodes. Imported data is JSON only, bounded by file size, nesting and list limits. Prototype-sensitive keys and non-finite numbers are rejected. Markdown export escapes user markup and table syntax. Spreadsheet exports quote every field and neutralize formula prefixes, including leading whitespace/control-character cases.

Imports add new collections while retaining existing research and need sufficient aggregate capacity. A fresh app reuses only its pristine empty default collection, so a full 16-collection backup restores as 16 collections. A fresh full-workspace recovery also restores its recorded hardware and scenario options. Named, previously used or nonempty workspaces retain their collections and current settings. Imported claims are marked unverified, and synthetic provenance survives the round trip. Review local notes before sharing a dossier.

## Integration contract

The module is dependency-free UMD: `DeeplinedResearch` in the browser and `module.exports` in Node. It performs no DOM work until `mount` is called.

```js
const controller = DeeplinedResearch.mount(container, {
  acquireModel: async (id, { signal, onProgress, revision }) => report,
  inspectModel: (id, { revision }) => openRevisionAwareInspector(id, revision),
  getFixtures: () => analyzedSyntheticReports,
  getBuildInfo: () => ({ version, sourceCommit, sourceDigest, baseCommit, buildKind }),
  showDiscovery: () => focusExistingDiscovery(),
  intelligence: DeeplinedIntelligence,
  deployment: DeeplinedDeployment
});
```

The acquisition bridge must return the requested exact ID and requested revision when supplied. The UI verifies both before accepting the report. A current report may carry `benchmarks`, `license`, and `sourceKind`. Fixtures must be explicitly marked; the intelligence fixture contract also suppresses real-source pin qualification.

The returned controller exposes `addReport`, `acquire`, `cancel`, `importText`, `getState`, `focus`, `showTab` and `destroy`. `getState` returns a defensive copy. `destroy` aborts outstanding research and removes the mounted DOM. The parent remains responsible for source-generation guards, bounded metadata acquisition, transport selection, inspector streaming and standalone source bundling.

## Reproducible validation

```sh
node --test tests/research-workspace-test.cjs
BROWSER=chromium node tests/browser-workstation.cjs
BROWSER=firefox node tests/browser-workstation.cjs
```

The browser script uses Playwright and a local loopback server for the actual standalone HTML. It rejects external requests during fixture testing. It checks mounting, offline fixtures, notes/storage, literal untrusted markup, comparison exports, hardware scenarios, independent Tesla devices, CPU-only placement, fixture download suppression, import, revision comparisons, mobile layout, cancellation/replacement races, uppercase SHA canonicalization and identity/revision mismatch rejection.

`APP_HTML` can point to a specific evaluator. `RESEARCH_BROWSER_ARTIFACT_DIR` selects the screenshot/result directory. `CHROMIUM_EXECUTABLE_PATH` can select a locally installed Chromium; the default uses Playwright's matching browser. `CI_SCREENSHOT_PREVIEW=1` emits two Chromium screenshots to CI logs for inspection when direct artifact access is unavailable. This switch does not change application behavior.

Browser execution results belong to their tested source and environment. Passing arithmetic fixtures and UI tests does not qualify an actual model/runtime/hardware deployment.
