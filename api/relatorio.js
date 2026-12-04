// Vercel Serverless Function — monta os dados do relatório de UM cliente, para qualquer período.
// A página /relatorio.html (link curto /r/<cliente>) consome este JSON.
//
//   GET /api/relatorio?cliente=servitec&de=2026-07-23&ate=2026-12-03   (período livre)
//   GET /api/relatorio?cliente=servitec&mes=2026-11                     (atalho: um mês)
//   (sem nada = último mês fechado)
//
// Todos os números valem para o período escolhido. Visualizações, interações e alcance do Instagram
// vêm em blocos de até 30 dias (limite da Meta) e são somados. O perfil do público (gênero, idade,
// cidades) é sempre o dos seguidores de hoje: a Meta não guarda histórico dele.
// Cada bloco que falhar volta como null + um aviso em "avisos"; o resto do relatório continua.
// Variáveis: META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY

const DAY = 86400000;
const BRT = 3 * 3600000;
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const MES_ABR = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"];
const ddmm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const ddmmaa = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const ehData = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || "") && !isNaN(Date.parse(x));

function janelaDoPeriodo(q) {
  const hojeBRT = iso(Date.now() - BRT);
  const ontem = iso(Date.now() - BRT - DAY);
  let de, ate;
  if (ehData(q.de) && ehData(q.ate)) { de = q.de; ate = q.ate; }
  else {
    let ref = q.mes && /^\d{4}-\d{2}$/.test(q.mes) ? q.mes : null;
    if (!ref) { const d = new Date(Date.parse(hojeBRT.slice(0, 7) + "-01T00:00:00Z") - DAY); ref = iso(d).slice(0, 7); }
    const [a, m] = ref.split("-").map(Number);
    de = `${ref}-01`; ate = iso(Date.UTC(a, m, 0));
  }
  if (ate > ontem) ate = ontem;               // período em andamento: até ontem
  if (de > ate) de = ate;
  const dias = Math.round((Date.parse(ate) - Date.parse(de)) / DAY) + 1;
  const [ya, ym] = de.split("-").map(Number);
  const ultimoDoMes = iso(Date.UTC(ya, ym, 0));
  const calendario = de.endsWith("-01") && (ate === ultimoDoMes || (ate === ontem && ate.slice(0, 7) === de.slice(0, 7)));
  let antDe, antAte, antRot, antNome, antEm;
  if (calendario) {
    const p = new Date(Date.UTC(ya, ym - 2, 1));
    antDe = iso(p); antAte = iso(Date.UTC(p.getUTCFullYear(), p.getUTCMonth() + 1, 0));
    antRot = MES_ABR[p.getUTCMonth()]; antNome = MESES[p.getUTCMonth()]; antEm = "em " + antNome;
  } else {
    antAte = iso(Date.parse(de) - DAY); antDe = iso(Date.parse(antAte) - (dias - 1) * DAY);
    antRot = "Anterior"; antNome = "período anterior"; antEm = "no período anterior";
  }
  return { de, ate, dias, calendario, parcial: calendario && ate < ultimoDoMes, antDe, antAte, antRot, antNome, antEm, mes: de.slice(0, 7), ano: ya, m: ym, hoje: hojeBRT };
}

async function supa(url, key, path) {
  const r = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`Supabase (${path.split("?")[0]}): ${r.status}`);
  return r.json();
}

