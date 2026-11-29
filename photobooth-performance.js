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
    const emitted=video.jitterBufferEmittedCount, buffer=video.jitterBufferDelay;
    const bufferDelay=direction==='in' && dt>0 && emitted>previous.emitted && buffer>=previous.buffer ? (buffer-previous.buffer)/(emitted-previous.emitted) : null;
    const path = pair ? [stats.get(pair.localCandidateId)?.candidateType, stats.get(pair.remoteCandidateId)?.candidateType].includes('relay') ? 'Relay' : 'Direct' : null;
    return { id:video.id, timestamp:video.timestamp, bytes, frames, packets, lost, loss, fps, rtt, bandwidth, bitrate, emitted, buffer, bufferDelay, width:finite(video.frameWidth), height:finite(video.frameHeight), path, limited:video.qualityLimitationReason };
  }
  function nextTier(current, goodCount, s) {
    const thresholds=[0,650000,1400000,3000000], raise=[950000,1900000,4200000,Infinity];
    const delay=s.receiverDelay ?? s.bufferDelay;
    const severe=(delay != null && delay>.24) || (s.loss != null && s.loss>.10) || (s.bandwidth != null && s.bandwidth<450000);
    const bad=severe || (s.bandwidth != null && s.bandwidth<thresholds[current]) || (delay != null && delay>.12) || (s.loss != null && s.loss>.035) || s.limited==='cpu';
    if(bad) return {tier:Math.max(0,current-(severe?2:1)),good:0};
    // RTT alone is not congestion; a stable distant relay may still support HD.
    const good=s.bandwidth != null && s.bandwidth>raise[current] && (delay==null || delay<.08) && (s.loss==null || s.loss<.015) && s.limited!=='cpu';
    const n=good?goodCount+1:0;
    return n>=6?{tier:Math.min(3,current+1),good:0}:{tier:current,good:n};
  }
  function label(s) {
    if (!s) return 'Measuring connection…';
    return [s.width && s.height ? `${s.width}×${s.height}` : null, s.fps !== null ? `${Math.round(s.fps)} FPS` : null, s.rtt !== null ? `${Math.round(s.rtt*1000)} ms RTT` : null, s.bufferDelay != null ? `${Math.round(s.bufferDelay*1000)} ms buffer` : null, s.path].filter(Boolean).join(' · ') || 'Measuring connection…';
  }
  window.SFKPhotoPerformance = {sample,nextTier,label};
})();
