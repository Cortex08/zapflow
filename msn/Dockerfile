FROM python:3.12-slim
WORKDIR /app
# biblioteca da API privada do Facebook (Messenger). A "facebook-chat-api" que estava aqui
# antes não existe no PyPI (pip install sempre falhava, o serviço nem chegava a subir); a
# "fca-unofficial" (tentativa seguinte) também não serve — só tem a descrição lá no PyPI,
# nenhum código de verdade dentro do pacote. "fbapy" foi conferida linha por linha e tem
# código real que funciona. libmagic é dependência de sistema dela (usada só se a gente
# mandasse anexo/imagem, o que não é o caso aqui — mas sem ela o import já quebra).
RUN apt-get update && apt-get install -y --no-install-recommends libmagic1 \
    && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir "fbapy" requests
COPY service.py .
ENV MSN_DATA_DIR=/data/msn MSN_PORT=8091 PYTHONUNBUFFERED=1
VOLUME /data/msn
EXPOSE 8091
CMD ["python", "service.py"]
