FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 BCL_YOLO_MODEL=/models/yolov8n.onnx
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN mkdir -p /models && curl -fL --retry 3 https://huggingface.co/Kalray/yolov8/resolve/main/yolov8n.onnx -o /models/yolov8n.onnx && test -s /models/yolov8n.onnx
COPY app ./app
EXPOSE 8000
CMD ["sh","-c","uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
