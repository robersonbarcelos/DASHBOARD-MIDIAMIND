// Vercel Serverless Function — aprovação pública de conteúdo (com token).
//
// GET  /api/aprovar?id=<uuid>&token=<token>  -> { ok: true, item: {...} }
// POST /api/aprovar { id, acao: 'aprovar'|'ajuste', motivo?, token? }
//
// O link de aprovação é assinado (HMAC-SHA256, 7 dias) pelo endpoint
// /api/gerar-link-aprovacao e validado aqui antes de qualquer leitura ou
// escrita. Sem token válido, nada é lido nem alterado.
//
// Fallback legado: enquanto a variável APPROVAL_SECRET NÃO estiver
// configurada no Vercel, os links antigos (só ?id=) continuam funcionando,
// para não quebrar os links já enviados aos clientes. A resposta traz
// "modo": "legado" nesse caso. Assim que APPROVAL_SECRET for configurada,
// o token passa a ser obrigatório e os links sem token são rejeitados com
// 403 ("Link expirado ou inválido — peça um novo link").
//
// Variáveis de ambiente necessárias (Vercel > Settings > Environment Variables):
//   SUPABASE_URL, SUPABASE_SECRET_KEY (já configuradas — reaproveitadas do
//   check-alerts.js), TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (opcionais)
//   APPROVAL_SECRET — segredo novo, só para assinar os links. Gere com:
//     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
//   Nunca coloque o valor real no repositório.
import { createHmac, timingSafeEqual } from "node:crypto";

// Verifica o token "v1.<exp>.<sig>" para o id informado.
// Retorna { ok: true } ou { ok: false, error }.
function verifyApprovalToken(id, token, secret) {
  if (!token || typeof token !== "string") return { ok: false, error: "Token ausente." };
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return { ok: false, error: "Token inválido." };
  const exp = Number(parts[1]);
  const sig = parts[2];
  if (!Number.isFinite(exp) || exp * 1000 < Date.now()) {
    return { ok: false, error: "Link expirado — peça um novo link de aprovação." };
  }
  const expected = createHmac("sha256", secret).update(`${id}.${exp}`).digest("hex");
  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return { ok: false, error: "Link inválido — peça um novo link de aprovação." };
    }
  } catch (err) {
    return { ok: false, error: "Link inválido — peça um novo link de aprovação." };
  }
  return { ok: true };
}

async function fetchItem(supabaseUrl, secretKey, id) {
  const getResp = await fetch(`${supabaseUrl}/rest/v1/itens_trabalho?id=eq.${encodeURIComponent(id)}&select=*`, {
    headers: { apikey: secretKey, Authorization: `Bearer ${secretKey}` },
  });
  if (!getResp.ok) throw new Error(`Supabase (get): ${getResp.status} ${await getResp.text()}`);
  const rows = await getResp.json();
  return rows[0] || null;
}

export default async function handler(req, res) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, APPROVAL_SECRET } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({ ok: false, error: "Faltam variáveis de ambiente (SUPABASE_URL / SUPABASE_SECRET_KEY) no Vercel." });
    return;
  }

  // Token obrigatório só quando o segredo existe (ver o comentário no topo).
  const tokenObrigatorio = Boolean(APPROVAL_SECRET);

  // ---- GET: carregar o item para a página pública (sem ler o banco direto
  //      pelo navegador — o RLS novo bloqueia o anon, então o servidor lê). ----
  if (req.method === "GET") {
    const id = req.query && req.query.id;
    const token = req.query && req.query.token;
    if (!id) {
      res.status(400).json({ ok: false, error: "Parâmetros inválidos — envie ?id=<uuid>." });
      return;
    }
    if (tokenObrigatorio) {
      const check = verifyApprovalToken(String(id), token, APPROVAL_SECRET);
      if (!check.ok) {
        res.status(403).json({ ok: false, error: check.error });
        return;
      }
    }
    try {
      const item = await fetchItem(SUPABASE_URL, SUPABASE_SECRET_KEY, String(id));
      if (!item) {
        res.status(404).json({ ok: false, error: "Item não encontrado — o link pode estar desatualizado." });
        return;
      }
      const publico = {
        id: item.id, cliente: item.cliente, titulo: item.titulo, status: item.status,
        rede: item.rede || null, formato: item.formato || null, data: item.data || null,
      };
      res.status(200).json({ ok: true, item: publico, modo: tokenObrigatorio ? "token" : "legado" });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
    }
    return;
  }

  // ---- POST: aprovar ou pedir ajuste ----
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }

  const { id, acao, motivo, token } = req.body || {};
  if (!id || !["aprovar", "ajuste"].includes(acao)) {
    res.status(400).json({ ok: false, error: "Parâmetros inválidos — envie { id, acao: 'aprovar'|'ajuste' }." });
    return;
  }
  if (tokenObrigatorio) {
    const check = verifyApprovalToken(String(id), token, APPROVAL_SECRET);
    if (!check.ok) {
      res.status(403).json({ ok: false, error: check.error });
      return;
    }
  } else {
    console.warn("[aprovar] APPROVAL_SECRET não configurado — aceitando link legado sem token. Configure o segredo no Vercel para exigir token.");
  }

  try {
    const item = await fetchItem(SUPABASE_URL, SUPABASE_SECRET_KEY, String(id));
    if (!item) {
      res.status(404).json({ ok: false, error: "Item não encontrado — o link pode estar desatualizado." });
      return;
    }

    const novoStatus = acao === "aprovar" ? "aprovado" : "planejado";
    const patchResp = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho?id=eq.${encodeURIComponent(id)}`, {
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

    res.status(200).json({ ok: true, status: novoStatus, telegram, modo: tokenObrigatorio ? "token" : "legado" });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
