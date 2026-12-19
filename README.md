<div align="center">

# ⚡ PeerTunnel
### Zero-Knowledge Browser-to-Browser Encrypted File Transfer

[![WebRTC P2P](https://img.shields.io/badge/WebRTC-Direct_P2P-06b6d4?style=for-the-badge&logo=webrtc&logoColor=white)](client/public/rtc.js)
[![AES-GCM-256](https://img.shields.io/badge/Encryption-AES--GCM--256-10b981?style=for-the-badge&logo=lock&logoColor=white)](client/public/crypto.js)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Tests](https://img.shields.io/badge/Tests-9%2F9_Passing-10b981?style=for-the-badge)](tests/peertunnel_test.js)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](LICENSE)

<br>

<img src="assets/peertunnel-preview.svg" alt="PeerTunnel WebRTC P2P Encrypted File Transfer Architecture" width="100%"/>

<br>

**Send any file directly from your browser to another device with zero server storage and no cloud upload limits.**  
Under the hood, PeerTunnel pairs a hardened WebSocket signaling relay (`SDP` + `ICE`) with a direct WebRTC DataChannel that streams `64 KB` `AES-GCM-256` encrypted slices straight to disk, keeping the decryption key strictly inside the URL `#` fragment.

</div>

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
| `tests/peertunnel_test.js` | **9-test** automated suite covering CSP/CORS, CSWSH, 2-peer lock, `>64 KB` WS rejection, `MAX_ROOMS`, `PeerCrypto` tamper/order checks, `/api/v1/ice`, room-switch `peer_left`, `create_room` rate limits, and `ROOM_EXPIRED` |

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
| `TURN_URL` | *(unset)* | Optional TURN relay URL returned by `GET /api/v1/ice` |
| `TURN_USERNAME` | *(unset)* | Optional TURN username when `TURN_URL` is configured |
| `TURN_CREDENTIAL` | *(unset)* | Optional TURN credential when `TURN_URL` is configured |

---

## 🛡️ Security Model & Known Limitations

### Security Guarantees
* **Zero Server File Storage:** File payloads travel strictly over WebRTC DataChannels; the signaling server only sees `roomId`, `SDP`, and `ICE` metadata (`<= 64 KB`).
* **Client-Only Key Isolation:** The 256-bit `AES-GCM` key stays in the URL `#` fragment (RFC 3986) and is scrubbed from browser history immediately upon load.
* **Authenticated & Ordered Chunks:** Counter-IV + chunk-index `AAD` + final `StreamingSha256` + byte-length verification ensure any tampered, dropped, or reordered frame aborts the transfer.

### Honest Limitations
* **Strict NAT / Corporate Firewalls:** Without `TURN_URL` configured, direct P2P connections can be blocked on strict symmetric NAT or mobile CGNAT networks.
* **Both Peers Online:** Because nothing is stored on a server, the Sender tab must remain open until the Receiver finishes downloading and verifying the file.
* **Browser Disk-Streaming Support:** Chromium-based browsers stream directly to disk via `showSaveFilePicker`; browsers without File System Access API (such as Firefox and Safari) fall back to an in-memory `Blob` download.

---

## 💻 Quick Start

### 1. Local Development
```bash
cd server
npm install
npm start
```
Open **`http://localhost:5000`** in two browser tabs (or share the generated link across devices over HTTPS).

### 2. Run Automated Security & Crypto Tests (9/9)
```bash
cd server
npm test
```

### 3. Docker (Hardened Read-Only Container)
```bash
docker compose up --build
```
Serves on `http://localhost:5000` with `no-new-privileges:true` and a `read_only` root filesystem.

### 4. Deploy on Render
PeerTunnel includes [`render.yaml`](render.yaml) configured for Docker deployment with `/api/v1/health` checks and automatic `RENDER=true` proxy/HTTPS header handling.

---

## 👨‍💻 Author

<div align="center">

### Atul Kumar
**Computer Science Student @ PIET Jaipur (2024–2028) • Red Hat Intern • Salesforce Developer**

[![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Atulkumar5772)
&nbsp;
[![LinkedIn](https://img.shields.io/badge/LinkedIn-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/atul-kumar-454b34380/)

</div>
