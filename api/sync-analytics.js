// Vercel Serverless Function — sincroniza Instagram + Meta Ads de TODOS os
// clientes ativos da tabela `clientes` para as tabelas analytics_* no
// Supabase. É o que faz o dashboard genérico (dashboard-cliente.html)
// funcionar sem precisar eu escrever número fixo no HTML pra cada cliente
// novo — só cadastrar a conta em `clientes` que a sincronização pega sozinha.
//
// Roda 1x/dia via Vercel Cron. Também pode ser disparado manualmente:
//   GET /api/sync-analytics                       (rotina diária)
//   GET /api/sync-analytics?cliente=servitec      (só um cliente)
//   GET /api/sync-analytics?cliente=servitec&backfill=2026-09-29&posts=200
//        (recupera o histórico: anúncios dia a dia desde a data e até 200 posts)
//
// Variáveis de ambiente (mesmas do check-alerts.js):
//   META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY

const DAY_MS = 86400000;
const ISO = (d) => new Date(d).toISOString().slice(0, 10);

const ACTION_TYPES = {
  leads: ["lead", "onsite_conversion.lead_grouped"],
  purchases: ["purchase", "onsite_conversion.purchase"],
  // Só "conversa iniciada": é o "Resultado" que o Gerenciador de Anúncios mostra.
  // Somar também "first_reply" contava a mesma conversa duas vezes.
  messages: ["onsite_conversion.messaging_conversation_started_7d"],
};

function getActionCount(actions, types) {
  if (!actions) return 0;
  return actions.filter((a) => types.includes(a.action_type)).reduce((s, a) => s + (parseFloat(a.value) || 0), 0);
}

// Upsert que devolve o erro em vez de estourar quando `soft` (usado para tentar
// colunas novas e cair para o formato antigo se o banco ainda não as tem).
async function supaUpsert(supabaseUrl, supabaseKey, table, rows, onConflict, soft = false) {
  if (!rows.length) return { ok: true };
  const resp = await fetch(`${supabaseUrl}/rest/v1/${table}?on_conflict=${onConflict}`, {
    method: "POST",
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(rows),
  });
  if (resp.ok) return { ok: true };
  const text = await resp.text();
  if (soft) return { ok: false, error: `Supabase (${table}): ${resp.status} ${text}` };
  throw new Error(`Supabase (${table}): ${resp.status} ${text}`);
}

// Corta por caractere (nao por unidade UTF-16): o slice() simples partia emojis ao meio,
// gerando texto invalido que o Postgres recusa e derrubava a gravacao de TODOS os posts.
function cortaTexto(t, n) {
  const s = Array.from(String(t || "")).slice(0, n).join("");
  return typeof s.toWellFormed === "function" ? s.toWellFormed() : s;
}

function detectFormato(mediaType, mediaProductType) {
  if (mediaProductType === "REELS") return "reel";
  if (mediaType === "CAROUSEL_ALBUM") return "carrossel";
  if (mediaProductType === "STORY") return "stories";
  return "estatico";
}

// Insights de um post. Tenta a lista mais completa de métricas e vai caindo para
// listas menores (a Meta recusa a chamada inteira se UMA métrica não existir
// para aquele tipo de mídia, e isso deixava o alcance do post vazio).
async function insightsDoPost(m, token) {
  const listas = m.media_product_type === "REELS"
    ? ["reach,views,likes,comments,saved,shares", "reach,views,likes,comments"]
    : ["reach,views,likes,comments,saved,shares", "reach,likes,comments,saved,shares", "reach,likes,comments"];
  let ultimoErro = null;
  for (const lista of listas) {
    try {
      const r = await fetch(`https://graph.facebook.com/v25.0/${m.id}/insights?metric=${lista}&access_token=${token}`);
      const d = await r.json();
      if (d.error) { ultimoErro = d.error.message; continue; }
      const get = (nome) => { const f = (d.data || []).find((x) => x.name === nome); return f && f.values && f.values[0] ? f.values[0].value : null; };
      return {
        alcance: get("reach"), views: get("views"),
        curtidas: get("likes"), comentarios: get("comments"),
        salvamentos: get("saved"), compartilhamentos: get("shares"),
      };
    } catch (e) { ultimoErro = String(e); }
  }
  console.error(`insights falhou pra post ${m.id}:`, ultimoErro);
  return { alcance: null, views: null, curtidas: null, comentarios: null, salvamentos: null, compartilhamentos: null, erro: ultimoErro };
}

