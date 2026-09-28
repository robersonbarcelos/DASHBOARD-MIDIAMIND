---
name: meta-relatorio-whatsapp
description: "Configura, testa e diagnostica o relatório de tráfego pago Meta no WhatsApp pela Cloud API oficial ou Evolution API. Triggers: instalar relatório no WhatsApp, receber resumo no WhatsApp, configurar WhatsApp Cloud API, usar Evolution no relatório, testar mensagem de métricas, relatório de tráfego não chegou no WhatsApp."
model: sonnet
effort: low
---

# Relatório Meta no WhatsApp

> Fundida a partir de `trafego-pago-automatizado` (ZX LAB) pra dentro de `meta-ads-ratos`.
> Usa o mesmo `.env` da skill e o snapshot gerado por `analyze_performance.py --save`
> em vez do coletor cron original. Nunca chama a Graph API de anúncios nem recalcula métricas
> — só formata e envia o que já foi calculado.

Scripts: `~/.claude/skills/meta-ads-ratos/scripts/{report_formatter.py, send_whatsapp_report.py}`

## Antes de começar

Confirme que existe pelo menos um snapshot de performance:

```bash
ls ~/.claude/skills/meta-ads-ratos/data/performance-*.json
```

Se não existir, rode primeiro a análise (ver skill `meta-performance-analyzer`):

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/analyze_performance.py --cliente <slug> --days 7 --save
```

## 1. Escolher o provider

### Cloud API oficial — padrão recomendado

- Usa a infraestrutura oficial da Meta, sem servidor próprio.
- É a melhor escolha para quem já tem Business Manager e app Meta.
- Para **texto livre**, só entrega dentro da janela de 24 horas após o destinatário mandar uma mensagem ao número da Cloud API.
- Pra manter a janela aberta sem depender de mandar "oi" todo dia, usar um template aprovado pela Meta — o emissor padrão manda texto livre; template exige configurar o template aprovado e trocar o payload pra `template`.

Não esconder essa limitação. Se estiver fora da janela, explicar que o sistema não está quebrado: a Meta bloqueou texto livre pela regra das 24 horas.

### Evolution API

- Não tem a janela de 24 horas de texto livre.
- Exige uma instância Evolution própria, conectada e disponível em um servidor.
- Escolher somente se a pessoa já mantém essa infraestrutura.

## 2. Preencher a configuração

Abrir `~/.claude/skills/meta-ads-ratos/.env` — **é o mesmo arquivo do `META_ADS_TOKEN`**, não crie
um novo. Nunca pedir que a pessoa cole token ou chave na conversa.

Para Cloud API:

```dotenv
REPORT_WHATSAPP_PROVIDER=cloud_api
WHATSAPP_PHONE_NUMBER_ID=
WHATSAPP_TOKEN=
REPORT_WHATSAPP_TO=
```

Para Evolution:

```dotenv
REPORT_WHATSAPP_PROVIDER=evolution
EVOLUTION_URL=
EVOLUTION_API_KEY=
EVOLUTION_INSTANCE=
REPORT_WHATSAPP_TO=
```

Em `REPORT_WHATSAPP_TO`, usar somente o número com DDI e DDD.

> **Atenção ao formato do número.** O WhatsApp normaliza o número antes de entregar: um celular
> brasileiro informado como `55` + DDD + `9XXXXXXXX` (13 dígitos) pode ser entregue como `55` + DDD
> + `XXXXXXXX` (12 dígitos, sem o nono dígito), dependendo de como a conta foi registrada. Isso é
> normal e não é erro. Se a mensagem não chegar, teste o número nos dois formatos antes de suspeitar
> da configuração.

Proteger o arquivo:

```bash
chmod 600 ~/.claude/skills/meta-ads-ratos/.env
```

## 3. Ver antes de enviar

Formato curto:

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/report_formatter.py --format whatsapp --cliente <slug>
```

Validar o provider e ver a mensagem exata sem rede:

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/send_whatsapp_report.py --dry-run
```

O destino aparece mascarado, com apenas os quatro últimos dígitos. A mensagem fica abaixo de 1.200
caracteres; quando necessário, a cauda é resumida e isso aparece no texto.

## 4. Enviar na hora

```bash
python3 ~/.claude/skills/meta-ads-ratos/scripts/send_whatsapp_report.py
```

## 5. Agendamento diário (opcional — manual, não automático)

O produto original (macOS) usava LaunchAgent. Nesta máquina (Windows), o equivalente é
`schtasks`. **Não crie a tarefa agendada sozinho** — apresente o comando e peça confirmação
explícita do usuário antes de rodar, já que isso cria uma automação persistente no sistema:

```cmd
schtasks /create /tn "MetaAdsRatos-RelatorioWhatsApp" /tr "python \"%USERPROFILE%\.claude\skills\meta-ads-ratos\scripts\send_whatsapp_report.py\"" /sc daily /st 08:20 /f
```

Antes disso, o snapshot precisa estar atualizado todo dia — combine com uma tarefa agendada
equivalente pra `analyze_performance.py --save` (ex: 08:05), também só com confirmação do usuário.

Pra remover depois:

```cmd
schtasks /delete /tn "MetaAdsRatos-RelatorioWhatsApp" /f
```

## 6. Quando não chegar

1. Rodar `--dry-run` e corrigir exatamente as chaves listadas.
2. Conferir se o snapshot existe e se a coleta tem menos de 26 horas (`analyze_performance.py --save` de novo).
3. Na Cloud API, mandar um "oi" ao número e tentar novamente. Fora da janela de 24 horas, usar template aprovado ou escolher Evolution.
4. Na Cloud API, conferir o Phone Number ID e se o token continua válido.
5. Na Evolution, conferir URL, nome da instância e se ela está conectada.
6. Rodar o envio imediato e checar a saída no terminal.

Nunca mostrar token, API key nem o número completo durante o diagnóstico.
