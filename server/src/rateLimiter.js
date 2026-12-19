/**
 * PeerTunnel: Bounded Sliding-Window Rate Limiter
 */

class RateLimiter {
  constructor(limit = 60, windowMs = 60 * 1000, maxTrackedIps = 50000) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.maxTrackedIps = maxTrackedIps;
    this.hits = new Map();

    this.cleanupInterval = setInterval(() => this.cleanup(), 2 * 60 * 1000);
    if (this.cleanupInterval.unref) this.cleanupInterval.unref();
  }

  checkIp(ip) {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    let timestamps = this.hits.get(ip);

    if (!timestamps) {
      if (this.hits.size >= this.maxTrackedIps) {
        this.cleanup(now);
        if (this.hits.size >= this.maxTrackedIps) {
          const oldestKey = this.hits.keys().next().value;
          if (oldestKey !== undefined) this.hits.delete(oldestKey);
        }
      }
      timestamps = [];
    } else {
      this.hits.delete(ip);
    }

    while (timestamps.length > 0 && timestamps[0] <= windowStart) {
      timestamps.shift();
    }

    if (timestamps.length >= this.limit) {
      const retryAfterSec = Math.max(1, Math.ceil((timestamps[0] + this.windowMs - now) / 1000));
      this.hits.set(ip, timestamps);
      return { allowed: false, retryAfterSec, remaining: 0 };
    }

    timestamps.push(now);
    this.hits.set(ip, timestamps);
    const remaining = Math.max(0, this.limit - timestamps.length);
    const resetSec = Math.max(1, Math.ceil((timestamps[0] + this.windowMs - now) / 1000));
    return { allowed: true, remaining, resetSec };
  }

  middleware() {
    return (req, res, next) => {
      const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
      const result = this.checkIp(ip);

      res.setHeader('RateLimit-Limit', String(this.limit));
      res.setHeader('RateLimit-Remaining', String(result.remaining));

      if (!result.allowed) {
        res.setHeader('RateLimit-Reset', String(result.retryAfterSec));
        res.setHeader('Retry-After', String(result.retryAfterSec));
        return res.status(429).json({
          success: false,
          error: { code: "RATE_LIMIT_EXCEEDED", message: "Too many requests. Please try again shortly." },
          timestamp: new Date().toISOString()
        });
      }

      res.setHeader('RateLimit-Reset', String(result.resetSec));
      next();
    };
  }

  cleanup(now = Date.now()) {
    const windowStart = now - this.windowMs;
    for (const [ip, timestamps] of this.hits.entries()) {
      while (timestamps.length > 0 && timestamps[0] <= windowStart) {
        timestamps.shift();
      }
      if (timestamps.length === 0) this.hits.delete(ip);
    }
  }

  stop() {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    this.hits.clear();
  }
}

module.exports = RateLimiter;
