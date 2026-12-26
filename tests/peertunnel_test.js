const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const { WebSocket } = require('../server/node_modules/ws');
const { createServer } = require('../server/src/server');
const RoomStore = require('../server/src/roomStore');

function httpGet(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method: 'GET', headers }, (res) => {
      let body = '';
      res.on('data', c => { body += c; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(body), raw: body });
        } catch (_) {
          resolve({ status: res.statusCode, headers: res.headers, body: null, raw: body });
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function connectWs(port, headers = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
    ws.once('unexpected-response', (_, res) => {
      const err = new Error(`HTTP ${res.statusCode}`);
      err.statusCode = res.statusCode;
      reject(err);
    });
  });
}

function nextMessage(ws) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('WS message timeout')), 3000);
    ws.once('message', (data) => {
      clearTimeout(timer);
      resolve(JSON.parse(data.toString('utf8')));
    });
  });
}

async function runTests() {
  console.log("============================================================");
  console.log("🧪 RUNNING PEERTUNNEL SECURITY, SIGNALING & CRYPTO TEST SUITE");
  console.log("============================================================\n");

  const { httpServer, wss, roomStore, wsRateLimiter } = createServer({
    trustProxy: false,
    forceHttps: false
  });

  await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
  const port = httpServer.address().port;

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`✅ TEST ${total} PASSED: ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ TEST ${total} FAILED: ${name}`);
      console.error(`   Reason: ${err.message}`);
    }
  }

  try {
    // 1. Healthcheck & CSP & CORS
    await test("Healthcheck, strict CORS, CSP (no unsafe-inline), and /api 404", async () => {
      const health = await httpGet(port, '/api/v1/health', { Origin: 'https://evil-attacker.example' });
      assert.strictEqual(health.status, 200);
      assert.strictEqual(health.body.data.status, 'HEALTHY');
      assert.strictEqual(health.headers['access-control-allow-origin'], undefined);

      const home = await httpGet(port, '/');
      assert.strictEqual(home.status, 200);
      assert.ok((home.headers['cache-control'] || '').includes('no-store'));
      assert.ok(!(home.headers['content-security-policy'] || '').includes('unsafe-inline'));

      const api404 = await httpGet(port, '/api');
      assert.strictEqual(api404.status, 404);
      assert.strictEqual(api404.body.error.code, 'ENDPOINT_NOT_FOUND');
    });

    // 2. WebSocket Origin Hijacking (CSWSH) Rejection
    await test("WebSocket blocks untrusted cross-site Origin (403 CSWSH defense)", async () => {
      let rejectedStatus = null;
      try {
        await connectWs(port, { Origin: 'https://evil-attacker.example' });
      } catch (err) {
        rejectedStatus = err.statusCode;
      }
      assert.strictEqual(rejectedStatus, 403);
    });

    // 3. Room Creation, 2-Peer Join, Signaling Relay, 3rd-Peer ROOM_FULL & Disconnect
    await test("2-peer room lock, SDP/ICE relay, 3rd-peer ROOM_FULL, and peer_left", async () => {
      const sender = await connectWs(port);
      sender.send(JSON.stringify({ type: 'create_room' }));
      const created = await nextMessage(sender);
      assert.strictEqual(created.type, 'room_created');
      const roomId = created.roomId;

      const receiver = await connectWs(port);
      const senderPeerJoinPromise = nextMessage(sender);
      receiver.send(JSON.stringify({ type: 'join_room', roomId }));

      const joined = await nextMessage(receiver);
      const senderNotified = await senderPeerJoinPromise;
      assert.strictEqual(joined.type, 'room_joined');
      assert.strictEqual(senderNotified.type, 'peer_joined');

      // 3rd peer must be rejected with ROOM_FULL
      const intruder = await connectWs(port);
      intruder.send(JSON.stringify({ type: 'join_room', roomId }));
      const fullErr = await nextMessage(intruder);
      assert.strictEqual(fullErr.type, 'error');
      assert.strictEqual(fullErr.code, 'ROOM_FULL');
      intruder.close();

      // Signaling relay: sender -> receiver
      const rxSignalPromise = nextMessage(receiver);
      sender.send(JSON.stringify({ type: 'signal', signalType: 'offer', data: { sdp: 'v=0...' } }));
      const relayed = await rxSignalPromise;
      assert.strictEqual(relayed.type, 'signal');
      assert.strictEqual(relayed.signalType, 'offer');
      assert.strictEqual(relayed.data.sdp, 'v=0...');

      // Sender disconnect notifies receiver
      const leftPromise = nextMessage(receiver);
      sender.close();
      const leftMsg = await leftPromise;
      assert.strictEqual(leftMsg.type, 'peer_left');
      receiver.close();
    });

    // 4. Oversized WS payload (> 64 KB) rejected
    await test("WebSocket rejects oversized signaling payload (> 64 KB)", async () => {
      const ws = await connectWs(port);
      const closedPromise = new Promise(resolve => ws.once('close', (code) => resolve(code)));
      ws.send(JSON.stringify({ type: 'create_room', junk: 'A'.repeat(70000) }));
      const closeCode = await closedPromise;
      assert.strictEqual(closeCode, 1009); // 1009 Message Too Big
    });

    // 5. Bounded RoomStore Capacity (OOM DoS Defense)
    await test("RoomStore enforces maxRooms capacity bound", async () => {
      const bounded = new RoomStore({ maxRooms: 2 });
      assert.strictEqual(bounded.createRoom({}).ok, true);
      assert.strictEqual(bounded.createRoom({}).ok, true);
      const third = bounded.createRoom({});
      assert.strictEqual(third.ok, false);
      assert.strictEqual(third.code, 'CAPACITY_REACHED');
      bounded.stop();
    });

    // 6. PeerCrypto AES-GCM-256 + Counter-IV + AAD Chunk Reorder/Tamper Detection + SHA-256
    await test("PeerCrypto AES-GCM-256 Counter-IV + AAD rejects chunk tampering/reordering", async () => {
      const code = fs.readFileSync(path.join(__dirname, '..', 'client', 'public', 'crypto.js'), 'utf8');
      // Use host-realm typed-array constructors so Node 20's WebCrypto realm
      // checks accept buffers created by the vm-loaded client code.
      const ctx = {
        window: { crypto: crypto.webcrypto },
        TextEncoder,
        TextDecoder,
        Uint8Array,
        Uint32Array,
        DataView,
        ArrayBuffer,
        btoa: s => Buffer.from(s, 'binary').toString('base64'),
        atob: s => Buffer.from(s, 'base64').toString('binary')
      };
      vm.runInNewContext(code + ';globalThis.PC=PeerCrypto;', ctx);
      const PC = ctx.PC;

      const { keyObj, keyBase64Url } = await PC.generateKey();
      assert.strictEqual(PC.isValidKey(keyBase64Url), true);
      const rxKey = await PC.importKey(keyBase64Url);
      const prefix = PC.generateSessionPrefix();

      const plain = new TextEncoder().encode("Chunk-0-Payload-Data").buffer;
      const enc0 = await PC.encryptChunk(keyObj, prefix, 0, plain);

      // Valid chunkIndex 0 decrypts cleanly
      const dec0 = await PC.decryptChunk(rxKey, prefix, 0, enc0);
      assert.strictEqual(new TextDecoder().decode(dec0), "Chunk-0-Payload-Data");

      // Reordered / wrong chunkIndex 1 must fail AAD + IV verification
      let failedReorder = false;
      try {
        await PC.decryptChunk(rxKey, prefix, 1, enc0);
      } catch (_) {
        failedReorder = true;
      }
      assert.strictEqual(failedReorder, true);

      // SHA-256 check
      const hash = await PC.sha256Hex(plain);
      assert.strictEqual(hash.length, 64);

      // Incremental StreamingSha256 matches Node crypto across multi-chunk & empty inputs
      const emptyHasher = new PC.StreamingSha256();
      assert.strictEqual(emptyHasher.digestHex(), crypto.createHash('sha256').update('').digest('hex'));

      const bigBuf = crypto.randomBytes(150000);
      const streamHasher = new PC.StreamingSha256();
      streamHasher.update(bigBuf.subarray(0, 65536));
      streamHasher.update(bigBuf.subarray(65536, 131072));
      streamHasher.update(bigBuf.subarray(131072));
      const expectedHex = crypto.createHash('sha256').update(bigBuf).digest('hex');
      assert.strictEqual(streamHasher.digestHex(), expectedHex);
      // Idempotent second digestHex() call + update-after-digest guard
      assert.strictEqual(streamHasher.digestHex(), expectedHex);
      assert.throws(() => streamHasher.update(new Uint8Array([1])));

      // PeerRTC sanitizeFilename & packFrame bounds
      const rtcCode = fs.readFileSync(path.join(__dirname, '..', 'client', 'public', 'rtc.js'), 'utf8');
      const rtcCtx = {};
      vm.runInNewContext(rtcCode + ';globalThis.PR=PeerRTC;', rtcCtx);
      assert.strictEqual(rtcCtx.PR.sanitizeFilename('CON.txt'), '_CON.txt');
      assert.strictEqual(rtcCtx.PR.sanitizeFilename('report.pdf...  '), 'report.pdf');
      assert.throws(() => rtcCtx.PR.packFrame(-1, new ArrayBuffer(16)), /chunkIndex out of uint32 bounds/);
    });

    // 7. GET /api/v1/ice returns STUN configuration + X-Powered-By disabled
    await test("GET /api/v1/ice returns STUN config & X-Powered-By is disabled", async () => {
      const iceRes = await httpGet(port, '/api/v1/ice');
      assert.strictEqual(iceRes.status, 200);
      assert.strictEqual(iceRes.headers['x-powered-by'], undefined);
      assert.ok(Array.isArray(iceRes.body.data.iceServers));
      assert.ok(iceRes.body.data.iceServers.length >= 3);
    });

    // 8. Room switch notifies old peer with peer_left
    await test("Switching rooms via create_room notifies previous peer with peer_left", async () => {
      const sender = await connectWs(port);
      sender.send(JSON.stringify({ type: 'create_room' }));
      const created = await nextMessage(sender);

      const receiver = await connectWs(port);
      const joinAck = nextMessage(sender);
      receiver.send(JSON.stringify({ type: 'join_room', roomId: created.roomId }));
      await nextMessage(receiver);
      await joinAck;

      const leftPromise = nextMessage(receiver);
      sender.send(JSON.stringify({ type: 'create_room' }));
      const leftMsg = await leftPromise;
      assert.strictEqual(leftMsg.type, 'peer_left');
      sender.close();
      receiver.close();
    });

    // 9. Per-socket create_room rate limit + active RoomStore expiry notification
    await test("create_room rate limiting blocks room exhaustion & expired rooms notify peers", async () => {
      // Active expiry notification
      const expStore = new RoomStore({ roomTtlMs: 30 });
      let notified = false;
      const fakeSocket = {
        readyState: 1,
        roomId: 'x',
        send: (msg) => {
          const parsed = JSON.parse(msg);
          if (parsed.code === 'ROOM_EXPIRED') notified = true;
        },
        close: () => {}
      };
      expStore.onExpire = (room) => {
        if (room.sender) {
          room.sender.send(JSON.stringify({ type: 'error', code: 'ROOM_EXPIRED' }));
        }
      };
      expStore.createRoom(fakeSocket);
      await new Promise(r => setTimeout(r, 60));
      expStore.sweepExpired();
      assert.strictEqual(notified, true);
      expStore.stop();

      // create_room rate limit (default 15/min; we already created 1 room earlier, so 16th in window triggers RATE_LIMIT_EXCEEDED)
      const ws = await connectWs(port);
      let rateLimited = false;
      for (let i = 0; i < 20; i++) {
        ws.send(JSON.stringify({ type: 'create_room' }));
        const reply = await nextMessage(ws);
        if (reply.type === 'error' && reply.code === 'RATE_LIMIT_EXCEEDED') {
          rateLimited = true;
          break;
        }
      }
      ws.close();
      assert.strictEqual(rateLimited, true);
    });
  } finally {
    roomStore.stop();
    wsRateLimiter.stop();
    wss.close();
    await new Promise(resolve => httpServer.close(resolve));
  }

  console.log("\n============================================================");
  const summary = passed === total ? "100% SUCCESS" : `${total - passed} FAILED`;
  console.log(`🏁 TEST SUITE COMPLETED: ${passed}/${total} PASSED (${summary})`);
  console.log("============================================================\n");

  if (passed !== total) process.exit(1);
}

runTests().catch(err => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
