// Vercel Serverless Function — gera links de aprovação assinados.
//
// POST { id } -> { ok: true, url: "https://<host>/aprovar.html?id=<id>&token=<token>" }
//
// O token é um HMAC-SHA256 (7 dias de validade) assinado com APPROVAL_SECRET.
// Só um usuário logado no painel pode gerar o link: o JWT do usuário (o
// mesmo que o auth-guard.js guarda) é validado na API de Auth do Supabase
// antes de assinar. Sem JWT válido, a função responde 401.
//
// Variáveis de ambiente necessárias (Vercel > Settings > Environment Variables):
//   SUPABASE_URL, SUPABASE_SECRET_KEY (já usadas pelo api/aprovar.js)
//   APPROVAL_SECRET — segredo novo, só para assinar os links. Gere com:
//     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
//   Nunca coloque o valor real no repositório.
import { createHmac } from "node:crypto";

const TOKEN_VALID_DAYS = 7;

export function signApprovalToken(id, secret) {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_VALID_DAYS * 24 * 60 * 60;
  const payload = `${id}.${exp}`;
  const sig = createHmac("sha256", secret).update(payload).digest("hex");
  return `v1.${exp}.${sig}`;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }

  const { SUPABASE_URL, SUPABASE_SECRET_KEY, APPROVAL_SECRET } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY || !APPROVAL_SECRET) {
    res.status(500).json({ ok: false, error: "Falta configurar APPROVAL_SECRET (e SUPABASE_URL / SUPABASE_SECRET_KEY) no Vercel." });
    return;
  }

  // 1) Validar o JWT do usuário logado.
  const authHeader = req.headers.authorization || "";
  const userJwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!userJwt) {
    res.status(401).json({ ok: false, error: "Faça login no painel para gerar o link." });
    return;
  }
  try {
    const userResp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${userJwt}` },
    });
    if (!userResp.ok) {
      res.status(401).json({ ok: false, error: "Sessão inválida ou expirada — faça login de novo." });
      return;
    }
  } catch (err) {
    res.status(500).json({ ok: false, error: "Não foi possível validar a sessão: " + String(err.message || err) });
    return;
  }

  // 2) Assinar o link (7 dias). O item precisa existir.
  const { id } = req.body || {};
  if (!id) {
    res.status(400).json({ ok: false, error: "Parâmetros inválidos — envie { id }." });
    return;
  }
  try {
    const getResp = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho?id=eq.${encodeURIComponent(id)}&select=id`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
    });
    if (!getResp.ok) throw new Error(`Supabase (get): ${getResp.status}`);
    const rows = await getResp.json();
    if (!rows[0]) {
      res.status(404).json({ ok: false, error: "Item não encontrado." });
      return;
    }
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err.message || err) });
    return;
  }

  const token = signApprovalToken(String(id), APPROVAL_SECRET);
  const host = req.headers.host || "dashboard-midiamind.vercel.app";
  const url = `https://${host}/aprovar.html?id=${encodeURIComponent(id)}&token=${encodeURIComponent(token)}`;
  res.status(200).json({ ok: true, url, expira_em_dias: TOKEN_VALID_DAYS });
}
