/**
 * PeerTunnel: WebCrypto Engine (AES-GCM-256 + Counter-IV + AAD + SHA-256)
 * Zero external crypto dependencies. Uses native window.crypto.subtle.
 */

const PeerCrypto = {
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

  /**
   * Builds a collision-free 96-bit (12-byte) IV:
   * [4-byte random session prefix] + [8-byte big-endian chunkIndex]
   */
  buildChunkIv(sessionPrefix, chunkIndex) {
    const iv = new Uint8Array(12);
    iv.set(sessionPrefix, 0);
    const view = new DataView(iv.buffer);
    view.setUint32(4, Math.floor(chunkIndex / 0x100000000), false);
    view.setUint32(8, chunkIndex >>> 0, false);
    return iv;
  },

  /**
   * Binds chunkIndex as AEAD Additional Authenticated Data (AAD)
   * so chunks cannot be reordered, dropped, or replayed.
   */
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
