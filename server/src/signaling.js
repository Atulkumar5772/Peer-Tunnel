/**
 * PeerTunnel: Hardened WebRTC Signaling Server (WebSocket)
 *
 * Security:
 * - Validates WebSocket Origin header (blocks Cross-Site WebSocket Hijacking / CSWSH)
 * - Enforces 64 KB max signaling payload (never carries file data)
 * - Enforces strict 2-peer room isolation and per-IP connection rate limiting
 */

const { WebSocketServer } = require('ws');
const RateLimiter = require('./rateLimiter');

const MAX_SIGNAL_PAYLOAD_BYTES = 64 * 1024; // 64 KB
const ALLOWED_SIGNAL_TYPES = new Set(['offer', 'answer', 'candidate']);

function isOriginAllowed(req, allowedOriginsEnv) {
  const origin = req.headers.origin;
  if (!origin) {
    // Allow non-browser / CLI test clients without Origin header
    return true;
  }
  if (allowedOriginsEnv.length > 0) {
    return allowedOriginsEnv.includes(origin);
  }
  try {
    const originUrl = new URL(origin);
    const reqHost = req.headers.host;
    return Boolean(reqHost && originUrl.host === reqHost);
  } catch (_) {
    return false;
  }
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function extractClientIp(req, trustProxy) {
  if (trustProxy && req.headers['x-forwarded-for']) {
    const parts = String(req.headers['x-forwarded-for'])
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      // Rightmost IP is appended by the trusted reverse proxy, preventing client-side header spoofing
      return parts[parts.length - 1];
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

function attachSignaling(server, roomStore, wsRateLimiter, options = {}) {
  const allowedOriginsEnv = options.allowedOrigins || [];
  const createRoomLimiter = options.createRoomLimiter || new RateLimiter(
    Number(process.env.CREATE_ROOM_LIMIT) || 15,
    60 * 1000
  );

  function leaveCurrentRoom(ws) {
    if (!ws.roomId) return;
    const result = roomStore.leaveRoom(ws.roomId, ws);
    if (result && result.peerToNotify) {
      sendJson(result.peerToNotify, { type: 'peer_left', role: result.role });
    }
    ws.roomId = null;
  }

  // Actively notify & close peers when a room TTL expires
  roomStore.onExpire = (room) => {
    const payload = { type: 'error', code: 'ROOM_EXPIRED', message: 'Tunnel room expired after 10 minutes.' };
    for (const peer of [room.sender, room.receiver]) {
      if (peer) {
        sendJson(peer, payload);
        peer.roomId = null;
        try { peer.close(1000, 'Room expired'); } catch (_) {}
      }
    }
  };

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_SIGNAL_PAYLOAD_BYTES
  });

  server.on('upgrade', (req, socket, head) => {
    const urlPath = (req.url || '').split('?')[0];
    if (urlPath !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    if (!isOriginAllowed(req, allowedOriginsEnv)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    const ip = extractClientIp(req, Boolean(options.trustProxy));

    if (wsRateLimiter && !wsRateLimiter.checkIp(ip).allowed) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.clientIp = ip;
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    ws.roomId = null;
    ws.isAlive = true;
    ws.msgCount = 0;
    ws.msgWindowStart = Date.now();

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('error', () => {
      // Prevent uncaught error event (e.g. WS_ERR_UNSUPPORTED_MESSAGE_LENGTH on oversized frames)
    });

    ws.on('message', (raw) => {
      // Per-socket flood guard: max 120 messages per 10 seconds
      const now = Date.now();
      if (now - ws.msgWindowStart > 10000) {
        ws.msgWindowStart = now;
        ws.msgCount = 0;
      }
      ws.msgCount++;
      if (ws.msgCount > 120) {
        sendJson(ws, { type: 'error', code: 'RATE_LIMIT_EXCEEDED', message: 'Signaling rate limit exceeded.' });
        return;
      }

      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch (_) {
        sendJson(ws, { type: 'error', code: 'INVALID_JSON', message: 'Malformed signaling message.' });
        return;
      }

      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        sendJson(ws, { type: 'error', code: 'INVALID_MESSAGE', message: 'Missing message type.' });
        return;
      }

      if (msg.type === 'create_room') {
        const ip = ws.clientIp || 'unknown';
        if (!createRoomLimiter.checkIp(ip).allowed) {
          sendJson(ws, { type: 'error', code: 'RATE_LIMIT_EXCEEDED', message: 'Too many rooms created. Please wait a minute.' });
          return;
        }
        leaveCurrentRoom(ws);
        const created = roomStore.createRoom(ws);
        if (!created.ok) {
          sendJson(ws, { type: 'error', code: created.code, message: created.message });
          return;
        }
        ws.roomId = created.roomId;
        sendJson(ws, { type: 'room_created', roomId: created.roomId, expiresAt: created.expiresAt });
        return;
      }

      if (msg.type === 'join_room') {
        if (typeof msg.roomId !== 'string') {
          sendJson(ws, { type: 'error', code: 'INVALID_ROOM_ID', message: 'Invalid tunnel room ID.' });
          return;
        }
        leaveCurrentRoom(ws);
        const joined = roomStore.joinRoom(msg.roomId, ws);
        if (!joined.ok) {
          sendJson(ws, { type: 'error', code: joined.code, message: joined.message });
          return;
        }
        ws.roomId = msg.roomId;
        sendJson(ws, { type: 'room_joined', roomId: msg.roomId });
        sendJson(joined.room.sender, { type: 'peer_joined', roomId: msg.roomId });
        return;
      }

      if (msg.type === 'signal') {
        if (!ws.roomId) {
          sendJson(ws, { type: 'error', code: 'NOT_IN_ROOM', message: 'Join or create a room before signaling.' });
          return;
        }
        if (!ALLOWED_SIGNAL_TYPES.has(msg.signalType) || typeof msg.data !== 'object' || msg.data === null) {
          sendJson(ws, { type: 'error', code: 'INVALID_SIGNAL', message: 'Unsupported or malformed WebRTC signal.' });
          return;
        }

        const peer = roomStore.getPeer(ws.roomId, ws);
        if (!peer) {
          sendJson(ws, { type: 'error', code: 'PEER_NOT_READY', message: 'Waiting for peer to connect.' });
          return;
        }

        sendJson(peer, {
          type: 'signal',
          signalType: msg.signalType,
          data: msg.data
        });
        return;
      }

      sendJson(ws, { type: 'error', code: 'UNKNOWN_TYPE', message: 'Unsupported signaling action.' });
    });

    ws.on('close', () => {
      leaveCurrentRoom(ws);
    });
  });

  // Periodic WebSocket heartbeat to clean up dead half-open connections
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);
  if (heartbeat.unref) heartbeat.unref();

  wss.on('close', () => {
    clearInterval(heartbeat);
    createRoomLimiter.stop();
  });

  return wss;
}

module.exports = { attachSignaling };
