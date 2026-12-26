# Changelog

All notable changes to PeerTunnel are documented in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-26

First tagged release. PeerTunnel is a zero-knowledge, browser-to-browser encrypted file transfer app: a hardened WebSocket signaling relay coordinates a direct WebRTC DataChannel, while `64 KB` AES-GCM-256 chunks stream straight from sender disk to receiver with nothing stored on the server.

### Added

- **Automated browser E2E proof:** Playwright suite (`tests/e2e/transfer.spec.js`) with 3 tests — a real two-tab, multi-chunk transfer with byte-for-byte + SHA-256 verification of the downloaded file, invalid-key link rejection with `#` scrubbing, and a missing-room error check.
- **GitHub Actions CI** (`.github/workflows/ci.yml`) with three jobs: ESLint + 16 unit/security tests with coverage, Playwright E2E on Chromium, and a Docker build plus hardened-runtime (`--read-only`, `no-new-privileges`) health/header smoke test.
- **Extended server test suite:** `tests/server_edge_test.js` adds 7 edge/config tests (rate-limiter window + HTTP 429 contract, room-store expiry/leave roles, HTTP routes/CORS, TURN env passthrough + HTTPS headers, signaling error envelopes + flood guard, WebSocket path/rate limits, `ALLOWED_ORIGINS` gating) alongside the original 9 security/signaling/crypto tests.
- **Code quality tooling:** ESLint 10 flat config (browser + Node globals, zero errors) and c8 coverage for `server/src` (~82% lines), wired into `npm run lint` / `npm run test:coverage` / `npm run verify`.
- **Root project tooling:** root `package.json` + lockfile with `@playwright/test`, `eslint`, `c8`, `globals` and a `playwright.config.js` that boots the real server for tests.
- **Demo assets:** `assets/demo.gif` (19 s, 1200×675 storyboard from a real 6 MB two-tab transfer) and `assets/screenshot.png` (home view), plus the original architecture SVG.
- **Documentation:** `SECURITY.md`, `CONTRIBUTING.md`, this `CHANGELOG.md`, `docs/TURN.md` (TURN setup and verification guide), GitHub issue templates (bug, feature, private security link) and a pull request template.
- **README overhaul:** live CI badge, demo GIF, "Run Locally in 30 Seconds" section, TURN setup guide, updated testing/coverage/CI section, and an expanded honest limitations list.

### Changed

- **README test counts and badges:** replaced the hand-written "Tests 9/9 Passing" badge with a live CI status badge; documented 16 Node tests + 3 Playwright E2E tests and what each one proves.
- **`server/package.json`:** fixed the garbled description character, added `license`, `author`, `homepage`, `repository` and `engines.node >= 20`.
- **Limitations documented explicitly:** no resume after a dropped connection, one file per tunnel (no folders/multi-select), in-memory single-instance rooms (no horizontal scale), TURN optional for strict NAT/CGNAT, Firefox/Safari in-memory Blob fallback for large files.

### Fixed

- Removed an unused `pendingCandidates` parameter from the sender WebRTC initializer in `client/public/app.js` (the closure already uses the live candidate queue).
- Removed a redundant initial assignment flagged by lint in the CORS allowlist check in `server/src/server.js`.

### Security

- No changes to the cryptographic protocol; all 9 original security/signaling/crypto tests continue to pass unchanged.
- CI now runs the security suite, E2E transfer and hardened Docker smoke test on every push and pull request to `main`.
- Added a documented threat model, scope boundaries and self-hoster hardening checklist in `SECURITY.md`, and a private vulnerability reporting flow.

## Pre-1.0 development

Before this release the repository already contained the core product: WebCrypto AES-GCM-256 with counter IV + chunk AAD and incremental SHA-256, `64 KB` chunk streaming with backpressure and File System Access API / Blob download paths, the WebRTC handshake with ICE queueing, Helmet CSP without `'unsafe-inline'`, same-origin CORS, WebSocket Origin validation, bounded 2-peer rooms with TTL + `MAX_ROOMS`, sliding-window rate limits, flood/heartbeat guards, Docker/compose/Render files and the original 9-test suite. See the git history for those commits.
