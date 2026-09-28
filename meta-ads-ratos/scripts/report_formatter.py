#!/usr/bin/env python3
"""
report_formatter.py — formata o relatório de performance já coletado.

Reescrito na fusão de trafego-pago-automatizado (ZX LAB) pra dentro de
meta-ads-ratos: mesma INTERFACE que send_email_report.py e
send_whatsapp_report.py esperam (assemble_report / render_text / render_html
/ render_whatsapp), mas lendo o snapshot gerado por analyze_performance.py
(data/performance-{cliente}-{days}d.json) em vez de paid-traffic-{N}d.json.

Sem rede, sem recalcular métricas — só formata o que já foi coletado.
"""
import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

SKILL_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = SKILL_ROOT / "data"
WHATSAPP_LIMIT = 1200
STALE_AFTER = timedelta(hours=26)
BRT = timezone(timedelta(hours=-3))


def format_brl(value: Optional[float]) -> str:
    if value is None:
        return "—"
    rendered = f"{value:,.2f}"
    return "R$ " + rendered.replace(",", "\0").replace(".", ",").replace("\0", ".")


def _latest_snapshot(cliente: Optional[str] = None) -> Optional[Path]:
    """Acha o snapshot mais recente em data/. Se cliente for dado, filtra por ele."""
    if not DATA_DIR.exists():
        return None
    pattern = f"performance-{cliente}-*d.json" if cliente else "performance-*d.json"
    candidates = sorted(DATA_DIR.glob(pattern), key=lambda p: p.stat().st_mtime, reverse=True)
    return candidates[0] if candidates else None


def assemble_report(window: Optional[int] = None, cliente: Optional[str] = None) -> Dict[str, Any]:
    """
    Monta o dict de relatório a partir do snapshot mais recente salvo por
    `analyze_performance.py --save`. `window` filtra por dias exatos se dado.
    """
    snapshot_path = None
    if window and cliente:
        candidate = DATA_DIR / f"performance-{cliente}-{window}d.json"
        if candidate.exists():
            snapshot_path = candidate
    if snapshot_path is None:
        snapshot_path = _latest_snapshot(cliente)

    if snapshot_path is None:
        raise FileNotFoundError(
            f"Nenhum snapshot encontrado em {DATA_DIR}. "
            "Rode primeiro: python3 analyze_performance.py --cliente <slug> --days 7 --save"
        )

    data = json.loads(snapshot_path.read_text(encoding="utf-8"))

    generated_at = data.get("generated_at")
    stale = False
    if generated_at:
        try:
            gen_dt = datetime.fromisoformat(generated_at)
            stale = (datetime.now(BRT) - gen_dt) > STALE_AFTER
        except ValueError:
            pass

    filename_window = snapshot_path.stem.rsplit("-", 1)[-1].rstrip("d")

    return {
        "window": data.get("window_days") or filename_window,
        "generated_at": generated_at,
        "stale": stale,
        "primary_kpi": data.get("primary_kpi"),
        "spend_total": data.get("spend_total"),
        "total_ads": data.get("total_ads"),
        "scale": data.get("scale", []),
        "kill": data.get("kill", []),
        "keep_monitor": data.get("keep_monitor", []),
        "counts": data.get("counts", {}),
        "snapshot_file": snapshot_path.name,
    }


def _ad_line(a: Dict[str, Any]) -> str:
    return f"{a.get('ad_name','?')} ({a.get('campaign_name','?')}) — {format_brl(a.get('spend'))} — {a.get('decide_reason','')}"


def render_text(report: Dict[str, Any]) -> str:
    lines = []
    lines.append(f"RELATORIO META ADS — janela {report['window']}d")
    if report.get("stale"):
        lines.append("⚠️  DADO DEFASADO — rode analyze_performance.py de novo")
    lines.append(f"KPI primario: {report.get('primary_kpi')}")
    lines.append(f"Spend total: {format_brl(report.get('spend_total'))}  |  {report.get('total_ads')} ads")
    lines.append("")
    counts = report.get("counts", {})
    lines.append(f"SCALE ({counts.get('scale', 0)}):")
    for a in report["scale"]:
        lines.append(f"  - {_ad_line(a)}")
    if not report["scale"]:
        lines.append("  (nenhum)")
    lines.append("")
    lines.append(f"KILL ({counts.get('kill', 0)}):")
    for a in report["kill"]:
        lines.append(f"  - {_ad_line(a)}")
    if not report["kill"]:
        lines.append("  (nenhum)")
    lines.append("")
    lines.append(f"KEEP a monitorar ({counts.get('keep', 0)}, mostrando ate 3):")
    for a in report["keep_monitor"]:
        lines.append(f"  - {_ad_line(a)}")
    return "\n".join(lines)


