# Vinculação de Contas e Setup de Tokens — Aprendizados (Onboarding Servitec)

**Status:** processo validado ponta a ponta com um cliente real (Servitec).
**Complementa:** `PRD.md` (arquitetura da fusão) — este documento cobre a parte que
o PRD original ainda não tinha: como de fato conectar a conta de um cliente novo,
obter um token que não expira toda hora, e os erros que apareceram no caminho.
**Data:** set/2026.

---

## 1. Duas formas de executar ações no Meta Ads — quando usar cada uma

Durante a sessão, dois caminhos paralelos foram usados e comparados:

| | MCP oficial Meta Ads (conector) | `meta-ads-ratos` (SDK + `.env`) |
|---|---|---|
| Auth | OAuth já autorizado, sem token manual | Token manual em `.env`, precisa gerar/trocar |
| Criar/editar campanha, adset, ad, criativo | Sim | Sim |
| Buscar interesses/comportamentos de segmentação | **Não tem** | Sim (`targeting.py`) |
| Analytics orgânico do Instagram (posts, alcance, seguidores) | **Não tem** — só endpoints ligados a ads boost | Sim, via Graph API direta (`/{ig-id}/insights`, `/media`) |
| Decisão scale/kill automatizada | Não | Sim (`analyze_performance.py`) |

**Regra prática:** usar o conector MCP para operações rápidas de campanha quando já
está autorizado; usar `meta-ads-ratos` quando precisar de segmentação por interesse,
analytics orgânico do Instagram, ou os relatórios/decisões automatizadas. Os dois
não competem — se complementam.

### Pegadinha descoberta: `ads_get_ig_accounts` do MCP não serve pra analytics geral

Essa ferramenta do conector retorna contas do Instagram elegíveis pra **impulsionar
posts (ads boost)**, não é uma lista geral de contas vinculadas. Se vier vazia mesmo
com a conta corretamente linkada no Business Manager, não é erro de vínculo — é
limitação de escopo da ferramenta. Nesse caso, buscar o Instagram Business Account
ID direto pelo campo `Page.instagram_business_account` da Graph API e consultar
`/{ig-id}/insights` e `/{ig-id}/media` manualmente (via `curl` com o token do
`.env`, ou um script Python simples).

---

## 2. Vínculo Page ↔ Instagram — como verificar

Pra puxar métricas reais de um cliente (ex: Servitec), o pré-requisito é a Página do
Facebook estar corretamente vinculada à conta comercial do Instagram no Business
Manager. Passos de verificação:

1. Confirmar que a Página do Facebook do cliente tem uma Instagram **Business
   Account** vinculada (não uma conta pessoal) — isso é visível no campo
   `instagram_business_account` ao consultar a Página via Graph API.
2. Se vier vazio, o vínculo provavelmente foi feito errado no app do Instagram
   (Configurações → Contas vinculadas) e não vai aparecer nem no Business Manager
   nem via API até ser refeito do lado do Instagram.
3. Uma vez vinculado corretamente, o ID retornado em `instagram_business_account`
   é o que se usa em todos os endpoints de insights/mídia do Instagram — **não**
   confundir com o Page ID.

### Pegadinha descoberta: conta de anúncio errada

Ao tentar achar a conta de anúncio da Servitec pelo ID que parecia óbvio
(`517877110865249`), o conector não trazia nada. A conta real em uso era outra
(`430869703682396`) — só foi encontrada olhando direto no Ads Manager do cliente
(print de tela). **Lição:** nunca assumir qual `act_XXX` é o certo por dedução;
sempre confirmar direto na fonte (Ads Manager) quando o ID "óbvio" não aparece.

---

## 3. Setup de token — passo a passo completo

### Por que precisa disso
O token gerado direto no Graph API Explorer ("Generate Access Token") é
**short-lived** — expira em poucas horas. Isso quebra qualquer script no meio do
trabalho com `"Session has expired"` (código 190, subcódigo 463). A solução é
trocar esse token por um **long-lived** (~60 dias) usando o App Secret.

### Passo 1 — Pré-requisito no App Dashboard
O app do Meta precisa ter o **caso de uso "Marketing API"** adicionado
(App Dashboard → Casos de uso → Adicionar casos de uso). Sem isso, os escopos
`ads_management`/`ads_read` nem aparecem como opção selecionável no seletor de
permissões do Graph API Explorer.

