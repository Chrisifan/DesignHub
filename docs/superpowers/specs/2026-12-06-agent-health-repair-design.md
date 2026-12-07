# Agent environment health and repair

Expand Check and repair into an independent diagnostic entry covering the active library and app configuration. Existing task correction/deletion stays available in its own tab.

Checks cover library structure and access; published projects and trash metadata; project index integrity and references; task records; Agent runs, project memory, required checkpoints and resource references; provider configuration and credential availability; connection-test freshness; Agent context/search settings; search credentials; local image, OCR and export dependencies. A local inspection does not claim remote connectivity: show unverified connections and link to the existing explicit model tests.

Inspection must not alter files or initialize runtime services. Each check fails independently. Reports contain fixed diagnostic codes and opaque IDs, never secrets, prompts, raw provider responses or absolute paths. Missing optional capabilities are distinguished from broken required capabilities.

Selected repairs revalidate the finding and writable library authority. Preserve original regular files or containers under a repair backup before resetting malformed configuration, isolating corrupt non-running records or rebuilding derived indexes. Never guess missing credentials, model names, project identity, lost assets or checkpoints. Duplicate identities, unsafe paths, inaccessible media, missing paid results and live-runtime repairs require explicit manual resolution. No model requests or paid task retries occur during repairs. Live tasks/runs block library repairs. Configuration repairs require restart and are blocked during live work. Verify by rescanning after every action; failed actions must stay visible.

The UI shows grouped results, explicit repair impact and a selected-repair action, plus routes to connections and Agent settings and a sanitized report export. Checks work even if project listing fails. Existing task repair remains the authority for correcting supported task state anomalies.
