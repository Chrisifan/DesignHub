# Generated-image download recovery

The latest Feishu poster run made five image requests. The first returned HTTP 524 after approximately 166 seconds. Four later requests returned HTTP 200 with one image URL each, but fetching those results failed with `GENERATED_IMAGE_URL_FETCH_FAILED`. A read-only request to one saved URL also encountered a connection reset. This establishes the download boundary as the recurring failure; it does not determine whether the reset originated in the image service or the network path.

Previously, only `GENERATED_IMAGE_DOWNLOAD_TIMEOUT` retried the saved output. Other download errors reached the planner, which could create another paid image action for the same delivery slot.

The orchestration service now retries a saved download once for connection failures, timeouts, HTTP 408/429 and HTTP 5xx. Persistent failures pause the run before another planner call. Nontransient failures such as HTTP 403 or a non-image response pause immediately. An explicit continuation retries the same saved result once; generation/edit calls and the image-call budget do not increase. The policy also pauses if the checkpoint is unavailable, rather than falling back to fresh generation.

Connection failures while reading a response body now receive the same sanitized download error as connection failures before headers. Cancellation remains cancellation. Desktop and Feishu replies explain that the image was generated and continuation retrieves the existing result.

Repeated continuations exposed another issue: appending a retry suffix to each previous retry eventually exceeded checkpoint identifier limits. Task retries now retain their earliest available task prefix and stable request identity, while each attempt still has a distinct ID. This preserves recovery after multiple failures and service restart.

## Verification

- Observed seven new orchestration regression cases fail before the fix, plus six download-body and reply cases fail before their respective fixes. All thirteen pass after the changes.
- Tests exercise both generation and editing, checkpoint stage `generated`, transient recovery, bounded failure, nontransient failure, service restart, repeated continuation, a single image charge and a single saved design.
- Ran nine relevant suites: **324 tests, 294 passed, 30 failed**. The same thirty existing failures reproduce in an isolated pre-fix source snapshot: twenty-five planner/protocol expectation failures, four conversation presentation failures and one message-length expectation failure. Comparing the failed test names found no new failures.
- `pnpm typecheck`, `pnpm lint`, `pnpm build` and `git diff --check` passed. Vite reported its existing large-chunk warning.

Tests use isolated libraries and provider substitutes. No live image-generation requests were made, no real project/task records were changed, and no Feishu messages were sent during verification. The external download service/network connection was not repaired by these code changes; recovery remains dependent on the saved URL becoming accessible. The running desktop process must reload the new build for the policy to take effect.
