# PRD — Sistema de Gestão de Tráfego Pago (meta-ads-ratos fundido)

**Status:** protótipo isolado, testado sintaticamente, não testado com conta real ainda.
**Local:** `SKILLS/META-ADS-RATOS/` (cópia de teste — a versão ativa em produção é
`~/.claude/skills/meta-ads-ratos/`; nada aqui foi promovido pra lá ainda).
**Data:** 24/set/2026.

---

## 1. O que é isso

Um sistema de gestão de tráfego pago Meta Ads que combina duas origens:

1. **`meta-ads-ratos`** (já existia, produção) — motor de execução via SDK oficial
   `facebook-business`: cria, edita, pausa, duplica campanhas/adsets/ads/criativos,
   busca targeting, lê insights. Multi-cliente via `contas.yaml`.
2. **4 capacidades fundidas** a partir do repositório `trafego-pago-automatizado`
   (ZX LAB), adaptadas pra rodar em cima da auth e dos dados do `meta-ads-ratos`
   em vez da infraestrutura própria delas (`~/.operacao-ia/`, MCP oficial Meta):
   - `meta-capi-setup` — Conversions API (rastreamento server-side)
   - `meta-performance-analyzer` — motor de decisão SCALE/KILL/KEEP
   - `meta-relatorio-email` — relatório por e-mail
   - `meta-relatorio-whatsapp` — relatório por WhatsApp

Nenhuma das duas origens sozinha cobria o ciclo completo. Juntas, cobrem:
**criar → rastrear → decidir → reportar.**

---

## 2. O que cada peça faz

### `meta-ads-ratos` (núcleo — já existia)

| Script | Função |
|---|---|
| `read.py` | Lista/detalha contas, campanhas, adsets, ads, criativos, insights, audiências |
| `create.py` | Cria campanha/adset/ad/criativo/imagem/vídeo/audiência — **sempre PAUSED** |
| `update.py` | Edita status, budget, targeting; atualiza usuários de audiência |
| `delete.py` | Remove objetos e audiências |
| `advanced.py` | Troca UTM em ad existente, duplica ad/adset/campanha |
| `targeting.py` | Busca interesses, comportamentos, geolocalização; valida/estima alcance |
| `insights.py` | Métricas com breakdowns avançados (idade, gênero, plataforma, etc.) |
| `setup.py` | Checa dependências, valida `.env` |
| `contas.yaml` | Cadastro de clientes: conta de anúncio, Page ID, Instagram ID |
| `aprendizados.md` | Memória persistente — regras aprendidas de erros passados |

### As 4 fundidas

| Skill | Função | Depende de |
|---|---|---|
| `meta-capi-setup` | Guia configurar e provar rastreamento server-side (Pixel × CAPI, dedup, EMQ) | `scripts/capi_events.py`, `scripts/capi_verify.py` (portados, adaptados pro `.env` do ratos) |
| `meta-performance-analyzer` | Busca insights ao vivo, aplica limiares scale/kill por cliente, rankeia ações | `scripts/analyze_performance.py` (**novo**, porta a lógica `decide()` original) + `limiares.yaml` (**novo**, config multi-cliente) |
| `meta-relatorio-email` | Formata e envia snapshot de performance por e-mail (SMTP) | `scripts/report_formatter.py` (**reescrito** pra ler o novo snapshot) + `scripts/send_email_report.py` (portado) |
| `meta-relatorio-whatsapp` | Mesma coisa, via WhatsApp Cloud API ou Evolution API | mesmo `report_formatter.py` + `scripts/send_whatsapp_report.py` (portado) |

---

## 3. Arquivos novos criados na fusão

