"""Lightweight YOLOv8 ONNX detection and frame-to-frame association for football footage.

COCO classes used: person (0), sports ball (32). Coordinates are image-space pixels,
not calibrated pitch coordinates. IDs are short-lived visual tracks, not player identities.
"""
from __future__ import annotations

import os
import urllib.request
from collections import defaultdict
from pathlib import Path

import cv2
import numpy as np

MODEL_PATH = os.getenv("BCL_YOLO_MODEL", "/models/yolov8n.onnx")
MODEL_URL = os.getenv(
    "BCL_YOLO_MODEL_URL",
    "https://huggingface.co/Kalray/yolov8/resolve/main/yolov8n.onnx",
)
INPUT_SIZE = 640


def _model():
    path = Path(MODEL_PATH)
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix(".download")
        urllib.request.urlretrieve(MODEL_URL, temporary)
        if temporary.stat().st_size < 1_000_000:
            temporary.unlink(missing_ok=True)
            raise RuntimeError("The object-detection model download was incomplete.")
        temporary.replace(path)
    net = cv2.dnn.readNetFromONNX(str(path))
    net.setPreferableBackend(cv2.dnn.DNN_BACKEND_OPENCV)
    net.setPreferableTarget(cv2.dnn.DNN_TARGET_CPU)
    return net


def _iou(a, b):
    x1, y1 = max(a[0], b[0]), max(a[1], b[1])
    x2, y2 = min(a[2], b[2]), min(a[3], b[3])
    intersection = max(0, x2 - x1) * max(0, y2 - y1)
    area_a = max(0, a[2] - a[0]) * max(0, a[3] - a[1])
    area_b = max(0, b[2] - b[0]) * max(0, b[3] - b[1])
    return intersection / max(1.0, area_a + area_b - intersection)


def _detect(net, frame, confidence=0.30):
    height, width = frame.shape[:2]
    blob = cv2.dnn.blobFromImage(
        frame, 1 / 255.0, (INPUT_SIZE, INPUT_SIZE),
        swapRB=True, crop=False,
    )
    net.setInput(blob)
    output = net.forward()
    output = np.squeeze(output)
    if output.ndim != 2:
        raise RuntimeError(f"Unexpected detector output shape: {output.shape}")
    if output.shape[0] < output.shape[1]:
        output = output.T
    sx, sy = width / INPUT_SIZE, height / INPUT_SIZE
    boxes, scores, classes = [], [], []
    for row in output:
        class_scores = row[4:]
        class_id = int(np.argmax(class_scores))
        if class_id not in (0, 32):
            continue
        score = float(class_scores[class_id])
        threshold = 0.24 if class_id == 32 else confidence
        if score < threshold:
            continue
        cx, cy, bw, bh = map(float, row[:4])
        x1 = max(0, int((cx - bw / 2) * sx))
        y1 = max(0, int((cy - bh / 2) * sy))
        x2 = min(width, int((cx + bw / 2) * sx))
        y2 = min(height, int((cy + bh / 2) * sy))
        if x2 <= x1 or y2 <= y1:
            continue
        boxes.append([x1, y1, x2, y2])
        scores.append(score)
        classes.append(class_id)
    detections = []
    for class_id in (0, 32):
        indexes = [i for i, c in enumerate(classes) if c == class_id]
        if not indexes:
            continue
        local = cv2.dnn.NMSBoxes(
            [ [boxes[i][0], boxes[i][1], boxes[i][2] - boxes[i][0], boxes[i][3] - boxes[i][1]] for i in indexes ], [scores[i] for i in indexes],
            0.20, 0.45,
        )
        for selected in np.array(local).reshape(-1) if len(local) else []:
            i = indexes[int(selected)]
            detections.append({
                "class": "player" if class_id == 0 else "ball",
                "bbox": boxes[i],
                "confidence": round(scores[i], 3),
            })
    return detections


def analyse_video(video_path: str, sample_seconds: float = 1.0, max_frames: int = 2400):
    """Detect people and ball at sampled frames; associate detections using IoU."""
    net = _model()
    capture = cv2.VideoCapture(video_path)
    if not capture.isOpened():
        raise RuntimeError("OpenCV could not decode this match video.")
    fps = capture.get(cv2.CAP_PROP_FPS) or 25.0
    total = capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0
    duration = total / fps if total else 0
    interval = max(1, int(round(fps * sample_seconds)))
    frames, tracks = [], {}
    next_id = 1
    frame_index = 0
    sampled = 0
    last_seen = {}
    while sampled < max_frames:
        ok, frame = capture.read()
        if not ok:
            break
        current = frame_index
        frame_index += 1
        if current % interval:
            continue
        timestamp = current / fps
        detections = _detect(net, frame)
        active = []
        matched_this_frame = set()
        for detection in detections:
            box = detection["bbox"]
            best_id, best_score = None, 0.0
            for track_id, previous in tracks.items():
                if track_id in matched_this_frame or previous["class"] != detection["class"] or timestamp - last_seen.get(track_id, -99) > 2.5:
                    continue
                score = _iou(box, previous["bbox"])
                if score > best_score:
                    best_id, best_score = track_id, score
            if best_id is None or best_score < 0.12:
                best_id = next_id
                next_id += 1
            matched_this_frame.add(best_id)
            detection["track_id"] = best_id
            tracks[best_id] = {"class": detection["class"], "bbox": box}
            last_seen[best_id] = timestamp
            x1, y1, x2, y2 = box
            detection["center"] = [round((x1 + x2) / 2, 1), round((y1 + y2) / 2, 1)]
            active.append(detection)
        frames.append({
            "t": round(timestamp, 2),
            "width": int(frame.shape[1]),
            "height": int(frame.shape[0]),
            "detections": active,
        })
        sampled += 1
    capture.release()
    summary = defaultdict(int)
    visible = defaultdict(list)
    for frame in frames:
        for item in frame["detections"]:
            summary[item["class"]] += 1
            visible[item["track_id"]].append(frame["t"])
    player_tracks = [key for key, values in visible.items()
                     if any(item["class"] == "player" and item["track_id"] == key
                            for frame in frames for item in frame["detections"])]
    ball_tracks = [key for key, values in visible.items()
                   if any(item["class"] == "ball" and item["track_id"] == key
                          for frame in frames for item in frame["detections"])]
    return {
        "model": "YOLOv8n COCO pretrained detector",
        "sample_interval_seconds": round(interval / fps, 3),
        "video_duration_seconds": round(duration, 2),
        "frames_analysed": sampled,
        "frames_truncated": bool(duration and sampled * interval / fps < duration - 2),
        "player_detection_count": summary["player"],
        "ball_detection_count": summary["ball"],
        "visual_player_track_count": len(player_tracks),
        "visual_ball_track_count": len(ball_tracks),
        "tracks_are_anonymous": True,
        "coordinate_space": "source-video pixels; not pitch-calibrated",
        "frames": frames,
    }
