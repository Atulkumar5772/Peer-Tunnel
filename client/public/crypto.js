/**
 * PeerTunnel: WebCrypto Engine (AES-GCM-256 + Counter-IV + AAD + Incremental SHA-256)
 * Zero external crypto dependencies.
 */

class StreamingSha256 {
  constructor() {
    this.h = new Uint32Array([
      0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
      0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
    ]);
    this.k = new Uint32Array([
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
    ]);
    this.buf = new Uint8Array(64);
    this.bufLen = 0;
    this.bytesHashed = 0;
    this.w = new Uint32Array(64);
    this.finalized = false;
    this.cachedDigest = null;
  }

  _compress(block, offset) {
    const w = this.w;
    for (let i = 0; i < 16; i++) {
      const j = offset + i * 4;
      w[i] = ((block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = this.h;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (h + S1 + ch + this.k[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }

    this.h[0] = (this.h[0] + a) >>> 0;
    this.h[1] = (this.h[1] + b) >>> 0;
    this.h[2] = (this.h[2] + c) >>> 0;
    this.h[3] = (this.h[3] + d) >>> 0;
    this.h[4] = (this.h[4] + e) >>> 0;
    this.h[5] = (this.h[5] + f) >>> 0;
    this.h[6] = (this.h[6] + g) >>> 0;
    this.h[7] = (this.h[7] + h) >>> 0;
  }

  update(input) {
    if (this.finalized) {
      throw new Error("Cannot update StreamingSha256 after digestHex() has been called.");
    }
    const data = input instanceof Uint8Array ? input : new Uint8Array(input);
    let pos = 0;
    this.bytesHashed += data.length;

    if (this.bufLen > 0) {
      const take = Math.min(64 - this.bufLen, data.length);
      this.buf.set(data.subarray(0, take), this.bufLen);
      this.bufLen += take;
      pos += take;
      if (this.bufLen === 64) {
        this._compress(this.buf, 0);
        this.bufLen = 0;
      }
    }

    while (pos + 64 <= data.length) {
      this._compress(data, pos);
      pos += 64;
    }

    if (pos < data.length) {
      const rem = data.subarray(pos);
      this.buf.set(rem, 0);
      this.bufLen = rem.length;
    }
  }

  digestHex() {
    if (this.finalized) {
      return this.cachedDigest;
    }

    const bitLen = this.bytesHashed * 8;
    const padLen = this.bufLen < 56 ? (56 - this.bufLen) : (120 - this.bufLen);
    const tail = new Uint8Array(padLen + 8);
    tail[0] = 0x80;

    const hi = Math.floor(bitLen / 0x100000000);
    const lo = bitLen >>> 0;
    const view = new DataView(tail.buffer);
    view.setUint32(padLen, hi, false);
    view.setUint32(padLen + 4, lo, false);

    // Compress tail without mutating bytesHashed
    const savedBytes = this.bytesHashed;
    this.update(tail);
    this.bytesHashed = savedBytes;
    this.finalized = true;

    this.cachedDigest = Array.from(this.h)
      .map(v => v.toString(16).padStart(8, '0'))
      .join('');
    return this.cachedDigest;
  }
}

const PeerCrypto = {
  StreamingSha256,

  isSupported() {
    return typeof window !== 'undefined' && Boolean(window.crypto && window.crypto.subtle);
  },

  assertSupported() {
    if (!this.isSupported()) {
      throw new Error("WebCrypto API requires HTTPS or localhost.");
    }
  },

  isValidBase64Url(str) {
    if (typeof str !== 'string' || str.length === 0) return false;
    if (str.length % 4 === 1) return false;
    return /^[A-Za-z0-9_-]+$/.test(str);
  },

  bufferToBase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.byteLength; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  },

  base64UrlToBuffer(b64) {
    if (!this.isValidBase64Url(b64)) {
      throw new Error("Malformed Base64URL data.");
    }
    let str = b64.replace(/-/g, '+').replace(/_/g, '/');
    while (str.length % 4) str += '=';
    const binary = atob(str);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  },

  isValidKey(keyB64) {
    if (!this.isValidBase64Url(keyB64)) return false;
    try {
      return this.base64UrlToBuffer(keyB64).byteLength === 32;
    } catch (_) {
      return false;
    }
  },

  async generateKey() {
    this.assertSupported();
    const keyObj = await window.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      true,
      ["encrypt", "decrypt"]
    );
    const raw = await window.crypto.subtle.exportKey("raw", keyObj);
    return {
      keyObj,
      keyBase64Url: this.bufferToBase64Url(raw)
    };
  },

  async importKey(keyB64) {
    this.assertSupported();
    const raw = this.base64UrlToBuffer(keyB64);
    if (raw.byteLength !== 32) {
      throw new Error("Invalid 256-bit AES key.");
    }
    return window.crypto.subtle.importKey(
      "raw",
      raw,
      { name: "AES-GCM" },
      false,
      ["decrypt"]
    );
  },

  generateSessionPrefix() {
    return window.crypto.getRandomValues(new Uint8Array(4));
  },

  buildChunkIv(sessionPrefix, chunkIndex) {
    const iv = new Uint8Array(12);
    iv.set(sessionPrefix, 0);
    const view = new DataView(iv.buffer);
    view.setUint32(4, Math.floor(chunkIndex / 0x100000000), false);
    view.setUint32(8, chunkIndex >>> 0, false);
    return iv;
  },

  buildChunkAad(chunkIndex) {
    const aad = new Uint8Array(8);
    const view = new DataView(aad.buffer);
    view.setUint32(0, Math.floor(chunkIndex / 0x100000000), false);
    view.setUint32(4, chunkIndex >>> 0, false);
    return aad;
  },

  async encryptChunk(keyObj, sessionPrefix, chunkIndex, plainBuffer) {
    const iv = this.buildChunkIv(sessionPrefix, chunkIndex);
    const aad = this.buildChunkAad(chunkIndex);
    return window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      keyObj,
      plainBuffer
    );
  },

  async decryptChunk(keyObj, sessionPrefix, chunkIndex, cipherBuffer) {
    const iv = this.buildChunkIv(sessionPrefix, chunkIndex);
    const aad = this.buildChunkAad(chunkIndex);
    return window.crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      keyObj,
      cipherBuffer
    );
  },

  async sha256Hex(arrayBuffer) {
    this.assertSupported();
    const digest = await window.crypto.subtle.digest("SHA-256", arrayBuffer);
    return Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
};
