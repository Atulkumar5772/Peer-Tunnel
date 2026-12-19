/**
 * PeerTunnel: Sender & Receiver P2P Controller
 */

document.addEventListener("DOMContentLoaded", () => {
  const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  const errorBanner = document.getElementById("error-banner");
  const errorTitle = document.getElementById("error-title");
  const errorMsg = document.getElementById("error-msg");

  const senderPickView = document.getElementById("sender-pick-view");
  const senderActiveView = document.getElementById("sender-active-view");
  const receiverView = document.getElementById("receiver-view");

  // Sender elements
  const dropZone = document.getElementById("drop-zone");
  const fileInput = document.getElementById("file-input");
  const sFileName = document.getElementById("s-file-name");
  const sFileSize = document.getElementById("s-file-size");
  const shareLink = document.getElementById("share-link");
  const sStatusTag = document.getElementById("s-status-tag");
  const sProgressWrap = document.getElementById("s-progress-wrap");
  const sProgressFill = document.getElementById("s-progress-fill");
  const sBytes = document.getElementById("s-bytes");
  const sPct = document.getElementById("s-pct");
  const sSpeed = document.getElementById("s-speed");
  const sEta = document.getElementById("s-eta");
  const sCompleteAlert = document.getElementById("s-complete-alert");
  const sTunnelWire = document.getElementById("s-tunnel-wire");
  const sStepShare = document.getElementById("s-step-share");
  const sStepTransfer = document.getElementById("s-step-transfer");
  const btnCopyLink = document.getElementById("btn-copy-link");
  const btnSenderCancel = document.getElementById("btn-sender-cancel");

  // Receiver elements
  const rStatusTag = document.getElementById("r-status-tag");
  const rTunnelWire = document.getElementById("r-tunnel-wire");
  const rFileBox = document.getElementById("r-file-box");
  const rFileName = document.getElementById("r-file-name");
  const rFileSize = document.getElementById("r-file-size");
  const rProgressWrap = document.getElementById("r-progress-wrap");
  const rProgressFill = document.getElementById("r-progress-fill");
  const rBytes = document.getElementById("r-bytes");
  const rPct = document.getElementById("r-pct");
  const rSpeed = document.getElementById("r-speed");
  const rEta = document.getElementById("r-eta");
  const rCompleteAlert = document.getElementById("r-complete-alert");
  const btnAcceptDownload = document.getElementById("btn-accept-download");

  let activeWs = null;
  let activePc = null;
  let activeDc = null;
  let transferCancelled = false;

  function showError(title, msg) {
    errorTitle.textContent = title;
    errorMsg.textContent = msg;
    errorBanner.classList.remove("hidden");
  }

  function hideError() {
    errorBanner.classList.add("hidden");
  }

  function setStatus(el, text, mode = '') {
    el.textContent = text;
    el.className = mode ? `status-tag ${mode}` : 'status-tag';
  }

  function cleanupConnections() {
    transferCancelled = true;
    if (activeDc) {
      try { activeDc.close(); } catch (_) {}
      activeDc = null;
    }
    if (activePc) {
      try { activePc.close(); } catch (_) {}
      activePc = null;
    }
    if (activeWs) {
      try { activeWs.close(); } catch (_) {}
      activeWs = null;
    }
  }

  function getWsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  if (!PeerCrypto.isSupported()) {
    showError("Secure Context Required:", "PeerTunnel requires HTTPS or localhost for WebCrypto AES-GCM-256.");
    return;
  }

  // ROUTE CHECK: RECEIVER (/r/:roomId#key) vs SENDER (/)
  const pathname = window.location.pathname;
  if (pathname.startsWith('/r/')) {
    const roomId = pathname.replace(/^\/r\/+/, '').replace(/\/+$/, '').trim();
    const hashKey = window.location.hash ? window.location.hash.substring(1).trim() : '';

    // Scrub #key from address bar & browser history immediately
    if (window.location.hash) {
      window.history.replaceState(null, '', `/r/${encodeURIComponent(roomId)}`);
    }

    senderPickView.classList.add("hidden");
    receiverView.classList.remove("hidden");

    if (!UUID_V4_REGEX.test(roomId) || !PeerCrypto.isValidKey(hashKey)) {
      setStatus(rStatusTag, "Invalid or incomplete tunnel link", "is-error");
      showError("Invalid Tunnel Link:", "The room ID or #decryption-key is missing or corrupted.");
      return;
    }

    startReceiver(roomId, hashKey);
    return;
  }

  // ==================== SENDER WORKFLOW ====================
  dropZone.onclick = () => fileInput.click();
  dropZone.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  };

  dropZone.ondragover = (e) => {
    e.preventDefault();
    dropZone.classList.add("drag-over");
  };
  dropZone.ondragleave = () => dropZone.classList.remove("drag-over");
  dropZone.ondrop = (e) => {
    e.preventDefault();
    dropZone.classList.remove("drag-over");
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      startSender(e.dataTransfer.files[0]);
    }
  };

  fileInput.onchange = () => {
    if (fileInput.files && fileInput.files[0]) {
      startSender(fileInput.files[0]);
    }
  };

  btnCopyLink.onclick = async () => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareLink.textContent);
        btnCopyLink.textContent = "✅ Link Copied!";
        setTimeout(() => { btnCopyLink.textContent = "📋 Copy Share Link"; }, 2200);
      }
    } catch (_) {
      btnCopyLink.textContent = "Select & Copy Manually (Ctrl+C)";
    }
  };

  btnSenderCancel.onclick = () => {
    if (activeDc && activeDc.readyState === 'open') {
      try { activeDc.send(JSON.stringify({ type: 'cancel' })); } catch (_) {}
    }
    cleanupConnections();
    senderActiveView.classList.add("hidden");
    senderPickView.classList.remove("hidden");
    sProgressWrap.classList.add("hidden");
    sCompleteAlert.classList.add("hidden");
    sTunnelWire.classList.remove("is-live");
    sStepShare.className = "step-item active";
    sStepTransfer.className = "step-item";
    btnSenderCancel.className = "btn btn-danger";
    btnSenderCancel.textContent = "✖ Cancel Transfer";
    btnCopyLink.classList.remove("hidden");
    fileInput.value = '';
    hideError();
  };

  async function startSender(file) {
    hideError();
    cleanupConnections();
    transferCancelled = false;

    sFileName.textContent = file.name;
    sFileSize.textContent = `${PeerRTC.formatBytes(file.size)} • Preparing SHA-256...`;
    sProgressFill.style.width = '0%';
    sBytes.textContent = `0 B / ${PeerRTC.formatBytes(file.size)}`;
    sPct.textContent = '0%';
    sSpeed.textContent = '0.00 MB/s';
    sEta.textContent = 'ETA: --';
    sProgressWrap.classList.add("hidden");
    sCompleteAlert.classList.add("hidden");
    sTunnelWire.classList.remove("is-live");
    sStepShare.className = "step-item active";
    sStepTransfer.className = "step-item";
    btnSenderCancel.className = "btn btn-danger";
    btnSenderCancel.textContent = "✖ Cancel Transfer";
    btnCopyLink.classList.remove("hidden");

    senderPickView.classList.add("hidden");
    senderActiveView.classList.remove("hidden");
    setStatus(sStatusTag, "Creating encrypted link...");

    const { keyObj, keyBase64Url } = await PeerCrypto.generateKey();
    const sessionPrefix = PeerCrypto.generateSessionPrefix();
    const totalChunks = Math.max(1, Math.ceil(file.size / PeerRTC.CHUNK_SIZE));

    // Compute file SHA-256 for integrity proof
    const fileBuf = await file.arrayBuffer();
    const fileSha256 = await PeerCrypto.sha256Hex(fileBuf);
    sFileSize.textContent = `${PeerRTC.formatBytes(file.size)} • SHA-256: ${fileSha256.slice(0, 12)}...`;

    const ws = new WebSocket(getWsUrl());
    activeWs = ws;

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'create_room' }));
    };

    ws.onmessage = async (event) => {
      const msg = JSON.parse(event.data);

      if (msg.type === 'error') {
        showError("Signaling Error:", msg.message);
        setStatus(sStatusTag, msg.code, "is-error");
        return;
      }

      if (msg.type === 'room_created') {
        const url = `${window.location.origin}/r/${msg.roomId}#${keyBase64Url}`;
        shareLink.textContent = url;
        setStatus(sStatusTag, "Waiting for receiver to open your link...");
        return;
      }

      if (msg.type === 'peer_joined') {
        sStepShare.className = "step-item done";
        sStepTransfer.className = "step-item active";
        setStatus(sStatusTag, "Receiver joined! Connecting directly...");
        await initSenderWebRTC(ws, file, keyObj, sessionPrefix, totalChunks, fileSha256);
        return;
      }

      if (msg.type === 'peer_left') {
        setStatus(sStatusTag, "Peer disconnected", "is-error");
        return;
      }

      if (msg.type === 'signal' && activePc) {
        if (msg.signalType === 'answer') {
          await activePc.setRemoteDescription(new RTCSessionDescription(msg.data));
        } else if (msg.signalType === 'candidate' && msg.data) {
          await activePc.addIceCandidate(new RTCIceCandidate(msg.data));
        }
      }
    };

    ws.onerror = () => {
      setStatus(sStatusTag, "Signaling connection failed", "is-error");
    };
  }

  async function initSenderWebRTC(ws, file, keyObj, sessionPrefix, totalChunks, fileSha256) {
    const pc = new RTCPeerConnection(PeerRTC.ICE_CONFIG);
    activePc = pc;

    const dc = pc.createDataChannel("peertunnel", { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = PeerRTC.LOW_BUFFERED;
    activeDc = dc;

    pc.onicecandidate = (e) => {
      if (e.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'signal', signalType: 'candidate', data: e.candidate }));
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        setStatus(sStatusTag, "P2P NAT traversal failed", "is-error");
        showError("P2P Connection Failed:", "Strict symmetric NAT/firewall blocked direct P2P.");
      }
    };

    dc.onopen = () => {
      sTunnelWire.classList.add("is-live");
      setStatus(sStatusTag, "Direct P2P ready! Waiting for receiver to accept...", "is-connected");
      dc.send(JSON.stringify({
        type: 'meta',
        name: file.name,
        size: file.size,
        mime: file.type || 'application/octet-stream',
        totalChunks,
        sessionPrefixB64: PeerCrypto.bufferToBase64Url(sessionPrefix.buffer)
      }));
    };

    dc.onmessage = async (event) => {
      if (typeof event.data !== 'string') return;
      const ctrl = JSON.parse(event.data);

      if (ctrl.type === 'ready') {
        await streamEncryptedFile(dc, file, keyObj, sessionPrefix, totalChunks, fileSha256);
      } else if (ctrl.type === 'verified') {
        sStepTransfer.className = "step-item done";
        setStatus(sStatusTag, "Transfer Verified & Complete", "is-connected");
        sCompleteAlert.classList.remove("hidden");
        btnCopyLink.classList.add("hidden");
        btnSenderCancel.className = "btn btn-primary";
        btnSenderCancel.textContent = "📤 Send Another File";
      } else if (ctrl.type === 'cancel') {
        transferCancelled = true;
        setStatus(sStatusTag, "Receiver cancelled transfer", "is-error");
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    ws.send(JSON.stringify({ type: 'signal', signalType: 'offer', data: offer }));
  }

  async function streamEncryptedFile(dc, file, keyObj, sessionPrefix, totalChunks, fileSha256) {
    setStatus(sStatusTag, "Encrypting & sending directly...", "is-connected");
    sProgressWrap.classList.remove("hidden");

    const startTime = Date.now();
    let offset = 0;
    let chunkIndex = 0;

    while (offset < file.size || (file.size === 0 && chunkIndex === 0)) {
      if (transferCancelled || dc.readyState !== 'open') return;

      // Backpressure control: pause if WebRTC send buffer exceeds 256 KB
      if (dc.bufferedAmount >= PeerRTC.MAX_BUFFERED) {
        await new Promise((resolve) => {
          const onLow = () => {
            dc.removeEventListener('bufferedamountlow', onLow);
            resolve();
          };
          dc.addEventListener('bufferedamountlow', onLow);
        });
      }

      const slice = file.slice(offset, offset + PeerRTC.CHUNK_SIZE);
      const plainBuf = await slice.arrayBuffer();
      const encBuf = await PeerCrypto.encryptChunk(keyObj, sessionPrefix, chunkIndex, plainBuf);
      const frame = PeerRTC.packFrame(chunkIndex, encBuf);
      dc.send(frame);

      offset += plainBuf.byteLength;
      chunkIndex++;

      const pct = file.size > 0 ? Math.min(100, Math.round((offset / file.size) * 100)) : 100;
      const elapsedSec = Math.max(0.001, (Date.now() - startTime) / 1000);
      const speedBps = offset / elapsedSec;
      const etaSec = speedBps > 0 ? (file.size - offset) / speedBps : 0;

      sProgressFill.style.width = `${pct}%`;
      sBytes.textContent = `${PeerRTC.formatBytes(offset)} / ${PeerRTC.formatBytes(file.size)}`;
      sPct.textContent = `${pct}%`;
      sSpeed.textContent = PeerRTC.formatSpeed(speedBps);
      sEta.textContent = `ETA: ${PeerRTC.formatEta(etaSec)}`;

      if (file.size === 0) break;
    }

    dc.send(JSON.stringify({ type: 'complete', sha256: fileSha256 }));
  }

  // ==================== RECEIVER WORKFLOW ====================
  async function startReceiver(roomId, hashKey) {
    let keyObj;
    try {
      keyObj = await PeerCrypto.importKey(hashKey);
    } catch (err) {
      setStatus(rStatusTag, "Invalid decryption key", "is-error");
      showError("Invalid Key:", err.message);
      return;
    }

    const ws = new WebSocket(getWsUrl());
    activeWs = ws;

    const pc = new RTCPeerConnection(PeerRTC.ICE_CONFIG);
    activePc = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'signal', signalType: 'candidate', data: e.candidate }));
      }
    };

    pc.ondatachannel = (event) => {
      const dc = event.channel;
      dc.binaryType = 'arraybuffer';
      activeDc = dc;
      setupReceiverChannel(dc, keyObj);
    };

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'join_room', roomId }));
    };

    ws.onmessage = async (event) => {
      const msg = JSON.parse(event.data);

      if (msg.type === 'error') {
        setStatus(rStatusTag, msg.code, "is-error");
        showError("Tunnel Error:", msg.message);
        return;
      }

      if (msg.type === 'room_joined') {
        setStatus(rStatusTag, "Connected to room. Linking directly to sender...");
        return;
      }

      if (msg.type === 'peer_left') {
        setStatus(rStatusTag, "Sender disconnected", "is-error");
        return;
      }

      if (msg.type === 'signal') {
        if (msg.signalType === 'offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.data));
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          ws.send(JSON.stringify({ type: 'signal', signalType: 'answer', data: answer }));
        } else if (msg.signalType === 'candidate' && msg.data) {
          await pc.addIceCandidate(new RTCIceCandidate(msg.data));
        }
      }
    };

    ws.onerror = () => {
      setStatus(rStatusTag, "Signaling failed", "is-error");
    };
  }

  function setupReceiverChannel(dc, keyObj) {
    let meta = null;
    let sessionPrefix = null;
    let expectedChunk = 0;
    let receivedBytes = 0;
    let startTime = 0;
    const decryptedChunks = [];

    dc.onopen = () => {
      rTunnelWire.classList.add("is-live");
      setStatus(rStatusTag, "Direct P2P connected! Reading file info...", "is-connected");
    };

    dc.onmessage = async (event) => {
      if (typeof event.data === 'string') {
        const ctrl = JSON.parse(event.data);

        if (ctrl.type === 'meta') {
          meta = ctrl;
          sessionPrefix = new Uint8Array(PeerCrypto.base64UrlToBuffer(meta.sessionPrefixB64));
          rFileName.textContent = meta.name;
          rFileSize.textContent = PeerRTC.formatBytes(meta.size);
          rFileBox.classList.remove("hidden");
          btnAcceptDownload.classList.remove("hidden");
          setStatus(rStatusTag, "Ready to receive encrypted stream", "is-connected");

          btnAcceptDownload.onclick = () => {
            btnAcceptDownload.disabled = true;
            btnAcceptDownload.textContent = "⏳ Receiving & Decrypting...";
            rProgressWrap.classList.remove("hidden");
            startTime = Date.now();
            dc.send(JSON.stringify({ type: 'ready' }));
          };
          return;
        }

        if (ctrl.type === 'cancel') {
          setStatus(rStatusTag, "Sender cancelled transfer", "is-error");
          return;
        }

        if (ctrl.type === 'complete') {
          const blob = new Blob(decryptedChunks, { type: meta.mime || 'application/octet-stream' });
          const fullBuf = await blob.arrayBuffer();
          const computedSha256 = await PeerCrypto.sha256Hex(fullBuf);

          if (computedSha256 !== ctrl.sha256) {
            setStatus(rStatusTag, "SHA-256 Mismatch! File corrupted", "is-error");
            showError("Integrity Check Failed:", "Computed SHA-256 does not match sender checksum.");
            return;
          }

          dc.send(JSON.stringify({ type: 'verified' }));
          triggerDownload(blob, meta.name);
          decryptedChunks.length = 0;

          setStatus(rStatusTag, "Decrypted & SHA-256 Verified", "is-connected");
          rCompleteAlert.classList.remove("hidden");
          btnAcceptDownload.classList.add("hidden");
          return;
        }
        return;
      }

      // Binary encrypted chunk frame
      try {
        const { chunkIndex, cipherBuffer } = PeerRTC.unpackFrame(event.data);
        if (chunkIndex !== expectedChunk) {
          throw new Error(`Out-of-order chunk: expected ${expectedChunk}, got ${chunkIndex}`);
        }
        const plainBuf = await PeerCrypto.decryptChunk(keyObj, sessionPrefix, chunkIndex, cipherBuffer);
        decryptedChunks.push(new Uint8Array(plainBuf));
        expectedChunk++;
        receivedBytes += plainBuf.byteLength;

        const pct = meta.size > 0 ? Math.min(100, Math.round((receivedBytes / meta.size) * 100)) : 100;
        const elapsedSec = Math.max(0.001, (Date.now() - startTime) / 1000);
        const speedBps = receivedBytes / elapsedSec;
        const etaSec = speedBps > 0 ? (meta.size - receivedBytes) / speedBps : 0;

        rProgressFill.style.width = `${pct}%`;
        rBytes.textContent = `${PeerRTC.formatBytes(receivedBytes)} / ${PeerRTC.formatBytes(meta.size)}`;
        rPct.textContent = `${pct}%`;
        rSpeed.textContent = PeerRTC.formatSpeed(speedBps);
        rEta.textContent = `ETA: ${PeerRTC.formatEta(etaSec)}`;
      } catch (err) {
        setStatus(rStatusTag, "Decryption failed!", "is-error");
        showError("Decryption Error:", err.message);
        dc.send(JSON.stringify({ type: 'cancel' }));
      }
    };
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
});
