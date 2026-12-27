"""Roblox-friendly visual detection and lightweight tracking.

COCO YOLO is retained as one signal, but Roblox avatars are not COCO people.
A motion/shape fallback is used for blocky moving avatars and a circular-object
fallback for the larger in-game ball. Heuristic detections are labelled as such;
they are not guaranteed identities or calibrated pitch coordinates.
"""
from __future__ import annotations
import os, urllib.request
from collections import defaultdict
from pathlib import Path
import cv2
import numpy as np

MODEL_PATH=os.getenv("BCL_YOLO_MODEL","/models/yolov8n.onnx")
MODEL_URL=os.getenv("BCL_YOLO_MODEL_URL","https://huggingface.co/Kalray/yolov8/resolve/main/yolov8n.onnx")
INPUT_SIZE=640
BALL_MIN_RADIUS=int(os.getenv("BCL_BALL_MIN_RADIUS","4"))
BALL_MAX_RADIUS=int(os.getenv("BCL_BALL_MAX_RADIUS","54"))
PLAYER_MIN_AREA=int(os.getenv("BCL_PLAYER_MIN_AREA","100"))

def _model():
    path=Path(MODEL_PATH)
    if not path.exists():
        path.parent.mkdir(parents=True,exist_ok=True)
        tmp=path.with_suffix(".download")
        urllib.request.urlretrieve(MODEL_URL,tmp)
        if tmp.stat().st_size<1_000_000:
            tmp.unlink(missing_ok=True); raise RuntimeError("Detector model download incomplete.")
        tmp.replace(path)
    net=cv2.dnn.readNetFromONNX(str(path))
    net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
    net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
    return net

def _iou(a,b):
    x1,y1=max(a[0],b[0]),max(a[1],b[1]); x2,y2=min(a[2],b[2]),min(a[3],b[3])
    inter=max(0,x2-x1)*max(0,y2-y1)
    aa=max(0,a[2]-a[0])*max(0,a[3]-a[1]); ab=max(0,b[2]-b[0])*max(0,b[3]-b[1])
    return inter/max(1.0,aa+ab-inter)

def _yolo(net,frame):
    h,w=frame.shape[:2]
    blob=cv2.dnn.blobFromImage(frame,1/255.0,(INPUT_SIZE,INPUT_SIZE),swapRB=True,crop=False)
    net.setInput(blob); out=np.squeeze(net.forward())
    if out.ndim!=2: return []
    if out.shape[0]<out.shape[1]: out=out.T
    sx,sy=w/INPUT_SIZE,h/INPUT_SIZE; found=[]
    for row in out:
        scores=row[4:]; cls=int(np.argmax(scores))
        if cls not in (0,32): continue
        conf=float(scores[cls])
        if conf<(0.25 if cls==32 else 0.30): continue
        cx,cy,bw,bh=map(float,row[:4])
        box=[max(0,int((cx-bw/2)*sx)),max(0,int((cy-bh/2)*sy)),min(w,int((cx+bw/2)*sx)),min(h,int((cy+bh/2)*sy))]
        if box[2]<=box[0] or box[3]<=box[1]: continue
        found.append({"class":"player" if cls==0 else "ball","bbox":box,"confidence":round(conf,3),"method":"yolov8"})
    return found

