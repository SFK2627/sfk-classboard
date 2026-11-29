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
  const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
  function photoRatio(shot,fallback){
    const w=Number(shot?.videoWidth||shot?.naturalWidth||shot?.width),h=Number(shot?.videoHeight||shot?.naturalHeight||shot?.height);
    return w>0&&h>0&&Number.isFinite(w/h)?clamp(w/h,.45,2.5):fallback;
  }
  // Actual source proportions drive the geometry; card orientation determines the arrangement.
  // Bound the overall card aspect so portrait strips do not become excessively long.
  function plan(layout,orientation,style="premium",sources=[],previewSource=null) {
    const landscape=orientation==='landscape',count=({single:1,strip2:2,strip3:3,strip4:4,grid4:4})[layout]||1;
    const grid=layout==='grid4',cols=grid?2:landscape?count:1,rows=grid?2:landscape?1:count;
    const original=style==='original',outer=original?38:48,gap=24,head=original?48:96,footer=original?126:156;
    const width=landscape?(count===1||grid?1600:1800):980;
    const inner=width-2*outer,usableW=inner-(cols-1)*gap;
    const fallback=photoRatio(previewSource,landscape?16/9:3/4);
    const ratios=Array.from({length:count},(_,i)=>photoRatio(sources[i],fallback));
    // Horizontal strips can give each frame its own width, while grids retain aligned columns.
    const weights=landscape&&!grid?ratios:Array(cols).fill(1);
    const totalWeight=weights.reduce((a,b)=>a+b,0);
    const colWidths=weights.map(n=>usableW*n/totalWeight);
    const rowNatural=Array.from({length:rows},(_,r)=>{
      const hs=colWidths.map((w,c)=>w/ratios[r*cols+c]);
      // Geometric mean balances mixed orientations without favouring the tallest photo.
      return Math.exp(hs.reduce((sum,h)=>sum+Math.log(h),0)/hs.length);
    });
    const natural=rowNatural.reduce((a,b)=>a+b,0),fixed=head+footer+(rows-1)*gap;
    const averageRatio=Math.exp(ratios.reduce((sum,r)=>sum+Math.log(r),0)/count);
    const wideWeight=clamp((averageRatio-1)/.33,0,1);
    const maxTall=grid?1.65:[0,1.72,1.95,2.25,2.60][count]-(count>=3?wideWeight*.30:0);
    const maxWide=grid?1.85:[0,1.95,2.35,2.80,3.10][count];
    const minHeight=landscape?width/maxWide:width*1.10;
    const maxHeight=landscape?width/1.12:width*maxTall;
    const height=Math.round(clamp(natural+fixed,minHeight,maxHeight));
    const available=height-fixed;
    // Soften extreme mixed-aspect row differences, then preserve the exact card bounds.
    const average=natural/rows;
    const rowWeights=rowNatural.map(h=>clamp(h,average*.65,average*1.35));
    const rowTotal=rowWeights.reduce((a,b)=>a+b,0);
    const rowHeights=rowWeights.map(h=>available*h/rowTotal);
    const slots=[];let y=head;
    for(let r=0;r<rows;r++){
      let x=outer;
      for(let c=0;c<cols;c++){
        // Round edges independently so the last row/column aligns with its margin.
        const left=Math.round(x),top=Math.round(y),right=Math.round(x+colWidths[c]),bottom=Math.round(y+rowHeights[r]);
        slots.push({x:left,y:top,w:right-left,h:bottom-top});x+=colWidths[c]+gap;
      }
      y+=rowHeights[r]+gap;
    }
    return {width,height,slots,orientation:landscape?'landscape':'portrait',footer,head,outer,style};
  }
  function gradient(ctx,x,y,w,h,stops){const g=ctx.createLinearGradient(x,y,x+w,y+h);stops.forEach((c,i)=>g.addColorStop(i/(stops.length-1),c));return g;}
  function rounded(ctx,x,y,w,h,r){ctx.beginPath();if(ctx.roundRect)ctx.roundRect(x,y,w,h,r);else ctx.rect(x,y,w,h);}
  function lettered(ctx,text,x,y,size,spacing,color){ctx.font=`600 ${size}px Arial, sans-serif`;ctx.fillStyle=color;ctx.textAlign='left';const chars=Array.from(text);const total=chars.reduce((s,c)=>s+ctx.measureText(c).width,0)+spacing*(chars.length-1);let left=x-total/2;for(const c of chars){ctx.fillText(c,left,y);left+=ctx.measureText(c).width+spacing;}}
  function fittedPhoto(ctx,shot,b,mat){
    const sw=shot.videoWidth||shot.naturalWidth||shot.width,sh=shot.videoHeight||shot.naturalHeight||shot.height;
    if(!sw||!sh){ctx.fillStyle=mat;ctx.fillRect(b.x,b.y,b.w,b.h);return;}
    // Crop from the original source, never stretch or bake a letterbox into a shot.
    const ratio=b.w/b.h;let cw=sw,ch=sh;
    if(sw/sh>ratio)cw=sh*ratio;else ch=sw/ratio;
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(shot,(sw-cw)/2,(sh-ch)/2,cw,ch,b.x,b.y,b.w,b.h);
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
