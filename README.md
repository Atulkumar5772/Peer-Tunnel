<div align="center">

# ⚡ PeerTunnel
### Zero-Knowledge Browser-to-Browser Encrypted File Transfer

[![CI](https://github.com/Atulkumar5772/Peer-Tunnel/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Atulkumar5772/Peer-Tunnel/actions/workflows/ci.yml)
[![Version](https://img.shields.io/badge/version-1.0.0-10b981?style=for-the-badge)](CHANGELOG.md)
[![WebRTC P2P](https://img.shields.io/badge/WebRTC-Direct_P2P-06b6d4?style=for-the-badge&logo=webrtc&logoColor=white)](client/public/rtc.js)
[![AES-GCM-256](https://img.shields.io/badge/Encryption-AES--GCM--256-10b981?style=for-the-badge&logo=lock&logoColor=white)](client/public/crypto.js)
[![Docker](https://img.shields.io/badge/Docker-Ready-2496ED?style=for-the-badge&logo=docker&logoColor=white)](docker-compose.yml)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](LICENSE)

<br>

<img src="assets/demo.gif" alt="PeerTunnel demo — pick a file, share an encrypted link, stream directly peer-to-peer, verified on both ends" width="100%"/>

*Captured from a real local transfer between two Chrome tabs: a 6 MB file streamed in 64 KB AES-GCM-256 chunks with zero server storage.*

<br>

**Send any file directly from your browser to another device with zero server storage and no cloud upload limits.**  
Under the hood, PeerTunnel pairs a hardened WebSocket signaling relay (`SDP` + `ICE`) with a direct WebRTC DataChannel that streams `64 KB` `AES-GCM-256` encrypted slices straight to disk, keeping the decryption key strictly inside the URL `#` fragment.

</div>

---

## 🚀 Run Locally in 30 Seconds

### Option A — Docker (one command)

```bash
git clone https://github.com/Atulkumar5772/Peer-Tunnel.git
cd Peer-Tunnel
docker compose up --build
```

Open **`http://localhost:5000`** in two browser tabs: pick a file in tab 1, copy the private link, open it in tab 2, click **Accept & Download**. The container runs as non-root with a read-only root filesystem and `no-new-privileges`.

### Option B — Node.js 20+ (no Docker)

```bash
git clone https://github.com/Atulkumar5772/Peer-Tunnel.git
cd Peer-Tunnel/server
npm ci
npm start
```

Open **`http://localhost:5000`** in two browser tabs. No account, no API keys, no cloud upload.

> WebCrypto and WebRTC need a secure context. `localhost` is exempt; for transfers across devices, serve the app over HTTPS (any TLS-terminating proxy or platform works — see the configuration table below).

<img src="assets/screenshot.png" alt="PeerTunnel home screen — drop a file to start an encrypted peer-to-peer transfer" width="100%"/>

---

## 📌 Why PeerTunnel Exists

Cloud file-sharing tools (WeTransfer, Google Drive, Slack) force files through third-party servers, enforce upload caps, and retain server-accessible copies. **PeerTunnel** removes the middleman: the backend only coordinates the initial WebRTC handshake, while encrypted file bytes travel directly between peers.

| Capability | Cloud Upload Tools | ⚡ PeerTunnel |
| :--- | :--- | :--- |
| **Server Storage** | Uploaded & stored on cloud disk | **0 Bytes Stored (Direct P2P)** |
| **Encryption Key Control** | Server-side / Account-tied | **URL `#` Fragment (RFC 3986, Client-Only)** |
| **Memory Footprint** | Buffered / Upload-then-download | **Zero-OOM (`64 KB` Slices + `showSaveFilePicker`)** |
| **Chunk Integrity** | Transport-level only | **Per-Chunk Counter-IV + AAD + `StreamingSha256`** |

---

## 🔄 How It Works

1. **Pick & Lock:** The Sender selects a file, generates a fresh 256-bit `AES-GCM` key in the browser, and receives a private link (`https://<host>/r/<roomId>#<key>`). The `#<key>` fragment is never transmitted over HTTP or WebSockets.
2. **Direct Handshake:** When the Receiver opens the link, the browser scrubs `#<key>` from the address bar (`history.replaceState`) and exchanges `SDP` + `ICE` candidates over WebSockets (`/ws`) to establish a direct peer-to-peer WebRTC DataChannel.
3. **Stream & Verify:** The Sender slices the file into `64 KB` chunks, encrypts each chunk with a unique Counter-IV + chunk AAD, and streams it with backpressure control while computing `StreamingSha256`. The Receiver decrypts chunks sequentially and writes directly to disk via `showSaveFilePicker` (with Blob fallback), verifying the final SHA-256 digest before completing.

```mermaid
sequenceDiagram
    autonumber
    participant S as Sender Browser
    participant WS as Signaling Server (/ws)
    participant R as Receiver Browser

    Note over S: Generate AES-GCM-256 Key (K) + 4B sessionPrefix
    S->>WS: create_room
    WS-->>S: room_created { roomId }
    Note over S,R: Share link: /r/<roomId>#<K> (K stays in URL fragment)

    Note over R: Scrub #K from URL bar, import K into memory
    R->>WS: join_room { roomId }
    WS-->>S: peer_joined
    WS-->>R: room_joined

    S->>WS: signal (SDP offer + ICE candidates)
    WS->>R: relay offer + ICE
    R->>WS: signal (SDP answer + ICE candidates)
    WS->>S: relay answer + ICE

    Note over S,R: Direct WebRTC DataChannel Open (DTLS + AES-GCM-256)
    S->>R: meta { name, size, totalChunks, sessionPrefixB64 }
    R-->>S: ready (opens showSaveFilePicker or Blob stream)
    loop Every 64 KB Slice (Backpressure Controlled)
        S->>R: [4B chunkIndex][AES-GCM-256 Ciphertext + AuthTag]
        Note over R: Sequential msgQueue -> Decrypt -> StreamingSha256 -> Disk
    end
    S->>R: complete { sha256 }
    Note over R: Verify expectedChunk, receivedBytes & SHA-256
    R-->>S: verified
```

<img src="assets/peertunnel-preview.svg" alt="PeerTunnel WebRTC P2P Encrypted File Transfer Architecture" width="100%"/>

---

## ✨ Engineering Highlights

* **Zero-OOM Streaming (`StreamingSha256` + File System Access API):** Incremental SHA-256 (`client/public/crypto.js`) hashes `64 KB` slices on the fly without loading entire files into RAM, and the Receiver streams decrypted bytes straight to disk via `window.showSaveFilePicker()` (falling back to `Blob` on browsers without File System Access).
* **Collision-Free Counter-IV + Chunk AAD:** Uses `[4-byte random sessionPrefix] + [8-byte big-endian chunkIndex]` as a unique 96-bit IV and binds `chunkIndex` as AEAD Additional Authenticated Data (`AAD`) to reject tampering, reordering, or replay.
* **Reliable WebRTC Handshake & ICE Queueing:** Fetches `GET /api/v1/ice` (Google/Cloudflare STUN + optional TURN fallback), queues trickle ICE candidates until `remoteDescription` is set (`flushIceCandidates`), and serializes incoming DataChannel frames via a sequential `msgQueue` promise chain.
* **Hardened Signaling & Abuse Protection (`server/src/signaling.js`):**
  * **CSWSH Defense:** Validates WebSocket `Origin` headers on upgrade (`403 Forbidden` on untrusted origins).
  * **Bounded 2-Peer Rooms (`RoomStore`):** Random UUID v4 rooms capped at 2 peers (`ROOM_FULL` on 3rd peer), bounded `MAX_ROOMS` capacity, and active `ROOM_EXPIRED` teardown on 10-minute TTL expiry or room switching (`peer_left`).
  * **Rate Limiting & Payload Caps:** `wsRateLimiter` (60 upgrades/min/IP), `createRoomLimiter` (`CREATE_ROOM_LIMIT`/min/IP), per-socket flood guard, `64 KB` max WebSocket frame size, and rightmost `X-Forwarded-For` extraction when `TRUST_PROXY=true`.
  * **Strict HTTP Security:** Helmet CSP with zero `'unsafe-inline'`, disabled `x-powered-by`, `30s` `httpServer.requestTimeout`, and strict same-origin/allowlist CORS.

---

## 📂 Project Structure

| Path | Role |
| :--- | :--- |
| `server/src/server.js` | Hardened Express HTTP + WebSocket server, CSP/CORS, `/api/v1/ice`, `/api/v1/health`, graceful shutdown |
| `server/src/signaling.js` | Origin-validated WebSocket relay (`create_room`, `join_room`, `signal`), room-switch `peer_left`, and flood guards |
| `server/src/roomStore.js` | Bounded 2-peer room store with UUID v4 IDs, `MAX_ROOMS` cap, and 10-minute TTL active expiry |
| `server/src/rateLimiter.js` | Bounded sliding-window IP rate limiter for WebSocket upgrades and room creation |
| `client/public/crypto.js` | Native WebCrypto `AES-GCM-256`, Counter-IV, AAD, and incremental `StreamingSha256` |
| `client/public/rtc.js` | `/api/v1/ice` fetcher, `64 KB` frame packing/unpacking, backpressure constants, and Windows-safe filename sanitization |
| `client/public/app.js` | Sender/Receiver state machines, `#key` scrubbing, sequential `msgQueue`, `showSaveFilePicker`, and cancel handling |
| `client/public/index.html` & `style.css` | Accessible, responsive dark UI with zero inline scripts/styles |
| `tests/peertunnel_test.js` | **9 core tests:** CSP/CORS, CSWSH, 2-peer lock, `>64 KB` WS rejection, `MAX_ROOMS`, `PeerCrypto` tamper/order checks, `/api/v1/ice`, room-switch `peer_left`, rate limits, and `ROOM_EXPIRED` |
| `tests/server_edge_test.js` | **7 edge/config tests:** rate-limiter window + HTTP 429 contract, room-store expiry/leave roles, HTTP routes/CORS, TURN passthrough + HTTPS headers, signaling error envelopes + flood guard, WS path/rate limits, `ALLOWED_ORIGINS` gating |
| `tests/e2e/transfer.spec.js` | **3 Playwright E2E tests:** real two-tab multi-chunk transfer with byte + SHA-256 check of the download, invalid-key link rejection with `#` scrubbing, and missing-room error |
| `playwright.config.js` · `eslint.config.js` · `package.json` | Root tooling: Playwright, ESLint 10 flat config, c8 coverage, and `npm run verify` |
| `.github/workflows/ci.yml` | CI: lint + unit/coverage, Playwright E2E on Chromium, Docker build + hardened-runtime smoke test |
| `docs/TURN.md` · `SECURITY.md` · `CONTRIBUTING.md` · `CHANGELOG.md` | TURN setup guide, security policy & threat model, contribution guide, release history |
| `Dockerfile` · `docker-compose.yml` · `render.yaml` | Hardened read-only container (non-root) and optional Render blueprint |
| `assets/demo.gif` · `assets/screenshot.png` · `assets/peertunnel-preview.svg` | Demo recording, home screenshot, and architecture overview |

---

## ⚙️ Configuration & Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `5000` | HTTP & WebSocket server port |
| `TRUST_PROXY` | `false` *(auto `true` if `RENDER=true`)* | Enables `trust proxy` and extracts rightmost `X-Forwarded-For` IP |
| `FORCE_HTTPS` | `false` *(auto `true` if `RENDER=true`)* | Enables `Strict-Transport-Security` (HSTS) and CSP `upgrade-insecure-requests` |
| `ALLOWED_ORIGINS` | *(empty — same-host only)* | Comma-separated origin allowlist for CORS and WebSocket `Origin` validation |
| `MAX_ROOMS` | `5000` | Maximum concurrent active 2-peer rooms in `RoomStore` |
| `CREATE_ROOM_LIMIT` | `15` | Max `create_room` requests per IP per 60-second window |
| `TURN_URL` | *(unset)* | Optional TURN relay URL returned by `GET /api/v1/ice` (see [TURN guide](docs/TURN.md)) |
| `TURN_USERNAME` | *(unset)* | Optional TURN username when `TURN_URL` is configured |
| `TURN_CREDENTIAL` | *(unset)* | Optional TURN credential when `TURN_URL` is configured |

---

## 🛡️ Security Model & Known Limitations

### Security Guarantees
* **Zero Server File Storage:** File payloads travel strictly over WebRTC DataChannels; the signaling server only sees `roomId`, `SDP`, and `ICE` metadata (`<= 64 KB`).
* **Client-Only Key Isolation:** The 256-bit `AES-GCM` key stays in the URL `#` fragment (RFC 3986) and is scrubbed from browser history immediately upon load.
* **Authenticated & Ordered Chunks:** Counter-IV + chunk-index `AAD` + final `StreamingSha256` + byte-length verification ensure any tampered, dropped, or reordered frame aborts the transfer.

Full threat model, scope boundaries and a self-hoster hardening checklist live in [SECURITY.md](SECURITY.md).

### Honest Limitations
* **Strict NAT / Corporate Firewalls:** Without `TURN_URL` configured, direct P2P connections can be blocked on strict symmetric NAT or mobile CGNAT networks. See the [TURN setup guide](docs/TURN.md) for a relay fallback.
* **Both Peers Online:** Because nothing is stored on a server, the Sender tab must remain open until the Receiver finishes downloading and verifying the file.
* **Browser Disk-Streaming Support:** Chromium-based browsers stream directly to disk via `showSaveFilePicker`; browsers without File System Access API (such as Firefox and Safari) fall back to an in-memory `Blob` download, which is not ideal for very large files.
* **No Resume on Disconnect:** If either peer loses its connection mid-transfer, the transfer must be restarted from the beginning.
* **One File per Tunnel:** Files are sent one at a time — folders, multi-select and queued transfers are not supported yet.
* **In-Memory Single-Instance Rooms:** Rooms live in one process's RAM. Restarting the server drops active rooms, and running multiple instances requires sticky routing plus shared room state, which is not implemented.
* **Possession of the Link Is the Capability:** Anyone who gets the full share link before the room expires can join and download. There are no accounts or extra authentication by design.
* **No Hosted Demo Link:** This repository does not ship a public hosted instance (free-tier containers sleep and need a keep-alive cron). Run it locally in 30 seconds with Docker, or deploy your own copy — the included Render blueprint is optional.

---

## 🧪 Testing & Quality

| Layer | Command | What it proves | Coverage |
| :--- | :--- | :--- | :--- |
| **Lint** | `npm run lint` | ESLint 10 flat config across server, client scripts, tests and configs | 0 errors |
| **Unit, security & crypto** | `npm run test:unit` | 9 core tests + 7 edge/config tests against the real server, crypto engine and room store | **16/16** |
| **Coverage** | `npm run test:coverage` | The same 16 tests with c8 instrumentation of `server/src` | **~82% lines**, 80% branches, 87% functions |
| **Browser E2E** | `npm run test:e2e` | Playwright: real two-tab transfer of a 4-chunk file, downloaded bytes + SHA-256 compared, `#key` scrubbed, invalid-key and missing-room errors | **3/3** |
| **Docker smoke** | CI `docker` job | Image builds, runs with `--read-only` + `no-new-privileges`, passes `/api/v1/health`, sends CSP/nosniff headers and serves `/api/v1/ice` | every push |

### Run the full verification locally

```bash
npm ci
cd server && npm ci && cd ..
npx playwright install chromium   # skip if you set PLAYWRIGHT_CHANNEL=chrome
npm run verify                    # lint + coverage + Playwright E2E
```

`PLAYWRIGHT_CHANNEL=chrome npm run test:e2e` reuses an already-installed Chrome and skips the Chromium download (PowerShell: `$env:PLAYWRIGHT_CHANNEL='chrome'; npm run test:e2e`).

### What CI runs on every push and pull request

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) has three independent jobs on Node 20:

1. **`lint-and-unit`** — `npm run lint`, then `npm run test:coverage` (16 tests), uploads the coverage report as an artifact.
2. **`e2e`** — installs Playwright Chromium, boots the real signaling server, runs the 3 browser tests, uploads traces/reports on failure.
3. **`docker`** — builds the production image, starts it with a read-only root filesystem and `no-new-privileges`, then checks health, CSP/nosniff headers and the ICE endpoint.

---

## 🐳 Docker & Deploy

```bash
docker compose up --build   # http://localhost:5000, read-only rootfs, non-root user
```

The `Dockerfile` uses a two-stage `node:20-alpine` build, installs only production server dependencies (`npm ci --omit=dev`), runs as the unprivileged `node` user, and ships a `HEALTHCHECK` against `/api/v1/health`. `render.yaml` is an optional blueprint if you want to deploy your own instance; set `ALLOWED_ORIGINS` to your public origin and add `TURN_*` variables if your users are behind strict NAT (see [docs/TURN.md](docs/TURN.md)). No hosted demo is linked here on purpose — see the limitations above.

---

## 🌐 TURN Setup (Strict NAT / Corporate Networks)

Public STUN servers handle most home and mobile networks, but symmetric NAT, CGNAT and strict corporate firewalls block direct P2P. Point PeerTunnel at any TURN relay:

```bash
TURN_URL=turn:turn.example.com:3478?transport=udp \
TURN_USERNAME=peer \
TURN_CREDENTIAL=strong-random-password \
npm start
```

Add the same three variables to `docker-compose.yml` / your platform's secret store, restart, and verify:

```bash
curl -s http://localhost:5000/api/v1/ice
# ... "hasTurnFallback": true, with the TURN entry included in iceServers
```

TURN only relays DTLS-encrypted WebRTC packets, so the relay operator never sees file bytes or the AES key. Self-hosted coturn config, managed-provider options, firewall ports and security notes are in **[docs/TURN.md](docs/TURN.md)**.

---

## 🤝 Contributing, Security & License

- **Contributing:** development setup, the `npm run verify` workflow, coding guidelines and demo-asset notes are in [CONTRIBUTING.md](CONTRIBUTING.md).
- **Security:** do not open public issues for exploitable bugs — follow [SECURITY.md](SECURITY.md).
- **Release history:** see [CHANGELOG.md](CHANGELOG.md) (`v1.0.0`, 2026-12-26).
- **License:** [MIT](LICENSE).

---

## 👨‍💻 Author

<div align="center">

### Atul Kumar
**Computer Science Student @ PIET Jaipur (2024–2028) • Red Hat Intern • Salesforce Developer**

[![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Atulkumar5772)
&nbsp;
[![LinkedIn](https://img.shields.io/badge/LinkedIn-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/atul-kumar-454b34380/)

</div>
