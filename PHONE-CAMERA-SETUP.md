# Memories / Photobooth — Fast Phone Camera update

## Install
1. Back up your existing repository. Copy the HTML/JS files and `sw.js` from this update into the same root as the existing ClassBoard app, replacing matching files. `photobooth-signaling.js` is new and must be uploaded too. Keep other existing app files/assets unchanged.
2. In Firebase Console → Firestore Database → Rules, replace ONLY the existing `match /photoboothPairs/{pairId}` block with the supplied `firestore-photobooth.rules` snippet and publish. The complete `firestore.rules` is supplied as an alternative if your live rules have not been changed since the original project. Do not publish the snippet by itself. Back up live rules before editing. Without the new rules the updated client falls back to slower non-trickle signaling.
3. Deploy on HTTPS (e.g. GitHub Pages). Refresh both devices after deployment. Close and reopen installed PWA if necessary. Open Memories → Photobooth; a missing/blocked local webcam now switches to Phone Camera automatically. Scan the private QR code, allow the phone camera, and keep the phone tab visible. No desktop webcam is required.

## Different Wi-Fi / mobile data
Both devices need working internet. The new trickle ICE signaling exchanges candidates while they are discovered, with STUN discovery by default. Some school networks, carrier-grade NAT, or restrictive firewalls prevent direct WebRTC. For dependable cross-network pairing, configure a TURN service you control, ideally with short-lived credentials issued by your backend. TURN credentials are NOT included in this update; no relay service was provisioned or tested.

Both pages load `firebase-config.js` before the new signaling helper. Your own deployment can set `window.SFK_PHOTOBOOTH_ICE_SERVERS` to an RTCIceServer array before that helper runs. Example shape (placeholders, not working credentials):

```js
window.SFK_PHOTOBOOTH_ICE_SERVERS = [
  {urls: 'stun:stun.l.google.com:19302'},
  {urls: ['turn:YOUR_RELAY_HOST:3478?transport=udp', 'turns:YOUR_RELAY_HOST:443?transport=tcp'], username: 'SHORT_LIVED_USERNAME', credential: 'SHORT_LIVED_CREDENTIAL'}
];
```

Do not commit permanent TURN passwords or provider API secrets to a public GitHub repository. Obtain temporary credentials securely and ensure both devices can reach the relay. If STUN-only pairing fails, try a new code or temporarily use the same network.

## Changes and tradeoffs
- QR appears once the room is created rather than waiting for full network discovery; the phone also publishes its answer immediately with the updated rules.
- Full live camera frames are captured without repeatedly changing camera constraints or taking maximum-resolution stills. JPEG output is capped at 1920 pixels on its longest side, with compression and optional downscaling for faster transfers. This trades original full-resolution quality for responsiveness. Filters, cropping, countdown, mirroring and photocard layouts stay unchanged.
- Preview bandwidth is limited, and briefly reduced during photo transfer. A stalled transfer reports an error earlier rather than waiting indefinitely.
- Pairing codes remain private, one-use, and expire after 15 minutes. Firestore carries signaling only; photos and video stay on the WebRTC connection. The room is deleted upon connection. Do not share codes publicly. Keep Firestore TTL enabled for expiresAt on photoboothPairs to clean abandoned rooms.

## Validation
JavaScript syntax, file references, and a mocked signaling exchange were checked locally. No live Firebase deployment, TURN connection, physical phone camera or cross-network latency test was performed. Test Wi-Fi ↔ mobile data, no-webcam PC, front/rear camera, and a complete multi-shot session after deployment.
