/* One-use WebRTC camera room. Firestore carries SDP only; images stay on the peer connection. */
(() => {
  "use strict";
  const signaling = window.SFKPhotoSignaling;
  const TTL = 15 * 60 * 1000;
  let room = null;

  function failPending(session, message) {
    if (session.pending) {
      clearTimeout(session.pending.timer);
      session.pending.reject(new Error(message));
      session.pending = null;
    }
    session.photo = null;
  }

  function refreshPhotoTimeout(session) {
    if (!session.pending) return;
    clearTimeout(session.pending.timer);
    // Time out only when the camera or transfer has stopped making progress.
    session.pending.timer = setTimeout(() => failPending(session, "Phone photo stalled. Please check the connection and try again."), 18000);
  }

  function handleMessage(session, event) {
    if (typeof event.data === "string") {
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message.type === "camera-frame") {
        if (Number.isInteger(message.width) && Number.isInteger(message.height) && message.width > 0 && message.height > 0 && message.width <= 8192 && message.height <= 8192) session.onFrame?.(message);
        return;
      }
      if (message.type === "mirror-request") {
        if (session === room && typeof message.enabled === "boolean") session.onMirror?.(message.enabled);
        return;
      }
      if (message.type === "zoom-state") {
        if (Number.isFinite(message.zoom) && Number.isFinite(message.digital)) session.onZoom?.(message);
        return;
      }
      if (message.type === "start-session") {
        if (session === room && session.channel?.readyState === "open") session.onStart?.();
        return;
      }
      if (!session.pending || message.id !== session.pending.id) return;
      if (message.type === "photo" && Number.isInteger(message.bytes) && message.bytes > 0 && message.bytes <= 64 * 1024 * 1024) {
        session.photo = { id: message.id, expected: message.bytes, mime: ["image/png","image/webp"].includes(message.mime) ? message.mime : "image/jpeg", bytes: new Uint8Array(message.bytes), size: 0 };
        session.pending.headerAt = performance.now();
        refreshPhotoTimeout(session);
        try { session.pending.onStart?.(message.bytes); } catch {}
      } else if (message.type === "photo-end") {
        const photo = session.photo;
        if (!photo || photo.id !== message.id || photo.size !== photo.expected) { failPending(session, "The phone photo was incomplete. Please try again."); return; }
        const pending = session.pending;
        session.pending = null;
        session.photo = null;
        clearTimeout(pending.timer);
        const blob = new Blob([photo.bytes], { type: photo.mime });
        try { pending.onTiming?.({ bytes:photo.expected, captureMs:Math.round((pending.headerAt || performance.now())-pending.startedAt), transferMs:Math.round(performance.now()-(pending.headerAt || pending.startedAt)) }); } catch {}
        pending.resolve(blob);
        try { session.channel.send(JSON.stringify({ type:"photo-ack", id:message.id })); } catch {}
      } else if (message.type === "photo-error") {
        failPending(session, "The phone could not take a photo. Please try again.");
      }
      return;
    }
    if (!session.photo || !session.pending) return;
    const add = (buffer) => {
      if (session !== room || !session.photo) return;
      if (session.photo.size + buffer.byteLength > session.photo.expected) { failPending(session, "The phone photo was too large."); return; }
      session.photo.bytes.set(new Uint8Array(buffer), session.photo.size);
      session.photo.size += buffer.byteLength;
      if (session.photo.size === session.photo.expected || session.photo.size - (session.photo.lastProgress || 0) >= Math.max(256 * 1024, session.photo.expected / 20)) {
        session.photo.lastProgress = session.photo.size;
        refreshPhotoTimeout(session);
        const percent = Math.round(100 * session.photo.size / session.photo.expected);
        try { session.pending.onProgress?.(percent); } catch {}
      }
    };
    if (event.data instanceof ArrayBuffer) add(event.data);
    else if (event.data instanceof Blob) event.data.arrayBuffer().then(add).catch(() => failPending(session, "Unable to receive the phone photo."));
  }

  function disconnect() {
    const session = room;
    if (!session) return;
    room = null;
    clearTimeout(session.expiryTimer);
    clearTimeout(session.connectTimer);
    session.signal?.close();
    failPending(session, "Phone camera disconnected.");
    session.unsubscribe?.();
    try { session.channel?.close(); } catch {}
    try { session.peer?.close(); } catch {}
    // Removing the room invalidates the QR; the TTL also protects abandoned rooms.
    session.ref?.delete().catch(() => {});
  }

  async function createRoom({ onStream, onStatus, onDisconnected, onZoom, onStart, onFrame, onMirror }) {
    disconnect();
    if (!window.isSecureContext || !window.RTCPeerConnection || !crypto?.getRandomValues) throw new Error("Phone pairing requires HTTPS and WebRTC.");
    if (!window.firebase?.firestore) throw new Error("Firebase is unavailable. Check your connection.");
    if (!firebase.apps.length) firebase.initializeApp(window.SFK_FIREBASE_CONFIG);
    const db = window.SFK_CLASSBOARD_FIREBASE_DB || window.firebase.firestore();
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const id = Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("");
    const iceServers = await signaling.iceServers();
    const session = { id, ref: db.collection("photoboothPairs").doc(id), peer: new RTCPeerConnection({ iceServers }), onStatus, onDisconnected, onZoom, onStart, onFrame, onMirror, pending: null };
    room = session;
    const peer = session.peer;
    session.signal = signaling.create(peer, session.ref, "host");
    peer.addTransceiver("video", { direction: "recvonly" });
    session.channel = peer.createDataChannel("photos", { ordered: true });
    session.channel.binaryType = "arraybuffer";
    session.channel.onmessage = (event) => handleMessage(session, event);
    session.channel.onopen = () => {
      if (room !== session) return;
      clearTimeout(session.expiryTimer);
      clearTimeout(session.connectTimer);
      session.signal.close();
      session.unsubscribe?.();
      session.unsubscribe = null;
      session.ref.delete().catch(() => {}); // The QR is now spent; the peer connection remains live.
      onStatus("Phone connected. Ready for photos!", true);
    };
    session.channel.onclose = () => { if (room === session) { failPending(session, "Phone camera disconnected."); onDisconnected(); } };
    peer.ontrack = (event) => {
      if (room !== session) return;
      // A small playout target where available; browsers may ignore it.
      try { if ("jitterBufferTarget" in event.receiver) event.receiver.jitterBufferTarget = 80; } catch {}
      onStream(event.streams[0] || new MediaStream([event.track]));
    };
    peer.onconnectionstatechange = () => {
      if (room !== session) return;
      if (peer.connectionState === "failed" || peer.connectionState === "closed") { failPending(session, "Phone connection lost."); onDisconnected(); }
      else if (peer.connectionState === "disconnected") onStatus("Phone signal interrupted. Waiting to reconnect…", false);
      else if (peer.connectionState === "connected" && session.channel.readyState === "open") onStatus("Phone connected. Ready for photos!", true);
    };
    try {
      onStatus("Creating private pairing code…", false);
      await peer.setLocalDescription(await peer.createOffer());
      const roomData = () => ({
        offer: { type: peer.localDescription.type, sdp: peer.localDescription.sdp },
        createdAt: firebase.firestore.FieldValue.serverTimestamp(),
        expiresAt: firebase.firestore.Timestamp.fromMillis(Date.now() + TTL)
      });
      let fast = true;
      if (room !== session) throw new Error("Pairing was cancelled.");
      try {
        await session.ref.set({...roomData(), signalingVersion:2, hostCandidates:[], phoneCandidates:[]});
      } catch (error) {
        if (error.code !== "permission-denied" || room !== session) throw error;
        // Compatibility with deployments that have not published the new rules.
        fast = false;
        session.signal.close();
        await signaling.waitForIce(peer, 6500);
        if (room !== session) throw new Error("Pairing was cancelled.");
        await session.ref.set(roomData());
      }
      if (fast) session.signal.enable();
      if (room !== session) { session.ref.delete().catch(() => {}); throw new Error("Pairing was cancelled."); }
      session.unsubscribe = session.ref.onSnapshot(async (snap) => {
        if (room !== session) return;
        if (!snap.exists) { if (session.channel.readyState !== "open") onDisconnected(); return; }
        const data = snap.data();
        const answer = data?.answer;
        session.latestData = data;
        if (answer && !session.answerStarted) {
          session.answerStarted = true;
          try {
            await peer.setRemoteDescription(answer);
            if (room !== session || session.channel.readyState === "open") return;
            onStatus("Connecting phone camera…", false);
            session.connectTimer = setTimeout(() => {
              if (room === session && session.channel.readyState !== "open") {
                onStatus("Connection blocked or too slow. Try a new QR code; different networks may need a TURN relay.", false);
              }
            }, 20000);
          } catch (error) { onStatus("Could not connect to this phone. Generate a new code.", false); onDisconnected(); return; }
        }
        if (fast && peer.remoteDescription) await session.signal.ingest(session.latestData);
      }, (error) => { if (room === session) { onStatus(`Pairing error: ${error.message}`, false); onDisconnected(); } });
      session.expiryTimer = setTimeout(() => { if (room === session) { onStatus("Pairing code expired. Generate another code.", false); disconnect(); onDisconnected(); } }, TTL);
      const url = new URL("phone-camera.html", location.href);
      url.hash = `pair=${id}`;
      return url.href;
    } catch (error) {
      if (room === session) disconnect();
      throw error;
    }
  }

  function sendControl(payload) {
    const session = room;
    if (session?.channel?.readyState !== "open") return false;
    try { session.channel.send(JSON.stringify(payload)); return true; } catch { return false; }
  }

  function requestPhoto({ onProgress, onStart, onTiming } = {}) {
    const session = room;
    if (!session || session.channel?.readyState !== "open") return Promise.reject(new Error("Phone is not connected. Reconnect it and try again."));
    if (session.pending) return Promise.reject(new Error("The phone is still taking a photo."));
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    return new Promise((resolve, reject) => {
      session.pending = { id, resolve, reject, timer:null, onProgress, onStart, onTiming, startedAt:performance.now() };
      refreshPhotoTimeout(session);
      try { session.channel.send(JSON.stringify({ type: "capture", id })); }
      catch (error) { failPending(session, "Unable to ask the phone to take a photo."); }
    });
  }

  window.SFKPhoneCamera = { createRoom, requestPhoto, sendControl, disconnect, get connected() { return room?.channel?.readyState === "open"; } };
})();
