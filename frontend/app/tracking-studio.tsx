"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const API = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
type Match = { id: string; title: string; home_team: string; away_team: string };
type Detection = { class: "player" | "ball"; track_id: number; bbox: number[]; center: number[]; confidence: number; method?: string };
type Frame = { t: number; width: number; height: number; detections: Detection[] };
type Tracking = { frames: Frame[]; frames_analysed: number; sample_interval_seconds: number; video_duration_seconds: number; frames_truncated: boolean; ball_detection_count: number; player_detection_count: number; model: string; coordinate_space: string; detection_methods?: Record<string, number>; roblox_mode?: boolean };

const panel: React.CSSProperties = { background: "#111512", border: "1px solid #252c27", borderRadius: 14, padding: 16 };
const btn: React.CSSProperties = { background: "#202922", border: "1px solid #3a493d", color: "#e9eee9", borderRadius: 8, padding: "8px 11px", fontSize: 12, cursor: "pointer" };
const accent: React.CSSProperties = { background: "#b7f36b", color: "#10150d", border: 0, borderRadius: 8, padding: "9px 12px", fontWeight: 800, fontSize: 12, cursor: "pointer" };
const muted: React.CSSProperties = { color: "#929b94" };

export default function TrackingStudio() {
  const [matches, setMatches] = useState<Match[]>([]);
  const [matchId, setMatchId] = useState("");
  const [tracking, setTracking] = useState<Tracking | null>(null);
  const [videoUrl, setVideoUrl] = useState("");
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showBallTrail, setShowBallTrail] = useState(true);
  const [showTrackIds, setShowTrackIds] = useState(true);
  const [var3d, setVar3d] = useState(false);
  const [varDecision, setVarDecision] = useState("Pending review");
  const [varSave, setVarSave] = useState("");
  const [camera, setCamera] = useState("Broadcast");
  const [yaw, setYaw] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [selectedPlayer, setSelectedPlayer] = useState<number | null>(null);
  const [homeKit, setHomeKit] = useState("#68747c");
  const [awayKit, setAwayKit] = useState("#b7f36b");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sceneRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (!API) { setError("The API URL is not configured. Add NEXT_PUBLIC_API_URL to the BCL frontend service in Railway."); return; }
    fetch(API + "/api/matches").then(r => { if (!r.ok) throw Error("Could not load matches."); return r.json(); }).then((items: Match[]) => { setMatches(items); if (items[0]) setMatchId(items[0].id); }).catch(e => setError(e instanceof Error ? e.message : "Could not load matches."));
  }, []);

  useEffect(() => {
    if (!matchId || !API) return;
    let cancelled = false;
    setLoading(true); setTracking(null); setVideoUrl(""); setError(""); setPlaying(false); setSelectedPlayer(null);
    Promise.all([
      fetch(API + "/api/matches/" + encodeURIComponent(matchId) + "/tracking").then(async r => { if (!r.ok) throw Error("Tracking is not ready. Open Matches, run AI tracking, then return here."); return r.json(); }),
      fetch(API + "/api/matches/" + encodeURIComponent(matchId) + "/playback").then(async r => { if (!r.ok) throw Error("Could not prepare video playback."); return r.json(); })
    ]).then(([data, playback]) => { if (cancelled) return; setTracking(data); setVideoUrl(playback.url); setTime(0); })
      .catch(e => { if (!cancelled) setError(e instanceof Error ? e.message : "Could not load match tracking."); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [matchId]);

  const frames = tracking?.frames || [];
  const currentIndex = useMemo(() => {
    if (!frames.length) return 0;
    const found = frames.findIndex(f => f.t >= time);
    return found < 0 ? frames.length - 1 : Math.max(0, found);
  }, [frames, time]);
  const frame = frames[currentIndex];
  const detections = frame?.detections || [];
  const ball = detections.find(d => d.class === "ball");
  const players = detections.filter(d => d.class === "player");
  const duration = tracking?.video_duration_seconds || 0;
  const maxTime = duration || 1;
  const selectedDetection = selectedPlayer === null ? null : players.find(p => p.track_id === selectedPlayer) || null;
  const selectedHistory = useMemo(() => selectedPlayer === null ? [] : frames.slice(0, currentIndex + 1).flatMap(f => f.detections.filter(d => d.class === "player" && d.track_id === selectedPlayer).map(d => ({ t: f.t, x: d.center[0], y: d.center[1] }))), [frames, currentIndex, selectedPlayer]);
  const selectedFirst = selectedHistory[0];
  const selectedLast = selectedHistory[selectedHistory.length - 1];
  const selectedMovement = selectedFirst && selectedLast ? Math.hypot(selectedLast.x - selectedFirst.x, selectedLast.y - selectedFirst.y) : 0;
  const ballTrail = useMemo(() => frames.slice(0, currentIndex + 1).flatMap(f => f.detections.filter(d => d.class === "ball").map(d => ({ x: d.center[0] / f.width, y: d.center[1] / f.height }))).slice(-100), [frames, currentIndex]);

  const seek = useCallback((next: number) => {
    const t = Math.max(0, Math.min(maxTime, next));
    setTime(t);
    if (videoRef.current) videoRef.current.currentTime = t;
  }, [maxTime]);

  const handleKey = useCallback((e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(tag || "")) return;
    if (e.code === "Space") { e.preventDefault(); setPlaying(v => !v); }
    else if (e.key.toLowerCase() === "j") { e.preventDefault(); seek(time - 3); }
    else if (e.key.toLowerCase() === "l") { e.preventDefault(); seek(time + 3); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); seek(time - (tracking?.sample_interval_seconds || 0.1)); }
    else if (e.key === "ArrowRight") { e.preventDefault(); seek(time + (tracking?.sample_interval_seconds || 0.1)); }
    else if (e.key.toLowerCase() === "r") { setYaw(0); setZoom(1); setCamera("Broadcast"); }
  }, [time, tracking, seek]);

  useEffect(() => { window.addEventListener("keydown", handleKey); return () => window.removeEventListener("keydown", handleKey); }, [handleKey]);

  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setTime(t => {
      const next = Math.min(maxTime, t + 0.05);
      if (next >= maxTime) setPlaying(false);
      return next;
    }), 50);
    return () => window.clearInterval(id);
  }, [playing, maxTime]);

  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playing) v.play().catch(() => setPlaying(false)); else v.pause();
  }, [playing, videoUrl]);

  useEffect(() => {
    const v = videoRef.current;
    if (v && Math.abs(v.currentTime - time) > 0.3) v.currentTime = time;
  }, [time]);

  useEffect(() => {
    const canvas = sceneRef.current;
    if (!canvas || !frame) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = "#101713";
    ctx.fillRect(0, 0, W, H);

    const tilt = camera === "Bird's-eye" ? 0.16 : camera === "Behind goal" ? 0.72 : camera === "Touchline" ? 0.62 : 0.47;
    const rotation = (yaw + (camera === "Touchline" ? 90 : camera === "Behind goal" ? 180 : 0)) * Math.PI / 180;
    const scale = 1.0 * zoom;
    const project = (x: number, z: number, height = 0) => {
      const rx = x * Math.cos(rotation) - z * Math.sin(rotation);
      const rz = x * Math.sin(rotation) + z * Math.cos(rotation);
      const depthScale = Math.max(0.58, Math.min(1.35, 1 + rz / 330));
      return { x: W / 2 + rx * 4.25 * scale * depthScale, y: H * 0.52 + rz * Math.sin(tilt) * 2.35 * scale - height * 3.3 * scale * depthScale, s: depthScale };
    };
    const polygon = (points: { x: number; z: number; h?: number }[], fill: string, stroke?: string, lineWidth = 1) => {
      const pts = points.map(p => project(p.x, p.z, p.h || 0));
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
    };
    const line = (points: { x: number; z: number; h?: number }[], color = "#dce6dd", width = 1.5) => {
      const pts = points.map(p => project(p.x, p.z, p.h || 0));
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
    };

    // Pitch plane: the 2D tracking coordinates are projected into a 3D-style scene.
    polygon([{ x: -50, z: -100 }, { x: 50, z: -100 }, { x: 50, z: 100 }, { x: -50, z: 100 }], "#245235", "#d9e4da", 3);
    for (let i = 0; i < 10; i++) {
      const z1 = -100 + i * 20, z2 = z1 + 20;
      if (i % 2 === 0) polygon([{ x: -50, z: z1 }, { x: 50, z: z1 }, { x: 50, z: z2 }, { x: -50, z: z2 }], "#2b6040");
    }
    line([{ x: 0, z: -100 }, { x: 0, z: 100 }], "#e3ebe4", 2);
    // Centre circle.
    const circle = (cx: number, cz: number, radius: number) => {
      const pts = Array.from({ length: 65 }, (_, i) => ({ x: cx + Math.cos(i / 64 * Math.PI * 2) * radius, z: cz + Math.sin(i / 64 * Math.PI * 2) * radius }));
      line(pts, "#e3ebe4", 1.6);
    };
    circle(0, 0, 18);
    polygon([{ x: -21, z: -100 }, { x: 21, z: -100 }, { x: 21, z: -82 }, { x: -21, z: -82 }], "rgba(0,0,0,0)", "#e3ebe4", 1.5);
    polygon([{ x: -21, z: 82 }, { x: 21, z: 82 }, { x: 21, z: 100 }, { x: -21, z: 100 }], "rgba(0,0,0,0)", "#e3ebe4", 1.5);
    polygon([{ x: -8, z: -100 }, { x: 8, z: -100 }, { x: 8, z: -94 }, { x: -8, z: -94 }], "rgba(0,0,0,0)", "#e3ebe4", 1);
    polygon([{ x: -8, z: 94 }, { x: 8, z: 94 }, { x: 8, z: 100 }, { x: -8, z: 100 }], "rgba(0,0,0,0)", "#e3ebe4", 1);

    // Ball path uses only real ball detections returned by the tracking service.
    if (showBallTrail && ballTrail.length > 1) {
      const pts = ballTrail.map(p => project((p.x - 0.5) * 100, (p.y - 0.5) * 200, 1.5));
      ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.strokeStyle = "#f4f7ef"; ctx.lineWidth = 3; ctx.shadowColor = "#fff"; ctx.shadowBlur = 9; ctx.stroke(); ctx.shadowBlur = 0;
      pts.forEach((p, i) => { if (i % 5 === 0) { ctx.beginPath(); ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2); ctx.fillStyle = "#fff"; ctx.fill(); } });
    }

    // Draw blocky Roblox-inspired avatars as separate head, torso, arms and legs.
    players.forEach((d, i) => {
      const nx = d.center[0] / Math.max(1, frame.width);
      const ny = d.center[1] / Math.max(1, frame.height);
      const x = (nx - 0.5) * 100, z = (ny - 0.5) * 200;
      const p = project(x, z, 0);
      const kit = d.track_id % 2 === 0 ? homeKit : awayKit;
      const unit = Math.max(0.68, p.s) * scale;
      const width = 12 * unit, height = 23 * unit;
      // Soft ground shadow.
      ctx.beginPath(); ctx.ellipse(p.x, p.y + 2, width * 0.9, 4 * unit, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(0,0,0,.34)"; ctx.fill();
      // Legs.
      polygon([{ x: x - 2.8, z, h: 5 }, { x: x - 0.3, z, h: 5 }, { x: x - 0.3, z, h: 0 }, { x: x - 2.8, z, h: 0 }], "#30363b");
      polygon([{ x: x + 0.3, z, h: 5 }, { x: x + 2.8, z, h: 5 }, { x: x + 2.8, z, h: 0 }, { x: x + 0.3, z, h: 0 }], "#30363b");
      // Torso and arms.
      polygon([{ x: x - 4, z, h: 15 }, { x: x + 4, z, h: 15 }, { x: x + 4, z, h: 6 }, { x: x - 4, z, h: 6 }], kit, "#e4e9e3", 1);
      polygon([{ x: x - 6, z, h: 14 }, { x: x - 4, z, h: 14 }, { x: x - 4, z, h: 6 }, { x: x - 6, z, h: 6 }], kit);
      polygon([{ x: x + 4, z, h: 14 }, { x: x + 6, z, h: 14 }, { x: x + 6, z, h: 6 }, { x: x + 4, z, h: 6 }], kit);
      // Cuboid head.
      polygon([{ x: x - 3, z, h: 20 }, { x: x + 3, z, h: 20 }, { x: x + 3, z, h: 16 }, { x: x - 3, z, h: 16 }], "#c9b49a", "#f0e6d8", 0.8);
      if (showTrackIds) {
        const label = project(x, z, 25);
        ctx.font = "bold 12px Arial"; ctx.textAlign = "center"; ctx.fillStyle = selectedPlayer === d.track_id ? "#fff" : "#e8efe8";
        ctx.fillText("ID " + d.track_id, label.x, label.y - 5);
      }
      if (selectedPlayer === d.track_id) {
        const label = project(x, z, 29);
        ctx.beginPath(); ctx.arc(label.x, label.y - 7, 16, 0, Math.PI * 2); ctx.strokeStyle = "#b7f36b"; ctx.lineWidth = 2; ctx.stroke();
      }
      void i; void width; void height;
    });

    if (ball) {
      const bx = (ball.center[0] / Math.max(1, frame.width) - 0.5) * 100;
      const bz = (ball.center[1] / Math.max(1, frame.height) - 0.5) * 200;
      const p = project(bx, bz, 2);
      ctx.beginPath(); ctx.ellipse(p.x, p.y + 4, 9 * p.s, 4 * p.s, 0, 0, Math.PI * 2); ctx.fillStyle = "rgba(0,0,0,.4)"; ctx.fill();
      const gradient = ctx.createRadialGradient(p.x - 3, p.y - 4, 1, p.x, p.y, 10 * p.s);
      gradient.addColorStop(0, "#fff"); gradient.addColorStop(0.6, "#d8dde0"); gradient.addColorStop(1, "#555e65");
      ctx.beginPath(); ctx.arc(p.x, p.y - 3, 8 * p.s, 0, Math.PI * 2); ctx.fillStyle = gradient; ctx.fill(); ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.4; ctx.stroke();
    }

    ctx.fillStyle = "rgba(5,8,6,.72)"; ctx.fillRect(18, 18, 270, 48);
    ctx.fillStyle = "#b7f36b"; ctx.font = "bold 12px Arial"; ctx.textAlign = "left";
    ctx.fillText("BCL 3D REPLAY  /  " + (camera.toUpperCase()), 30, 38);
    ctx.fillStyle = "#e3eae3"; ctx.font = "11px Arial";
    ctx.fillText("Frame " + (currentIndex + 1) + " · " + players.length + " visual player detections", 30, 55);
  }, [frame, players, ball, ballTrail, showBallTrail, showTrackIds, selectedPlayer, camera, yaw, zoom, homeKit, awayKit, currentIndex]);

  const format = (s: number) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
  const selected = matches.find(m => m.id === matchId);
  const saveVar = async () => {
    setVarSave("Saving review…");
    try {
      const response = await fetch(API + "/api/var/incidents", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ match_id: matchId, minute: format(time), incident_type: "Goal-line review", description: "Manual 3D replay review at " + format(time) + ". The displayed position is a projection of image-space detections, not calibrated goal-line evidence.", decision: varDecision }) });
      if (!response.ok) throw new Error("Could not save VAR review.");
      setVarSave("Saved to the VAR incident log.");
    } catch (e) { setVarSave(e instanceof Error ? e.message : "Could not save VAR review."); }
  };

  return <section style={{ display: "grid", gap: 14 }}>
    <div style={panel}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
        <div><div style={{ fontSize: 10, letterSpacing: 2, color: "#b7f36b" }}>BCL / VIDEO-DERIVED RECONSTRUCTION</div><h2 style={{ fontSize: 20, margin: "5px 0" }}>3D Match Studio</h2><div style={{ ...muted, fontSize: 11 }}>Block-style player models and ball positions projected from detected video coordinates.</div></div>
        <select aria-label="Select match" value={matchId} onChange={e => setMatchId(e.target.value)} style={{ background: "#0b0f0c", color: "#f4f5f2", border: "1px solid #354039", borderRadius: 8, padding: 10, minWidth: 230 }}>{matches.map(m => <option key={m.id} value={m.id}>{m.home_team} vs {m.away_team} · {m.title}</option>)}</select>
      </div>
    </div>

    {error && <div role="alert" style={{ ...panel, color: "#ffb4a9", borderColor: "#70423c" }}>{error}</div>}
    {loading && <div style={{ ...panel, ...muted }}>Loading tracking frames and secure match playback…</div>}

    <div style={{ display: "grid", gridTemplateColumns: "minmax(0,1.7fr) minmax(250px,.7fr)", gap: 14, alignItems: "start" }}>
      <div style={{ ...panel, overflow: "hidden" }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
          <b style={{ fontSize: 12, letterSpacing: 1 }}>3D MATCH REPLAY</b>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{["Broadcast", "Bird's-eye", "Touchline", "Behind goal"].map(c => <button key={c} onClick={() => setCamera(c)} style={{ ...btn, borderColor: camera === c ? "#b7f36b" : "#3a493d", color: camera === c ? "#b7f36b" : "#e9eee9" }}>{c}</button>)}</div>
        </div>
        <div style={{ background: "radial-gradient(ellipse at center,#26382d,#090d0a 78%)", borderRadius: 10, overflow: "hidden", border: "1px solid #2d3a30" }}>
          <canvas ref={sceneRef} width={1100} height={650} aria-label="3D-style tactical replay showing detected Roblox players and ball" style={{ width: "100%", height: "auto", display: "block" }} />
        </div>
        {!frame && !loading && <div style={{ padding: 16, ...muted, fontSize: 12 }}>No tracking frames are available for this match yet. Run AI tracking from the Matches page first.</div>}
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 12 }}>
          <button style={btn} onClick={() => seek(0)}>Start</button><button style={accent} onClick={() => setPlaying(v => !v)} disabled={!frames.length}>{playing ? "Pause" : "Play"}</button><button style={btn} onClick={() => seek(time - 3)}>J · −3s</button><button style={btn} onClick={() => seek(time + 3)}>L · +3s</button>
          <label style={{ fontSize: 11, color: "#c3ccc4", display: "flex", alignItems: "center", gap: 7 }}><input type="checkbox" checked={showBallTrail} onChange={e => setShowBallTrail(e.target.checked)} /> Ball-follow line</label>
          <label style={{ fontSize: 11, color: "#c3ccc4", display: "flex", alignItems: "center", gap: 7 }}><input type="checkbox" checked={showTrackIds} onChange={e => setShowTrackIds(e.target.checked)} /> Track IDs</label>
          <label style={{ fontSize: 11, color: "#c3ccc4", display: "flex", alignItems: "center", gap: 7 }}><input type="checkbox" checked={var3d} onChange={e => setVar3d(e.target.checked)} /> 3D VAR</label>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12 }}><span style={{ fontSize: 11, color: "#b7f36b", fontVariantNumeric: "tabular-nums" }}>{format(time)}</span><input aria-label="Match timeline" type="range" min="0" max={maxTime} step=".05" value={Math.min(time, maxTime)} onChange={e => seek(Number(e.target.value))} style={{ flex: 1, accentColor: "#b7f36b" }} /><span style={{ fontSize: 11, ...muted }}>{format(maxTime)}</span></div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(145px,1fr))", gap: 9, marginTop: 13 }}>
          <label style={{ fontSize: 10, ...muted }}>CAMERA ROTATION<input type="range" min="-90" max="90" value={yaw} onChange={e => setYaw(Number(e.target.value))} style={{ display: "block", width: "100%" }} /></label>
          <label style={{ fontSize: 10, ...muted }}>ZOOM<input type="range" min=".65" max="1.5" step=".05" value={zoom} onChange={e => setZoom(Number(e.target.value))} style={{ display: "block", width: "100%" }} /></label>
          <label style={{ fontSize: 10, ...muted }}>HOME KIT<input type="color" value={homeKit} onChange={e => setHomeKit(e.target.value)} style={{ display: "block", width: "100%", height: 30, background: "transparent", border: 0 }} /></label>
          <label style={{ fontSize: 10, ...muted }}>AWAY KIT<input type="color" value={awayKit} onChange={e => setAwayKit(e.target.value)} style={{ display: "block", width: "100%", height: 30, background: "transparent", border: 0 }} /></label>
          <button style={btn} onClick={() => { setYaw(0); setZoom(1); setCamera("Broadcast"); }}>Reset camera · R</button>
        </div>
        {videoUrl && <details style={{ marginTop: 12 }}><summary style={{ fontSize: 11, color: "#b7f36b", cursor: "pointer" }}>Open original match footage</summary><video ref={videoRef} src={videoUrl} controls playsInline style={{ width: "100%", marginTop: 8, borderRadius: 8, background: "#000" }} onTimeUpdate={e => { if (playing) setTime(e.currentTarget.currentTime); }} /></details>}
      </div>

      <div style={{ display: "grid", gap: 12 }}>
        {var3d && <div style={panel}>
          <b style={{ fontSize: 11, letterSpacing: 1, color: "#b7f36b" }}>3D VAR REVIEW CENTRE</b>
          <p style={{ fontSize: 11, lineHeight: 1.6, ...muted }}>Review the selected frame and its detected ball location. This is a visual review aid, not calibrated goal-line technology. A single uncalibrated camera cannot prove whether the entire ball crossed the line.</p>
          <div style={{ background: "#0b0f0c", border: "1px solid #303b32", borderRadius: 8, padding: 12 }}>
            <div style={{ fontSize: 10, ...muted }}>SELECTED FRAME · {format(time)}</div>
            <div style={{ fontSize: 20, fontWeight: 800, marginTop: 5 }}>{ball ? "Ball detected" : "No ball detection"}</div>
            <div style={{ fontSize: 11, ...muted, marginTop: 5 }}>{ball ? "Image position: " + Math.round(ball.center[0] / Math.max(1, frame?.width || 1) * 100) + "% across · " + Math.round(ball.center[1] / Math.max(1, frame?.height || 1) * 100) + "% down" : "No ball evidence is available at this timestamp."}</div>
          </div>
          <label style={{ display: "block", fontSize: 10, ...muted, marginTop: 10 }}>REVIEW DECISION<select value={varDecision} onChange={e => setVarDecision(e.target.value)} style={{ display: "block", width: "100%", marginTop: 5, ...btn, background: "#0b0f0c" }}><option>Pending review</option><option>Goal — whole ball crossed</option><option>No goal — ball did not cross</option><option>Inconclusive — angle insufficient</option></select></label>
          <button style={{ ...accent, width: "100%", marginTop: 10 }} onClick={saveVar}>Save VAR decision</button>
          <div style={{ fontSize: 10, ...muted, marginTop: 8 }}>{varSave || "Human review required. The replay projection is not calibrated evidence."}</div>
        </div>}

        <div style={panel}>
          <b style={{ fontSize: 11, letterSpacing: 1, color: "#b7f36b" }}>FRAME INSPECTOR</b>
          {loading ? <p style={{ fontSize: 12, ...muted }}>Loading match tracking…</p> : error ? <p style={{ fontSize: 12, color: "#ffb4a9" }}>{error}</p> : <>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}>
              <div><div style={{ fontSize: 25, fontWeight: 800 }}>{players.length}</div><div style={{ fontSize: 10, ...muted }}>Player detections</div></div>
              <div><div style={{ fontSize: 25, fontWeight: 800 }}>{ball ? "YES" : "NO"}</div><div style={{ fontSize: 10, ...muted }}>Ball in frame</div></div>
            </div>
            <div style={{ borderTop: "1px solid #252c27", marginTop: 12, paddingTop: 10, fontSize: 11, ...muted }}>Frame {frames.length ? currentIndex + 1 : 0} / {frames.length} · {format(time)}</div>
            <div style={{ display: "grid", gap: 5, marginTop: 10, maxHeight: 210, overflowY: "auto" }}>{players.map(p => <button key={p.track_id} onClick={() => setSelectedPlayer(selectedPlayer === p.track_id ? null : p.track_id)} style={{ ...btn, textAlign: "left", borderColor: selectedPlayer === p.track_id ? "#b7f36b" : "#303b32", color: selectedPlayer === p.track_id ? "#b7f36b" : "#e9eee9" }}>Player ID {p.track_id} · {Math.round(p.confidence * 100)}% confidence</button>)}</div>
          </>}
        </div>

        <div style={panel}>
          <b style={{ fontSize: 11, letterSpacing: 1, color: "#b7f36b" }}>PLAYER INSPECTOR</b>
          {selectedPlayer === null ? <p style={{ fontSize: 11, ...muted }}>Select a detected player above to inspect their track.</p> : <>
            <div style={{ fontSize: 22, fontWeight: 800, marginTop: 10 }}>ID {selectedPlayer}</div>
            <div style={{ fontSize: 11, ...muted, marginTop: 4 }}>{selectedDetection ? "Visible in selected frame" : "Not detected in selected frame"}</div>
            <div style={{ borderTop: "1px solid #252c27", marginTop: 10, paddingTop: 10, fontSize: 11 }}>Frames observed: <b>{selectedHistory.length}</b></div>
            <div style={{ fontSize: 11, marginTop: 6 }}>Image-space movement: <b>{selectedMovement.toFixed(1)} px</b></div>
            <div style={{ fontSize: 10, ...muted, marginTop: 6 }}>This is pixel movement, not metres or measured running speed. Player identity and team assignment are not yet verified.</div>
          </>}
        </div>

        <div style={panel}>
          <b style={{ fontSize: 11, letterSpacing: 1, color: "#b7f36b" }}>TRACKING SUMMARY</b>
          {tracking ? <>{[["Player detections", tracking.player_detection_count], ["Ball detections", tracking.ball_detection_count], ["Frames analysed", tracking.frames_analysed], ["Sample interval", tracking.sample_interval_seconds + "s"]].map(([k, v]) => <div key={String(k)} style={{ display: "flex", justifyContent: "space-between", gap: 8, borderTop: "1px solid #252c27", padding: "10px 0", fontSize: 11 }}><span style={muted}>{k}</span><b>{v}</b></div>)}</> : <p style={{ fontSize: 12, ...muted }}>No tracking data loaded.</p>}
        </div>
        <div style={panel}><b style={{ fontSize: 11, letterSpacing: 1, color: "#b7f36b" }}>CONTROLS</b><p style={{ fontSize: 11, lineHeight: 1.8, ...muted, marginBottom: 0 }}>Space: play / pause<br />J / L: back / forward 3 seconds<br />← / →: previous / next sample<br />R: reset camera<br />Use camera presets, rotation and zoom to inspect the scene.</p></div>
      </div>
    </div>

    {tracking && <div style={{ ...panel, fontSize: 11, lineHeight: 1.7, ...muted }}>Tracking source: {tracking.model}. Player positions are projected from source-video image coordinates onto a pitch-shaped 3D display; they are not calibrated pitch coordinates. The block-style models are visual representations of anonymous detections, not confirmed Roblox avatars or registered players. {tracking.frames_truncated ? "The processing frame limit was reached." : "All sampled frames from this processed clip are available."} {tracking.ball_detection_count === 0 ? "No ball detections were recorded, so no ball-follow path can be drawn." : "The ball-follow path uses only recorded ball detections."}</div>}
  </section>;
}
