#!/usr/bin/env python3
"""
analyze_performance.py — motor de decisão SCALE/KILL/KEEP para meta-ads-ratos.

Fundido a partir de trafego-pago-automatizado (ZX LAB, fetch_metrics.py) pra
dentro de meta-ads-ratos. Principal diferença: em vez de ler um JSON
pré-coletado (paid-traffic-{N}d.json) e um perfil único de aluno
(meta_perfil.json), este script busca os dados ao vivo via SDK oficial
(mesma auth do meta-ads-ratos) e lê limiares por CLIENTE (limiares.yaml),
já que o meta-ads-ratos é multi-cliente (usa contas.yaml).

Uso:
  python3 analyze_performance.py --cliente dobralabs --days 7
  python3 analyze_performance.py --account act_123456 --days 7 --kpi cpl --target 25 --scale-at 0.8 --kill-at 1.5
  python3 analyze_performance.py --cliente dobralabs --days 7 --json    # output bruto em JSON
  python3 analyze_performance.py --cliente dobralabs --days 7 --save    # também grava snapshot em data/

Lê limiares de (nesta ordem de prioridade):
  1. --kpi/--target/--scale-at/--kill-at direto na linha de comando
  2. limiares.yaml (bloco do cliente, resolvido por --cliente)
"""
import argparse
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

SKILL_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(SKILL_ROOT / "scripts"))

from lib import init_api, resolve_account, print_error  # noqa: E402

from facebook_business.adobjects.adaccount import AdAccount  # noqa: E402

LIMIARES_PATH = SKILL_ROOT / "limiares.yaml"
DATA_DIR = SKILL_ROOT / "data"
BRT = timezone(timedelta(hours=-3))

CURRENCY_SYMBOLS = {"BRL": "R$", "EUR": "€", "USD": "$", "GBP": "£"}
CUR = "R$"

ACTION_TYPES = {
    "leads": [
        "lead",
        "onsite_conversion.lead_grouped",
        "leadgen.other",
        "offsite_conversion.fb_pixel_lead",
    ],
    "purchases": [
        "purchase",
        "onsite_conversion.purchase",
        "offsite_conversion.fb_pixel_purchase",
        "omni_purchase",
    ],
    "messages": [
        "onsite_conversion.messaging_conversation_started_7d",
        "onsite_conversion.messaging_first_reply",
    ],
    "installs": ["mobile_app_install", "app_install"],
}
PURCHASE_VALUE_TYPES = ACTION_TYPES["purchases"]

DEFAULT_KPI_META = {
    "cpl":          {"label": "CPL",  "better": "lower",  "scale_at": 0.8, "kill_at": 1.5},
    "cpa":          {"label": "CPA",  "better": "lower",  "scale_at": 0.8, "kill_at": 1.5},
    "roas":         {"label": "ROAS", "better": "higher", "scale_at": 0.8, "kill_at": 1.5},
    "cost_per_msg": {"label": "Custo/msg", "better": "lower", "scale_at": 0.8, "kill_at": 1.5},
    "cpm":          {"label": "CPM",  "better": "lower",  "scale_at": 0.8, "kill_at": 1.5},
    "ctr":          {"label": "CTR",  "better": "higher", "scale_at": 0.8, "kill_at": 1.5},
    "cpc":          {"label": "CPC",  "better": "lower",  "scale_at": 0.8, "kill_at": 1.5},
    "frequency":    {"label": "Frequência", "better": "lower", "scale_at": 0.8, "kill_at": 1.5},
    "cost_per_install": {"label": "Custo/instalação", "better": "lower", "scale_at": 0.8, "kill_at": 1.5},
}


# --------------------------------------------------------------------------
# limiares.yaml (leitura sem depender de PyYAML — parser mínimo do subset usado)
# --------------------------------------------------------------------------

def _load_limiares_yaml():
    if not LIMIARES_PATH.exists():
        return {}
    try:
        import yaml
        with open(LIMIARES_PATH, "r", encoding="utf-8") as f:
            data = yaml.safe_load(f) or {}
        return data.get("clientes", {})
    except ImportError:
        print_error(
            "PyYAML não instalado. Instale com: pip3 install pyyaml\n"
            "Ou passe os limiares direto: --kpi --target --scale-at --kill-at"
        )
        sys.exit(1)


