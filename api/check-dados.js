// Vercel Serverless Function — avisa no Telegram quando os dados de um cliente
// estão desatualizados (sync parado, token vencido, função cortada por tempo).
// É um segundo sinal, independente do sync: pega também o caso em que o sync
// nem chegou a rodar.
//
//   GET /api/check-dados            (confere todos os clientes ativos; envia só se houver problema)
//   GET /api/check-dados?dry=1      (não envia: devolve o texto)
//
// Opcional: META_TOKEN_EXPIRA=AAAA-MM-DD (a data em que o token atual vence; não é segredo).
//           Quando faltarem 10 dias ou menos, o aviso entra na mensagem.
// Variáveis: SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

const DAY = 86400000;
const BRT = 3 * 3600000;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const ddmm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const diasEntre = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

async function supaGet(url, key, path) {
  const r = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`Supabase (${path.split("?")[0]}): ${r.status} ${await r.text()}`);
  return r.json();
}

async function enviarTelegram(token, chatId, text) {
  if (!token || !chatId) return { sent: false, reason: "sem token/chat_id configurado" };
  const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 4000), parse_mode: "HTML", disable_web_page_preview: true }),
  });
  return { sent: r.ok };
}

// Função pura, testável: recebe o que foi lido e devolve a lista de problemas.
export function avaliar(clientes, leituras, hoje, tokenExpira) {
  const problemas = [];
  for (const c of clientes) {
    const l = leituras[c.slug] || {};
    if (c.instagram_id) {
      if (!l.ultimaIg) problemas.push({ cliente: c.nome || c.slug, texto: "Instagram sem nenhuma leitura registrada" });
      else if (diasEntre(l.ultimaIg, hoje) > 2) problemas.push({ cliente: c.nome || c.slug, texto: `Instagram sem leitura há ${diasEntre(l.ultimaIg, hoje)} dias (última em ${ddmm(l.ultimaIg)})` });
    }
    if (c.conta_anuncio) {
      if (!l.ultimaAds) problemas.push({ cliente: c.nome || c.slug, texto: "Anúncios sem nenhuma leitura registrada" });
      else if (diasEntre(l.ultimaAds, hoje) > 3) problemas.push({ cliente: c.nome || c.slug, texto: `Anúncios sem leitura há ${diasEntre(l.ultimaAds, hoje)} dias (última em ${ddmm(l.ultimaAds)})` });
    }
  }
  let aviso = null;
  if (tokenExpira && /^\d{4}-\d{2}-\d{2}$/.test(tokenExpira)) {
    const falta = diasEntre(hoje, tokenExpira);
    if (falta < 0) aviso = `O token da Meta venceu em ${ddmm(tokenExpira)}.`;
    else if (falta <= 10) aviso = `O token da Meta vence em ${falta} dia${falta === 1 ? "" : "s"} (${ddmm(tokenExpira)}). Renove antes para o sync não parar.`;
  }
  return { problemas, aviso };
}

export function montarTexto({ problemas, aviso }) {
  const L = ["⚠️ <b>Dados desatualizados no dashboard</b>", ""];
  const porCliente = {};
  problemas.forEach((p) => { (porCliente[p.cliente] = porCliente[p.cliente] || []).push(p.texto); });
  Object.entries(porCliente).forEach(([nome, itens]) => {
    L.push(`<b>${esc(nome)}</b>`);
    itens.forEach((t) => L.push(`• ${esc(t)}`));
    L.push("");
  });
  if (aviso) { L.push(`🔑 ${esc(aviso)}`); L.push(""); }
  L.push("Causas mais comuns: token da Meta vencido, sync com erro ou função cortada por tempo. Veja os logs de /api/sync-analytics na Vercel.");
  return L.join("\n");
}

export default async function handler(req, res) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, META_TOKEN_EXPIRA } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({ ok: false, error: "Faltam SUPABASE_URL / SUPABASE_SECRET_KEY no Vercel." });
    return;
  }
  const dry = req && req.query && (req.query.dry === "1" || req.query.dry === "true");
  try {
    const clientes = await supaGet(SUPABASE_URL, SUPABASE_SECRET_KEY, "clientes?select=*&ativo=eq.true");
    const leituras = {};
    for (const c of clientes) {
      const ig = await supaGet(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_ig_snapshot?select=data&cliente=eq.${c.slug}&order=data.desc&limit=1`);
      const ads = await supaGet(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_ads_summary?select=data&cliente=eq.${c.slug}&order=data.desc&limit=1`);
      leituras[c.slug] = { ultimaIg: ig[0] ? ig[0].data : null, ultimaAds: ads[0] ? ads[0].data : null };
    }
    const hoje = iso(Date.now() - BRT);
    const r = avaliar(clientes, leituras, hoje, META_TOKEN_EXPIRA);
    if (!r.problemas.length && !r.aviso) {
      res.status(200).json({ ok: true, enviado: false, motivo: "tudo em dia" });
      return;
    }
    const texto = montarTexto(r);
    if (dry) { res.status(200).json({ ok: true, dry: true, texto }); return; }
    const tg = await enviarTelegram(TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, texto);
    res.status(200).json({ ok: true, enviado: tg.sent, problemas: r.problemas.length, aviso: !!r.aviso, telegram: tg });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
