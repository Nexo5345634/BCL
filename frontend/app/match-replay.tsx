"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

type Detection = { class: "player" | "ball"; track_id: number; bbox: number[]; center: number[]; confidence: number; method?: string };
type Frame = { t: number; width: number; height: number; detections: Detection[] };
type Tracking = { frames: Frame[]; frames_analysed: number; video_duration_seconds: number; sample_interval_seconds: number; ball_detection_count: number; player_detection_count: number; model: string; frames_truncated: boolean };
type Incident = { id: string; match_id: string; minute: string; incident_type: string; description: string; decision: string; created_at: string };
const API = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const panel: React.CSSProperties = { background: "#111512", border: "1px solid #252c27", borderRadius: 13, padding: 15 };
const button: React.CSSProperties = { background: "#202922", color: "#e9eee9", border: "1px solid #3a493d", borderRadius: 8, padding: "8px 11px", fontSize: 12, cursor: "pointer" };
const lime: React.CSSProperties = { background: "#b7f36b", color: "#10150d", border: 0, borderRadius: 8, padding: "9px 12px", fontWeight: 800, fontSize: 12, cursor: "pointer" };

function makeNumberTexture(number: number, color: string) {
  const canvas = document.createElement("canvas"); canvas.width = 128; canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, 128, 128); ctx.fillStyle = color; ctx.font = "900 82px Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(String(number % 100), 64, 67);
  const texture = new THREE.CanvasTexture(canvas); texture.colorSpace = THREE.SRGBColorSpace; return texture;
}
function makePlayer(id: number) {
  const root = new THREE.Group();
  const lightKit = id % 2 === 0;
  const shirt = new THREE.MeshStandardMaterial({ color: lightKit ? "#d7dcde" : "#737b82", roughness: .72, metalness: .02 });
  const trim = new THREE.MeshStandardMaterial({ color: lightKit ? "#778087" : "#e7eaeb", roughness: .76 });
  const skin = new THREE.MeshStandardMaterial({ color: "#b9b8b4", roughness: .88 });
  const shorts = new THREE.MeshStandardMaterial({ color: "#454b50", roughness: .86 });
  const boots = new THREE.MeshStandardMaterial({ color: "#202326", roughness: .7 });
  const capsule=(radius:number,length:number,material:THREE.Material)=>new THREE.Mesh(new THREE.CapsuleGeometry(radius,length,5,12),material);
  const torso=capsule(.34,.55,shirt);torso.scale.set(1.04,1.08,.72);torso.position.y=1.88;root.add(torso);
  const numberMat=new THREE.MeshBasicMaterial({map:makeNumberTexture(id,lightKit?"#4a5157":"#f0f2f2"),transparent:true,side:THREE.DoubleSide,depthWrite:false});
  const number=new THREE.Mesh(new THREE.PlaneGeometry(.31,.34),numberMat);number.position.set(0,1.93,.255);root.add(number);
  const neck=new THREE.Mesh(new THREE.CylinderGeometry(.105,.12,.18,12),skin);neck.position.y=2.43;root.add(neck);
  const head=new THREE.Mesh(new THREE.SphereGeometry(.255,24,18),skin);head.scale.set(1,1.12,.94);head.position.y=2.72;root.add(head);
  const hair=new THREE.Mesh(new THREE.SphereGeometry(.26,20,12,0,Math.PI*2,0,Math.PI*.48),boots);hair.scale.set(1.02,.62,1);hair.position.set(0,2.84,0);root.add(hair);
  const makeArm=(side:number)=>{
    const shoulder=new THREE.Group();shoulder.position.set(side*.39,2.22,0);root.add(shoulder);
    const upper=capsule(.115,.38,shirt);upper.position.y=-.27;shoulder.add(upper);
    const elbow=new THREE.Group();elbow.position.y=-.52;shoulder.add(elbow);
    const forearm=capsule(.092,.34,skin);forearm.position.y=-.22;elbow.add(forearm);
    const hand=new THREE.Mesh(new THREE.SphereGeometry(.095,12,10),skin);hand.position.y=-.43;elbow.add(hand);
    return {shoulder,elbow};
  };
  const leftArm=makeArm(-1),rightArm=makeArm(1);
  const makeLeg=(side:number)=>{
    const hip=new THREE.Group();hip.position.set(side*.17,1.36,0);root.add(hip);
    const upper=capsule(.16,.43,shorts);upper.position.y=-.29;hip.add(upper);
    const knee=new THREE.Group();knee.position.y=-.56;hip.add(knee);
    const lower=capsule(.105,.43,trim);lower.position.y=-.28;knee.add(lower);
    const foot=new THREE.Mesh(new THREE.CapsuleGeometry(.105,.25,4,10),boots);foot.rotation.x=Math.PI/2;foot.scale.set(1,.75,1.25);foot.position.set(0,-.54,.12);knee.add(foot);
    return {hip,knee};
  };
  const leftLeg=makeLeg(-1),rightLeg=makeLeg(1);
  const shadow=new THREE.Mesh(new THREE.CircleGeometry(.52,24),new THREE.MeshBasicMaterial({color:"#000000",transparent:true,opacity:.22}));shadow.rotation.x=-Math.PI/2;shadow.position.y=.015;root.add(shadow);
  root.userData={leftArm:leftArm.shoulder,rightArm:rightArm.shoulder,leftElbow:leftArm.elbow,rightElbow:rightArm.elbow,leftLeg:leftLeg.hip,rightLeg:rightLeg.hip,leftKnee:leftLeg.knee,rightKnee:rightLeg.knee,torso,number,id};
  return root;
}

