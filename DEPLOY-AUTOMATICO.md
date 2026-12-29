# Deploy automático (configuração única)

A partir de agora, sempre que o código mudar nesse repositório (branch `main`), o
GitHub sozinho builda as imagens novas e manda a Hostinger atualizar o servidor.
Não precisa mais de SFTP nem rodar `docker compose up -d --build` na mão.

Só falta fazer isso UMA vez, direto no GitHub (nunca precisa colar senha aqui no chat):

## 1. Criar a chave da API da Hostinger
1. Entre em https://hpanel.hostinger.com → clique no seu nome (canto superior direito) → **Conta** → **API**.
2. Crie um novo token com permissão de **VPS**.
3. Copie o token (só aparece uma vez).

## 2. Adicionar os "Secrets" no repositório do GitHub
Vá em `https://github.com/Cortex08/zapflow` → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**, e crie um secret pra cada linha abaixo. O valor de cada um é exatamente o que já está hoje no arquivo `.env` do servidor (`/opt/zapflow/.env`):

| Nome do secret       | Valor (pegue do `.env` do servidor) |
|-----------------------|--------------------------------------|
| `HOSTINGER_API_KEY`  | o token que você criou no passo 1    |
| `EVOLUTION_API_KEY`  | valor de `EVOLUTION_API_KEY`         |
| `ADMIN_USER`         | valor de `ADMIN_USER`                |
| `ADMIN_PASS`         | valor de `ADMIN_PASS`                |
| `IG_API_KEY`         | valor de `IG_API_KEY`                |
| `POSTGRES_PASSWORD`  | valor de `POSTGRES_PASSWORD`         |
| `CRM_TOKEN`          | valor de `CRM_TOKEN` (ou deixe vazio)|

## 3. Deixar os pacotes de imagem públicos (uma vez só)
Depois que o primeiro deploy automático rodar, vá em `https://github.com/Cortex08?tab=packages`,
abra `zapflow` e `zapflow-ig`, entre em **Package settings** (no final da página) e mude a
visibilidade pra **Public**. Isso é necessário pra Hostinger conseguir baixar a imagem sem senha.
(Não tem nenhum dado sensível na imagem — só o código já compilado.)

## Depois disso?
Nada. Toda atualização de código vira deploy sozinho: builda, publica e atualiza o servidor,
sem SFTP e sem rodar comando nenhum. Só acompanhar em
`https://github.com/Cortex08/zapflow/actions`.
