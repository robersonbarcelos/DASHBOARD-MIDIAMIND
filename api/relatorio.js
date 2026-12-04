// Vercel Serverless Function — monta os dados do relatório mensal de UM cliente.
// A página /relatorio.html (link curto /r/<cliente>) consome este JSON.
//
//   GET /api/relatorio?cliente=servitec&mes=2026-11
//   (sem "mes" = último mês fechado)
//
// Fontes: Supabase (clientes, analytics_posts, analytics_ig_snapshot, analytics_ads_summary),
// Meta Graph API (anúncios por campanha) e /api/ig-insights (visualizações, tipos e público).
// Cada bloco que falhar volta como null + um aviso em "avisos"; o resto do relatório continua.
// Variáveis: META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY

const DAY = 86400000;
const BRT = 3 * 3600000;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MES_ABR = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const ddmm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;

function janelaDoMes(mes) {
  const hojeBRT = iso(Date.now() - BRT);
  const ontem = iso(Date.now() - BRT - DAY);
  let ref = mes && /^\d{4}-\d{2}$/.test(mes) ? mes : null;
  if (!ref) { const d = new Date(Date.parse(hojeBRT.slice(0, 7) + "-01T00:00:00Z") - DAY); ref = iso(d).slice(0, 7); }
  const [a, m] = ref.split("-").map(Number);
  const primeiro = `${ref}-01`;
  const ultimo = iso(Date.UTC(a, m, 0));
  const fim = ultimo > ontem ? ontem : ultimo; // mês em andamento: até ontem
  const ant = new Date(Date.UTC(a, m - 2, 1));
  return { mes: ref, ano: a, m, primeiro, ultimo, fim, parcial: fim < ultimo, antes: iso(ant).slice(0, 7), hoje: hojeBRT };
}

async function supa(url, key, path) {
  const r = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`Supabase (${path.split("?")[0]}): ${r.status}`);
  return r.json();
}

async function graph(path, token) {
  const r = await fetch(`https://graph.facebook.com/v21.0/${path}${path.includes("?") ? "&" : "?"}access_token=${token}`);
  return r.json();
}

function acao(actions, tipos) {
  return (actions || []).filter((a) => tipos.includes(a.action_type)).reduce((s, a) => s + (parseFloat(a.value) || 0), 0);
}

// Resultado de uma campanha: conversa > visita ao perfil > lead > clique no link
function resultado(row) {
  const conv = acao(row.actions, ["onsite_conversion.messaging_conversation_started_7d"]);
  if (conv > 0) return { res: conv, rotulo: "conversas", obj: "Conversas" };
  const vis = (row.actions || []).filter((a) => /profile_visit|profile_view/i.test(a.action_type)).reduce((s, a) => s + (parseFloat(a.value) || 0), 0);
  if (vis > 0) return { res: vis, rotulo: "visitas", obj: "Visitas ao perfil" };
  const lead = acao(row.actions, ["lead", "onsite_conversion.lead_grouped"]);
  if (lead > 0) return { res: lead, rotulo: "leads", obj: "Leads" };
  const clk = acao(row.actions, ["link_click"]);
  if (clk > 0) return { res: clk, rotulo: "cliques", obj: "Tráfego" };
  return { res: 0, rotulo: "resultados", obj: "Outro" };
}

function agruparPorMes(posts, ano, ateMes) {
  const mapa = {};
  for (const p of posts) {
    const k = p.data_publicacao.slice(0, 7);
    if (!k.startsWith(String(ano))) continue;
    (mapa[k] = mapa[k] || { n: 0, alc: 0, int: 0 });
    mapa[k].n++; mapa[k].alc += p.alcance || 0; mapa[k].int += p.interacoes || 0;
  }
  const out = [];
  for (let m = 1; m <= ateMes; m++) {
    const k = `${ano}-${String(m).padStart(2, "0")}`;
    out.push({ m: MES_ABR[m - 1], k, n: (mapa[k] || {}).n || 0, alc: (mapa[k] || {}).alc || 0, int: (mapa[k] || {}).int || 0 });
  }
  while (out.length > 1 && out[0].n === 0) out.shift(); // não mostra meses antes do cliente existir
  return out;
}

function porFormato(posts, mes) {
  const o = {};
  for (const p of posts) {
    if (!p.data_publicacao.startsWith(mes)) continue;
    const f = p.formato || "estatico";
    (o[f] = o[f] || { n: 0, alc: 0, int: 0 });
    o[f].n++; o[f].alc += p.alcance || 0; o[f].int += p.interacoes || 0;
  }
  return o;
}