### Passo 2 — Gerar o token short-lived
No Graph API Explorer:
1. Selecionar o app correto.
2. Marcar as permissões necessárias (`ads_management`, `ads_read`,
   `pages_show_list`, `instagram_basic`, `instagram_manage_insights`, conforme o
   caso).
3. Clicar "Generate Access Token" e autorizar.
4. Copiar o token gerado (curto, expira em horas).

**Nunca ler esse token por OCR/screenshot** — risco real de erro de transcrição
(confirmado nesta sessão: uma tentativa de OCR trocou um caractere do token,
`AwuACF` ficou errado). Sempre pedir pro usuário copiar (Ctrl+A → Ctrl+C) e colar
direto no chat.

### Passo 3 — Pegar o App Secret
Em App Dashboard → Configurações → Básico → "Chave secreta do aplicativo" → clicar
"Mostrar". Isso pede reautenticação de senha do Facebook — **é uma ação que só o
usuário pode confirmar**, nunca o assistente clica nesse "Confirmar" porque envolve
a senha da conta do usuário.

### Passo 4 — Trocar por token long-lived
```
GET https://graph.facebook.com/oauth/access_token
    ?grant_type=fb_exchange_token
    &client_id={META_APP_ID}
    &client_secret={APP_SECRET}
    &fb_exchange_token={TOKEN_SHORT_LIVED}
```
A resposta traz um `access_token` novo, válido por ~60 dias.

### Passo 5 — Salvar no `.env`
```
META_ADS_TOKEN="<token-long-lived>"
META_APP_ID="<id-do-app>"
META_AD_ACCOUNT_ID="<act_XXX-do-cliente-padrao>"
```
Validar com `read.py accounts` antes de seguir — se listar as contas certas, o
token está funcionando.

### Pegadinha descoberta: `.env` ficou vazio por bug de path (Windows/Git Bash)
Misturar path estilo `/c/...` do Git Bash com `open()` nativo do Python no Windows
causou um `FileNotFoundError` silencioso numa parte do comando, enquanto outra
parte do MESMO comando ainda rodava uma substituição regex no `.env` usando uma
variável `$NEW_TOKEN` que ficou vazia — resultado: `META_ADS_TOKEN=""`.
**Como evitar:** usar paths consistentes (todos `/c/...` ou todos `C:\...`, nunca
misturar no mesmo comando composto) e sempre reler o `.env` depois de editar pra
confirmar que o valor não ficou vazio, antes de seguir em frente.

### Pegadinha descoberta: `python3` no Git Bash não enxerga pacotes instalados
No Windows, `python3` dentro do Git Bash resolve pro alias sandboxed da Windows
Store, que **não vê** pacotes instalados via `pip3` (esses vão pro Python real,
`C:\Python314\`). Um `pip3 install facebook-business` bem-sucedido ainda assim gera
`ModuleNotFoundError` se rodado via `python3`. **Fix:** sempre invocar o Python real
explicitamente: `"/c/Python314/python.exe"` (ou o path equivalente na máquina) em
vez de `python3` puro.

---

## 4. Checklist de onboarding de um cliente novo (resumo operacional)

1. Confirmar o Page ↔ Instagram Business Account está vinculado corretamente
   (seção 2).
2. Confirmar qual é o `act_XXX` real da conta de anúncio direto no Ads Manager do
   cliente (não deduzir).
3. Gerar token short-lived no Graph API Explorer com o app tendo o caso de uso
   "Marketing API" habilitado (seção 3, passos 1–2).
4. Trocar por token long-lived via App Secret (seção 3, passos 3–4).
5. Salvar em `.env` e validar com `read.py accounts` (seção 3, passo 5).
6. Cadastrar o cliente em `contas.yaml` (nome, `act_XXX`, Page ID, Instagram
   Business Account ID).
7. Se for usar decisão automatizada, cadastrar limiares em `limiares.yaml`
   (ver `PRD.md`, seção 5, Fase 2).

---

## 5. Referência cruzada

- Arquitetura completa da fusão de skills (o que cada script faz, fluxo de dados,
  fases de orquestração de campanha): ver `PRD.md`.
- Erros de API já mapeados (`targeting_automation`, `adset_schedule` obrigatório,
  `creative_id` explícito ao duplicar ad, etc.): ver `meta-ads-ratos/aprendizados.md`.
- Setup detalhado do app Meta: `meta-ads-ratos/references/setup-meta-app.md`.
