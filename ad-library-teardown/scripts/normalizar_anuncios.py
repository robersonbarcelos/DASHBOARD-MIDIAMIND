#!/usr/bin/env python3
"""
normalizar_anuncios.py · prepara anúncios da biblioteca da Meta (coletados pelo sc.py) para o teardown.

Entrada : JSON do `sc.py get /v1/facebook/adLibrary/company/ads ... --out arquivo.json` (ou search/ads).
Saída   : tabela normalizada (JSON) e relatório em Markdown com: formatos, ângulos pré-marcados, CTAs, destinos,
          criativos que se repetem (variações) e anúncios há mais tempo no ar.

O que NÃO faz: não diz que um anúncio "funciona". A biblioteca pública NÃO mostra gasto nem conversão em anúncio comum.
Anúncio no ar há muito tempo e criativo repetido são SINAIS (o anunciante continua pagando), não prova de resultado.
A leitura dos ângulos é um pré-marcador por palavras; quem decide o ângulo de verdade é o Claude lendo o texto.
"""
import argparse
import collections
import datetime
import hashlib
import json
import re
import sys
from pathlib import Path
from urllib.parse import urlparse

sys.stdout.reconfigure(encoding="utf-8")

ANGULOS = {
    "oferta/preço": r"\b(\d+\s?%|desconto|oferta|promo[çc][aã]o|gr[aá]tis|frete|a partir de|parcel|sale|off|discount|free|deal)\b|r\$\s?\d",
    "urgência": r"\b(hoje|[uú]ltimas?|s[oó] at[eé]|termina|acaba|corra|[uú]ltimo dia|por tempo limitado|agora|today|limited|ends|hurry)\b",
    "prova social": r"\b(\d+\s?(mil|k)?\s?(clientes|pessoas|avalia[çc][oõ]es|vendas)|milhares|mais vendido|recomendad|depoimento|best[- ]?seller|trusted|reviews?)\b",
    "garantia": r"\b(garantia|devolu[çc][aã]o|sem risco|satisfa[çc][aã]o|money[- ]?back|guarantee)\b",
    "comparação": r"\b(melhor que|em vez de|ao inv[eé]s de|vs\.?|compare|alternativa|sem precisar)\b",
    "dor/problema": r"\b(cansado|chega de|problema|dificuldade|sofr|perdendo|desperdi[çc]|tired of|struggling|stop)\b",
    "novidade": r"\b(novo|nova|lan[çc]amento|chegou|conhe[çc]a|novidade|introducing|new|launch)\b",
    "benefício": r"\b(economize|ganhe|aumente|reduza|mais r[aá]pido|facilita|simples|f[aá]cil|save|boost|easier|faster)\b",
}


def _hoje():
    return datetime.datetime.now(datetime.timezone.utc)


def _dt(epoch):
    try:
        return datetime.datetime.fromtimestamp(int(epoch), tz=datetime.timezone.utc)
    except (TypeError, ValueError, OSError):
        return None


def _texto(snap):
    corpo = snap.get("body")
    if isinstance(corpo, dict):
        corpo = corpo.get("text")
    if not corpo and snap.get("cards"):
        corpo = (snap["cards"][0] or {}).get("body")
    return (corpo or "").strip()


def formato(snap):
    if snap.get("videos"):
        return "vídeo"
    if len(snap.get("cards") or []) > 1:
        return f"carrossel ({len(snap['cards'])})"
    if snap.get("images"):
        return "imagem"
    return (snap.get("display_format") or "outro").lower()


def normalizar(d):
    linhas = []
    for pag in d.get("paginas", []):
        for ad in pag.get("results", []):
            snap = ad.get("snapshot") or {}
            ini, fim = _dt(ad.get("start_date")), _dt(ad.get("end_date"))
            ativo = bool(ad.get("is_active"))
            ref = _hoje() if ativo or not fim else fim
            dias = max(0, (ref - ini).days) if ini else None
            texto = _texto(snap)
            titulo = snap.get("title") or ""
            norm = re.sub(r"\W+", " ", (texto + " " + titulo).lower()).strip()
            dinamico = "{{" in (texto + titulo) or (snap.get("display_format") or "").upper() == "DPA" or titulo == "default_collection_headline"
            if dinamico:   # anúncio de catálogo: o texto é um molde preenchido por produto, não uma mensagem escrita
                texto, titulo = "", ""
            tags = [n for n, p in ANGULOS.items() if re.search(p, texto + " " + titulo, re.I)]
            destino = urlparse(snap.get("link_url") or "").netloc
            linhas.append(dict(ad_id=ad.get("ad_archive_id"), pagina=ad.get("page_name") or snap.get("page_name"), ativo=ativo,
                               inicio=ini.date().isoformat() if ini else "", dias_no_ar=dias, plataformas=ad.get("publisher_platform") or [],
                               formato=formato(snap), formato_meta=snap.get("display_format"), dinamico=dinamico, texto=texto, titulo=titulo, cta=snap.get("cta_text") or "",
                               cta_tipo=snap.get("cta_type") or "", destino=destino, angulos=tags,
                               grupo=hashlib.md5(norm.encode()).hexdigest()[:8] if norm and not dinamico else "", url=ad.get("url") or ""))
    por_grupo = collections.Counter(l["grupo"] for l in linhas if l["grupo"])
    for l in linhas:
        l["variacoes"] = por_grupo.get(l["grupo"], 1) if l["grupo"] else 1
    return linhas


