const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const http = require('http');
const path = require('path');

const RoomStore = require('./roomStore');
const RateLimiter = require('./rateLimiter');
const { attachSignaling } = require('./signaling');

function createServer(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  const isTrustProxy = options.trustProxy ?? (process.env.TRUST_PROXY === 'true' || process.env.RENDER === 'true');
  const useHttpsHeaders = options.forceHttps ?? (process.env.FORCE_HTTPS === 'true' || process.env.RENDER === 'true');
  const allowedOriginsEnv = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (isTrustProxy) {
    app.set('trust proxy', 1);
  }

  // Strict Production CSP (Zero 'unsafe-inline')
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'", "ws:", "wss:"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        ...(useHttpsHeaders ? { upgradeInsecureRequests: [] } : { upgradeInsecureRequests: null })
      }
    },
    crossOriginEmbedderPolicy: false,
    xContentTypeOptions: true,
    xFrameOptions: { action: 'deny' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: useHttpsHeaders ? { maxAge: 31536000, includeSubDomains: true } : false
  }));

  // Strict Same-Origin / Allowlist CORS
  app.use(cors((req, callback) => {
    const origin = req.header('Origin');
    if (!origin) return callback(null, { origin: false });

    let isAllowed = false;
    if (allowedOriginsEnv.length > 0) {
      isAllowed = allowedOriginsEnv.includes(origin);
    } else {
      try {
        const originUrl = new URL(origin);
        const reqHost = req.get('host');
        isAllowed = Boolean(reqHost && originUrl.host === reqHost);
      } catch (_) {
        isAllowed = false;
      }
    }

    return callback(null, {
      origin: isAllowed,
      methods: ['GET'],
      allowedHeaders: ['Content-Type']
    });
  }));

  // ICE Servers configuration (STUN + optional TURN from environment)
  app.get('/api/v1/ice', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    const iceServers = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ];
    if (process.env.TURN_URL) {
      const turnEntry = { urls: process.env.TURN_URL };
      if (process.env.TURN_USERNAME) turnEntry.username = process.env.TURN_USERNAME;
      if (process.env.TURN_CREDENTIAL) turnEntry.credential = process.env.TURN_CREDENTIAL;
      iceServers.push(turnEntry);
    }
    res.json({
      success: true,
      data: {
        iceServers,
        hasTurnFallback: Boolean(process.env.TURN_URL)
      }
    });
  });

  // Healthcheck (excluded from rate limiting, no sensitive room counts exposed)
  app.get('/api/v1/health', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.json({
      success: true,
      data: {
        service: "PeerTunnel",
        status: "HEALTHY",
        uptimeSeconds: Math.floor(process.uptime())
      },
      timestamp: new Date().toISOString()
    });
  });

  app.use('/api', (req, res) => {
    res.status(404).json({
      success: false,
      error: { code: "ENDPOINT_NOT_FOUND", message: "The requested API endpoint was not found." },
      timestamp: new Date().toISOString()
    });
  });

  app.get('/favicon.ico', (req, res) => res.status(204).end());

  const clientPublicPath = path.join(__dirname, '../../client/public');
  app.use(express.static(clientPublicPath, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      }
    }
  }));

  // SPA routes (/ and /r/:roomId)
  app.get(['/', '/r/*'], (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.sendFile(path.join(clientPublicPath, 'index.html'));
  });

  app.use((req, res) => {
    res.status(404).json({
      success: false,
      error: { code: "NOT_FOUND", message: "Resource not found." },
      timestamp: new Date().toISOString()
    });
  });

  const httpServer = http.createServer(app);
  httpServer.requestTimeout = 30000;
  const roomStore = options.roomStore || new RoomStore();
  const wsRateLimiter = options.wsRateLimiter || new RateLimiter(60, 60 * 1000);
  const wss = attachSignaling(httpServer, roomStore, wsRateLimiter, {
    allowedOrigins: allowedOriginsEnv,
    trustProxy: isTrustProxy
  });

  return { app, httpServer, wss, roomStore, wsRateLimiter };
}

if (require.main === module) {
  const PORT = process.env.PORT || 5000;
  const { httpServer, wss, roomStore, wsRateLimiter } = createServer();

  httpServer.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(`⚡ PeerTunnel Signaling Server active on port ${PORT}`);
    console.log(`🔒 Zero-Knowledge P2P File Transfer: READY`);
    console.log(`🚫 File Bytes Stored on Server: 0 Bytes`);
    console.log(`🌐 Web App: http://localhost:${PORT}`);
    console.log(`====================================================`);
  });

  httpServer.on('error', (err) => {
    console.error(`❌ Server failed to bind port ${PORT}:`, err.message);
    roomStore.stop();
    wsRateLimiter.stop();
    process.exit(1);
  });

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nReceived ${signal}. Closing PeerTunnel signaling server...`);
    roomStore.stop();
    wsRateLimiter.stop();
    for (const client of wss.clients) {
      try { client.terminate(); } catch (_) {}
    }
    wss.close();
    httpServer.close(() => {
      console.log("PeerTunnel stopped cleanly.");
      process.exit(0);
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

module.exports = { createServer };
