# Offline replay of observed metadata

The synthetic fixture bundle exercises difficult metadata cases without making claims about public models. Captured live artifacts serve a different purpose: they preserve the exact input given to the analyzer and the report produced by a recorded source checkout.

Run the replay utility to recompute metadata interpretation **without network access**:

~~~sh
node scripts/replay-metadata.cjs artifacts/live-metadata
node scripts/replay-metadata.cjs --json artifacts/live-metadata/Qwen--Qwen2.5-0.5B-Instruct.json
~~~

Directory mode reads top-level JSON artifacts and excludes the acquisition job's summary.json. It does not recursively traverse other directories. Invalid artifact JSON fails the invocation; a directory containing no artifacts is an error. The utility does not download weights, execute model code, resolve a new Hub revision, or rewrite the captured files.

## Captured artifact contract

The live metadata smoke script records one artifact per exact repository identifier:

~~~text
{
  schemaVersion: 1,
  kind: "deeplined-observed-metadata",
  sourceCommit: full Git commit SHA of the acquisition checkout,
  sourceDirty: whether tracked acquisition source files differ from that commit,
  sourceHashes: {
    "src/intelligence.js": SHA256 of exact analyzer bytes,
    "src/acquisition.js": SHA256 of exact acquisition bytes,
    "src/deployment.js": SHA256 of exact deployment bytes,
    "scripts/live-metadata-smoke.cjs": SHA256 of exact capture script bytes
  },
  rawInput: exact JSON copy made immediately before analyzeModel(input),
  report: normalized analysis plus acquisition-client fields,
  estimate: optional captured deployment scenario
}
~~~

This is a contract illustration, not a valid JSON artifact. Real artifacts contain observed identifiers, revisions, inputs and hashes.

The raw input includes the API response, separately acquired configuration objects, file observations, revision, acquisition timestamp and transport status records. Failed optional acquisitions remain explicit in those status records. Repeated file observations must remain present so replay can reproduce size or content conflicts.

A captured commit SHA identifies the workstation source. The model revision inside rawInput identifies a separate Hub repository snapshot. The utility keeps those two identities distinct.

## Source qualification

Default replay succeeds only when all of the following hold:

- The captured artifact uses schema version 1 and the observed-metadata kind.
- Its sourceCommit matches the evaluator checkout's current full Git commit.
- The artifact explicitly records sourceDirty as false.
- The evaluator's analyzer file has no tracked modification relative to its checkout.
- The recorded SHA256 for src/intelligence.js matches the exact local analyzer bytes.
- Every analyzer-owned report field reproduces, including provenance and warnings.

A missing analyzer digest or missing clean-source declaration remains unqualified. The result distinguishes commit matching from analyzer-byte matching; a matching digest does not pretend that two different checkout commits are the same commit.

To investigate how a newer implementation interprets an older acquisition, use an explicit comparison mode:

~~~sh
node scripts/replay-metadata.cjs --allow-source-mismatch --json saved-artifact.json
~~~

If the normalized report still matches, this returns PASS_WITH_SOURCE_DIFFERENCE and qualifiedReplay is false. The output lists the source differences. If any normalized metadata differs, replay fails even in this mode. To obtain a qualified replay of an older artifact, use its recorded source checkout rather than overriding the source check.

The deployment, acquisition and capture-script hashes are preserved in artifacts but are not independently revalidated by this metadata replay utility. Its output lists checkedSourceFiles and uncheckedSourceFiles. Deployment arithmetic and browser/acquisition behavior have separate test suites.

## What is compared

Replay calls the current dependency-free analyzer with rawInput. It compares every normalized report property, including:

- Exact repository identity, model revision, pin qualification and acquisition timestamp.
- Architecture dimensions and explicit versus inferred interpretations.
- Parameter count, counting basis, stored tensor elements and quantization families.
- Context/tokenizer metadata, weight candidates and file conflicts.
- Parent relationships, observed revision metadata and completeness.
- Each field's evidence value, source path, status, note, revision and source URL.
- Analyzer warnings, including uncertainty and unsupported-layout explanations.

Object key order is immaterial. Array order remains significant because the analyzer produces deterministic evidence and file sequences. The result includes SHA256 values for the recomputed and comparison-normalized observed reports, plus bounded field-level differences. It does not infer that equal file sizes establish equal contents.

Replay recognizes the acquisition client's limited report wrapping:

| Captured report field | Replay handling |
| --- | --- |
| sourceKind | Excluded from normalized metadata comparison and explicitly disclosed as unchecked. |
| benchmarks | Excluded; this tool does not recompute or certify evaluation scores. |
| acquisition | Accepted as the exact captured rawInput.acquisition object or as the analyzer's compact normalized acquisition record. Other changes fail provenance comparison. |
| warnings | A known client-added unpinned or partial-manifest warning is removed only when the raw input justifies it and all analyzer warnings remain intact. Other additions, removals or changes fail. |
| estimate at artifact root | Excluded; model execution and deployment estimates are not qualified by metadata replay. |

Benchmarks can remain in the original report and raw API metadata. Replay does not invent scores, promote an observed score into a current result, or compare evaluation contexts. The structured benchmark extractor and comparison-context tests cover that separate interpretation.

## Results and limits

Human-readable output reports one status per artifact and names changed fields. The --json form returns structured per-file results. Exit status 0 means every requested artifact satisfied the selected comparison mode; 1 means at least one artifact failed or was invalid; 2 indicates invocation or input-discovery errors.

Use qualifiedReplay, not only the success field, when deciding whether a result matched the recorded source. Explicit source-mismatch mode can succeed as a comparison while leaving source qualification false.

Each artifact is limited to 32 MiB, with depth and node bounds for structural validation. Unsafe object keys, cycles, non-JSON values and nonfinite numbers are rejected. Diagnostic output stops after 100 field differences. Captured inputs are not executed, and the analyzer is checked for input mutation.

Deterministic replay verifies what this source implementation computes from these captured bytes. It does **not** authenticate the capture, prove publisher metadata correct, establish complete repository history, rerun benchmarks, or demonstrate that a model runs on a hardware profile. Source URLs, acquisition status and observed revisions remain research evidence that can be reviewed separately.

Run the focused regression suite with:

~~~sh
node --test tests/replay-metadata-test.cjs
~~~

The suite checks exact replay, source mismatches, numerical and provenance tampering, acquisition wrapper reconciliation, justified warnings, input bounds, directory CLI behavior, and the absence of network requests. Its test inputs are explicitly synthetic.

