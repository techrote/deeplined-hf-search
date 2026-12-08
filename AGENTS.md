# AGENTS.md — Streamlined HF Model Search

## Project Overview

Single-file, zero-dependency HTML/JS app that explores HuggingFace base models in a 4-level hierarchy (Author → Base Model → Quant Author → Quant). The standalone delivery lives in `streamlined-hf-model-search.html`; research modules in `src/` are deterministically embedded by `scripts/build-workstation.cjs`.

## Editing AGENTS.md

When modifying this file, write the new content to a temporary file (e.g. `AGENTS.md.new`) and only copy it back to `AGENTS.md` when all edits are done. This minimizes LLM context churn from many small sequential edits against the same file.

## Documentation Files

Read `DESIGN.md` before making changes that touch: popup behavior, CONFIG values, queue/rate-limiting logic, generation guards, render pipeline, data flow, state management, or filtering/injection logic. It contains architecture decisions and design rationale that explain *why* things work the way they do — preventing you from "fixing" intentional design choices (e.g., rejecting `queueMicrotask` for the queue scheduler, keeping L2/L3/L4 render functions separate). When your change introduces a new design decision or resolves a code review finding, append an entry to `CHANGELOG.md` rather than adding inline comments to the source.

## Conventions

- **No external dependencies** — everything inline.
- **Indent**: 2 spaces.
- **Event delegation**: One listener per container after `innerHTML` injection (`_delegatedL2`/`_delegatedL3`/`_delegatedL4` flag); state stored in `_lXState` on the container. Toggle `<button type="button">` for native keyboard Enter/Space handling.
- **ID scheme**: `t{level}-{idx}` (toggles), `d{level}-{idx}` (detail rows), `i{level}-{idx}` (inner containers).
- **Level discrimination**: `<th>` elements carry `data-level="2|3|4"` so sort handlers reject events from nested levels even after `innerHTML` detaches the target from the DOM.
- **Generation guard**: All async functions that mutate shared state capture `const gen = _fetchGeneration` at entry and check `if (isStale(gen)) return;` before any side-effect. The queue manager checks generation both at dequeue time and post-fetch. See DESIGN.md "Architecture Decisions" for rationale.
- **CSS.escape**: Any query selector interpolating user-controlled strings (author names, model IDs) must use `CSS.escape()` to prevent broken queries or injection.
- **Two-tier rendering**: `UI` object handles progressive feedback (status bar, cell badges) via `setStatus`/`queueUpdate` — never touches table structure. `RenderCoordinator` (`RC`) handles structural renders (table rebuilds) via `requestRender`/`_doFullRender` — synchronous only, guarded by `_isRendering`. Async deepening runs in a separate `_asyncDeepenPass` pass after the sync render completes.
- **No structural renders from resolution paths**: `tryResolveModelParam`, `deepenBatch`, and the inline derive loop update state/caches only, queue progressive badge updates via `UI.queueUpdate()`, and schedule structural renders via `_schedulePostDeepenRender` only when filter boundaries are crossed.
- **`refreshAllExpanded(force, allowAsync = true, authorFilter = null)`**: The `allowAsync` parameter distinguishes structural-pass re-renders (`false`, no deepening) from user-triggered refreshes (`true`, deepens via `refreshAuthorL2Section`). When `authorFilter` is set, only that author's subtree is re-expanded via O(1) Map lookup, avoiding a full scan.

## Optional API transport

The HTML application must keep direct model discovery as the default.
Optional gateway routing belongs in resolveHubApiUrl, called by fetchJson
before queueing and deduplication. The source switch must clear old results,
abort in-flight requests, and preserve existing generation checks.

gateway/src/worker.mjs is a narrowly scoped metadata service. Keep the
upstream fixed and routes read-only; refuse arbitrary URLs, weight files
and redirects. Update the gateway tests whenever an endpoint is added.

Run node --test tests/network-transport-test.cjs tests/gateway-test.mjs
when changing transport behaviour. The overall design is described in
docs/metadata-transport.md.

## API-first model inspector

The inspector is an on-demand feature. Keep normalizeModel lean and preserve
the existing search tree and event delegation. Retrieve model detail through
fetchJson so the selected API transport and rate limiter remain authoritative.
Only construct download URLs from validated model IDs, repository filenames
and an API-qualified SHA (falling back to a clearly labelled main revision).