```
meta-ads-ratos/
├── limiares.yaml                      [NOVO] — config de scale/kill por cliente
├── data/                              [NOVO, criado no 1º --save] — snapshots de performance
│   └── performance-{cliente}-{N}d.json
└── scripts/
    ├── analyze_performance.py         [NOVO] — motor de decisão, porta decide() do ZX
    ├── report_formatter.py            [REESCRITO] — lê snapshot novo em vez de paid-traffic-*.json
    ├── capi_events.py                 [PORTADO] — só mudou o caminho do .env
    ├── capi_verify.py                 [PORTADO] — sem mudanças de lógica
    ├── send_email_report.py           [PORTADO] — só mudou o caminho do .env
    └── send_whatsapp_report.py        [PORTADO] — só mudou o caminho do .env
```

---

## 4. Fluxo de dados

```
                    ┌─────────────────┐
                    │  Meta Graph API  │
                    └────────┬─────────┘
                             │ SDK oficial (facebook-business)
                             │ auth: meta-ads-ratos/.env (META_ADS_TOKEN)
                             ▼
   ┌──────────────────────────────────────────────────┐
   │ meta-ads-ratos (núcleo)                           │
   │  read.py / create.py / update.py / insights.py    │
   └───────────────────┬────────────────────────────────┘
                        │
        ┌───────────────┴────────────────┐
        ▼                                 ▼
┌─────────────────┐            ┌───────────────────────┐
│ meta-capi-setup  │            │ analyze_performance.py │
│ (rastreamento)   │            │ lê limiares.yaml       │
└──────────────────┘            │ aplica decide()        │
                                 │ --save →                │
                                 └───────────┬─────────────┘
                                             ▼
                                 data/performance-{cli}-{N}d.json
                                             │
                              ┌──────────────┴───────────────┐
                              ▼                               ▼
                    report_formatter.py              report_formatter.py
                    → send_email_report.py           → send_whatsapp_report.py
                              │                               │
                              ▼                               ▼
                           E-mail                         WhatsApp
```

---

## 5. Como orquestrar uma campanha do zero (passo a passo)

### Fase 0 — Setup único (uma vez por máquina, não por cliente)

1. **Instalar o SDK e configurar o token:**
   ```bash
   python3 ~/.claude/skills/meta-ads-ratos/scripts/setup.py
   ```
   Cria/valida `~/.claude/skills/meta-ads-ratos/.env` com `META_ADS_TOKEN` e `META_APP_ID`.
   O app Meta precisa estar em modo **Live** (não Development) pra criar anúncios reais.

2. **Cadastrar o cliente em `contas.yaml`:**
   Peça: nome do cliente, conta de anúncio (`act_XXX`), Page ID, Instagram ID.
   O fluxo conversacional do `meta-ads-ratos` já guia isso (`read.py accounts` lista as opções).

### Fase 1 — Rastreamento (uma vez por cliente, antes de gastar budget)

3. **Rodar `meta-capi-setup`:**
   Pergunta qual checkout recebe as vendas (Hotmart/Kiwify com CAPI nativa, ou
   checkout próprio). Guia a configuração do Pixel + CAPI, valida com
   `capi_verify.py --hours 24` até aparecer `VEREDITO: CAPI COMPROVADA`.

   **Por que fazer isso antes de criar campanha:** sem CAPI, o algoritmo da Meta
   otimiza com 30-40% menos sinal (perdas de iOS/Safari/bloqueadores) — a campanha
   fica mais cara desde o primeiro dia.

### Fase 2 — Definir metas (uma vez por cliente, antes de escalar)

4. **Cadastrar limiares em `limiares.yaml`:**
   Pergunte: qual o KPI principal (CPL, CPA, ROAS...), qual a meta numérica, e se
   quer personalizar `scale_at`/`kill_at` (padrão 0.8 / 1.5 — escala 20% melhor
   que a meta, mata 50% pior).

### Fase 3 — Criar a campanha

5. **Diagnóstico antes de criar** (`meta-ads-ratos`):
   - Ler `references/padroes-campanha.md`
   - Buscar campanha similar já existente na conta (`read.py campaigns`) pra usar como template
6. **Criar em sequência, sempre PAUSED:**
   ```
   create.py campaign  →  create.py adset  →  create.py image/video  →  create.py creative  →  create.py ad
   ```
