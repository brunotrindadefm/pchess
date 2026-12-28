## Summary

<!-- Briefly describe the goal of this PR and the context behind the change. -->

## Changes

- <!-- List the main changes made in this PR -->

## Verification / Evidence

<!-- Describe how you verified the changes locally, commands executed, and attach screenshots or recordings for visual updates. -->

- [ ] `pnpm typecheck` passes (strict TypeScript check)
- [ ] `pnpm test` passes (Vitest unit and PGlite API integration tests)
- [ ] `pnpm build` passes (Stockfish copy, typecheck, Vite production build, and PWA service worker)
- [ ] `pnpm etl:verify` passes (if dataset or ETL scripts were changed)
- [ ] `pnpm test:e2e` passes (Playwright mobile & desktop suites, if UI, flows, or API were changed)
- [ ] `pnpm audit --prod --audit-level=high` reports no high/critical issues (if dependencies were changed)

## Mobile & Desktop Checklist

- [ ] Mobile viewport (`390×844`) verified: one-handed usability, zero vertical board scroll (`100dvh`), touch targets (`>= 44px`), and readability
- [ ] Desktop viewport (`1280×800`) verified: sidebar layout, board sizing, and keyboard/mouse interactions
- [ ] Offline/PWA, API security (`Cache-Control: no-store`, origin/content-type checks), and cache headers unaffected or updated cleanly
- [ ] No console errors, visual regressions, hardcoded credentials, or stray/sensitive files in the diff
