// Vercel Serverless Function — sincroniza Instagram + Meta Ads de TODOS os
// clientes ativos da tabela `clientes` para as tabelas analytics_* no
// Supabase. É o que faz o dashboard genérico (dashboard-cliente.html)
// funcionar sem precisar eu escrever número fixo no HTML pra cada cliente
// novo — só cadastrar a conta em `clientes` que a sincronização pega sozinha.
//
// Roda 1x/dia via Vercel Cron. Também pode ser disparado manualmente
// (GET /api/sync-analytics) pra popular um cliente recém-cadastrado.
//
// Variáveis de ambiente (mesmas do check-alerts.js):
//   META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY

const ACTION_TYPES = {
  leads: ["lead", "onsite_conversion.lead_grouped"],
  purchases: ["purchase", "onsite_conversion.purchase"],
  messages: [
    "onsite_conversion.messaging_conversation_started_7d",
    "onsite_conversion.messaging_first_reply",
  ],
};

function getActionCount(actions, types) {
  if (!actions) return 0;
  return actions.filter((a) => types.includes(a.action_type)).reduce((s, a) => s + (parseFloat(a.value) || 0), 0);
}

async function supaUpsert(supabaseUrl, supabaseKey, table, rows, onConflict) {
  if (!rows.length) return;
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
  if (!resp.ok) throw new Error(`Supabase (${table}): ${resp.status} ${await resp.text()}`);
}

function detectFormato(mediaType, mediaProductType) {
  if (mediaProductType === "REELS") return "reel";
  if (mediaType === "CAROUSEL_ALBUM") return "carrossel";
  if (mediaProductType === "STORY") return "stories";
  return "estatico";
}

async function syncInstagram(cliente, token, supabaseUrl, supabaseKey) {
  const resultado = { cliente: cliente.slug, instagram: "pulado (sem instagram_id)" };
  if (!cliente.instagram_id) return resultado;

  // Conta: seguidores + métricas de insights
  const contaResp = await fetch(
    `https://graph.facebook.com/v21.0/${cliente.instagram_id}?fields=followers_count&access_token=${token}`
  );
  const conta = await contaResp.json();
  if (conta.error) return { ...resultado, instagram: `erro: ${conta.error.message}` };

  const insightsResp = await fetch(
    `https://graph.facebook.com/v21.0/${cliente.instagram_id}/insights?metric=reach,accounts_engaged&period=day&metric_type=total_value&access_token=${token}`
  );
  const insightsData = await insightsResp.json();
  const metricValor = (nome) => {
    const m = (insightsData.data || []).find((d) => d.name === nome);
    return m && m.total_value ? m.total_value.value : null;
  };

  await supaUpsert(supabaseUrl, supabaseKey, "analytics_ig_snapshot", [{
    cliente: cliente.slug,
    data: new Date().toISOString().slice(0, 10),
    seguidores: conta.followers_count ?? null,
    alcance_7d: metricValor("reach"),
    views_24h: null,
    interacoes_7d: metricValor("accounts_engaged"),
  }], "cliente,data");

  // Posts recentes (até 25) + insights por post
  const mediaResp = await fetch(
    `https://graph.facebook.com/v21.0/${cliente.instagram_id}/media?fields=id,permalink,caption,media_type,media_product_type,timestamp&limit=25&access_token=${token}`
  );
  const mediaData = await mediaResp.json();
  if (mediaData.error) return { ...resultado, instagram: `ok (conta), erro posts: ${mediaData.error.message}` };

  const posts = [];
  for (const m of mediaData.data || []) {
    let alcance = null, views = null, interacoes = null;
    try {
      // "impressions" foi descontinuada pra posts de imagem/carrossel — só Reels
      // ainda expõe "views". Pra imagem/carrossel usamos só reach + likes/comments.
      const metricsList = m.media_product_type === "REELS" ? "reach,views,likes,comments" : "reach,likes,comments";
      const miResp = await fetch(`https://graph.facebook.com/v21.0/${m.id}/insights?metric=${metricsList}&access_token=${token}`);
      const miData = await miResp.json();
      if (!miData.error) {
        const get = (nome) => { const f = (miData.data || []).find((d) => d.name === nome); return f && f.values && f.values[0] ? f.values[0].value : null; };
        alcance = get("reach");
        views = get("views");
        const likes = get("likes") || 0, comments = get("comments") || 0;
        interacoes = likes + comments;
      } else {
        console.error(`insights falhou pra post ${m.id}:`, miData.error.message);
      }
    } catch (e) { console.error(`erro ao buscar insights do post ${m.id}:`, e); }

    posts.push({
      cliente: cliente.slug,
      post_id: m.id,
      permalink: m.permalink || null,
      caption: (m.caption || "").slice(0, 300),
      tipo: m.media_type || null,
      formato: detectFormato(m.media_type, m.media_product_type),
      data_publicacao: m.timestamp || null,
      alcance, views, interacoes,
      seguidores_atribuidos: null,
      atualizado_em: new Date().toISOString(),
    });
  }
  await supaUpsert(supabaseUrl, supabaseKey, "analytics_posts", posts, "cliente,post_id");

  return { ...resultado, instagram: "ok", posts: posts.length };
}

async function syncAds(cliente, token, supabaseUrl, supabaseKey) {
  if (!cliente.conta_anuncio) return { ads: "pulado (sem conta_anuncio)" };
  const fields = "spend,impressions,clicks,reach,actions";
  const url = `https://graph.facebook.com/v21.0/${cliente.conta_anuncio}/insights?fields=${fields}&date_preset=yesterday&access_token=${token}`;
  const resp = await fetch(url);
  const data = await resp.json();
  if (data.error) return { ads: `erro: ${data.error.message}` };

  const row = (data.data && data.data[0]) || {};
  await supaUpsert(supabaseUrl, supabaseKey, "analytics_ads_summary", [{
    cliente: cliente.slug,
    data: new Date(Date.now() - 86400000).toISOString().slice(0, 10),
    spend: parseFloat(row.spend || 0),
    impressions: parseInt(row.impressions || 0, 10),
    clicks: parseInt(row.clicks || 0, 10),
    reach: parseInt(row.reach || 0, 10),
    leads: getActionCount(row.actions, ACTION_TYPES.leads),
    messages: getActionCount(row.actions, ACTION_TYPES.messages),
    purchases: getActionCount(row.actions, ACTION_TYPES.purchases),
  }], "cliente,data");

  return { ads: "ok" };
}

export default async function handler(req, res) {
  const { META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
  if (!META_ADS_TOKEN || !SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({ ok: false, error: "Faltam variáveis de ambiente (META_ADS_TOKEN / SUPABASE_URL / SUPABASE_SECRET_KEY) no Vercel." });
    return;
  }

  try {
    const clientesResp = await fetch(`${SUPABASE_URL}/rest/v1/clientes?select=*&ativo=eq.true`, {
      headers: { apikey: SUPABASE_SECRET_KEY, Authorization: `Bearer ${SUPABASE_SECRET_KEY}` },
    });
    if (!clientesResp.ok) throw new Error(`Supabase (clientes): ${clientesResp.status} ${await clientesResp.text()}`);
    const clientes = await clientesResp.json();

    const resultados = [];
    for (const cliente of clientes) {
      const ig = await syncInstagram(cliente, META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY);
      const ads = await syncAds(cliente, META_ADS_TOKEN, SUPABASE_URL, SUPABASE_SECRET_KEY);
      resultados.push({ cliente: cliente.slug, ...ig, ...ads });
    }

    res.status(200).json({ ok: true, clientes: resultados.length, resultados });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
