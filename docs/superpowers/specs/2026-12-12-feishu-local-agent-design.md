# Feishu local Agent connection

The user approved the official Channel SDK and QR onboarding for remotely using the existing local Formelier design Agent. Personal bot direct messages are the first supported channel. No cloud execution service or arbitrary command execution is added.

## Connection and trust

Use the MIT-licensed official `@larksuite/channel` (Node >=18) in Electron main. Its `registerApp` flow supplies an expiring official Feishu launcher URL. Render its QR locally; return only connection status and onboarding fields to the trusted renderer. Store credentials through the existing encrypted system credential store. A cryptographically random local pairing code, sent in the bot DM, binds a single owner before any project, task, image or history access. Ignore group and bot messages. Disconnect stops incoming work and QR registration; forget removes the saved connection and bindings, never project content.

## Projects and conversations

Use the active writable project library and its existing project, asset and Agent services. Revalidate library identity before side effects. Normal first requests create a project, subsequent requests continue its durable Agent conversation. Support explicit project creation/selection/listing, progress and stop messages; images are imported into managed project storage. Persist conversation bindings and inbound message IDs before dispatch; duplicates must not repeat paid work, including after restart. Uncertain interrupted dispatch is reported instead of automatically retried. State is scoped by app, owner, chat and library.

Agent output notifications include completed public discussion messages and generated image artifacts; never send internal planning text, raw errors, credentials or local paths. Persist delivery cursors; retry pending deliveries when reconnecting without replaying generation. Approval/input/unknown-result states direct users to the desktop when necessary. Existing execution and cancellation semantics remain authoritative.

## Desktop behavior

Add a quiet bilingual Feishu connection section to existing Connections. Show a locally generated QR and browser-opening fallback, owner pairing instructions, online/error status, reconnect/disconnect and remove-connection actions. Window close may retain the library while an enabled remote connection is active; explicit application quit disconnects and drains existing services. Offline/sleep does not promise message backfill. Update and health-maintenance gates also cover remote requests.

## Verification

Test owner isolation, bot/group rejection, durable message deduplication, failed/uncertain dispatch, project switching, library changes/read-only mode, reference images, public reply/image delivery, QR cancellation and secret-free status, credential failures, trusted-frame IPC, UI lifecycle/error states and package build. Real Feishu QR authorization and paid-provider generation require the user's account and are recorded separately from automated verification.
