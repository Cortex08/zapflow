# ZapFlow

Painel de disparos em massa para WhatsApp, em preto e prata com superfícies de vidro, com **a Evolution API já integrada**.
Conecte vários celulares de uma vez pelo QR code, monte campanhas com rodízio entre os números e acompanhe tudo em tempo real.

## O que tem

| Área | O que faz |
|---|---|
| **Conexões** | Cria várias instâncias de uma vez e mostra todos os QR codes lado a lado. Também aceita código de pareamento. Cada número fica logado, com limite diário e chave "usar nas campanhas". Detecta quedas sozinho. |
| **Campanhas** | Rodízio entre os números (cada um com seu próprio ritmo, em paralelo), intervalo aleatório, pausa a cada N mensagens, janela de horário (ex.: 8h–20h), agendamento, pausar/retomar/cancelar, reenviar falhas, mídia (imagem, vídeo, áudio, PDF). |
| **Mensagem** | `{{nome}}`, `{{primeiro_nome}}`, `{{saudacao}}`, qualquer coluna do CSV (`{{cidade}}`), padrão `{{nome:amigo}}`, variações `{Oi\|Olá}` e várias versões do texto separadas por uma linha `---`. Prévia ao vivo. |
| **Buscar empresas** | Escolha o tipo de empresa (ex.: papelarias) e a cidade, defina a quantidade (10, 50, 100, outra, ou **todos**) e o sistema pega os telefones pelo Google Maps. Separa celular de fixo, mostra nota e endereço, exporta CSV e importa direto para uma lista de contatos (com `{{endereco}}`, `{{cidade}}`, `{{categoria}}`), já conferindo quem tem WhatsApp. |
| **Contatos** | Listas, importação por CSV/colar, normalização de números (DDI 55, nono dígito), duplicados, validação de quem tem WhatsApp, descadastro. |
| **Conversas** | Respostas dos contatos em tempo real, com resposta pelo painel. Quem responde `SAIR` (configurável) é removido dos próximos disparos automaticamente. |
| **Extras** | Modelos, envio rápido, painel com gráfico, entrega/leitura via webhook, atividade em tempo real, login com senha, busca rápida (Ctrl+K), tema único preto/prata, funciona no celular. |

## Como o painel é organizado

O menu lateral é um **mapa do negócio**, dividido em cinco blocos:

| Bloco | Telas |
|---|---|
| **Visão geral** | Painel, Resultados, Atividade |
| **Canais** | WhatsApp, Instagram, Messenger |
| **Disparo** | Campanhas, Contatos, Modelos, Envio rápido, Buscar empresas |
| **Atendimento** | Atendimento, Conversas, Atendente IA |
| **Sistema** | Equipe, Instalação, Configurações, Minha conta |

Cada canal tem **abas** dentro da própria tela: **WhatsApp** → *Números* | *Saúde dos chips*;
**Instagram** → *Contas* | *Automações*. As abas ficam logo abaixo do título da página.

Para pular direto para uma tela, use **Ctrl+K** (ou o campo "Ir para…" no menu): digite e escolha.

**Identidade visual:** preto profundo com detalhes de prata e superfícies de vidro. A cor é
reservada para **estado** — verde = conectado/online, âmbar = atenção, vermelho = erro. O que
marca ação ou posição atual é sempre prata.

## Instalação em um clique

Extraia o `.zip` e rode o instalador: **`iniciar.bat`** (Windows, duplo clique) ou **`./iniciar.sh`** (Linux/Mac/VPS).
Ele confere se o Docker está instalado (e oferece instalar), cria o `.env` com senhas aleatórias, sobe tudo e abre o painel, mostrando usuário e senha. Para desligar: `parar.bat` / `./parar.sh`.

Dentro do painel, a página **Instalação** (menu lateral) baixa tudo isso: o projeto completo em `.zip`, os instaladores, o `docker-compose.yml` e um `.env` pronto com senhas novas.

## Instalação manual (Docker)

Precisa de Docker com Compose.

```bash
cp .env.example .env        # edite: EVOLUTION_API_KEY, POSTGRES_PASSWORD, ADMIN_PASS
docker compose up -d --build
```

