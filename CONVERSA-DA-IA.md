# O novo jeito da Estela conversar

Você pediu cinco coisas. Todas as cinco foram implementadas — e cada uma delas é garantida
por **código**, não só por texto no prompt (que um modelo pequeno pode ignorar).

---

## 1. Cumprimentar, perguntar o que a pessoa precisa, e só depois procurar

**Antes:** ela ouvia "quero alugar" e já despejava imóveis. Você chamou isso de loucura —
e com razão: ela não sabia nada do cliente.

**Agora o roteiro é:**

```
Cliente: oi
Estela:  Oi! Aqui é a Estela, da Imobiliária Estrela de Davi 😊
         Você procura imóvel pra alugar ou pra comprar?

Cliente: quero alugar
Estela:  Pra alugar, ótimo! Você tem algum bairro ou região de preferência?

Cliente: quero alugar, 4 cômodos, no Jd. Varginha
Estela:  Achei um imóvel bem no seu estilo 😊
         casa 4 cômodos no Jardim Varginha — R$ 1.200/mês. Casa com 4 cômodos,
         2 dormitórios, sala, cozinha, 1 banheiro e quintal. Aceita pet.
         https://crmestrela.vercel.app/site/imovel/012
         Quer ver as fotos?
```

**Como é garantido:** o sistema calcula o "perfil do cliente" (o que ele disse até agora:
quer alugar ou comprar, bairro, valor, cômodos) sem depender da IA. Enquanto não houver
**finalidade + pelo menos um filtro**, a ferramenta de busca é *removida* da lista — a IA
não tem como buscar, mesmo que tentar. Aí ela só pode perguntar.

O bairro é conferido contra a lista real de bairros do CRM (não por chute — antes o filtro
pegava "quero alugar" e lia "alugar" como se fosse um bairro).

---

## 2. A descrição do site não vai mais pro cliente

**Antes:** ela pegava o anúncio inteiro do site (com emoji, "aceita proposta", telefone,
"consulte o preço") e despejava no WhatsApp.

**Agora:** a descrição passa por uma limpeza automática antes de chegar à IA — sai o
roteiro de venda, telefone, link, tag de template, e a repetição depois do primeiro "·".
A IA recebe campos prontos (tipo, bairro, valor, características) e **escreve a frase com
suas palavras**. O prompt diz explicitamente: *"NUNCA copie o texto de anúncio do site."*

Como defesa extra, se a resposta final ainda vier com cara de anúncio cru ("descrição:",
telefone, "aceita proposta", ou uma linha só com código), o sistema corta essas linhas.

---

## 3. Critérios de locação respondidos em texto, não com código

**Antes:** você perguntava do depósito e ela respondia "Cód. 012" — imóvel em vez da resposta.

**Agora:** quando a pergunta é sobre caução, fiador, documentos, taxas ou pagamento, a
resposta sai direto do CRM (`ia_conhecimento_texto`), em texto, **sem passar pelo modelo**.
Funciona mesmo quando a mensagem também fala de imóvel ("quero alugar, qual o depósito?").

Se a resposta não estiver no CRM, ela diz que vai confirmar com o corretor — nunca inventa.

---

## 4. Foto sempre com o link do site

**Antes:** às vezes ela mandava as fotos e o cliente ficava sem o link. E quando você
pedia o site, às vezes ela não mandava nada.

**Agora:**
- A legenda da foto já leva o link (o site com todas as fotos e detalhes).
- A mensagem para o cliente **sempre** inclui o link junto.
- Se a IA chamar `enviar_fotos` e esquecer do link na mensagem, o sistema acrescenta.
- Se o cliente pedir o link e a IA não mandar, o sistema manda.
- Se a IA responder só com o código ("012"), o sistema refaz a resposta com o imóvel escrito
  por extenso.

---

## 5. Um bug de produto que apareceu no caminho

Ao testar, achei que a **confirmação da visita perdia o horário**: o cliente recebia
"Prontinho! O corretor Rubia te encontra lá" — sem saber quando. A proteção que remove
horários inventados estava removendo também o horário que o sistema tinha acabado de
marcar. **Corrigido**: o horário de uma visita confirmada nunca é cortado.

---

## Como aplicar

Duplo clique em **`APLICAR-CORRECOES.bat`**. Depois:

1. **Atendente IA → Configurar** — troque o motor para **"Na nuvem (mais esperta)"**
   (o `claude-sonnet-5-5` já está configurado e nunca foi usado) e salve.
2. Escreva as **Regras da imobiliária** — elas vão no início do prompt, com prioridade.
3. Teste no **Simulador** (Atendente IA → Testar conversa) antes de colocar em Automático.

## Testes

`dev/smoke-conversa.js` é novo e cobre exatamente esse roteiro (cumprimento → pergunta →
busca → fotos com link → dúvida de locação). Todas as suítes passam:
`smoke-test`, `smoke-conversa`, `smoke-ia`, `smoke-atendimento`.

Durante os testes também ajustei o mock da IA: a agenda de visitas passou a ser relativa a
hoje (antes usava 01/12 fixo e o teste quebrava conforme o dia passava).
