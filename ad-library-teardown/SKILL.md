---
name: ad-library-teardown
description: "Teardown de anúncios de concorrentes nas bibliotecas públicas (Meta/Facebook e Instagram, Google e LinkedIn) — lista os anúncios ativos, mede há quantos dias estão no ar e quais criativos se repetem, agrupa por ângulo de venda (dor, oferta, urgência, prova, garantia, comparação), lê a promessa da landing page, transcreve vídeos e entrega testes recomendados para o nosso cliente. Usar quando o usuário disser 'anúncios do concorrente', 'o que o concorrente está anunciando', 'biblioteca de anúncios', 'ad library', 'teardown de anúncios', 'ângulos que o concorrente usa', 'benchmark de anúncios', 'inspiração para campanha', ou pelo comando /ads-ratos concorrentes. Faz parte do processo do ads-ratos: roda ANTES de ads-plan/ads-create (pesquisa) e na auditoria (benchmark). Não afirma que um anúncio 'funciona' (a biblioteca pública não mostra gasto nem conversão)."
metadata:
  version: 1.0.0
  origem: método do ad-library-teardown do ScrapeCreators/social-media-research-skills (MIT), reescrito em português, com o MCP de anúncios da Meta como primeira fonte
---

# Ad Library Teardown · Anúncios dos concorrentes

## Onde entra no processo de Meta Ads (ads-ratos)

```
/ads-ratos concorrentes <marca|domínio>     ← esta skill (pesquisa)
        │
        ├─► ads-plan   (estratégia: ângulos que ninguém usa, mix de formatos)
        ├─► ads-dna    (identidade do cliente) ─► ads-create (brief de campanha com os testes recomendados)
        └─► /ads-ratos auditoria (benchmark: nossos criativos x o mercado)
meta-ads-ratos executa; esta skill só PESQUISA.
```

## Quando usar / não usar
**Usar:** antes de planejar ou criar campanha; para entender como a concorrência vende (Servitec x assistências, BNB Connect x gestoras de temporada, Super Agente IA x ferramentas de IA); depois de queda de resultado, para ver o que o mercado está fazendo.
**Não usar:** para dizer qual anúncio converte (isso só o painel do próprio anunciante sabe); para diagnosticar a nossa conta (`/ads-ratos diagnostico`); para copiar texto de anúncio (mecanismo e ângulo sim, frase não).

## Fontes, em ordem de preferência

| Biblioteca | Primeiro | Depois (ScrapeCreators, com custo) |
|---|---|---|
| **Meta** (Facebook e Instagram) | MCP `ads_library_search` (grátis; precisa de conta de anúncio ativa; **até 50 anúncios** por chamada; filtros `search_terms`, `page_ids`, `countries` com código ISO-2 como `BR`, `ad_active_status`; devolve texto, página, data e link do snapshot). **Não usar para extração em massa.** | achar a página: `/v1/facebook/adLibrary/search/companies` (`query`); listar com filtros: `/v1/facebook/adLibrary/company/ads` (`pageId` ou `companyName`, `country`, `status=ACTIVE`, `media_type`, `language`, `start_date`, `cursor`; 30 por chamada); detalhe e transcrição: `/v1/facebook/adLibrary/ad` (`id`, `get_transcript`) |
| **Google** | (sem MCP) | `/v1/google/adLibrary/advertisers/search` (`query`, `region`) → `/v1/google/company/ads` (`advertiser_id` ou `domain`, `region`, `platform`, `format`). **`get_ad_details=true` custa 25 créditos**, só com OK |
| **LinkedIn** | (sem MCP) | `/v1/linkedin/ads/search` (`company`, `keyword`, `countries`, `paginationToken`) |

Custos e formatos de resposta: `skills/social-media/scrapecreators-api/references/esquemas-resposta.md` (o cliente é `scrapecreators-api/scripts/sc.py`, com trava de custo; `describe` mostra os parâmetros sem gastar). Chamar `ads_library_search` seguindo as instruções da própria ferramenta (ela pede identificadores de conversa e do modelo).

## GATE 0 · Escopo e custo (uma mensagem)
Perguntar o que faltar:
1. **Cliente** (de `contas.yaml`) e **objetivo** (planejar campanha, diagnosticar queda, buscar ideia de criativo, benchmark da auditoria)
2. **Concorrentes:** nomes, domínios ou links de página (3 a 5 é bom)
3. **País** (padrão `BR`) e **plataformas** (Meta, Google, LinkedIn)
4. **Janela:** só anúncios ativos (padrão) ou histórico
5. **Orçamento de créditos** (Meta via MCP não gasta; o resto: ~1 crédito por 30 anúncios; transcrição 1 por vídeo; Google com detalhes 25)

Exemplo: 4 concorrentes × (1 busca de página + 2 páginas de anúncios) = ~12 créditos; +5 transcrições = ~17. Mostrar com `--dry-run` e esperar "pode" se passar de 10 créditos.

## Processo

