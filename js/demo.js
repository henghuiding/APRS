/* =====================================================================
   demo.js — Interactive 360° APRS explorer (3 real scenes)
   ---------------------------------------------------------------------
   Self-contained gnomonic-projection panorama viewer with a dynamic
   EgoSphere memory map. No external libraries.

   Projection follows EquiView360.py:
     world(theta,phi):  wx =  cos(phi) sin(theta)
                        wy =  sin(phi)
                        wz = -cos(phi) cos(theta)
   The camera yaw equals the scene longitude (theta) and pitch equals
   latitude (phi), so everything — view, target box, minimap crosshair —
   shares one consistent (theta, phi) frame, matching the CSV annotations.
   ===================================================================== */
(function(){
  const PW=3072, PH=1536;            // ERP working resolution (HD)
  const FOV_H0=100, FOV_MIN=55, FOV_MAX=115;
  const FOUND_DEG=13;                // angular distance to "find" the target
  const PANO = (typeof window!=='undefined' && window.PANO_DATA) || [];

  // 4 demos — one per referring-expression type. box {t0,t1,p0,p1}=theta/phi bounds (deg);
  // target=box centre; start=initial view (faces away). `path` is a pre-defined, logical
  // search trajectory whose every hop is a DISCRETE action of magnitude ∈ {30,60,90,120,180}°
  // in θ and {30,60,90}° in φ — matching the paper's action space. During Auto-Search the
  // agent turns to each viewpoint and pauses to observe; it does NOT jump straight to the goal.
  // pano = index into window.PANO_DATA (order pano1..pano4).
  // boxes/targets are the dataset ground-truth annotations (Box_*_Norm → θ/φ bounds);
  // paths land exactly on each target via discrete {30,60,90,120,180}° hops.
  const DEMOS = [
    { name:'Modern loft', pano:1, type:'UNIQ', label:'orange armchair',
      instr:'“Find the orange armchair.”',
      box:{t0:48.82,t1:92.09,p0:-51.39,p1:-4.68}, target:{lon:70.45,lat:-28.04}, start:{lon:-109.55,lat:1.96},
      path:[{lon:-49.55,lat:1.96},{lon:10.45,lat:-28.04},{lon:70.45,lat:-28.04}] },   // +60,+60(−30),+60
    { name:'Santorini', pano:0, type:'EGO', label:'blue-domed church',
      instr:'“Turn right to find the blue-domed church.”',
      box:{t0:10.37,t1:27.94,p0:-19.44,p1:-0.54}, target:{lon:19.15,lat:-9.99}, start:{lon:-70.85,lat:-9.99},
      path:[{lon:-40.85,lat:-9.99},{lon:-10.85,lat:-9.99},{lon:19.15,lat:-9.99}] },   // +30,+30,+30
    { name:'Classic room', pano:3, type:'ALLO', label:'teal ottoman',
      instr:'“Find the teal ottoman next to the white sofa.”',
      box:{t0:79.2,t1:150.48,p0:-79.87,p1:-38.52}, target:{lon:114.84,lat:-59.19}, start:{lon:-65.16,lat:0.81},
      path:[{lon:-5.16,lat:0.81},{lon:54.84,lat:-29.19},{lon:114.84,lat:-59.19}] },   // +60,+60(−30),+60(−30)
    { name:'Lounge', pano:2, type:'MULTIHOP', label:'round wall light',
      instr:'“Turn around to face the sofa, then find the round light above it.”',
      box:{t0:-73.51,t1:-49.64,p0:-2.65,p1:19.22}, target:{lon:-61.58,lat:8.29}, start:{lon:118.42,lat:-21.71},
      // first turn 180° (3×−60) to face the sofa, THEN tilt up (+30) to the light
      path:[{lon:58.42,lat:-21.71},{lon:-1.58,lat:-21.71},{lon:-61.58,lat:-21.71},{lon:-61.58,lat:8.29}] },
  ];

  // ---- panorama buffer ----------------------------------------------
  const pano=document.createElement('canvas'); pano.width=PW; pano.height=PH;
  const pc=pano.getContext('2d');
  let panoData=null;

  // ---- viewer (gnomonic sampling) -----------------------------------
  const view=document.getElementById('view');
  const vctx=view.getContext('2d');
  // hi-res render buffer — sized to the displayed pixels × devicePixelRatio (pixel-perfect, no upscale blur)
  let VW=960, VH=600, vimg=vctx.createImageData(VW,VH);
  function sizeRender(){
    const r=view.getBoundingClientRect(); if(!r.width) return;
    const dpr=Math.min(window.devicePixelRatio||1, 2);
    VW=Math.max(640, Math.min(Math.round(r.width*dpr), 1600));
    VH=Math.round(VW*10/16);
    view.width=VW; view.height=VH; vimg=vctx.createImageData(VW,VH); buildRays(fov);
  }
  let rays=null;
  function buildRays(fovH){
    const th=Math.tan(fovH*Math.PI/180/2), tv=th*VH/VW;
    rays=new Float32Array(VW*VH*3); let k=0;
    for(let j=0;j<VH;j++){ const y=(1-2*(j+0.5)/VH)*tv;
      for(let i=0;i<VW;i++){ const x=(2*(i+0.5)/VW-1)*th, z=-1, inv=1/Math.hypot(x,y,z);
        rays[k++]=x*inv; rays[k++]=y*inv; rays[k++]=z*inv; } }
  }

  // orientation + current demo
  let lon=0, lat=0, fov=FOV_H0, cur=0, ready=false;
  buildRays(fov);

  function renderView(){
    if(!ready||!panoData) return;
    const cp=Math.cos(lat*Math.PI/180), sp=Math.sin(lat*Math.PI/180);
    const cy=Math.cos(lon*Math.PI/180), sy=Math.sin(lon*Math.PI/180);
    const out=vimg.data; let k=0,o=0;
    for(let p=0;p<VW*VH;p++){
      const x=rays[k++],y=rays[k++],z=rays[k++];
      const py=y*cp - z*sp, pz=y*sp + z*cp;           // pitch about X
      const wx=x*cy - pz*sy, wz=x*sy + pz*cy, wy=py;  // yaw about Y
      const theta=Math.atan2(wx,-wz), phi=Math.asin(Math.max(-1,Math.min(1,wy)));
      let su=(((theta/(2*Math.PI))+0.5)*PW)|0, sv=((0.5-phi/Math.PI)*PH)|0;
      if(su<0)su+=PW; if(su>=PW)su-=PW; if(sv<0)sv=0; if(sv>=PH)sv=PH-1;
      const s=(sv*PW+su)*4;
      out[o++]=panoData[s];out[o++]=panoData[s+1];out[o++]=panoData[s+2];out[o++]=255;
    }
    vctx.putImageData(vimg,0,0);
    drawBox();
  }

  // world dir of a (theta,phi)
  function worldDir(thetaDeg,phiDeg){
    const t=thetaDeg*Math.PI/180, p=phiDeg*Math.PI/180, cp=Math.cos(p);
    return [cp*Math.sin(t), Math.sin(p), -cp*Math.cos(t)];
  }
  // project a world point to screen fraction (sx,sy in [-1,1]); null if behind
  function project(wx,wy,wz,cy,sy,cp,sp,th,tv){
    const ux=wx*cy + wz*sy, uz=-wx*sy + wz*cy, uy=wy;   // inverse yaw
    const rx=ux, ry=uy*cp + uz*sp, rz=-uy*sp + uz*cp;   // inverse pitch
    if(rz>=-1e-3) return null;
    return [ (rx/(-rz))/th, (ry/(-rz))/tv ];
  }

  // overlay canvas for crisp box drawing
  const ovc=document.createElement('canvas');
  ovc.style.cssText='position:absolute;inset:0;pointer-events:none';
  document.getElementById('viewer').appendChild(ovc);
  const octx=ovc.getContext('2d');
  function sizeOverlay(){const r=view.getBoundingClientRect();ovc.width=r.width;ovc.height=r.height;}

  // draw the target's projected bounding box on the viewer
  function drawBox(){
    octx.clearRect(0,0,ovc.width,ovc.height);
    if(!ready) return;
    const b=DEMOS[cur].box;
    const th=Math.tan(fov*Math.PI/180/2), tv=th*VH/VW;
    const cy=Math.cos(lon*Math.PI/180), sy=Math.sin(lon*Math.PI/180);
    const cp=Math.cos(lat*Math.PI/180), sp=Math.sin(lat*Math.PI/180);
    const edges=[[b.t0,b.p1,b.t1,b.p1],[b.t1,b.p1,b.t1,b.p0],[b.t1,b.p0,b.t0,b.p0],[b.t0,b.p0,b.t0,b.p1]];
    const pts=[]; let anyFront=false;
    for(const [a,bb,c,d] of edges){
      for(let kk=0;kk<=10;kk++){
        const t=a+(c-a)*kk/10, p=bb+(d-bb)*kk/10;
        const w=worldDir(t,p);
        const s=project(w[0],w[1],w[2],cy,sy,cp,sp,th,tv);
        if(s){anyFront=true; pts.push([(s[0]*0.5+0.5)*ovc.width,(0.5-s[1]*0.5)*ovc.height]);}
        else pts.push(null);
      }
    }
    if(!anyFront) return;
    const hot=angDist(lon,lat,DEMOS[cur].target.lon,DEMOS[cur].target.lat)<FOUND_DEG;
    // bbox of projected points (for the label position)
    let minx=1e9,miny=1e9,maxx=-1e9;
    octx.save();
    octx.beginPath(); let started=false;
    for(const pt of pts){ if(!pt){started=false;continue;}
      if(pt[0]<minx)minx=pt[0]; if(pt[1]<miny)miny=pt[1]; if(pt[0]>maxx)maxx=pt[0];
      if(!started){octx.moveTo(pt[0],pt[1]);started=true;} else octx.lineTo(pt[0],pt[1]); }
    if(hot){ octx.fillStyle='rgba(22,163,74,.16)'; octx.fill();
      octx.shadowColor='rgba(22,163,74,.9)'; octx.shadowBlur=16; octx.strokeStyle='#16a34a'; octx.setLineDash([]); }
    else { octx.strokeStyle='rgba(37,99,235,.9)'; octx.setLineDash([7,6]); }
    octx.lineWidth=3; octx.stroke();
    octx.setLineDash([]); octx.shadowBlur=0;
    const txt=hot?('✓ '+DEMOS[cur].label):DEMOS[cur].label;
    octx.font='600 13px Inter, sans-serif';
    const tw=octx.measureText(txt).width+16;
    octx.fillStyle=hot?'#16a34a':'rgba(37,99,235,.95)'; octx.fillRect(minx, miny-22, tw, 20);
    octx.fillStyle='#fff'; octx.textBaseline='middle'; octx.fillText(txt, minx+8, miny-12);
    octx.restore();
  }

  // ---- EgoSphere memory map (dynamic back-projection) ---------------
  const mini=document.getElementById('mini');
  const MW=440, MH=220; mini.width=MW; mini.height=MH;
  const mctx=mini.getContext('2d');
  let revealed=new Uint8Array(MW*MH);
  let trajectory=[];
  let coverage=0, miniBase=null, originLon=0;   // EgoSphere is egocentric: start dir → longitude 0
  const mWX=new Float32Array(MW*MH), mWY=new Float32Array(MW*MH), mWZ=new Float32Array(MW*MH);
  (function(){let k=0;for(let j=0;j<MH;j++){const la=(0.5-(j+0.5)/MH)*Math.PI;
    for(let i=0;i<MW;i++){const lo=(((i+0.5)/MW)-0.5)*2*Math.PI;
      mWX[k]=Math.cos(la)*Math.sin(lo); mWY[k]=Math.sin(la); mWZ[k]=-Math.cos(la)*Math.cos(lo); k++; }}})();
  const rel = d => ((d-originLon+540)%360)-180;   // absolute longitude → egocentric display longitude
  function rebuildMiniBase(){
    const mp=document.createElement('canvas'); mp.width=MW; mp.height=MH;
    const c=mp.getContext('2d');
    // roll the panorama so the start direction (originLon) sits at the map centre (display lon 0)
    const shift=(originLon/360)*MW;
    c.drawImage(pano,-shift,0,MW,MH); c.drawImage(pano,MW-shift,0,MW,MH); c.drawImage(pano,-shift-MW,0,MW,MH);
    miniBase=c.getImageData(0,0,MW,MH).data;
  }
  const lon2x = d => ((d/360)+0.5)*MW;
  const lat2y = d => (0.5-d/180)*MH;
  function drawMini(){
    if(!ready||!miniBase) return;
    const th=Math.tan(fov*Math.PI/180/2), tvv=th*VH/VW;
    const relLon=rel(lon);                                 // egocentric: camera longitude relative to start
    const cy=Math.cos(relLon*Math.PI/180), sy=Math.sin(relLon*Math.PI/180);
    const cp=Math.cos(lat*Math.PI/180), sp=Math.sin(lat*Math.PI/180);   // latitude stays absolute
    // accumulate: ERP pixels inside current FoV cone (in the egocentric frame)
    for(let i=0;i<MW*MH;i++){
      const ux=mWX[i]*cy+mWZ[i]*sy, uz=-mWX[i]*sy+mWZ[i]*cy, uy=mWY[i];
      const ry=uy*cp+uz*sp, rz=-uy*sp+uz*cp;
      if(rz<-1e-3){ const sx=(ux/(-rz))/th, sV=(ry/(-rz))/tvv;
        if(sx>=-1&&sx<=1&&sV>=-1&&sV<=1) revealed[i]=1; }
    }
    const out=mctx.createImageData(MW,MH), o=out.data; let count=0;
    for(let i=0;i<MW*MH;i++){const s=i*4;
      if(revealed[i]){count++;o[s]=miniBase[s];o[s+1]=miniBase[s+1];o[s+2]=miniBase[s+2];o[s+3]=255;}
      else{o[s]=18;o[s+1]=22;o[s+2]=30;o[s+3]=255;}}
    mctx.putImageData(out,0,0); coverage=count/(MW*MH);
    // 30° grid
    mctx.strokeStyle='rgba(255,255,255,.10)';mctx.lineWidth=1;
    for(let g=-180;g<=180;g+=30){const x=lon2x(g);mctx.beginPath();mctx.moveTo(x,0);mctx.lineTo(x,MH);mctx.stroke();}
    for(let g=-60;g<=60;g+=30){const y=lat2y(g);mctx.beginPath();mctx.moveTo(0,y);mctx.lineTo(MW,y);mctx.stroke();}
    // trajectory (amber) — break the line where it crosses the ±180 seam
    if(trajectory.length){
      mctx.strokeStyle='#f59e0b';mctx.lineWidth=2;mctx.beginPath();let prev=null;
      trajectory.forEach(p=>{const x=lon2x(rel(p.lon)),y=lat2y(p.lat);
        if(prev===null||Math.abs(x-prev)>MW/2) mctx.moveTo(x,y); else mctx.lineTo(x,y); prev=x;});
      mctx.stroke();
      trajectory.forEach(p=>{mctx.fillStyle='#f59e0b';mctx.beginPath();mctx.arc(lon2x(rel(p.lon)),lat2y(p.lat),2.6,0,7);mctx.fill();});
    }
    // target marker on the map (green ring once observed)
    const tgt=DEMOS[cur].target;
    const txr=((Math.round(lon2x(rel(tgt.lon)))%MW)+MW)%MW, tyr=Math.round(lat2y(tgt.lat));
    if(revealed[tyr*MW+txr]){ mctx.strokeStyle='#16a34a';mctx.lineWidth=2.5;
      mctx.beginPath();mctx.arc(lon2x(rel(tgt.lon)),lat2y(tgt.lat),9,0,7);mctx.stroke(); }
    // live FoV footprint outline (cyan)
    drawFoVoutline(th,tvv,cy,sy,cp,sp);
    // crosshair (blue) — at the egocentric view centre
    const ccx=lon2x(relLon), ccy=lat2y(lat);
    mctx.strokeStyle='#2563eb';mctx.lineWidth=2;
    mctx.beginPath();mctx.arc(ccx,ccy,5,0,7);mctx.stroke();
    mctx.beginPath();mctx.moveTo(ccx-10,ccy);mctx.lineTo(ccx+10,ccy);mctx.moveTo(ccx,ccy-10);mctx.lineTo(ccx,ccy+10);mctx.stroke();
  }
  function drawFoVoutline(th,tvv,cy,sy,cp,sp){
    const pts=[]; const N=16;
    const edge=(ax,ay,bx,by)=>{for(let t=0;t<N;t++){const sx=ax+(bx-ax)*t/N, sV=ay+(by-ay)*t/N;
      let x=sx*th,y=sV*tvv,z=-1; const inv=1/Math.hypot(x,y,z); x*=inv;y*=inv;z*=inv;
      const py=y*cp - z*sp, pz=y*sp + z*cp, wx=x*cy - pz*sy, wz=x*sy + pz*cy, wy=py;
      const theta=Math.atan2(wx,-wz), phi=Math.asin(Math.max(-1,Math.min(1,wy)));
      pts.push([lon2x(theta*180/Math.PI),lat2y(phi*180/Math.PI)]);}};
    edge(-1,1,1,1); edge(1,1,1,-1); edge(1,-1,-1,-1); edge(-1,-1,-1,1);
    mctx.strokeStyle='#22d3ee';mctx.lineWidth=2;mctx.beginPath();
    for(let i=0;i<pts.length;i++){const p=pts[i];
      if(i===0){mctx.moveTo(p[0],p[1]);continue;}
      if(Math.abs(p[0]-pts[i-1][0])>MW/2) mctx.moveTo(p[0],p[1]); else mctx.lineTo(p[0],p[1]);}
    mctx.stroke();
  }

  // ---- helpers / HUD / loop -----------------------------------------
  function angDist(lo1,la1,lo2,la2){
    const a=la1*Math.PI/180,b=la2*Math.PI/180,d=(lo2-lo1)*Math.PI/180;
    return Math.acos(Math.max(-1,Math.min(1,Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(d))))*180/Math.PI;
  }
  const statusEl=document.getElementById('status'), statusTxt=document.getElementById('statusTxt');
  const instrEl=document.getElementById('instr');
  const hintEl=document.querySelector('.hud-hint');
  const mCov=document.getElementById('mCov'), mSteps=document.getElementById('mSteps'), mDist=document.getElementById('mDist');
  let steps=0, found=false, dirty=true, manualMoved=false;
  function markStep(){steps++; mSteps.textContent=steps;}
  function tick(){
    if(dirty){
      renderView(); drawMini();
      if(ready){
        const t=DEMOS[cur].target, d=angDist(lon,lat,t.lon,t.lat);
        mDist.textContent=d.toFixed(0)+'°'; mCov.textContent=Math.round(coverage*100)+'%';
        if(d<FOUND_DEG && !found){found=true;statusEl.className='hud-status found';statusTxt.textContent='Target found ✓';}
        else if(d>=FOUND_DEG && found){found=false;statusEl.className='hud-status';statusTxt.textContent='Exploring…';}
      }
      dirty=false;
    }
    requestAnimationFrame(tick);
  }

  // ---- input --------------------------------------------------------
  const viewer=document.getElementById('viewer');
  let drag=false,px0=0,py0=0,lo0=0,la0=0;
  function down(e){drag=true;viewer.classList.add('grabbing');stopAuto();
    const t=e.touches?e.touches[0]:e;px0=t.clientX;py0=t.clientY;lo0=lon;la0=lat;}
  function move(e){if(!drag)return;const t=e.touches?e.touches[0]:e;const r=viewer.getBoundingClientRect();
    lon=lo0-(t.clientX-px0)/r.width*fov*1.5;
    lat=Math.max(-85,Math.min(85,la0+(t.clientY-py0)/r.height*fov*VH/VW*1.3));
    lon=((lon+180)%360+360)%360-180; dirty=true; if(e.cancelable)e.preventDefault();
    if(!manualMoved){ manualMoved=true; lockAuto(true); } }
  function lockAuto(on){ btnAuto.disabled=on; btnAuto.classList.toggle('locked',on);
    if(hintEl) hintEl.textContent = on ? 'manual control · press Reset to enable Auto-Search' : 'drag to look around'; }
  function up(){if(drag){drag=false;viewer.classList.remove('grabbing');markStep();pushTraj();}}
  viewer.addEventListener('mousedown',down); window.addEventListener('mousemove',move); window.addEventListener('mouseup',up);
  viewer.addEventListener('touchstart',down,{passive:false}); viewer.addEventListener('touchmove',move,{passive:false}); window.addEventListener('touchend',up);
  function pushTraj(){const last=trajectory[trajectory.length-1];
    if(!last||angDist(lon,lat,last.lon,last.lat)>5) trajectory.push({lon,lat});}

  // ---- auto-search (discrete {30,60,90,120,180}° hops, pausing to observe) -----
  let autoRAF=null;
  const btnAuto=document.getElementById('btnAuto');
  function stopAuto(){if(autoRAF){cancelAnimationFrame(autoRAF);autoRAF=null;btnAuto.textContent='▶ Auto-Search';}}
  function autoSearch(){
    if(manualMoved||!ready) return;        // after a manual drag, Reset is required first
    stopAuto(); statusEl.className='hud-status searching'; statusTxt.textContent='PanoSeeker searching…';
    btnAuto.textContent='■ Stop';
    const path=DEMOS[cur].path;
    const SPEED=2.4;        // deg/frame while turning (~140°/s)
    const DWELL=34;         // frames paused at each viewpoint to observe (~0.55s)
    let wi=0, dwell=0;
    (function step(){
      if(wi>=path.length){ stopAuto(); return; }
      const w=path[wi];
      let dl=((w.lon-lon+540)%360)-180, dla=w.lat-lat;
      const dist=Math.hypot(dl,dla);
      if(dist<0.6){                        // arrived → pause and observe before the next hop
        if(dwell===0){ lon=w.lon; lat=w.lat; pushTraj(); markStep(); dirty=true; }
        if(++dwell>=DWELL){ dwell=0; wi++; }
        autoRAF=requestAnimationFrame(step); return;
      }
      const s=Math.min(SPEED,dist);
      lon+=dl/dist*s; lat+=dla/dist*s; lon=((lon+180)%360+360)%360-180;
      dirty=true; autoRAF=requestAnimationFrame(step);
    })();
  }
  btnAuto.addEventListener('click',()=>{ if(btnAuto.disabled)return; autoRAF?stopAuto():autoSearch(); });
  document.getElementById('btnReset').addEventListener('click',()=> resetDemo());

  function resetDemo(){
    stopAuto();
    lon=DEMOS[cur].start.lon; lat=DEMOS[cur].start.lat; fov=FOV_H0; buildRays(fov);
    revealed.fill(0); trajectory=[{lon,lat}]; steps=0; found=false;
    manualMoved=false; lockAuto(false);
    mSteps.textContent='0'; mCov.textContent='0%'; mDist.textContent='—';
    statusEl.className='hud-status'; statusTxt.textContent='Exploring…';
    dirty=true;
  }

  // ---- demo loading / switching -------------------------------------
  function ingest(im){ pc.drawImage(im,0,0,PW,PH); panoData=pc.getImageData(0,0,PW,PH).data; rebuildMiniBase(); }
  function loadDemo(i){
    cur=i; ready=false; originLon=DEMOS[i].start.lon;   // EgoSphere centred on this scene's start
    instrEl.textContent=DEMOS[i].instr;
    document.querySelectorAll('.demo-tab').forEach((t,k)=>t.classList.toggle('active',k===i));
    const embed=()=>{ const u=PANO[DEMOS[i].pano]; if(!u){ready=true;resetDemo();return;}
      const im=new Image();                                  // embedded HD data-URI (no canvas taint)
      im.onload=()=>{ try{ ingest(im); }catch(e){} ready=true; resetDemo(); };
      im.onerror=()=>{ ready=true; resetDemo(); };
      im.src=u; };
    // Under file:// any image taints the canvas permanently, so use the embedded HD data-URI.
    // When served over HTTP, load the original full-resolution asset (truly uncompressed HD).
    if(location.protocol==='file:'){ embed(); return; }
    const hd=new Image();
    hd.onload=()=>{ try{ ingest(hd); ready=true; resetDemo(); }catch(e){ embed(); } };
    hd.onerror=embed;
    hd.src='assets/pano'+(DEMOS[i].pano+1)+'.jpg';
  }
  document.querySelectorAll('.demo-tab').forEach(t=>t.addEventListener('click',()=>loadDemo(+t.dataset.i)));
  window.addEventListener('resize',()=>{sizeOverlay();sizeRender();dirty=true;});

  // ---- init ---------------------------------------------------------
  sizeOverlay(); sizeRender(); tick(); loadDemo(0);
})();