Never render model-card API text as unsanitized HTML. Avoid dependencies and
keep the standalone HTML application functional without auxiliary services.
Use a capture-phase handler for Inspect buttons so table-row expansion is not
triggered. Preserve stale-request protection when changing API sources.

See docs/api-model-inspector.md for design and:
node --test tests/model-inspector-test.cjs for focused coverage.

## README, streaming file save and author sorting

README is untrusted Markdown. Render with safe DOM construction only;
never insert raw model-card content into innerHTML. Keep fetchText on the
existing queued transport and enforce the bounded plain-text response limit.
A failed README request must not hide structured metadata or file links.

File download links must originate from validated repository paths and
revisions. The optional browser stream path must be explicitly user-initiated,
use an incremental reader/writer instead of buffering large weight files,
support cancellation, and report network and CORS failures accurately.
No system-level network changes or unaudited file hosts.

The expanded L1 sorts must derive from visible and canonical tree data.
Do not change existing aggregate downloads/likes semantics; compute new
derivative/average/latest metrics separately. New sort choices must stay
in sync with header arrows and RenderCoordinator.

Focused tests: node --test tests/model-inspector-test.cjs.
See docs/api-model-inspector.md for feature limits.

## Testing

Open in browser, validate:
1. L1 loads with authors and counts after "Get Results"
2. From/To filter bars change activated pipeline tags
3. Author → L2, base model → L3, quant author → L4 all expand correctly
4. Quant filter chips update all expanded sections
5. Column headers toggle sort direction
6. Links open in new tabs
7. Date/param sliders re-render L1 + all open L2 sections
8. Unknown params in L2 Params column fetch in batches of 4 with loading indicator
9. API call counter ≤4 req/s (1 call per 250ms window)
10. L4 sort by Model ID doesn't collapse L4 content
11. Missing B/M suffix models (e.g. `Qwen/Qwen3-Coder-Next-GGUF`) inherit parent params after deepening
12. Same-author quants appear at L2 under their author (not silently suppressed)
13. Rapid double-clicks don't produce stale renders or duplicate API calls
14. Hidden Models Preview popups: appear at L2/L4 on hover, center over trigger with boundary clamping, stay visible when moving mouse into popup, links clickable
15. Popup hidden count matches L2/L4 trigger count exactly; L2 popup shows all hidden models (no sample cap)
16. Popup sortable columns: click any header to sort, ▲/▼ arrows indicate sort direction
17. "Hide Missing Params" chip hides param-less models from L1/L2
18. API counter flashes amber on 3+ consecutive 429s
19. Clear Cache clears everything, preserves filter/slider state
20. `_fetchSeen` is reinitialized each generation and deduplicates model IDs during ingestion
21. Progressive rendering: status line shows `Fetching models… (N/M)` as each request completes; L1 updates incrementally during fetch
22. Param badge updates progressively as deepening resolves each model (no full table re-render per resolution)
23. Burst fetch completions remain stable via render coalescing and `_isRendering` guard (no re-entrant structural renders)
24. Tree-only path remains intact (no `_modelDb`, `buildTreePass1`, `buildTreePass2`, or `rebuildTree` references)
25. Param badge emdash color persists across chip toggles: after Infer Missing Params fails on a model, disabling the chip and re-opening the L2 author still shows a red emdash (not orange)

## Standalone Validation Tests

The tree construction, filter pipeline, and sync rendering logic can be tested standalone by extracting the code section between `const _modelTree = {` and `Sort Utilities` from `streamlined-hf-model-search.html`, converting `const`/`let` to `var`, and running under Node.js. Fixed at `tests/phase5-test.js`. Run with `node tests/phase5-test.js`.

**Critical mocks**: `activeTaskFilters` must be populated with test pipeline tags (e.g. `'text-generation'`) before calling `passesTreeNodeFilters`, or the `tag && !activeTaskFilters.has(tag)` check rejects all models. Runtime overrides (assignments like `matchesTaskFilter = function(t){return true;}`) must come *after* the extracted code block to shadow hoisted function declarations.

## Debug Scripts

`tests/default_model_debug_pull.js` — Standalone Node.js utility that simulates the app's full pipeline (initial pulls → dedicated child search → filter pipeline → L3 render grouping) for a specific base model. Useful for investigating why a model shows zero or fewer L3 children than expected.

Usage:
```
node tests/default_model_debug_pull.js <author/model-name> [pipeline-tag]
```