Abra **http://localhost:3000**, entre com `ADMIN_USER` / `ADMIN_PASS` e vá em **Conexões → Conectar celulares**.
No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho.

O compose sobe 4 serviços: `zapflow` (painel + API), `evolution` (Evolution API), `postgres` e `redis`.
A Evolution só escuta em `127.0.0.1:8080` (Manager em `/manager`). O ZapFlow já vem apontado para ela e registra os webhooks sozinho, sem configuração manual.

## Instalação sem Docker

Precisa de **Node 22.13 ou mais novo** (usa o SQLite embutido; nenhuma dependência para instalar).

```bash
EVOLUTION_URL=http://SEU-SERVIDOR:8080 EVOLUTION_API_KEY=sua-chave PUBLIC_URL=http://IP-DESTE-SERVIDOR:3000 \
ADMIN_PASS=uma-senha-forte npm start
```

`PUBLIC_URL` é o endereço pelo qual a **Evolution enxerga o ZapFlow** (ela envia os webhooks para lá). Tudo isso também pode ser ajustado depois em **Configurações**.

## Instagram (não oficial)

Funciona com **usuário e senha** (sem a API oficial da Meta), por um serviço Python separado (`ig/`, usa a biblioteca instagrapi) que sobe junto no Docker Compose. Defina `IG_API_KEY` no `.env`.

- **Contas:** aba *Instagram* → *Adicionar conta*. Aceita 2FA e proxy por conta. A sessão fica salva e a senha é guardada criptografada para entrar de novo sozinho.
- **DM em massa:** crie uma lista com o canal *Instagram* (um `@usuario` por linha, ou `Nome;@usuario`) e use em *Campanhas*. Só texto. Rodízio entre as contas, intervalos, pausas, janela de horário e limite diário, como no WhatsApp.
- **Comentário → DM:** quem comentar uma palavra-chave (ou qualquer coisa) em uma publicação ou nas últimas 5 recebe uma DM. Uma DM por pessoa por automação.
- **Curtida → DM:** quem curtir depois de ativar a automação recebe a DM (quem já tinha curtido antes é ignorado).
- **Caixa de entrada:** as respostas aparecem em *Conversas*, junto com as do WhatsApp. Responder `SAIR` tira o perfil das listas.
- Variáveis na mensagem: `{{primeiro_nome}}`, `{{usuario}}`, `{{comentario}}` (só automação de comentário) e variações `{Oi|Olá}`.

**Riscos:** isso viola os termos do Instagram e as contas podem ser limitadas ou banidas. Use contas secundárias, comece com 20 a 40 DMs por dia, intervalos longos (45 s ou mais), textos variados e um proxy por conta. Quem não segue você recebe a DM em "solicitações de mensagem". Se o Instagram pedir verificação, aprove no app do celular e clique em *Entrar* na conta.

Testar sem Instagram real: `node dev/smoke-ig.js` (sobe um Instagram simulado, `dev/mock-ig.js`).

## Messenger (não oficial)

Atende quem escreve pela **página do Facebook no Messenger**, pelo mesmo caminho do Instagram: um serviço Python separado (`msn/`, usa a API privada do Facebook) que sobe junto no Docker Compose. Defina `MSN_API_KEY` no `.env` (por padrão é a mesma do `IG_API_KEY`).

- **Contas:** aba *Messenger* → *Adicionar conta*. Entre com **e-mail e senha** da conta do Facebook. Se o Facebook pedir confirmação de segurança (ou o login por senha for recusado), cole o **cookie da sessão** no lugar da senha: no Chrome logado, F12 → Application → Cookies → copie `c_user` e `xs` e cole como `c_user=...; xs=...`.
- **Conversas:** as mensagens chegam em *Conversas* e em *Atendimento*, junto com as do WhatsApp. A IA atende normalmente (mesmo funil, mesmas regras dos imóveis).
- **Resposta manual:** quem responde pelo painel assume o atendimento e a IA sai de cena, como no WhatsApp.
- A sessão fica salva e a senha (ou o cookie) é guardada **criptografada** para o sistema entrar de novo sozinho quando ela cair.

**Riscos:** a API privada do Facebook pode mudar a qualquer momento, e a conta usada pode ser limitada ou banida. Use uma **conta secundária** — nunca a pessoal. O sistema não envia campanhas em massa pelo Messenger: só atende quem já escreveu. Se a conta for avisada de atividade suspeita, pare e entre de novo com o cookie.

