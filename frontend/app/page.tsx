"use client";

import { FormEvent, useEffect, useState } from "react";
import TrackingStudio from "./tracking-studio";
import MatchReplay from "./match-replay";
import { Activity, AlertTriangle, BarChart3, CalendarDays, Camera, Film, LayoutDashboard, Loader2, RefreshCw, ShieldCheck, UploadCloud, Users, UserRound, Video } from "lucide-react";

type Section = "Overview" | "Matches" | "Teams" | "Players" | "Analysis";
type Match = { id: string; title: string; home_team: string; away_team: string; played_at: string | null; status: string; created_at: string };
type Team = { id: string; name: string; short_name: string | null; created_at: string };
type Player = { id: string; name: string; team_id: string | null; position: string | null; shirt_number: number | null; created_at: string };
type Capabilities = { video_upload: boolean; private_storage: boolean; computer_vision_worker: boolean; player_tracking: string; ball_tracking: string; event_detection: string; note: string };
type Playback = { url: string; expires_in: number };
type VideoAnalysis = { match_id: string; status: string; stage: string; metadata: null | { filename: string; duration_seconds: number; duration_label: string; width: number; height: number; frame_rate: string; video_codec: string; audio_present: boolean; container: string; file_size_bytes: number }; frames: {url:string}[]; tracking: null | { model:string; frames_analysed:number; player_detection_count:number; ball_detection_count:number; visual_player_track_count:number; visual_ball_track_count:number; coordinate_space:string; frames_truncated:boolean }; error: string | null };

const API = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const navItems: { label: Section; icon: typeof LayoutDashboard }[] = [
  { label: "Overview", icon: LayoutDashboard }, { label: "Matches", icon: Film },
  { label: "Teams", icon: Users }, { label: "Players", icon: Activity }, { label: "Analysis", icon: BarChart3 },
];
const field: React.CSSProperties = { background: "#0b0f0c", border: "1px solid #2b342d", borderRadius: 8, padding: "12px 13px", color: "#f4f5f2", outline: "none", width: "100%", fontSize: 13 };
const panel: React.CSSProperties = { background: "#111512", border: "1px solid #252c27", borderRadius: 14, padding: 20 };
const button: React.CSSProperties = { background: "#b7f36b", color: "#10150d", border: 0, borderRadius: 9, padding: "11px 14px", fontWeight: 750, cursor: "pointer" };

