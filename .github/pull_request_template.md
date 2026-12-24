## Summary

<!-- Briefly describe the goal of this PR and the context behind the change. -->

## Changes

- <!-- List the main changes made in this PR -->

## Verification / Evidence

<!-- Describe how you verified the changes locally, commands executed, and attach screenshots or recordings for visual updates. -->

- [ ] `pnpm test` passes (unit and API integration tests with PGlite)
- [ ] `pnpm build` passes without TypeScript or bundler errors
- [ ] Dataset or API changes verified (`pnpm etl:sample` / manual endpoint checks, if applicable)

## Mobile & Desktop Checklist

- [ ] Mobile viewport (`390×844`) verified: one-handed usability, zero vertical board scroll (`100dvh`), touch targets (`>= 44px`), and readability
- [ ] Desktop viewport (`1280×800`) verified: sidebar layout, board sizing, and keyboard/mouse interactions
- [ ] Offline/PWA, API security (`Cache-Control: no-store`, origin/content-type checks), and cache headers unaffected or updated cleanly
- [ ] No console errors, visual regressions, demo/hardcoded credentials, or stray/sensitive files in the diff
