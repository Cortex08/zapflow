# O prompt da IA do ZapFlow — o que existe, o que estava errado e como editar

## 1. Existe um "arquivo" com o prompt?

**Não.** Não existe arquivo nenhum. O prompt era montado em tempo real dentro do código
(`lib/ia.js`, função `systemPrompt()`) e nunca podia ser visto nem editado pelo painel.
Você só tinha **um** campo editável no painel — "Instruções da imobiliária" — que era
embutido no meio do prompt, e mesmo assim **estava vazio** no seu banco.

## 2. Como o prompt é montado

O prompt é a lista de regras que a IA recebe antes de cada resposta. Ele tem três partes:

| # | Parte | De onde vem | Pode editar? |
|---|-------|-------------|--------------|
| 1 | **Suas regras** (prioridade máxima) | Campo "Regras da imobiliária" no painel | Sim — vai no **início** do prompt |
| 2 | **Prompt do sistema** | Padrão do ZapFlow (~45 linhas) ou o seu personalizado | Sim — "Prompt da IA" no painel |
| 3 | **Informações do CRM** | Função `ia_conhecimento_texto` no Supabase (documentos, taxas, regras de locação) | Não (vem do cadastro dos imóveis) |

Exemplo do que a IA recebe hoje:

```
⚠️ REGRAS DA IMOBILIÁRIA — PRIORIDADE MÁXIMA. Valem acima de qualquer outra
instrução deste prompt; havendo conflito, obedeça estas.

<o que você escreveu no painel>

<o prompt do sistema, com COMO VOCÊ TRABALHA, COMO VOCÊ ESCREVE, os exemplos...>

INFORMAÇÕES OFICIAIS DA IMOBILIÁRIA (use exatamente estes dados...)
<documentos, taxas e regras que vêm do CRM>

(Lembre-se: as REGRAS DA IMOBILIÁRIA no início deste prompt têm prioridade...)
```

## 3. O que estava fazendo ela "esquecer" o que você falava

Quatro problemas, em ordem de impacto:

**a) O campo de regras estava VAZIO.** No banco de dados, `ia_instrucoes` estava com 0
caracteres. Não havia nada seu para ela seguir — só as regras genéricas do sistema.

**b) Suas regras entravam no FIM do prompt.** O prompt padrão tem ~45 linhas de regras
genéricas (como buscar imóvel, como escrever, exemplos). Suas regras eram coladas depois
de tudo isso, como um rodapé. Modelos pequenos — e o seu é o `qwen2.5:3b` — dão peso
muito maior para o que está no começo e no meio. Hoje elas entram **no início**, marcadas
como prioridade máxima, e com um lembrete no fim.

**c) O motor em uso é o modelo fraco.** No seu banco:

```
ia_provedor  = local
ollama_model = qwen2.5:3b
ia_api_model = claude-sonnet-5-5   (configurado, mas NUNCA usado)
```

A nuvem com o `claude-sonnet-5-5` está com endereço e chave preenchidos, mas o seletor
está em "local". O `qwen2.5:3b` (1,9 GB, roda no processador) segue instrução muito
pior do que um modelo grande. Muita gente acredita que "a IA não obedece" quando na
verdade é o modelo pequeno. Troque para **"Na nuvem (mais esperta)"** e salve.

**d) O modo é copiloto.** `ia_mode = copiloto`: a IA prepara a resposta e **espera você
aprovar** em "Atendente IA → Aprovar respostas". Ela não responde sozinha. Para responder
sozinha, o modo precisa ser **"Automático"**.

## 4. O que mudou no painel

**Atendente IA → Configurar:**

- O campo "Instruções da imobiliária" virou **"Regras da imobiliária (prioritárias)"**, e
  agora avisa em vermelho quando está vazio ("você ainda não escreveu nenhuma regra aqui").
- Novo cartão **"Prompt da IA"**:
  - **"Ver o prompt exato que vai para a IA"** — abre uma janela com o prompt inteiro,
    separado nas três partes (suas regras / prompt do sistema / informações do CRM),
    com o total de caracteres que vai para o modelo.
  - A parte 2 é editável **dentro dessa janela**: edite e clique em "Salvar prompt".
  - **"Baixar como .txt"** — salva o prompt completo no seu computador.
- Campo **"Prompt do sistema (personalizado)"**: se você preencher, ele **substitui** o
  prompt padrão do sistema (as suas regras e as informações do CRM continuam entrando).
- Botão **"Testar IA local"** — agora testa a geração de resposta de verdade, não só se
  o Ollama está no ar.
- Aviso novo: se a nuvem estiver configurada mas o motor em uso for o local, aparece um
  alerta em amarelo pedindo para trocar.

**Atendente IA (página principal):** o cartão "Responde agora" mostra quem respondeu de
fato (Nuvem / Local / Local em fallback) e tem um botão **"Ver o prompt"**.

## 5. Ordem sugerida

1. Troque o motor para **"Na nuvem (mais esperta)"** e salve (o `claude-sonnet-5-5` já está
   configurado). Ou, se quiser continuar no local, baixe o `qwen2.5:7b` e escolha ele.
2. Escreva as **Regras da imobiliária** — horários, documentos, garantias, tom da
   conversa, o que ela não deve prometer. Elas entram antes de tudo.
3. Clique em **"Ver o prompt exato que vai para a IA"** e confira se ficou do jeito que
   você quer. Se alguma regra padrão atrapalhar, edite a parte 2 e salve.
4. Teste no **Simulador** (Atendente IA → Testar conversa) antes de colocar em automático.

## 6. "Cômodos" é a unidade do anúncio — nunca "quartos"

No site, o anúncio é publicado em **CÔMODOS** ("4 CÔMODOS", "5 CÔMODOS", "1 CÔMODO").
No CRM, o campo `quartos` guarda os **DORMITÓRIOS** (a casa anunciada como "4 CÔMODOS"
tem 2 dormitórios: cômodo = dormitório + 2, com sala e cozinha; na kitnet, o cômodo é a
própria sala, então cômodo = dormitório).

O cliente fala como o site ("quero 3 cômodos"), e é por isso que:

- o imóvel é **anunciado** com o número do anúncio ("casa 4 cômodos"), nunca "N quartos";
- a **busca** é filtrada pelo número do anúncio: quem pede 3 cômodos **nunca** recebe um
  imóvel com menos de 3 (era exatamente isso que acontecia — a casa de 1 cômodo ia para
  quem pedia 3);
- quando o cliente fala em **dormitórios** ("3 quartos"), a etiqueta mostra os dois números
  ("casa 5 cômodos (3 dormitórios)") — porque ele está falando de outra coisa.

No prompt, isso é garantido de três formas: a regra 8 do prompt padrão, o bloco fixo
"TAMANHO DO IMÓVEL — PRIORIDADE MÁXIMA" (entra sempre, mesmo com prompt personalizado) e
a limpeza automática que remove do prompt guardado a regra antiga *"3 cômodos = 1 quarto"*.
O filtro do anúncio é feito **por código**, no `buscar_imoveis` — não depende do modelo
obedecer.
