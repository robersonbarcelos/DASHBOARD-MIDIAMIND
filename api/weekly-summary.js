// Vercel Serverless Function — resumo semanal por cliente no Telegram.
// Uma mensagem por cliente (nunca passa do limite de 4.096 caracteres do Telegram).
// Semana = os 7 dias fechados até ontem (horário de Brasília).
//
//   GET /api/weekly-summary                    (todos os clientes ativos, envia)
//   GET /api/weekly-summary?cliente=servitec   (só um cliente)
//   GET /api/weekly-summary?dry=1              (NÃO envia: devolve os textos)
//
// Variáveis de ambiente: SUPABASE_URL, SUPABASE_SECRET_KEY,
//                        TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID

const DAY = 86400000;
const BRT = 3 * 3600000;
const hojeBRT = () => new Date(Date.now() - BRT);
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const br = (n, c = 0) => (Number(n) || 0).toLocaleString("pt-BR", { minimumFractionDigits: c, maximumFractionDigits: c });
const brl = (n) => "R$ " + br(n, 2);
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

// Monta o texto de UM cliente a partir dos dados já lidos (função pura, testável).
export function montarMensagem(cliente, d) {
  const L = [];
  L.push(`📊 <b>${esc(cliente.nome || cliente.slug)}</b>`);
  L.push(`Semana de ${ddmm(d.inicio)} a ${ddmm(d.fim)}`);
  L.push("");

  // Instagram (só se o cliente tem Instagram conectado)
  if (cliente.instagram_id) {
    L.push("<b>Instagram</b>");
    if (d.seguidoresAtual != null) {
      const dif = d.seguidoresAntes != null ? d.seguidoresAtual - d.seguidoresAntes : null;
      L.push(`Seguidores: ${br(d.seguidoresAtual)}${dif != null ? ` (${dif >= 0 ? "+" : ""}${br(dif)} na semana)` : ""}`);
    } else {
      L.push("Seguidores: sem leitura");
    }
    if (d.posts.length) {
      const alc = d.posts.reduce((s, p) => s + (p.alcance || 0), 0);
      const inter = d.posts.reduce((s, p) => s + (p.interacoes || 0), 0);
      L.push(`Posts publicados: ${d.posts.length} · Alcance dos posts: ${br(alc)} · Curtidas + comentários: ${br(inter)}`);
      const top = [...d.posts].sort((a, b) => (b.alcance || 0) - (a.alcance || 0))[0];
      const titulo = (top.caption || top.tipo || "Post").replace(/\s+/g, " ").slice(0, 70);
      L.push(`Melhor post: "${esc(titulo)}" (alcance ${br(top.alcance)})`);
    } else {
      L.push("Posts publicados: 0");
    }

  }

  // Meta Ads
  L.push("");
  L.push("<b>Meta Ads</b>");
  if (d.ads.gasto > 0) {
    L.push(`Gasto: ${brl(d.ads.gasto)} · Impressões: ${br(d.ads.impressoes)} · Cliques: ${br(d.ads.cliques)}`);
    const res = [];
    if (d.ads.mensagens) res.push(`Conversas iniciadas: ${br(d.ads.mensagens)} (${brl(d.ads.gasto / d.ads.mensagens)} cada)`);
    if (d.ads.leads) res.push(`Leads: ${br(d.ads.leads)} (${brl(d.ads.gasto / d.ads.leads)} cada)`);
    if (res.length) L.push(res.join(" · "));
  } else {
    L.push(cliente.conta_anuncio ? "Sem veiculação na semana." : "Sem conta de anúncios cadastrada.");
  }

  // Atenções
  const av = [];
  if (cliente.instagram_id && !d.posts.length) av.push(d.ultimoPost ? `Nenhum post na semana (último em ${ddmm(d.ultimoPost)})` : "Nenhum post na semana");
  if (cliente.instagram_id && d.atrasoIg != null && d.atrasoIg > 2) av.push(`Dados do Instagram desatualizados há ${d.atrasoIg} dias (última leitura ${ddmm(d.ultimaLeitura)})`);
  if (cliente.conta_anuncio && d.atrasoAds != null && d.atrasoAds > 3) av.push(`Dados de anúncios desatualizados há ${d.atrasoAds} dias`);
  if (av.length) {
    L.push("");
    L.push("⚠️ <b>Atenção</b>");
    av.forEach((x) => L.push(`• ${esc(x)}`));
  }
  return L.join("\n");
}