export default function MatchReplay({ matchId, playbackUrl, homeTeam, awayTeam }: { matchId: string; playbackUrl: string; homeTeam: string; awayTeam: string }) {
  const mountRef = useRef<HTMLDivElement|null>(null);
  const videoRef = useRef<HTMLVideoElement|null>(null);
  const engineRef = useRef<{renderer:THREE.WebGLRenderer;scene:THREE.Scene;camera:THREE.PerspectiveCamera;controls:OrbitControls;players:Map<number,THREE.Group>;ball:THREE.Mesh;trail:THREE.Line;raf:number}|null>(null);
  const trackingRef = useRef<Tracking|null>(null);
  const [tracking,setTracking] = useState<Tracking|null>(null);
  const [refreshToken,setRefreshToken] = useState(0);
  const [error,setError] = useState("");
  const [time,setTime] = useState(0);
  const [duration,setDuration] = useState(0);
  const [playing,setPlaying] = useState(false);
  const [cameraPreset,setCameraPreset] = useState("Broadcast side");
  const [ballTrail,setBallTrail] = useState(true);
  const [varOpen,setVarOpen] = useState(false);
  const [incidentType,setIncidentType] = useState("Goal-line check");
  const [decision,setDecision] = useState("Pending review");
  const [notes,setNotes] = useState("");
  const [incidents,setIncidents] = useState<Incident[]>([]);
  const [varMessage,setVarMessage] = useState("");
  const [saving,setSaving] = useState(false);
  const [ballTrackingLabel,setBallTrackingLabel] = useState("Waiting for tracking");
  const [testMode,setTestMode] = useState(false);
  const [overlayEnabled,setOverlayEnabled] = useState(true);

  useEffect(()=>{ trackingRef.current=tracking; },[tracking]);
  const startTestMatch=useCallback(()=>{
    const frames:Frame[]=[];
    const durationSeconds=42;
    for(let step=0;step<=durationSeconds*5;step++){
      const t=step/5;
      const detections:Detection[]=[];
      for(let id=1;id<=22;id++){
        const home=id<=11;
        const n=(id-1)%11;
        const lane=n===0?0:(n%4-1.5)*.105;
        const baseX=home?520+(n%4)*115:1400-(n%4)*115;
        const baseY= n===0?540:250+Math.floor((n-1)/4)*230+(n%2)*28;
        const attack=(home?1:-1)*(t*5.2+Math.sin(t*.7+n)*36);
        const x=Math.max(120,Math.min(1800,baseX+attack+Math.sin(t*.55+n*1.8)*95));
        const y=Math.max(90,Math.min(990,baseY+Math.cos(t*.62+n)*75+lane*300));
        detections.push({class:"player",track_id:id,bbox:[x-22,y-48,x+22,y+48],center:[x,y],confidence:.98,method:"TEST SIMULATION"});
      }
      const bx=960+Math.sin(t*.72)*490+Math.sin(t*1.9)*95;
      const by=540+Math.sin(t*.48)*300+Math.cos(t*1.45)*55;
      detections.push({class:"ball",track_id:99,bbox:[bx-12,by-12,bx+12,by+12],center:[bx,by],confidence:.99,method:"TEST SIMULATION"});
      frames.push({t:Math.round(t*1000)/1000,width:1920,height:1080,detections});
    }
    const data:Tracking={frames,frames_analysed:frames.length,video_duration_seconds:durationSeconds,sample_interval_seconds:.2,ball_detection_count:frames.length,player_detection_count:frames.length*22,model:"BCL TEST MATCH SIMULATOR · synthetic tracking data",frames_truncated:false};
    setTestMode(true);setTracking(data);setDuration(durationSeconds);setTime(0);setPlaying(true);setError("");setBallTrackingLabel("TEST SIMULATION · BALL TRACKED");
  },[]);
  useEffect(()=>{
    let alive=true; setError(""); setTracking(null); setTime(0); setDuration(0); setPlaying(false);
    Promise.all([
      fetch(API+"/api/matches/"+encodeURIComponent(matchId)+"/tracking").then(async r=>{if(!r.ok)throw new Error("Run AI tracking for this match before opening its 3D replay.");return r.json() as Promise<Tracking>}),
      fetch(API+"/api/var/incidents?match_id="+encodeURIComponent(matchId)).then(async r=>r.ok?r.json():[])
    ]).then(([data,items])=>{if(!alive)return;setTracking(data);setDuration(data.video_duration_seconds||0);setIncidents(items);})
      .catch(e=>{if(alive)setError(e instanceof Error?e.message:"Could not load this match's tracking.");});
    return()=>{alive=false;};
  },[matchId,refreshToken]);

  useEffect(()=>{
    const host=mountRef.current; if(!host)return;
    const scene=new THREE.Scene(); scene.background=new THREE.Color("#090d0c"); scene.fog=new THREE.Fog("#090d0c",105,230);
    const camera=new THREE.PerspectiveCamera(43,host.clientWidth/Math.max(1,host.clientHeight),.1,500); camera.position.set(128,78,0);
    const renderer=new THREE.WebGLRenderer({antialias:true,alpha:false}); renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2)); renderer.setSize(host.clientWidth,host.clientHeight); renderer.shadowMap.enabled=true; renderer.shadowMap.type=THREE.PCFSoftShadowMap; renderer.outputColorSpace=THREE.SRGBColorSpace; renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.15; host.appendChild(renderer.domElement);
    const controls=new OrbitControls(camera,renderer.domElement); controls.enableDamping=true; controls.target.set(0,0,0); controls.maxPolarAngle=Math.PI/2; controls.minDistance=22; controls.maxDistance=155;
    scene.add(new THREE.HemisphereLight("#dce5eb","#26332b",2.0));
    const key=new THREE.DirectionalLight("#ffffff",3.0); key.position.set(-35,65,25); key.castShadow=true; key.shadow.mapSize.set(2048,2048); scene.add(key);
    const fill=new THREE.DirectionalLight("#9aa9bb",1.1); fill.position.set(40,35,-45); scene.add(fill);
    const ground=new THREE.Mesh(new THREE.PlaneGeometry(260,260),new THREE.MeshStandardMaterial({color:"#111714",roughness:1}));ground.rotation.x=-Math.PI/2;ground.position.y=-.15;ground.receiveShadow=true;scene.add(ground);
    const pitch=new THREE.Mesh(new THREE.PlaneGeometry(68,112),new THREE.MeshStandardMaterial({color:"#34483d",roughness:1}));pitch.rotation.x=-Math.PI/2;pitch.position.y=0;pitch.receiveShadow=true;scene.add(pitch);
    const lineMat=new THREE.LineBasicMaterial({color:"#dce3df",transparent:true,opacity:.82});
    const addLine=(pts:THREE.Vector3[])=>{const g=new THREE.BufferGeometry().setFromPoints(pts);scene.add(new THREE.Line(g,lineMat));};
    const y=0.035; addLine([new THREE.Vector3(-34,y,-56),new THREE.Vector3(34,y,-56),new THREE.Vector3(34,y,56),new THREE.Vector3(-34,y,56),new THREE.Vector3(-34,y,-56)]);
    addLine([new THREE.Vector3(0,y,-56),new THREE.Vector3(0,y,56)]);
    const circlePts=Array.from({length:65},(_,i)=>new THREE.Vector3(Math.cos(i/64*Math.PI*2)*9,y,Math.sin(i/64*Math.PI*2)*9));addLine(circlePts);
    for(const z of [-56,56]){addLine([new THREE.Vector3(-20,y,z),new THREE.Vector3(-20,y,z+(z<0?15:-15)),new THREE.Vector3(20,y,z+(z<0?15:-15)),new THREE.Vector3(20,y,z)]);addLine([new THREE.Vector3(-9,y,z),new THREE.Vector3(-9,y,z+(z<0?5:-5)),new THREE.Vector3(9,y,z+(z<0?5:-5)),new THREE.Vector3(9,y,z)]);}
    // Clean analysis environment: no stadium stands or floodlight towers.
    const players=new Map<number,THREE.Group>();
    const ball=new THREE.Mesh(new THREE.SphereGeometry(.9,32,24),new THREE.MeshStandardMaterial({color:"#ff7a18",emissive:"#b83b00",emissiveIntensity:1.5,roughness:.24,metalness:.02,transparent:true,opacity:1}));ball.castShadow=true;scene.add(ball);
    const seamMat=new THREE.MeshBasicMaterial({color:"#fff4d6"});for(let i=0;i<3;i++){const seam=new THREE.Mesh(new THREE.TorusGeometry(.91,.022,6,40),seamMat);seam.rotation.set(i*.9,i*1.2,0);ball.add(seam);}
    const ballHalo=new THREE.Mesh(new THREE.RingGeometry(1.08,1.28,40),new THREE.MeshBasicMaterial({color:"#ff8a22",transparent:true,opacity:.95,side:THREE.DoubleSide}));ballHalo.rotation.x=-Math.PI/2;ball.add(ballHalo);
    const ballGlow=new THREE.PointLight("#ff7a18",2.2,12);ball.add(ballGlow);
    const trail=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:"#f5f7f3",transparent:true,opacity:.9}));scene.add(trail);
    const resize=()=>{if(!host.isConnected)return;camera.aspect=host.clientWidth/Math.max(1,host.clientHeight);camera.updateProjectionMatrix();renderer.setSize(host.clientWidth,host.clientHeight);};
    const observer=new ResizeObserver(resize);observer.observe(host);
    const animate=()=>{const raf=requestAnimationFrame(animate);controls.update();renderer.render(scene,camera);engineRef.current!.raf=raf;};
    const initialRaf=requestAnimationFrame(animate);
    engineRef.current={renderer,scene,camera,controls,players,ball,trail,raf:initialRaf};
    return()=>{cancelAnimationFrame(engineRef.current?.raf||initialRaf);observer.disconnect();controls.dispose();renderer.dispose();host.removeChild(renderer.domElement);scene.traverse(o=>{if(o instanceof THREE.Mesh){o.geometry.dispose();const mats=Array.isArray(o.material)?o.material:[o.material];mats.forEach(m=>{m.dispose();});}});engineRef.current=null;};
  },[matchId]);

  useEffect(()=>{
    const engine=engineRef.current; if(!engine||!tracking)return;
    const ids=new Set<number>();tracking.frames.forEach(f=>f.detections.forEach(d=>{if(d.class==="player")ids.add(d.track_id);}));
    ids.forEach(id=>{if(!engine.players.has(id)){const model=makePlayer(id);model.traverse(o=>{if(o instanceof THREE.Mesh){o.castShadow=true;o.receiveShadow=true;}});engine.players.set(id,model);engine.scene.add(model);}});
  },[tracking]);

  useEffect(()=>{
    const engine=engineRef.current; if(!engine||!tracking)return;
    const frames=tracking.frames; if(!frames.length)return;
    let index=frames.findIndex(f=>f.t>=time);if(index<0)index=frames.length-1;
    const visible=new Set<number>();
    engine.players.forEach((model,id)=>{
      const observations=frames.flatMap(f=>{const d=f.detections.find(v=>v.class==="player"&&v.track_id===id);return d?[{t:f.t,d,w:f.width,h:f.height}]:[];});
      type PlayerObservation = {t:number;d:Detection;w:number;h:number};
      let before:PlayerObservation|undefined;
      let after:PlayerObservation|undefined;
      for(const o of observations){if(o.t<=time)before=o;if(o.t>=time){after=o;break;}}
      if(!before&&!after){model.visible=false;return;}
      const a=before||after!,b=after||before!;
      const gap=Math.max(0,b.t-a.t);
      let px=a.d.center[0],py=a.d.center[1];
      if(gap>0 && gap<=1.2){const ratio=Math.max(0,Math.min(1,(time-a.t)/gap));px=a.d.center[0]+(b.d.center[0]-a.d.center[0])*ratio;py=a.d.center[1]+(b.d.center[1]-a.d.center[1])*ratio;}
      else if(!after && before && time-before.t<=.55 && observations.length>1){
        const prev=observations.filter(o=>o.t<before!.t).slice(-1)[0];
        if(prev){const dt=Math.max(.001,before.t-prev.t),age=time-before.t;px+=((before.d.center[0]-prev.d.center[0])/dt)*age;py+=((before.d.center[1]-prev.d.center[1])/dt)*age;}
      }
      const fresh=Math.min(Math.abs(time-a.t),Math.abs(b.t-time))<=.65;
      model.visible=fresh;
      if(!fresh)return;
      const width=Math.max(1,a.w),height=Math.max(1,a.h);
      const targetX=(px/width-.5)*66,targetZ=(py/height-.5)*104;
      model.position.x=THREE.MathUtils.lerp(model.position.x,targetX,.48);
      model.position.z=THREE.MathUtils.lerp(model.position.z,targetZ,.48);
      const dx=b.d.center[0]-a.d.center[0],dz=b.d.center[1]-a.d.center[1];
      const speed=gap>0?Math.hypot(dx,dz)/gap:0;
      if(speed>2){const facing=Math.atan2(dx,dz);model.rotation.y+=Math.atan2(Math.sin(facing-model.rotation.y),Math.cos(facing-model.rotation.y))*.28;}
      const phase=time*(Math.min(22,5+speed*.085))+id*1.7;
      const moving=Math.min(1,Math.max(.12,speed/115));
      const stride=(.12+moving*.42);
      const u=model.userData;
      u.leftArm.rotation.x=Math.sin(phase+Math.PI)*stride*.72;
      u.rightArm.rotation.x=Math.sin(phase)*stride*.72;
      u.leftElbow.rotation.x=-.18-Math.max(0,Math.sin(phase+Math.PI))*.3;
      u.rightElbow.rotation.x=-.18-Math.max(0,Math.sin(phase))*.3;
      u.leftLeg.rotation.x=Math.sin(phase+Math.PI)*stride;
      u.rightLeg.rotation.x=Math.sin(phase)*stride;
      u.leftKnee.rotation.x=Math.max(0,Math.sin(phase+Math.PI))*.72;
      u.rightKnee.rotation.x=Math.max(0,Math.sin(phase))*.72;
      u.torso.rotation.x=Math.sin(phase)*.035*moving;
      u.torso.rotation.z=Math.sin(phase*.5)*.025;
      model.position.y=Math.abs(Math.sin(phase*2))*.045*moving;
      visible.add(id);
    });
    const ballMaterial=engine.ball.material as THREE.MeshStandardMaterial;
    const ballObservations=frames.flatMap(f=>f.detections.filter(d=>d.class==="ball").map(d=>({t:f.t,d,w:f.width,h:f.height})));
    let ballBefore:typeof ballObservations[number]|undefined,ballAfter:typeof ballObservations[number]|undefined;
    for(const observation of ballObservations){if(observation.t<=time)ballBefore=observation;if(observation.t>=time){ballAfter=observation;break;}}
    if(ballBefore&&ballAfter&&ballAfter.t-ballBefore.t<=1.0){
      const span=Math.max(.001,ballAfter.t-ballBefore.t),ratio=Math.max(0,Math.min(1,(time-ballBefore.t)/span));
      const px=THREE.MathUtils.lerp(ballBefore.d.center[0],ballAfter.d.center[0],ratio),py=THREE.MathUtils.lerp(ballBefore.d.center[1],ballAfter.d.center[1],ratio);
      engine.ball.visible=true;ballMaterial.opacity=1;engine.ball.position.set((px/Math.max(1,ballBefore.w)-.5)*66,.92,(py/Math.max(1,ballBefore.h)-.5)*104);
      setBallTrackingLabel("TRACKED · "+Math.round(Math.min(ballBefore.d.confidence,ballAfter.d.confidence)*100)+"% confidence");
    } else if(ballBefore&&time-ballBefore.t<=.75){
      const prior=ballObservations.filter(o=>o.t<ballBefore!.t).slice(-1)[0];
      let px=ballBefore.d.center[0],py=ballBefore.d.center[1];
      if(prior){const dt=Math.max(.001,ballBefore.t-prior.t),age=time-ballBefore.t;px+=(ballBefore.d.center[0]-prior.d.center[0])/dt*age;py+=(ballBefore.d.center[1]-prior.d.center[1])/dt*age;}
      engine.ball.visible=true;ballMaterial.opacity=Math.max(.35,1-(time-ballBefore.t));engine.ball.position.set((px/Math.max(1,ballBefore.w)-.5)*66,.92,(py/Math.max(1,ballBefore.h)-.5)*104);
      setBallTrackingLabel("AI PREDICTION · "+(time-ballBefore.t).toFixed(1)+"s ahead");
    } else {engine.ball.visible=false;setBallTrackingLabel("LOST · reacquisition needed");}
    engine.ball.rotation.set(time*3.8,time*5.2,time*2.7);
    if(ballTrail){const points=frames.slice(0,index+1).flatMap(f=>f.detections.filter(d=>d.class==="ball").map(d=>new THREE.Vector3((d.center[0]/Math.max(1,f.width)-.5)*66,.88,(d.center[1]/Math.max(1,f.height)-.5)*104))).slice(-90);engine.trail.visible=points.length>1;if(points.length>1){engine.trail.geometry.dispose();engine.trail.geometry=new THREE.BufferGeometry().setFromPoints(points);}}
    else engine.trail.visible=false;
  },[tracking,time,ballTrail]);

  useEffect(()=>{const v=videoRef.current;if(!v)return;if(testMode){v.pause();return;}if(playing)v.play().catch(()=>setPlaying(false));else v.pause();},[playing,playbackUrl,testMode]);
  useEffect(()=>{const v=videoRef.current;if(!testMode&&v&&Math.abs(v.currentTime-time)>.22)v.currentTime=time;},[time,testMode]);
  useEffect(()=>{if(!playing)return;
    if(testMode){const timer=window.setInterval(()=>setTime(current=>{if(current>=duration){setPlaying(false);return duration;}return Math.min(duration,current+.08);}),80);return()=>window.clearInterval(timer);}
    let raf=0;const tick=()=>{const v=videoRef.current;if(v){setTime(v.currentTime);if(v.ended)setPlaying(false);}raf=requestAnimationFrame(tick);};raf=requestAnimationFrame(tick);return()=>cancelAnimationFrame(raf);
  },[playing,testMode,duration]);
  const seek=useCallback((t:number)=>{const v=videoRef.current;const next=Math.max(0,Math.min(duration||Number.MAX_SAFE_INTEGER,t));if(v)v.currentTime=next;setTime(next);},[duration]);
  const setPreset=(preset:string)=>{setCameraPreset(preset);const e=engineRef.current;if(!e)return;const positions:Record<string,[number,number,number]>={"Broadcast side":[112,58,0],"Overhead full pitch":[0,145,0.1]};const p=positions[preset]||positions["Broadcast side"];e.camera.position.set(...p);e.controls.target.set(0,0,0);e.controls.update();};
  const zoomCamera=(direction:"in"|"out")=>{const e=engineRef.current;if(!e)return;if(direction==="in")e.controls.dollyIn(1.22);else e.controls.dollyOut(1.22);e.controls.update();};
  const stamp=(s:number)=>Math.floor(s/60)+":"+String(Math.floor(s%60)).padStart(2,"0");
  const mapFrame=tracking?.frames.reduce<Frame|null>((best,frame)=>frame.t<=time?frame:best,null) || tracking?.frames[0] || null;
  const mapPlayers=mapFrame?.detections.filter(d=>d.class==="player") || [];
  const mapBall=mapFrame?.detections.find(d=>d.class==="ball");
  const recentBall=tracking?.frames.flatMap(frame=>frame.detections.filter(d=>d.class==="ball").map(d=>({t:frame.t,d}))).filter(o=>o.t<=time).slice(-2)||[];
  const ballRead=recentBall.length===2?(()=>{
    const a=recentBall[0],b=recentBall[1],dt=Math.max(.001,b.t-a.t),dx=b.d.center[0]-a.d.center[0],dy=b.d.center[1]-a.d.center[1];
    const speed=Math.hypot(dx,dy)/dt;
    const direction=Math.abs(dx)>Math.abs(dy)?(dx>0?"right":"left"):(dy>0?"downfield":"upfield");
    const closest=mapBall&&mapPlayers.length?mapPlayers.map(p=>({id:p.track_id,distance:Math.hypot(p.center[0]-mapBall.center[0],p.center[1]-mapBall.center[1])})).sort((x,y)=>x.distance-y.distance)[0]:null;
    return {speed,direction,closest};
  })():null;
  const uniqueTracks=tracking?new Set(tracking.frames.flatMap(frame=>frame.detections.filter(d=>d.class==="player").map(d=>d.track_id))).size:0;
  const reportRows=[["Unique visual player tracks",tracking?String(uniqueTracks):"Awaiting tracking"],["Player observations",tracking?String(tracking.player_detection_count):"Awaiting tracking"],["Ball observations",tracking?String(tracking.ball_detection_count):"Awaiting tracking"],["Frames analysed",tracking?String(tracking.frames_analysed):"Awaiting tracking"],["Sample interval",tracking?String(tracking.sample_interval_seconds)+" sec":"Awaiting tracking"],["Match duration",tracking?stamp(tracking.video_duration_seconds):"Awaiting tracking"],["Possession by team","Not calculated — team/player identity unavailable"],["Passes and completion","Not calculated — ball/player event linking unavailable"],["Shots and goals","Not calculated — event detection unavailable"],["Turnovers and clearances","Not calculated — event detection unavailable"],["Speed and distance","Not calculated — calibrated pitch scale unavailable"],["Formation and spacing","Not calculated — pitch calibration unavailable"]];
  const saveIncident=async()=>{setSaving(true);setVarMessage("");try{const res=await fetch(API+"/api/var/incidents",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({match_id:matchId,minute:stamp(time),incident_type:incidentType,description:notes.trim()||"Reviewed using this match's original video and synchronised 3D replay at "+stamp(time)+".",decision})});if(!res.ok)throw new Error((await res.json().catch(()=>({}))).detail||"Could not save VAR review.");const item=await res.json();setIncidents(old=>[item,...old]);setNotes("");setDecision("Pending review");setVarMessage("Saved against this match and timestamp.");}catch(e){setVarMessage(e instanceof Error?e.message:"Could not save review.");}finally{setSaving(false);}};
  return <div style={{display:"grid",gap:13,marginTop:16}}>
    <div style={{...panel,display:"flex",justifyContent:"space-between",gap:12,alignItems:"center",flexWrap:"wrap"}}>
      <div><div style={{fontSize:10,letterSpacing:1.8,color:"#b7f36b"}}>MATCH-LINKED REPLAY</div><b style={{fontSize:16}}>{homeTeam} vs {awayTeam} · 3D Reconstruction</b><div style={{fontSize:11,color:"#929b94",marginTop:4}}>Same match ID, original uploaded footage and video timestamp.</div></div>
      <div style={{display:"flex",gap:8,alignItems:"center"}}><span style={{fontSize:10,color:tracking?"#b7f36b":"#e3ad71"}}>{tracking?"TRACKING DATA LOADED":"WAITING FOR TRACKING"}</span><button style={button} onClick={()=>setRefreshToken(v=>v+1)}>Refresh 3D data</button></div>
    </div>
    {error&&<div role="alert" style={{...panel,color:"#ffb4a9"}}>{error}</div>}
    <div style={{display:"grid",gridTemplateColumns:"minmax(0,1fr)",gap:12,alignItems:"start"}}>
      <div style={{...panel,order:1}}>
        <div style={{display:"flex",justifyContent:"space-between",gap:8,flexWrap:"wrap",alignItems:"center",marginBottom:9}}><b style={{fontSize:12}}>ORIGINAL MATCH VIDEO · SEPARATE SOURCE</b><span style={{fontSize:10,color:"#929b94"}}>{testMode?"Test simulation active":"Source footage"}</span></div>
        <div style={{position:"relative",width:"100%",aspectRatio:"16/9",background:"#050706",borderRadius:9,overflow:"hidden"}}>
          {testMode?<div style={{width:"100%",height:"100%",display:"grid",placeItems:"center",color:"#dce4dc",textAlign:"center",padding:20}}><div><b style={{fontSize:18,color:"#b7f36b"}}>BCL TEST MATCH</b><div style={{fontSize:12,marginTop:8}}>Synthetic tracking simulation · not original match footage</div><div style={{fontSize:11,color:"#929b94",marginTop:5}}>Use the 3D replay to inspect the simulated movement.</div></div></div>:<video ref={videoRef} key={playbackUrl} src={playbackUrl} controls playsInline preload="metadata" onLoadedMetadata={e=>{setDuration(e.currentTarget.duration||duration);}} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onSeeked={e=>setTime(e.currentTarget.currentTime)} onTimeUpdate={e=>{if(!playing)setTime(e.currentTarget.currentTime);}} style={{width:"100%",height:"100%",objectFit:"contain",background:"#000",display:"block"}}/>}
          {overlayEnabled&&!testMode&&<div style={{position:"absolute",inset:"0 0 38px 0",pointerEvents:"none",fontFamily:"Arial,sans-serif",color:"#fff",textShadow:"0 1px 3px #000"}}>
            <div style={{position:"absolute",left:12,top:12,display:"flex",alignItems:"stretch",background:"rgba(5,9,8,.88)",border:"1px solid rgba(255,255,255,.3)",borderRadius:5,overflow:"hidden",boxShadow:"0 3px 14px #0008"}}>
              <div style={{padding:"8px 12px",background:"#b7f36b",color:"#10150d",fontSize:10,fontWeight:900,letterSpacing:1}}>BCL</div>
              <div style={{padding:"7px 12px",minWidth:74}}><div style={{fontSize:8,color:"#b7f36b",fontWeight:800}}>HOME</div><b style={{fontSize:16}}>{homeTeam}</b></div>
              <div style={{padding:"8px 8px",fontSize:13,fontWeight:900,alignSelf:"center"}}>—</div>
              <div style={{padding:"7px 12px",minWidth:74}}><div style={{fontSize:8,color:"#b7f36b",fontWeight:800}}>AWAY</div><b style={{fontSize:16}}>{awayTeam}</b></div>
              <div style={{padding:"8px 12px",background:"rgba(255,255,255,.1)",fontSize:13,fontWeight:900,alignSelf:"center",fontVariantNumeric:"tabular-nums"}}>{stamp(time)}</div>
            </div>
            <div style={{position:"absolute",right:12,top:12,width:150,padding:9,background:"rgba(5,9,8,.86)",border:"1px solid rgba(255,255,255,.28)",borderRadius:5}}>
              <div style={{fontSize:8,color:"#b7f36b",letterSpacing:1,fontWeight:900}}>BCL AI MATCH READ</div>
              <div style={{fontSize:11,marginTop:6,lineHeight:1.6}}>PLAYERS <b>{mapPlayers.length}</b><br/>BALL <b>{mapBall?"TRACKED":"NOT FOUND"}</b><br/>BALL SPEED <b>{ballRead?ballRead.speed.toFixed(0)+" px/s":"—"}</b></div>
              <div style={{fontSize:8,color:"#c2cbc3",marginTop:5}}>Visual estimates · not official match statistics</div>
            </div>
            {mapFrame&&mapFrame.detections.filter(d=>d.class==="player"||d.class==="ball").map(d=><div key={d.class+"-"+d.track_id} style={{position:"absolute",left:(d.bbox[0]/Math.max(1,mapFrame.width)*100)+"%",top:(d.bbox[1]/Math.max(1,mapFrame.height)*100)+"%",width:(Math.max(1,d.bbox[2]-d.bbox[0])/Math.max(1,mapFrame.width)*100)+"%",height:(Math.max(1,d.bbox[3]-d.bbox[1])/Math.max(1,mapFrame.height)*100)+"%",border:d.class==="ball"?"2px solid #ff9a43":"1px solid #b7f36b",borderRadius:d.class==="ball"?"50%":3,boxSizing:"border-box"}}>
              <span style={{position:"absolute",left:-1,top:-15,fontSize:8,lineHeight:"13px",padding:"0 3px",background:d.class==="ball"?"#ff9a43":"#b7f36b",color:"#10150d",fontWeight:900,borderRadius:2}}>{d.class==="ball"?"BALL":"P"+d.track_id}</span>
            </div>)}
            <div style={{position:"absolute",left:12,bottom:12,padding:"7px 10px",background:"rgba(5,9,8,.88)",borderLeft:"3px solid #b7f36b",borderRadius:3,fontSize:9,letterSpacing:.5}}>AI TRACKING {tracking?"ACTIVE":"AWAITING DATA"} · {tracking?.frames_analysed??0} FRAMES ANALYSED</div>
          </div>}
        </div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginTop:8,flexWrap:"wrap"}}><span style={{fontSize:10,color:"#929b94"}}>{testMode?"Synthetic simulation":"Original footage with synchronised graphics"}</span><button style={button} onClick={()=>setOverlayEnabled(v=>!v)}>{overlayEnabled?"Hide broadcast overlay":"Show broadcast overlay"}</button></div>
      </div>
      <div style={{...panel,order:2}}>
        <div style={{display:"flex",justifyContent:"space-between",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:9}}><b style={{fontSize:15}}>3D MATCH REPLAY · FULL PITCH</b><span style={{fontSize:10,color:"#929b94"}}>Synchronized view</span></div>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,flexWrap:"wrap",marginBottom:9}}><span style={{fontSize:10,color:"#ff9a43",fontWeight:900,letterSpacing:1}}>{ballTrackingLabel}</span><button style={button} onClick={()=>{const target=mountRef.current?.parentElement?.parentElement;if(target?.requestFullscreen)target.requestFullscreen();}}>Full screen</button></div>
        <div style={{position:"relative",width:"100%"}}><div ref={mountRef} style={{width:"100%",height:"min(78vh,900px)",minHeight:560,borderRadius:9,overflow:"hidden",background:"#090d0c",border:"1px solid #303a32"}}/><div style={{position:"absolute",left:10,bottom:10,maxWidth:205,background:"rgba(7,12,9,.92)",border:"1px solid #748277",borderRadius:9,padding:9,pointerEvents:"none",boxShadow:"0 5px 20px #0008"}}><div style={{fontSize:9,fontWeight:900,letterSpacing:1,color:"#b7f36b",marginBottom:5}}>AI MATCH READ · ESTIMATES</div><div style={{fontSize:10,color:"#e2e8e2",lineHeight:1.5}}>{ballRead?<>Ball speed: <b>{ballRead.speed.toFixed(0)} px/s</b><br/>Movement: <b>{ballRead.direction}</b><br/>{ballRead.closest?<>Nearest player: <b>#{ballRead.closest.id}</b></>: "Player proximity unavailable"}<br/><span style={{color:"#aab5ac"}}>Image-space estimates, not verified events.</span></>:"Waiting for consecutive ball observations."}</div></div><div style={{position:"absolute",right:10,top:10,width:142,height:222,background:"rgba(7,12,9,.9)",border:"1px solid #7b897e",borderRadius:9,padding:8,pointerEvents:"none",boxShadow:"0 5px 20px #0008"}}><div style={{fontSize:9,fontWeight:800,letterSpacing:1,color:"#dce4dc",marginBottom:6}}>POSITION MAP</div><div style={{position:"relative",height:184,background:"#294333",border:"1px solid #aebbb0",borderRadius:4,overflow:"hidden"}}><div style={{position:"absolute",left:"50%",top:0,bottom:0,borderLeft:"1px solid #aebbb0"}}/><div style={{position:"absolute",left:"50%",top:"50%",width:56,height:56,border:"1px solid #aebbb0",borderRadius:"50%",transform:"translate(-50%,-50%)"}}/>{mapPlayers.map(d=><span key={d.track_id} style={{position:"absolute",left:(Math.max(0,Math.min(1,d.center[0]/Math.max(1,mapFrame?.width||1)))*100)+"%",top:(Math.max(0,Math.min(1,d.center[1]/Math.max(1,mapFrame?.height||1)))*100)+"%",width:7,height:7,borderRadius:"50%",background:d.track_id%2===0?"#e7e9e8":"#8d9697",border:"1px solid #101512",transform:"translate(-50%,-50%)"}}/>)}{mapBall&&<span style={{position:"absolute",left:(mapBall.center[0]/Math.max(1,mapFrame?.width||1)*100)+"%",top:(mapBall.center[1]/Math.max(1,mapFrame?.height||1)*100)+"%",width:8,height:8,borderRadius:"50%",background:"#b7f36b",border:"1px solid #101512",transform:"translate(-50%,-50%)"}}/>}</div><div style={{fontSize:8,color:"#c4ccc5",marginTop:5}}>{mapPlayers.length} players · {mapBall?"Ball detected":"No ball detected"}</div></div></div>
        <div style={{display:"flex",gap:6,flexWrap:"wrap",marginTop:9}}>{["Broadcast side","Overhead full pitch"].map(p=><button key={p} onClick={()=>setPreset(p)} style={{...button,borderColor:cameraPreset===p?"#b7f36b":"#3a493d",color:cameraPreset===p?"#b7f36b":"#e9eee9"}}>{p}</button>)}<button style={button} onClick={()=>zoomCamera("in")}>Zoom +</button><button style={button} onClick={()=>zoomCamera("out")}>Zoom −</button><button style={button} onClick={startTestMatch}>Test match</button>{testMode&&<button style={button} onClick={()=>{setTestMode(false);setPlaying(false);setTracking(null);setRefreshToken(v=>v+1);}}>Exit test</button>}</div>
        <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginTop:9}}><button style={lime} onClick={()=>setPlaying(v=>!v)}>{playing?"Pause":"Play"}</button><button style={button} onClick={()=>seek(time-3)}>−3s</button><button style={button} onClick={()=>seek(time+3)}>+3s</button><label style={{fontSize:11,color:"#c4ccc5",display:"flex",gap:5,alignItems:"center"}}><input type="checkbox" checked={ballTrail} onChange={e=>setBallTrail(e.target.checked)}/> Ball trail</label></div>
        <input aria-label="Synchronized match timeline" type="range" min="0" max={Math.max(1,duration)} step=".04" value={Math.min(time,duration||1)} onChange={e=>seek(Number(e.target.value))} style={{width:"100%",marginTop:11,accentColor:"#b7f36b"}}/>
        <div style={{display:"flex",justifyContent:"space-between",fontSize:10,color:"#929b94"}}><span>{stamp(time)}</span><span>{stamp(duration)}</span></div>
      </div>
    </div>
    {tracking&&<div style={{...panel,display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:10}}>
      {[["Visual player detections",tracking.player_detection_count],["Ball detections",tracking.ball_detection_count],["Frames analysed",tracking.frames_analysed],["Sample interval",(tracking.sample_interval_seconds||0)+"s"]].map(([k,v])=><div key={String(k)}><div style={{fontSize:10,color:"#929b94"}}>{k}</div><b style={{fontSize:20}}>{v}</b></div>)}
      <div style={{gridColumn:"1/-1",fontSize:10,color:"#929b94"}}>Character positions and facing are estimated from anonymous image-space tracks. Limb cycles are animated for visualisation; they are not motion-captured actions. {tracking.ball_detection_count===0?"No ball detections exist for this match. A faint centre-field ball is only a placeholder, not a detected position.": "The ball position and trail use detected ball coordinates."} {tracking.frames_truncated?"Tracking reached its configured frame limit.":""}</div>
    </div>}
    <div style={panel}>
      <div style={{display:"flex",justifyContent:"space-between",gap:12,alignItems:"center",flexWrap:"wrap",marginBottom:10}}><div><b style={{fontSize:13,color:"#b7f36b"}}>FULL MATCH STATISTICS REPORT</b><div style={{fontSize:11,color:"#929b94",marginTop:4}}>Evidence-based summary from this match. Unavailable metrics are marked rather than invented.</div></div><span style={{fontSize:10,color:"#929b94"}}>{tracking?tracking.model:"No tracking data"}</span></div>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(220px,1fr))",gap:0}}>{reportRows.map(([label,value],i)=><div key={label} style={{padding:"11px 10px",borderTop:"1px solid #29322c",borderRight:i%2===0?"1px solid #29322c":"none"}}><div style={{fontSize:10,color:"#929b94",marginBottom:5}}>{label}</div><div style={{fontSize:12,fontWeight:700,color:value.startsWith("Not calculated")?"#e3ad71":"#e8eee8"}}>{value}</div></div>)}</div>
      <div style={{fontSize:10,color:"#929b94",marginTop:10}}>The inset shows detections at the selected replay timestamp. It updates only as the video timeline moves between analysed frames; it does not fabricate a live-score animation.</div>
    </div>
    <div style={panel}>
      <div style={{display:"flex",justifyContent:"space-between",gap:10,alignItems:"center",flexWrap:"wrap"}}><div><b style={{fontSize:13,color:"#b7f36b"}}>VAR REVIEW · THIS MATCH ONLY</b><div style={{fontSize:11,color:"#929b94",marginTop:4}}>The review is saved with this match ID and the current synchronized video timestamp.</div></div><button style={button} onClick={()=>setVarOpen(v=>!v)}>{varOpen?"Close VAR":"Open VAR review"}</button></div>
      {varOpen&&<div style={{display:"grid",gap:9,marginTop:12}}>
        <div style={{fontSize:11,color:"#e4e9e4"}}>Review time: <b>{stamp(time)}</b> · <button style={button} onClick={()=>seek(time)}>Go to selected frame</button></div>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(160px,1fr))",gap:8}}>
          <select value={incidentType} onChange={e=>setIncidentType(e.target.value)} style={{background:"#0b0f0c",color:"#eee",border:"1px solid #303a32",borderRadius:7,padding:9}}>{["Goal-line check","Possible foul","Penalty check","Handball check","Offside check","Red-card review","Other incident"].map(x=><option key={x}>{x}</option>)}</select>
          <select value={decision} onChange={e=>setDecision(e.target.value)} style={{background:"#0b0f0c",color:"#eee",border:"1px solid #303a32",borderRadius:7,padding:9}}>{["Pending review","Goal — whole ball crossed","No goal — ball did not cross","Inconclusive — angle insufficient","Decision stands","Decision overturned"].map(x=><option key={x}>{x}</option>)}</select>
        </div>
        <textarea value={notes} onChange={e=>setNotes(e.target.value)} rows={2} placeholder="Review notes and what can be seen in this footage…" style={{background:"#0b0f0c",color:"#eee",border:"1px solid #303a32",borderRadius:7,padding:10,resize:"vertical"}}/>
        <button disabled={saving} style={lime} onClick={saveIncident}>{saving?"Saving…":"Save review at "+stamp(time)}</button>
        {varMessage&&<div style={{fontSize:11,color:varMessage.startsWith("Saved")?"#b7f36b":"#ffb4a9"}}>{varMessage}</div>}
        <div style={{display:"grid",gap:7}}>{incidents.map(i=><div key={i.id} style={{borderTop:"1px solid #252c27",paddingTop:9,display:"grid",gridTemplateColumns:"52px minmax(0,1fr)",gap:8,fontSize:11}}><b style={{color:"#b7f36b"}}>{i.minute}</b><div><b>{i.incident_type}</b><div style={{color:"#929b94",marginTop:3}}>{i.decision} · {i.description}</div><button style={{...button,marginTop:6}} onClick={()=>{const parts=i.minute.split(":").map(Number);seek((parts[0]||0)*60+(parts[1]||0));}}>Open this incident</button></div></div>)}</div>
      </div>}
    </div>
  </div>;
}