async function graph(path, token) {
  const r = await fetch(`https://graph.facebook.com/v25.0/${path}${path.includes("?") ? "&" : "?"}access_token=${token}`);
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

// Posts do período agrupados: por mês (período longo) ou por semana (período curto)
function agrupar(posts, de, ate, dias) {
  const out = [];
  if (dias > 62) {
    let [a, m] = de.split("-").map(Number);
    const [af, mf] = ate.split("-").map(Number);
    while (a < af || (a === af && m <= mf)) {
      const k = `${a}-${String(m).padStart(2, "0")}`;
      out.push({ m: MES_ABR[m - 1], k, n: 0, alc: 0, int: 0 });
      m++; if (m > 12) { m = 1; a++; }
    }
    for (const p of posts) { const x = out.find((o) => o.k === p.data_publicacao.slice(0, 7)); if (x) { x.n++; x.alc += p.alcance || 0; x.int += p.interacoes || 0; } }
  } else {
    for (let d = Date.parse(de); d <= Date.parse(ate); d += 7 * DAY) {
      out.push({ m: ddmm(iso(d)), k: iso(d), ini: iso(d), fim: iso(Math.min(d + 6 * DAY, Date.parse(ate))), n: 0, alc: 0, int: 0 });
    }
    for (const p of posts) { const dd = p.data_publicacao.slice(0, 10); const x = out.find((o) => dd >= o.ini && dd <= o.fim); if (x) { x.n++; x.alc += p.alcance || 0; x.int += p.interacoes || 0; } }
  }
  return out;
}

const somaPosts = (l) => l.reduce((t, p) => ({ n: t.n + 1, alc: t.alc + (p.alcance || 0), int: t.int + (p.interacoes || 0) }), { n: 0, alc: 0, int: 0 });

function porFormato(posts) {
  const o = {};
  for (const p of posts) {
    const f = p.formato || "estatico";
    (o[f] = o[f] || { n: 0, alc: 0, int: 0 });
    o[f].n++; o[f].alc += p.alcance || 0; o[f].int += p.interacoes || 0;
  }
  return o;
}

async function anunciosDoPeriodo(conta, token, de, ate, avisos, rotulo, bruto) {
  const tr = encodeURIComponent(JSON.stringify({ since: de, until: ate }));
  const d = await graph(`${conta}/insights?level=campaign&fields=campaign_name,spend,impressions,reach,clicks,actions&time_range=${tr}&limit=100`, token);
  if (d.error) { avisos.push(`${rotulo}: ` + d.error.message + " [token no servidor: " + bruto + " caracteres, " + token.length + " apos limpeza]"); return null; }
  return (d.data || []).filter((r) => parseFloat(r.spend || 0) > 0).map((r) => {
    const x = resultado(r); const g = parseFloat(r.spend);
    return { c: r.campaign_name, obj: x.obj, g, imp: parseInt(r.impressions || 0, 10), alc: parseInt(r.reach || 0, 10), res: x.res, rotulo: x.rotulo, custo: x.res ? g / x.res : null };
  }).sort((a, b) => b.g - a.g);
}

function totaisAds(l) {
  return l ? {
    gasto: l.reduce((s, x) => s + x.g, 0), imp: l.reduce((s, x) => s + x.imp, 0),
    conversas: l.filter((x) => x.rotulo === "conversas").reduce((s, x) => s + x.res, 0),
    visitas: l.filter((x) => x.rotulo === "visitas").reduce((s, x) => s + x.res, 0),
  } : null;
}

const soma = (a, b) => { if (!a) return b; if (!b) return a; const r = { ...a }; for (const [k, v] of Object.entries(b)) r[k] = (r[k] || 0) + v; return r; };

export default async function handler(req, res) {
  let { META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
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
    const J = janelaDoPeriodo(q);
    const emPeriodo = (p, de, ate) => { const d = p.data_publicacao.slice(0, 10); return d >= de && d <= ate; };

    // --- dados do banco
    const [snaps, postsTodos, adsDia] = await Promise.all([
      supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_ig_snapshot?select=data,seguidores&cliente=eq.${slug}&order=data.asc&limit=2000`),
      supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_posts?select=caption,formato,data_publicacao,alcance,interacoes,permalink&cliente=eq.${slug}&data_publicacao=gte.${J.antDe}&data_publicacao=lt.${iso(Date.parse(J.ate) + DAY)}&order=data_publicacao.desc&limit=3000`),
      supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `analytics_ads_summary?select=data,spend,impressions,clicks,messages&cliente=eq.${slug}&order=data.asc&limit=2000`),
    ]);
    const posts = postsTodos.filter((p) => emPeriodo(p, J.de, J.ate));
    const postsAnt = postsTodos.filter((p) => emPeriodo(p, J.antDe, J.antAte));

    // --- seguidores: valor no começo e no fim do período + pontos do gráfico
    const baseV = cl.seguidores_base ?? (q.base ? parseInt(q.base, 10) : null);
    const baseD = cl.seguidores_base_data ?? q.basedata ?? null;
    const lista = snaps.map((s) => ({ d: s.data, v: s.seguidores }));
    if (baseV && baseD && !lista.some((s) => s.d === baseD)) lista.push({ d: baseD, v: baseV });
    lista.sort((a, b) => a.d.localeCompare(b.d));
    const noFim = lista.filter((s) => s.d <= J.ate).at(-1) || null;
    const noInicio = lista.filter((s) => s.d <= J.de).at(-1) || lista.find((s) => s.d >= J.de && s.d <= J.ate) || null;
    const pontos = [];
    if (noInicio) pontos.push(noInicio);
    const dentro = lista.filter((s) => s.d > J.de && s.d <= J.ate);
    if (J.dias > 62) { const porMes = {}; for (const s of dentro) porMes[s.d.slice(0, 7)] = s; pontos.push(...Object.values(porMes).filter((x) => !noFim || (Date.parse(noFim.d) - Date.parse(x.d)) / DAY >= 12)); }
    else if (dentro.length > 2) pontos.push(dentro[Math.floor(dentro.length / 2) - 1]);
    if (noFim) pontos.push(noFim);
    const vistos = new Set();
    const seguidores = pontos.sort((a, b) => a.d.localeCompare(b.d)).filter((p) => !vistos.has(p.d) && vistos.add(p.d)).map((p) => ({ d: p.d, v: p.v, r: ddmm(p.d) }));

    // --- posts
    const meses = agrupar(posts, J.de, J.ate, J.dias);
    const totais = { atual: somaPosts(posts), anterior: somaPosts(postsAnt) };
    const formatos = { atual: porFormato(posts), anterior: porFormato(postsAnt) };
    const top5 = [...posts].sort((a, b) => (b.alcance || 0) - (a.alcance || 0)).slice(0, 5)
      .map((p) => ({ d: ddmm(p.data_publicacao.slice(0, 10)), f: ({ reel: "Reel", carrossel: "Carrossel", estatico: "Estático", stories: "Story" })[p.formato] || p.formato,
        a: p.alcance || 0, i: p.interacoes || 0, t: (p.caption || "").replace(/\s+/g, " ").slice(0, 95), l: (p.permalink || "").replace("https://www.instagram.com/", "") }));

    // --- anúncios: por campanha (Graph) no período e no período de comparação
    let anuncios = null, adsAnterior = null;
    if (cl.conta_anuncio && META_ADS_TOKEN) {
      const [atu, ant] = await Promise.all([
        anunciosDoPeriodo(cl.conta_anuncio, META_ADS_TOKEN, J.de, J.ate, avisos, "Anúncios", META_TOKEN_BRUTO),
        anunciosDoPeriodo(cl.conta_anuncio, META_ADS_TOKEN, J.antDe, J.antAte, [], "Anúncios (comparação)", META_TOKEN_BRUTO),
      ]);
      anuncios = atu; adsAnterior = totaisAds(ant);
    }
    const adsAtual = totaisAds(anuncios);
    const ultimos = adsDia.filter((x) => x.data <= J.ate).slice(-4);
    const semAnuncioFim = ultimos.length === 4 && ultimos.every((x) => +x.spend === 0);

    // --- insights do Instagram: blocos de até 30 dias, somados
    let ins = null;
    try {
      const proto = (req.headers["x-forwarded-proto"] || "https").split(",")[0];
      const host = req.headers["x-forwarded-host"] || req.headers.host;
      const passo = J.dias > 35 ? 7 : 1;
      const blocos = [];
      for (let d = Date.parse(J.de); d <= Date.parse(J.ate); d += 30 * DAY) blocos.push({ de: iso(d), ate: iso(Math.min(d + 29 * DAY, Date.parse(J.ate))) });
      const respostas = await Promise.all(blocos.map(async (b) => {
        try { const r = await fetch(`${proto}://${host}/api/ig-insights?cliente=${slug}&desde=${b.de}&ate=${b.ate}&passo=${passo}`); return { b, d: await r.json() }; }
        catch (e) { return { b, d: { ok: false, error: String(e.message || e) } }; }
      }));
      const bons = respostas.filter((r) => r.d && r.d.ok);
      respostas.filter((r) => !(r.d && r.d.ok)).forEach((r) => avisos.push(`Insights ${ddmm(r.b.de)} a ${ddmm(r.b.ate)}: ` + ((r.d && r.d.error) || "indisponível")));
      if (bons.length) {
        const ok = (x) => x && x.ok;
        let viewsTotal = null, alcance = null, viewsPorTipo = null, interPorTipo = null, viewsSeg = null, detalhe = {};
        const serie = [];
        for (const { d } of bons) {
          if (ok(d.views)) viewsTotal = (viewsTotal || 0) + d.views.total;
          if (ok(d.alcance)) alcance = (alcance || 0) + d.alcance.total;
          if (ok(d.viewsPorTipo)) viewsPorTipo = soma(viewsPorTipo, d.viewsPorTipo.por);
          if (ok(d.interacoesPorTipo)) interPorTipo = soma(interPorTipo, d.interacoesPorTipo.por);
          if (ok(d.viewsSeguidores)) viewsSeg = soma(viewsSeg, d.viewsSeguidores.por);
          for (const [k, val] of Object.entries(d.detalhe || {})) if (ok(val)) detalhe[k] = (detalhe[k] || 0) + val.total;
          (d.serieViews || []).forEach((x) => serie.push({ d: x.d, dias: x.dias || 1, v: x.v || 0 }));
        }
        const NOME = { AD: "Anúncios", STORY: "Stories", POST: "Posts", CAROUSEL_CONTAINER: "Carrosséis", REEL: "Reels" };
        const juntaPosts = (o) => { if (!o) return null; const r = {}; for (const [k, val] of Object.entries(o)) { const n = k === "CAROUSEL_CONTAINER" || k === "POST" ? "Posts e carrosséis" : (NOME[k] || k); r[n] = (r[n] || 0) + val; } return Object.entries(r).sort((a, b) => b[1] - a[1]); };
        const dem = (bons.at(-1).d.publico) || {};
        const idade = dem.idade && dem.idade.ok ? Object.entries(dem.idade.por).sort((a, b) => a[0].localeCompare(b[0], "pt", { numeric: true })) : null;
        const gen = dem.genero && dem.genero.ok ? { F: dem.genero.por.F || 0, M: dem.genero.por.M || 0, U: dem.genero.por.U || 0 } : null;
        const cidades = dem.cidade && dem.cidade.ok ? Object.entries(dem.cidade.por).map(([k, val]) => [k.split(",")[0].replace("Prêto", "Preto"), val]).sort((a, b) => b[1] - a[1]) : null;
        ins = {
          janela: `${ddmm(J.de)} a ${ddmm(J.ate)}`, inicio: J.de, passo, blocos: blocos.length, blocosOk: bons.length,
          viewsTotal, alcance, alcanceSoma: blocos.length > 1,
          viewsSeg: viewsSeg ? { seguidores: viewsSeg.FOLLOWER || 0, naoSeguidores: viewsSeg.NON_FOLLOWER || 0 } : null,
          serie, viewsPorTipo: juntaPosts(viewsPorTipo), interPorTipo: juntaPosts(interPorTipo),
          interDetalhe: Object.keys(detalhe).length ? detalhe : {},
          genero: gen, idade, cidades,
        };
      }
    } catch (e) { avisos.push("Insights: " + String(e.message || e)); }
    // Insights sem nenhum dado util (ex.: token vencido): nao desenhar gráficos de zeros.
    if (ins && ins.viewsTotal == null && !ins.viewsPorTipo && !ins.genero && !ins.idade && !ins.cidades) ins = null;

    // --- observações do consultor (tabela opcional; só para mês fechado)
    let notas = null;
    if (J.calendario) { try { const n = await supa(SUPABASE_URL, SUPABASE_SECRET_KEY, `relatorio_notas?select=texto&cliente=eq.${slug}&mes=eq.${J.mes}&limit=1`); notas = n[0] ? n[0].texto : null; } catch (e) { /* tabela ainda não existe */ } }

    const periodo = J.calendario ? `${MESES[J.m - 1][0].toUpperCase()}${MESES[J.m - 1].slice(1)} de ${J.ano}` : `${ddmmaa(J.de)} a ${ddmmaa(J.ate)}`;
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.status(200).json({
      ok: true, gerado: new Date().toISOString(), avisos,
      cliente: cl.nome, slug: cl.slug, perfil: cl.instagram_username ? "@" + String(cl.instagram_username).replace(/^@+/, "") : null,
      periodo, de: J.de, ate: J.ate, dias: J.dias, calendario: J.calendario, mes: J.mes, parcial: J.parcial,
      intervalo: J.calendario ? `${ddmm(J.de)} a ${ddmm(J.ate)}/${J.ano}` : `${J.dias} dias`,
      anteriorRotulo: J.antRot, anteriorNome: J.antNome, anteriorEm: J.antEm, anteriorDe: J.antDe, anteriorAte: J.antAte,
      seguidores, seguidoresInicio: noInicio ? noInicio.v : null, seguidoresInicioData: noInicio ? noInicio.d : null,
      inicioAcompanhamento: lista[0] ? lista[0].d : null,
      seguidoresFim: noFim ? noFim.v : null, seguidoresFimData: noFim ? ddmm(noFim.d) : null,
      meses, mesesTipo: J.dias > 62 ? "mes" : "semana", totais, formatos, top5,
      anuncios, adsAtual, adsAnterior, semAnuncioFim, ins, notas,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err), avisos });
  }
}