def render_html(report: Dict[str, Any]) -> str:
    def rows(ads: List[Dict[str, Any]]) -> str:
        if not ads:
            return "<tr><td colspan='3'><em>nenhum</em></td></tr>"
        out = []
        for a in ads:
            out.append(
                f"<tr><td>{a.get('ad_name','?')}</td><td>{a.get('campaign_name','?')}</td>"
                f"<td>{format_brl(a.get('spend'))}</td><td>{a.get('decide_reason','')}</td></tr>"
            )
        return "\n".join(out)

    stale_banner = (
        "<p style='color:#b42318;font-weight:bold;'>⚠️ DADO DEFASADO — rode analyze_performance.py de novo</p>"
        if report.get("stale") else ""
    )
    counts = report.get("counts", {})
    return f"""
    <html><body style="font-family:Arial,sans-serif;">
    <h2>📊 Relatório Meta ADS — janela {report['window']}d</h2>
    {stale_banner}
    <p><b>KPI primário:</b> {report.get('primary_kpi')}<br>
    <b>Spend total:</b> {format_brl(report.get('spend_total'))} — {report.get('total_ads')} ads</p>

    <h3>🟢 SCALE ({counts.get('scale', 0)})</h3>
    <table border="1" cellpadding="6" cellspacing="0">
      <tr><th>Ad</th><th>Campanha</th><th>Spend</th><th>Razão</th></tr>
      {rows(report['scale'])}
    </table>

    <h3>🔴 KILL ({counts.get('kill', 0)})</h3>
    <table border="1" cellpadding="6" cellspacing="0">
      <tr><th>Ad</th><th>Campanha</th><th>Spend</th><th>Razão</th></tr>
      {rows(report['kill'])}
    </table>

    <h3>🟡 KEEP a monitorar ({counts.get('keep', 0)}, até 3)</h3>
    <table border="1" cellpadding="6" cellspacing="0">
      <tr><th>Ad</th><th>Campanha</th><th>Spend</th><th>Razão</th></tr>
      {rows(report['keep_monitor'])}
    </table>
    </body></html>
    """


def render_whatsapp(report: Optional[Dict[str, Any]] = None, **assemble_kwargs: Any) -> str:
    report = report or assemble_report(**assemble_kwargs)
    counts = report.get("counts", {})

    def short(a: Dict[str, Any]) -> str:
        return f"- {a.get('ad_name','?')[:30]} ({format_brl(a.get('spend'))})"

    lines = [f"*Relatório Meta ADS — {report['window']}d*"]
    if report.get("stale"):
        lines.append("⚠️ dado defasado")
    lines.append(f"Spend: {format_brl(report.get('spend_total'))} | {report.get('total_ads')} ads")
    lines.append("")
    lines.append(f"🟢 SCALE ({counts.get('scale', 0)}):")
    lines.extend(short(a) for a in report["scale"][:3]) or lines.append("(nenhum)")
    lines.append("")
    lines.append(f"🔴 KILL ({counts.get('kill', 0)}):")
    lines.extend(short(a) for a in report["kill"][:3]) or lines.append("(nenhum)")

    text = "\n".join(lines)
    if len(text) <= WHATSAPP_LIMIT:
        return text
    suffix = "\n… _resumido pra caber no WhatsApp_"
    return text[: WHATSAPP_LIMIT - len(suffix)].rstrip() + suffix


def main() -> int:
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("--format", choices=["text", "html", "whatsapp"], default="text")
    parser.add_argument("--cliente", help="Filtra snapshot por cliente")
    parser.add_argument("--window", type=int, help="Filtra snapshot por janela em dias")
    args = parser.parse_args()

    report = assemble_report(window=args.window, cliente=args.cliente)
    if args.format == "text":
        print(render_text(report))
    elif args.format == "html":
        print(render_html(report))
    else:
        print(render_whatsapp(report))
    return 0


if __name__ == "__main__":
    import sys
    sys.exit(main())
