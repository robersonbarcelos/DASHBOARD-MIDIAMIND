---
name: meta-relatorio-email
description: "Configura, testa e diagnostica o relatório de tráfego pago Meta por e-mail. Triggers: instalar relatório por e-mail, receber resumo no e-mail, configurar SMTP do relatório, testar e-mail de métricas, relatório de tráfego não chegou no e-mail."
model: sonnet
effort: low
---

# Relatório Meta por e-mail

> Fundida a partir de `trafego-pago-automatizado` (ZX LAB) pra dentro de `meta-ads-ratos`.
> Usa o mesmo `.env` da skill e o snapshot gerado por `analyze_performance.py --save`
> em vez do coletor cron original. Nunca chama a Graph API nem recalcula métricas — só
> formata e envia o que já foi calculado.

Scripts: `~/.claude/skills/meta-ads-ratos/scripts/{report_formatter.py, send_email_report.py}`

## Antes de começar

Confirme que existe pelo menos um snapshot de performance:

```bash
ls ~/.claude/skills/meta-ads-ratos/data/performance-*.json
```

Se não existir, rode primeiro a análise (ver skill `meta-performance-analyzer`):

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/analyze_performance.py --cliente <slug> --days 7 --save
```

## 1. Preencher a configuração

Abrir `~/.claude/skills/meta-ads-ratos/.env` — **é o mesmo arquivo do `META_ADS_TOKEN`**, não crie
um novo — e adicionar:

```dotenv
REPORT_EMAIL_TO=
REPORT_EMAIL_FROM=
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
SMTP_TLS=true
```

- Usar em `REPORT_EMAIL_TO` o endereço que receberá o relatório.
- Usar em `REPORT_EMAIL_FROM` o remetente autorizado pelo servidor SMTP.
- No Gmail, usar `smtp.gmail.com`, porta `587`, TLS `true` e uma **senha de app** em `SMTP_PASSWORD`. A senha normal da conta costuma ser recusada.
- Nunca colar senha em conversa, commit ou arquivo do repositório. Salvar somente no `.env` local.

Confirmar a proteção do arquivo:

```bash
chmod 600 ~/.claude/skills/meta-ads-ratos/.env
```

## 2. Ver antes de enviar

Para inspecionar apenas o conteúdo:

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/report_formatter.py --format text --cliente <slug>
python3 ~/.claude/skills/meta-ads-ratos/scripts/report_formatter.py --format html --cliente <slug>
```

Para montar o e-mail completo sem abrir conexão:

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/send_email_report.py --dry-run
```

Se o snapshot estiver ausente ou tiver mais de 26 horas, o conteúdo avisará que o dado está
indisponível ou defasado. Não tratar esse aviso como número atual.

## 3. Enviar na hora

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/send_email_report.py
```

## 4. Agendamento diário (opcional — manual, não automático)

O produto original (macOS) usava LaunchAgent. Nesta máquina (Windows), o equivalente é
`schtasks`. **Não crie a tarefa agendada sozinho** — apresente o comando e peça confirmação
explícita do usuário antes de rodar, já que isso cria uma automação persistente no sistema:

```cmd
schtasks /create /tn "MetaAdsRatos-RelatorioEmail" /tr "python \"%USERPROFILE%\.claude\skills\meta-ads-ratos\scripts\send_email_report.py\"" /sc daily /st 08:20 /f
```

Antes disso, o snapshot precisa estar atualizado todo dia — combine com uma tarefa agendada
equivalente pra `analyze_performance.py --save` (ex: 08:05), também só com confirmação do usuário.

Pra remover depois:

```cmd
schtasks /delete /tn "MetaAdsRatos-RelatorioEmail" /f
```

## 5. Quando não chegar

1. Rodar o comando com `--dry-run` e corrigir todas as chaves listadas.
2. Conferir se o snapshot existe e se a coleta é recente (`analyze_performance.py --save` de novo).
3. Conferir `SMTP_HOST`, porta e `SMTP_TLS`.
4. Se aparecer erro de autenticação no Gmail, gerar uma senha de app e substituir somente `SMTP_PASSWORD`.
5. Verificar spam e se `REPORT_EMAIL_FROM` é aceito pelo servidor.
6. Rodar o envio imediato e checar a saída no terminal.

Nunca exibir `SMTP_PASSWORD` durante o diagnóstico.
