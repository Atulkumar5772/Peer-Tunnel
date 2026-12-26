# Contributing

Thanks for taking a look at PeerTunnel. Issues, test cases, documentation fixes and small focused pull requests are welcome.

## Development setup

Prerequisites: **Node.js 20.19+** (or 22/24) and npm. Docker is optional but useful for the container path.

```bash
git clone https://github.com/Atulkumar5772/Peer-Tunnel.git
cd Peer-Tunnel

# Server runtime dependencies
cd server && npm ci && cd ..

# Root tooling (ESLint, c8, Playwright)
npm ci

# One-time browser install for E2E (skip if you set PLAYWRIGHT_CHANNEL=chrome)
npx playwright install chromium
```

## Everyday commands

Run these from the repository root:

| Command | What it does |
| :--- | :--- |
| `npm run lint` | ESLint across server, client scripts, tests and config |
| `npm run test:unit` | 9 core security/signaling/crypto tests + 7 server edge-case tests (16 total) |
| `npm run test:coverage` | The same 16 tests with c8 coverage on `server/src` (~82% lines) |
| `npm run test:e2e` | Playwright: real two-tab encrypted transfer, download byte/SHA-256 check, invalid-link and missing-room errors |
| `npm run verify` | `lint` + `test:coverage` + `test:e2e` — run this before opening a PR |

Local notes:

- On Windows/macOS/Linux with Chrome already installed, you can skip the Playwright browser download with `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e` (PowerShell: `$env:PLAYWRIGHT_CHANNEL='chrome'; npm run test:e2e`).
- Server only: `cd server && npm start` (listens on `http://localhost:5000`), or `cd server && npm test` for the 9-test core suite.
- Container: `docker compose up --build` serves on `http://localhost:5000` with a read-only root filesystem and `no-new-privileges`.

## Guidelines

- **Keep the zero-knowledge boundary.** The signaling server must never receive file bytes, decryption keys, or derived key material. Keys stay in the URL `#` fragment and file data stays on the WebRTC DataChannel.
- **Do not weaken transport or browser security.** CSP must stay free of `'unsafe-inline'` / `'unsafe-eval'`, CORS stays same-origin or allowlisted, and WebSocket upgrades keep their `Origin` check. If a change needs a security exception, explain why in the PR.
- **Protocol changes need tests on both sides.** Update `tests/peertunnel_test.js` / `tests/server_edge_test.js` for server, crypto or signaling changes, and `tests/e2e/transfer.spec.js` for anything touching the browser flow.
- **Keep the client dependency-free.** `client/public/*.js` is plain browser JavaScript loaded directly by `index.html` with no bundler; do not add build steps without a strong reason.
- **Style:** match the surrounding code — 2-space indentation, semicolons, single quotes in server code, CommonJS on the server and in tests. `npm run lint` must pass with zero errors.
- **Do not commit** `node_modules/`, `.env`, coverage output (`coverage/`), Playwright output (`playwright-report/`, `test-results/`), logs or real decryption keys.
- **Keep changes focused.** Describe the problem, the approach, and the commands you ran in the pull request template.

## Commit messages

Short imperative subjects are preferred, for example:

- `fix(signaling): reject oversized candidate payloads`
- `test(e2e): cover blob download fallback`
- `docs(readme): add TURN setup section`

## Demo assets

`assets/demo.gif` and `assets/screenshot.png` are captured from a real local two-tab transfer (Playwright + headless Chrome) and then assembled into a captioned storyboard. If you change the UI, regenerate them so the README shows the current design. Keep the GIF at 1200×675 and roughly 15–20 seconds.

## Security issues

Do not open public issues for exploitable bugs. Follow [SECURITY.md](SECURITY.md).

## License

By contributing, you agree that your contributions are licensed under the MIT License (see [LICENSE](LICENSE)).
