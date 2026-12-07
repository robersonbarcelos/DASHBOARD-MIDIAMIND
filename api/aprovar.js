// Vercel Serverless Function — aprovação pública de conteúdo (com token).
//
// GET  /api/aprovar?id=<uuid>&token=<token>  -> { ok: true, item: {...} }
// POST /api/aprovar { id, acao: 'aprovar'|'ajuste', motivo?, token? }
// POST /api/aprovar { id, acao: 'avaliar', cards: [{ indice, aprovado, comentario }], token? }
//
// O link de aprovação é assinado (HMAC-SHA256, 7 dias) pelo endpoint
// /api/gerar-link-aprovacao e validado aqui antes de qualquer leitura ou
// escrita. Sem token válido, nada é lido nem alterado.
//
// Ações:
//  - aprovar: o cliente aprova a peça inteira (status vira "aprovado").
//  - ajuste: o cliente pede ajuste na peça inteira (status vira "planejado").
//  - avaliar: o cliente avalia card por card (ou aprova todos em lote).
//    O body traz cards: [{ indice, aprovado, comentario }]. As decisões são
//    mescladas em itens_trabalho.aprovacao_cards (decisões anteriores de
//    cards não enviados são preservadas) e o status é derivado: todos os
//    cards da lista `imagens` aprovados E sem comentários => "aprovado";
//    qualquer card com comentário ou não aprovado => "ajustes". Comentários
//    viram linhas "Card <rotulo>: <comentario>" em `pendencias`.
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

// Rótulo do card a partir do nome do arquivo da imagem (mesma regra da
// página aprovar.html). Ex.: capa01 -> "Capa — opção 1", 02-01 -> "Slide 2 — opção 2".
function nomeBaseArquivo(url) {
  try {
    const semQuery = String(url).split("?")[0];
    const base = semQuery.split("/").pop() || "";
    return decodeURIComponent(base).replace(/\.[a-z0-9]+$/i, "");
  } catch {
    return "";
  }
}

function rotuloDoCard(url, indice) {
  const base = nomeBaseArquivo(url).toLowerCase();
  if (base === "capa01") return "Capa — opção 1";
  if (base === "capa02") return "Capa — opção 2";
  if (base === "01") return "Slide 1";
  if (base === "02") return "Slide 2 — opção 1";
  if (base === "02-01") return "Slide 2 — opção 2";
  if (/^0[3-6]$/.test(base)) return `Slide ${Number(base)}`;
  // O arquivo real é "07_-_cta01" (com underscores); normaliza separadores.
  const norm = base.replace(/[^a-z0-9]/g, "");
  if (norm === "07cta01") return "Fechamento — opção 1";
  if (norm === "07cta02") return "Fechamento — opção 2";
  return `Card ${indice + 1}`;
}

