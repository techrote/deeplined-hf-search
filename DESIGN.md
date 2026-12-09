# DESIGN — Streamlined HF Model Search

Architecture decisions, data flow, state management, and configuration reference for `streamlined-hf-model-search.html`. Kept separate from source to minimize context churn during LLM-assisted editing.

---

## Overview

Single-file, zero-dependency HTML/JS/CSS application that explores HuggingFace base models through a 4-level expandable hierarchy: **Author** (L1) → **Base Model** (L2) → **Quant Author** (L3) → **Quant** (L4). Approximately 3,200 lines of vanilla JavaScript with inline CSS. No external libraries or frameworks.

`APP_VERSION` follows the format `DATE.DAILY_COUNT` (e.g., `260530.09` = May 30, 2026, 9th change that day). This counter increments with each meaningful code change and persists as a convention going forward.

---

## Data Flow

1. **Init** (Get Results click): Resolve pipeline tags from From/To bars → fire each request independently through queue-based API manager (`_workQueue`, gated by `INFLIGHT_MAX` ≤5 concurrent + rate window ≤4 req/s) → each completion normalizes models and upserts directly into `_modelTree` via `upsertModelIntoTree` → progressive render via `_onFetchComplete`.
2. **Canonical dedup**: `recomputeCanonicalForName()` runs during upsert for L2 base models. For duplicate model names across authors, only the highest-download author copy remains canonical.
3. **Hierarchy resolution**: `resolveTrueBase()` follows `cardData.base_model` links already present in tree refs, but **stops at same-author fine-tunes** (models where `isBase()` is true) because those are treated as L2 parents in the tree. This prevents quants of `gemma-4-26B-A4B-it` from being incorrectly placed under `gemma-4-26B-A4B`. Missing parents create non-canonical hidden placeholders.
4. **Render**: `runFilterPipeline()` applies date/param/chip/text filters and parent propagation directly on tree nodes (`display`, `agg*`) → `RenderCoordinator` builds L1 rows from visible L1 nodes.
5. **L1 expand** → `loadAuthorModels()`: fetch 1000 author models → filter base models (including same-author fine-tunes) → render L2 → deepen unknown `paramB` in batches of 4 via individual model API.
6. **L2 expand** → `loadChildren()`: search HF API for children by parent ID + name → match on `cardData.base_model` or quant tags. Same-author fine-tunes at L2 only; cross-author at L3 labeled "finetune". Deduplicated via `_inflightChildren`.
7. **L3/L4**: Group children by quant author, apply quant/text filters, render sortable table. L2 text filter participates in tree-level filtering (`passesTreeNodeFilters` inside `runFilterPipeline`) and affects L1 counts; L3/L4 text filters apply at their respective render levels.

---

## State Management