def resolve_perfil(args):
    """Monta o 'perfil' (primary_kpi + lista de kpis) a partir do CLI ou do limiares.yaml."""
    if args.kpi and args.target:
        meta = dict(DEFAULT_KPI_META.get(args.kpi, {"label": args.kpi, "better": "lower"}))
        meta["key"] = args.kpi
        meta["target"] = float(args.target)
        if args.scale_at:
            meta["scale_at"] = float(args.scale_at)
        else:
            meta.setdefault("scale_at", 0.8)
        if args.kill_at:
            meta["kill_at"] = float(args.kill_at)
        else:
            meta.setdefault("kill_at", 1.5)
        return {"primary_kpi": args.kpi, "kpis": [meta]}

    clientes = _load_limiares_yaml()
    if not args.cliente:
        print_error("Informe --cliente <slug> (ver limiares.yaml) ou --kpi/--target direto.")
        sys.exit(1)
    cfg = clientes.get(args.cliente)
    if not cfg:
        print_error(
            f"Cliente '{args.cliente}' não encontrado em limiares.yaml.\n"
            f"Clientes cadastrados: {', '.join(clientes.keys()) or '(nenhum ainda)'}\n"
            f"Cadastre em {LIMIARES_PATH}"
        )
        sys.exit(1)

    kpis = []
    for k in cfg.get("kpis", []):
        meta = dict(DEFAULT_KPI_META.get(k["key"], {"label": k["key"], "better": "lower"}))
        meta.update(k)
        kpis.append(meta)
    if not kpis:
        print_error(f"Cliente '{args.cliente}' não tem KPIs configurados em limiares.yaml.")
        sys.exit(1)
    return {"primary_kpi": cfg.get("primary_kpi", kpis[0]["key"]), "kpis": kpis}


# --------------------------------------------------------------------------
# Cálculo de KPI e decisão (porta fiel do fetch_metrics.py original)
# --------------------------------------------------------------------------

def get_action_count(actions, action_type_list):
    if not actions:
        return 0.0
    total = 0.0
    for a in actions:
        if a.get("action_type") in action_type_list:
            try:
                total += float(a.get("value", 0) or 0)
            except (ValueError, TypeError):
                pass
    return total


def row_raws(row):
    return {
        "spend": float(row.get("spend") or 0),
        "impressions": int(row.get("impressions") or 0),
        "clicks": int(row.get("clicks") or 0),
        "reach": int(row.get("reach") or 0),
        "leads": get_action_count(row.get("actions"), ACTION_TYPES["leads"]),
        "purchases": get_action_count(row.get("actions"), ACTION_TYPES["purchases"]),
        "purchase_value": get_action_count(row.get("action_values"), PURCHASE_VALUE_TYPES),
        "messages": get_action_count(row.get("actions"), ACTION_TYPES["messages"]),
        "installs": get_action_count(row.get("actions"), ACTION_TYPES["installs"]),
    }


def merge_raws(target, src):
    for k, v in src.items():
        target[k] = target.get(k, 0) + v


def calc_kpi(raws, kpi_key):
    spend = raws.get("spend", 0)
    impressions = raws.get("impressions", 0)
    clicks = raws.get("clicks", 0)
    if kpi_key == "cpl":
        leads = raws.get("leads", 0)
        return (spend / leads) if leads > 0 else None
    if kpi_key == "cpa":
        purchases = raws.get("purchases", 0)
        return (spend / purchases) if purchases > 0 else None
    if kpi_key == "roas":
        return (raws.get("purchase_value", 0) / spend) if spend > 0 else None
    if kpi_key == "cost_per_msg":
        msgs = raws.get("messages", 0)
        return (spend / msgs) if msgs > 0 else None
    if kpi_key == "cost_per_install":
        installs = raws.get("installs", 0)
        return (spend / installs) if installs > 0 else None
    if kpi_key == "cpm":
        return (spend / impressions * 1000) if impressions > 0 else None
    if kpi_key == "ctr":
        return (clicks / impressions * 100) if impressions > 0 else None
    if kpi_key == "cpc":
        return (spend / clicks) if clicks > 0 else None
    if kpi_key == "frequency":
        reach = raws.get("reach", 0)
        return (impressions / reach) if reach > 0 else None
    return None


