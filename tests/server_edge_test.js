const assert = require('assert');
const crypto = require('crypto');
const http = require('http');
const { WebSocket } = require('../server/node_modules/ws');
const RateLimiter = require('../server/src/rateLimiter');
const RoomStore = require('../server/src/roomStore');
const { createServer } = require('../server/src/server');

function request(port, method, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: reqPath, method, headers }, (res) => {
      let raw = '';
      res.on('data', c => { raw += c; });
      res.on('end', () => {
        let body = null;
        try { body = JSON.parse(raw); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, body, raw });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function connectWs(port, { path = '/ws', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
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

async function expectError(ws, payload, expectedCode) {
  const replyPromise = nextMessage(ws);
  ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
  const reply = await replyPromise;
  assert.strictEqual(reply.type, 'error');
  assert.strictEqual(reply.code, expectedCode);
  return reply;
}

async function withServer(options, fn) {
  const ctx = createServer(options);
  await new Promise(resolve => ctx.httpServer.listen(0, '127.0.0.1', resolve));
  const port = ctx.httpServer.address().port;
  try {
    await fn({ ...ctx, port });
  } finally {
    for (const client of ctx.wss.clients) {
      try { client.terminate(); } catch (_) {}
    }
    ctx.roomStore.stop();
    ctx.wsRateLimiter.stop();
    ctx.wss.close();
    await new Promise(resolve => ctx.httpServer.close(resolve));
  }
}

async function runTests() {
  console.log("============================================================");
  console.log("🧪 RUNNING PEERTUNNEL SERVER EDGE-CASE & CONFIG TEST SUITE");
  console.log("============================================================\n");

  let passed = 0;
  let total = 0;

  async function test(name, fn) {
    total++;
    try {
      await fn();
      console.log(`✅ EDGE TEST ${total} PASSED: ${name}`);
      passed++;
    } catch (err) {
      console.error(`❌ EDGE TEST ${total} FAILED: ${name}`);
      console.error(`   Reason: ${err.message}`);
    }
  }

  // 1. RateLimiter window, eviction and middleware contract
  await test("RateLimiter enforces sliding window, evicts old IPs and emits HTTP 429 headers", async () => {
    const limiter = new RateLimiter(2, 60);
    assert.strictEqual(limiter.checkIp('10.0.0.1').allowed, true);
    assert.strictEqual(limiter.checkIp('10.0.0.1').allowed, true);
    const blocked = limiter.checkIp('10.0.0.1');
    assert.strictEqual(blocked.allowed, false);
    assert.strictEqual(blocked.remaining, 0);
    assert.ok(blocked.retryAfterSec >= 1);
    await new Promise(r => setTimeout(r, 80));
    assert.strictEqual(limiter.checkIp('10.0.0.1').allowed, true);
    limiter.stop();

    const bounded = new RateLimiter(5, 1000, 2);
    bounded.checkIp('a');
    bounded.checkIp('b');
    bounded.checkIp('c');
    assert.ok(bounded.hits.size <= 2);
    bounded.stop();

    const mwLimiter = new RateLimiter(1, 60000);
    const middleware = mwLimiter.middleware();
    const headers = {};
    let statusCode = 200;
    let jsonBody = null;
    let nextCalled = false;
    const res = {
      setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
      status: (code) => { statusCode = code; return res; },
      json: (body) => { jsonBody = body; return res; }
    };

    middleware({ ip: '9.9.9.9' }, res, () => { nextCalled = true; });
    assert.strictEqual(nextCalled, true);
    assert.strictEqual(headers['ratelimit-limit'], '1');
    assert.strictEqual(headers['ratelimit-remaining'], '0');

    nextCalled = false;
    middleware({ ip: '9.9.9.9', socket: {} }, res, () => { nextCalled = true; });
    assert.strictEqual(nextCalled, false);
    assert.strictEqual(statusCode, 429);
    assert.strictEqual(jsonBody.error.code, 'RATE_LIMIT_EXCEEDED');
    assert.ok(Number(headers['retry-after']) >= 1);
    mwLimiter.stop();
  });

  // 2. RoomStore edge branches
  await test("RoomStore handles invalid IDs, expiry on join, leave roles and getPeer edge cases", async () => {
    const sender = { name: 'sender' };
    const receiver = { name: 'receiver' };
    const store = new RoomStore({ roomTtlMs: 60000 });

    assert.strictEqual(store.joinRoom('not-a-uuid', receiver).code, 'INVALID_ROOM_ID');
    assert.strictEqual(store.joinRoom(crypto.randomUUID(), receiver).code, 'ROOM_NOT_FOUND');
    assert.strictEqual(store.getPeer(crypto.randomUUID(), sender), null);

    const created = store.createRoom(sender);
    assert.strictEqual(created.ok, true);
    assert.strictEqual(store.getPeer(created.roomId, {}), null);
    assert.strictEqual(store.getPeer(created.roomId, sender), null); // no receiver yet

    assert.strictEqual(store.joinRoom(created.roomId, receiver).ok, true);
    assert.strictEqual(store.getPeer(created.roomId, sender), receiver);
    assert.strictEqual(store.getPeer(created.roomId, receiver), sender);
    assert.strictEqual(store.leaveRoom(created.roomId, {}), null);

    const receiverLeft = store.leaveRoom(created.roomId, receiver);
    assert.deepStrictEqual(receiverLeft, { role: 'receiver', peerToNotify: sender });
    assert.strictEqual(store.getPeer(created.roomId, sender), null);

    assert.strictEqual(store.joinRoom(created.roomId, receiver).ok, true);
    const senderLeft = store.leaveRoom(created.roomId, sender);
    assert.deepStrictEqual(senderLeft, { role: 'sender', peerToNotify: receiver });
    assert.strictEqual(store.rooms.has(created.roomId), false);
    assert.strictEqual(store.leaveRoom(created.roomId, sender), null);
    store.stop();
    assert.strictEqual(store.rooms.size, 0);

    const expStore = new RoomStore({ roomTtlMs: 20 });
    let expiredRoom = null;
    expStore.onExpire = (room) => { expiredRoom = room; };
    const expCreated = expStore.createRoom(sender);
    await new Promise(r => setTimeout(r, 50));
    const expired = expStore.joinRoom(expCreated.roomId, receiver);
    assert.strictEqual(expired.code, 'ROOM_EXPIRED');
    assert.ok(expiredRoom && expiredRoom.id === expCreated.roomId);
    assert.strictEqual(expStore.rooms.has(expCreated.roomId), false);
    expStore.stop();
  });

  // 3. HTTP routing, static assets, 404 envelopes and same-origin CORS
  await test("HTTP routes: favicon 204, SPA /r/:id, static assets, 404 envelopes and same-origin CORS", async () => {
    await withServer({ trustProxy: false, forceHttps: false }, async ({ port }) => {
      const favicon = await request(port, 'GET', '/favicon.ico');
      assert.strictEqual(favicon.status, 204);

      const roomId = crypto.randomUUID();
      const spa = await request(port, 'GET', `/r/${roomId}`);
      assert.strictEqual(spa.status, 200);
      assert.ok(spa.raw.includes('PeerTunnel'));
      assert.ok((spa.headers['cache-control'] || '').includes('no-store'));

      const staticJs = await request(port, 'GET', '/crypto.js');
      assert.strictEqual(staticJs.status, 200);
      assert.ok((staticJs.headers['content-type'] || '').includes('javascript'));

      const unknown = await request(port, 'GET', '/does-not-exist');
      assert.strictEqual(unknown.status, 404);
      assert.strictEqual(unknown.body.error.code, 'NOT_FOUND');

      const unknownApi = await request(port, 'GET', '/api/v1/nope');
      assert.strictEqual(unknownApi.status, 404);
      assert.strictEqual(unknownApi.body.error.code, 'ENDPOINT_NOT_FOUND');

      const sameOrigin = await request(port, 'GET', '/api/v1/health', { Origin: `http://127.0.0.1:${port}` });
      assert.strictEqual(sameOrigin.headers['access-control-allow-origin'], `http://127.0.0.1:${port}`);

      const noOrigin = await request(port, 'GET', '/api/v1/health');
      assert.strictEqual(noOrigin.headers['access-control-allow-origin'], undefined);

      const badOrigin = await request(port, 'GET', '/api/v1/health', { Origin: 'https://evil.example' });
      assert.strictEqual(badOrigin.headers['access-control-allow-origin'], undefined);
    });
  });

  // 4. TURN config passthrough + HTTPS-only headers
  await test("TURN env vars surface in /api/v1/ice and FORCE_HTTPS enables HSTS + CSP upgrade-insecure-requests", async () => {
    const prev = {
      TURN_URL: process.env.TURN_URL,
      TURN_USERNAME: process.env.TURN_USERNAME,
      TURN_CREDENTIAL: process.env.TURN_CREDENTIAL
    };
    process.env.TURN_URL = 'turn:turn.example.org:3478';
    process.env.TURN_USERNAME = 'peer';
    process.env.TURN_CREDENTIAL = 'secret-turn-pass';
    try {
      await withServer({ trustProxy: false, forceHttps: true }, async ({ port }) => {
        const ice = await request(port, 'GET', '/api/v1/ice');
        assert.strictEqual(ice.body.data.hasTurnFallback, true);
        const turn = ice.body.data.iceServers.find(s => s.urls === 'turn:turn.example.org:3478');
        assert.ok(turn);
        assert.strictEqual(turn.username, 'peer');
        assert.strictEqual(turn.credential, 'secret-turn-pass');

        const home = await request(port, 'GET', '/');
        assert.ok((home.headers['content-security-policy'] || '').includes('upgrade-insecure-requests'));
        assert.ok((home.headers['strict-transport-security'] || '').includes('max-age=31536000'));
      });
    } finally {
      for (const key of Object.keys(prev)) {
        if (prev[key] === undefined) delete process.env[key];
        else process.env[key] = prev[key];
      }
    }
  });

  // 5. Signaling protocol error envelopes + per-socket flood guard
  await test("Signaling returns precise error codes for malformed, unknown, out-of-order and flooding messages", async () => {
    await withServer({ trustProxy: false, forceHttps: false }, async ({ port }) => {
      const ws = await connectWs(port);
      try {
        await expectError(ws, '{not-json', 'INVALID_JSON');
        await expectError(ws, { hello: 'world' }, 'INVALID_MESSAGE');
        await expectError(ws, { type: 'bogus' }, 'UNKNOWN_TYPE');
        await expectError(ws, { type: 'join_room', roomId: 42 }, 'INVALID_ROOM_ID');
        await expectError(ws, { type: 'join_room', roomId: crypto.randomUUID() }, 'ROOM_NOT_FOUND');
        await expectError(ws, { type: 'signal', signalType: 'offer', data: {} }, 'NOT_IN_ROOM');

        ws.send(JSON.stringify({ type: 'create_room' }));
        const created = await nextMessage(ws);
        assert.strictEqual(created.type, 'room_created');
        await expectError(ws, { type: 'signal', signalType: 'evil', data: {} }, 'INVALID_SIGNAL');
        await expectError(ws, { type: 'signal', signalType: 'offer', data: { sdp: 'v=0' } }, 'PEER_NOT_READY');
      } finally {
        ws.close();
      }

      // Fresh socket: 120 messages per 10 s are allowed, the 121st is rejected by the flood guard.
      const flooder = await connectWs(port);
      try {
        for (let i = 0; i < 120; i++) {
          const replyPromise = nextMessage(flooder);
          flooder.send(JSON.stringify({ type: 'bogus' }));
          const reply = await replyPromise;
          assert.strictEqual(reply.code, 'UNKNOWN_TYPE');
        }
        const floodReply = nextMessage(flooder);
        flooder.send(JSON.stringify({ type: 'bogus' }));
        assert.strictEqual((await floodReply).code, 'RATE_LIMIT_EXCEEDED');
      } finally {
        flooder.close();
      }
    });
  });

  // 6. WS upgrade path validation + connection rate limiting
  await test("WebSocket upgrade rejects unknown paths (404) and rate-limits connections (429)", async () => {
    await withServer({ trustProxy: false, forceHttps: false }, async ({ port }) => {
      let status = null;
      try {
        await connectWs(port, { path: '/not-ws' });
      } catch (err) {
        status = err.statusCode;
      }
      assert.strictEqual(status, 404);
    });

    await withServer(
      { trustProxy: false, forceHttps: false, wsRateLimiter: new RateLimiter(1, 60000) },
      async ({ port }) => {
        const first = await connectWs(port);
        let status = null;
        try {
          await connectWs(port);
        } catch (err) {
          status = err.statusCode;
        }
        assert.strictEqual(status, 429);
        first.close();
      }
    );
  });

  // 7. ALLOWED_ORIGINS allowlist gates both CORS and WebSocket upgrades
  await test("ALLOWED_ORIGINS allowlist gates CORS and WebSocket origins", async () => {
    const prev = process.env.ALLOWED_ORIGINS;
    process.env.ALLOWED_ORIGINS = 'https://allowed.example';
    try {
      await withServer({ trustProxy: false, forceHttps: false }, async ({ port }) => {
        const allowedCors = await request(port, 'GET', '/api/v1/health', { Origin: 'https://allowed.example' });
        assert.strictEqual(allowedCors.headers['access-control-allow-origin'], 'https://allowed.example');

        const sameHostBlocked = await request(port, 'GET', '/api/v1/health', { Origin: `http://127.0.0.1:${port}` });
        assert.strictEqual(sameHostBlocked.headers['access-control-allow-origin'], undefined);

        const wsAllowed = await connectWs(port, { headers: { Origin: 'https://allowed.example' } });
        try {
          const createdPromise = nextMessage(wsAllowed);
          wsAllowed.send(JSON.stringify({ type: 'create_room' }));
          assert.strictEqual((await createdPromise).type, 'room_created');
        } finally {
          wsAllowed.close();
        }

        let status = null;
        try {
          await connectWs(port, { headers: { Origin: 'https://evil.example' } });
        } catch (err) {
          status = err.statusCode;
        }
        assert.strictEqual(status, 403);
      });
    } finally {
      if (prev === undefined) delete process.env.ALLOWED_ORIGINS;
      else process.env.ALLOWED_ORIGINS = prev;
    }
  });

  console.log("\n============================================================");
  const summary = passed === total ? "100% SUCCESS" : `${total - passed} FAILED`;
  console.log(`🏁 EDGE TEST SUITE COMPLETED: ${passed}/${total} PASSED (${summary})`);
  console.log("============================================================\n");

  if (passed !== total) process.exit(1);
}

runTests().catch(err => {
  console.error("Edge test runner crashed:", err);
  process.exit(1);
});