- `_fetchGeneration` — Monotonically increasing counter incremented by "Get Results" and "Clear Cache". All async functions capture `const gen = _fetchGeneration` at entry and bail if stale via `isStale(gen)` — prevents stale renders without AbortController (which can't guard post-fetch side effects like cache writes).
- `_inflightChildren` — `Map<parentId, {promise, results}>` to deduplicate concurrent L3/L4 fetches; results stored directly in the entry to survive LRU cache eviction. Entries set synchronously before the first `await`; concurrent callers read results directly from the entry, bypassing evictable LRU cache.
- `_childrenDeepened` — Flag on L2 tree nodes set by `loadChildren` after a successful fetch. Used by `setupL2Events` and `refreshAllExpanded` to distinguish "never loaded" from "loaded but all children filtered out", preventing empty L3 tables when cached children fail current filters while undiscovered children on HF might pass.
- `_inflightFetches` — `Map<url, promise>` to deduplicate concurrent `fetchJson` calls before they reach the queue manager.
- `_workQueue` — Array of `{ url, resolve, reject }` work items queued by `fetchJson()`. Drained by `_dequeueNext()` gated by in-flight count and rate window.
- `_inflightCount` — Number of HTTP requests currently executing. Gated at `INFLIGHT_MAX` (5) in `_dequeueNext`.
- `_dequeueScheduled` — Boolean flag preventing duplicate `_scheduleDequeue` calls; reset when queue drains.
- `_fetchSeen`, `_fetchCompleted` — Shared progressive render state initialized by `_initFetchState()` at start of each "Get Results" cycle. Each request's completion handler increments `_fetchCompleted` and triggers re-render via `_onFetchComplete`.
- `modelRef.paramB` / `modelRef._paramSource` — Parameter count and resolution method stored directly on each tree model ref. Replaces the previous `_paramCache`/`_paramSource` parallel Maps, eliminating maintenance overhead and ~1.4MB of side-map memory.
- `_apiTimestamps` — Sliding window enforcing ≤4 req/s (1 call per 250ms, no burst). Managed inside `_dequeueNext`, not in `fetchJson`.
- `_modelTree` — Single source of truth for fetched models and hierarchy. Holds the root node plus lookup maps (`byPath`, `byModelId`).
- `sliderFrom/sliderTo` — 0..80 (0=Anytime, 1-79=14-day increments, 80=Now).
- `paramSliderFrom/paramSliderTo` — 0..220 (piecewise linear 7-segment mapping).
- `_popupTimers` — `Map<popupEl, timeoutId>` for debounced popup show/hide (150ms show, 200ms hide).

---

## Architecture Decisions

### Render Pipeline

Two-tier rendering separates progressive feedback from structural DOM rebuilds:

- **Progressive UI Layer** (`UI` object): Provides `setStatus`, `updateCellBadge`, and `queueUpdate` for immediate visual feedback without touching table structure. Batch micro-updates via rAF-gated `_pendingUpdates` queue to avoid layout thrashing.
- **Structural Renders** (`RenderCoordinator` / `RC`): Handles full table rebuilds via `requestRender()` → `_doFullRender()`. Synchronous-only, guarded by `_isRendering` re-entrancy barrier. RAF coalescing ensures at most 1 render/frame.

`_asyncDeepenPass()` runs post-render for async deepening of expanded sections outside the synchronous pipeline. `_schedulePostDeepenRender(author, gen)` triggers a structural render only when param resolution changes the set of displayed canonical L2 model IDs under the author (compares the pre/post filter sets, not just counts, to catch swap-in/swap-out scenarios where the total stays the same).

`refreshAllExpanded(force, allowAsync = true, authorFilter = null)`: The `allowAsync` parameter distinguishes user-triggered refreshes (`true`, deepens via `refreshAuthorL2Section`) from structural-pass re-renders (`false`, renders L2 from cache without deepening). When `authorFilter` is set, only that author's subtree is re-expanded via O(1) Map lookup on `_modelTree.root.children`, avoiding a full scan of all authors.

**SkipL1Sort**: `_schedulePostDeepenRender` calls `RC.requestRender(null, true)` with `skipL1Sort=true` to prevent author rows jumping during param resolution. The flag is overwritten by the last `requestRender` before rAF fires — a user action (filter change, sort click) sets it to `false`, ensuring user intent takes priority.

### Generation Counter vs AbortController

Chosen over AbortController because it guards post-fetch side effects (tree mutations, cache writes, render) not just the fetch itself. The queue manager checks generation both when dequeuing and post-fetch, rejecting stale items early. All call sites use `isStale(gen)` helper — never bare comparisons.

### Queue-Based API Request Manager

Callers push work items via `fetchJson()`; `_dequeueNext` gates on both in-flight count (`INFLIGHT_MAX=5`) and time window (1 call/250ms = 4 req/s). Failed retries don't increment API counter; only successes and permanent failures do. Retriable errors re-enqueue at tail after backoff delay to compete fairly.

### Param Resolution Pipeline

Deterministic 3-step pipeline in `tryResolveModelParam`: name regex → parent inheritance (iterative suffix strip) → child search API (`resolveParamFromChildren`). Free paths are always exhausted first; the expensive child-search path is an absolute last resort. Models resolved via child-name inference get a purple (`derived-param`) badge; parent inheritance gets a white/gray (`parent-inherit-param`) badge; child-data resolution gets a goldenrod (`child-data-param`) badge. Re-attempt suppression is stored on each model object (`model._inferredAttempted`).

`resolveParamFromChildren` uses early exit: stops after 3 non-null results agreeing on the current max (up to `DERIVED_BATCH_SIZE`=6). Once confidence is established, further fetches are wasteful. Tries `extractParamFromId` on each child's ID before making the individual API fetch — most quant names contain B/M patterns, so the individual fetch is rarely needed.

### Deepening Sequencing

`refreshAuthorL2Section` is `async` and awaits `deepenBatch` (individual API fetches for models without metadata) before running the `_derivedParamEnabled` child-search pass. This eliminates a race where both paths could set `m.paramB` concurrently with no ordering guarantees — previously parent models could inherit incorrect params from children.

### Same-Author Fine-Tunes

`isBase()` treats same-author fine-tunes as base models so they appear at L2 under their author. `loadChildren()` skips them at L3 and labels cross-author fine-tunes as "finetune". This prevents duplicate display while preserving the hierarchy.

### Two-Phase Search in loadChildren

First try model name alone (covers quant suffixes), fall back to full parent ID. `strictNameMatch` strips known quant suffixes from candidate IDs before comparing, so Qwen2.5-7B-GGUF matches a search for "Qwen2.5-7B". Same-author fine-tunes are skipped (already shown at L2). Cross-author fine-tunes without explicit base_model are included if they pass `strictNameMatch` and `isQuant`; visibility is controlled entirely by `runFilterPipeline`.

### Two-Pass Base Model Injection

Scan in-memory tree models, identify parent IDs not yet present, then fetch those parents independently through the API manager queue. Progressive re-render via `onBatch()` callback after each completion.

### Tree-Backed Memory Management

Models are stored once as `modelRef` objects in `_modelTree` nodes and indexes (`byModelId`/`byPath`). Parameter counts and resolution metadata live directly on each `modelRef` (`paramB`, `_paramSource`), so there is no separate param cache to maintain or evict.

### normalizeModel — Field Stripping

Intentionally drops: sha, siblings, config, library_name, private, and all other API fields. `pipeline_tag` is preserved as-is from the source object (with a safety backfill in `_mergeRequestResult` for edge cases where the API omits it). The HF API returns ~40 fields per model; keeping only the normalized subset materially reduces memory footprint. Add fields back only when a concrete feature requires them.

### Full=true&cardData=true on Every Fetch

The HF search API never returns safetensors/gguf metadata or cardData without `full=true`. This is the only way to get `base_model` info for hierarchy resolution. Memory-vs-API-calls tradeoff: fetching light payloads initially and lazy-loading details would multiply API calls by ~5-10x.

### Popup System

Debounced show/hide: 150ms show delay prevents flicker on accidental mouse passes; 200ms hide delay (`CONFIG.DEBOUNCE_MS`) gives enough time to move from trigger into popup content. `positionPopupCenter` runs inside the setTimeout callback (not synchronously on mouseenter) to avoid stale `getBoundingClientRect()` values during debounce. Scroll/resize listeners clear all pending timers and hide visible popups as defense against stale positioning. `_cachedWidth` stores computed width for re-show performance, invalidated in `hideAllPopups()` to prevent measurements from becoming stale after page content changes.

`.filter-popup` uses `z-index: 1000` with sticky table headers at lower z-indices (100, 90, 80, 70). `isolation` is intentionally NOT used on popups — it breaks the stacking context and causes popups to render behind sticky headers.

Popup trigger/popup IDs are generated by `makePopupTrigger(suffix, ...)` which centralizes the `/` → `__` replacement for valid HTML IDs. Returns `.wire()` for post-innerHTML setup.

### Popup Source Consistency

L2/L4 hidden count and popup hidden count must match exactly. `popupSource` passed to `renderL2` must be the same array that `totalBeforeFilter` was computed from (typically `nonQuantBase`). L2 label says "hidden by current filters" and counts models removed by ALL filters, with popup showing all hidden (no sample cap). L4 says "hidden by text filter" and counts only text-filtered models, popup capped at 200 samples. This difference is intentional: L2 filters are many and layered (sliders + chips + text), while L4 only has the text filter.

`totalBeforeFilter` for L2 is now derived from `l1Node.totalChildren` (computed during `walkFilterL1` as the count of canonical L2 models), not passed as a render parameter. The filter pipeline stores all visibility decisions statically on tree nodes (`display`, `totalChildren`, `aggMaxLastModified`, and decomposed `_filter*` booleans), so renderers read state instead of re-evaluating predicates.

**Performance-cached fields:** The filter pipeline also pre-computes expensive string operations and stores them on nodes to avoid redundant work during render:
- L2 nodes carry `_orphanQuantMethods` (set by `walkFilterL2`), read by `buildL2TableHtml` for orphan badge rendering and by `passesTreeNodeFilters` to avoid re-running regex matching.
- L4 nodes carry `_quantFilterString` (set by `walkFilterL4`), read by `renderL3` and `renderL4` instead of re-running `getQuantFilterString()` (which does regex matching + tag iteration) per child.
- L3 `count` and `totalDownloads` are always computed from the `displayedL4` array in `renderL3` (not read from `l3Node.aggCount` / `aggDownloads`) so they remain correct after dynamic child loads without requiring a full `runFilterPipeline` re-run.

**Reverse indices for O(n) ingestion:** `_modelTree` maintains one additional index beyond `byModelId`:
- `byModelName` (Map: `displayName → L2Node[]`) — used by `recomputeCanonicalForName` to find canonical dedup candidates in O(k) where k = models with that name, replacing the previous O(n) full scan over all L2 nodes.

`byModelId` itself uses lowercase keys so lookups are case-insensitive without a separate index. This is a deliberate design decision: HF IDs are case-sensitive, but derivative authors (and occasionally base model authors) use inconsistent casing for the same model, causing mismatches. Treating all IDs case-insensitively works around this common issue.

**Author matching (L1 and L3) is case-sensitive for security:** Unlike model IDs, all author names are matched with original case via direct Map lookups. This prevents impersonation attacks where a malicious actor uses a mixed-case variant of a known author name (e.g. `"qwEn"` vs `"Qwen"`) to inject their models into the legitimate author's subtree. The `authorByLower` map was removed in favor of case-sensitive `byPath` lookups.

**displayName precomputation:** `normalizeModel` computes `displayName` (`id.split('/').slice(1).join('/')`) and `displayNameLower` at ingestion time. All render and filter hot paths read these cached fields instead of repeatedly splitting and lowercasing model IDs.

`renderL3` and `renderL4` walk the tree directly via `_modelTree.byModelId.get(parentId)` → L2 → L3 → L4 iteration. No intermediate `getTreeChildren()` array allocation. L3 computes `maxLastModified` at render time from the `displayedL4` array (matching how `count` and `totalDownloads` are derived) rather than reading the stale `l3Node.aggMaxLastModified` set by `walkFilterL3`. If no displayed children have a date, it falls back to the L2 parent model's `lastModified`.

### Clear Cache + Generation Guard

Clears all caches via `resetAppState()` and increments `_fetchGeneration` to abort stale async. Unlike `applyFilters`, collapses all expanded sections (no cached data to restore from). Resets `apiCalls`, `_totalBytesReceived`, `_consecutive429s` counters together. Also resets `_dequeueScheduled` so the queue manager can resume cleanly. Rejects all queued items before truncation to prevent promise leaks.

**AbortControllers on reset:** `_inflightControllers` (Map: `url → AbortController`) tracks every active HTTP request. On Clear Cache, all controllers are aborted, rejected promises are caught by `.catch`, and `_inflightCount` decrements naturally. Previously `_inflightCount` was zeroed directly, which caused negative counts when the aborted requests later decremented in their `finally` paths, breaking the `INFLIGHT_MAX` gate.

**RAF / progressive state reset:** `RC._renderScheduled`, `RC._isRendering`, `UI._pendingUpdates`, `UI._flushScheduled`, and `_uiRafId` are all cleared so stale animation frames cannot fire on a destroyed tree.

**Popup timer cleanup:** `_popupTimers` entries are deleted after the hide timer fires, preventing detached DOM elements from leaking via strong Map references. `hideAllPopups()` clears pending timers proactively on scroll/resize.

**detailSort eviction:** `RC._state.detailSort` is capped at 100 entries (FIFO eviction in `handleSortClick`) to prevent unbounded growth during long exploration sessions.

### Forward-Reference Method Wiring

RenderCoordinator (Section 2) declares `renderL1: null`, `updateArrows: null`, etc. — assigned in Section 7 after the DOM render functions exist. This violates strict top-down dependency ordering but is a deliberate pattern for concern-based section layout in single-file apps: Section 2 owns all state management, Section 6 owns the render pipeline functions, and Section 7 bridges the two. Methods are only called after `_initApp()` completes, so the forward references are safe in practice.

### HTML Escaping — Object-Lookup Optimization

Single-pass replacement via lookup table is faster than chained `.replaceAll` calls. Used throughout for XSS-safe interpolation of model IDs and author names.

### B/M Param Extraction Sanity Guard

No real model has <1M or >2T params. The regex already has a negative lookbehind guard; this extra check catches anything that passes the regex but is still clearly wrong (e.g., 0.0005B or 5000B).

---

## UI Design

### Colour themes

Existing colour values are CSS custom properties, including inline colours in generated content. Dark preserves the original palette; Light, Midnight blue, and Forest override the same tokens, so badges, sliders, tables and popups change together. The theme selector persists an allowlisted key in `deeplined-hf-theme`; storage errors fall back to Dark on load without breaking the app. Native controls use the palette's `color-scheme`. The preference does not fetch data or change filters.

### Structured benchmark metrics

`normalizeModel` retains a compact `benchmarks` array extracted from API/card `model-index` and `eval_results` metadata. Search results use the same extractor. Non-finite/non-numeric scores are ignored, zero is preserved, duplicate representations are deduplicated, and publisher text/source URLs are escaped. Only HTTP(S) source links are enabled. No arbitrary README tables are parsed and no derivative inherits a base model's evaluation.

Comparison keys use stable serialized evaluation descriptors: format, dataset config/split/revision/arguments, task, metric config/arguments/name/type, source, and notes. Values and verification tokens/flags are excluded from the key. Different values for the same model/context are treated as unavailable for sorting, not resolved by choosing the largest. Original score units/scales are preserved.

The global metric selector is populated from loaded models (capped at 1,000 contexts). Model-level tables have a benchmark column; author aggregates deliberately do not average unrelated scores. `sortRows` computes the selected score dynamically and keeps missing/conflicting scores last in both directions. L4 projections retain benchmarks. Changing the selected metric schedules the normal render coordinator and refreshes the independent search table; fetching still uses supported Hub sort fields. Clear Cache clears benchmark choices and search rows. Table layouts allow horizontal scrolling rather than squeezing seven columns into narrow screens.

### Native Button Elements

All interactive elements (filter chips, task tags, clear buttons, popup triggers) use native `<button type="button">` rather than `<span role="button">`. Provides better screen reader announcements, default `:focus-visible` outlines, and native Enter/Space handling without JS boilerplate. CSS resets are applied for button defaults (padding, border, background).

### Zebra Striping

L1/L2/L3 rows use `row-even`/`row-odd` classes for alternating row backgrounds.

### Slider Tooltip Alignment

Date-slider From uses `align-right` (sits left of knob), To uses `align-left` (sits right of knob). Param-slider uses centered (no alignment class). Fixed per-knob alignment prevents tooltip text from overlapping when knobs are close — dynamic alignment based on position would flip them inward, merging the text. Tooltips are hidden entirely on narrow screens (≤600px CSS media query) where overlap risk is highest.

### CSS Selector Consolidation

Filter bar containers carry a `chip-group` class; selector rules use `.chip-group .filter-chip` rather than repeating selectors per filter bar location.

---

## Filter Architecture

### Optional Open LLM Leaderboard v2 import

The user-initiated importer reads the official `open-llm-leaderboard/contents` dataset's default/train export in pages of 100 through the shared fetch queue. It uses `/rows` rather than `/filter`, whose cold index can be unavailable. A typed `leaderboard` response adds the CORS-exposed X-Revision header alongside parsed JSON. Every page must expose the same 40-hex revision, stable total, sequential row indices, supported schema, and untruncated cells. Exports are bounded to 10,000 rows and published atomically only after the full scan. Failure, Stop, and generation changes cannot publish partial data. The old table remains untouched until commit.

The compact session cache stores only exact IDs, evaluation provenance/settings, and an allowlist of numeric score columns; the dataset's HTML Model column is never rendered. Flagged/invalid rows are excluded. A bounded lazy score cache derives source-qualified benchmark entries by model ID. Comparison keys include dataset revision, v2 metric, precision, weight type and chat-template setting; evaluated model SHA/run/submission details are shown in the per-model context, not used to prevent cross-model comparison. Raw and normalized metrics have distinct keys. Conflicting evaluations remain unavailable via the existing benchmarkValue rule. The published Average is imported as its own named metric, not recomputed.

No fuzzy IDs, base-model inheritance, current-revision equivalence, or persistent leaderboard storage is implied. Clear Cache stops the importer and clears both caches. UI statuses identify the historical source and coverage limits; future model loads can reuse imported data without new API requests.

### Independent bounded advanced discovery

The advanced search panel uses a separate results table and a bounded, Hub-sorted candidate query (1–500 models). It does not alter the tree or inherit its filters. Name and raw README queries are ANDed, and name matching runs before card retrieval. Standard name queries automatically seed Hub discovery from the longest literal name fragment (at least two characters) in a required term. Parsing retains literal segments, splitting at wildcard gaps and excluding negative terms; name-like Unicode letters, numbers, underscores and hyphens can form a seed. Thus `*npc*` retrieves candidates using `search=npc` before applying the exact wildcard query, rather than filtering unrelated popular models. Regex syntax is never inferred as a literal seed. Card terms are never used as name seeds, to avoid excluding models that mention a term only in their cards.

Sampling controls are in a collapsed native details element. Its optional manual name hint overrides auto discovery; candidate sort and limit retain their existing behavior. Worker initialization returns the seed after successful query validation, avoiding duplicate main-thread parsing. No viable positive name seed means a broad sample (card-only, negative-only, wildcard-only, or regex-only), explicitly described in fetching and completion statuses. Completion names the automatic/manual seed, preserves sampled-coverage warnings, and gives actionable guidance for zero matches.

Standard syntax is the default; an unchecked checkbox switches both fields to regex mode and reveals flags. Switching modes preserves input text without attempting translation. Hidden regex flags are disabled and ignored in standard mode. `parseAdvancedQuery` tokenizes optional leading +/-, double-quoted phrases, backslash escapes, and wildcards. Each standard term compiles to a separate Unicode, case-insensitive regex; all positive terms must match and all negative terms must be absent. Literal characters are regex-escaped. `?` consumes one Unicode character; `*` consumes any number, including newlines. `*{n}`, `*{min,max}`, and `*{min,}` support bounded/unbounded lengths with explicit bounds capped at 10,000. Quoted phrases retain literal spacing while allowing explicit wildcards. Malformed syntax fails during worker initialization before any network request. Negative-only queries are valid and get an explanatory preview.

`fetchResource` shares the existing queue for JSON and text responses, with typed deduplication keys. The API request and byte counters include README fetches. Cards are cached by resolve URL, using the candidate SHA when available; the cache is FIFO-bounded at 200 entries and cleared with Clear Cache. Raw cards above 1 MB are skipped and counted. Cards are plain text and match previews are escaped before insertion.

A dedicated Web Worker compiles both queries and processes one string at a time, with 300 ms per match and 3 seconds for initialization. The standard parser is serialized alongside the worker function to retain the single-file, dependency-free design. Timeout terminates the worker. Regex mode accepts only non-stateful `imsu` flags. Runs capture `_fetchGeneration` plus their own identity, checking both after every await; stop terminates the worker and prevents additional requests and stale result/cache writes. An already-started network request can finish. Explorer generation changes invalidate the scan; Clear Cache explicitly stops it. Ordinary text-filter and slider changes remain independent.

No main-thread regex fallback is used when workers are unavailable, because that would reintroduce unbounded UI stalls. Queue promise cleanup uses paired fulfillment/rejection handlers so handled HTTP failures do not leave an unhandled promise from `finally`.

Two-tier update pipeline:

- **Instant (In-memory) path**: Text inputs and sliders apply instantly via debounced callbacks (`debouncedTextFilter`, `debouncedSliderUpdate`). These re-render from in-memory state only — no API calls, no generation bump. Changes are visible immediately but reflect only already-fetched data.
- **Deferred (API-triggering) path**: From/To bar changes and special chip toggles call `markDirty()` which bumps the generation counter and triggers fresh API fetches on next "Get Results".

L2 text filter is applied globally in `passesTreeNodeFilters()` before L1 aggregation (affects L1 counts). `_l3AuthorFilter`/`_l4ModelFilter` apply only at their respective render levels.

---

## Configuration Reference

| Key | Value | Rationale |
|-----|-------|-----------|
| `RATE_LIMIT` | 250ms | 4 req/s minimum gap; prevents HF rate limiting |
| `INFLIGHT_MAX` | 5 | Browser per-origin limit is ~6; leaves headroom for favicon etc. |
| `ALL_FETCHED_MAX` | 16384 | Memory cap, trimmed by lastModified descending |
| `AUTHOR_LIMIT` | 1000 | Max models fetched per author API call |
| `DERIVED_BATCH_SIZE` | 6 | Max children searched in `resolveParamFromChildren` (early exits at 3 agreeing) |
| `DEBOUNCE_MS` | 200 | Popup hide delay; gives time to move cursor from trigger into popup content |
| `POPUP_MAX_SAMPLES_L4` | 200 | L4 hidden models preview cap; L2 shows all with no cap |

---

## Rejected Approaches

- **Queue microtask starvation**: Guard flag (`_dequeueScheduled`) prevents timer stacking; rate limiter enforces 250ms minimum gap. Switching to `queueMicrotask` would block paint opportunities and compound delays.
- **L2/L3/L4 render deduplication**: Level-specific differences (badges, popups, expansion/collapse cascade, data flow) require ~10+ callback parameters in a generic helper — reduces readability more than duplication costs.
- **JSDoc annotations**: Adds bulk to a single-file app with existing design notes and self-documenting naming conventions. No runtime benefit.
- **IntersectionObserver lazy loading**: High complexity for marginal UX gain. Click-to-expand model works well; pre-fetching wastes API calls on models users never expand.

---

## Optional network transport

The app retains its single-file direct-Hub behaviour by default. Its
optional API Connection panel selects a gateway origin, stored locally when
browser storage is available. The existing fetchJson queue resolves the
selected transport before deduplicating requests. Switching sources resets
cached results and aborts in-flight work.

The gateway (gateway/src/worker.mjs) is a separate read-only Worker with a
fixed Hugging Face upstream and a narrow metadata route allowlist. It
validates paths and query parameters, bounds response sizes, and does not
follow upstream redirects. Its CORS allowlist is not authentication.

Browser connection tests use the Hub listing endpoint or the gateway
/health endpoint, without altering system network configuration.

Design and usage: docs/metadata-transport.md and gateway/README.md.

---

## API-first Model Inspector

Model inspection is deliberately separate from the search-tree normalization:
the existing normalizeModel function retains its compact search data. The
inspector fetches full structured metadata on demand from the existing fetchJson
queue, preserving request pacing and Direct/Gateway selection.

Each L2 and L4 row has an Inspect button. A manual exact model-ID field
supports investigation beyond the displayed top-N results. The native dialog
renders API data as text nodes, without evaluating HTML from model cards.
If the detail path fails, exact matching on the listing API can provide
partial metadata; failure to obtain the optional tree leaves siblings intact.

File paths must be taken from actual API results. Download links use
/resolve/{revision}/{filename}?download=true on the original host.
A SHA from the API pins the revision, with explicit main fallback if absent.
No downloads are performed by JavaScript. Render and copy limits prevent
oversized pages and clipboard payloads. Inspector serial and fetch-generation
guards suppress stale results when users change sources or close the dialog.

See docs/api-model-inspector.md for full contracts and acceptance checks.

---

## README, File Delivery and Extended Author Sorting (v261023.03)

- Plain text README responses are fetched through the existing request manager,
  preserving source selection, queue throttling and generation cancellation.
  README reads have a 1 MiB streaming cap, a shorter timeout and no retries.
  First attempt /raw/{revision}/README.md, then /resolve/{revision}/README.md.
- The inspector renders a safe Markdown subset using DOM text nodes/elements,
  never evaluates repository HTML, and provides the original bounded Markdown
  separately. README unavailability does not block structured metadata/files.
- The standard /resolve/{revision}/{path}?download=true links remain available.
  They are valid Hub file URLs, but browser navigation may be restricted even
  when metadata fetches work. A user-initiated File System Access API path
  streams a GET response directly to a selected file in supported browsers;
  no full-model response buffering or local service is involved. Cancellation
  aborts the request and discards the incomplete output.
- An optional HEAD request follows the file delivery redirect, revealing a
  short-lived CDN URL only if CORS permits it. Network/CORS rejection is
  reported without claiming a successful download. No CDN addresses persist.
- The main author table now exposes derivative count and last updated date.
  Its sort selector additionally offers name, totals, recency, derivative count,
  and average base-model downloads/likes, each in both directions. Derived
  metrics use admitted/visible canonical bases and visible derivatives,
  respecting existing date, task, quantization and text filters.
- Sorting remains local, deterministic, and is mediated by RenderCoordinator
  to preserve its expansion/rerender lifecycle.

Leaderboard imports contact datasets-server.huggingface.co directly even when the optional model-metadata gateway is selected; the gateway allowlist is not expanded. README scans now share master's bounded plain-text reader. Theme tokens also cover the integrated API connection and model-inspector controls.

Leaderboard pages are paced at one per second in addition to shared queue throttling. Queue items retain their retry count and original generation across backoff; retries cannot reset indefinitely or revive stale source requests.


## Model intelligence workstation 002

The application remains a single distributable HTML file. Five UMD/browser-compatible research modules and a plain shared-queue implementation live in `src/`, with reproducible inputs in `fixtures/`. A deterministic builder replaces marked inline blocks and computes a SHA-256 digest over the normalized application template and all runtime inputs. A separate packaging step requires committed source, stamps the exact Git commit, and hashes evaluator files. This avoids circular self-hashing while connecting exported dossiers to a reviewable source tree.

The research workspace is independent of the canonical discovery tree. It stores bounded, revision-specific snapshots and explicit local notes, and reaches the discovery UI through a bridge. Capture-phase research actions do not trigger row expansion. Existing tree aggregation and rendering remain authoritative for discovery. Observed snapshots may show metadata/file differences, but do not establish commit ancestry.

Live acquisition resolves exact model identity and SHA, rereads details at that revision, and requests only allowlisted JSON configuration and bounded file-tree metadata. All requests use the existing shared limiter. Cancellable consumers receive independent queue keys; the timeout includes body reads. Retry timers and controllers remain tracked until cleanup, preventing cancelled work from reappearing. Dispatch schedules another rate-gated dequeue when work remains so the five-request concurrency allowance is usable without exceeding one dispatch per 250 ms.

A manifest can be incomplete because of missing/hidden pagination, request failure, unsafe cursor, conflicting revision headers, page cap or combined file cap. These states survive normalization and exports. Model weights are never fetched automatically. Explicit inspector actions retain incremental streaming and cancellation.

Metadata intelligence and hardware analysis are pure functions. They distinguish reported values, inference, conflicts and missing evidence. Quantized alternatives, adapter scope and total versus active expert parameters cannot silently become whole-model resident memory. Conventional KV arithmetic requires enough architecture geometry; unknown cache layouts remain unknown. Runtime capability findings are independent from capacity arithmetic.

Local imports preserve user research without inheriting acquisition trust. Imports are bounded, reject hostile structures, and require reacquisition before actionable pinned links. Benchmark comparison retains exact evaluation context and evaluated revision claims, never a synthetic cross-context score. The UI uses text nodes and safe DOM construction for untrusted content.