**Não confunda com a API oficial:** para-dispar em massa pela página do Facebook, a Meta exige o Messenger API oficial com app configurado; este canal é o informal, para **conversas de quem já falou com você**.

## Buscar empresas pelo Google Maps

1. No [Google Cloud](https://console.cloud.google.com), crie um projeto, **ative a "Places API (New)"**, ligue o faturamento e crie uma **chave de API**.
2. No ZapFlow: **Configurações → Google Maps**, cole a chave e clique em **Testar chave** (ou defina `GOOGLE_MAPS_API_KEY` no `.env`).
3. **Buscar empresas**: tipo de empresa + cidade + quantidade → **Buscar números** → marque as empresas → **Importar selecionadas**.

Como funciona: cada consulta ao Google devolve no máximo 60 resultados. Em **Todos** (ou quantidades grandes) o sistema divide a cidade em áreas menores e repete a busca em cada uma até esgotar, sem repetir empresas. Cada requisição é cobrada na sua conta do Google, por isso existe o **limite de segurança de requisições** (padrão 120): a busca para sozinha ao atingi-lo. Confira os preços atuais do Google; os campos de telefone ficam numa faixa mais cara que a busca simples.

Atenção:
- Muitos números do Maps são **telefones fixos**. O sistema marca "Celular" quando o número tem o formato de celular e importa só esses por padrão; use "Conferir no WhatsApp" para eliminar quem não tem conta.
- Os **termos do Google Maps Platform** restringem copiar e guardar dados da Places API além do uso permitido, e a **LGPD** vale para dados de contato. O uso é por sua conta; use só para abordagem comercial legítima e mantenha o descadastro (`SAIR`) ativo.

## Publicar o painel na Vercel

A Vercel não roda o servidor, o banco nem a Evolution. Duas formas:
- **Demonstração** (dados fictícios): `python3 dev/build-vercel.py saida/` e publique a pasta `saida/`.
- **Painel real:** rode o ZapFlow (e a Evolution/Instagram) num servidor com Docker e gere o pacote apontando para ele: `python3 dev/build-vercel.py saida/ --backend https://api.seudominio.com`. A variável `PUBLIC_URL` do servidor precisa ser um endereço que a Evolution consiga acessar.

## Ver a interface sem backend

Abra `http://localhost:3000/?demo` para uma versão com dados fictícios. Nada é enviado.

## Testar sem celular

```bash
npm test          # sobe uma Evolution simulada + o ZapFlow e percorre ~30 verificações
npm run mock      # só a Evolution simulada (porta 8080, apikey test-key)
```

O teste cobre login, busca de empresas no Maps (com uma Places API simulada de 150 empresas), criação de 3 conexões, QR e código de pareamento, conexão via webhook, importação, campanha com rodízio, falhas, entrega/leitura, respostas, descadastro, pausa/cancelamento e queda de conexão.

## Boas práticas (o WhatsApp bloqueia números)

A Evolution usa uma conexão não oficial (Baileys). **Não existe disparo em massa 100% livre de risco de banimento**; o que reduz a chance:

- Envie só para quem tem relação com você ou aceitou receber. Mantenha o `SAIR` ligado.
- Números novos: comece com limite baixo (30–50/dia) e suba aos poucos.
- Mantenha intervalos de 15–40 s ou mais, pausas a cada 20 mensagens e a janela de horário comercial.
- Use variações do texto (`{Oi|Olá}`) e a variável de nome; evite a mesma mensagem idêntica para todos.
- Deixe ligada a opção "checar se o número tem WhatsApp" (evita enviar para números inexistentes).
- Para volume alto e estável, considere a API oficial (WhatsApp Cloud API).

## Produção

- Coloque o ZapFlow atrás de HTTPS (Caddy, Nginx, Traefik). Não exponha a porta 8080 da Evolution.
- Troque `ADMIN_PASS` e as chaves do `.env`. Faça backup dos volumes `zapflow_data`, `postgres_data` e `evolution_instances`.
- Depois que estiver tudo funcionando, fixe a versão da Evolution em `EVOLUTION_IMAGE` (ex.: `evoapicloud/evolution-api:v2.x.x`). Atualizações da Evolution podem mudar detalhes.

## Problemas comuns

| Sintoma | O que verificar |
|---|---|
| QR code não aparece | `docker compose logs evolution`. Em Configurações → **Testar conexão**. A chave (`EVOLUTION_API_KEY`) precisa ser a mesma nos dois serviços. |
| QR aparece mas o número não vira "Conectado" | Os webhooks não chegam. `PUBLIC_URL` precisa ser alcançável **pela Evolution** (no Docker: `http://zapflow:3000`). O ZapFlow também confere o estado a cada 30 s. |
| Evolution recusa o pareamento | Versão do WhatsApp Web desatualizada na imagem; atualize a imagem da Evolution. |
| Campanha não anda | Veja o aviso amarelo na campanha: fora da janela de horário, números offline ou no limite diário. |
| Entrega/leitura não atualiza | Mesmo caso dos webhooks (`messages.update`). |

## Estrutura

```
server.js        servidor HTTP, rotas da API, painel estático, webhook, SSE
lib/             db (SQLite), evo (cliente Evolution), ig (Instagram), msn (Messenger), instances, worker (disparo), webhook, visao (IA que olha a foto), maps, util, bus
ig/              serviço Python do Instagram (instagrapi) + Dockerfile
msn/             serviço Python do Messenger (API privada do Facebook) + Dockerfile
public/          painel (index.html, app.css, app.js, demo.js)
dev/             Evolution e Instagram simulados, testes de ponta a ponta (smoke-test.js, smoke-ig.js), gerador da versão demo
docker-compose.yml  Dockerfile  .env.example
```


## Grupos de cada número (WhatsApp)
Em **WhatsApp**, cada número conectado tem o botão **Grupos**: lista todos os grupos em que o chip está (com nº de membros), permite **importar os participantes como lista de contatos** (todos ou só admins) e **enviar uma mensagem** a vários grupos de uma vez (pausa de 4–9 s entre eles, máx. 30 por envio). Participantes que escondem o número (ID anônimo) não são importados.


## Mandar mensagem para os seguidores (Instagram)
Em **Instagram**, cada conta conectada tem o botão **Seguidores**: puxa os seguidores da própria conta (todos ou uma quantidade) para uma lista, pulando quem já recebeu DM da conta e quem pediu para sair. A importação roda em segundo plano, em páginas e com pausas, e retoma sozinha se o servidor reiniciar. Depois é só criar uma **campanha** com essa lista: o envio respeita o limite diário e as pausas da conta (por padrão 40 DMs/dia, então 1.000 seguidores levam ~25 dias). Mandar tudo de uma vez é o que mais derruba conta.

## Solução de problemas (WhatsApp / Evolution)
- **O QR code não aparece, fica girando ou o celular lê e não conecta:** quase sempre é a Evolution API (a imagem `:latest` muda de versão sozinha). Veja `docker compose logs evolution`. Opções: fixe uma versão estável no `.env` (`EVOLUTION_IMAGE=evoapicloud/evolution-api:v2.3.7`), ou fixe a versão do WhatsApp Web adicionando `CONFIG_SESSION_PHONE_VERSION: "2.3000.xxxxxxxxxx"` em `environment:` do serviço `evolution` (copie o número atual de https://wppconnect.io/whatsapp-versions/). Depois: `docker compose up -d`.
- **Conecta e cai sozinho segundos depois:** problema conhecido de algumas versões 2.2.x da Evolution; atualize/fixe uma versão mais nova (acima). O ZapFlow detecta a queda e devolve as mensagens à fila.
- **Painel diz "Não foi possível falar com a Evolution":** confira o endereço e a chave em Configurações (no Docker: `http://evolution:8080` e a `EVOLUTION_API_KEY` do `.env`).
- **Mensagens enviadas mas sem "entregue/lida":** o webhook não chega ao painel. No Docker, `PUBLIC_URL` precisa ser `http://zapflow:3000` (já vem assim).
- **Instagram:** o serviço `ig` usa login não oficial. Se pedir verificação, aprove no app do Instagram ("Fui eu") e entre de novo. Contas novas ou sem uso normal são bloqueadas rápido: comece com poucas mensagens por dia.


## Instalar no Windows (um clique)

1. Extraia o .zip numa pasta (botão direito → *Extrair tudo*).
2. Dê duplo clique em **INSTALAR-ZAPFLOW.bat** e clique em *Sim* quando o Windows pedir.
3. Deixe rodar. Ele liga o WSL2, instala o Docker Desktop sem perguntas, reinicia o PC se precisar e **continua sozinho** depois de entrar no Windows, liga o ZapFlow, baixa a IA (usa a placa NVIDIA se tiver), cria o atalho **ZapFlow** na Área de Trabalho e o arquivo **ZapFlow - ACESSO.txt** com usuário e senha.
4. Depois disso, tudo liga sozinho com o computador. Para abrir, use o atalho.

Se algo der errado, o arquivo `instalar.log` na pasta mostra o motivo. Se existir `crm_token.txt` na pasta, a IA já sai conectada ao CRM.

## Atendente IA (Ollama local + imóveis do CRM)

O ZapFlow pode responder sozinho quem manda mensagem no WhatsApp, buscando os imóveis disponíveis no CRM da Estrela de Davi.
Tudo roda na sua máquina: a IA é o **Ollama** (já vem no `docker-compose.yml`), nada é enviado para serviços de IA externos.

**Ligar:** menu **Atendente IA → Configurar** → cole o *Token da IA* (se não estiver no `.env` como `CRM_TOKEN`) → *Testar CRM* → *Testar Ollama* → marque o número comercial → ligue.

- **Copiloto** (padrão): a IA prepara a resposta e você aprova/edita em *Aprovar respostas*. Nada sai sem você.
- **Automático**: responde sozinha. Use depois de testar bastante no *Testar conversa* (simulador que consulta o CRM de verdade mas não envia nem grava nada).
- Quando alguém responde pelo celular ou pelo painel, a IA **pausa** naquela conversa (12 h por padrão).
- **Visitas:** a Estela consulta a *Agenda* do CRM (horários de visita, duração, folga, dias de trabalho e férias das consultoras), oferece só horários livres, marca o evento "Visita" na agenda da consultora mais livre e confirma dia, hora e endereço. Também remarca e cancela. A conversa ganha a etiqueta *visita marcada*.
- Proposta, contrato ou "quero falar com alguém" → a IA chama o corretor, registra no CRM e para de responder ali até você clicar *Devolver à IA*.
- Ela só fala de imóvel/preço que veio do CRM; o resto ela passa para o corretor.
- **Ela é honesta com o estoque:** se o cliente pede casa num bairro, num valor ou com N cômodos e **não existe**, ela fala que não tem e oferece o que tem ("Não tenho imóvel com 3 cômodos até R$ 1.500 no Jardim Varginha no momento, mas tenho estas opções"). Nunca mostra um imóvel que não bate como se batesse. O filtro é conferido no anúncio do site (é o que o cliente lê: "4 CÔMODOS"), porque no CRM o mesmo imóvel aparece como 2 dormitórios.

**Hardware:** `qwen2.5:7b` (padrão) pede ~8 GB de RAM livre; com placa NVIDIA de 8 GB+ responde em poucos segundos (o instalador liga a GPU sozinho). Sem placa de vídeo funciona, mas leva 20–60 s por resposta — nesse caso use `OLLAMA_MODEL=qwen2.5:3b`.

Teste sem nada instalado: `node dev/smoke-ia.js` (Evolution, Ollama e CRM simulados).

**Simulador (Testar conversa):** dá para mandar **foto, áudio e arquivo**, do mesmo jeito que o WhatsApp — a foto vai para a visão da IA (e o imóvel sai identificado), o áudio é transcrito pelo Whisper e o arquivo é avisado que não abre. A foto enviada aparece na conversa e o botão **Atualizar** limpa a conversa e apaga do disco os arquivos de teste (para o computador não encher). As fotos que os clientes mandam de verdade também aparecem na conversa, no *Atendimento* e em *Conversas*.

## Cliente que já sabe a casa (foto do anúncio)

Tem cliente que viu o anúncio no Facebook, já sabe qual casa quer e vem falar direto: *"é aquela casa do anúncio"*, *"te mandei a foto"*, *"aquela de 3 cômodos no Jardim Varginha"*. Nesse caso a Estela não precisa refazer a busca do zero — mas também não pode adivinhar.

O que o ZapFlow faz, sozinho:

- **Guarda a foto.** Quando a foto chega no WhatsApp, o arquivo é salvo em `/data/media` e a Evolution é chamada para devolver a imagem (quando o webhook traz só o metadado, sem o arquivo). Depois de 15 dias as fotos são apagadas sozinhas, para o disco do Docker não encher.
- **A IA olha a foto.** O modelo recebe a imagem e devolve só dados: tipo do imóvel, cômodos, vagas, bairro, valor, placa na fachada e uma descrição. Se a confiança não for alta, **o sistema descarta bairro e valor** — a IA não tem autorização para chutar endereço nem preço.
- **A casa é escolhida pelo CRM, não pela IA.** Com os filtros da foto, o ZapFlow busca no CRM e pontua os imóveis (tipo, cômodos, vagas, bairro, valor). O imóvel escolhido é o que mais bate com a foto.
- **Quem fala os dados é o sistema, não o modelo.** A mensagem final (tipo, cômodos, bairro, valor, descrição do anúncio e o link do site) é montada pelo ZapFlow a partir do registro do CRM. A IA não escreve número de cômodos, dormitórios, vagas nem preço — ela não tem como errar o que não escreve.
- **Sempre pergunta.** A resposta termina com *"Acho que é esta aqui — me confirma se é a casa que você viu?"*. Só depois do "sim" é que a conversa passa a tratar daquele imóvel como o da conversa.
- **Se não dá para ter certeza, ela diz.** Foto ilegível, foto sem informação útil, modelo sem visão: a resposta é *"Recebi sua foto, mas não consegui olhar ela aqui 😕 Me manda o link do anúncio que eu te passo os dados certinho."* — nunca um imóvel chuteado.
- **Cliente que cita o anúncio sem foto** ("é a casa que vi no facebook") recebe o mesmo pedido do link do anúncio: é o link que garante a casa certa.
- **Cliente que já mandou o link (ou o código) do anúncio:** a IA **não pede o link de novo** — o sistema lê o código que está no link (`.../site/imovel/012`), busca a ficha exata no CRM e responde com os dados daquele imóvel (tipo, cômodos, bairro, valor, descrição do anúncio e o link), perguntando "é essa a casa que você viu?". Link de Facebook/Instagram (que não tem código) → ela pede o **código** do anúncio, sem ficar pedindo link em loop. Código que não existe no CRM → ela avisa que o imóvel não está no sistema, sem mostrar outro no lugar. E o imóvel fica "em discussão" na conversa: a pergunta seguinte ("quantos cômodos essa casa tem?") é conferida contra ele.

**Trava de consistência:** mesmo fora da foto, se a IA escrever cômodos, dormitórios, vagas ou valor que não batem com o imóvel que está em discussão, o ZapFlow troca a mensagem por uma resposta montada com os dados do anúncio. A IA pode errar no texto — o cliente não vai ver o erro.

**Para a foto ser lida, o modelo precisa enxergar:** na nuvem, um modelo compatível com imagens do OpenAI (a maioria dos modelos de visão); no Ollama local, um modelo de visão (`qwen2.5vl`, `llama3.2-vision`). Com um modelo que só entende texto, a Estela avisa que não conseguiu olhar a foto — ela nunca finge que viu.

Teste: `node dev/smoke-foto.js` (30 verificações: foto salva, imóvel certo identificado, link do anúncio, erro da IA corrigido, modelo sem visão, foto ilegível).

Teste do simulador com anexo: `node dev/smoke-simulador.js` (foto, áudio, arquivo, botão Atualizar e a foto aparecendo na conversa).

Teste do link do anúncio: `node dev/smoke-link.js` (link sozinho, link + "é a do anúncio", link do Facebook, código inexistente, e o fim a fim no WhatsApp com a trava de cômodos).

## Atendimento

Menu **Atendimento**: central para a equipe responder clientes junto com a IA.

- **Fila**: quem precisa de uma pessoa (a IA pediu corretor, a IA está desligada/pausada, Instagram). Quem está esperando resposta aparece primeiro, com o tempo de espera (verde até 5 min, amarelo até 15, vermelho depois).
- **Em atendimento**: conversas que alguém assumiu. Responder pelo painel ou pelo celular já assume sozinho, e a IA fica quieta ali até finalizar.
- **Com a IA**: o que a IA está tocando sozinha.
- **Finalizados** (7 dias): se o cliente escrever de novo, a conversa reabre sozinha.
- Digite **/** na caixa de texto para usar uma resposta pronta (são os seus *Modelos*, com {{primeiro_nome}} preenchido).
- Painel lateral: etiquetas, anotações (salvam sozinhas) e de qual lista/campanha o contato veio.

Teste: `node dev/smoke-atendimento.js`.

## Regras da imobiliária (base de conhecimento)

As regras oficiais (documentos, depósito, taxa, prazo, multas, passo a passo do fechamento, pagamentos, Enel/Sabesp) ficam no CRM, na tabela `ia_conhecimento`, carregada a partir do PDF *Critérios de Locação 2026*. A Estela lê essa tabela a cada 10 minutos e responde só com esses dados. Ela nunca pede pagamento nem passa chave PIX: quando o cliente quer pagar, mandar documentos ou fechar, ela chama o corretor.

## Grupo de visitas

Em *Atendente IA → Configurar → Grupo de visitas*: escolha por qual número sai e qual grupo do WhatsApp recebe. Toda vez que a Estela marca uma visita, o grupo recebe dia, endereço, nome do cliente, imóvel, **link do imóvel no site** (`…/site/imovel/<código>`) e o **WhatsApp do interessado** (com link wa.me), além da corretora. Se o cliente cancelar, o grupo também é avisado. O texto é editável com {variáveis}, tem prévia e botão de teste.

## Equipe (login por atendente)

Menu **Equipe** (só administrador): crie um login para cada pessoa. O **atendente** vê só *Atendimento*, *Conversas* e *Minha conta*: assume, responde, transfere, finaliza e aprova sugestões da IA. Campanhas, números, contatos, IA e configurações ficam com o administrador. Desativar alguém ou trocar a senha derruba a sessão na hora. No Atendimento, "Só os meus" filtra os atendimentos da pessoa, e dá para **Transferir** ou **Pegar para mim**.

## Áudios

A Estela entende áudio: o ZapFlow baixa o áudio pela Evolution, transcreve com o **Whisper** (serviço `whisper` do Docker, na própria máquina) e mostra "🎤 texto" na conversa. O primeiro áudio demora mais porque o modelo é baixado. Ajuste em *Atendente IA → Configurar → Áudios*. Máquina fraca: `WHISPER_MODEL=base` no `.env`.

## Resultados

Menu **Resultados**: funil conversas → respondidas → visitas marcadas → visitas realizadas → contratos (os dois últimos vêm do CRM), tempo de resposta (IA × pessoas), desempenho de cada atendente e quais campanhas trouxeram mais conversa e visita. Períodos de 7, 30 ou 90 dias.

## Saúde dos chips

**WhatsApp → aba "Saúde dos chips"**: nota de 0 a 100 por número com os motivos (mensagens que não chegam, falhas, pouca resposta, pedidos para sair, quedas, chip novo mandando demais), limite diário recomendado e dicas. **Aquecer chip** limita o envio em rampa por 14 dias (20 → 260/dia) e faz seus chips conversarem entre si em horário comercial. Com "Pausar sozinho" ligado, nota abaixo de 40 tira o número das campanhas.

## Acesso de fora e backup

- **Acesso de fora do escritório:** duplo clique em `ligar-acesso-remoto.bat` (Linux/Mac: `./ligar-acesso-remoto.sh`). O link https e um QR aparecem em *Configurações*. Usa Cloudflare Tunnel: não precisa abrir porta nem ter IP fixo. De fora só entra quem tem senha de 8+ caracteres. Desligar: `desligar-acesso-remoto.bat`.
- **Backup:** automático todo dia (guarda 14) na pasta `backups` ao lado do ZapFlow. Em *Configurações → Backups* dá para fazer na hora, baixar e restaurar. Dica: sincronize a pasta `backups` com o Google Drive.

Teste: `node dev/smoke-v12.js`.