async function syncInstagram(cliente, token, supabaseUrl, supabaseKey, opts) {
  const resultado = { cliente: cliente.slug, instagram: "pulado (sem instagram_id)" };
  if (!cliente.instagram_id) return resultado;

  // Conta: seguidores + métricas de insights
  const contaResp = await fetch(
    `https://graph.facebook.com/v25.0/${cliente.instagram_id}?fields=followers_count,media_count&access_token=${token}`
  );
  const conta = await contaResp.json();
  if (conta.error) return { ...resultado, instagram: `erro: ${conta.error.message}` };

  // ATENÇÃO: period=day => alcance e contas engajadas de UM dia (não de 7 dias).
  // As colunas continuam chamando-se alcance_7d/interacoes_7d por compatibilidade;
  // o dashboard mostra o rótulo correto ("1 dia").
  const insightsResp = await fetch(
    `https://graph.facebook.com/v25.0/${cliente.instagram_id}/insights?metric=reach,accounts_engaged&period=day&metric_type=total_value&access_token=${token}`
  );
  const insightsData = await insightsResp.json();
  const metricValor = (nome) => {
    const m = (insightsData.data || []).find((d) => d.name === nome);
    return m && m.total_value ? m.total_value.value : null;
  };

  await supaUpsert(supabaseUrl, supabaseKey, "analytics_ig_snapshot", [{
    cliente: cliente.slug,
    data: ISO(Date.now()),
    seguidores: conta.followers_count ?? null,
    alcance_7d: metricValor("reach"),
    views_24h: null,
    interacoes_7d: metricValor("accounts_engaged"),
  }], "cliente,data");

  // Posts recentes (padrão 50; ?posts=200 no backfill), com paginação.
  const maxPosts = Math.min(opts.posts || 50, 300);
  const midias = [];
  let url = `https://graph.facebook.com/v25.0/${cliente.instagram_id}/media?fields=id,permalink,caption,media_type,media_product_type,timestamp&limit=50&access_token=${token}`;
  while (url && midias.length < maxPosts) {
    const mediaResp = await fetch(url);
    const mediaData = await mediaResp.json();
    if (mediaData.error) {
      console.error("erro ao listar posts:", mediaData.error.message);
      if (!midias.length) return { ...resultado, instagram: `ok (conta), erro posts: ${mediaData.error.message}`, seguidores: conta.followers_count ?? null };
      break;
    }
    midias.push(...(mediaData.data || []));
    url = mediaData.paging && mediaData.paging.next ? mediaData.paging.next : null;
  }
  const lista = midias.slice(0, maxPosts);

  // Insights em lotes de 10 em paralelo (evita estourar o tempo da função).
  const posts = [];
  let semInsights = 0;
  for (let i = 0; i < lista.length; i += 10) {
    const lote = lista.slice(i, i + 10);
    const ins = await Promise.all(lote.map((m) => insightsDoPost(m, token)));
    lote.forEach((m, k) => {
      const x = ins[k];
      if (x.alcance == null) semInsights++;
      posts.push({
        cliente: cliente.slug,
        post_id: m.id,
        permalink: m.permalink || null,
        caption: cortaTexto(m.caption, 300),
        tipo: m.media_type || null,
        formato: detectFormato(m.media_type, m.media_product_type),
        data_publicacao: m.timestamp || null,
        alcance: x.alcance, views: x.views,
        // "interacoes" mantém o significado antigo (curtidas + comentários).
        interacoes: (x.curtidas || 0) + (x.comentarios || 0),
        curtidas: x.curtidas, comentarios: x.comentarios,
        salvamentos: x.salvamentos, compartilhamentos: x.compartilhamentos,
        seguidores_atribuidos: null,
        atualizado_em: new Date().toISOString(),
      });
    });
  }

  // Tenta gravar com as colunas novas; se o banco ainda não as tem, grava no
  // formato antigo e avisa (rode supabase/analytics-posts-metricas.sql).
  let colunasNovas = true;
  const r1 = await supaUpsert(supabaseUrl, supabaseKey, "analytics_posts", posts, "cliente,post_id", true);
  if (!r1.ok) {
    if (/column|PGRST204|schema cache/i.test(r1.error)) {
      colunasNovas = false;
      const legado = posts.map(({ curtidas, comentarios, salvamentos, compartilhamentos, ...resto }) => resto);
      await supaUpsert(supabaseUrl, supabaseKey, "analytics_posts", legado, "cliente,post_id");
    } else {
      throw new Error(r1.error);
    }
  }

  return {
    ...resultado, instagram: "ok", posts: posts.length,
    posts_sem_insights: semInsights,
    seguidores: conta.followers_count ?? null,
    midias_na_conta: conta.media_count ?? null,
    colunas_novas: colunasNovas,
  };
}