async function coletar(cliente, url, key) {
  const hoje = iso(hojeBRT());
  const fim = iso(hojeBRT().getTime() - DAY);          // ontem
  const inicio = iso(hojeBRT().getTime() - 7 * DAY);   // 7 dias fechados
  const s = cliente.slug;

  const snaps = await supaGet(url, key, `analytics_ig_snapshot?select=data,seguidores&cliente=eq.${s}&order=data.desc&limit=30`);
  const posts = await supaGet(url, key, `analytics_posts?select=caption,tipo,data_publicacao,alcance,interacoes&cliente=eq.${s}&data_publicacao=gte.${inicio}&order=data_publicacao.desc&limit=100`);
  const ultimo = await supaGet(url, key, `analytics_posts?select=data_publicacao&cliente=eq.${s}&order=data_publicacao.desc&limit=1`);
  const ads = await supaGet(url, key, `analytics_ads_summary?select=data,spend,impressions,clicks,messages,leads&cliente=eq.${s}&order=data.desc&limit=60`);

  const atual = snaps[0];
  const alvoAntes = iso(Date.parse(fim) - 7 * DAY);
  const antes = snaps.find((x) => x.data <= alvoAntes) || snaps[snaps.length - 1];
  const naSemana = ads.filter((x) => x.data >= inicio && x.data <= fim);
  const soma = (k) => naSemana.reduce((t, x) => t + (+x[k] || 0), 0);

  return {
    inicio, fim,
    seguidoresAtual: atual ? atual.seguidores : null,
    seguidoresAntes: antes && atual && antes.data !== atual.data ? antes.seguidores : null,
    ultimaLeitura: atual ? atual.data : null,
    atrasoIg: atual ? diasEntre(atual.data, hoje) : null,
    posts: posts.filter((p) => p.data_publicacao && p.data_publicacao.slice(0, 10) <= fim),
    ultimoPost: ultimo[0] ? ultimo[0].data_publicacao.slice(0, 10) : null,
    ads: { gasto: soma("spend"), impressoes: soma("impressions"), cliques: soma("clicks"), mensagens: soma("messages"), leads: soma("leads") },
    atrasoAds: ads[0] ? diasEntre(ads[0].data, hoje) : null,
  };
}

export default async function handler(req, res) {
  const { SUPABASE_URL, SUPABASE_SECRET_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) {
    res.status(500).json({ ok: false, error: "Faltam SUPABASE_URL / SUPABASE_SECRET_KEY no Vercel." });
    return;
  }
  const q = (req && req.query) || {};
  const dry = q.dry === "1" || q.dry === "true";

  try {
    const filtro = q.cliente ? `&slug=eq.${encodeURIComponent(String(q.cliente))}` : "";
    const clientes = await supaGet(SUPABASE_URL, SUPABASE_SECRET_KEY, `clientes?select=*&ativo=eq.true${filtro}&order=nome.asc`);

    const resultados = [];
    for (const c of clientes.filter((x) => x.instagram_id || x.conta_anuncio)) {   // sem nada conectado: não há o que resumir
      try {
        const dados = await coletar(c, SUPABASE_URL, SUPABASE_SECRET_KEY);
        const texto = montarMensagem(c, dados);
        if (dry) { resultados.push({ cliente: c.slug, texto }); continue; }
        const tg = await enviarTelegram(TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, texto);
        resultados.push({ cliente: c.slug, telegram: tg });
      } catch (e) {
        resultados.push({ cliente: c.slug, erro: String(e.message || e) });
      }
    }
    res.status(200).json({ ok: true, dry, clientes: resultados.length, resultados });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
