(() => {
  "use strict";
  const signaling = window.SFKPhotoSignaling;
  let signal, unsubscribe, initialRoom, connecting = false, connectTimer;
  const preview = document.getElementById("phonePreview");
  const start = document.getElementById("phoneStart");
  const capture = document.getElementById("phoneCapture");
  const flip = document.getElementById("phoneFlip");
  const mirror = document.getElementById("phoneMirror");
  let mirrored = false;
  const stop = document.getElementById("phoneStop");
  const area = document.querySelector(".cameraArea");
  const status = document.getElementById("phoneStatus");
  const zoomInput = document.getElementById("phoneZoom");
  const zoomLabel = document.getElementById("phoneZoomValue");
  const countdown = document.getElementById("phoneCountdown");
  const id = new URLSearchParams(location.hash.slice(1)).get("pair");
  let ref, stream, peer, channel, mode = "environment", busy = false, zoom = 1, zoomTimer, photoAck, activePhotoId;
  let sessionReady = false, sessionActive = false;
  let recoveryKey = null, recoveryTimer, recovering = false, generation = 0, statsTimer, statsBusy = false, previousStats = null, autoTier = 1, receiverHealth = null, goodSamples = 0, wakeLock, focusTimer;
  const tools = document.getElementById("phoneCameraTools"), statsLabel = document.getElementById("phoneNetworkStats");
  const light = document.getElementById("phoneLight"), evButton = document.getElementById("phoneExposureToggle"), evPanel = document.getElementById("phoneExposurePanel"), evInput = document.getElementById("phoneExposure"), focusMark = document.getElementById("phoneFocusMark");
  const videoTrack = () => stream?.getVideoTracks()[0];
  function cameraCaps() {try {return videoTrack()?.getCapabilities?.() || {};} catch {return {};}}
  async function wakeScreen() {
    if (document.visibilityState !== "visible" || !stream || wakeLock || !navigator.wakeLock) return;
    try { const lock = await navigator.wakeLock.request("screen"); if (!stream) {await lock.release();return;} wakeLock=lock;lock.addEventListener("release",()=>{if(wakeLock===lock)wakeLock=null;}); } catch {}
  }
  document.addEventListener("visibilitychange", () => {if(document.visibilityState === "visible") wakeScreen();});
  async function configureCameraTools() {
    const track=videoTrack(), caps=cameraCaps();
    light.hidden = caps.torch !== true;
    light.setAttribute("aria-pressed",String(Boolean(track?.getSettings?.().torch)));
    const ev=caps.exposureCompensation;
    evButton.hidden = !(ev && Number.isFinite(ev.min) && Number.isFinite(ev.max) && ev.max>ev.min);
    evPanel.hidden=true;evButton.setAttribute("aria-expanded","false");
    if(!evButton.hidden) {evInput.min=ev.min;evInput.max=ev.max;evInput.step=ev.step>0?ev.step:.1;evInput.value=track.getSettings?.().exposureCompensation??Math.max(ev.min,Math.min(ev.max,0));}
    const advanced={};
    if(caps.focusMode?.includes?.("continuous"))advanced.focusMode="continuous";
    if(caps.exposureMode?.includes?.("continuous"))advanced.exposureMode="continuous";
    if(Object.keys(advanced).length)try{await applyCameraConstraints(track,{advanced:[advanced]});}catch{}
  }
  light.addEventListener("click",async()=>{const track=videoTrack();if(!track||busy||sessionActive)return;const next=light.getAttribute("aria-pressed")!=="true";try{await applyCameraConstraints(track,{advanced:[{torch:next}]});light.setAttribute("aria-pressed",String(track.getSettings?.().torch??next));}catch{say("Flashlight unavailable on this camera.",true);}});
  evButton.addEventListener("click",()=>{evPanel.hidden=!evPanel.hidden;evButton.setAttribute("aria-expanded",String(!evPanel.hidden));});
  evInput.addEventListener("change",async()=>{if(busy||sessionActive)return;try{await applyCameraConstraints(videoTrack(),{advanced:[{exposureCompensation:Number(evInput.value)}]});}catch{say("Exposure adjustment unavailable.",true);}});
  preview.addEventListener("click",async event=>{
    const track=videoTrack(), caps=cameraCaps();if(!track||busy||sessionActive||!(caps.pointsOfInterest || navigator.mediaDevices?.getSupportedConstraints?.().pointsOfInterest))return;
    const r=preview.getBoundingClientRect(), fit=Math.min(r.width/preview.videoWidth,r.height/preview.videoHeight), w=preview.videoWidth*fit,h=preview.videoHeight*fit;
    let x=(event.clientX-r.left-(r.width-w)/2)/w,y=(event.clientY-r.top-(r.height-h)/2)/h;
    if(x<0||x>1||y<0||y>1)return;if(mirrored)x=1-x;const c=cropForShape(raw.videoWidth,raw.videoHeight,wantedShape());if(raw.videoWidth&&raw.videoHeight){x=(c.x+x*c.w)/raw.videoWidth;y=(c.y+y*c.h)/raw.videoHeight;}
    try {await applyCameraConstraints(track,{advanced:[{pointsOfInterest:[{x,y}],...(caps.focusMode?.includes?.("single-shot")?{focusMode:"single-shot"}:{})}]});
      const a=area.getBoundingClientRect();focusMark.style.left=`${event.clientX-a.left}px`;focusMark.style.top=`${event.clientY-a.top}px`;focusMark.hidden=false;clearTimeout(focusTimer);focusTimer=setTimeout(()=>focusMark.hidden=true,650);
    }catch{}
  });
  function startStats() {
    clearInterval(statsTimer);previousStats=null;receiverHealth=null;goodSamples=0;
    const current=peer;
    statsTimer=setInterval(async()=>{
      if(statsBusy||peer!==current||current.connectionState!=="connected")return;statsBusy=true;
      try{const data=await window.SFKPhotoPerformance.sample(current,"out",previousStats);if(!data||peer!==current)return;previousStats=data;statsLabel.textContent=window.SFKPhotoPerformance.label(data);
        if(qualityMode==="auto"&&!busy){const health=receiverHealth && performance.now()-receiverHealth.at<4000?receiverHealth:null;const n=window.SFKPhotoPerformance.nextTier(autoTier,goodSamples,{...data,receiverDelay:health?.delay,loss:Math.max(data.loss??0,health?.loss??0)});goodSamples=n.good;if(n.tier!==autoTier){autoTier=n.tier;tunePreview(current.getSenders().find(s=>s.track?.kind==="video"));}}
      }catch{}finally{statsBusy=false;}
    },1000);
  }
  function scheduleRecovery(delay=3500) {
    if(recovering||recoveryTimer)return;
    if(!recoveryKey){cleanup("Connection lost. Generate a new pairing code to reconnect.");return;}
    recoveryTimer=setTimeout(()=>{recoveryTimer=null;if(peer?.connectionState!=="connected"||channel?.readyState!=="open")recoverCamera();},delay);
  }
  async function recoverCamera(){
    if(recovering||!recoveryKey)return;
    const key=recoveryKey, ticket=++generation;recovering=true;connecting=false;
    clearTimeout(connectTimer);clearInterval(frameTimer);clearInterval(statsTimer);signal?.close();signal=null;unsubscribe?.();unsubscribe=null;
    if(channel)channel.onclose=null;if(peer)peer.onconnectionstatechange=null;
    try{channel?.close();peer?.close();}catch{}channel=peer=null;
    photoAck?.reject(new Error("Connection interrupted."));activePhotoId=null;busy=false;photoLimited=false;sessionReady=sessionActive=false;capture.disabled=true;mirror.disabled=true;flip.disabled=true;countdown.hidden=true;
    statsLabel.textContent="Reconnecting…";say("Reconnecting automatically… Keep this page open.");
    const nextRef=ref.parent.doc(key), end=Date.now()+45000;
    while(ticket===generation&&Date.now()<end){
      try{const snapshot=await nextRef.get({source:"server"});if(ticket!==generation)return;const data=snapshot.data();if(snapshot.exists&&data?.offer&&!data.answer&&data.expiresAt?.toMillis()>Date.now()){ref=nextRef;initialRoom=data;await connect(true);return;}}catch{}
      await new Promise(r=>setTimeout(r,1200));
    }
    if(ticket===generation)cleanup("Unable to reconnect. Scan a new QR code.");
  }


  const app = document.querySelector(".phoneApp");
  // iOS/Android browser toolbars can change the visual viewport after pairing.
  // Measure it directly; keep all controls inside that visible rectangle.
  function fitVisibleViewport() {
    const vv = window.visualViewport;
    const width = Math.floor(vv?.width || window.innerWidth);
    const height = Math.floor(vv?.height || window.innerHeight);
    if (width < 1 || height < 1) return;
    const style = document.documentElement.style;
    style.setProperty("--phone-vv-width", `${width}px`);
    style.setProperty("--phone-vv-height", `${height}px`);
    style.setProperty("--phone-vv-left", `${vv?.offsetLeft || 0}px`);
    style.setProperty("--phone-vv-top", `${vv?.offsetTop || 0}px`);
    app.classList.toggle("is-short", height <= 460);
    app.classList.toggle("is-tiny", height <= 300);
    app.classList.toggle("is-wide", width > height && width >= 400);
    fitCameraFrame();
  }
  const cameraWell=document.querySelector(".cameraWell");
  function fitCameraFrame(){
    if(!cameraWell)return;
    const w=cameraWell.clientWidth,h=cameraWell.clientHeight;
    if(!w||!h)return;
    const ratio=matchMedia("(orientation: landscape)").matches?16/9:3/4;
    const fw=Math.min(w,h*ratio),fh=fw/ratio;
    area.style.setProperty("--preview-fit-width",`${fw}px`);
    area.style.setProperty("--preview-fit-height",`${fh}px`);
  }
  if(window.ResizeObserver&&cameraWell)new ResizeObserver(fitCameraFrame).observe(cameraWell);
  window.addEventListener("resize", fitVisibleViewport, {passive:true});
  window.visualViewport?.addEventListener("resize", fitVisibleViewport, {passive:true});
  window.visualViewport?.addEventListener("scroll", fitVisibleViewport, {passive:true});
  window.addEventListener("pageshow", fitVisibleViewport);
  fitVisibleViewport();

  function say(message, error = false) { status.textContent = message; status.classList.toggle("error", error); }
  function showCountdown(value, caption) {
    countdown.hidden = false;
    document.getElementById("phoneCountdownNumber").textContent = String(value);
    document.getElementById("phoneCountdownCaption").textContent = caption || "Get ready!";
  }
  function sendState(message) {
    if (channel?.readyState !== "open") return false;
    try { channel.send(JSON.stringify(message)); return true; } catch { return false; }
  }
  function applyMirror(enabled) {
    mirrored = Boolean(enabled);
    area.classList.toggle("is-mirrored", mirrored);
    mirror.setAttribute("aria-pressed", String(mirrored));
    mirror.querySelector("span").textContent = mirrored ? "Mirror On" : "Mirror Off";
  }
  function requestMirror() {
    if (busy || sessionActive || channel?.readyState !== "open") return;
    const next = !mirrored;
    if (sendState({type:"mirror-request", enabled:next})) applyMirror(next);
  }
  function updateCaptureButton(label = "Start Photo Session") {
    const connected = channel?.readyState === "open";
    document.body.classList.toggle("is-connected", connected);
    capture.hidden = mirror.hidden = !connected;
    mirror.disabled = !connected || sessionActive || busy;
    orientationButton.disabled=true;
    fitVisibleViewport();
    capture.disabled = !connected || !sessionReady || sessionActive || rotationPending || !frameMatches() || peer?.connectionState === "disconnected" || peer?.connectionState === "failed";
    capture.querySelector(".shutterLabel").textContent = `📸 ${label}`;
    capture.title = label;
    capture.setAttribute("aria-label", label);
  }
  function requestSession() {
    if (!sessionReady || sessionActive || busy || rotationPending || !frameMatches() || channel?.readyState !== "open") return;
    sessionActive = true;
    updateCaptureButton();
    say("Starting photo session…");
    if (!sendState({ type:"start-session" })) {
      sessionActive = false;
      updateCaptureButton();
      say("Connection interrupted. Try again.", true);
    }
  }
  async function applyZoom(value = zoom) {
    zoom = Math.max(1, Math.min(Number(zoomInput.max) || 3, Number(value) || 1));
    zoomInput.value = String(zoom);
    zoomLabel.textContent = `${zoom.toFixed(1)}×`;
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    const range = track.getCapabilities?.().zoom;
    let digital = zoom;
    if (range && Number.isFinite(range.min) && Number.isFinite(range.max) && track.applyConstraints) {
      try { await applyCameraConstraints(track,{ advanced:[{ zoom:Math.max(range.min, Math.min(range.max, zoom)) }] }); digital = 1; }
      catch { digital = zoom; }
    }
    area.style.setProperty("--camera-digital-zoom", String(digital));
    sendState({ type:"zoom-state", zoom, digital, max:Number(zoomInput.max) });
  }
  function configureZoom() {
    const track = stream?.getVideoTracks()[0];
    const range = track?.getCapabilities?.().zoom;
    zoomInput.min = "1";
    zoomInput.max = String(range && range.max > 1 ? Math.min(6, range.max) : 3);
    zoom = 1;
    applyZoom(1).catch(() => {});
  }
  const QUALITY = {
    auto: { edge:1920, bitrate:3500000, fps:30 },
    fluid: { edge:1280, bitrate:4200000, fps:60 },
    smooth: { edge:960, bitrate:900000, fps:24 },
    hd: { edge:1920, bitrate:5000000, fps:30 },
    full: { edge:Infinity, bitrate:8000000, fps:30 }
  };
  let qualityMode = "auto", qualityQueue = Promise.resolve(), photoLimited = false;
  let lastFrameKey = "", frameTimer;
  let rotationTimer, rotationQueue=Promise.resolve(), rotationVersion=0, rotationPending=false, switchingCamera=false, pendingShape=null;
  const orientationButton=document.getElementById("phoneOrientationMode");
  // The phone UI is the only orientation authority; no cycling through incompatible camera modes.
  const orientationMedia=matchMedia("(orientation: landscape)");
  function screenShape(){return orientationMedia.matches?"landscape":"portrait";}
  function wantedShape(){return screenShape();}
  function frameShape(w,h){return w>0&&h>0?(w>h?"landscape":h>w?"portrait":"square"):null;}
  function targetRatio(shape){return shape==="landscape"?16/9:3/4;}
  function ratioMatches(w,h,shape){return Boolean(w>0&&h>0&&Math.abs((w/h)/targetRatio(shape)-1)<0.008);}
  function frameMatches(){return !rotationPending&&ratioMatches(preview.videoWidth,preview.videoHeight,wantedShape());}
  function fallbackEdge(){return qualityMode==="hd"||qualityMode==="full"?1920:qualityMode==="smooth"?960:1280;}
  const raw=document.createElement("video");
  raw.muted=true;raw.autoplay=true;raw.playsInline=true;raw.setAttribute("aria-hidden","true");
  raw.style.cssText="position:fixed;width:1px;height:1px;left:-2px;top:0;opacity:0;pointer-events:none";
  document.body.append(raw);
  let outputStream=null, fallbackCanvas=null, fallbackStream=null, frameLoop=0, renderedShape=null, lastDraw=0;
  function cropForShape(w,h,shape){
    const ratio=targetRatio(shape);
    const cw=Math.min(w,h*ratio),ch=Math.min(h,w/ratio);
    return {x:(w-cw)/2,y:(h-ch)/2,w:cw,h:ch};
  }
  function drawShapedFrame(ctx,source,shape,edge){
    const w=source.videoWidth,h=source.videoHeight;if(!w||!h)return false;
    const c=cropForShape(w,h,shape),scale=Math.min(1,edge/Math.max(c.w,c.h));
    // Even dimensions and exact target aspect ratio; never enlarge source pixels.
    const unit=shape==="landscape"?[32,18]:[6,8];
    const k=Math.floor(Math.min(c.w*scale/unit[0],c.h*scale/unit[1])+1e-8);
    if(k<1)return false;
    const dw=unit[0]*k,dh=unit[1]*k;
    // Match the integer destination ratio exactly: crop a fraction of a pixel, never stretch.
    const ratio=dw/dh,cw=Math.min(c.w,c.h*ratio),ch=Math.min(c.h,c.w/ratio);
    if(ctx.canvas.width!==dw)ctx.canvas.width=dw;if(ctx.canvas.height!==dh)ctx.canvas.height=dh;
    ctx.drawImage(source,(w-cw)/2,(h-ch)/2,cw,ch,0,0,dw,dh);return true;
  }
  function cameraRequest(facing){
    const portrait=wantedShape()==="portrait";
    return {video:{facingMode:{ideal:facing},width:{ideal:portrait?1080:1920},height:{ideal:portrait?1440:1080},aspectRatio:{ideal:targetRatio(wantedShape())},frameRate:{ideal:qualityMode==="fluid"?60:30}},audio:false};
  }
  // applyConstraints replaces the previous constraint set. Preserve the camera shape and controls.
  const cameraQueues=new WeakMap();
  function applyCameraConstraints(track,patch){
    if(!track)return Promise.resolve();
    const task=(cameraQueues.get(track)||Promise.resolve()).catch(()=>{}).then(()=>{
      if(track.readyState!=="live")return;
      const prior=track.getConstraints?.()||{}, next={...prior,...patch};
      if(patch.advanced){const controls=Object.assign({},...(prior.advanced||[]),...patch.advanced);next.advanced=Object.entries(controls).map(([k,v])=>({[k]:v}));}
      return track.applyConstraints(next);
    });cameraQueues.set(track,task);return task;
  }
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  function updateOrientationBadge(){
    const shape=wantedShape(),ready=frameMatches();
    orientationButton.textContent=rotationPending?"Sync…":shape==="landscape"?"16:9":"3:4";
    orientationButton.title=ready?`Auto · ${shape} · ${shape==="landscape"?"16:9":"3:4"}`:"Rotate phone with auto-rotate enabled";
    orientationButton.setAttribute("aria-label",orientationButton.title);
    orientationButton.classList.toggle("orientationMismatch",!ready&&Boolean(stream));
  }
  function stopFallback(){
    if(frameLoop)cancelAnimationFrame(frameLoop);frameLoop=0;
    fallbackStream?.getTracks().forEach(t=>t.stop());fallbackStream=null;fallbackCanvas=null;lastDraw=0;
  }
  function makeFallback(shape){
    if(!fallbackCanvas){fallbackCanvas=document.createElement("canvas");const ctx=fallbackCanvas.getContext("2d",{alpha:false});
      if(!drawShapedFrame(ctx,raw,shape,fallbackEdge()))throw new Error("Camera frame unavailable.");
      if(!fallbackCanvas.captureStream)throw new Error("This browser cannot adapt camera framing.");
      fallbackStream=fallbackCanvas.captureStream(60);
      const loop=now=>{if(!fallbackCanvas||!stream)return;const fps=qualityMode==="fluid"?60:30;
        if(now-lastDraw>=1000/fps-2&&raw.readyState>=2){lastDraw=now;drawShapedFrame(ctx,raw,wantedShape(),fallbackEdge());}
        frameLoop=requestAnimationFrame(loop);};frameLoop=requestAnimationFrame(loop);
    }else drawShapedFrame(fallbackCanvas.getContext("2d",{alpha:false}),raw,shape,fallbackEdge());
    return fallbackStream;
  }
  async function attachRaw(source){
    raw.srcObject=source;await raw.play();const end=performance.now()+2500;
    while(raw.srcObject===source&&(!raw.videoWidth||!raw.videoHeight||raw.readyState<2)&&performance.now()<end)await wait(40);
    if(raw.srcObject!==source||!raw.videoWidth||!raw.videoHeight)throw new Error("Camera image not ready.");
  }
  async function reconcileOrientation(){
    const source=stream;if(!source||!raw.videoWidth||!raw.videoHeight)return;
    const shape=wantedShape(),native=ratioMatches(raw.videoWidth,raw.videoHeight,shape);
    const next=native?source:makeFallback(shape),track=next.getVideoTracks()[0];
    if(!track)throw new Error("Camera track unavailable.");
    const current=peer,sender=current?.getSenders().find(item=>item.track?.kind==="video");
    if(sender&&sender.track!==track)await sender.replaceTrack(track);
    if(stream!==source||peer!==current)return;
    if(outputStream!==next||preview.srcObject!==next){outputStream=next;preview.srcObject=next;await preview.play().catch(()=>{});}
    if(native)stopFallback();renderedShape=shape;
    if(sender) tunePreview(sender);
  }
  function queueOrientation(force=false){
    if(!videoTrack()||switchingCamera)return;
    const shape=wantedShape();if(!force&&rotationPending&&pendingShape===shape)return;
    const native=ratioMatches(raw.videoWidth,raw.videoHeight,wantedShape());
    if(!force&&!rotationPending&&renderedShape===wantedShape()&&((native&&outputStream===stream)||(!native&&outputStream===fallbackStream))&&frameMatches())return;
    const version=++rotationVersion;clearTimeout(rotationTimer);rotationPending=true;pendingShape=shape;updateOrientationBadge();updateCaptureButton();reportFrame(true);
    rotationTimer=setTimeout(()=>{
      rotationQueue=rotationQueue.catch(()=>{}).then(async()=>{
        if(version!==rotationVersion||!videoTrack())return;
        try{await reconcileOrientation();
          const end=performance.now()+1600;
          while(version===rotationVersion&&!ratioMatches(preview.videoWidth,preview.videoHeight,wantedShape())&&performance.now()<end)await wait(40);
        }catch(error){console.warn("Phone orientation",error);}
        finally{if(version===rotationVersion){rotationPending=false;updateOrientationBadge();reportFrame(true);updateCaptureButton();
          if(!frameMatches()&&!sessionActive)say("Camera is adjusting. Keep auto-rotate enabled or rotate the phone again.",true);
          else if(sessionReady&&!sessionActive&&!busy)say("Connected • Ready to take photos");}}
      });
    },120);
  }
  // Resize is only a trigger; the phone viewport is the source of truth.
  window.addEventListener("orientationchange",()=>queueOrientation());
  orientationMedia.addEventListener?.("change",()=>queueOrientation());
  if(!orientationMedia.addEventListener)orientationMedia.addListener?.(()=>queueOrientation());
  window.addEventListener("resize",()=>queueOrientation(),{passive:true});
  screen.orientation?.addEventListener?.("change",()=>queueOrientation());
  raw.addEventListener("resize",()=>{if(stream&&!rotationPending)queueOrientation();});
  function reportFrame(force = false) {
    const width = preview.videoWidth, height = preview.videoHeight;
    if (!width || !height) return;
    updateOrientationBadge();
    const wanted=wantedShape(), actual=frameShape(width,height), ready=!rotationPending&&frameMatches();
    const key = `${width}x${height}:${wanted}:${ready}:${outputStream===fallbackStream}`;
    if (!force && key === lastFrameKey) return;
    if (sendState({type:"camera-frame", width, height, orientation:actual, requestedOrientation:wanted, orientationReady:ready, adapted:outputStream===fallbackStream&&Boolean(fallbackStream)})) {
      lastFrameKey = key;
      if (!busy) tunePreview(peer?.getSenders().find(s => s.track?.kind === "video"));
    }
  }
  preview.addEventListener("resize", () => {reportFrame();updateCaptureButton();if(!rotationPending&&videoTrack()&&!frameMatches())queueOrientation();});
  preview.addEventListener("loadedmetadata", () => reportFrame());
  async function tunePreview(sender) {
    if (!sender) return;
    // Serialize changes: rotation, quality selection and still transfers can overlap.
    qualityQueue = qualityQueue.catch(() => {}).then(async () => {
      if (!peer || sender.track?.readyState !== "live") return;
      const profile = qualityMode === "auto" ? [{edge:640,bitrate:400000,fps:20},{edge:960,bitrate:850000,fps:24},{edge:1280,bitrate:1700000,fps:30},{edge:1920,bitrate:3500000,fps:30}][autoTier] : QUALITY[qualityMode];
      const settings = sender.track.getSettings?.() || {};
      const edge = Math.max(preview.videoWidth || settings.width || 1920, preview.videoHeight || settings.height || 1080);
      const scale = Math.max(1, edge / profile.edge);
      try { sender.track.contentHint = "motion"; } catch {}
      try {
        const p = sender.getParameters();
        if (!p.encodings?.length) return;
        p.encodings[0].scaleResolutionDownBy = photoLimited ? Math.max(scale, edge / 960, 1) : scale;
        p.encodings[0].maxBitrate = photoLimited ? 350000 : profile.bitrate;
        p.encodings[0].maxFramerate = profile.fps;
        p.degradationPreference = "maintain-framerate";
        try { await sender.setParameters(p); }
        catch { delete p.degradationPreference; await sender.setParameters(p); }
      } catch {} // Browser-native WebRTC adaptation remains available.
    });
    return qualityQueue;
  }
  async function prioritizePhotoTransfer(limited) {
    photoLimited = limited;
    return tunePreview(peer?.getSenders?.().find(item => item.track?.kind === "video"));
  }
  function waitForPhotoAck(id) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { photoAck = null; reject(new Error("Photo confirmation timed out. Check the booth screen.")); }, 15000);
      photoAck = { id, resolve:() => { clearTimeout(timer); photoAck = null; resolve(); }, reject:(error) => { clearTimeout(timer); photoAck = null; reject(error); } };
    });
  }
  function cleanup(message = "Disconnected.") {
    generation++;rotationVersion++;clearTimeout(rotationTimer);rotationPending=false;switchingCamera=false;pendingShape=null;renderedShape=null;recovering=false;recoveryKey=null;clearTimeout(recoveryTimer);recoveryTimer=null;clearInterval(statsTimer);clearTimeout(focusTimer);tools.hidden=true;evPanel.hidden=true;focusMark.hidden=true;
    wakeLock?.release().catch(()=>{});wakeLock=null;

    clearTimeout(zoomTimer);
    clearTimeout(connectTimer);
    clearInterval(frameTimer);
    lastFrameKey = ""; photoLimited = false; qualityMode = "auto";
    signal?.close(); signal = null;
    unsubscribe?.(); unsubscribe = null;
    connecting = false;
    photoAck?.reject(new Error("Connection lost."));
    activePhotoId = null;
    if (channel) channel.onclose = null;
    if (peer) peer.onconnectionstatechange = null;
    try { channel?.close(); } catch {}
    try { peer?.close(); } catch {}
    stream?.getTracks().forEach((track) => track.stop());
    channel = peer = stream = null;
    preview.srcObject = null;raw.pause();raw.srcObject=null;stopFallback();outputStream=null;
    area.classList.remove("is-live");
    applyMirror(false);
    area.style.removeProperty("--camera-digital-zoom");
    countdown.hidden = true;
    document.getElementById("phoneZoomControl").hidden = true;
    zoomInput.disabled = flip.disabled = false;
    flip.hidden = stop.hidden = true;
    start.hidden = false;
    start.disabled = Boolean(initialRoom?.answer) || Boolean(message.includes("Scan a new QR") || message.includes("Generate a new pairing code"));
    busy = false;
    sessionReady = sessionActive = false;
    updateCaptureButton();
    say(message);
  }
  async function takePhoto() {
    const track = stream?.getVideoTracks()[0];
    if (!track || track.readyState !== "live" || !preview.videoWidth || !preview.videoHeight) throw new Error("Camera image not ready.");
    // Capture from the original camera, not the network-scaled preview. Apply exactly the same orientation crop.
    const end=performance.now()+2200;
    while((rotationPending||!frameMatches())&&performance.now()<end)await wait(50);
    if(!frameMatches()||!raw.videoWidth||!raw.videoHeight)throw new Error("Camera orientation is still changing. Try again.");
    const canvas = typeof OffscreenCanvas !== "undefined" && OffscreenCanvas.prototype.convertToBlob ? new OffscreenCanvas(2,2) : document.createElement("canvas");
    if(!drawShapedFrame(canvas.getContext("2d",{alpha:false}),raw,wantedShape(),1920))throw new Error("Camera image not ready.");
    const width=canvas.width,height=canvas.height;
    const encode = async quality => {
      if(canvas.convertToBlob) {try{return await canvas.convertToBlob({type:"image/jpeg",quality});}catch{}}
      const fallback=canvas.toBlob?canvas:document.createElement("canvas");
      if(fallback!==canvas){fallback.width=width;fallback.height=height;fallback.getContext("2d",{alpha:false}).drawImage(canvas,0,0);}
      return new Promise((resolve,reject)=>fallback.toBlob(blob=>blob?resolve(blob):reject(new Error("Unable to save image.")),"image/jpeg",quality));
    };
    const available=previousStats?.bandwidth;
    const budget=Number.isFinite(available)?Math.max(300*1024,Math.min(1000*1024,available/8*.8)):700*1024;
    let blob=await encode(budget<450*1024?.80:.89);
    if(blob.size>budget*1.4)blob=await encode(.75);
    return blob;
  }
  async function sendPhoto(id) {
    if (busy || !channel || channel.readyState !== "open") return;
    const photoChannel=channel, photoPeer=peer;
    busy = true;
    activePhotoId = id;
    let previewLimited = false;
    const startedAt = performance.now();
    try {
      showCountdown("✦", "Taking photo…");
      say("Taking photo… ✦");
      const blob = await takePhoto();
      if(channel!==photoChannel)throw new Error("Connection interrupted.");
      const captureMs = Math.round(performance.now() - startedAt);
      if (blob.size > 64 * 1024 * 1024) throw new Error("This photo exceeds the browser transfer limit. Choose another camera resolution.");
      if(channel!==photoChannel)throw new Error("Connection interrupted.");
      await prioritizePhotoTransfer(true);
      previewLimited = true;
      const buffer = await blob.arrayBuffer();
      photoChannel.send(JSON.stringify({ type: "photo", id, bytes: buffer.byteLength, mime: blob.type }));
      photoChannel.bufferedAmountLowThreshold = 192 * 1024;
      say("Sending photo to the booth…");
      countdown.hidden = true;
      const maxMessageSize = photoPeer?.sctp?.maxMessageSize;
      const chunkSize = maxMessageSize === 0 || maxMessageSize >= 32768 ? 32768 :
        Number.isFinite(maxMessageSize) && maxMessageSize > 0 ? Math.min(16384, maxMessageSize) : 16384;
      for (let offset = 0; offset < buffer.byteLength; offset += chunkSize) {
        if (photoChannel.readyState !== "open") throw new Error("Connection lost.");
        if (photoChannel.bufferedAmount > 384 * 1024) await new Promise((resolve, reject) => {
          const timer = setTimeout(() => { done(new Error("Connection slowed down.")); }, 30000);
          let finished = false;
          function done(error) { if (finished) return; finished = true; clearTimeout(timer); photoChannel.removeEventListener("bufferedamountlow", drained); photoChannel.removeEventListener("close", closed); error ? reject(error) : resolve(); }
          function drained() { done(); }
          function closed() { done(new Error("Connection lost.")); }
          photoChannel.addEventListener("bufferedamountlow", drained);
          photoChannel.addEventListener("close", closed);
          if (photoChannel.readyState !== "open") closed();
          else if (photoChannel.bufferedAmount <= photoChannel.bufferedAmountLowThreshold) drained();
        });
        // A view avoids copying every chunk into another JS ArrayBuffer.
        photoChannel.send(new Uint8Array(buffer, offset, Math.min(chunkSize, buffer.byteLength - offset)));
        // Keep the camera preview and controls responsive during a large still.
        if ((offset + chunkSize) % (256 * 1024) < chunkSize) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      const acknowledgment = waitForPhotoAck(id);
      try { photoChannel.send(JSON.stringify({ type: "photo-end", id })); }
      catch (error) { photoAck?.reject(error); }
      await acknowledgment;
      countdown.hidden = true;
      say("Photo received • Get ready for the next shot");
      console.info("Photobooth phone capture and transfer", { bytes:blob.size, captureMs, transferMs:Math.round(performance.now()-startedAt-captureMs) });
    } catch (error) {
      if (channel===photoChannel && channel?.readyState === "open") sendState({ type: "photo-error", id, reason:rotationPending||!frameMatches()?"orientation":"capture" });
      countdown.hidden = true;
      if (channel===photoChannel && channel?.readyState === "open") say(error.message || "Could not take photo.", true);
    } finally {
      photoAck?.id === id && photoAck.reject(new Error("Photo transfer stopped."));
      if (activePhotoId === id) {if (previewLimited) await prioritizePhotoTransfer(false);activePhotoId = null;busy = false;}
    }
  }

  async function connect(reuse = false) {
    // A click event is not a recovery request.
    reuse = reuse === true;
    if (connecting || peer) return;
    const ticket=++generation;
    connecting = true;
    start.disabled = true;
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error("Open this page through HTTPS in a modern browser.");
      if (!ref) throw new Error("The pairing code is unavailable.");
      say("Starting camera…");
      const data = initialRoom;
      if (!data?.offer || data.answer || !data.expiresAt || data.expiresAt.toMillis() < Date.now()) throw new Error("This code has expired or was already used. Generate a new code on the photobooth screen.");
      if (!reuse || !videoTrack() || videoTrack().readyState !== "live") stream = await navigator.mediaDevices.getUserMedia(cameraRequest(mode));
      if(ticket!==generation){stream?.getTracks().forEach(t=>t.stop());return;}
      switchingCamera=true;
      try{await attachRaw(stream);await reconcileOrientation();}finally{switchingCamera=false;}
      rotationPending=false;
      area.classList.add("is-live");
      // Initial local default; the connected booth supplies the shared mirror state.
      if(!reuse) {applyMirror(mode === "user");configureZoom();}
      await configureCameraTools();wakeScreen();
      const iceServers=await signaling.iceServers();
      if(ticket!==generation)return;
      autoTier = navigator.connection?.type === "cellular" || /^(slow-2g|2g|3g)$/.test(navigator.connection?.effectiveType || "") ? 0 : 1;
      peer = new RTCPeerConnection({ iceServers });
      const fast = data.signalingVersion === 2;
      if (fast) signal = signaling.create(peer, ref, "phone");
      outputStream.getVideoTracks().forEach((track) => tunePreview(peer.addTrack(track, outputStream)));
      peer.ondatachannel = (event) => {
        channel = event.channel;
        channel.onopen = () => {
          clearTimeout(connectTimer);
          signal?.close(); unsubscribe?.(); unsubscribe = null;
          connecting = false; recovering=false;
          tools.hidden=false;startStats();tunePreview(peer.getSenders().find(s=>s.track?.kind==="video"));wakeScreen();
          start.hidden = true; flip.hidden = stop.hidden = false;
          document.getElementById("phoneZoomControl").hidden = false;
          sendState({ type:"zoom-state", zoom, digital:Number(area.style.getPropertyValue("--camera-digital-zoom")) || 1, max:Number(zoomInput.max) });
          reportFrame(true);
          clearInterval(frameTimer);
          frameTimer = setInterval(() => {if(!rotationPending)queueOrientation();reportFrame();}, 500);
          flip.disabled=zoomInput.disabled=false;updateCaptureButton();
          say("Connected • Waiting for booth preview…");
        };
        channel.onmessage = (message) => {
          try {
            const data = JSON.parse(message.data);
            if(data.type === "recovery-key" && /^[a-f0-9]{48}$/.test(data.key)) recoveryKey=data.key;
            else if(data.type === "camera-disconnect") cleanup("Photobooth disconnected.");
            else if (data.type === "capture" && typeof data.id === "string") sendPhoto(data.id);
            else if (data.type === "mirror-state" && typeof data.enabled === "boolean") applyMirror(data.enabled);
            else if(data.type === "preview-health") {receiverHealth={at:performance.now(),delay:Number.isFinite(data.delay)&&data.delay>=0?data.delay:null,loss:Number.isFinite(data.loss)&&data.loss>=0&&data.loss<=1?data.loss:null};}
            else if (data.type === "camera-quality" && Object.hasOwn(QUALITY, data.mode)) { qualityMode = data.mode; const sender=peer?.getSenders().find(s => s.track?.kind === "video");const track=videoTrack(); const caps=cameraCaps(); if(track&&caps.frameRate?.max>=30){applyCameraConstraints(track,{frameRate:{ideal:qualityMode==="fluid"?Math.min(60,caps.frameRate.max):30}}).catch(()=>{}).finally(()=>tunePreview(sender));}else tunePreview(sender); }
            else if (data.type === "countdown" && Number.isFinite(data.shot) && Number.isFinite(data.total)) {
              zoomInput.disabled = mirror.disabled = true;
              showCountdown(data.value, `Photo ${data.shot} of ${data.total}`);
              say(`Photo ${data.shot}/${data.total}: ${data.value === "SMILE" ? "Smile!" : "Get ready!"}`);
            } else if (data.type === "session-ready") {
              sessionReady = true;
              if (!sessionActive) { updateCaptureButton(); if(frameMatches()&&!rotationPending)say("Connected • Ready to take photos"); }
            } else if (data.type === "session-start" || data.type === "session-busy") {
              sessionActive = true;
              zoomInput.disabled = flip.disabled = mirror.disabled = true;
              updateCaptureButton();
              say(data.type === "session-busy" ? "Photo session in progress…" : "Session started • Get ready!");
            } else if (data.type === "session-unavailable") {
              sessionActive = sessionReady = false;
              zoomInput.disabled = flip.disabled = false;
              updateCaptureButton();
              say("Booth camera is getting ready. Wait for the live preview.", true);
            } else if (data.type === "zoom-set" && Number.isFinite(data.zoom) && !busy && !sessionActive) applyZoom(data.zoom).catch(() => {});
            else if (data.type === "photo-ack" && data.id === photoAck?.id) photoAck.resolve();
            else if (data.type === "photo-preparing") say("Preparing your photocard on the booth screen… ✨");
            else if (data.type === "session-done") {
              countdown.hidden = true;
              sessionActive = false;
              sessionReady = true;
              zoomInput.disabled = flip.disabled = false;
              updateCaptureButton("Take More Photos");
              say("Session complete! View your photos on the booth.");
            } else if (data.type === "session-error") {
              countdown.hidden = true;
              sessionActive = false;
              sessionReady = true;
              zoomInput.disabled = flip.disabled = false;
              updateCaptureButton("Retry Session");
              say("Photo session interrupted. Check the booth screen, then retry.", true);
            }
          } catch {}
        };
        channel.onclose = () => scheduleRecovery(500);
      };
      peer.onconnectionstatechange = () => {
        if (peer?.connectionState === "failed" || peer?.connectionState === "closed") { if(recovering)cleanup("Reconnect failed. Scan a new QR code.");else scheduleRecovery(500); }
        else if (peer?.connectionState === "disconnected") { capture.disabled = true; say("Signal interrupted. Reconnecting…");scheduleRecovery(); }
        else if (peer?.connectionState === "connected") {
          clearTimeout(recoveryTimer);recoveryTimer=null;updateCaptureButton();
          peer.getSenders?.().filter((sender) => sender.track?.kind === "video").forEach((sender) => activePhotoId ? prioritizePhotoTransfer(true) : tunePreview(sender));
        }
      };
      await peer.setRemoteDescription(data.offer);
      if (fast) {
        await signal.ingest(data);
        unsubscribe = ref.onSnapshot(snap => {if (snap.exists) signal?.ingest(snap.data());}, error => {if (channel?.readyState !== "open") console.warn("Phone signaling",error);});
      }
      await peer.setLocalDescription(await peer.createAnswer());
      if (!fast) await signaling.waitForIce(peer, 6500);
      await ref.update({ answer: { type: peer.localDescription.type, sdp: peer.localDescription.sdp } });
      if (fast) signal?.enable();
      start.hidden = true;
      flip.hidden = stop.hidden = false;
      if (channel?.readyState !== "open") {
        say("Connecting to booth…");
        connectTimer = setTimeout(() => {if (channel?.readyState !== "open") {if(recovering)cleanup("Reconnect timed out. Scan a new QR code.");else say("Still connecting. Try a new QR code or check TURN setup.", true);}},20000);
      }
    } catch (error) {
      if(ticket!==generation)return;
      cleanup(error?.name === "NotAllowedError" ? "Camera permission denied. Allow camera access and try again." : error.message);
      status.classList.add("error");
    }
  }

  async function flipCamera() {
    if(!peer||busy||sessionActive)return;
    flip.disabled=true;switchingCamera=true;rotationVersion++;clearTimeout(rotationTimer);rotationPending=true;updateCaptureButton();reportFrame(true);
    const current=peer,old=stream,next=mode==="environment"?"user":"environment";
    let replacement;
    try{
      replacement=await navigator.mediaDevices.getUserMedia(cameraRequest(next));
      if(peer!==current||stream!==old){replacement.getTracks().forEach(t=>t.stop());return;}
      stream=replacement;await attachRaw(stream);await reconcileOrientation();
      old.getTracks().forEach(t=>t.stop());mode=next;configureZoom();await configureCameraTools();
      say(`${mode === "user" ? "Front" : "Rear"} camera ready. ✨`);
    }catch(error){if(peer===current&&old?.getVideoTracks()[0]?.readyState==="live"){stream=old;await attachRaw(old).catch(()=>{});await reconcileOrientation().catch(()=>{});}if(replacement!==stream)replacement?.getTracks().forEach(t=>t.stop());say("Could not switch camera. Try again.",true);}
    finally{switchingCamera=false;rotationPending=false;flip.disabled=false;queueOrientation(true);}
  }

  async function init() {
    if (!id || !/^[a-f0-9]{48}$/.test(id)) { say("Open this page using the QR code on the photobooth screen.", true); return; }
    if (!window.firebase?.firestore) { say("Unable to load pairing. Check your connection and reload.", true); return; }
    if (!firebase.apps.length) firebase.initializeApp(window.SFK_FIREBASE_CONFIG);
    ref = (window.SFK_CLASSBOARD_FIREBASE_DB || firebase.firestore()).collection("photoboothPairs").doc(id);
    try {
      const snapshot = await ref.get({source:"server"});
      if (!snapshot.exists || !snapshot.data()?.expiresAt || snapshot.data().expiresAt.toMillis() < Date.now() || snapshot.data().answer) throw new Error("Pairing code expired or already used. Get a new one from the photobooth.");
      initialRoom = snapshot.data();
      start.disabled = false;
      say("Ready to connect. Allow camera access below.");
    } catch (error) { say(error.message || "Pairing unavailable. Check your connection.", true); }
  }
  start.addEventListener("click", connect);
  capture.addEventListener("click", requestSession);
  zoomInput.addEventListener("input", () => {
    zoomLabel.textContent = `${Number(zoomInput.value).toFixed(1)}×`;
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => applyZoom(Number(zoomInput.value)).catch(() => {}), 65);
  });
  flip.addEventListener("click", flipCamera);
  mirror.addEventListener("click", requestMirror);
  stop.addEventListener("click", () => { sendState({type:"camera-disconnect"}); ref?.delete().catch(() => {}); cleanup(); });
  window.addEventListener("pagehide", () => {sendState({type:"camera-disconnect"});cleanup();});
  init();
})();