def decide(value, kpi_meta, spend):
    target = kpi_meta.get("target") or 0
    if target <= 0:
        return "KEEP", "target inválido"
    scale_at = kpi_meta.get("scale_at", 0.8)
    kill_at = kpi_meta.get("kill_at", 1.5)
    better = kpi_meta.get("better", "lower")
    min_spend = max(target * 1.2, 30)

    if value is None:
        if spend >= target * 3:
            return "KILL", f"sem conversões após {CUR}{spend:.2f} de gasto"
        return "KEEP-amostra", "amostra insuficiente"

    if spend < min_spend:
        return "KEEP-amostra", f"spend {CUR}{spend:.2f} < min {CUR}{min_spend:.2f}"

    if better == "lower":
        if value <= target * scale_at:
            return "SCALE", f"{kpi_meta['key']} {value:.2f} <= {target*scale_at:.2f} ({(target-value)/target*100:.0f}% abaixo da meta)"
        if value > target * kill_at:
            return "KILL", f"{kpi_meta['key']} {value:.2f} > {target*kill_at:.2f} ({(value-target)/target*100:.0f}% acima da meta)"
        return "KEEP", f"{kpi_meta['key']} {value:.2f} dentro da banda"
    else:
        if value >= target * (2 - scale_at):
            return "SCALE", f"{kpi_meta['key']} {value:.2f} >= {target*(2-scale_at):.2f} (acima da meta)"
        if value < target * (2 - kill_at):
            return "KILL", f"{kpi_meta['key']} {value:.2f} < {target*(2-kill_at):.2f} (muito abaixo)"
        return "KEEP", f"{kpi_meta['key']} {value:.2f} dentro da banda"


# --------------------------------------------------------------------------
# Fetch (via SDK oficial — mesma auth do meta-ads-ratos)
# --------------------------------------------------------------------------

def fetch_insights_rows(account_id, days):
    until = datetime.now(BRT).date()
    since = until - timedelta(days=days - 1)
    fields = [
        "ad_id", "ad_name", "adset_id", "adset_name",
        "campaign_id", "campaign_name", "objective",
        "spend", "impressions", "clicks", "reach", "frequency",
        "actions", "action_values",
    ]
    params = {
        "level": "ad",
        "time_range": {"since": since.isoformat(), "until": until.isoformat()},
        "filtering": [{"field": "ad.effective_status", "operator": "IN", "value": ["ACTIVE", "PAUSED"]}],
        "limit": 500,
    }
    account = AdAccount(account_id)
    cursor = account.get_insights(fields=fields, params=params)
    return [dict(r) for r in cursor]


def fetch_campaign_meta(account_id):
    account = AdAccount(account_id)
    fields = ["id", "name", "effective_status", "daily_budget", "lifetime_budget", "bid_strategy", "status"]
    out = {}
    for c in account.get_campaigns(fields=fields, params={"limit": 500}):
        out[c["id"]] = dict(c)
    return out


def fetch_account_currency(account_id):
    try:
        account = AdAccount(account_id)
        account.api_get(fields=["currency"])
        return account.get("currency") or "BRL"
    except Exception:
        return "BRL"


# --------------------------------------------------------------------------
# Agregação + ranking (adaptado: sem por-campanha, foco na lista rankeada)
# --------------------------------------------------------------------------

def aggregate(rows, perfil, campaign_meta):
    primary_kpi = perfil["primary_kpi"]
    kpi_meta_map = {k["key"]: k for k in perfil["kpis"]}
    primary_meta = kpi_meta_map[primary_kpi]

    ads = []
    account_raws = {}
    for row in rows:
        raws = row_raws(row)
        merge_raws(account_raws, raws)
        ad_metrics = {k["key"]: calc_kpi(raws, k["key"]) for k in perfil["kpis"]}
        decide_v, decide_r = decide(ad_metrics.get(primary_kpi), primary_meta, raws["spend"])
        meta = campaign_meta.get(row.get("campaign_id"), {})
        ads.append({
            "ad_id": row.get("ad_id"),
            "ad_name": row.get("ad_name", ""),
            "adset_name": row.get("adset_name", ""),
            "campaign_name": row.get("campaign_name", ""),
            "campaign_effective_status": meta.get("effective_status"),
            "spend": round(raws["spend"], 2),
            "metrics": {k: (round(v, 2) if v is not None else None) for k, v in ad_metrics.items()},
            "decide": decide_v,
            "decide_reason": decide_r,
        })

    return ads, account_raws, primary_kpi


