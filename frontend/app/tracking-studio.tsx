"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const API = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
type Match = { id:string; title:string; home_team:string; away_team:string };
type Detection = { class:"player"|"ball"; track_id:number; bbox:number[]; center:number[]; confidence:number; method?:string };
type Frame = { t:number; width:number; height:number; detections:Detection[] };
type Tracking = { frames:Frame[]; frames_analysed:number; sample_interval_seconds:number; video_duration_seconds:number; frames_truncated:boolean; ball_detection_count:number; player_detection_count:number; model:string; coordinate_space:string; detection_methods?:Record<string,number>; roblox_mode?:boolean };

const panel:React.CSSProperties={background:"#111512",border:"1px solid #252c27",borderRadius:14,padding:16};
const btn:React.CSSProperties={background:"#202922",border:"1px solid #3a493d",color:"#e9eee9",borderRadius:8,padding:"8px 11px",fontSize:12,cursor:"pointer"};
const accent:React.CSSProperties={background:"#b7f36b",color:"#10150d",border:0,borderRadius:8,padding:"9px 12px",fontWeight:800,fontSize:12,cursor:"pointer"};

export default function TrackingStudio(){
 const [matches,setMatches]=useState<Match[]>([]);
 const [matchId,setMatchId]=useState("");
 const [tracking,setTracking]=useState<Tracking|null>(null);
 const [videoUrl,setVideoUrl]=useState("");
 const [time,setTime]=useState(0);
 const [playing,setPlaying]=useState(false);
 const [showBallTrail,setShowBallTrail]=useState(false);\n const [var3d,setVar3d]=useState(false);\n const [varDecision,setVarDecision]=useState("Pending review");\n const [varSave,setVarSave]=useState("");
 const [camera,setCamera]=useState("Tactical");
 const [yaw,setYaw]=useState(0);
 const [zoom,setZoom]=useState(1);
 const [error,setError]=useState("");
 const [loading,setLoading]=useState(false);
 const videoRef=useRef<HTMLVideoElement|null>(null);
 const canvasRef=useRef<HTMLCanvasElement|null>(null);

 useEffect(()=>{if(!API)return;fetch(API+"/api/matches").then(r=>{if(!r.ok)throw Error("Could not load matches");return r.json()}).then((items:Match[])=>{setMatches(items);if(items[0])setMatchId(items[0].id)}).catch(e=>setError(e.message));},[]);
 useEffect(()=>{if(!matchId||!API)return;let cancelled=false;setLoading(true);setTracking(null);setVideoUrl("");setError("");Promise.all([
 fetch(API+"/api/matches/"+encodeURIComponent(matchId)+"/tracking").then(async r=>{if(!r.ok)throw Error("Tracking is not ready. Open Matches, run AI tracking, then return here.");return r.json()}),
 fetch(API+"/api/matches/"+encodeURIComponent(matchId)+"/playback").then(async r=>{if(!r.ok)throw Error("Could not prepare video playback");return r.json()})
 ]).then(([data,playback])=>{if(cancelled)return;setTracking(data);setVideoUrl(playback.url);setTime(0)}).catch(e=>{if(!cancelled)setError(e.message)}).finally(()=>{if(!cancelled)setLoading(false)});return()=>{cancelled=true}},[matchId]);
 const frames=tracking?.frames||[];
 const currentIndex=useMemo(()=>frames.length?Math.min(frames.length-1,frames.findIndex(f=>f.t>=time)===-1?frames.length-1:Math.max(0,frames.findIndex(f=>f.t>=time))):0,[frames,time]);
 const frame=frames[currentIndex];
 const ball=frame?.detections.find(d=>d.class==="ball");
 const players=frame?.detections.filter(d=>d.class==="player")||[];
 const ballTrail=useMemo(()=>frames.slice(0,currentIndex+1).flatMap(f=>f.detections.filter(d=>d.class==="ball").map(d=>({t:f.t,x:d.center[0]/f.width*100,y:d.center[1]/f.height*100}))).slice(-80),[frames,currentIndex]);
 const duration=tracking?.video_duration_seconds||0;
 const maxTime=duration||1;
 const seek=(next:number)=>{const t=Math.max(0,Math.min(maxTime,next));setTime(t);if(videoRef.current)videoRef.current.currentTime=t};
 const handleKey=useCallback((e:KeyboardEvent)=>{const tag=(e.target as HTMLElement|null)?.tagName;if(["INPUT","TEXTAREA","SELECT"].includes(tag||""))return;if(e.code==="Space"){e.preventDefault();setPlaying(v=>!v)}else if(e.key.toLowerCase()==="j"){e.preventDefault();seek(time-3)}else if(e.key.toLowerCase()==="l"){e.preventDefault();seek(time+3)}else if(e.key==="ArrowLeft"){e.preventDefault();seek(time-(tracking?.sample_interval_seconds||.1))}else if(e.key==="ArrowRight"){e.preventDefault();seek(time+(tracking?.sample_interval_seconds||.1))}else if(e.key.toLowerCase()==="r"){setYaw(0);setZoom(1)}},[time,tracking]);
 useEffect(()=>{window.addEventListener("keydown",handleKey);return()=>window.removeEventListener("keydown",handleKey)},[handleKey]);
 useEffect(()=>{if(!playing)return;const id=window.setInterval(()=>seek(time+0.1),100);return()=>window.clearInterval(id)},[playing,time]);
 useEffect(()=>{const v=videoRef.current;if(!v)return;if(playing){v.play().catch(()=>setPlaying(false))}else v.pause()},[playing,videoUrl]);
 useEffect(()=>{const v=videoRef.current;if(v&&Math.abs(v.currentTime-time)>0.35)v.currentTime=time},[time]);
 useEffect(()=>{const c=canvasRef.current;if(!c)return;const ctx=c.getContext("2d");if(!ctx)return;const w=c.width,h=c.height;ctx.clearRect(0,0,w,h);if(!showBallTrail||ballTrail.length<2)return;ctx.beginPath();ballTrail.forEach((p,i)=>{const x=p.x/100*w,y=p.y/100*h;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y)});ctx.strokeStyle="#f5f6ef";ctx.lineWidth=3;ctx.shadowColor="#fff";ctx.shadowBlur=9;ctx.stroke();ctx.shadowBlur=0;ballTrail.forEach((p,i)=>{if(i%4===0){ctx.beginPath();ctx.arc(p.x/100*w,p.y/100*h,2.5,0,Math.PI*2);ctx.fillStyle="#fff";ctx.fill()}})},[showBallTrail,ballTrail]);
 const format=(s:number)=>Math.floor(s/60)+":"+String(Math.floor(s%60)).padStart(2,"0");
 const selected=matches.find(m=>m.id===matchId);
 const transform=camera==="Broadcast"?"perspective(850px) rotateX(48deg) rotateZ("+yaw+"deg) scale("+zoom+")":camera==="Touchline"?"perspective(850px) rotateX(58deg) rotateZ("+(yaw+90)+"deg) scale("+zoom+")":"perspective(1100px) rotateX(8deg) rotateZ("+yaw+"deg) scale("+zoom+")";
 return <section style={{display:"grid",gap:14}}><style>{`@keyframes robloxIdle {0%,100%{transform:translate(-50%,-50%) translateY(0)}50%{transform:translate(-50%,-50%) translateY(-2px)}}`}</style>
  <div style={panel}>
   <div style={{display:"flex",justifyContent:"space-between",gap:12,flexWrap:"wrap",alignItems:"center"}}>
    <div><div style={{fontSize:10,letterSpacing:2,color:"#b7f36b"}}>BCL / LIVE DATA RECONSTRUCTION</div><h2 style={{fontSize:20,margin:"5px 0"}}>3D Match Studio</h2><div style={{color:"#929b94",fontSize:11}}>Tracked positions from the selected match · anonymous IDs until player mapping is added</div></div>
    <select value={matchId} onChange={e=>setMatchId(e.target.value)} style={{background:"#0b0f0c",color:"#f4f5f2",border:"1px solid #354039",borderRadius:8,padding:10,minWidth:230}}>{matches.map(m=><option key={m.id} value={m.id}>{m.home_team} vs {m.away_team}</option>)}</select>
   </div>
  </div>
  <div style={{display:"grid",gridTemplateColumns:"minmax(0,1.7fr) minmax(220px,.7fr)",gap:14,alignItems:"start"}}>
   <div style={{...panel,overflow:"hidden"}}>
    <div style={{display:"flex",justifyContent:"space-between",gap:8,alignItems:"center",flexWrap:"wrap",marginBottom:12}}>
     <b style={{fontSize:12,letterSpacing:1}}>TACTICAL RECONSTRUCTION</b>
     <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{["Tactical","Broadcast","Touchline"].map(c=><button key={c} onClick={()=>setCamera(c)} style={{...btn,borderColor:camera===c?"#b7f36b":"#3a493d",color:camera===c?"#b7f36b":"#e9eee9"}}>{c}</button>)}</div>
    </div>
    <div style={{height:440,background:"radial-gradient(ellipse at center,#26382d,#090d0a 75%)",borderRadius:10,display:"grid",placeItems:"center",overflow:"hidden",perspective:1100}}>
     <div style={{width:"86%",height:"78%",position:"relative",transform,transition:"transform .2s",transformOrigin:"center",border:"2px solid #d5ded4",background:"repeating-linear-gradient(90deg,#245536 0,#245536 12.5%,#2b613d 12.5%,#2b613d 25%)",boxShadow:"0 25px 50px #000b"}}>
      <div style={{position:"absolute",inset:"0 50%",borderLeft:"2px solid #e1e9df"}}/><div style={{position:"absolute",width:"19%",aspectRatio:"1",border:"2px solid #e1e9df",borderRadius:"50%",left:"40.5%",top:"35%"}}/>
      <div style={{position:"absolute",left:0,top:"25%",width:"16%",height:"50%",border:"2px solid #e1e9df"}}/><div style={{position:"absolute",right:0,top:"25%",width:"16%",height:"50%",border:"2px solid #e1e9df"}}/>
      <div style={{position:"absolute",left:"-2%",top:"42%",width:"2%",height:"16%",border:"2px solid #e1e9df"}}/><div style={{position:"absolute",right:"-2%",top:"42%",width:"2%",height:"16%",border:"2px solid #e1e9df"}}/>
      {players.map((d,i)=>{const x=d.center[0]/(frame?.width||1)*100,y=d.center[1]/(frame?.height||1)*100;const shirt=i%2?"#aeb5b8":"#555d62";return <div key={d.track_id} title={"Roblox visual track "+d.track_id+" · "+d.method+" · confidence "+d.confidence} style={{position:"absolute",left:x+"%",top:y+"%",width:30,height:54,transform:"translate(-50%,-50%)",animation:"robloxIdle 1.4s ease-in-out infinite",display:"flex",flexDirection:"column",alignItems:"center",filter:"drop-shadow(0 4px 3px #0009)"}}><div style={{width:15,height:15,borderRadius:3,background:"#b7b9b7",border:"1px solid #e2e2dc"}}/><div style={{position:"relative",width:23,height:21,background:shirt,border:"1px solid #e3e5e2",borderRadius:3,marginTop:1,display:"grid",placeItems:"center",color:"#fff",fontSize:8,fontWeight:900}}>{d.track_id}<span style={{position:"absolute",left:-6,top:2,width:6,height:17,background:shirt,borderRadius:2}}/><span style={{position:"absolute",right:-6,top:2,width:6,height:17,background:shirt,borderRadius:2}}/></div><div style={{display:"flex",gap:3}}><span style={{width:8,height:15,background:"#34393d",borderRadius:2}}/><span style={{width:8,height:15,background:"#34393d",borderRadius:2}}/></div></div>})}
      {showBallTrail&&<canvas ref={canvasRef} width={900} height={500} style={{position:"absolute",inset:0,width:"100%",height:"100%",pointerEvents:"none"}}/>}
      {ball&&<div title={"Detected ball · track "+ball.track_id} style={{position:"absolute",left:(ball.center[0]/(frame?.width||1)*100)+"%",top:(ball.center[1]/(frame?.height||1)*100)+"%",transform:"translate(-50%,-50%)",width:19,height:19,borderRadius:"50%",background:"radial-gradient(circle at 30% 25%,#fff,#c7cbd0 55%,#555b60)",border:"2px solid #fff",boxShadow:"0 0 15px #fff"}}/>}
     </div>
    </div>
    <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap",marginTop:12}}>
     <button style={btn} onClick={()=>seek(0)}>Start</button><button style={accent} onClick={()=>setPlaying(v=>!v)}>{playing?"Pause":"Play"}</button><button style={btn} onClick={()=>seek(time-3)}>J · −3s</button><button style={btn} onClick={()=>seek(time+3)}>L · +3s</button>
     <label style={{fontSize:11,color:"#c3ccc4",display:"flex",alignItems:"center",gap:7}}><input type="checkbox" checked={showBallTrail} onChange={e=>setShowBallTrail(e.target.checked)}/> Show ball-follow line</label><label style={{fontSize:11,color:"#c3ccc4",display:"flex",alignItems:"center",gap:7}}><input type="checkbox" checked={var3d} onChange={e=>setVar3d(e.target.checked)}/> 3D goal-line VAR</label>
    </div>
    <div style={{display:"flex",gap:10,alignItems:"center",marginTop:12}}><span style={{fontSize:11,color:"#b7f36b",fontVariantNumeric:"tabular-nums"}}>{format(time)}</span><input aria-label="Match timeline" type="range" min="0" max={maxTime} step=".05" value={Math.min(time,maxTime)} onChange={e=>seek(Number(e.target.value))} style={{flex:1,accentColor:"#b7f36b"}}/><span style={{fontSize:11,color:"#929b94"}}>{format(maxTime)}</span></div>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(130px,1fr))",gap:8,marginTop:13}}>
     <label style={{fontSize:10,color:"#929b94"}}>CAMERA ROTATION<input type="range" min="-35" max="35" value={yaw} onChange={e=>setYaw(Number(e.target.value))} style={{display:"block",width:"100%"}}/></label>
     <label style={{fontSize:10,color:"#929b94"}}>ZOOM<input type="range" min=".75" max="1.4" step=".05" value={zoom} onChange={e=>setZoom(Number(e.target.value))} style={{display:"block",width:"100%"}}/></label>
     <button style={btn} onClick={()=>{setYaw(0);setZoom(1)}}>Reset camera · R</button>
    </div>
    {videoUrl&&<details style={{marginTop:12}}><summary style={{fontSize:11,color:"#b7f36b",cursor:"pointer"}}>Open original match footage</summary><video ref={videoRef} src={videoUrl} controls playsInline style={{width:"100%",marginTop:8,borderRadius:8,background:"#000"}} onTimeUpdate={e=>{if(playing)setTime(e.currentTarget.currentTime)}}/></details>}
   </div>
    <div style={{display:"grid",gap:12}}>{var3d&&<div style={panel}><b style={{fontSize:11,letterSpacing:1,color:"#b7f36b"}}>3D GOAL-LINE VAR REVIEW</b><p style={{fontSize:11,color:"#929b94"}}>Freeze the selected timestamp and compare the ball with the goal-line overlay. This simulated view cannot prove the whole ball crossed without calibrated camera geometry.</p><div style={{height:110,background:"linear-gradient(90deg,#26382d,#15221a)",border:"1px solid #718276",position:"relative",borderRadius:8,overflow:"hidden"}}><div style={{position:"absolute",right:"22%",top:0,bottom:0,borderLeft:"3px solid #fff"}}/><div style={{position:"absolute",right:"22%",top:"25%",width:"18%",height:"50%",border:"2px solid #fff"}}/><div style={{position:"absolute",right:"30%",top:"42%",width:20,height:20,borderRadius:"50%",background:"radial-gradient(circle at 30% 25%,white,#8d969d)",border:"2px solid #fff"}}/><span style={{position:"absolute",left:8,bottom:7,fontSize:9,color:"#fff"}}>GOAL-LINE REVIEW · {format(time)}</span></div><select value={varDecision} onChange={e=>setVarDecision(e.target.value)} style={{...btn,width:"100%",marginTop:9,background:"#0b0f0c"}}><option>Pending review</option><option>Goal — whole ball crossed</option><option>No goal — ball did not cross</option><option>Inconclusive — angle insufficient</option></select><button style={{...accent,width:"100%",marginTop:9}} onClick={async()=>{setVarSave("Saving VAR review…");try{const response=await fetch(API+"/api/var/incidents",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({match_id:matchId,minute:format(time),incident_type:"Goal-line review",description:"3D goal-line review at "+format(time)+". Video angle must be checked by a human reviewer.",decision:varDecision})});if(!response.ok)throw new Error("Could not save VAR review");setVarSave("Saved to VAR incident log.")}catch(e){setVarSave(e instanceof Error?e.message:"Could not save VAR review.")}}}>Save VAR decision</button><div style={{fontSize:10,color:"#929b94",marginTop:8}}>{varSave||"Manual review aid only. The overlay is not calibrated goal-line technology."}</div></div>}
    <div style={panel}><b style={{fontSize:11,letterSpacing:1,color:"#b7f36b"}}>FRAME INSPECTOR</b>{loading?<p style={{fontSize:12,color:"#929b94"}}>Loading match tracking…</p>:error?<p style={{fontSize:12,color:"#ffb4a9"}}>{error}</p>:<><div style={{fontSize:27,fontWeight:800,marginTop:12}}>{players.length}</div><div style={{fontSize:11,color:"#929b94"}}>Players detected in this frame</div><div style={{borderTop:"1px solid #252c27",marginTop:12,paddingTop:12,fontSize:12}}>Ball: <b style={{color:ball?"#b7f36b":"#e3ad71"}}>{ball?"Detected":"Not detected in this frame"}</b></div><div style={{fontSize:11,color:"#929b94",marginTop:8}}>Frame {frames.length?currentIndex+1:0} / {frames.length}</div></>}</div>
    <div style={panel}><b style={{fontSize:11,letterSpacing:1,color:"#b7f36b"}}>TRACKING SUMMARY</b>{tracking?<>{[["Player detections",tracking.player_detection_count],["Ball detections",tracking.ball_detection_count],["Frames analysed",tracking.frames_analysed],["Sampling interval",tracking.sample_interval_seconds+"s"]].map(([k,v])=><div key={String(k)} style={{display:"flex",justifyContent:"space-between",gap:8,borderTop:"1px solid #252c27",padding:"10px 0",fontSize:11}}><span style={{color:"#929b94"}}>{k}</span><b>{v}</b></div>)}</>:<p style={{fontSize:12,color:"#929b94"}}>No tracking data loaded.</p>}</div>
    <div style={panel}><b style={{fontSize:11,letterSpacing:1,color:"#b7f36b"}}>CONTROLS</b><p style={{fontSize:11,color:"#929b94",lineHeight:1.8,marginBottom:0}}>Space: play / pause<br/>J / L: back / forward 3 seconds<br/>← / →: previous / next sample<br/>R: reset camera<br/>Drag the sliders to rotate and zoom.</p></div>
   </div>
  </div>
  {tracking&&<div style={{...panel,fontSize:11,color:"#929b94"}}>Source: {tracking.model}. Roblox avatar and ball shape/motion detections are heuristic and can include false positives. Positions are image-space detections mapped onto a pitch-shaped display, not calibrated real-world coordinates. {tracking.frames_truncated?"The frame processing limit was reached.":"All sampled frames in this processed clip are available."} {tracking.ball_detection_count===0?"No ball detections were recorded, so the ball-follow line is enabled as a control but has no real path to draw yet.": "The line uses only detected ball centres from analysed frames."}</div>}
 </section>;
}
