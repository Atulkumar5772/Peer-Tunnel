/**
 * PeerTunnel: WebRTC DataChannel & 64 KB Chunked Streaming Engine
 */

const PeerRTC = {
  CHUNK_SIZE: 64 * 1024,          // 64 KB chunks
  MAX_BUFFERED: 256 * 1024,       // Pause sending at 256 KB
  LOW_BUFFERED: 64 * 1024,        // Resume sending at 64 KB
  DEFAULT_ICE_CONFIG: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' }
    ]
  },

  async fetchIceConfig() {
    try {
      const res = await fetch('/api/v1/ice');
      if (!res.ok) return this.DEFAULT_ICE_CONFIG;
      const json = await res.json();
      if (json.success && json.data && Array.isArray(json.data.iceServers)) {
        return { iceServers: json.data.iceServers };
      }
    } catch (_) {}
    return this.DEFAULT_ICE_CONFIG;
  },

  sanitizeFilename(name) {
    if (typeof name !== 'string' || !name.trim()) return 'peertunnel_file';
    let clean = name
      // eslint-disable-next-line no-control-regex -- intentionally strip ASCII control characters (0x00-0x1F)
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/^\.+/, '')
      .replace(/[. ]+$/, '')
      .trim()
      .slice(0, 200);
    if (!clean) return 'peertunnel_file';

    const baseName = clean.split('.')[0];
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(baseName)) {
      clean = `_${clean}`;
    }
    return clean;
  },

  formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(i === 0 ? 0 : 2)} ${sizes[i]}`;
  },

  formatSpeed(bytesPerSec) {
    if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0.00 MB/s';
    return `${(bytesPerSec / (1024 * 1024)).toFixed(2)} MB/s`;
  },

  formatEta(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '--';
    if (seconds < 60) return `${Math.ceil(seconds)}s`;
    const mins = Math.floor(seconds / 60);
    const secs = Math.ceil(seconds % 60);
    return `${mins}m ${secs}s`;
  },

  packFrame(chunkIndex, encryptedBuffer) {
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex > 0xFFFFFFFF) {
      throw new RangeError("chunkIndex out of uint32 bounds.");
    }
    const frame = new Uint8Array(4 + encryptedBuffer.byteLength);
    const view = new DataView(frame.buffer);
    view.setUint32(0, chunkIndex >>> 0, false);
    frame.set(new Uint8Array(encryptedBuffer), 4);
    return frame.buffer;
  },

  unpackFrame(frameBuffer) {
    if (frameBuffer.byteLength < 20) {
      throw new Error("Corrupted P2P data frame.");
    }
    const view = new DataView(frameBuffer);
    const chunkIndex = view.getUint32(0, false);
    const cipherBuffer = frameBuffer.slice(4);
    return { chunkIndex, cipherBuffer };
  }
};
