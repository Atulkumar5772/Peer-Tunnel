<div align="center">

# ⚡ PeerTunnel
### Zero-Knowledge Browser-to-Browser Encrypted File Transfer

[![WebRTC P2P](https://img.shields.io/badge/WebRTC-Direct_P2P-06b6d4?style=for-the-badge&logo=webrtc&logoColor=white)](client/public/rtc.js)
[![AES-GCM-256](https://img.shields.io/badge/Encryption-AES--GCM--256-10b981?style=for-the-badge&logo=lock&logoColor=white)](client/public/crypto.js)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)
[![Tests](https://img.shields.io/badge/Tests-6%2F6_Passing-10b981?style=for-the-badge)](tests/peertunnel_test.js)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](LICENSE)

<br>

<img src="assets/peertunnel-preview.svg" alt="PeerTunnel WebRTC P2P Encrypted File Transfer Architecture" width="100%"/>

<br>

*Direct peer-to-peer encrypted file streaming between browsers using **WebRTC DataChannels** and **WebCrypto AES-GCM-256**. **Zero bytes** of any file ever touch or get stored on a server.*

</div>

---

## 📌 Why PeerTunnel Exists

Cloud file-sharing tools (WeTransfer, Google Drive, Slack) force files through third-party servers, enforce upload size limits, and retain unencrypted or server-decryptable copies. **PeerTunnel** establishes an encrypted browser-to-browser tunnel where the backend only relays lightweight WebRTC signaling (`SDP` + `ICE`), while files stream directly between peers.

| Capability | Cloud Upload Tools | ⚡ PeerTunnel |
| :--- | :--- | :--- |
| **Server Storage** | Uploaded & stored on cloud disk | **0 Bytes Stored (Direct P2P)** |
| **Encryption Key Control** | Server-side / Account-tied | **URL `#` Anchor (RFC 3986, Client-Only)** |
| **Chunk Integrity** | Transport-level only | **Per-Chunk Counter-IV + AAD + SHA-256** |
| **Large File Flow Control** | Slow upload-then-download | **64 KB Streaming + Backpressure** |

---

## ✨ Engineering Highlights

* **🔐 Double-Layered E2EE (`AES-GCM-256` + DTLS):** Every 64 KB chunk is encrypted in the browser with a 256-bit key isolated in the URL `#` fragment (`window.location.hash`), scrubbed from browser history immediately on load.
* **🛡️ Collision-Free Counter-IV + Chunk AAD:** Uses `[4-byte random session prefix] + [8-byte big-endian chunkIndex]` as a unique 96-bit IV and binds `chunkIndex` as AEAD Additional Authenticated Data (`AAD`) to prevent chunk reordering, dropping, or replay.
* **⚡ Backpressure-Controlled Streaming:** Reads files in 64 KB slices (`file.slice`) and pauses/resumes via `RTCDataChannel.bufferedAmountLowThreshold` (`256 KB` high / `64 KB` low) so large files transfer smoothly without memory spikes.
* **✅ End-to-End SHA-256 Verification:** Sender computes the file's SHA-256 digest and Receiver verifies exact checksum equality before downloading.
* **🔒 Hardened Signaling Server (`ws` + `express`):** Strict WebSocket `Origin` check (CSWSH protection), 2-peer room lock (`ROOM_FULL` on 3rd peer), 64 KB max signaling frame limit, bounded rooms map with 10-minute TTL, Helmet CSP (zero `unsafe-inline`), and sliding-window rate limiting.

---

## 📂 Project Structure

| Path | Role |
| :--- | :--- |
| `server/src/server.js` | Hardened Express HTTP + WebSocket server with strict CSP, CORS, and graceful shutdown |
| `server/src/signaling.js` | Origin-validated WebRTC signaling relay (`create_room`, `join_room`, `signal`) |
| `server/src/roomStore.js` | Bounded 2-peer room store with UUID v4 IDs and 10-minute TTL sweeper |
| `server/src/rateLimiter.js` | Bounded sliding-window rate limiter for WebSocket upgrades |
| `client/public/crypto.js` | Native WebCrypto `AES-GCM-256`, Counter-IV, AAD, and SHA-256 helpers |
| `client/public/rtc.js` | WebRTC `ICE` config, 64 KB chunk framing, and speed/ETA formatting |
| `client/public/app.js` | Sender/Receiver state machines, `#key` scrubbing, backpressure loop, and progress UI |
| `tests/peertunnel_test.js` | 6-test automated security, CSWSH, room-lock, and crypto verification suite |

---

## 💻 Quick Start

### 1. Start Signaling Server & Web App
```bash
cd server
npm install
npm start
```
Open **`http://localhost:5000`** in two browser tabs (or share the generated link across devices on HTTPS).

### 2. Run Automated Security & Crypto Tests
```bash
cd server
npm test
```

### 3. Run with Docker
```bash
docker compose up --build
```

---

## 👨‍💻 Author

<div align="center">

### Atul Kumar
**Computer Science Student @ PIET Jaipur (2024–2028) • Red Hat Intern • Salesforce Developer**

[![GitHub](https://img.shields.io/badge/GitHub-181717?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Atulkumar5772)
&nbsp;
[![LinkedIn](https://img.shields.io/badge/LinkedIn-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/atul-kumar-454b34380/)

</div>
