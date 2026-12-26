# Security Policy

## Supported versions

| Version | Supported |
| :--- | :---: |
| 1.0.x | Yes |
| < 1.0 | No |

## Reporting a vulnerability

Please do **not** open a public issue for an exploitable bug. Email **atulchoudhary181005@gmail.com** with:

- a short description of the issue and its impact,
- steps or a minimal reproducer (browser versions, server config, relevant logs — never a real decryption key or private file),
- the version/commit you tested and how you ran it (Docker, `npm start`, Render, ...).

This is a personal project maintained on a best-effort basis; expect an initial reply when possible, not a fixed SLA. If the report is valid, a fix and credit will be coordinated before public disclosure.

## Security model in one minute

- **The server never receives file bytes or decryption keys.** The 256-bit AES-GCM key is generated in the sender's browser and placed only in the URL `#` fragment, which browsers do not send over HTTP or WebSocket. The receiver scrubs it from the address bar and history with `history.replaceState` immediately on load.
- **The signaling server only sees metadata:** room UUID, room lifecycle, and WebRTC `SDP` / `ICE` messages (each capped at 64 KB). Rooms are in-memory, hold at most 2 peers, expire after 10 minutes and are bounded by `MAX_ROOMS`.
- **File bytes travel over a direct WebRTC DataChannel** (DTLS-encrypted in transit) with an application-layer AES-GCM-256 layer on top: every 64 KB chunk uses a unique 96-bit counter IV (`4-byte random session prefix + 8-byte big-endian chunk index`) with the chunk index bound as AAD. Reordered, replayed, tampered or truncated chunks abort the transfer.
- **Integrity is verified before completion:** the receiver checks chunk count, byte count and the incremental SHA-256 digest before closing the download and sending `verified` back to the sender.
- **Server hardening:** WebSocket `Origin` validation (CSWSH defense), strict CSP with zero `'unsafe-inline'`, same-origin/allowlist CORS, `64 KB` WebSocket payload cap, per-IP upgrade and room-creation rate limits, per-socket flood guard, heartbeat cleanup, `x-powered-by` disabled, HSTS + CSP `upgrade-insecure-requests` in HTTPS mode, and a non-root read-only Docker runtime.

## Scope notes and known limitations

These are documented design boundaries, not unknown vulnerabilities:

- **Endpoints are trusted.** A compromised sender/receiver device, a malicious browser extension, or injected script on either page can read the plaintext file and key. PeerTunnel protects data in transit and from the relay server, not from a compromised endpoint.
- **Possession of the link is the capability.** Anyone who obtains the full share link (`/r/<roomId>#<key>`) before the room expires can join and download. There are no accounts, identities or extra authentication by design.
- **The hosting server serves the client code.** A malicious or compromised host could serve modified JavaScript that leaks keys or files. Self-host from a trusted build, or verify the deployed assets against this repository.
- **Metadata is visible to the signaling server:** client IP addresses, room IDs, connection timing, and WebRTC `SDP`/`ICE` payloads (which may include candidate IP addresses depending on browser privacy settings).
- **TURN relays ciphertext, not plaintext.** If `TURN_URL` is configured, the TURN operator relays DTLS-encrypted packets and can see traffic volume and peer IPs, but not file contents or the AES key. See [docs/TURN.md](docs/TURN.md).
- **No persistence or resume.** Rooms live in a single process's memory; a restart drops active rooms and an interrupted transfer must be restarted.
- **Public instances are still DoS-exposed.** Rate limits and capacity bounds raise the cost of abuse, but an unauthenticated public relay can always be flooded at the network layer. Put it behind a reverse proxy / CDN with its own limits for public deployments.

## Hardening checklist for self-hosters

- **Serve over HTTPS/WSS.** WebCrypto and WebRTC require a secure context (localhost is exempt). Terminate TLS at a reverse proxy or platform, and set `FORCE_HTTPS=true` and `TRUST_PROXY=true` only when running behind a trusted proxy that sets `X-Forwarded-For`.
- **Pin your origin.** In production set `ALLOWED_ORIGINS=https://your-domain.example` so CORS and WebSocket upgrades only accept that origin.
- **Keep `TRUST_PROXY=false`** unless a trusted reverse proxy sits in front of the app; otherwise clients can spoof their rate-limit identity.
- **Provide TURN credentials through environment variables or your platform's secret store**, never in committed files. Prefer short-lived TURN credentials where your provider supports them.
- **Run the container hardened** (already the default in `docker-compose.yml`): non-root `node` user, `read_only: true`, `no-new-privileges:true`. Add a tmpfs only if you change the app to write files.
- **Patch dependencies:** run `npm audit --omit=dev --prefix server` and update `express`, `helmet`, `ws`, `cors` regularly.
- **Do not log secrets:** decryption keys live in the URL fragment and should never be pasted into issues, terminals or analytics.

## Release verification

Every tagged release is expected to pass the CI workflow in [`.github/workflows/ci.yml`](.github/workflows/ci.yml): ESLint, the 16-test Node suite with coverage, the 3-test Playwright two-tab transfer suite, and a Docker build plus hardened-runtime health smoke test.
