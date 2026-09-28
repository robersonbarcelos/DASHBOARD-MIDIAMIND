---
name: meta-performance-analyzer
description: "Analisa performance das campanhas Meta usando limiares de scale/kill configuráveis por cliente e retorna ranking de ações: top 3 SCALE, top 3 KILL, top KEEP a monitorar. Busca dados ao vivo via meta-ads-ratos (SDK oficial), sem depender de coleta prévia. Use SEMPRE que o usuário disser: analisar campanhas meta, performance da semana, qual ad escalar, qual matar, relatorio meta, analise meta, analise trafego pago, performance meta ads."
model: sonnet
effort: high
---

# Meta Performance Analyzer

> Fundida a partir de `trafego-pago-automatizado` (ZX LAB) pra dentro de `meta-ads-ratos`.
> Diferença da versão original: em vez de ler um JSON pré-coletado por um cron
> separado (`paid-traffic-{N}d.json`) e um perfil único de aluno
> (`meta_perfil.json`), esta versão busca os dados **ao vivo** via SDK oficial
> (mesma auth do `meta-ads-ratos`) e lê limiares **por cliente**
> (`limiares.yaml`), já que `meta-ads-ratos` gerencia múltiplos clientes via
> `contas.yaml`.

Script: `~/.claude/skills/meta-ads-ratos/scripts/analyze_performance.py`
Config de limiares: `~/.claude/skills/meta-ads-ratos/limiares.yaml`

## Antes de rodar

1. Pergunte qual janela analisar (default 7d). "Essa semana" → 7d, "mês" → 30d, etc.
2. Confirme que o cliente está cadastrado em `limiares.yaml` (mesmo slug do `contas.yaml`).
   Se não estiver, pergunte:
   - Qual é o KPI principal? (cpl, cpa, roas, ctr, cost_per_msg, cpm, cpc, frequency, cost_per_install)
   - Qual a meta (target) desse KPI?
   - Quer usar os limiares padrão (scale_at 0.8 / kill_at 1.5) ou personalizar?

   Preencha o bloco do cliente em `limiares.yaml` com as respostas antes de continuar.
   Se o usuário só quiser rodar uma vez sem cadastrar nada, use os parâmetros diretos
   (`--kpi`, `--target`, `--scale-at`, `--kill-at`) em vez de `--cliente`.

## Como rodar

```bash
# Usando limiares cadastrados (recomendado — reaproveita config do cliente)
python3 ~/.claude/skills/meta-ads-ratos/scripts/analyze_performance.py --cliente <slug> --days 7 --json

# Ad-hoc, sem cadastro prévio
python3 ~/.claude/skills/meta-ads-ratos/scripts/analyze_performance.py \
  --account act_XXXXXXXXX --days 7 --kpi cpl --target 25 --scale-at 0.8 --kill-at 1.5 --json

# Salvando snapshot (útil se depois for gerar relatório em cima do mesmo resultado)
python3 ~/.claude/skills/meta-ads-ratos/scripts/analyze_performance.py --cliente <slug> --days 7 --json --save
```

Use `--json` pra pegar o resultado estruturado e montar o relatório abaixo. Sem `--json`, o script já
imprime um resumo legível em texto — use direto se o usuário só quiser uma resposta rápida no chat.

## Análise

1. No JSON, cada ad em `scale`/`kill`/`keep_monitor` já vem com `decide` e `decide_reason` calculados.
2. Os 3 grupos já vêm ordenados por `spend` desc (prioridade alta primeiro).
3. Compare `metrics[primary_kpi]` de cada ad com a meta configurada — calcule % delta pro relatório.
4. Identifique padrões olhando os nomes de ad/adset/campanha: "todos os ads de público lookalike-X estão SCALE", "campanhas Reels superam Feed em CTR", etc. — isso é leitura sua sobre o resultado, o script não gera esse insight.

## Output (markdown)

```markdown
# 📊 Análise Meta ADS — janela {N}d

**Conta:** act_xxxxx
**Período:** últimos {N} dias
**Spend total:** R${spend_total}
**KPI primário:** {primary_kpi}

---

## 🟢 TOP SCALE (escalar agora) — {counts.scale} no total

| Ad | Campanha | Spend | Razão |
|---|---|---|---|
| {ad_name} | {campaign_name} | R${spend} | {decide_reason} |

## 🔴 TOP KILL (pausar) — {counts.kill} no total

| Ad | Campanha | Spend | Razão |
|---|---|---|---|
| {ad_name} | {campaign_name} | R${spend} | {decide_reason} |

## 🟡 KEEP (manter monitorando) — {counts.keep} no total

{lista resumida dos que vieram em keep_monitor}

---

## Padrões observados

- {insight 1 — sua leitura sobre nomes/públicos/formatos que se repetem nos grupos}
- {insight 2}

---

## Próximas ações sugeridas

1. Pausar os ads do bloco KILL → pergunte se o usuário quer que você execute via
   `python3 ~/.claude/skills/meta-ads-ratos/scripts/update.py ad --id XXX --status PAUSED`
2. Aumentar budget dos SCALE em 20-30% → nunca mais que isso de uma vez, reseta aprendizado do algoritmo
3. Replicar padrão {insight} em novas campanhas
```

## Como interpretar cada grupo

- **🟢 SCALE** — ads performando acima da meta com amostra suficiente. Sugerir aumentar budget.
- **🔴 KILL** — ads performando abaixo da meta com amostra suficiente, ou sem nenhuma conversão
  depois de gastar 3x a meta. Sugerir pausar.
- **🟡 KEEP** — dentro da banda aceitável, ou `KEEP-amostra` (ainda não gastou o mínimo pra decidir
  — **nunca** recomende pausar por baixo volume, isso mata ad bom antes da hora).

## Regras

- Nunca recomende ação sem mostrar o número que embasa ela.
- **Nunca pause ou altere budget sem confirmação explícita do usuário** — apresente o ranking e
  pergunte se ele quer que você execute a ação.
- Um ad em `KEEP-amostra` não é candidato a KILL — está sem dado suficiente, não sem performance.
- Ao escalar budget de um ad em SCALE, sugerir incremento de no máximo 20-30% por vez.
- Inclua sempre o nome real do ad (o script já retorna `ad_name`, não IDs crus).