7. **Validar antes de reportar sucesso:**
   `read.py ad --id XXX` + `read.py preview --creative XXX --format all`
8. **Ativar todos os níveis, na ordem:** campanha → adsets → ads.

### Fase 4 — Monitorar e decidir (recorrente, ex: diário ou semanal)

9. **Rodar `meta-performance-analyzer`:**
   ```bash
   python3 ~/.claude/skills/meta-ads-ratos/scripts/analyze_performance.py --cliente <slug> --days 7 --json --save
   ```
   Retorna top SCALE / top KILL / KEEP a monitorar. **Nunca executa ação sozinho** —
   apresenta o ranking e pergunta se o usuário quer pausar/escalar.

10. **Executar a decisão aprovada:**
    - Pausar: `update.py ad --id XXX --status PAUSED`
    - Escalar: `update.py adset --id XXX --daily-budget <valor em centavos>` (máx. 20-30% de aumento por vez)

### Fase 5 — Reportar (recorrente)

11. **Rodar `meta-relatorio-email` e/ou `meta-relatorio-whatsapp`:**
    Configura o `.env` uma vez (SMTP ou WhatsApp Cloud API/Evolution), depois
    `send_email_report.py` / `send_whatsapp_report.py` leem o snapshot mais
    recente gerado no passo 9 e enviam.
    Agendamento diário é **opcional e manual** — peço confirmação antes de criar
    qualquer `schtasks` no Windows, nunca crio automação persistente sozinho.

### Fase 6 — Registrar aprendizados (contínuo)

12. Sempre que o usuário corrigir algo ("faltou CTA", "era carrossel"), perguntar
    se quer registrar em `aprendizados.md` — o `meta-ads-ratos` lê esse arquivo
    no início de toda operação de criação, então erros não se repetem.

---

## 6. Limitações conhecidas (honestidade sobre o estado atual)

- **Não testado com conta/token real.** Só validei sintaxe Python (`ast.parse`) e
  a lógica foi portada de código funcional, mas a integração ponta a ponta
  (SDK → decide() → snapshot → e-mail) nunca rodou de verdade.
- **`contas.yaml` e `limiares.yaml` estão vazios** (só exemplos comentados) — é
  preciso cadastrar pelo menos um cliente real pra testar.
- **Agendamento não é automático.** Documentei os comandos `schtasks` pro Windows,
  mas não criei nenhuma tarefa agendada — isso fica pra quando o usuário confirmar.
- **Relatório multi-cliente é ingênuo hoje:** se houver snapshots de mais de um
  cliente em `data/`, `report_formatter.py` sem `--cliente` pega o mais recente
  de qualquer um — pra produção com múltiplos clientes ativos, sempre passar
  `--cliente` explicitamente nos scripts de envio (os scripts de envio hoje não
  repassam esse filtro automaticamente pro `assemble_report`, é uma lacuna a
  fechar antes de agendar envios recorrentes de mais de um cliente).
- **`gerar-video-mp4`/`criar-reel`/`repurpose-conteudo`** (skills separadas, do
  `social-media-agent`) não fazem parte deste PRD — cobrem criativo, não gestão
  de campanha. Ver `AGENCIA-IA/.claude/skills/ORIGEM.md`.
- **Esta cópia (`META-ADS-RATOS/`) não está ativa.** Pra virar comando `/meta-ads-ratos`
  de fato usando este código fundido, precisa promover pra `~/.claude/skills/meta-ads-ratos/`
  — decisão que não foi tomada ainda, propositalmente (fluxo de "testar antes de consolidar").

## 7. Próximos passos sugeridos

1. Cadastrar um cliente real de teste em `contas.yaml` + `limiares.yaml`
2. Rodar `setup.py` com um token de teste e confirmar auth
3. Rodar `analyze_performance.py` numa conta com dados reais e conferir se o
   ranking bate com o que o gestor de tráfego esperaria manualmente
4. Só depois disso, promover pra `~/.claude/skills/meta-ads-ratos/` substituindo/mesclando
   com a versão em produção
