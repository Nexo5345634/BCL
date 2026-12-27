"use client";

import { FormEvent, useEffect, useState } from "react";
import { Activity, BarChart3, CalendarDays, Film, LayoutDashboard, Loader2, RefreshCw, ShieldCheck, UploadCloud, Users, UserRound } from "lucide-react";

type Section = "Overview" | "Matches" | "Teams" | "Players" | "Analysis";
type Match = { id: string; title: string; home_team: string; away_team: string; played_at: string | null; status: string; created_at: string };
type Team = { id: string; name: string; short_name: string | null; created_at: string };
type Player = { id: string; name: string; team_id: string | null; position: string | null; shirt_number: number | null; created_at: string };
type Capabilities = { video_upload: boolean; private_storage: boolean; computer_vision_worker: boolean; player_tracking: string; ball_tracking: string; event_detection: string; note: string };
type Playback = { url: string; expires_in: number };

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
    setSelectedMatch(match); setPlaybackUrl(""); setPlaybackLoading(true); setError(""); setNotice("");
    try {
      const playback = await api(`/api/matches/${encodeURIComponent(match.id)}/playback`) as Playback;
      setPlaybackUrl(playback.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open this match.");
    } finally { setPlaybackLoading(false); }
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
            {playbackLoading ? <div className="muted" style={{ padding: 24, textAlign: "center" }}><Loader2 size={18} /> Preparing secure playback…</div> : playbackUrl ? <video key={playbackUrl} src={playbackUrl} controls playsInline preload="metadata" style={{ width: "100%", maxHeight: "70vh", background: "#050706", borderRadius: 10 }} /> : <div className="muted" style={{ fontSize: 12 }}>Playback could not be prepared. Try opening the match again.</div>}
            <div className="muted" style={{ fontSize: 11, marginTop: 9 }}>Secure playback link expires after one hour. Reopen the match to generate a fresh link.</div>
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

      {section === "Analysis" && <div style={{ display: "grid", gap: 16 }}>
        <div style={panel}><h2 style={{ margin: "0 0 8px", fontSize: 18 }}>Analysis capabilities</h2><p className="muted" style={{ fontSize: 13, marginTop: 0 }}>This panel reports what the connected backend can actually do.</p>
          <Capability label="Video upload" ready={!!capabilities?.video_upload} />
          <Capability label="Private video storage" ready={!!capabilities?.private_storage} />
          <Capability label="Computer-vision processing worker" ready={!!capabilities?.computer_vision_worker} />
          <Capability label="Player tracking" ready={capabilities?.player_tracking === "available"} />
          <Capability label="Ball tracking" ready={capabilities?.ball_tracking === "available"} />
          <Capability label="Event detection" ready={capabilities?.event_detection === "available"} />
          <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>{capabilities?.note || "Connect the backend to load capability status."}</p>
        </div>
        <div style={{ ...panel, display: "flex", gap: 12, alignItems: "center" }}><ShieldCheck className="accent" size={20} /><div><b style={{ fontSize: 13 }}>No fabricated statistics</b><div className="muted" style={{ fontSize: 12, marginTop: 4 }}>Player ratings, heatmaps and match events will remain unavailable until validated processing is connected.</div></div></div>
      </div>}
    </section>
  </main>;
}

function Empty({ icon: Icon, title, detail }: { icon: typeof Film; title: string; detail: string }) {
  return <div style={{ padding: "34px 10px", textAlign: "center" }}><Icon size={27} style={{ color: "#929b94" }} /><p style={{ margin: "10px 0 5px" }}>{title}</p><span className="muted" style={{ fontSize: 12 }}>{detail}</span></div>;
}
function Capability({ label, ready }: { label: string; ready: boolean }) {
  return <div style={{ borderTop: "1px solid #252c27", padding: "13px 0", display: "flex", justifyContent: "space-between", gap: 12, fontSize: 13 }}><span>{label}</span><span style={{ color: ready ? "#b7f36b" : "#e3ad71" }}>{ready ? "Available" : "Not connected"}</span></div>;
}