export default function Home() {
  const [section, setSection] = useState<Section>("Overview");
  const [matches, setMatches] = useState<Match[]>([]);
  const [selectedMatch, setSelectedMatch] = useState<Match | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState("");
  const [playbackLoading, setPlaybackLoading] = useState(false);
  const [videoAnalysis, setVideoAnalysis] = useState<VideoAnalysis | null>(null);
  const [analysisStarting, setAnalysisStarting] = useState(false);
  const [teams, setTeams] = useState<Team[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [uploading, setUploading] = useState(false);
  const [title, setTitle] = useState("");
  const [home, setHome] = useState("");
  const [away, setAway] = useState("");
  const [video, setVideo] = useState<File | null>(null);
  const [teamName, setTeamName] = useState("");
  const [teamShort, setTeamShort] = useState("");
  const [playerName, setPlayerName] = useState("");
  const [playerTeam, setPlayerTeam] = useState("");
  const [playerPosition, setPlayerPosition] = useState("");
  const [playerNumber, setPlayerNumber] = useState("");

  async function api(path: string, init?: RequestInit) {
    if (!API) throw new Error("The backend URL has not been configured. Add NEXT_PUBLIC_API_URL to the BCL frontend service in Railway.");
    const response = await fetch(`${API}${path}`, init);
    if (!response.ok) {
      let message = "Request failed.";
      try { const data = await response.json(); message = data.detail || message; }
      catch { message = await response.text() || message; }
      throw new Error(message);
    }
    return response.status === 204 ? null : response.json();
  }

  async function refreshAll() {
    setLoading(true); setError("");
    if (!API) { setError("Backend not connected. Configure NEXT_PUBLIC_API_URL in Railway."); setLoading(false); return; }
    const results = await Promise.allSettled([api("/api/matches"), api("/api/teams"), api("/api/players"), api("/api/analysis/capabilities")]);
    if (results[0].status === "fulfilled") setMatches(results[0].value);
    if (results[1].status === "fulfilled") setTeams(results[1].value);
    if (results[2].status === "fulfilled") setPlayers(results[2].value);
    if (results[3].status === "fulfilled") setCapabilities(results[3].value);
    const failed = results.find(r => r.status === "rejected");
    if (failed?.status === "rejected") setError(failed.reason instanceof Error ? failed.reason.message : "Could not connect to the API.");
    setLoading(false);
  }
  useEffect(() => { refreshAll(); }, []);

  async function openMatchReview(match: Match) {
    setSelectedMatch(match); setPlaybackUrl(""); setVideoAnalysis(null); setPlaybackLoading(true); setError(""); setNotice("");
    try {
      const [playback, analysis] = await Promise.all([
        api(`/api/matches/${encodeURIComponent(match.id)}/playback`) as Promise<Playback>,
        api(`/api/matches/${encodeURIComponent(match.id)}/analysis`) as Promise<VideoAnalysis>,
      ]);
      setPlaybackUrl(playback.url);
      if (analysis.status !== "not_started") setVideoAnalysis(analysis);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this match.");
    } finally { setPlaybackLoading(false); }
  }

  useEffect(() => {
    if (!selectedMatch || !videoAnalysis || !["queued", "processing"].includes(videoAnalysis.status)) return;
    const timer = window.setTimeout(async () => {
      try { const latest = await api(`/api/matches/${encodeURIComponent(selectedMatch.id)}/analysis`) as VideoAnalysis; setVideoAnalysis(latest); }
      catch (err) { setError(err instanceof Error ? err.message : "Could not refresh video inspection."); }
    }, 3000);
    return () => window.clearTimeout(timer);
  }, [selectedMatch, videoAnalysis]);
  async function startVideoInspection() {
    if (!selectedMatch) return;
    setAnalysisStarting(true); setError("");
    try {
      await api(`/api/matches/${encodeURIComponent(selectedMatch.id)}/analysis/process`, { method: "POST" });
      setVideoAnalysis({ match_id: selectedMatch.id, status: "queued", stage: "queued", metadata: null, frames: [], tracking: null, error: null });
    } catch (err) { setError(err instanceof Error ? err.message : "Could not start video inspection."); }
    finally { setAnalysisStarting(false); }
  }

  async function submitMatch(e: FormEvent) {
    e.preventDefault();
    if (!video) { setError("Choose a match video first."); return; }
    setUploading(true); setError(""); setNotice("");
    const form = new FormData();
    form.append("title", title); form.append("home_team", home); form.append("away_team", away); form.append("video", video);
    try {
      await api("/api/matches/upload", { method: "POST", body: form });
      setTitle(""); setHome(""); setAway(""); setVideo(null);
      const input = document.getElementById("video") as HTMLInputElement | null; if (input) input.value = "";
      setNotice("Match footage uploaded and saved."); await refreshAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Upload failed."); }
    finally { setUploading(false); }
  }
  async function submitTeam(e: FormEvent) {
    e.preventDefault(); setError(""); setNotice("");
    try {
      await api("/api/teams", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: teamName, short_name: teamShort || null }) });
      setTeamName(""); setTeamShort(""); setNotice("Team added."); await refreshAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not add team."); }
  }
  async function submitPlayer(e: FormEvent) {
    e.preventDefault(); setError(""); setNotice("");
    try {
      await api("/api/players", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: playerName, team_id: playerTeam || null, position: playerPosition || null, shirt_number: playerNumber ? Number(playerNumber) : null }) });
      setPlayerName(""); setPlayerTeam(""); setPlayerPosition(""); setPlayerNumber(""); setNotice("Player added."); await refreshAll();
    } catch (err) { setError(err instanceof Error ? err.message : "Could not add player."); }
  }

  const Stat = ({ icon: Icon, label, value, sub }: { icon: typeof Activity; label: string; value: string; sub: string }) => (
    <div style={panel}><div className="muted" style={{ fontSize: 11, letterSpacing: 1.5 }}><Icon size={15} style={{ verticalAlign: "middle", marginRight: 8 }} />{label}</div><div style={{ fontSize: 29, fontWeight: 750, margin: "17px 0 5px" }}>{value}</div><div className="muted" style={{ fontSize: 12 }}>{sub}</div></div>
  );

  return <main style={{ display: "grid", gridTemplateColumns: "230px minmax(0,1fr)", minHeight: "100vh" }}>
    <aside style={{ borderRight: "1px solid #222923", padding: "28px 18px", background: "#0d100e", position: "sticky", top: 0, height: "100vh" }}>
      <div style={{ fontWeight: 900, fontSize: 19, letterSpacing: 2 }}>BCL <span className="accent">ANALYTICS</span></div>
      <div className="muted" style={{ fontSize: 10, letterSpacing: 2, marginTop: 7 }}>FOOTBALL INTELLIGENCE</div>
      <nav style={{ display: "grid", gap: 8, marginTop: 48 }}>
        {navItems.map(({ label, icon: Icon }) => <button key={label} onClick={() => { setSection(label); setError(""); setNotice(""); }} aria-current={section === label ? "page" : undefined} style={{ padding: "12px 13px", borderRadius: 9, border: 0, textAlign: "left", background: section === label ? "#1a2418" : "transparent", color: section === label ? "#b7f36b" : "#9ba49d", display: "flex", gap: 12, alignItems: "center", fontSize: 14, cursor: "pointer" }}><Icon size={17} />{label}</button>)}
      </nav>
      <div className="muted" style={{ position: "absolute", bottom: 25, left: 20, fontSize: 11 }}><ShieldCheck size={14} style={{ verticalAlign: "middle", marginRight: 7 }} />BCL LEAGUE WORKSPACE</div>
    </aside>
    <section style={{ padding: "34px 4vw", maxWidth: 1500, width: "100%", margin: "0 auto", minWidth: 0 }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 28, gap: 12 }}>
        <div><div className="muted" style={{ fontSize: 12, letterSpacing: 2 }}>BCL / PERFORMANCE CENTRE</div><h1 style={{ fontSize: 30, margin: "9px 0 0", fontWeight: 750 }}>{section}</h1></div>
        <button onClick={refreshAll} style={{ ...panel, padding: "10px 13px", color: "#dce5dc", cursor: "pointer", display: "flex", gap: 8, alignItems: "center" }}><RefreshCw size={14} /> Refresh</button>
      </header>
      {error && <div role="alert" style={{ border: "1px solid #70423c", background: "#241512", color: "#ffb4a9", borderRadius: 9, padding: 12, marginBottom: 16, fontSize: 13 }}>{error}</div>}
      {notice && <div role="status" style={{ border: "1px solid #3d6030", background: "#172315", color: "#b7f36b", borderRadius: 9, padding: 12, marginBottom: 16, fontSize: 13 }}>{notice}</div>}
      {loading && <div className="muted" style={{ marginBottom: 14, fontSize: 12 }}>Refreshing league data…</div>}

      {section === "Overview" && <>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 14, marginBottom: 20 }}>
          <Stat icon={CalendarDays} label="MATCHES" value={String(matches.length)} sub="Uploaded fixtures" />
          <Stat icon={Users} label="TEAMS" value={String(teams.length)} sub="Registered BCL teams" />
          <Stat icon={UserRound} label="PLAYERS" value={String(players.length)} sub="Registered players" />
        </div>
        <div style={{ ...panel, marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 10, marginBottom: 16 }}><h2 style={{ fontSize: 17, margin: 0 }}>Recent matches</h2><span className="muted" style={{ fontSize: 11 }}>LATEST UPLOADS</span></div>
          {matches.length === 0 ? <Empty icon={Film} title="No matches uploaded yet" detail="Open Matches to register a fixture and upload footage." /> : matches.slice(0, 5).map(m => <div key={m.id} style={{ borderTop: "1px solid #252c27", padding: "14px 0", display: "flex", justifyContent: "space-between", gap: 12 }}><div><b>{m.home_team} vs {m.away_team}</b><div className="muted" style={{ fontSize: 11, marginTop: 5 }}>{m.title}</div></div><span className="accent" style={{ fontSize: 11 }}>{m.status.toUpperCase()}</span></div>)}
        </div>
        <div style={{ ...panel, display: "flex", gap: 12, alignItems: "center" }}><ShieldCheck className="accent" size={19} /><div><b style={{ fontSize: 13 }}>Analysis integrity</b><div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Only verified data is displayed. No sample or invented statistics are used.</div></div></div>
      </>}

      {section === "Matches" && <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.2fr) minmax(280px,.8fr)", gap: 16, alignItems: "start" }}>
        <div style={{ display: "grid", gap: 16 }}>
          {selectedMatch && <div style={panel}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
              <div><h2 style={{ fontSize: 17, margin: 0 }}>Match review</h2><div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{selectedMatch.home_team} vs {selectedMatch.away_team} · {selectedMatch.title}</div></div>
              <button type="button" onClick={() => { setSelectedMatch(null); setPlaybackUrl(""); }} style={{ ...button, background: "#252c27", color: "#e4e9e4" }}>Close</button>
            </div>
            {playbackLoading ? <div className="muted" style={{ padding: 24, textAlign: "center" }}><Loader2 size={18} /> Preparing this match video and replay…</div> : playbackUrl ? <MatchReplay matchId={selectedMatch.id} playbackUrl={playbackUrl} homeTeam={selectedMatch.home_team} awayTeam={selectedMatch.away_team} /> : <div className="muted" style={{ fontSize: 12 }}>Playback could not be prepared. Try opening the match again.</div>}
            <div className="muted" style={{ fontSize: 11, marginTop: 9 }}>The original footage, 3D replay and VAR log are loaded using this same match ID.</div>
            <div style={{borderTop:"1px solid #252c27",marginTop:16,paddingTop:15}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                <div><b style={{fontSize:14}}>AI VIDEO TRACKING</b><div className="muted" style={{fontSize:11,marginTop:4}}>Detects players and the ball in sampled frames and assigns visual tracking IDs.</div></div>
                <button type="button" disabled={analysisStarting || videoAnalysis?.status==="processing" || videoAnalysis?.status==="queued"} onClick={startVideoInspection} style={{...button,opacity:analysisStarting?0.65:1}}>{analysisStarting?"Starting…":videoAnalysis?.status==="processing"||videoAnalysis?.status==="queued"?"Analysing…":videoAnalysis?.status==="completed"?"Run tracking again":"Run AI tracking"}</button>
              </div>
              {videoAnalysis && <div style={{marginTop:12}}>
                <div style={{fontSize:12,color:videoAnalysis.status==="failed"?"#ffb4a9":"#b7f36b"}}>{videoAnalysis.status.toUpperCase()} · {videoAnalysis.stage.replaceAll("_"," ")}</div>
                {videoAnalysis.error && <div style={{fontSize:12,color:"#ffb4a9",marginTop:7}}>{videoAnalysis.error}</div>}
                {videoAnalysis.metadata && <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(120px,1fr))",gap:8,marginTop:12}}>
                  {[["Duration",videoAnalysis.metadata.duration_label],["Resolution",videoAnalysis.metadata.width+" × "+videoAnalysis.metadata.height],["Frame rate",videoAnalysis.metadata.frame_rate],["Video codec",videoAnalysis.metadata.video_codec],["Audio",videoAnalysis.metadata.audio_present?"Present":"None"],["File size",(videoAnalysis.metadata.file_size_bytes/1048576).toFixed(1)+" MB"]].map(([label,value])=><div key={label} style={{background:"#0b0f0c",border:"1px solid #252c27",borderRadius:8,padding:10}}><div className="muted" style={{fontSize:10}}>{label}</div><b style={{fontSize:13}}>{value}</b></div>)}
                </div>}
                {videoAnalysis.tracking && <div style={{marginTop:14}}>
                  <b style={{fontSize:13}}>COMPUTER VISION RESULTS</b>
                  <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(125px,1fr))",gap:8,marginTop:10}}>
                    {[
                      ["Visual player tracks",videoAnalysis.tracking.visual_player_track_count],
                      ["Ball tracks",videoAnalysis.tracking.visual_ball_track_count],
                      ["Player detections",videoAnalysis.tracking.player_detection_count],
                      ["Ball detections",videoAnalysis.tracking.ball_detection_count],
                      ["Frames analysed",videoAnalysis.tracking.frames_analysed],
                    ].map(([label,value])=><div key={label} style={{background:"#0b0f0c",border:"1px solid #252c27",borderRadius:8,padding:11}}><div className="muted" style={{fontSize:10}}>{label}</div><b style={{fontSize:22}}>{value}</b></div>)}
                  </div>
                  <div className="muted" style={{fontSize:11,marginTop:9}}>{videoAnalysis.tracking.model} · {videoAnalysis.tracking.frames_truncated?"The processing frame limit was reached; later footage was not analysed.":"Processed sampled frames from the available video."}</div>
                  <div className="muted" style={{fontSize:11,marginTop:5}}>Tracking coordinates are source-video pixels. IDs are anonymous visual tracks, not confirmed player identities. This model does not yet calculate real-world speed, passes, shots, pitch positions or offside.</div>
                </div>}
                {videoAnalysis.frames.length>0 && <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:9,marginTop:12}}>{videoAnalysis.frames.map((frame,i)=><img key={i} src={frame.url} alt={"Extracted match frame "+(i+1)} style={{width:"100%",borderRadius:8,border:"1px solid #303a32"}} />)}</div>}
                <div className="muted" style={{fontSize:11,marginTop:10}}>The tracker uses real YOLO model detections. Results depend on camera angle, video quality, occlusion and ball visibility.</div>
              </div>}
            </div>
          </div>}
          <div style={panel}><h2 style={{ fontSize: 17, margin: "0 0 16px" }}>Match library</h2>{matches.length === 0 ? <Empty icon={Film} title="No matches yet" detail="Your uploaded fixtures will appear here." /> : matches.map(m => <div key={m.id} style={{ borderTop: "1px solid #252c27", padding: "15px 0", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}><div><b>{m.home_team} vs {m.away_team}</b><div className="muted" style={{ fontSize: 12, marginTop: 5 }}>{m.title} · {new Date(m.created_at).toLocaleDateString()}</div><span className="accent" style={{ fontSize: 11 }}>{m.status.toUpperCase()}</span></div><button type="button" onClick={() => openMatchReview(m)} style={{ ...button, whiteSpace: "nowrap" }}>Review match</button></div>)}</div>
        </div>
        <form onSubmit={submitMatch} style={{ ...panel, display: "grid", gap: 12 }}><div><h2 style={{ fontSize: 17, margin: "0 0 5px" }}>Upload match footage</h2><p className="muted" style={{ fontSize: 12, margin: 0 }}>MP4, MOV, M4V or AVI. Private storage must be configured.</p></div>
          <input required value={title} onChange={e => setTitle(e.target.value)} placeholder="Match title" style={field} />
          <input required value={home} onChange={e => setHome(e.target.value)} placeholder="Home team" style={field} />
          <input required value={away} onChange={e => setAway(e.target.value)} placeholder="Away team" style={field} />
          <label htmlFor="video" style={{ border: "1px dashed #465342", borderRadius: 10, padding: 18, textAlign: "center", cursor: "pointer", fontSize: 12, color: "#b7f36b" }}><UploadCloud size={22} style={{ display: "block", margin: "0 auto 8px" }} />{video ? video.name : "Choose match video"}<input id="video" type="file" accept=".mp4,.mov,.m4v,.avi,video/mp4,video/quicktime,video/x-msvideo" required onChange={e => setVideo(e.target.files?.[0] || null)} style={{ display: "none" }} /></label>
          <button disabled={uploading} style={{ ...button, opacity: uploading ? .7 : 1 }}>{uploading ? <><Loader2 size={15} /> Uploading…</> : "Upload match"}</button>
        </form>
      </div>}

      {section === "Teams" && <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(260px,.7fr)", gap: 16, alignItems: "start" }}>
        <div style={panel}><h2 style={{ fontSize: 17, margin: "0 0 16px" }}>Registered teams</h2>{teams.length === 0 ? <Empty icon={Users} title="No teams added" detail="Add your BCL teams using the form." /> : teams.map(t => <div key={t.id} style={{ borderTop: "1px solid #252c27", padding: "14px 0", display: "flex", justifyContent: "space-between" }}><b>{t.name}</b><span className="muted">{t.short_name || "BCL team"}</span></div>)}</div>
        <form onSubmit={submitTeam} style={{ ...panel, display: "grid", gap: 12 }}><h2 style={{ fontSize: 17, margin: 0 }}>Add a team</h2><input required value={teamName} onChange={e => setTeamName(e.target.value)} placeholder="Team name" style={field} /><input value={teamShort} onChange={e => setTeamShort(e.target.value)} placeholder="Short name (optional)" style={field} /><button style={button}>Save team</button></form>
      </div>}

      {section === "Players" && <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1fr) minmax(260px,.7fr)", gap: 16, alignItems: "start" }}>
        <div style={panel}><h2 style={{ fontSize: 17, margin: "0 0 16px" }}>Player register</h2>{players.length === 0 ? <Empty icon={Activity} title="No players added" detail="Add players and assign them to a team." /> : players.map(p => <div key={p.id} style={{ borderTop: "1px solid #252c27", padding: "14px 0", display: "flex", justifyContent: "space-between", gap: 10 }}><div><b>{p.name}</b><div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{teams.find(t => t.id === p.team_id)?.name || "Unassigned"} · {p.position || "Position not set"}</div></div><span className="accent">{p.shirt_number ?? "—"}</span></div>)}</div>
        <form onSubmit={submitPlayer} style={{ ...panel, display: "grid", gap: 12 }}><h2 style={{ fontSize: 17, margin: 0 }}>Add a player</h2><input required value={playerName} onChange={e => setPlayerName(e.target.value)} placeholder="Player name" style={field} /><select value={playerTeam} onChange={e => setPlayerTeam(e.target.value)} style={field}><option value="">Unassigned team</option>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select><input value={playerPosition} onChange={e => setPlayerPosition(e.target.value)} placeholder="Position (optional)" style={field} /><input type="number" min="1" max="99" value={playerNumber} onChange={e => setPlayerNumber(e.target.value)} placeholder="Shirt number (optional)" style={field} /><button style={button}>Save player</button></form>
      </div>}

      {section === "Analysis" && <MatchStudio players={players} teams={teams} capabilities={capabilities} />}
    </section>
  </main>;
}

