/**
 * PeerTunnel: Sender & Receiver P2P Controller
 * - Zero-OOM 64 KB chunked streaming + incremental StreamingSha256
 * - Direct-to-disk streaming via File System Access API (with Blob fallback)
 * - ICE candidate queueing (prevents InvalidStateError before remoteDescription)
 * - Safe JSON.parse, ws.onclose handling, and clean peer reconnect teardown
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
  const linkCopiedBadge = document.getElementById("link-copied-badge");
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
  const btnReceiverCancel = document.getElementById("btn-receiver-cancel");

  let activeWs = null;
  let activePc = null;
  let activeDc = null;
  let transferCancelled = false;
  let transferCompleted = false;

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

  function friendlyErrorStatus(code) {
    const map = {
      ROOM_FULL: "Tunnel is full",
      ROOM_EXPIRED: "Link expired",
      ROOM_NOT_FOUND: "Tunnel not found",
      RATE_LIMIT: "Too many attempts — please wait",
      SERVER_CAPACITY: "Server is busy — try again soon",
      INVALID_ROOM_ID: "Invalid share link",
      BAD_PAYLOAD: "Connection error"
    };
    return map[code] || "Connection error";
  }

  function safeJsonParse(raw) {
    try {
      return JSON.parse(raw);
    } catch (_) {
      return null;
    }
  }

  function closePeerConnection() {
    if (activeDc) {
      try { activeDc.close(); } catch (_) {}
      activeDc = null;
    }
    if (activePc) {
      try { activePc.close(); } catch (_) {}
      activePc = null;
    }
  }

  function cleanupConnections() {
    transferCancelled = true;
    closePeerConnection();
    if (activeWs) {
      try { activeWs.close(); } catch (_) {}
      activeWs = null;
    }
  }

  function getWsUrl() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws`;
  }

  async function flushIceCandidates(pc, queue) {
    while (queue.length > 0) {
      const cand = queue.shift();
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch (_) {}
    }
  }

  if (!PeerCrypto.isSupported()) {
    showError("Secure Connection Required:", "PeerTunnel needs a secure HTTPS connection (or localhost) to encrypt your files.");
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
      setStatus(rStatusTag, "Invalid or incomplete link", "is-error");
      showError("Invalid Link:", "This share link is incomplete or corrupted. Ask the sender for a fresh link.");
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

  let copyFeedbackTimer = null;

  async function copyShareLink() {
    if (!shareLink.textContent) return;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(shareLink.textContent);
        btnCopyLink.textContent = "✅ Link Copied!";
        shareLink.classList.add("is-copied");
        if (linkCopiedBadge) linkCopiedBadge.classList.remove("hidden");
        if (copyFeedbackTimer) clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = setTimeout(() => {
          btnCopyLink.textContent = "📋 Copy Share Link";
          shareLink.classList.remove("is-copied");
          if (linkCopiedBadge) linkCopiedBadge.classList.add("hidden");
        }, 2200);
      }
    } catch (_) {
      btnCopyLink.textContent = "Select & Copy Manually (Ctrl+C)";
    }
  }

  btnCopyLink.onclick = copyShareLink;
  shareLink.onclick = copyShareLink;
  shareLink.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      copyShareLink();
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
    transferCompleted = false;

    const cleanName = PeerRTC.sanitizeFilename(file.name);
    sFileName.textContent = cleanName;
    sFileSize.textContent = `${PeerRTC.formatBytes(file.size)} • Ready to send`;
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
    const iceConfig = await PeerRTC.fetchIceConfig();
    if (transferCancelled) return;

    const ws = new WebSocket(getWsUrl());
    activeWs = ws;
    let senderPendingCandidates = [];

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'create_room' }));
    };

    ws.onmessage = async (event) => {
      const msg = safeJsonParse(event.data);
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'error') {
        showError("Connection Error:", msg.message || friendlyErrorStatus(msg.code));
        setStatus(sStatusTag, friendlyErrorStatus(msg.code), "is-error");
        return;
      }

      if (msg.type === 'room_created') {
        const url = `${window.location.origin}/r/${msg.roomId}#${keyBase64Url}`;
        shareLink.textContent = url;
        setStatus(sStatusTag, "Waiting for receiver to open your link...");
        return;
      }

      if (msg.type === 'peer_joined') {
        // Close any previous WebRTC connection cleanly on receiver reconnect
        closePeerConnection();
        transferCancelled = false;
        transferCompleted = false;
        senderPendingCandidates = [];
        sTunnelWire.classList.remove("is-live");
        sStepShare.className = "step-item done";
        sStepTransfer.className = "step-item active";
        setStatus(sStatusTag, "Receiver joined! Connecting directly...");
        await initSenderWebRTC(ws, iceConfig, file, cleanName, keyObj, sessionPrefix, totalChunks, senderPendingCandidates);
        return;
      }

      if (msg.type === 'peer_left') {
        sTunnelWire.classList.remove("is-live");
        if (!transferCompleted) {
          transferCancelled = true;
          closePeerConnection();
          setStatus(sStatusTag, "Receiver disconnected", "is-error");
        }
        return;
      }

      if (msg.type === 'signal' && activePc) {
        if (msg.signalType === 'answer' && msg.data) {
          await activePc.setRemoteDescription(new RTCSessionDescription(msg.data));
          await flushIceCandidates(activePc, senderPendingCandidates);
        } else if (msg.signalType === 'candidate' && msg.data) {
          if (activePc.remoteDescription) {
            try { await activePc.addIceCandidate(new RTCIceCandidate(msg.data)); } catch (_) {}
          } else {
            senderPendingCandidates.push(msg.data);
          }
        }
      }
    };

    ws.onerror = () => {
      setStatus(sStatusTag, "Connection error", "is-error");
    };

    ws.onclose = () => {
      if (!transferCompleted && activeWs === ws) {
        setStatus(sStatusTag, "Signaling disconnected", "is-error");
      }
    };
  }

  async function initSenderWebRTC(ws, iceConfig, file, cleanName, keyObj, sessionPrefix, totalChunks, pendingCandidates) {
    const pc = new RTCPeerConnection(iceConfig);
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
        sTunnelWire.classList.remove("is-live");
        setStatus(sStatusTag, "Connection blocked", "is-error");
        showError("Direct Connection Failed:", "Your network or firewall blocked a direct device-to-device connection. Try switching networks (for example, mobile data or another Wi-Fi).");
      }
    };

    dc.onopen = () => {
      sTunnelWire.classList.add("is-live");
      setStatus(sStatusTag, "Connected! Waiting for receiver to accept...", "is-connected");
      dc.send(JSON.stringify({
        type: 'meta',
        name: cleanName,
        size: file.size,
        mime: file.type || 'application/octet-stream',
        totalChunks,
        sessionPrefixB64: PeerCrypto.bufferToBase64Url(sessionPrefix.buffer)
      }));
    };

    dc.onmessage = async (event) => {
      if (typeof event.data !== 'string') return;
      const ctrl = safeJsonParse(event.data);
      if (!ctrl) return;

      if (ctrl.type === 'ready') {
        await streamEncryptedFile(dc, file, keyObj, sessionPrefix);
      } else if (ctrl.type === 'verified') {
        transferCompleted = true;
        sStepTransfer.className = "step-item done";
        setStatus(sStatusTag, "Transfer Complete & Verified", "is-connected");
        sCompleteAlert.classList.remove("hidden");
        btnCopyLink.classList.add("hidden");
        btnSenderCancel.className = "btn btn-primary";
        btnSenderCancel.textContent = "📤 Send Another File";
      } else if (ctrl.type === 'cancel') {
        transferCancelled = true;
        sTunnelWire.classList.remove("is-live");
        setStatus(sStatusTag, "Receiver cancelled transfer", "is-error");
      }
    };

    dc.onclose = () => {
      sTunnelWire.classList.remove("is-live");
      if (!transferCompleted && !transferCancelled) {
        transferCancelled = true;
        setStatus(sStatusTag, "Direct P2P connection closed", "is-error");
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'signal', signalType: 'offer', data: offer }));
    }
  }

  function waitForChannelDrain(dc) {
    return new Promise((resolve) => {
      if (dc.readyState !== 'open' || transferCancelled || dc.bufferedAmount <= PeerRTC.LOW_BUFFERED) {
        resolve();
        return;
      }
      const cleanup = () => {
        dc.removeEventListener('bufferedamountlow', onDone);
        dc.removeEventListener('close', onDone);
        dc.removeEventListener('error', onDone);
      };
      const onDone = () => {
        cleanup();
        resolve();
      };
      dc.addEventListener('bufferedamountlow', onDone);
      dc.addEventListener('close', onDone);
      dc.addEventListener('error', onDone);
    });
  }

  async function streamEncryptedFile(dc, file, keyObj, sessionPrefix) {
    setStatus(sStatusTag, "Encrypting & sending directly...", "is-connected");
    sProgressWrap.classList.remove("hidden");

    const hasher = new PeerCrypto.StreamingSha256();
    const startTime = Date.now();
    let offset = 0;
    let chunkIndex = 0;

    while (offset < file.size || (file.size === 0 && chunkIndex === 0)) {
      if (transferCancelled || dc.readyState !== 'open') return;

      if (dc.bufferedAmount >= PeerRTC.MAX_BUFFERED) {
        await waitForChannelDrain(dc);
        if (transferCancelled || dc.readyState !== 'open') return;
      }

      const slice = file.slice(offset, offset + PeerRTC.CHUNK_SIZE);
      const plainBuf = await slice.arrayBuffer();
      hasher.update(new Uint8Array(plainBuf));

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

    const fileSha256 = hasher.digestHex();
    if (dc.readyState === 'open') {
      dc.send(JSON.stringify({ type: 'complete', sha256: fileSha256 }));
    }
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

    const iceConfig = await PeerRTC.fetchIceConfig();
    const ws = new WebSocket(getWsUrl());
    activeWs = ws;

    const pc = new RTCPeerConnection(iceConfig);
    activePc = pc;
    const pendingCandidates = [];

    pc.onicecandidate = (e) => {
      if (e.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'signal', signalType: 'candidate', data: e.candidate }));
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        rTunnelWire.classList.remove("is-live");
        setStatus(rStatusTag, "Connection blocked", "is-error");
        showError("Direct Connection Failed:", "Your network or firewall blocked a direct device-to-device connection. Try switching networks (for example, mobile data or another Wi-Fi).");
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
      const msg = safeJsonParse(event.data);
      if (!msg || typeof msg.type !== 'string') return;

      if (msg.type === 'error') {
        setStatus(rStatusTag, friendlyErrorStatus(msg.code), "is-error");
        showError("Tunnel Error:", msg.message || friendlyErrorStatus(msg.code));
        return;
      }

      if (msg.type === 'room_joined') {
        setStatus(rStatusTag, "Connected to room. Linking directly to sender...");
        return;
      }

      if (msg.type === 'peer_left') {
        rTunnelWire.classList.remove("is-live");
        if (!transferCompleted) {
          setStatus(rStatusTag, "Sender disconnected", "is-error");
        }
        return;
      }

      if (msg.type === 'signal') {
        if (msg.signalType === 'offer' && msg.data) {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.data));
          await flushIceCandidates(pc, pendingCandidates);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'signal', signalType: 'answer', data: answer }));
          }
        } else if (msg.signalType === 'candidate' && msg.data) {
          if (pc.remoteDescription) {
            try { await pc.addIceCandidate(new RTCIceCandidate(msg.data)); } catch (_) {}
          } else {
            pendingCandidates.push(msg.data);
          }
        }
      }
    };

    ws.onerror = () => {
      setStatus(rStatusTag, "Connection failed", "is-error");
    };

    ws.onclose = () => {
      if (!transferCompleted && (!activeDc || activeDc.readyState !== 'open')) {
        setStatus(rStatusTag, "Signaling disconnected", "is-error");
      }
    };
  }

  function setupReceiverChannel(dc, keyObj) {
    let meta = null;
    let sessionPrefix = null;
    let expectedChunk = 0;
    let receivedBytes = 0;
    let startTime = 0;
    let accepted = false;
    let diskWriter = null;
    const decryptedChunks = [];
    const hasher = new PeerCrypto.StreamingSha256();
    let msgQueue = Promise.resolve();

    dc.onopen = () => {
      rTunnelWire.classList.add("is-live");
      setStatus(rStatusTag, "Connected! Reading file info...", "is-connected");
    };

    dc.onclose = async () => {
      rTunnelWire.classList.remove("is-live");
      if (!transferCompleted) {
        if (diskWriter) {
          try { await diskWriter.abort(); } catch (_) {}
          diskWriter = null;
        }
        if (btnReceiverCancel) btnReceiverCancel.classList.add("hidden");
        if (!transferCancelled) {
          setStatus(rStatusTag, "Direct connection closed", "is-error");
        }
      }
    };

    // Serialize all incoming DataChannel messages sequentially to prevent async chunk race conditions
    dc.onmessage = (event) => {
      msgQueue = msgQueue
        .then(() => processChannelMessage(event.data))
        .catch((err) => {
          setStatus(rStatusTag, "Transfer error", "is-error");
          showError("Transfer Error:", err.message || "Unexpected channel error.");
        });
    };

    async function processChannelMessage(data) {
      if (typeof data === 'string') {
        const ctrl = safeJsonParse(data);
        if (!ctrl || typeof ctrl.type !== 'string') return;

        if (ctrl.type === 'meta') {
          if (meta !== null) return; // Ignore duplicate meta frames
          const expectedTotal = Math.max(1, Math.ceil((ctrl.size || 0) / PeerRTC.CHUNK_SIZE));
          if (
            typeof ctrl.name !== 'string' ||
            !Number.isFinite(ctrl.size) ||
            ctrl.size < 0 ||
            !Number.isInteger(ctrl.totalChunks) ||
            ctrl.totalChunks !== expectedTotal
          ) {
            showError("Invalid Metadata:", "Sender sent malformed or inconsistent file metadata.");
            return;
          }

          let parsedPrefix;
          try {
            parsedPrefix = new Uint8Array(PeerCrypto.base64UrlToBuffer(ctrl.sessionPrefixB64));
          } catch (_) {
            showError("Invalid Metadata:", "Malformed session IV prefix.");
            return;
          }
          if (parsedPrefix.byteLength !== 4) {
            showError("Invalid Metadata:", "Invalid session IV prefix length.");
            return;
          }

          const cleanName = PeerRTC.sanitizeFilename(ctrl.name);
          meta = { ...ctrl, name: cleanName };
          sessionPrefix = parsedPrefix;
          rFileName.textContent = cleanName;
          rFileSize.textContent = PeerRTC.formatBytes(meta.size);
          rFileBox.classList.remove("hidden");
          btnAcceptDownload.classList.remove("hidden");
          setStatus(rStatusTag, "Ready to receive encrypted stream", "is-connected");

          btnAcceptDownload.onclick = async () => {
            btnAcceptDownload.disabled = true;
            // Use File System Access API for direct-to-disk streaming when available (zero RAM buildup)
            if (typeof window.showSaveFilePicker === 'function') {
              try {
                const handle = await window.showSaveFilePicker({ suggestedName: meta.name });
                diskWriter = await handle.createWritable();
              } catch (err) {
                if (err && err.name === 'AbortError') {
                  btnAcceptDownload.disabled = false;
                  return;
                }
                diskWriter = null; // Fallback to Blob
              }
            }

            accepted = true;
            btnAcceptDownload.textContent = "⏳ Receiving & Decrypting...";
            if (btnReceiverCancel) btnReceiverCancel.classList.remove("hidden");
            rProgressWrap.classList.remove("hidden");
            startTime = Date.now();
            dc.send(JSON.stringify({ type: 'ready' }));
          };

          if (btnReceiverCancel) {
            btnReceiverCancel.onclick = async () => {
              transferCancelled = true;
              if (activeDc && activeDc.readyState === 'open') {
                try { activeDc.send(JSON.stringify({ type: 'cancel' })); } catch (_) {}
              }
              if (diskWriter) {
                try { await diskWriter.abort(); } catch (_) {}
                diskWriter = null;
              }
              decryptedChunks.length = 0;
              cleanupConnections();
              rTunnelWire.classList.remove("is-live");
              btnReceiverCancel.classList.add("hidden");
              btnAcceptDownload.classList.add("hidden");
              setStatus(rStatusTag, "Transfer cancelled", "is-error");
            };
          }
          return;
        }

        if (ctrl.type === 'cancel') {
          rTunnelWire.classList.remove("is-live");
          if (diskWriter) { try { await diskWriter.abort(); } catch (_) {} diskWriter = null; }
          if (btnReceiverCancel) btnReceiverCancel.classList.add("hidden");
          setStatus(rStatusTag, "Sender cancelled transfer", "is-error");
          return;
        }

        if (ctrl.type === 'complete') {
          if (!meta || !accepted) {
            showError("Protocol Error:", "Unexpected completion before file acceptance.");
            return;
          }
          if (expectedChunk !== meta.totalChunks || receivedBytes !== meta.size) {
            if (diskWriter) { try { await diskWriter.abort(); } catch (_) {} diskWriter = null; }
            decryptedChunks.length = 0;
            showError(
              "Incomplete Transfer:",
              `Expected ${meta.totalChunks} chunks (${meta.size} bytes), received ${expectedChunk} (${receivedBytes} bytes).`
            );
            return;
          }

          const computedSha256 = hasher.digestHex();
          if (computedSha256 !== ctrl.sha256) {
            if (diskWriter) { try { await diskWriter.abort(); } catch (_) {} diskWriter = null; }
            decryptedChunks.length = 0;
            if (btnReceiverCancel) btnReceiverCancel.classList.add("hidden");
            setStatus(rStatusTag, "File check failed — file may be corrupted", "is-error");
            showError("Integrity Check Failed:", "The downloaded file did not match the sender's verification check.");
            return;
          }

          if (diskWriter) {
            await diskWriter.close();
          } else {
            const blob = new Blob(decryptedChunks, { type: meta.mime || 'application/octet-stream' });
            triggerDownload(blob, meta.name);
            decryptedChunks.length = 0;
          }

          transferCompleted = true;
          dc.send(JSON.stringify({ type: 'verified' }));
          setStatus(rStatusTag, "Downloaded & Verified", "is-connected");
          rCompleteAlert.classList.remove("hidden");
          btnAcceptDownload.classList.add("hidden");
          if (btnReceiverCancel) btnReceiverCancel.classList.add("hidden");
          return;
        }
        return;
      }

      // Binary encrypted chunk frame
      if (!meta || !accepted) return;
      try {
        const { chunkIndex, cipherBuffer } = PeerRTC.unpackFrame(data);
        if (chunkIndex !== expectedChunk) {
          throw new Error(`Out-of-order chunk: expected ${expectedChunk}, got ${chunkIndex}`);
        }
        const plainBuf = await PeerCrypto.decryptChunk(keyObj, sessionPrefix, chunkIndex, cipherBuffer);
        const plainBytes = new Uint8Array(plainBuf);
        hasher.update(plainBytes);

        if (diskWriter) {
          await diskWriter.write(plainBytes);
        } else {
          decryptedChunks.push(plainBytes);
        }

        expectedChunk++;
        receivedBytes += plainBytes.byteLength;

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
        if (diskWriter) { try { await diskWriter.abort(); } catch (_) {} diskWriter = null; }
        setStatus(rStatusTag, "Decryption failed!", "is-error");
        showError("Decryption Error:", err.message);
        try { dc.send(JSON.stringify({ type: 'cancel' })); } catch (_) {}
      }
    }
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