async function syncAds(cliente, token, supabaseUrl, supabaseKey, opts) {
  if (!cliente.conta_anuncio) return { ads: "pulado (sem conta_anuncio)" };

  // Janela: últimos 7 dias (corrige dias perdidos); no backfill, desde a data pedida.
  const ate = ISO(Date.now() - DAY_MS);
  const desdePadrao = ISO(Date.now() - 7 * DAY_MS);
  let desde = opts.backfill && /^\d{4}-\d{2}-\d{2}$/.test(opts.backfill) ? opts.backfill : desdePadrao;
  const limiteMin = ISO(Date.now() - 400 * DAY_MS);
  if (desde < limiteMin) desde = limiteMin;

  const fields = "spend,impressions,clicks,reach,actions";
  const timeRange = encodeURIComponent(JSON.stringify({ since: desde, until: ate }));
  const dias = {};
  let url = `https://graph.facebook.com/v25.0/${cliente.conta_anuncio}/insights?fields=${fields}&time_range=${timeRange}&time_increment=1&limit=500&access_token=${token}`;
  while (url) {
    const resp = await fetch(url);
    const data = await resp.json();
    if (data.error) {
      console.error(`erro anúncios (${cliente.slug}):`, data.error.message);
      return { ads: `erro: ${data.error.message}` };
    }
    for (const row of data.data || []) dias[row.date_start] = row;
    url = data.paging && data.paging.next ? data.paging.next : null;
  }

  // Uma linha por dia da janela (dia sem veiculação entra como zero, para o gráfico não ter buraco).
  const rows = [];
  for (let t = Date.parse(desde); t <= Date.parse(ate); t += DAY_MS) {
    const d = ISO(t);
    const row = dias[d] || {};
    rows.push({
      cliente: cliente.slug,
      data: d,
      spend: parseFloat(row.spend || 0),
      impressions: parseInt(row.impressions || 0, 10),
      clicks: parseInt(row.clicks || 0, 10),
      reach: parseInt(row.reach || 0, 10),
      leads: getActionCount(row.actions, ACTION_TYPES.leads),
      messages: getActionCount(row.actions, ACTION_TYPES.messages),
      purchases: getActionCount(row.actions, ACTION_TYPES.purchases),
    });
  }
  await supaUpsert(supabaseUrl, supabaseKey, "analytics_ads_summary", rows, "cliente,data");

  const gasto = rows.reduce((s, r) => s + r.spend, 0);
  return { ads: "ok", ads_dias: rows.length, ads_desde: desde, ads_ate: ate, ads_gasto: Math.round(gasto * 100) / 100 };
}

export default async function handler(req, res) {
  let { META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  // Remove espaços e quebras de linha que vêm junto ao colar o token (META_TOKEN_LIMPO)
  const META_TOKEN_BRUTO = String(META_ADS_TOKEN || "").length;
  META_ADS_TOKEN = String(META_ADS_TOKEN || "").replace(/[^A-Za-z0-9_|.-]/g, "");   // tira espaços, aspas, quebras e caracteres invisíveis
  if (!META_ADS_TOKEN || !SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({ ok: false, error: "Faltam variáveis de ambiente (META_ADS_TOKEN / SUPABASE_URL / SUPABASE_SECRET_KEY) no Vercel." });
    return;
  }

  const q = (req && req.query) || {};
  const opts = {
    cliente: q.cliente ? String(q.cliente) : null,
    backfill: q.backfill ? String(q.backfill) : null,
    posts: q.posts ? parseInt(q.posts, 10) || null : null,
  };

  try {
    const filtro = opts.cliente ? `&slug=eq.${encodeURIComponent(opts.cliente)}` : "";
    const clientesResp = await fetch(`${SUPABASE_URL}/rest/v1/clientes?select=*&ativo=eq.true${filtro}`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
    });
    if (!clientesResp.ok) throw new Error(`Supabase (clientes): ${clientesResp.status} ${await clientesResp.text()}`);
    const clientes = await clientesResp.json();

    const resultados = [];
    for (const cliente of clientes) {
      // Cada parte falha sozinha e o erro aparece na resposta (antes ficava em silêncio).
      let ig, ads;
      try { ig = await syncInstagram(cliente, META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY, opts); }
      catch (e) { ig = { instagram: `erro: ${e.message || e}` }; console.error(`sync Instagram ${cliente.slug}:`, e); }
      try { ads = await syncAds(cliente, META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY, opts); }
      catch (e) { ads = { ads: `erro: ${e.message || e}` }; console.error(`sync anúncios ${cliente.slug}:`, e); }
      resultados.push({ cliente: cliente.slug, ...ig, ...ads });
    }

    const comErroLista = resultados.filter((r) => /erro/.test(`${r.instagram || ""} ${r.ads || ""}`));
    const comErro = comErroLista.length;

    // Avisa no Telegram quando algum cliente falhou (uma mensagem só, sem repetir por cliente).
    let telegram = { sent: false };
    const { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
    if (comErro && TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID && !opts.backfill) {
      const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      const linhas = ["🔴 <b>Sincronização com erro</b>", ""];
      for (const r of comErroLista) {
        if (/erro/.test(r.instagram || "")) linhas.push(`• ${esc(r.cliente)} (Instagram): ${esc(String(r.instagram).slice(0, 160))}`);
        if (/erro/.test(r.ads || "")) linhas.push(`• ${esc(r.cliente)} (Anúncios): ${esc(String(r.ads).slice(0, 160))}`);
      }
      try {
        const tg = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: linhas.join("\n").slice(0, 4000), parse_mode: "HTML" }),
        });
        telegram = { sent: tg.ok };
      } catch (e) { telegram = { sent: false, erro: String(e) }; }
    }
    res.status(200).json({ ok: comErro === 0, clientes: resultados.length, com_erro: comErro, telegram, resultados });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