### 1. Achar o anunciante certo (e confirmar)
Buscar a página/anunciante e **mostrar os candidatos ao usuário** quando houver nomes parecidos ou mais de um país (ex.: "Nike" tem página global, do Brasil e da Índia). Usar o `page_id` confirmado, não o nome solto.

### 2. Coletar anúncios ativos
Meta pelo MCP (até 50) para a visão rápida; para volume, `company/ads` no ScrapeCreators (2 a 3 páginas):
```
python skills/social-media/scrapecreators-api/scripts/sc.py get /v1/facebook/adLibrary/company/ads --param pageId=<id> --param country=BR --param status=ACTIVE --pages 2 --out analises/concorrentes/dados/meta-<marca>.json
```

### 3. Normalizar (automático)
```
python SKILLS/META-ADS-RATOS/ad-library-teardown/scripts/normalizar_anuncios.py <arquivos.json> --top 10 --md ad-teardown-<marca>.md --json ad-teardown-<marca>.json
```
Entrega: formatos, ângulos **pré-marcados por palavras** (conferir lendo), CTAs, destinos, criativos repetidos (mesmo texto, várias versões), anúncios há mais tempo no ar e a contagem de **anúncios de catálogo dinâmico** (o texto é um molde por produto, `{{product.name}}`; ficam fora da leitura de ângulo).

### 4. Ler de verdade (o script não decide ângulo)
Ler os 10 a 15 criativos que estão há **mais tempo no ar** e os **mais repetidos**. Ver imagem ou vídeo (abrir o link do snapshot; `video-perception` para vídeo). Classificar o ângulo real de cada um e a persona que ele parece mirar.

### 5. Transcrever vídeos principais (opcional, até 5, com OK)
`/v1/facebook/adLibrary/ad` com `get_transcript` (1 crédito, vídeo de até 2 minutos). Extrair gancho falado, promessa, prova e CTA. Marcar transcrição aproximada como aproximada.

### 6. Landing page
Para os 1 a 3 destinos mais usados, abrir a página (leitura apenas) e anotar: promessa principal, oferta, prova, preço, CTA, **consistência anúncio → página**.

### 7. Clusters
Por **ângulo** (dor, oferta, urgência, prova social, garantia, comparação, benefício, novidade), **persona**, **objeção tratada**, **formato** (imagem, carrossel, vídeo, catálogo) e **CTA**.

### 8. O que parecem estar testando, lacunas e testes para nós
- **Testando:** várias versões do mesmo criativo com uma variável mudando (texto, imagem, CTA) indicam teste em andamento.
- **Lacunas:** ângulo ou formato que ninguém usa, objeção que ninguém responde, persona ignorada.
- **Testes recomendados para o cliente:** 3 a 5, cada um com hipótese, o que muda, a métrica e a verba mínima sugerida. Cruzar com o DNA do cliente (`ads-dna`) e com `ads-plan`.

## Saída (salvar em `clients/[cliente]/runs/[AAAA-MM-DD]/ad-teardown-[marca].md`, ou na pasta atual se não houver pasta do cliente)

```
# Teardown de anúncios · [marca] · [Meta/Google/LinkedIn] · [país] · [data]
## Resumo
- Anúncios analisados / ativos / criativos distintos / catálogo dinâmico
- Posicionamento principal e oferta que mais se repete
- Custo em créditos
## Ângulos (com exemplos) e personas
## Formatos e CTAs
## Há mais tempo no ar e criativos repetidos (sinais, não prova)
## Vídeos: gancho, promessa, prova (transcrição)
## Landing: promessa, oferta, preço, coerência com o anúncio
## O que parecem estar testando
## Lacunas e oportunidades
## Testes recomendados para [cliente]
| Hipótese | O que muda | Métrica | Verba mínima |
## Fontes (links dos anúncios)
```

## Regras de honestidade
- **Ativo não é vencedor.** Dizer "está no ar há N dias" ou "se repete", nunca "converte bem".
- **Não inventar** gasto, alcance, conversão, público ou segmentação. Em anúncio comum, a Meta não publica gasto nem alcance; só categorias reguladas (política, habitação, emprego, crédito) mostram.
- **"Parece", "sugere"** para tudo que é inferência do conteúdo.
- **Mecanismo, não texto:** o relatório cita o criativo como evidência (com link); o texto a publicar vem das skills de criação do Master com a voz do cliente, passa por `copy-qa-sms` (sem travessão) e nunca copia frase de concorrente.
- **Anúncios de catálogo dinâmico** não revelam mensagem; não contar como ângulo.
- **Custo:** nunca passar do aprovado no Gate 0.

## Encaminhamentos
| Resultado | Ir para |
|---|---|
| Testes e ângulos definidos | `ads-plan` (estratégia) → `ads-dna` → `ads-create` (brief) |
| Criar campanha | `meta-ads-ratos` (execução, sempre PAUSED até aprovar) |
| Benchmark para relatório do cliente | `/ads-ratos auditoria` ou `relatorio` |
| Comentários dos anúncios deles | `comment-mining-sms` |
| Copy do criativo novo | `carousel-writer-sms`, `post-writer-sms`, `caption-writer-sms` + `copy-qa-sms` |
