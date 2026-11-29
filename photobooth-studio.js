/* Classic Studio: shared preview/export renderer. No remote assets. */
(() => {
  'use strict';
  const palettes = {
    ivory:{label:'Classic Ivory',stops:['#fffdf6','#f3e9d7','#ddc9a6'],ink:'#352b20',muted:'#755c38',metal:['#9a7039','#f6e4ba','#aa8044'],mat:'#f8f0e1'},
    gold:{label:'Black & Gold',stops:['#37312c','#181719','#09090b'],ink:'#fff2d7',muted:'#d4b77e',metal:['#8e642d','#ffe3a0','#a97d3f'],mat:'#262323'},
    champagne:{label:'Champagne',stops:['#fff4ee','#efd7ce','#d8b7a8'],ink:'#503832',muted:'#78534a',metal:['#a76f60','#fbe1ce','#b5806d'],mat:'#f7e4db'},
    midnight:{label:'Midnight Blue',stops:['#324965','#152c47','#090f24'],ink:'#eef4ff',muted:'#bfcde6',metal:['#7993bb','#e5eaff','#9baacf'],mat:'#182b43'},
    minimal:{label:'Pure Minimal',stops:['#ffffff','#f4f5f7','#dfe3e9'],ink:'#242a31',muted:'#535d69',metal:['#999fa9','#ffffff','#b7bcc3'],mat:'#eff1f4'},
    film:{label:'Vintage Film',stops:['#f2e3c5','#dfc9a4','#bfa278'],ink:'#3d3025',muted:'#664f37',metal:['#8a6c42','#f6e2b8','#9f8154'],mat:'#e8d7b8'},
    signature:{label:'Signature SFK',stops:['#3c3521','#1d1a13','#090909'],ink:'#fff7de',muted:'#f5d365',metal:['#a37d0e','#ffe981','#d7a917'],mat:'#24221b'}
  };
  function plan(layout,orientation,style="premium") {
    const landscape=orientation==='landscape', count=({single:1,strip2:2,strip3:3,strip4:4,grid4:4})[layout]||1;
    const grid=layout==='grid4', cols=grid?2:landscape?count:1, rows=grid?2:landscape?1:count;
    // All slots have the same orientation as the card; use a consistent aspect ratio.
    // Wide shots use a true 16:9 photo window. Leave portrait dimensions unchanged.
    const w=landscape? (count===1?1500:count>=3&&!grid?760:950) : (grid?570:780);
    const h=Math.round(w*(landscape?9/16:1.19));
    const original=style==="original", outer=original?38:48,gap=24,head=original?48:96,footer=original?120:156;
    const width=outer*2+cols*w+(cols-1)*gap, height=head+rows*h+(rows-1)*gap+footer;
    // A 4-shot portrait strip can be tall; keep the exported longest edge bounded.
    const slots=Array.from({length:count},(_,i)=>({x:outer+(i%cols)*(w+gap),y:head+Math.floor(i/cols)*(h+gap),w,h}));
    return {width,height,slots,orientation:landscape?'landscape':'portrait',footer,head,outer,style};
  }
  function gradient(ctx,x,y,w,h,stops){const g=ctx.createLinearGradient(x,y,x+w,y+h);stops.forEach((c,i)=>g.addColorStop(i/(stops.length-1),c));return g;}
  function rounded(ctx,x,y,w,h,r){ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x,y,w,h,r);else ctx.rect(x,y,w,h);}
  function lettered(ctx,text,x,y,size,spacing,color){ctx.font=`600 ${size}px Arial, sans-serif`;ctx.fillStyle=color;ctx.textAlign='left';const chars=Array.from(text);const total=chars.reduce((s,c)=>s+ctx.measureText(c).width,0)+spacing*(chars.length-1);let left=x-total/2;for(const c of chars){ctx.fillText(c,left,y);left+=ctx.measureText(c).width+spacing;}}
  function fittedPhoto(ctx,shot,b,mat){
    ctx.fillStyle=mat;ctx.fillRect(b.x,b.y,b.w,b.h);
    const sw=shot.videoWidth||shot.naturalWidth||shot.width,sh=shot.videoHeight||shot.naturalHeight||shot.height;
    if(!sw||!sh)return;
    const k=Math.min(b.w/sw,b.h/sh),dw=sw*k,dh=sh*k;
    ctx.drawImage(shot,b.x+(b.w-dw)/2,b.y+(b.h-dh)/2,dw,dh);
  }
  function drawOriginal(ctx,p,shots,date){
    const {width:w,height:h,outer:m}=p;
    ctx.save();ctx.fillStyle='#fffdf5';ctx.fillRect(0,0,w,h);
    ctx.fillStyle='#171717';ctx.fillRect(0,0,w,15);ctx.fillStyle='#f7c600';ctx.fillRect(0,15,w,9);
    for(const [i,b] of p.slots.entries()){
      ctx.fillStyle='#171717';ctx.fillRect(b.x-4,b.y-4,b.w+8,b.h+8);
      if(shots[i])fittedPhoto(ctx,shots[i],b,'#fffdf5');else{ctx.fillStyle='#e8e4d9';ctx.fillRect(b.x,b.y,b.w,b.h);ctx.font='600 24px Arial';ctx.textAlign='center';ctx.fillStyle='#655e50';ctx.fillText(`PHOTO ${String(i+1).padStart(2,'0')}`,b.x+b.w/2,b.y+b.h/2);}
    }
    const y=h-p.footer;
    ctx.strokeStyle='#d9d1b9';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(m,y+17);ctx.lineTo(w-m,y+17);ctx.stroke();
    ctx.textAlign='left';ctx.textBaseline='alphabetic';ctx.fillStyle='#181818';ctx.font='800 32px Arial,sans-serif';ctx.fillText('SFK MEMORIES',m,y+57);
    ctx.fillStyle='#796400';ctx.font='700 15px Arial,sans-serif';ctx.fillText('LIVE PHOTOBOOTH  •  #BeKind',m,y+82);
    ctx.textAlign='right';ctx.fillStyle='#645e50';ctx.font='500 16px Arial,sans-serif';ctx.fillText(date.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}),w-m,y+82);
    ctx.restore();
  }
  function draw(ctx,p,key,shots=[],date=new Date()){
    if(p.style==='original'){drawOriginal(ctx,p,shots,date);return;}
    const s=palettes[key]||palettes.ivory,{width:w,height:h}=p;
    ctx.save();ctx.fillStyle=gradient(ctx,0,0,w,h,s.stops);ctx.fillRect(0,0,w,h);
    const glow=ctx.createRadialGradient(w*.16,0,0,w*.16,0,Math.max(w,h)*.8);glow.addColorStop(0,'#ffffff24');glow.addColorStop(1,'#ffffff00');ctx.fillStyle=glow;ctx.fillRect(0,0,w,h);
    ctx.strokeStyle=gradient(ctx,0,0,w,h,s.metal);ctx.lineWidth=3;rounded(ctx,15,15,w-30,h-30,14);ctx.stroke();ctx.lineWidth=1;rounded(ctx,24,24,w-48,h-48,10);ctx.stroke();
    lettered(ctx,'THE MEMORY COLLECTION',w/2,58,16,3,s.muted);
    for(const [i,b] of p.slots.entries()){
      ctx.save();ctx.shadowColor='#00000025';ctx.shadowBlur=12;ctx.shadowOffsetY=4;ctx.fillStyle=s.mat;rounded(ctx,b.x-7,b.y-7,b.w+14,b.h+14,10);ctx.fill();ctx.shadowColor='transparent';ctx.lineWidth=2;ctx.strokeStyle=gradient(ctx,b.x,b.y,b.w,b.h,s.metal);ctx.stroke();
      rounded(ctx,b.x,b.y,b.w,b.h,5);ctx.clip();ctx.fillStyle=s.mat;ctx.fillRect(b.x,b.y,b.w,b.h);
      const shot=shots[i];if(shot){fittedPhoto(ctx,shot,b,s.mat);}else{ctx.fillStyle=gradient(ctx,b.x,b.y,b.w,b.h,[s.mat,s.stops[2]]);ctx.fillRect(b.x,b.y,b.w,b.h);ctx.fillStyle=s.muted;ctx.textAlign='center';ctx.font='600 24px Arial';ctx.fillText(`PHOTO ${String(i+1).padStart(2,'0')}`,b.x+b.w/2,b.y+b.h/2);}
      ctx.restore();
    }
    const y=h-p.footer;ctx.strokeStyle=gradient(ctx,w*.35,y+23,w*.3,1,s.metal);ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(w*.38,y+23);ctx.lineTo(w*.62,y+23);ctx.stroke();
    ctx.textAlign='center';ctx.fillStyle=s.ink;ctx.font='500 43px Georgia, serif';ctx.fillText('SFK Memories',w/2,y+75);
    lettered(ctx,'MOMENTS WORTH KEEPING',w/2,y+103,12,2,s.muted);
    lettered(ctx,`${date.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}).toUpperCase()}  ·  #BEKIND`,w/2,y+130,11,1.2,s.muted);
    ctx.restore();
  }
  window.SFKClassicStudio={palettes,plan,draw};
})();
