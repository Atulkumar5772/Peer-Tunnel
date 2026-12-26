## What does this PR change?

<!-- Short summary of the problem and the approach. Link related issues: Fixes #123 -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Documentation / demo assets
- [ ] Refactor / tests / CI only

## How was it tested?

<!-- Paste the relevant commands and results. -->

- [ ] `npm run lint`
- [ ] `npm run test:coverage` (unit, security & crypto suite)
- [ ] `npm run test:e2e` (Playwright two-tab transfer)
- [ ] `docker compose up --build` (if Docker or server startup changed)

## Checklist

- [ ] The server still never receives file bytes or decryption keys (key stays in the URL `#` fragment).
- [ ] CSP, CORS and WebSocket Origin checks were not weakened.
- [ ] Tests were added or updated for behavior changes.
- [ ] README / CHANGELOG were updated when user-facing behavior changed.
- [ ] No secrets, `.env` files, tokens or private keys are included.