## Common Pitfalls

- **Data attribute names**: `data-l3-model-idx` ≠ `data-l3-model`. Always verify matching.
- **ID collisions**: L3/L4 IDs include all parent indices (`d3-{l2}-{model}-{g}`).
- **Filter refresh**: `refreshAllExpanded` walks `_modelTree.root.children` and checks `l1Node.expanded` flags (the `expandedSections` Set is only for persistence across renders). Must cascade-delete descendant `expanded` flags on parent collapse to avoid re-rendering orphaned sections.
- **In-flight children dedup keys**: `children-{parentId}` uses the full model ID (e.g., `Qwen/Qwen2.5-7B`).
- **Author name stripping**: L2 displays `m.id.split("/").slice(1).join("/")` to avoid repeating the author.
- **L1 sort selector**: Uses `#main-table > thead > tr > th` to avoid L2/L3 nested `<th>` triggering. Do NOT delegate to `#main-table thead`.
- **Param deepening**: Only fires for the single expanded author, in batches of 4, and only for models passing current date/param filters.
- **Search endpoint limitations**: Search API (`/api/models?search=...`) never returns `safetensors` or `config` data even with `full=true`. Individual model API does — hence deepening for models without B/M suffix.
- **Detached event target**: Capture `const inner = e.target.closest(".detail-inner")` in a variable before any `innerHTML` replacement (which detaches the target, making `closest()` return null). The `data-level` attribute on `<th>` provides a secondary guard.
- **Progressive vs Structural separation**: Never call `UI.setStatus` or `UI.queueUpdate` from inside `_doFullRender` (structural path). Never call `RC.requestRender` from inside progressive update handlers. Resolution functions (`tryResolveModelParam`, `deepenBatch`) must only update state/caches and queue progressive feedback — no direct structural renders.
- **`_schedulePostDeepenRender` tracking**: After param resolution, it captures the pre-resolution set of displayed canonical L2 model IDs, re-runs `walkFilterL1`, then compares counts and (if counts match) membership. A structural render is triggered only when the displayed set changes. If no boundary was crossed, progressive badge updates are sufficient.
- **`_deepeningAuthors` guard**: Prevents concurrent `refreshAuthorL2Section` invocations for the same author. Set is added-to at entry, removed in `finally` block.
- **Generation guards**: Use `isStale(gen)` instead of inline `gen !== _fetchGeneration`. All call sites use this helper — don't introduce bare comparisons.
- **Popup wiring**: Always use `makePopupTrigger(suffix, label, makeContent)` for hidden-models popup triggers. It centralizes ID sanitization (`/` → `__`) and returns `.wire()` for post-innerHTML setup. Never construct `<button id="fp-trigger-...">` inline.
- **Tree-only source of truth**: Do not reintroduce `_modelDb`/rebuild-based architecture. All reads/writes should use tree helpers and incremental upsert paths.


## Model intelligence workstation

Keep the single-file, zero-dependency delivery. Edit research modules under `src/` and run `node scripts/build-workstation.cjs`; do not hand-edit generated blocks. `--check` must pass before packaging or review. The evaluator package must be built from committed source and carry its exact commit and source digest.

Treat model metadata, notes, fixtures and imports as untrusted data. Render them with safe DOM operations. Preserve unknown values as null, provenance and revision scope, alternative weight groups, and explicit synthetic-fixture markers. Do not infer whole-model parameter totals from names, packed tensor counts, active expert counts or adapter parameters.

Metadata acquisition stays on the shared limiter and uses qualified full-SHA revisions for related sources. Preserve scoped cancellation, byte/page/file caps, same-route pagination and generation guards. An incomplete response must never become a complete manifest.

Keep memory budget status separate from runtime compatibility. Report actual per-device capacities, assumptions and missing geometry; do not estimate throughput or claim execution from a capacity calculation. Keep benchmark contexts distinct, conflicting values unresolved and evaluated revisions explicit. Never use fixtures as live sources or imported claims as acquisition-qualified downloads.

Focused checks are `tests/intelligence-test.cjs`, `tests/deployment-test.cjs`, `tests/acquisition-test.cjs`, `tests/queued-transport-test.cjs`, and `tests/research-workspace-test.cjs`. The browser workflow tests the packaged standalone evaluator. Preserve the existing tree, search, inspector, Markdown and streaming checks.