export default async function handler(req, res) {
  let { META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  // Remove espaços e quebras de linha que vêm junto ao colar o token (META_TOKEN_LIMPO)
  const META_TOKEN_BRUTO = String(META_ADS_TOKEN || "").length;
  META_ADS_TOKEN = String(META_ADS_TOKEN || "").replace(/[^A-Za-z0-9_|.-]/g, "");   // tira espaços, aspas, quebras e caracteres invisíveis
  const q = (req && req.query) || {};
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) { res.status(500).json({ ok: false, error: "Faltam variáveis de ambiente (Supabase)." }); return; }
  if (!q.cliente) { res.status(400).json({ ok: false, error: "Informe ?cliente=slug" }); return; }

  const avisos = [];
  try {
    const slug = encodeURIComponent(String(q.cliente));
    const cl = (await supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `clientes?select=*&slug=eq.${slug}`))[0];
    if (!cl) { res.status(404).json({ ok: false, error: "Cliente não encontrado" }); return; }
    const J = janelaDoMes(q.mes);

    // --- dados do banco
    const [snaps, posts, adsDia] = await Promise.all([
      supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_ig_snapshot?select=data,seguidores&cliente=eq.${slug}&order=data.asc&limit=1000`),
      supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_posts?select=caption,formato,data_publicacao,alcance,interacoes,permalink&cliente=eq.${slug}&data_publicacao=gte.${J.ano}-01-01&data_publicacao=lt.${iso(Date.parse(J.ultimo) + DAY)}&order=data_publicacao.desc&limit=2000`),
      supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_ads_summary?select=data,spend,impressions,clicks,messages&cliente=eq.${slug}&order=data.asc&limit=1000`),
    ]);

    // --- seguidores: base opcional + pontos mensais
    const baseV = cl.seguidores_base ?? (q.base ? parseInt(q.base, 10) : null);
    const baseD = cl.seguidores_base_data ?? q.basedata ?? null;
    const ateFim = snaps.filter((s) => s.data <= J.fim);
    const antesMes = snaps.filter((s) => s.data < J.primeiro);
    const fimSnap = ateFim.at(-1) || null;
    const inicioSnap = antesMes.at(-1) || snaps[0] || null;
    const pontos = [];
    if (baseV && baseD) pontos.push({ d: baseD, v: baseV, r: "Base" });
    if (snaps[0]) pontos.push({ d: snaps[0].data, v: snaps[0].seguidores, r: ddmm(snaps[0].data) });
    const porMesFim = {};
    for (const s of snaps) { const k = s.data.slice(0, 7); if (k < J.mes) porMesFim[k] = s; }
    Object.values(porMesFim).forEach((s) => pontos.push({ d: s.data, v: s.seguidores, r: ddmm(s.data) }));
    if (fimSnap) pontos.push({ d: fimSnap.data, v: fimSnap.seguidores, r: ddmm(fimSnap.data) });
    const vistos = new Set(); const seguidores = pontos.sort((a, b) => a.d.localeCompare(b.d)).filter((p) => !vistos.has(p.d) && vistos.add(p.d));

    // --- posts
    const meses = agruparPorMes(posts, J.ano, J.m);
    const formatos = { atual: porFormato(posts, J.mes), anterior: porFormato(posts, J.antes) };
    const top5 = posts.filter((p) => p.data_publicacao.startsWith(J.mes)).sort((a, b) => (b.alcance || 0) - (a.alcance || 0)).slice(0, 5)
      .map((p) => ({ d: ddmm(p.data_publicacao.slice(0, 10)), f: ({ reel: "Reel", carrossel: "Carrossel", estatico: "Estático", stories: "Story" })[p.formato] || p.formato,
        a: p.alcance || 0, i: p.interacoes || 0, t: (p.caption || "").replace(/\s+/g, " ").slice(0, 95), l: (p.permalink || "").replace("https://www.instagram.com/", "") }));

    // --- anúncios: por campanha (Graph) + totais do mês anterior (banco)
    let anuncios = null;
    if (cl.conta_anuncio && META_ADS_TOKEN) {
      const tr = encodeURIComponent(JSON.stringify({ since: J.primeiro, until: J.fim }));
      const d = await graph(`${cl.conta_anuncio}/insights?level=campaign&fields=campaign_name,spend,impressions,reach,clicks,actions&time_range=${tr}&limit=100`, META_ADS_TOKEN);
      if (d.error) avisos.push("Anúncios: " + d.error.message + " [token no servidor: " + META_TOKEN_BRUTO + " caracteres, " + META_ADS_TOKEN.length + " apos limpeza]");
      else {
        anuncios = (d.data || []).filter((r) => parseFloat(r.spend || 0) > 0).map((r) => {
          const x = resultado(r); const g = parseFloat(r.spend);
          return { c: r.campaign_name, obj: x.obj, g, imp: parseInt(r.impressions || 0, 10), alc: parseInt(r.reach || 0, 10), res: x.res, rotulo: x.rotulo, custo: x.res ? g / x.res : null };
        }).sort((a, b) => b.g - a.g);
      }
    }
    const somaMes = (mes) => { const l = adsDia.filter((x) => x.data.startsWith(mes) && x.data <= J.fim); return { gasto: l.reduce((s, x) => s + +x.spend, 0), conversas: l.reduce((s, x) => s + +x.messages, 0) }; };
    const adsAtual = anuncios ? {
      gasto: anuncios.reduce((s, x) => s + x.g, 0), imp: anuncios.reduce((s, x) => s + x.imp, 0),
      conversas: anuncios.filter((x) => x.rotulo === "conversas").reduce((s, x) => s + x.res, 0),
      visitas: anuncios.filter((x) => x.rotulo === "visitas").reduce((s, x) => s + x.res, 0),
    } : null;
    const ultimos = adsDia.filter((x) => x.data <= J.fim).slice(-4);
    const semAnuncioFim = ultimos.length === 4 && ultimos.every((x) => +x.spend === 0);

    // --- insights do Instagram (chama a rota irmã, que já trata cada métrica)
    let ins = null;
    try {
      const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0];
      const host = req.headers["x-forwarded-host"] || req.headers.host;
      const desde = iso(Date.parse(J.fim) - 29 * DAY);
      const ir = await fetch(`${proto}://${host}/api/ig-insights?cliente=${slug}&desde=${desde}&ate=${J.fim}`);
      const di = await ir.json();
      if (!di.ok) avisos.push("Insights: " + (di.error || "indisponível"));
      else {
        const v = di.viewsPorTipo && di.viewsPorTipo.ok ? di.viewsPorTipo.por : null;
        const it = di.interacoesPorTipo && di.interacoesPorTipo.ok ? di.interacoesPorTipo.por : null;
        const NOME = { AD: "Anúncios", STORY: "Stories", POST: "Posts", CAROUSEL_CONTAINER: "Carrosséis", REEL: "Reels" };
        const juntaPosts = (o) => { if (!o) return null; const r = {}; for (const [k, val] of Object.entries(o)) { const n = k === "CAROUSEL_CONTAINER" || k === "POST" ? "Posts e carrosséis" : (NOME[k] || k); r[n] = (r[n] || 0) + val; } return Object.entries(r).sort((a, b) => b[1] - a[1]); };
        const dem = di.publico || {};
        const idade = dem.idade && dem.idade.ok ? Object.entries(dem.idade.por).sort((a, b) => a[0].localeCompare(b[0], "pt", { numeric: true })) : null;
        const gen = dem.genero && dem.genero.ok ? { F: dem.genero.por.F || 0, M: dem.genero.por.M || 0, U: dem.genero.por.U || 0 } : null;
        const cidades = dem.cidade && dem.cidade.ok ? Object.entries(dem.cidade.por).map(([k, val]) => [k.split(",")[0].replace("Prêto", "Preto"), val]).sort((a, b) => b[1] - a[1]) : null;
        ins = {
          janela: `${ddmm(di.janela.desde)} a ${ddmm(di.janela.ate)}`, inicio: di.janela.desde,
          viewsTotal: di.views && di.views.ok ? di.views.total : null, alcance: di.alcance && di.alcance.ok ? di.alcance.total : null,
          viewsSeg: di.viewsSeguidores && di.viewsSeguidores.ok ? { seguidores: di.viewsSeguidores.por.FOLLOWER || 0, naoSeguidores: di.viewsSeguidores.por.NON_FOLLOWER || 0 } : null,
          serie: (di.serieViews || []).map((x) => x.v || 0),
          viewsPorTipo: juntaPosts(v), interPorTipo: juntaPosts(it),
          interDetalhe: Object.fromEntries(Object.entries(di.detalhe || {}).map(([k, val]) => [k, val.ok ? val.total : null])),
          genero: gen, idade, cidades,
        };
      }
    } catch (e) { avisos.push("Insights: " + String(e.message || e)); }
    // Insights sem nenhum dado util (ex.: token vencido): nao desenhar gráficos de zeros.
    if (ins && ins.viewsTotal == null && !ins.viewsPorTipo && !ins.genero && !ins.idade && !ins.cidades) ins = null;

    // --- observações do consultor (tabela opcional)
    let notas = null;
    try { const n = await supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `relatorio_notas?select=texto&cliente=eq.${slug}&mes=eq.${J.mes}&limit=1`); notas = n[0] ? n[0].texto : null; } catch (e) { /* tabela ainda não existe */ }

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.status(200).json({
      ok: true, gerado: new Date().toISOString(), avisos,
      cliente: cl.nome, slug: cl.slug, perfil: cl.instagram_username ? "@" + String(cl.instagram_username).replace(/^@+/, "") : null,
      periodo: `${MESES[J.m - 1][0].toUpperCase()}${MESES[J.m - 1].slice(1)} de ${J.ano}`, mes: J.mes, parcial: J.parcial,
      intervalo: `${ddmm(J.primeiro)} a ${ddmm(J.fim)}/${J.ano}`, mesAnteriorRotulo: MES_ABR[(J.m + 10) % 12],
      seguidores, seguidoresInicioMes: inicioSnap ? inicioSnap.seguidores : null, seguidoresFimMes: fimSnap ? fimSnap.seguidores : null,
      seguidoresFimMesData: fimSnap ? ddmm(fimSnap.data) : null,
      meses, formatos, top5,
      anuncios, adsAtual, adsAnterior: somaMes(J.antes), semAnuncioFim, ins, notas,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err), avisos });
  }
}
