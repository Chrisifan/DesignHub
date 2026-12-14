# Provider settings and native search design

## Goal

Move application settings into an accessible modal, adopt OneLoop's settings layout and inline provider/model editor, and add native conversation provider support for OpenAI, Anthropic, Gemini, and OpenAI-compatible endpoints while preserving existing saved configurations.

## Current behavior

- Settings is a full Studio page. The existing `Modal` component uses a native `<dialog>` with focus restoration and keyboard behavior.
- Provider configuration is a single `openai-compatible` entry with separate conversation and image profiles. Conversation and vision use OpenAI-compatible `/chat/completions`; image generation/edit use the configured image transport.
- Model identifiers are stored in four capability fields. API credentials are stored in the system credential store under `openai-compatible:conversation` and `openai-compatible:image`.
- The agent's `search-web` and `read-web` tools currently use a separate Tavily credential and service. Normal conversation connectivity tests only request an `OK` response.
- The final UI reference is OneLoop: configured providers stay above an inline add/edit form, with third-party/custom API modes, blank saved-key inputs, searchable discovery, manual entries, duplicate prevention and a radio default model.

## User-facing design

- Use OneLoop’s 720×560 viewport-constrained dialog, 160px text navigation, fixed heading and scrollable body. Remove decorative icons. Appearance is its own first-level section.
- Keep model drafts mounted across section navigation. Fetching models uses the unsaved endpoint/key without writing settings or credentials.

- Opening Settings presents a modal over the current Studio view. Reuse the repository's native-dialog `Modal` behavior, keep settings content scrollable, and keep close/focus behavior accessible.
- The model setup flow starts by choosing a provider type: OpenAI, Anthropic, Gemini, or OpenAI-compatible. Existing configuration is represented as OpenAI-compatible.
- Provider setup accepts the endpoint where applicable and stores credentials through the existing system credential store. Model discovery is offered where a provider has a supported catalog endpoint; manual model entry remains available as fallback.
- Models are assigned conversation and/or vision use. Image generation and editing remain on the existing image profile and transport in this phase.
- A provider's connection result and native-search result are separate. Search is reported as supported, unsupported, or unverified; a standard chat test never implies search support. A native-search probe is explicit, uses a fixed non-sensitive query, and warns that the provider may charge for it.

## Architecture and data flow

- Extend provider configuration with a versioned provider-type representation while accepting and normalizing the current legacy shape. Legacy model IDs, endpoint URLs, image settings, and credential account names remain unchanged. Migration must be lossless and idempotent.
- Add protocol adapters behind the existing provider service boundary. OpenAI uses the supported native API path for its selected provider type; Anthropic and Gemini map messages, streaming, tool calls, usage, and errors into the existing normalized chat contracts. OpenAI-compatible retains current behavior.
- Keep image operations routed through the existing OpenAI-compatible image profile so selecting a conversation provider does not silently change image execution.
- Model discovery and manual model entry write the same normalized model configuration. Provider-specific defaults must not overwrite models already saved by the user.
- Add an explicit search capability probe to the connection test flow for provider types that expose native search. Normalize returned citations/source data into the existing `EvidenceSource` shape and retain the current external-untrusted treatment. Unsupported or inconclusive probe responses do not fail the ordinary conversation connection test.
- Keep Tavily as an optional fallback until native search is verified for the selected provider/model. No search request is sent automatically merely because a provider was added.

## Failure handling and privacy

- Missing credentials, invalid endpoints, unsupported protocol features, catalog failures, and search-probe failures receive distinct safe error states.
- Catalog discovery failure leaves manual entry usable.
- Search capability is scoped to provider and model and marked unverified when no explicit probe has run. Search probe results never expose credentials or raw provider payloads in logs.
- The fixed search probe makes one extra provider request and clearly communicates possible usage charges.

## Validation

- Unit tests cover legacy configuration migration, stable credential identifiers, provider-specific chat/tool-call/stream normalization, model discovery and manual fallback, and search probe outcomes.
- UI tests cover opening/closing the settings modal, focus restoration, provider selection, model configuration, and visible separation of chat and search status.
- Run focused unit tests, typecheck, lint, and build. Inspect the settings modal in the desktop UI at desktop and narrow widths.

## Out of scope

- Replacing image generation/editing APIs with native OpenAI, Anthropic, or Gemini image protocols.
- Removing the Tavily fallback or silently choosing a search backend.
- Inferring provider identity solely from a base URL or model identifier.


## Final screenshot feedback revision (2026-12-12)

Unify all model configuration under Models, with a four-way purpose choice: conversation/planning, vision analysis, image generation and image editing. Retain the canonical conversation/image credential scopes internally. Show explicit role assignments and preserve existing independent endpoints and keys. The separate Image models navigation item and legacy image form are replaced by the shared inline editor.

Use distinct 18px page headings, 13px section headings and 12px field labels, a separate navigation surface with a vertical border, and a single page heading/description in embedded conversation settings. Appearance remains first-level.


## Three-purpose revision

The subsequent request supersedes the four-way purpose selector: the application presents Planning, Vision analysis, and Image generation & editing. Planning and vision each get a separate card and purpose-scoped model assignment editor. Image generation/editing share one class, while retaining distinct legacy action assignments. Existing editors appear immediately below their corresponding card; only new editors appear in the Add area. Existing provider endpoint and credential sharing remains explicit and compatible.
