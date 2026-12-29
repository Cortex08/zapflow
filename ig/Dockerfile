FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir "instagrapi>=2.1,<3" pillow
COPY service.py .
ENV IG_DATA_DIR=/data/ig IG_PORT=8090 PYTHONUNBUFFERED=1
VOLUME /data/ig
EXPOSE 8090
CMD ["python", "service.py"]
