// Vercel Serverless Function — Indicador -> Meta -> Alerta
// Roda a lógica do meta-ads-ratos/scripts/analyze_performance.py (decide()),
// porém direto contra a Graph API + Supabase, disparado por Vercel Cron.
//
// Variáveis de ambiente necessárias (configurar em Vercel > Project Settings
// > Environment Variables — NUNCA no código):
//   META_ADS_TOKEN        — mesmo token do meta-ads-ratos/.env
//   SUPABASE_URL           — https://pgqpdjtandledmrgmych.supabase.co
//   SUPABASE_SECRET_KEY     — a secret key (nunca a publishable aqui)
//   TELEGRAM_BOT_TOKEN     — opcional; se ausente, só grava no Supabase e não avisa
//   TELEGRAM_CHAT_ID       — opcional
//
// Mapa cliente -> conta de anúncio (mover pra tabela "clientes" no Supabase
// quando a Fase 2 — Mapa de Clientes / Perfil do Cliente — for construída).
const CONTAS = {
  servitec: "act_430869703682396",
};

const ACTION_TYPES = {
  leads: ["lead", "onsite_conversion.lead_grouped"],
  purchases: ["purchase", "onsite_conversion.purchase"],
  messages: [
    "onsite_conversion.messaging_conversation_started_7d",
    "onsite_conversion.messaging_first_reply",
  ],
  installs: ["mobile_app_install", "app_install"],
};

const BETTER = {
  cpl: "lower",
  cpa: "lower",
  roas: "higher",
  cpm: "lower",
  ctr: "higher",
  cpc: "lower",
  frequency: "lower",
  cost_per_msg: "lower",
  cost_per_install: "lower",
};

function getActionCount(actions, types) {
  if (!actions) return 0;
  return actions
    .filter((a) => types.includes(a.action_type))
    .reduce((sum, a) => sum + (parseFloat(a.value) || 0), 0);
}

function rowRaws(row) {
  return {
    spend: parseFloat(row.spend || 0),
    impressions: parseInt(row.impressions || 0, 10),
    clicks: parseInt(row.clicks || 0, 10),
    reach: parseInt(row.reach || 0, 10),
    leads: getActionCount(row.actions, ACTION_TYPES.leads),
    purchases: getActionCount(row.actions, ACTION_TYPES.purchases),
    purchase_value: getActionCount(row.action_values, ACTION_TYPES.purchases),
    messages: getActionCount(row.actions, ACTION_TYPES.messages),
    installs: getActionCount(row.actions, ACTION_TYPES.installs),
  };
}

function calcKpi(raws, key) {
  const { spend, impressions, clicks, reach } = raws;
  switch (key) {
    case "cpl":
      return raws.leads > 0 ? spend / raws.leads : null;
    case "cpa":
      return raws.purchases > 0 ? spend / raws.purchases : null;
    case "roas":
      return spend > 0 ? raws.purchase_value / spend : null;
    case "cost_per_msg":
      return raws.messages > 0 ? spend / raws.messages : null;
    case "cost_per_install":
      return raws.installs > 0 ? spend / raws.installs : null;
    case "cpm":
      return impressions > 0 ? (spend / impressions) * 1000 : null;
    case "ctr":
      return impressions > 0 ? (clicks / impressions) * 100 : null;
    case "cpc":
      return clicks > 0 ? spend / clicks : null;
    case "frequency":
      return reach > 0 ? impressions / reach : null;
    default:
      return null;
  }
}

// Mesma regra do analyze_performance.py: só decide SCALE/KILL depois de
// gastar pelo menos target*1.2 (ou R$30, o que for maior) — evita decisão
// precoce com pouca amostra.
function decide(value, meta, spend) {
  if (value === null || value === undefined) return "SEM_DADO";
  const minSpend = Math.max(meta.target * 1.2, 30);
  if (spend < minSpend) return "KEEP";

  const better = BETTER[meta.kpi_key] || "lower";
  if (better === "lower") {
    if (value <= meta.target * meta.scale_at) return "SCALE";
    if (value > meta.target * meta.kill_at) return "KILL";
  } else {
    if (value >= meta.target * (2 - meta.scale_at)) return "SCALE";
    if (value < meta.target * (2 - meta.kill_at)) return "KILL";
  }
  return "KEEP";
}

