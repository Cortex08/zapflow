FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production DATA_DIR=/data PORT=3000
COPY package.json server.js testar-ia.js ./
COPY lib ./lib
COPY public ./public
# arquivos que o painel oferece para baixar (página Instalação)
COPY ig ./ig
COPY msn ./msn
COPY docker-compose.yml docker-compose.gpu.yml docker-compose.msn.yml Dockerfile .dockerignore .env.example README.md iniciar.bat iniciar.sh parar.bat parar.sh INSTALAR-ZAPFLOW.bat instalar.ps1 abrir.bat VERIFICAR-CANAIS.bat ligar-acesso-remoto.bat desligar-acesso-remoto.bat ligar-acesso-remoto.sh desligar-acesso-remoto.sh ./
RUN mkdir -p /data /backups && chown -R node:node /data /backups /app
USER node
VOLUME /data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
