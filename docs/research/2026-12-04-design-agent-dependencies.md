# Design Agent dependency record

Reviewed 2026-12-04.

| Dependency | Version or API | Evidence and scope |
| --- | --- | --- |
| `tesseract.js` and `tesseract.js-core` | 7.0.0, Apache-2.0 | Installed package metadata confirms versions and licenses. The worker loads local language data and the OCR integration test recognizes words in a synthetic PNG. |
| `@tesseract.js-data/eng` and `@tesseract.js-data/chi_sim` | 1.0.0, MIT in package metadata | Installed package metadata confirms versions and licenses. The OCR worker initializes with both language packs. The recognition fixture asserts English output. Representative Chinese exact-text quality remains part of the evaluation. |
| Tavily Search and Extract | HTTPS JSON with Bearer credential | The official Search API page was retrieved and checked for the Search endpoint and Bearer header. Mocked transport checks cover search, extraction, URL validation, deduplication and evidence fields. Live Search and Extract verification is pending. [Search reference](https://docs.tavily.com/documentation/api-reference/endpoint/search) · [Extract reference](https://docs.tavily.com/documentation/api-reference/endpoint/extract) |
| OpenAI-compatible conversation API | Native tool calls and structured-action fallback | The upstream source fetch failed in this environment. The existing HTTP adapter's request and response contract tests exercise native calls, streaming assembly and structured actions with mocked provider responses. Native tool compatibility and quality remain provider-specific. [Existing adapter research](M06-provider-results.md) · [OpenAI Chat Completions reference](https://platform.openai.com/docs/api-reference/chat/create) |
| Existing export stack | `sharp`, existing PDF codec and PSD worker | Scoped export tests cover selected-folder behavior and recoverable writes. The Agent writes a single raster layer in PSD. Format fidelity and packaging on Windows remain pending. [Codec dependency record](M07-codec-dependencies.md) |

The desktop-side Search connection is independent of image and conversation credentials. It uses the app's existing HTTP transport and OS credential store. It retrieves attributed excerpts with a bounded response size and retains them as externally supplied data for evaluation. User-visible evidence links are opened only from stored run evidence after project/run scope and URL checks.

OCR is a local deterministic input to text acceptance. Confidence or text mismatch can leave a check unverified or failed. Visual judgment still depends on the configured provider and supplied evidence. The compatibility adapter exposes remote query, cancellation, retrieval and idempotency only where implemented; the current OpenAI-compatible path uses local cancellation and preserves unknown results for user-directed handling.