function Empty({ icon: Icon, title, detail }: { icon: typeof Film; title: string; detail: string }) {
  return <div style={{ padding: "34px 10px", textAlign: "center" }}><Icon size={27} style={{ color: "#929b94" }} /><p style={{ margin: "10px 0 5px" }}>{title}</p><span className="muted" style={{ fontSize: 12 }}>{detail}</span></div>;
}
function Capability({ label, ready }: { label: string; ready: boolean }) {
  return <div style={{ borderTop: "1px solid #252c27", padding: "13px 0", display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}><span>{label}</span><span style={{ color: ready ? "#b7f36b" : "#e3ad71" }}>{ready ? "Available" : "Not connected"}</span></div>;
}


function MatchStudio({ players, teams, capabilities }: { players: Player[]; teams: Team[]; capabilities: Capabilities | null }) {
  const [camera, setCamera] = useState("Bird's-eye");
  const [kitStyle, setKitStyle] = useState("Graphite");
  const [pitchStyle, setPitchStyle] = useState("Night stadium");
  const [selectedPlayer, setSelectedPlayer] = useState("");
  const [incident, setIncident] = useState("Possible foul");
  const [minute, setMinute] = useState("");
  const [description, setDescription] = useState("");
  const [decision, setDecision] = useState("Pending review");
  const [incidents, setIncidents] = useState<{id:string;minute:string;incident_type:string;description:string;decision:string}[]>([]);
  const [varError, setVarError] = useState("");
  const [varSaving, setVarSaving] = useState(false);
  useEffect(() => {
    if (!API) return;
    fetch(API + "/api/var/incidents").then(async response => {
      if (!response.ok) throw new Error("Could not load saved VAR incidents.");
      return response.json();
    }).then(setIncidents).catch(err => setVarError(err instanceof Error ? err.message : "Could not load VAR incidents."));
  }, []);
  const chosen = players.find(p => p.id === selectedPlayer) || players[0];
  const kitColors: Record<string,string> = { Graphite: "#9aa1a0", "Black & grey": "#545b60", "White & silver": "#e4e7e5", "Classic colour": "#b7f36b" };
  const pitchBg: Record<string,string> = { "Night stadium": "linear-gradient(135deg,#17251e,#243b2c)", "Monochrome": "linear-gradient(135deg,#282b2a,#414644)", "Bright broadcast": "linear-gradient(135deg,#28643e,#36804d)" };
  const positions = players.slice(0,22).map((p,i) => ({...p, x: 17 + ((i*19)%66), y: 19 + ((i*13)%62)}));
  const ready = capabilities?.player_tracking === "available";
  return <div style={{display:"grid",gap:16}}>
    <TrackingStudio />
    <div style={{...panel,display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,flexWrap:"wrap"}}>
      <div><div style={{fontSize:11,letterSpacing:1.5,color:"#b7f36b"}}>BCL MATCH INTELLIGENCE</div><h2 style={{fontSize:20,margin:"6px 0 4px"}}>3D Tactical & VAR Studio</h2><div className="muted" style={{fontSize:12}}>Player profiles · pitch views · incident review · match analysis</div></div>
      <span style={{fontSize:11,color:ready?"#b7f36b":"#e3ad71",border:"1px solid #394239",borderRadius:20,padding:"7px 10px"}}>{ready?"LIVE TRACKING CONNECTED":"TRACKING NOT CONNECTED"}</span>
    </div>
    <div style={{display:"grid",gridTemplateColumns:"minmax(0,1.7fr) minmax(250px,.8fr)",gap:16,alignItems:"start"}}>
      <div style={{...panel,overflow:"hidden"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:10,flexWrap:"wrap",marginBottom:14}}>
          <div><b>TACTICAL VIEWER</b><div className="muted" style={{fontSize:11,marginTop:4}}>Illustrative player layout until tracking is connected</div></div>
          <div style={{display:"flex",gap:6,flexWrap:"wrap"}}>{["Bird's-eye","Broadcast","Touchline"].map(v=><button key={v} onClick={()=>setCamera(v)} style={{border:"1px solid #354039",borderRadius:7,padding:"7px 9px",background:camera===v?"#293629":"#0b0f0c",color:camera===v?"#b7f36b":"#b7c0b8",fontSize:11,cursor:"pointer"}}><Camera size={12} style={{verticalAlign:"middle",marginRight:5}}/>{v}</button>)}</div>
        </div>
        <div style={{height:390,display:"grid",placeItems:"center",background:"#090d0a",borderRadius:10,perspective:900,overflow:"hidden"}}>
          <div style={{width:"88%",height:"82%",position:"relative",border:"2px solid #a4b4a6",borderRadius:4,background:pitchBg[pitchStyle],transform:camera==="Bird's-eye"?"rotateX(0deg) scale(1)":camera==="Broadcast"?"perspective(700px) rotateX(28deg) scale(1.05)":"perspective(700px) rotateX(48deg) scale(1.2)",transition:"transform .35s,background .35s",boxShadow:"0 25px 45px #0009"}}>
            <div style={{position:"absolute",inset:"0 50%",borderLeft:"1px solid #a4b4a6"}}/>
            <div style={{position:"absolute",width:85,height:85,border:"1px solid #a4b4a6",borderRadius:"50%",left:"calc(50% - 42px)",top:"calc(50% - 42px)"}}/>
            <div style={{position:"absolute",left:"0",top:"25%",width:"13%",height:"50%",border:"1px solid #a4b4a6"}}/>
            <div style={{position:"absolute",right:"0",top:"25%",width:"13%",height:"50%",border:"1px solid #a4b4a6"}}/>
            {positions.map((p,i)=>{const selected=chosen?.id===p.id;const color=i<11?kitColors[kitStyle]:"#d45b59";return <button key={p.id} title={p.name} onClick={()=>setSelectedPlayer(p.id)} style={{position:"absolute",left:p.x+"%",top:p.y+"%",transform:"translate(-50%,-50%)",width:30,height:30,borderRadius:"50%",border:selected?"2px solid #fff":"1px solid #ffffff88",background:selected?"#b7f36b":color,color:selected?"#10150d":"#101310",fontSize:10,fontWeight:900,boxShadow:"0 3px 9px #0009",cursor:"pointer"}}>{p.shirt_number??i+1}</button>})}
            <div style={{position:"absolute",left:"50%",top:"50%",width:8,height:8,borderRadius:"50%",background:"#f7f7f2",boxShadow:"0 0 10px white"}}/>
          </div>
        </div>
        <div style={{display:"flex",gap:12,flexWrap:"wrap",alignItems:"center",marginTop:14}}>
          <label className="muted" style={{fontSize:11}}>PLAYER KIT <select value={kitStyle} onChange={e=>setKitStyle(e.target.value)} style={{...field,width:135,padding:8,marginLeft:6}}>{Object.keys(kitColors).map(k=><option key={k}>{k}</option>)}</select></label>
          <label className="muted" style={{fontSize:11}}>PITCH <select value={pitchStyle} onChange={e=>setPitchStyle(e.target.value)} style={{...field,width:145,padding:8,marginLeft:6}}>{Object.keys(pitchBg).map(k=><option key={k}>{k}</option>)}</select></label>
        </div>
      </div>
      <div style={{display:"grid",gap:12}}>
        <div style={panel}><div style={{fontSize:11,letterSpacing:1.3,color:"#b7f36b",marginBottom:12}}>PLAYER INSPECTOR</div>
          {players.length===0?<div className="muted" style={{fontSize:12}}>Add players in the Players section to see their profiles here.</div>:<>
            <select value={chosen?.id||""} onChange={e=>setSelectedPlayer(e.target.value)} style={field}>{players.map(p=><option key={p.id} value={p.id}>{p.shirt_number ? "#"+p.shirt_number+" " : ""}{p.name}</option>)}</select>
            {chosen&&<div style={{marginTop:14}}>
              <div style={{display:"flex",alignItems:"center",gap:12}}><div style={{width:52,height:60,borderRadius:9,background:kitColors[kitStyle],display:"grid",placeItems:"center",color:"#111",fontWeight:900,fontSize:20}}>{chosen.shirt_number??"—"}</div><div><b>{chosen.name}</b><div className="muted" style={{fontSize:12,marginTop:4}}>{teams.find(t=>t.id===chosen.team_id)?.name||"Unassigned"}</div><div className="muted" style={{fontSize:11,marginTop:3}}>{chosen.position||"Position not set"}</div></div></div>
              <div className="muted" style={{fontSize:11,marginTop:14,lineHeight:1.6}}>Tracking metrics such as speed, distance, touches, passes, errors and heatmaps will appear here after real match processing is connected.</div>
            </div>}
          </>}
        </div>
        <div style={panel}><div style={{fontSize:11,letterSpacing:1.3,color:"#b7f36b",marginBottom:10}}>TRACKING DATA</div>
          {["Player positions","Ball movement","Pass map & completion","Speed & distance","Mistakes & turnovers","Team shape & spacing"].map(label=><div key={label} style={{display:"flex",justifyContent:"space-between",padding:"9px 0",borderTop:"1px solid #252c27",fontSize:12}}><span>{label}</span><span style={{color:"#e3ad71"}}>Awaiting tracking</span></div>)}
        </div>
      </div>
    </div>
    <div style={panel}>
      <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:6}}><Video size={18} style={{color:"#b7f36b"}}/><h3 style={{margin:0,fontSize:17}}>VAR REVIEW CENTRE</h3></div>
      <p className="muted" style={{fontSize:12,marginTop:0}}>Log and review incidents against match footage. This is a manual review log, not an official automated referee decision system.</p>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:9,marginTop:14}}>
        <select value={incident} onChange={e=>setIncident(e.target.value)} style={field}>{["Possible foul","Penalty check","Possible handball","Offside check","Goal-line check","Red-card review","Other incident"].map(v=><option key={v}>{v}</option>)}</select>
        <input value={minute} onChange={e=>setMinute(e.target.value)} placeholder="Match time (e.g. 67:24)" style={field}/>
        <select value={decision} onChange={e=>setDecision(e.target.value)} style={field}>{["Pending review","Decision stands","Decision overturned","Insufficient footage"].map(v=><option key={v}>{v}</option>)}</select>
      </div>
      <textarea value={description} onChange={e=>setDescription(e.target.value)} placeholder="Incident notes and evidence from the footage…" rows={2} style={{...field,marginTop:9,resize:"vertical"}}/>
      {varError && <div role="alert" style={{color:"#ffb4a9",fontSize:12,marginTop:8}}>{varError}</div>}
      <button disabled={varSaving} onClick={async()=>{if(!minute.trim())return;setVarSaving(true);setVarError("");try{const response=await fetch(API + "/api/var/incidents",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({minute:minute.trim(),incident_type:incident,description:description.trim(),decision})});if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.detail||"Could not save VAR incident.");}const saved=await response.json();setIncidents(old=>[saved,...old]);setMinute("");setDescription("");setDecision("Pending review");}catch(err){setVarError(err instanceof Error?err.message:"Could not save VAR incident.");}finally{setVarSaving(false);}}} style={{...button,marginTop:9,opacity:varSaving ? 0.65 : 1}}>{varSaving?"Saving…":"Save VAR incident"}</button>
      <div style={{marginTop:16}}>
        {incidents.length===0?<div className="muted" style={{fontSize:12,padding:"14px 0",borderTop:"1px solid #252c27"}}>No VAR incidents saved yet.</div>:incidents.map(item=><div key={item.id} style={{borderTop:"1px solid #252c27",padding:"12px 0",display:"grid",gridTemplateColumns:"65px minmax(0,1fr) auto",gap:10,alignItems:"start"}}><b style={{color:"#b7f36b"}}>{item.minute}</b><div><b style={{fontSize:13}}>{item.incident_type}</b>{item.description&&<div className="muted" style={{fontSize:11,marginTop:4}}>{item.description}</div>}</div><span style={{fontSize:10,color:item.decision==="Pending review"?"#e3ad71":"#b7f36b"}}>{item.decision}</span></div>)}
      </div>
    </div>
    <div style={{...panel,display:"flex",gap:10,alignItems:"center"}}><AlertTriangle size={18} style={{color:"#e3ad71"}}/><div><b style={{fontSize:13}}>Real-data requirement</b><div className="muted" style={{fontSize:11,marginTop:3}}>3D tracking, player accessories, shirt customisation, camera reconstruction, offside lines and automated event detection need calibrated video, player identity data and a processing engine. The current screen does not invent those results.</div></div></div>
  </div>;
}
