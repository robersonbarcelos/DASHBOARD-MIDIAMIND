// Vercel Serverless Function — alerta de vencimento de contrato
// Roda 1x/dia (Vercel Cron). Pra cada cliente em perfil_cliente com
// contrato_vencimento cadastrado:
//   1. Se faltam exatamente 5 dias -> dispara Telegram com cliente, valor
//      do contrato e dados de faturamento.
//   2. Se a data já passou -> rola pra frente pela recorrência (mensal/
//      trimestral/anual), pra não precisar editar manualmente todo mês.
//
// Variáveis de ambiente (mesmas do check-alerts.js):
//   SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

const MESES_POR_RECORRENCIA = { mensal: 1, trimestral: 3, semestral: 6, anual: 12 };

function addMonths(dateIso, months) {
  const d = new Date(dateIso + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

function diasAte(dateIso) {
  const hoje = new Date();
  hoje.setHours(0, 0, 0, 0);
  const alvo = new Date(dateIso + "T00:00:00");
  return Math.round((alvo - hoje) / 86400000);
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
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({ ok: false, error: "Faltam variáveis de ambiente (SUPABASE_URL / SUPABASE_SECRET_KEY) no Vercel." });
    return;
  }

  try {
    const resp = await fetch(`${SUPABASE_URL}/rest/v1/perfil_cliente?select=*&contrato_vencimento=not.is.null`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
    });
    if (!resp.ok) throw new Error(`Supabase (get): ${resp.status} ${await resp.text()}`);
    const perfis = await resp.json();
    const resultados = [];

    for (const p of perfis) {
      let vencimento = p.contrato_vencimento;
      const dias = diasAte(vencimento);

      // Rolou o vencimento pra trás -> avança pela recorrência (mensal por padrão)
      if (dias < 0) {
        const meses = MESES_POR_RECORRENCIA[p.contrato_recorrencia] || 1;
        vencimento = addMonths(vencimento, meses);
        await fetch(`${SUPABASE_URL}/rest/v1/perfil_cliente?cliente=eq.${p.cliente}`, {
          method: "PATCH",
          headers: {
            apikey: SUPABASE_SECRET_KEY,
            Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify({ contrato_vencimento: vencimento }),
        });
        resultados.push({ cliente: p.cliente, acao: "rolou_vencimento", novo: vencimento });
        continue;
      }

      if (dias === 5) {
        const texto =
          `📅 *${p.cliente}* — vencimento do contrato em 5 dias\n` +
          `Vencimento: ${vencimento}\n` +
          `Valor: R$${p.contrato_valor ?? "—"}\n` +
          `Recorrência: ${p.contrato_recorrencia || "mensal"}\n` +
          (p.dados_faturamento ? `Faturamento: ${p.dados_faturamento}` : "");
        const telegram = await enviarTelegram(TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, texto);
        resultados.push({ cliente: p.cliente, acao: "alerta_5_dias", telegram });
      } else {
        resultados.push({ cliente: p.cliente, acao: "sem_alerta", dias_restantes: dias });
      }
    }

    res.status(200).json({ ok: true, checados: resultados.length, resultados });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