// Remove caracteres que quebrariam o parse_mode Markdown do Telegram.
function escaparMarkdownTelegram(texto) {
  return String(texto).replace(/[*_`\[\]]/g, "");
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
        descricao: item.descricao || null,
        objetivo: item.objetivo || null,
        pontos: Array.isArray(item.pontos) ? item.pontos : [],
        texto_base: item.texto_base || null,
        imagens: Array.isArray(item.imagens) ? item.imagens : [],
        aprovacao_cards: Array.isArray(item.aprovacao_cards) ? item.aprovacao_cards : [],
      };
      res.status(200).json({ ok: true, item: publico, modo: tokenObrigatorio ? "token" : "legado" });
    } catch (err) {
      res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
    }
    return;
  }

  // ---- POST: aprovar, pedir ajuste ou avaliar card por card ----
  if (req.method !== "POST") {
    res.status(405).json({ ok: false, error: "Method not allowed" });
    return;
  }

  const { id, acao, motivo, token, cards } = req.body || {};
  if (!id || !["aprovar", "ajuste", "avaliar"].includes(acao)) {
    res.status(400).json({ ok: false, error: "Parâmetros inválidos — envie { id, acao: 'aprovar'|'ajuste'|'avaliar' }." });
    return;
  }
  if (acao === "avaliar" && !Array.isArray(cards)) {
    res.status(400).json({ ok: false, error: "Parâmetros inválidos — envie { id, acao: 'avaliar', cards: [{ indice, aprovado, comentario }] }." });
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

    const agora = new Date().toISOString();
    let novoStatus;
    let patch;
    let texto;
    let resumoAvaliar = null;

    if (acao === "avaliar") {
      const imagens = Array.isArray(item.imagens) ? item.imagens : [];
      if (imagens.length === 0) {
        res.status(400).json({ ok: false, error: "Este item não tem cards (imagens) para avaliar." });
        return;
      }
      if (!Array.isArray(cards) || cards.length === 0) {
        res.status(400).json({ ok: false, error: "Envie ao menos um card em cards: [{ indice, aprovado, comentario }]." });
        return;
      }

      // Mescla com as decisões anteriores (cards não enviados são preservados).
      const porIndice = new Map();
      for (const c of (Array.isArray(item.aprovacao_cards) ? item.aprovacao_cards : [])) {
        if (c && Number.isInteger(c.indice)) porIndice.set(c.indice, c);
      }
      for (const c of cards) {
        if (!c || !Number.isInteger(c.indice) || c.indice < 0 || c.indice >= imagens.length) {
          res.status(400).json({ ok: false, error: `Card inválido — indice deve ser de 0 a ${imagens.length - 1}.` });
          return;
        }
        if (typeof c.aprovado !== "boolean") {
          res.status(400).json({ ok: false, error: "Card inválido — aprovado deve ser true ou false." });
          return;
        }
        const comentario = typeof c.comentario === "string" ? c.comentario.trim().slice(0, 500) : "";
        porIndice.set(c.indice, {
          indice: c.indice,
          rotulo: rotuloDoCard(imagens[c.indice], c.indice),
          aprovado: c.aprovado,
          comentario,
          atualizado_em: agora,
        });
      }
      const merged = [...porIndice.values()].sort((a, b) => a.indice - b.indice);
      const total = imagens.length;
      const aprovados = merged.filter((c) => c.aprovado).length;
      const comComentario = merged.filter((c) => c.comentario);
      const todosAprovados = merged.length === total && merged.every((c) => c.aprovado && !c.comentario);
      novoStatus = todosAprovados ? "aprovado" : "ajustes";

      // Resumo dos comentários em `pendencias` (sem duplicar os já existentes).
      const pendenciasAtuais = Array.isArray(item.pendencias) ? item.pendencias : [];
      const novasPendencias = [...pendenciasAtuais];
      for (const c of comComentario) {
        const linha = `Card ${c.rotulo}: ${c.comentario}`;
        if (!novasPendencias.includes(linha)) novasPendencias.push(linha);
      }

      patch = { status: novoStatus, aprovacao_cards: merged, pendencias: novasPendencias, atualizado_em: agora };
      const emoji = novoStatus === "aprovado" ? "✅" : "✏️";
      texto = `${emoji} *${item.cliente}* — o cliente *AVALIOU*\nPeça: ${item.titulo}\n${aprovados}/${total} cards aprovados`;
      if (comComentario.length > 0) {
        texto += `\nCom comentário:`;
        for (const c of comComentario) {
          texto += `\n• Card ${escaparMarkdownTelegram(c.rotulo)}: ${escaparMarkdownTelegram(c.comentario)}`;
        }
      }
      resumoAvaliar = {
        aprovados,
        total,
        comComentario: comComentario.map((c) => c.rotulo),
      };
    } else {
      // Ações legadas: aprovar a peça inteira / pedir ajuste na peça inteira.
      novoStatus = acao === "aprovar" ? "aprovado" : "planejado";
      patch = { status: novoStatus, atualizado_em: agora };
      const emoji = acao === "aprovar" ? "✅" : "✏️";
      const acaoLabel = acao === "aprovar" ? "APROVOU" : "PEDIU AJUSTE em";
      texto = `${emoji} *${item.cliente}* — o cliente *${acaoLabel}*\nPeça: ${item.titulo}`;
      if (acao === "ajuste" && motivo) texto += `\nMotivo: ${motivo}`;
    }

    const patchResp = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho?id=eq.${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: {
        apikey: SUPABASE_SECRET_KEY,
        Authorization: `Bearer ${SUPABASE_SECRET_KEY}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(patch),
    });
    if (!patchResp.ok) throw new Error(`Supabase (patch): ${patchResp.status} ${await patchResp.text()}`);

    let telegram = { sent: false };
    if (TELEGRAM_BOT_TOKEN && TELEGRAM_CHAT_ID) {
      const tgResp = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: TELEGRAM_CHAT_ID, text: texto, parse_mode: "Markdown" }),
      });
      telegram = { sent: tgResp.ok };
    }

    const out = { ok: true, status: novoStatus, telegram, modo: tokenObrigatorio ? "token" : "legado" };
    if (resumoAvaliar) Object.assign(out, resumoAvaliar);
    res.status(200).json(out);
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}
