// Vercel Serverless Function — Insights do Instagram sob demanda (sem gravar no banco).
// Traz o que o app do Instagram mostra em "Seu painel": visualizações ao longo do período,
// visualizações e interações por tipo de conteúdo (stories, posts, reels), seguidores x não
// seguidores, e o perfil do público (gênero, idade, cidade).
//
//   GET /api/ig-insights?cliente=servitec&desde=2026-11-03&ate=2026-12-02
//   (janela de até 30 dias; sem datas = últimos 30 dias fechados; &passo=7 agrupa a série em semanas)
//
// Cada bloco volta com ok:true/false, então uma métrica que a Meta recusar não derruba as outras.
// Variáveis: META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY

const DAY = 86400000;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const ts = (s) => Math.floor(Date.parse(s + "T00:00:00Z") / 1000);

async function g(path, token) {
  const r = await fetch(`https://graph.facebook.com/v25.0/${path}${path.includes("?") ? "&" : "?"}access_token=${token}`);
  return r.json();
}

// total_value simples (opcionalmente com breakdown) -> { total, porChave }
async function total(igId, token, metric, since, until, breakdown) {
  const q = `${igId}/insights?metric=${metric}&period=day&metric_type=total_value&since=${since}&until=${until}` + (breakdown ? `&breakdown=${breakdown}` : "");
  const d = await g(q, token);
  if (d.error) return { ok: false, erro: d.error.message };
  const m = (d.data || [])[0];
  if (!m || !m.total_value) return { ok: false, erro: "sem dados" };
  const out = { ok: true, total: m.total_value.value };
  const b = m.total_value.breakdowns && m.total_value.breakdowns[0];
  if (b) {
    out.por = {};
    for (const r of b.results || []) out.por[(r.dimension_values || []).join("|")] = r.value;
  }
  return out;
}

async function demografia(igId, token, breakdown) {
  const d = await g(`${igId}/insights?metric=follower_demographics&period=lifetime&metric_type=total_value&breakdown=${breakdown}`, token);
  if (d.error) return { ok: false, erro: d.error.message };
  const m = (d.data || [])[0];
  const b = m && m.total_value && m.total_value.breakdowns && m.total_value.breakdowns[0];
  if (!b) return { ok: false, erro: "sem dados" };
  const por = {};
  for (const r of b.results || []) por[(r.dimension_values || []).join("|")] = r.value;
  return { ok: true, por };
}

export default async function handler(req, res) {
  let { META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  // Remove espaços e quebras de linha que vêm junto ao colar o token (META_TOKEN_LIMPO)
  const META_TOKEN_BRUTO = String(META_ADS_TOKEN || "").length;
  META_ADS_TOKEN = String(META_ADS_TOKEN || "").replace(/[^A-Za-z0-9_|.-]/g, "");   // tira espaços, aspas, quebras e caracteres invisíveis
  const q = (req && req.query) || {};
  if (!META_ADS_TOKEN || !SUPABASE_URL || !SUPABASE_SECRET_KEY) { res.status(500).json({ ok: false, error: "Faltam variáveis de ambiente." }); return; }
  if (!q.cliente) { res.status(400).json({ ok: false, error: "Informe ?cliente=slug" }); return; }

  try {
    const cr = await fetch(`${SUPABASE_URL}/rest/v1/clientes?select=slug,nome,instagram_id&slug=eq.${encodeURIComponent(String(q.cliente))}`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
    });
    const cl = (await cr.json())[0];
    if (!cl || !cl.instagram_id) { res.status(404).json({ ok: false, error: "Cliente sem instagram_id" }); return; }

    // janela (máx. 30 dias, como a Meta exige para estas métricas)
    const hoje = iso(Date.now());
    let ate = /^\d{4}-\d{2}-\d{2}$/.test(q.ate || "") ? q.ate : iso(Date.now() - DAY);
    let desde = /^\d{4}-\d{2}-\d{2}$/.test(q.desde || "") ? q.desde : iso(Date.parse(ate) - 29 * DAY);
    if (Date.parse(ate) - Date.parse(desde) > 29 * DAY) desde = iso(Date.parse(ate) - 29 * DAY);
    const since = ts(desde), until = ts(ate) + 86400; // até o fim do último dia

    const id = cl.instagram_id, t = META_ADS_TOKEN;
    const [views, viewsTipo, viewsSeg, alcance, alcanceSeg, inter, interTipo, interSeg, engajadas] = await Promise.all([
      total(id, t, "views", since, until),
      total(id, t, "views", since, until, "media_product_type"),
      total(id, t, "views", since, until, "follow_type"),
      total(id, t, "reach", since, until),
      total(id, t, "reach", since, until, "follow_type"),
      total(id, t, "total_interactions", since, until),
      total(id, t, "total_interactions", since, until, "media_product_type"),
      total(id, t, "total_interactions", since, until, "follow_type"),
      total(id, t, "accounts_engaged", since, until),
    ]);
    const detalhe = await Promise.all(["likes", "comments", "shares", "saves", "reposts"].map(async (m) => [m, await total(id, t, m, since, until)]));

    // série de visualizações: 1 ponto por dia (passo=1) ou por bloco de N dias (passo=7 => semanal)
    const passo = Math.min(Math.max(parseInt(q.passo, 10) || 1, 1), 15);
    const dias = [];
    for (let d = Date.parse(desde); d <= Date.parse(ate); d += DAY) dias.push(iso(d));
    const blocos = [];
    for (let i = 0; i < dias.length; i += passo) blocos.push({ d: dias[i], dias: Math.min(passo, dias.length - i), fim: dias[Math.min(i + passo, dias.length) - 1] });
    const serie = [];
    for (let i = 0; i < blocos.length; i += 10) {
      const lote = blocos.slice(i, i + 10);
      const r = await Promise.all(lote.map((b) => total(id, t, "views", ts(b.d), ts(b.fim) + 86400)));
      lote.forEach((b, k) => serie.push({ d: b.d, dias: b.dias, v: r[k].ok ? r[k].total : null, erro: r[k].ok ? undefined : r[k].erro }));
    }

    const [genero, idade, cidade] = await Promise.all(["gender", "age", "city"].map((b) => demografia(id, t, b)));

    res.status(200).json({
      ok: true, cliente: cl.slug, nome: cl.nome, janela: { desde, ate },
      views, viewsPorTipo: viewsTipo, viewsSeguidores: viewsSeg,
      alcance, alcanceSeguidores: alcanceSeg,
      interacoes: inter, interacoesPorTipo: interTipo, interacoesSeguidores: interSeg,
      contasEngajadas: engajadas, detalhe: Object.fromEntries(detalhe),
      serieViews: serie,
      publico: { genero, idade, cidade },
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
