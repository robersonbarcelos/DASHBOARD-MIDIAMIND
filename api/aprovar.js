// Vercel Serverless Function — aprovação pública de conteúdo (sem login)
// Chamada pela página estática /aprovar.html quando o cliente clica em
// "Aprovar" ou "Pedir ajuste". Atualiza o status no Supabase (com a secret
// key, nunca exposta ao navegador) e dispara aviso no Telegram da agência
// nos dois casos — não só quando o card entra em "Aprovação cliente".
//
// Variáveis de ambiente necessárias (já configuradas no Vercel para o
// check-alerts.js — reaproveitadas aqui):
//   SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }

  const { SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({ ok: false, error: "Faltam variáveis de ambiente (SUPABASE_URL / SUPABASE_SECRET_KEY) no Vercel." });
    return;
  }

  const { id, acao, motivo } = req.body || {};
  if (!id || !["aprovar", "ajuste"].includes(acao)) {
    res.status(400).json({ ok: false, error: "Parâmetros inválidos — envie { id, acao: 'aprovar'|'ajuste' }." });
    return;
  }

  try {
    const getResp = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho?id=eq.${id}&select=*`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
    });
    if (!getResp.ok) throw new Error(`Supabase (get): ${getResp.status} ${await getResp.text()}`);
    const rows = await getResp.json();
    const item = rows[0];
    if (!item) {
      res.status(404).json({ ok: false, error: "Item não encontrado — o link pode estar desatualizado." });
      return;
    }

    const novoStatus = acao === "aprovar" ? "finalizado" : "planejado";
    const patchResp = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho?id=eq.${id}`, {
      method: "PATCH",
      headers: {
        apikey: SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ status: novoStatus, atualizado_em: new Date().toISOString() }),
    });
    if (!patchResp.ok) throw new Error(`Supabase (patch): ${patchResp.status} ${await patchResp.text()}`);

    const emoji = acao === "aprovar" ? "✅" : "✏️";
    const acaoLabel = acao === "aprovar" ? "APROVOU" : "PEDIU AJUSTE em";
    let texto = `${emoji} *${item.cliente}* — o cliente *${acaoLabel}*\nPeça: ${item.titulo}`;
    if (acao === "ajuste" && motivo) texto += `\nMotivo: ${motivo}`;

    let telegram = { sent: false };
    if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
      const tgResp = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: texto, parse_mode: "Markdown" }),
      });
      telegram = { sent: tgResp.ok };
    }

    res.status(200).json({ ok: true, status: novoStatus, telegram });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