def relatorio(linhas, top):
    n = len(linhas)
    ativos = sum(1 for l in linhas if l["ativo"])
    grupos = {l["grupo"] for l in linhas if l["grupo"]}
    din = sum(1 for l in linhas if l["dinamico"])
    md = [f"# Teardown de anúncios (biblioteca da Meta): {linhas[0]['pagina'] if linhas else '-'}", "",
          f"- Anúncios analisados: {n} | ativos: {ativos} | criativos distintos (por texto): {len(grupos)}",
          f"- Anúncios de **catálogo dinâmico** (texto é molde por produto, ficam fora da leitura de ângulo): {din}",
          "- **Leitura:** anúncio ativo e criativo repetido são sinais, não prova de resultado. Gasto, alcance e conversão não são públicos para anúncio comum.", ""]
    md += ["## Formatos", "", "| Formato | Anúncios |", "|---|---:|"] + [f"| {k} | {v} |" for k, v in collections.Counter(l["formato"] for l in linhas).most_common()]
    md += ["", "## Ângulos (pré-marcação por palavras, a confirmar lendo os textos)", "", "| Ângulo | Anúncios | Exemplo de abertura |", "|---|---:|---|"]
    contagem = collections.defaultdict(list)
    for l in linhas:
        for t in l["angulos"]:
            contagem[t].append(l)
    for t, ls in sorted(contagem.items(), key=lambda kv: -len(kv[1])):
        ex = (ls[0]["titulo"] or ls[0]["texto"])[:80].replace("|", "/")
        md.append(f"| {t} | {len(ls)} | {ex} |")
    sem = sum(1 for l in linhas if not l["angulos"] and not l["dinamico"])
    md.append(f"| (sem ângulo marcado) | {sem} | |")
    md += ["", "## CTAs e destinos", "", "| CTA | Anúncios |", "|---|---:|"] + [f"| {k or '(vazio)'} | {v} |" for k, v in collections.Counter(l["cta"] for l in linhas).most_common(8)]
    md += ["", "| Destino | Anúncios |", "|---|---:|"] + [f"| {k or '(vazio)'} | {v} |" for k, v in collections.Counter(l["destino"] for l in linhas).most_common(8)]
    md += ["", f"## Há mais tempo no ar (top {top})", "", "| Dias | Ativo | Formato | Variações | Abertura | CTA |", "|---:|---|---|---:|---|---|"]
    for l in sorted([x for x in linhas if x["dias_no_ar"] is not None], key=lambda x: -x["dias_no_ar"])[:top]:
        md.append(f"| {l['dias_no_ar']} | {'sim' if l['ativo'] else 'não'} | {l['formato']} | {l['variacoes']} | {'(catálogo dinâmico)' if l['dinamico'] else (l['titulo'] or l['texto'])[:70].replace('|', '/')} | {l['cta']} |")
    rep = sorted({l["grupo"]: l for l in linhas if l["variacoes"] > 1 and not l["dinamico"]}.values(), key=lambda x: -x["variacoes"])[:top]
    if rep:
        md += ["", "## Criativos que se repetem (mesmo texto, várias versões)", "", "| Versões | Abertura |", "|---:|---|"]
        md += [f"| {l['variacoes']} | {(l['titulo'] or l['texto'])[:90].replace('|', '/')} |" for l in rep]
    md.append("")
    return "\n".join(md)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("arquivos", nargs="+")
    ap.add_argument("--top", type=int, default=10)
    ap.add_argument("--md")
    ap.add_argument("--json")
    a = ap.parse_args()
    linhas = []
    for f in a.arquivos:
        linhas += normalizar(json.loads(Path(f).read_text(encoding="utf-8")))
    md = relatorio(linhas, a.top)
    if a.json:
        Path(a.json).parent.mkdir(parents=True, exist_ok=True)
        Path(a.json).write_text(json.dumps(linhas, ensure_ascii=False, indent=1), encoding="utf-8")
    if a.md:
        Path(a.md).parent.mkdir(parents=True, exist_ok=True)
        Path(a.md).write_text(md, encoding="utf-8")
        print(f"salvo em {a.md}")
    else:
        print(md)


if __name__ == "__main__":
    main()
