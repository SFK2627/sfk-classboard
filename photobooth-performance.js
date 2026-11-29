/* Live measurements and conservative adaptation; no external telemetry. */
(() => {
  'use strict';
  const finite = v => Number.isFinite(v) ? v : null;
  async function sample(peer, direction, previous) {
    const stats = await peer.getStats();
    const rows = Array.from(stats.values());
    const type = direction === 'out' ? 'outbound-rtp' : 'inbound-rtp';
    const video = rows.find(r => r.type === type && (r.kind || r.mediaType) === 'video');
    if (!video) return null;
    const transport = stats.get(video.transportId) || rows.find(r => r.type === 'transport' && r.selectedCandidatePairId);
    const pair = stats.get(transport?.selectedCandidatePairId) || rows.find(r => r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded');
    const remote = direction === 'out' ? stats.get(video.remoteId) : video;
    const bytes = direction === 'out' ? video.bytesSent : video.bytesReceived;
    const frames = direction === 'out' ? video.framesEncoded : video.framesDecoded;
    const dt = previous?.id === video.id ? (video.timestamp - previous.timestamp) / 1000 : 0;
    const packets = remote?.packetsReceived;
    const lost = remote?.packetsLost;
    const dLost = lost - previous?.lost, dPackets = packets - previous?.packets;
    const loss = dt > 0 && dLost >= 0 && dPackets >= 0 && dLost + dPackets > 0 ? dLost / (dLost + dPackets) : null;
    const fps = finite(video.framesPerSecond) ?? (dt > 0 && frames >= previous.frames ? (frames - previous.frames) / dt : null);
    const rtt = finite(pair?.currentRoundTripTime) ?? finite(remote?.roundTripTime);
    const bandwidth = finite(pair?.availableOutgoingBitrate);
    const bitrate = dt > 0 && bytes >= previous.bytes ? (bytes - previous.bytes) * 8 / dt : null;
    const path = pair ? [stats.get(pair.localCandidateId)?.candidateType, stats.get(pair.remoteCandidateId)?.candidateType].includes('relay') ? 'Relay' : 'Direct' : null;
    return { id:video.id, timestamp:video.timestamp, bytes, frames, packets, lost, loss, fps, rtt, bandwidth, bitrate, width:finite(video.frameWidth), height:finite(video.frameHeight), path, limited:video.qualityLimitationReason };
  }
  function nextTier(current, goodCount, s) {
    const bad = (s.bandwidth !== null && s.bandwidth < 1500000) || (s.rtt !== null && s.rtt > .32) || (s.loss !== null && s.loss > .055) || s.limited === 'cpu';
    const good = s.bandwidth !== null && s.bandwidth > (current === 0 ? 2300000 : 4800000) && (s.rtt === null || s.rtt < .18) && (s.loss === null || s.loss < .015) && s.limited !== 'cpu';
    if (bad) return {tier:Math.max(0,current-1),good:0};
    const n = good ? goodCount+1 : 0;
    return n >= 4 ? {tier:Math.min(2,current+1),good:0} : {tier:current,good:n};
  }
  function label(s) {
    if (!s) return 'Measuring connection…';
    return [s.width && s.height ? `${s.width}×${s.height}` : null, s.fps !== null ? `${Math.round(s.fps)} FPS` : null, s.rtt !== null ? `${Math.round(s.rtt*1000)} ms RTT` : null, s.path].filter(Boolean).join(' · ') || 'Measuring connection…';
  }
  window.SFKPhotoPerformance = {sample,nextTier,label};
})();