def rank_and_print(ads, account_raws, primary_kpi, as_json):
    scale = sorted((a for a in ads if a["decide"] == "SCALE"), key=lambda a: a["spend"], reverse=True)
    kill = sorted((a for a in ads if a["decide"] == "KILL"), key=lambda a: a["spend"], reverse=True)
    keep = [a for a in ads if a["decide"].startswith("KEEP")]

    result = {
        "generated_at": datetime.now(BRT).isoformat(timespec="seconds"),
        "primary_kpi": primary_kpi,
        "spend_total": round(account_raws.get("spend", 0), 2),
        "total_ads": len(ads),
        "scale": scale[:3],
        "kill": kill[:3],
        "keep_monitor": keep[:3],
        "counts": {"scale": len(scale), "kill": len(kill), "keep": len(keep)},
    }

    if as_json:
        print(json.dumps(result, indent=2, ensure_ascii=False))
        return result

    print(f"\n📊 Performance — {len(ads)} ads ativos/pausados — gasto total {CUR}{result['spend_total']:.2f}\n")
    print(f"🟢 TOP SCALE ({len(scale)} no total):")
    for a in result["scale"]:
        print(f"  - {a['ad_name']} ({a['campaign_name']}) — {CUR}{a['spend']:.2f} — {a['decide_reason']}")
    if not scale:
        print("  (nenhum ad em SCALE nesta janela)")

    print(f"\n🔴 TOP KILL ({len(kill)} no total):")
    for a in result["kill"]:
        print(f"  - {a['ad_name']} ({a['campaign_name']}) — {CUR}{a['spend']:.2f} — {a['decide_reason']}")
    if not kill:
        print("  (nenhum ad em KILL nesta janela)")

    print(f"\n🟡 KEEP a monitorar ({len(keep)} no total, mostrando até 3):")
    for a in result["keep_monitor"]:
        print(f"  - {a['ad_name']} ({a['campaign_name']}) — {CUR}{a['spend']:.2f} — {a['decide_reason']}")

    print()
    return result


# --------------------------------------------------------------------------
# main
# --------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cliente", help="Slug do cliente em limiares.yaml (ver contas.yaml)")
    parser.add_argument("--account", help="act_XXXXXXXXX direto (ignora --cliente)")
    parser.add_argument("--days", type=int, default=7, help="Janela em dias (default: 7)")
    parser.add_argument("--kpi", help="KPI direto sem limiares.yaml (ex: cpl)")
    parser.add_argument("--target", help="Meta do KPI (usar com --kpi)")
    parser.add_argument("--scale-at", help="Limiar de scale, default 0.8")
    parser.add_argument("--kill-at", help="Limiar de kill, default 1.5")
    parser.add_argument("--json", action="store_true", help="Output em JSON bruto")
    parser.add_argument("--save", action="store_true", help="Salva snapshot em data/performance-{cliente}-{days}d.json")
    args = parser.parse_args()

    init_api()

    account_id = resolve_account(args.account) if args.account else None
    if not account_id:
        clientes = _load_limiares_yaml()
        cfg = clientes.get(args.cliente) if args.cliente else None
        account_id = (cfg or {}).get("conta_anuncio") or resolve_account(None)
    if not account_id:
        print_error("Informe --account act_XXX ou --cliente <slug com conta_anuncio em limiares.yaml/contas.yaml>")
        sys.exit(1)

    perfil = resolve_perfil(args)

    global CUR
    currency = fetch_account_currency(account_id)
    CUR = CURRENCY_SYMBOLS.get(currency, currency + " ")

    campaign_meta = fetch_campaign_meta(account_id)
    rows = fetch_insights_rows(account_id, args.days)
    ads, account_raws, primary_kpi = aggregate(rows, perfil, campaign_meta)
    result = rank_and_print(ads, account_raws, primary_kpi, args.json)

    if args.save:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        slug = args.cliente or account_id
        outfile = DATA_DIR / f"performance-{slug}-{args.days}d.json"
        outfile.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
        print(f"💾 snapshot salvo em {outfile}")


if __name__ == "__main__":
    main()