def _roblox_fallback(frame, foreground):
    """Find large circular moving objects and compact blocky moving avatar blobs."""
    h,w=frame.shape[:2]; result=[]
    gray=cv2.cvtColor(frame,cv2.COLOR_BGR2GRAY)
    blur=cv2.GaussianBlur(gray,(9,9),1.5)
    circles=cv2.HoughCircles(blur,cv2.HOUGH_GRADIENT,dp=1.2,minDist=max(12,int(min(w,h)*0.018)),
        param1=95,param2=25,minRadius=BALL_MIN_RADIUS,maxRadius=min(BALL_MAX_RADIUS,max(5,min(w,h)//7)))
    if circles is not None:
        for x,y,r in np.round(circles[0]).astype(int):
            if x-r<0 or y-r<0 or x+r>=w or y+r>=h: continue
            # Prefer high-contrast circular objects; avoid very large UI circles.
            patch=gray[y-r:y+r+1,x-r:x+r+1]
            if patch.size and float(np.std(patch))>12:
                result.append({"class":"ball","bbox":[x-r,y-r,x+r,y+r],"confidence":0.34,"method":"circle-heuristic"})
    contours,_=cv2.findContours(foreground,cv2.RETR_EXTERNAL,cv2.CHAIN_APPROX_SIMPLE)
    for c in contours:
        x,y,bw,bh=cv2.boundingRect(c); area=cv2.contourArea(c)
        if area<PLAYER_MIN_AREA or bh<16 or bw<7: continue
        ratio=bw/max(1,bh)
        if ratio<0.18 or ratio>1.65 or area>w*h*0.08: continue
        # Avoid near-circular blobs (candidate ball) and extremely flat shadows.
        if bw>0 and bh>0 and 0.72<ratio<1.35 and area<350: continue
        result.append({"class":"player","bbox":[x,y,x+bw,y+bh],"confidence":0.25,"method":"motion-shape"})
    return result

def _nms(items, threshold=0.48):
    kept=[]
    for cls in ("player","ball"):
        candidates=sorted([d for d in items if d["class"]==cls],key=lambda d:d["confidence"],reverse=True)
        chosen=[]
        for d in candidates:
            if all(_iou(d["bbox"],p["bbox"])<threshold for p in chosen): chosen.append(d)
        kept.extend(chosen)
    return kept

def analyse_video(video_path:str,sample_seconds:float=0.2,max_frames:int=6000):
    net=_model(); cap=cv2.VideoCapture(video_path)
    if not cap.isOpened(): raise RuntimeError("OpenCV could not decode this match video.")
    fps=cap.get(cv2.CAP_PROP_FPS) or 25.0; total=cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    duration=total/fps if total else 0; interval=max(1,int(round(fps*sample_seconds)))
    bg=cv2.createBackgroundSubtractorMOG2(history=120,varThreshold=32,detectShadows=False)
    frames=[]; tracks={}; last_seen={}; next_id=1; index=0; sampled=0
    while sampled<max_frames:
        ok,frame=cap.read()
        if not ok: break
        current=index; index+=1
        if current%interval: continue
        mask=bg.apply(frame,learningRate=0.015)
        mask=cv2.medianBlur(mask,5)
        mask=cv2.morphologyEx(mask,cv2.MORPH_OPEN,np.ones((3,3),np.uint8))
        detections=_yolo(net,frame)
        fallbacks=_roblox_fallback(frame,mask)
        # Keep the shape fallback when YOLO does not cover the same object.
        for d in fallbacks:
            if not any(x["class"]==d["class"] and _iou(x["bbox"],d["bbox"])>0.25 for x in detections):
                detections.append(d)
        detections=_nms(detections)
        active=[]; matched=set(); timestamp=current/fps
        for d in detections:
            box=d["bbox"]; x1,y1,x2,y2=box
            cx,cy=(x1+x2)/2,(y1+y2)/2
            bw,bh=max(1,x2-x1),max(1,y2-y1)
            best=None; best_cost=1e9
            # Associate against a short motion prediction, not IoU alone. This is
            # especially important for the faster ball, which may move many pixels
            # between sampled frames and have almost no overlapping boxes.
            for tid,prev in tracks.items():
                gap=timestamp-last_seen.get(tid,-99)
                if tid in matched or prev["class"]!=d["class"] or gap<=0 or gap>1.2: continue
                pcx,pcy=prev["center"]
                pvx,pvy=prev.get("velocity",(0.0,0.0))
                predicted=(pcx+pvx*gap,pcy+pvy*gap)
                distance=float(np.hypot(cx-predicted[0],cy-predicted[1]))
                diag=max(12.0,float(np.hypot(bw,bh)),float(np.hypot(prev["bbox"][2]-prev["bbox"][0],prev["bbox"][3]-prev["bbox"][1])))
                # Allow faster movement for the ball while still rejecting distant
                # unrelated circles; player association favours body-shape continuity.
                limit= max(34.0,diag*2.8) if d["class"]=="ball" else max(26.0,diag*1.45)
                if distance>limit: continue
                old_box=prev["bbox"]
                old_area=max(1,(old_box[2]-old_box[0])*(old_box[3]-old_box[1]))
                area_ratio=max(1.0,(bw*bh)/old_area,old_area/(bw*bh))
                shape_penalty=min(1.0,abs((bw/bh)-(old_box[2]-old_box[0])/max(1,old_box[3]-old_box[1])))
                cost=distance/limit + 0.18*min(2.0,area_ratio-1.0) + 0.12*shape_penalty - 0.12*_iou(box,old_box)
                if cost<best_cost:
                    best,best_cost=tid,cost
            if best is None or best_cost>1.05:
                best=next_id; next_id+=1
                velocity=(0.0,0.0)
            else:
                prev=tracks[best]; dt=max(0.001,timestamp-last_seen[best])
                measured=((cx-prev["center"][0])/dt,(cy-prev["center"][1])/dt)
                old_velocity=prev.get("velocity",(0.0,0.0))
                velocity=(0.55*old_velocity[0]+0.45*measured[0],0.55*old_velocity[1]+0.45*measured[1])
            matched.add(best)
            tracks[best]={"class":d["class"],"bbox":box,"center":(cx,cy),"velocity":velocity}
            last_seen[best]=timestamp
            d["track_id"]=best; d["center"]=[round(cx,1),round(cy,1)]
            d["track_velocity_pixels_per_second"]=[round(velocity[0],1),round(velocity[1],1)]
            active.append(d)
        frames.append({"t":round(timestamp,3),"width":int(frame.shape[1]),"height":int(frame.shape[0]),"detections":active})
        sampled+=1
    cap.release()
    counts=defaultdict(int); ids=defaultdict(set); methods=defaultdict(int)
    for fr in frames:
        for d in fr["detections"]:
            counts[d["class"]]+=1; ids[d["class"]].add(d["track_id"]); methods[d.get("method","unknown")]+=1
    return {
      "model":"YOLOv8n + Roblox motion/shape and circular-ball heuristics",
      "sample_interval_seconds":round(interval/fps,3),"video_duration_seconds":round(duration,2),
      "frames_analysed":sampled,"frames_truncated":bool(duration and sampled*interval/fps<duration-2),
      "player_detection_count":counts["player"],"ball_detection_count":counts["ball"],
      "visual_player_track_count":len(ids["player"]),"visual_ball_track_count":len(ids["ball"]),
      "detection_methods":dict(methods),"tracks_are_anonymous":True,
      "coordinate_space":"source-video pixels; camera/pitch calibration required for pitch coordinates",
      "roblox_mode":True,"frames":frames
    }
