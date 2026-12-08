# Windows packaging prebuild checks (2026-12-08)

The complete current workspace is being submitted for Formelier Windows x64 0.1.8 and 0.1.9 packaging. Both versions use the same Formelier identity and the channel-free feed http://118.25.196.78/designhub/win32/x64/latest.json. Internal HTTP verification mode remains enabled; these are unsigned Windows validation builds.

Fresh precommit checks:

- pnpm typecheck: passed.
- pnpm lint: passed across the configured source/test/config scope.
- pnpm build: passed (existing large-chunk advisory).
- pnpm docs:check: passed, 259 documents before this report.
- git diff --check: passed.
- Full src + tests/integration Vitest run: 1830 passed, 7 failed, 3 skipped (1840 total).

The seven failures match the preceding recorded baseline: three corner-radius contract checks, two layout contract checks, the home project-activity assertion in src/app/studio/Studio.test.tsx, and one provider configuration capability assertion. Packaging does not represent those checks as passing. Update-specific checks, brand changes, tracing and export preference tests did not introduce additional failures in this run.

Windows CI must separately pass its update checks, native packaging, embedded application identity/origin check, packaged native-storage smoke and artifact preparation. Actual installed Squirrel upgrades, Windows icon display and data retention still need acceptance using the newly generated version pair. CI output is downloaded and checked separately; this document does not assert a completed build or server deployment.