async function fetchMetasAtivas(supabaseUrl, supabaseKey) {
  const resp = await fetch(`${supabaseUrl}/rest/v1/metas?ativo=eq.true`, {
    headers: { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
  });
  if (!resp.ok) throw new Error(`Supabase (metas): ${resp.status} ${await resp.text()}`);
  return resp.json();
}

async function gravarAlerta(supabaseUrl, supabaseKey, alerta) {
  const resp = await fetch(`${supabaseUrl}/rest/v1/alertas`, {
    method: "POST",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(alerta),
  });
  if (!resp.ok) throw new Error(`Supabase (alertas): ${resp.status} ${await resp.text()}`);
}

async function enviarTelegram(token, chatId, text) {
  if (!token || !chatId) return { sent: false, reason: "sem token/chat_id configurado" };
  const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "Markdown" }),
  });
  return { sent: resp.ok };
}

export default async function handler(req, res) {
  let { META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } =
    process.env;
  // Remove espaços e quebras de linha que vêm junto ao colar o token (META_TOKEN_LIMPO)
  const META_TOKEN_BRUTO = String(META_ADS_TOKEN || "").length;
  META_ADS_TOKEN = String(META_ADS_TOKEN || "").replace(/[^A-Za-z0-9_|.-]/g, "");   // tira espaços, aspas, quebras e caracteres invisíveis

  if (!META_ADS_TOKEN || !SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({
      ok: false,
      error: "Faltam variáveis de ambiente (META_ADS_TOKEN / SUPABASE_URL / SUPABASE_SECRET_KEY) no Vercel.",
    });
    return;
  }

  try {
    const metas = await fetchMetasAtivas(SUPABASE_URL, SUPABASE_SECRET_KEY);
    const resultados = [];

    for (const meta of metas) {
      const accountId = CONTAS[meta.cliente];
      if (!accountId) {
        resultados.push({ cliente: meta.cliente, kpi: meta.kpi_key, status: "SEM_CONTA" });
        continue;
      }

      const fields = "spend,impressions,clicks,reach,actions,action_values";
      const url = `https://graph.facebook.com/v25.0/${accountId}/insights?fields=${fields}&date_preset=last_7d&access_token=${META_ADS_TOKEN}`;
      const insightsResp = await fetch(url);
      const insightsData = await insightsResp.json();

      if (insightsData.error) {
        resultados.push({ cliente: meta.cliente, kpi: meta.kpi_key, status: "ERRO_API", erro: insightsData.error.message });
        continue;
      }

      const row = (insightsData.data && insightsData.data[0]) || {};
      const raws = rowRaws(row);
      const valor = calcKpi(raws, meta.kpi_key);
      const status = decide(valor, meta, raws.spend);

      await gravarAlerta(SUPABASE_URL, SUPABASE_SECRET_KEY, {
        meta_id: meta.id,
        cliente: meta.cliente,
        kpi_key: meta.kpi_key,
        valor_atual: valor,
        spend: raws.spend,
        status,
      });

      let telegram = { sent: false };
      if (status === "SCALE" || status === "KILL") {
        const emoji = status === "SCALE" ? "📈" : "🛑";
        const texto =
          `${emoji} *${meta.cliente}* — ${meta.kpi_label}\n` +
          `Atual: ${valor !== null ? valor.toFixed(2) : "—"} | Meta: ${meta.target}\n` +
          `Gasto 7d: R$${raws.spend.toFixed(2)}\n` +
          `Status: *${status}*`;
        telegram = await enviarTelegram(TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, texto);
      }

      resultados.push({ cliente: meta.cliente, kpi: meta.kpi_key, valor, status, telegram });
    }

    res.status(200).json({ ok: true, checados: resultados.length, resultados });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
