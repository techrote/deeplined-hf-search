# Revision-qualified metadata acquisition

Research acquisition resolves an exact, case-sensitive repository ID and a full 40-character model SHA, then rereads model details at that SHA. The configurations and file manifest use that same immutable revision. A response with an unexpected ID or SHA fails. An explicit historical revision never falls back to main or search. A model API response without a SHA remains partial; no mutable configuration requests are made for that snapshot.

The client requests only config.json, tokenizer_config.json, generation_config.json, and an explicitly listed adapter_config.json. Configurations are untrusted data and never execute remote code or chat templates. The research client neither fetches weight bodies nor follows base-model links automatically. Source status, URL, revision, missing-file errors, and acquisition time travel with the snapshot.

All metadata shares the original application rate limiter: one request per 250 ms and at most five simultaneous requests. Each cancellable consumer has its own request key; cancelling research cannot abort an unrelated tree request for the same URL. Cancellation removes queued work, aborts response reads and clears retry timers. The timeout covers response-body reading, not only response headers. Source resets reject stale queue and backoff items. HTTP 429/5xx and transport failures retain bounded retry counts; malformed JSON and byte-limit failures are permanent errors. Retry-After is capped at 30 seconds.

Limits are 5 MiB per model/tree JSON response, 1 MiB per configuration, three tree pages and 3,000 combined file entries per acquisition, and 24 exact-revision session-cache entries. A terminal tree response whose pagination headers may be hidden by CORS is marked potentially incomplete even when it is shorter than the page limit. The gateway explicitly reports when pagination is observable; direct same-origin/basic responses can also establish visibility. Pagination may only stay on the same HTTPS Hub origin, model and revision, using the bounded recursive/limit/cursor query. Conflicting revision headers exclude a model response or affected tree/configuration evidence. Missing configuration does not erase the rest of a report.

The optional gateway accepts the four exact configuration filenames only at full SHA paths. It remains read-only, fixed to huggingface.co, refuses redirects, arbitrary files, credentials and weight transfer, and bounds configuration bodies to 1 MiB. It exposes bounded Link and revision headers for client validation. Existing deployed gateways must be updated to support these extra configuration routes; older gateways produce partial reports with explicit missing-source errors.

File observations are bounded before normalization but not prematurely deduplicated. If overlapping pages report different sizes or content identifiers for the same path, the analyzer retains that conflict even when a later observation repeats the first value. Qualified artifact bytes and completeness cannot be recovered by last-write-wins behavior.

References checked 8 December 2026:
- https://huggingface.co/docs/huggingface_hub/package_reference/hf_api — model information, repository tree and revision resolution.
- https://huggingface.co/docs/huggingface_hub/package_reference/file_download — resolve once and reuse the same commit for related files.
- https://huggingface.co/docs/hub/en/api — Hub API endpoints.

Node qualification: node --test tests/acquisition-test.cjs tests/queued-transport-test.cjs tests/gateway-test.mjs.
