"use client";

import { useEffect, useState } from "react";
import { Activity, BarChart3, CalendarDays, CircleDot, Film, LayoutDashboard, Loader2, ShieldCheck, UploadCloud, Users } from "lucide-react";

type Match = { id: string; title: string; home_team: string; away_team: string; played_at: string | null; status: string; created_at: string };
const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export default function Home() {
  const [matches, setMatches] = useState<Match[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [title, setTitle] = useState("");
  const [home, setHome] = useState("");
  const [away, setAway] = useState("");
  const [video, setVideo] = useState<File | null>(null);

  async function refresh() {
    try {
      const res = await fetch(`${API}/api/matches`);
      if (!res.ok) throw new Error(await res.text());
      setMatches(await res.json()); setError("");
    } catch { setError("API not connected yet. Configure NEXT_PUBLIC_API_URL and backend environment variables."); }
    finally { setLoading(false); }
  }
  useEffect(() => { refresh(); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!video) return setError("Choose a match video first.");
    setUploading(true); setError("");
    const form = new FormData();
    form.append("title", title); form.append("home_team", home); form.append("away_team", away); form.append("video", video);
    try {
      const res = await fetch(`${API}/api/matches/upload`, { method: "POST", body: form });
      if (!res.ok) throw new Error((await res.json()).detail || "Upload failed");
      setTitle(""); setHome(""); setAway(""); setVideo(null);
      const input = document.getElementById("video") as HTMLInputElement; if (input) input.value = "";
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "Upload failed"); }
    finally { setUploading(false); }
  }

  return <main style={{display:"grid",gridTemplateColumns:"230px 1fr",minHeight:"100vh"}}>
    <aside style={{borderRight:"1px solid #222923",padding:"28px 18px",background:"#0d100e"}}>
      <div style={{fontWeight:900,fontSize:19,letterSpacing:2}}>BCL <span className="accent">ANALYTICS</span></div>
      <div className="muted" style={{fontSize:10,letterSpacing:2,marginTop:7}}>FOOTBALL INTELLIGENCE</div>
      <nav style={{display:"grid",gap:8,marginTop:48}}>
        {[["Overview",LayoutDashboard],["Matches",Film],["Teams",Users],["Players",Activity],["Analysis",BarChart3]].map(([label,Icon]: any,i)=><div key={label} style={{padding:"12px 13px",borderRadius:9,background:i===0?"#1a2418":"transparent",color:i===0?"#b7f36b":"#9ba49d",display:"flex",gap:12,alignItems:"center",fontSize:14}}><Icon size={17}/>{label}</div>)}
      </nav>
      <div style={{position:"absolute",bottom:25,left:20,fontSize:11}} className="muted"><ShieldCheck size={14} style={{verticalAlign:"middle",marginRight:7}}/>BCL LEAGUE WORKSPACE</div>
    </aside>
    <section style={{padding:"34px 4vw",maxWidth:1500,width:"100%",margin:"0 auto"}}>
      <header style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:34}}>
        <div><div className="muted" style={{fontSize:12,letterSpacing:2}}>BCL / PERFORMANCE CENTRE</div><h1 style={{fontSize:30,margin:"9px 0 0",fontWeight:750}}>Overview</h1></div>
        <div className="panel" style={{padding:"10px 14px",fontSize:12}}><span className="accent">●</span> LEAGUE WORKSPACE</div>
      </header>
      <div style={{display:"grid",gridTemplateColumns:"repeat(3,minmax(0,1fr))",gap:14,marginBottom:25}}>
        {[[CalendarDays,"MATCHES",String(matches.length),"Uploaded fixtures"],[CircleDot,"PROCESSING","0","CV jobs running"],[BarChart3,"PLAYER DATA","—","Awaiting validated tracking"]].map(([Icon,label,value,sub]:any)=><div className="panel" key={label} style={{padding:20}}><div className="muted" style={{fontSize:11,letterSpacing:1.5}}><Icon size={15} style={{verticalAlign:"middle",marginRight:8}}/>{label}</div><div style={{fontSize:29,fontWeight:750,margin:"17px 0 5px"}}>{value}</div><div className="muted" style={{fontSize:12}}>{sub}</div></div>)}
      </div>
      <div style={{display:"grid",gridTemplateColumns:"minmax(0,1.25fr) minmax(300px,.75fr)",gap:16,alignItems:"start"}}>
        <div className="panel" style={{padding:22}}>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}><h2 style={{fontSize:17,margin:0}}>Recent matches</h2><span className="muted" style={{fontSize:11}}>LATEST UPLOADS</span></div>
          {loading?<div className="muted">Loading matches…</div>:matches.length===0?<div style={{padding:"36px 10px",textAlign:"center"}}><Film size={28} className="muted"/><p style={{marginBottom:5}}>No matches uploaded yet</p><span className="muted" style={{fontSize:12}}>Upload your first BCL fixture to get started.</span></div>:matches.map(m=><div key={m.id} style={{borderTop:"1px solid #252c27",padding:"15px 0",display:"flex",justifyContent:"space-between",gap:12}}><div><div style={{fontWeight:650}}>{m.home_team} <span className="muted">vs</span> {m.away_team}</div><div className="muted" style={{fontSize:11,marginTop:6}}>{m.title} · {new Date(m.created_at).toLocaleDateString()}</div></div><span className="accent" style={{fontSize:11,alignSelf:"center"}}>{m.status.toUpperCase()}</span></div>)}
        </div>
        <form className="panel" onSubmit={submit} style={{padding:22,display:"grid",gap:12}}>
          <div><h2 style={{fontSize:17,margin:"0 0 5px"}}>Upload match footage</h2><p className="muted" style={{fontSize:12,margin:0}}>Securely store a fixture for analysis.</p></div>
          {[[title,setTitle,"Match title"],[home,setHome,"Home team"],[away,setAway,"Away team"]].map(([v,set,placeholder]:any)=><input key={placeholder} required value={v} onChange={e=>set(e.target.value)} placeholder={placeholder} style={field}/>)}
          <label htmlFor="video" style={{border:"1px dashed #465342",borderRadius:10,padding:18,textAlign:"center",cursor:"pointer",fontSize:12,color:"#b7f36b"}}><UploadCloud size={22} style={{display:"block",margin:"0 auto 8px"}}/>{video ? video.name : "Choose MP4 / MOV / M4V / AVI"}<input id="video" type="file" accept="video/mp4,video/quicktime,video/x-msvideo,.m4v" required onChange={e=>setVideo(e.target.files?.[0]||null)} style={{display:"none"}}/></label>
          <button disabled={uploading} style={{background:"#b7f36b",color:"#10150d",border:0,borderRadius:9,padding:13,fontWeight:750,cursor:"pointer"}}>{uploading?<><Loader2 size={15} className="spin"/> Uploading…</>:"Upload match"}</button>
          {error&&<p style={{color:"#ff9b8e",fontSize:12,margin:0}}>{error}</p>}
        </form>
      </div>
      <div className="panel" style={{padding:18,marginTop:16,display:"flex",gap:12,alignItems:"center"}}><ShieldCheck className="accent" size={19}/><div><div style={{fontSize:13,fontWeight:650}}>Analysis integrity</div><div className="muted" style={{fontSize:11,marginTop:4}}>Tracking and performance figures will only appear after real video processing and validation. No sample or invented statistics are shown.</div></div></div>
    </section>
  </main>;
}
const field: React.CSSProperties = {background:"#0b0f0c",border:"1px solid #2b342d",borderRadius:8,padding:"12px 13px",color:"#f4f5f2",outline:"none",width:"100%",fontSize:12};
