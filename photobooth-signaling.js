/* Private one-use Firestore signaling; media is sent via WebRTC, never Firestore. */
(() => {
  'use strict';
  const defaults = [{urls:['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302']}];
  async function iceServers() {
    const configured = window.SFK_PHOTOBOOTH_ICE_SERVERS;
    return Array.isArray(configured) && configured.length ? configured : defaults;
  }
  function waitForIce(peer, ms = 3500) {
    if (peer.iceGatheringState === 'complete') return Promise.resolve();
    return new Promise(resolve => {
      const finish = () => {clearTimeout(timer); peer.removeEventListener('icegatheringstatechange', check); resolve();};
      const check = () => {if (peer.iceGatheringState === 'complete') finish();};
      const timer = setTimeout(finish, ms);
      peer.addEventListener('icegatheringstatechange', check);
    });
  }
  function create(peer, ref, role, onError = console.warn) {
    const field = role === 'host' ? 'hostCandidates' : 'phoneCandidates';
    const remoteField = role === 'host' ? 'phoneCandidates' : 'hostCandidates';
    let active = true, enabled = false, timer, queue = [], writing = false, count = 0;
    const seen = new Set();
    let reading = Promise.resolve();
    const flush = async () => {
      timer = null;
      if (!active || !enabled || writing || !queue.length) return;
      writing = true;
      const batch = queue.splice(0);
      try {await ref.update({[field]:firebase.firestore.FieldValue.arrayUnion(...batch)});}
      catch (error) {if (active) onError(error);}
      finally {writing = false; if (active && queue.length) schedule();}
    };
    function schedule() {if (enabled && active && !timer && !writing) timer = setTimeout(flush, 100);}
    function candidate(event) {
      if (!active || !event.candidate || count >= 64) return;
      const value = JSON.stringify(event.candidate.toJSON());
      if (value.length > 4096) return;
      count++; queue.push(value); schedule();
    }
    peer.addEventListener('icecandidate', candidate);
    return {
      enable() {enabled = true; schedule();},
      ingest(data) {
        const items = Array.isArray(data?.[remoteField]) ? data[remoteField] : [];
        reading = reading.then(async () => {
          if (!active || !peer.remoteDescription) return;
          for (const item of items.slice(0,64)) {
            if (!active || typeof item !== 'string' || item.length > 4096 || seen.has(item)) continue;
            seen.add(item);
            try {await peer.addIceCandidate(JSON.parse(item));} catch (error) {if (active) console.warn('ICE candidate rejected', error);}
          }
        });
        return reading;
      },
      close() {active = false; clearTimeout(timer); queue = []; peer.removeEventListener('icecandidate', candidate);}
    };
  }
  window.SFKPhotoSignaling = {iceServers, waitForIce, create};
})();
