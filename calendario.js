/* Calendário compartilhado (Central de Clientes + painel de cada cliente).
   Uso: Calendario.init({ root, supabaseUrl, headers, clienteFixo, clientes, onChange })
     root        elemento ou id onde renderiza
     supabaseUrl https://xxxx.supabase.co
     headers     () => headers do Supabase (apikey + Authorization + Content-Type)
     clienteFixo slug do cliente (painel do cliente) ou null (Central: todos os clientes)
     clientes    { slug: { nome, cor } } usado para nome e cor de cada cliente
     onChange    chamado depois de carregar ou alterar itens

   Três camadas, uma por cima da outra:
     Contrato    entregáveis do Perfil de cada cliente (perfil_cliente.entregaveis)
     Planejado   espaços esperados, DERIVADOS do contrato (não ficam gravados); cada espaço vale para a semana
     Programado  itens reais em itens_trabalho
   Rotinas (tabela rotinas) geram sozinhas os itens recorrentes das próximas 2 semanas. */
(function () {
  "use strict";

  const STATUS = [
    { id: "planejado", nome: "Planejado" },
    { id: "atrasado", nome: "Atrasado" },
    { id: "aguardando_aprovacao", nome: "Aguardando aprovação" },
    { id: "aprovado", nome: "Aprovado" },
    { id: "finalizado", nome: "Finalizado" },
  ];
  const SIGLA = { planejado: "PLAN", atrasado: "ATRAS", aguardando_aprovacao: "AGUARD", aprovado: "APROV", finalizado: "FIM" };
  const STATUS_COR = { planejado: "#17130c", atrasado: "#cf2e1f", aguardando_aprovacao: "#b45f06", aprovado: "#17130c", finalizado: "#1c7c43" };
  /* status antigos viram os 4 novos; "atrasado" é automático: planejado com data que já passou */
  const LEGADO = { backlog: "planejado", producao: "planejado", revisao_interna: "planejado", ajustes: "planejado", aprovacao_cliente: "aguardando_aprovacao", agendado: "aprovado", feito: "finalizado", problema: "planejado" };
  const stBase = (s) => { s = LEGADO[s] || s || "planejado"; return s === "atrasado" ? "planejado" : s; };
  const stEf = (s, d) => { const b = stBase(s); return b === "planejado" && d && d < new Date().toISOString().slice(0, 10) ? "atrasado" : b; };
  const FORMATOS = [
    { id: "reel", nome: "Reel" }, { id: "carrossel", nome: "Carrossel" }, { id: "estatico", nome: "Estático" },
    { id: "stories", nome: "Stories" }, { id: "fixado", nome: "Fixado" },
  ];
  /* Área = categoria macro. Categoria = subcategoria dentro da área (campo livre com sugestões). */
  const AREAS = [
    { id: "social", nome: "Social media", cor: "oklch(68% 0.15 300)", categorias: FORMATOS.map((f) => f.nome) },
    { id: "meta_ads", nome: "Meta Ads", cor: "oklch(66% 0.15 258)", categorias: ["Campanha", "Criativo", "Otimização", "Público", "Relatório"] },
    { id: "google_ads", nome: "Google Ads", cor: "oklch(74% 0.15 95)", categorias: ["Campanha", "Palavras-chave", "Negativação", "Otimização", "Relatório"] },
    { id: "site", nome: "Site e desenvolvimento", cor: "oklch(68% 0.13 200)", categorias: ["Página", "Correção", "Deploy", "Teste"] },
    { id: "pesquisa", nome: "Pesquisa e estratégia", cor: "oklch(70% 0.14 155)", categorias: ["Concorrentes", "Referências", "Palavras-chave", "Mercado"] },
    { id: "design", nome: "Design", cor: "oklch(66% 0.18 350)", categorias: ["Identidade", "Peça", "Revisão"] },
    { id: "reuniao", nome: "Reunião e atendimento", cor: "oklch(72% 0.14 65)", categorias: ["Reunião", "Alinhamento", "Relatório ao cliente"] },
    { id: "financeiro", nome: "Financeiro", cor: "oklch(64% 0.17 25)", categorias: ["Cobrança", "Nota fiscal", "Contrato"] },
  ];
  const REDES = ["instagram", "facebook", "linkedin", "tiktok", "youtube"];
  const REDE_NOME = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", tiktok: "TikTok", youtube: "YouTube" };
  const TIPOS = [
    { id: "post", nome: "Post" }, { id: "campanha", nome: "Campanha" }, { id: "tarefa", nome: "Tarefa" },
    { id: "reuniao", nome: "Reunião" }, { id: "pagamento", nome: "Pagamento" }, { id: "automacao", nome: "Automação" },
  ];
  const TIPO_DA_AREA = { social: "post", reuniao: "reuniao", financeiro: "pagamento" };
  const ICONES = {
    reel: '<svg viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.5 5.3v5.4L11 8z" fill="currentColor"/></svg>',
    carrossel: '<svg viewBox="0 0 16 16"><rect x="1.5" y="3" width="9" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12.5 4.5v7M14.8 6v4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    estatico: '<svg viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="5.6" cy="5.6" r="1.4" fill="currentColor"/><path d="M2.5 12.5l3.8-3.8 2.4 2.4 2-2 2.8 2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    fixado: '<svg viewBox="0 0 16 16"><path d="M8 1.8l1.8 3.7 4 .6-2.9 2.8.7 4L8 11l-3.6 1.9.7-4L2.2 6.1l4-.6z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
    stories: '<svg viewBox="0 0 16 16"><rect x="4" y="1" width="8" height="14" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M6.3 3.6h3.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    generico: '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5v3.2l2 1.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  };
  const PALETA = [
    "oklch(68% 0.14 258)", "oklch(72% 0.15 65)", "oklch(68% 0.15 155)", "oklch(66% 0.17 25)",
    "oklch(66% 0.14 300)", "oklch(70% 0.12 200)", "oklch(74% 0.14 95)", "oklch(66% 0.18 350)",
  ];
  const COR_FIXADOS = "oklch(60% 0.03 240)";
  const MESES = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
  const DOW = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
  const DOW_LONGO = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];

  const S = {
    opts: null, root: null, itens: [], perfis: {}, rotinas: [], excecoes: [], carregando: true, erro: null, dragId: null,
    rotinasOk: true, excecoesOk: true, slots: [],
    f: { view: "semana", cor: "auto", plan: "sobrepor", cliente: "", off: { formato: [], linha: [], area: [] }, rede: "", tipo: "", status: "", q: "" },
    ref: new Date(),
  };

  /* ---------- utilidades ---------- */
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const somaDias = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const segunda = (d) => somaDias(d, -((d.getDay() + 6) % 7));
  const isoWd = (d) => ((d.getDay() + 6) % 7) + 1; /* 1 = segunda ... 7 = domingo */
  const dm = (s) => s ? s.slice(8, 10) + "/" + s.slice(5, 7) : "—";
  const hojeIso = () => iso(new Date());
  const semAcento = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const lsKey = () => "cal3:" + (S.opts.clienteFixo || "todos");
  const salvarFiltros = () => { try { localStorage.setItem(lsKey(), JSON.stringify(S.f)); } catch (e) { /* sem storage */ } };
  const carregarFiltros = () => {
    try { const v = JSON.parse(localStorage.getItem(lsKey()) || "null"); if (v) S.f = Object.assign(S.f, v, { off: Object.assign({ formato: [], linha: [], area: [] }, v.off) }); } catch (e) { /* ignora */ }
    /* migração única para o novo padrão (Semanal + Sobrepor): roda 1 vez por navegador.
       v3 (fix 07/12/2026): a v2 só trocava o valor em memória e NÃO persistia — o valor antigo
       salvo voltava na carga seguinte e, com a flag v2 já marcada, nada mais o corrigia.
       v3.1 (restyle 07/12/2026): a flag era global, mas o estado salvo é por chave
       (cal3:todos na Central, cal3:<slug> no painel do cliente) — a Central marcava a flag
       e o painel nunca migrava, abrindo em "Só planejado". A flag passa a ser por chave.
       Depois disso, a escolha do usuário no toggle continua valendo — a migração só roda
       uma vez por chave. */
    const flagMigracao = "cal3:padrao-v3:" + lsKey();
    let migrado = "1";
    try { migrado = localStorage.getItem(flagMigracao); } catch (e) { /* sem storage */ }
    if (!migrado) {
      S.f.view = "semana"; S.f.plan = "sobrepor";
      salvarFiltros();
      try { localStorage.setItem(flagMigracao, "1"); } catch (e) { /* sem storage */ }
    }
  };
  const statusInfo = (id) => STATUS.find((s) => s.id === id) || STATUS[0];
  const clienteInfo = (slug) => (S.opts.clientes && S.opts.clientes[slug]) || { nome: slug, cor: "var(--blue)" };
  const iniciais = (nome) => String(nome || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const clienteAtivo = () => S.opts.clienteFixo || S.f.cliente || "";
  const multiCliente = () => !S.opts.clienteFixo && !S.f.cliente;
  const fmtKey = (f) => (ICONES[f] ? f : "generico");
  const codigoLinha = (l) => { if (!l) return ""; const m = /^(L\d+)\b/.exec(l); return m ? m[1] : l.length > 9 ? l.slice(0, 9) + "…" : l; };
  const ehFormatoSocial = (f) => FORMATOS.some((x) => x.id === f);

  const areaInfo = (id) => AREAS.find((a) => a.id === id) || { id: id || "geral", nome: id ? id : "Geral", cor: "var(--muted-2)", categorias: [] };
  const areaDe = (i) => i.area || (i.tipo === "post" || ehFormatoSocial(i.formato) ? "social" : "geral");
  const categoriaNome = (i) => { const f = FORMATOS.find((x) => x.id === i.formato); return f ? f.nome : (i.formato || ""); };
  const categoriasDaArea = (a) => (areaInfo(a).categorias || []);
  const idDaCategoria = (area, nome) => { if (area !== "social") return nome || null; const f = FORMATOS.find((x) => semAcento(x.nome) === semAcento(nome) || x.id === semAcento(nome)); return f ? f.id : (nome || null); };

  function norm(r) {
    return {
      id: r.id, cliente: r.cliente, tipo: r.tipo || "post", titulo: r.titulo || "", resumo: r.descricao || "", objetivo: r.objetivo || "",
      pontos: Array.isArray(r.pontos) ? r.pontos : [], nota: r.nota || "", linkRef: r.link_ref || "", linkOriginal: r.link_original || "",
      textoBase: r.texto_base || "", imagens: Array.isArray(r.imagens) ? r.imagens.map((x) => typeof x === "string" ? { src: x } : x) : [], aprovacaoCards: Array.isArray(r.aprovacao_cards) ? r.aprovacao_cards : [], formato: r.formato || "", rede: r.rede || "",
      area: r.area || "", linha: r.linha || "", status: stEf(r.status, r.data), st0: stBase(r.status), data: r.data || "", responsavel: r.responsavel || "",
      prioridade: r.prioridade || "media", origemId: r.origem_id || "",
    };
  }

  /* linhas editoriais por cliente: ordem alfabética (L1, L2...), cor pela posição; "Fixados" fica cinza */
  function linhasDoCliente(slug) {
    const nomes = [...new Set(S.itens.filter((i) => i.cliente === slug && i.linha).map((i) => i.linha))].sort((a, b) => a.localeCompare(b, "pt"));
    let idx = 0;
    return nomes.map((n) => ({ nome: n, cor: /^fixad/i.test(n) ? COR_FIXADOS : PALETA[idx++ % PALETA.length] }));
  }

  /* ---------- dados ---------- */
  async function buscar(tabela, query) {
    const r = await fetch(`${S.opts.supabaseUrl}/rest/v1/${tabela}?${query}`, { headers: S.opts.headers() });
    if (!r.ok) return { ok: false, dados: [] };
    return { ok: true, dados: await r.json() };
  }

  async function carregar(silencioso) {
    if (!silencioso) { S.carregando = true; S.erro = null; render(); }
    try {
      const cf = S.opts.clienteFixo ? `&cliente=eq.${encodeURIComponent(S.opts.clienteFixo)}` : "";
      const [it, pf, ro, ex] = await Promise.all([
        buscar("itens_trabalho", `select=*&order=data.asc.nullslast&limit=1000${cf}`),
        buscar("perfil_cliente", `select=cliente,entregaveis${cf}`),
        buscar("rotinas", `select=*&ativo=eq.true${cf}`),
        buscar("plano_excecoes", `select=*${cf}`),
      ]);
      if (!it.ok) throw new Error("Não consegui ler itens_trabalho");
      S.itens = it.dados.map(norm);
      S.perfis = {}; pf.dados.forEach((p) => { S.perfis[p.cliente] = Array.isArray(p.entregaveis) ? p.entregaveis : []; });
      S.rotinas = ro.dados; S.rotinasOk = ro.ok;
      S.excecoes = ex.dados; S.excecoesOk = ex.ok;
    } catch (e) { S.erro = String(e.message || e); }
    S.carregando = false; render();
    if (S.opts.onChange) S.opts.onChange(S.itens);
    if (!S.erro && !silencioso) gerarRotinas();
  }

  async function patch(id, corpo) {
    const r = await fetch(`${S.opts.supabaseUrl}/rest/v1/itens_trabalho?id=eq.${id}`, {
      method: "PATCH", headers: Object.assign({}, S.opts.headers(), { Prefer: "return=minimal" }),
      body: JSON.stringify(Object.assign({}, corpo, { atualizado_em: new Date().toISOString() })),
    });
    if (!r.ok) throw new Error(await r.text());
  }
  async function inserir(tabela, linhas, extra) {
    const r = await fetch(`${S.opts.supabaseUrl}/rest/v1/${tabela}${extra && extra.query ? "?" + extra.query : ""}`, {
      method: "POST", headers: Object.assign({}, S.opts.headers(), { Prefer: (extra && extra.prefer) || "return=minimal" }),
      body: JSON.stringify(linhas),
    });
    if (!r.ok) {
      const msg = await r.text();
      // banco sem as colunas novas: tenta de novo só com as colunas antigas (a área é deduzida do formato)
      if (tabela === "itens_trabalho" && !(extra && extra.semNovas) && /42703|PGRST204|column/i.test(msg)) {
        const novas = ["area", "linha", "objetivo", "pontos", "nota", "link_ref", "link_original", "texto_base", "imagens", "origem_id"];
        const velhas = linhas.map((l) => { const c = Object.assign({}, l); novas.forEach((k) => delete c[k]); return c; });
        return inserir(tabela, velhas, Object.assign({}, extra, { semNovas: true, query: "" }));
      }
      throw new Error(msg);
    }
  }
  const erroColuna = (m) => /42703|42P01|PGRST204|PGRST205|column|relation/i.test(String(m));
  const AVISO_SQL = "O banco ainda não tem as colunas/tabelas novas. Rode supabase/calendario-v2.sql no Supabase.";

  const recalc = (it) => { it.status = stEf(it.st0, it.data); };
  async function mover(id, campo, valor) {
    const item = S.itens.find((i) => i.id === id); if (!item) return;
    if (campo === "status" && valor === "atrasado") { toast("Atrasado é automático: vale para o que está planejado e passou da data. Mude a data ou finalize.", true); return; }
    const antes = campo === "status" ? item.st0 : item[campo];
    if (antes === valor) return;
    item[campo] = valor; if (campo === "status") item.st0 = valor; recalc(item); render();
    try {
      await patch(id, { [campo]: valor || null });
      toast(campo === "data" ? (valor ? `Movido para ${dm(valor)}` : "Data removida") : `Status: ${statusInfo(valor).nome}`);
      if (S.opts.onChange) S.opts.onChange(S.itens);
    } catch (e) { item[campo] = antes; if (campo === "status") item.st0 = antes; recalc(item); render(); toast("Não consegui salvar: " + String(e.message || e).slice(0, 80), true); }
  }

  /* ---------- rotinas: geram itens recorrentes das próximas 2 semanas ---------- */
  function ocorrenciasRotina(r, de, ate) {
    const out = [];
    for (let d = new Date(de); iso(d) <= iso(ate); d = somaDias(d, 1)) {
      const di = iso(d), wd = isoWd(d);
      if (r.inicio && di < r.inicio) continue;
      if (r.fim && di > r.fim) continue;
      if (r.frequencia === "diaria") { if (wd <= 5) out.push(di); }
      else if (r.frequencia === "semanal") { if ((r.dias_semana || []).includes(wd)) out.push(di); }
      else if (r.frequencia === "mensal") {
        let alvo = new Date(d.getFullYear(), d.getMonth(), Math.min(r.dia_mes || 1, 28));
        const w = isoWd(alvo); if (w === 6) alvo = somaDias(alvo, 2); else if (w === 7) alvo = somaDias(alvo, 1);
        if (iso(alvo) === di) out.push(di);
      }
    }
    return out;
  }
  async function gerarRotinas() {
    if (!S.rotinas.length) return;
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const ate = somaDias(hoje, 13);
    const existentes = new Set(S.itens.map((i) => i.origemId).filter(Boolean));
    const novos = [];
    S.rotinas.forEach((r) => ocorrenciasRotina(r, hoje, ate).forEach((di) => {
      const oid = `rotina:${r.id}:${di}`;
      if (existentes.has(oid)) return;
      novos.push({ cliente: r.cliente, origem_id: oid, tipo: TIPO_DA_AREA[r.area] || "tarefa", area: r.area, formato: idDaCategoria(r.area, r.categoria), titulo: r.titulo, descricao: r.descricao || null, responsavel: r.responsavel || null, status: "planejado", prioridade: "media", data: di });
    }));
    if (!novos.length) return;
    try {
      await inserir("itens_trabalho", novos, { query: "on_conflict=cliente,origem_id", prefer: "resolution=ignore-duplicates,return=minimal" });
      toast(`${novos.length} tarefa(s) de rotina geradas`);
      carregar(true);
    } catch (e) { /* tabela ou colunas ainda não existem: silencioso */ }
  }

  /* ---------- planejado: espaços derivados dos entregáveis ---------- */
  function entregaveisDoEscopo() {
    const cli = clienteAtivo(), out = [];
    Object.keys(S.perfis).forEach((slug) => {
      if (cli && slug !== cli) return;
      S.perfis[slug].forEach((e, i) => {
        if (!(e.frequencia === "semanal" || e.frequencia === "mensal") || !(e.quantidade > 0) || !(e.area || e.canal)) return;
        out.push({ id: e.id || `${slug}:${i}`, cliente: slug, descricao: e.descricao || "", freq: e.frequencia, qtd: e.quantidade, area: e.area || "social", categoria: e.categoria || "", canal: e.canal || "", desde: e.desde || "" });
      });
    });
    return out;
  }
  const rotuloEntregavel = (e) => (e.canal ? REDE_NOME[e.canal] || e.canal : areaInfo(e.area).nome) + (e.categoria ? " · " + e.categoria : "");
  const diasUteisDoPeriodo = (ini, fim) => { const out = []; for (let d = new Date(ini); iso(d) <= iso(fim); d = somaDias(d, 1)) if (isoWd(d) <= 5) out.push(new Date(d)); return out; };
  const espalhar = (dias, qtd, k) => dias[Math.min(dias.length - 1, Math.floor((k + 0.5) * dias.length / qtd))];
  const excecaoDe = (cli, entId, chave) => S.excecoes.some((x) => x.cliente === cli && x.entregavel_id === entId && x.periodo === chave);

  function gerarSlots(de, ate) {
    const slots = [];
    /* sem "vale desde", o planejado só olha da semana atual em diante (não cobra o que veio antes do rastreio) */
    const desdePadrao = iso(segunda(new Date()));
    entregaveisDoEscopo().forEach((e) => {
      const desde = e.desde || desdePadrao;
      if (e.freq === "semanal") {
        for (let mon = segunda(de); iso(mon) <= iso(ate); mon = somaDias(mon, 7)) {
          const chave = iso(mon), fim = somaDias(mon, 6);
          if (iso(fim) < desde) continue;
          if (excecaoDe(e.cliente, e.id, chave)) continue;
          const dias = diasUteisDoPeriodo(mon, somaDias(mon, 4));
          for (let k = 0; k < e.qtd; k++) slots.push({ ent: e, chave, ini: chave, fim: iso(fim), data: iso(espalhar(dias, e.qtd, k)), k });
        }
      } else {
        for (let m = new Date(de.getFullYear(), de.getMonth(), 1); iso(m) <= iso(ate); m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
          const chave = iso(m), fim = new Date(m.getFullYear(), m.getMonth() + 1, 0);
          if (iso(fim) < desde) continue;
          if (excecaoDe(e.cliente, e.id, chave)) continue;
          const dias = diasUteisDoPeriodo(m, fim);
          for (let k = 0; k < e.qtd; k++) slots.push({ ent: e, chave, ini: chave, fim: iso(fim), data: iso(espalhar(dias, e.qtd, k)), k });
        }
      }
    });
    const pos = lerPos();
    slots.forEach((s) => { s.pid = `${s.ent.cliente}|${s.ent.id}|${s.chave}|${s.k}`; if (pos[s.pid] && pos[s.pid] >= s.ini && pos[s.pid] <= s.fim) s.data = pos[s.pid]; });
    casar(slots);
    return slots;
  }
  function lerPos() { try { return JSON.parse(localStorage.getItem("cal3pos") || "{}"); } catch (e) { return {}; } }
  function guardarPos(pid, dia) { try { const p = lerPos(); p[pid] = dia; localStorage.setItem("cal3pos", JSON.stringify(p)); } catch (e) { /* sem storage */ } }

  /* casa espaço com item real: mesma área (e canal/categoria, se definidos) dentro do período do espaço */
  function casar(slots) {
    const usados = new Set();
    const casa = (i, s) => i.cliente === s.ent.cliente && areaDe(i) === s.ent.area && i.data
      && (!s.ent.canal || i.rede === s.ent.canal) && (!s.ent.categoria || semAcento(categoriaNome(i)) === semAcento(s.ent.categoria));
    const ordenados = slots.slice().sort((a, b) => a.data.localeCompare(b.data));
    ordenados.forEach((s) => { const i = S.itens.find((x) => !usados.has(x.id) && casa(x, s) && x.data === s.data); if (i) { s.item = i; usados.add(i.id); } });
    ordenados.forEach((s) => {
      if (s.item) return;
      const i = S.itens.filter((x) => !usados.has(x.id) && casa(x, s) && x.data >= s.ini && x.data <= s.fim).sort((a, b) => a.data.localeCompare(b.data))[0];
      if (i) { s.item = i; usados.add(i.id); }
    });
    const hoje = hojeIso();
    /* o espaço vale para o período inteiro: só atrasa depois que a semana (ou o mês) terminou */
    slots.forEach((s) => { s.estado = s.item ? "coberto" : (s.fim < hoje ? "atrasado" : "aberto"); });
  }

  const slotsDoDia = (di) => S.slots.filter((s) => s.data === di);

  /* ---------- filtros ---------- */
  function visiveis() {
    const f = S.f, q = f.q.trim().toLowerCase(), cli = clienteAtivo();
    return S.itens.filter((i) => {
      if (cli && i.cliente !== cli) return false;
      if (f.off.area.includes(areaDe(i))) return false;
      if (f.off.formato.includes(i.formato || "—")) return false;
      if (i.linha && f.off.linha.includes(i.cliente + "|" + i.linha)) return false;
      if (f.rede && i.rede !== f.rede) return false;
      if (f.tipo && i.tipo !== f.tipo) return false;
      if (f.status === "_abertos") { if (i.status === "finalizado") return false; }
      else if (f.status && i.status !== f.status) return false;
      if (q && !(i.titulo + " " + i.resumo + " " + i.linha + " " + categoriaNome(i) + " " + clienteInfo(i.cliente).nome).toLowerCase().includes(q)) return false;
      return true;
    });
  }
  const filtrosAtivos = () => !!(S.f.cliente || S.f.rede || S.f.tipo || S.f.status || S.f.q || S.f.off.formato.length || S.f.off.linha.length || S.f.off.area.length);

  /* ---------- render ---------- */
  function badgeFormato(f) {
    const k = fmtKey(f), nome = (FORMATOS.find((x) => x.id === f) || {}).nome || f || "";
    return `<span class="cal2-badge cal2-b-${k}" title="${esc(nome)}">${ICONES[k]}<em>${esc(nome)}</em></span>`;
  }
  const badgeArea = (i) => { const a = areaInfo(areaDe(i)), c = categoriaNome(i); return `<span class="cal2-badge cal2-b-area" title="${esc(a.nome)}">${esc(areaDe(i) === "geral" ? "Tarefa" : a.nome.split(" ")[0])}${c ? " · " + esc(c) : ""}</span>`; };

  /* revisão do cliente: chip "aprovados/total" no card (só quando há decisões) */
  const chipRevisao = (i) => {
    const cs = i.aprovacaoCards || [];
    if (!cs.length) return "";
    const ap = cs.filter((x) => x.aprovado).length;
    const ok = ap >= cs.length;
    return `<span class="cal2-rev-chip ${ok ? "ok" : "ajuste"}" title="Revisão do cliente: ${ap}/${cs.length} cards aprovados${ok ? "" : " — há ajustes"}">✓ ${ap}/${cs.length}</span>`;
  };

  function cartao(i, modo) {
    const st = statusInfo(i.status);
    const feito = i.status === "finalizado";
    const cli = multiCliente() ? `<span class="cal2-cli" title="${esc(clienteInfo(i.cliente).nome)}">${esc(iniciais(clienteInfo(i.cliente).nome))}</span>` : "";
    if (areaDe(i) !== "social") {
      return `<div class="cal2-post cal2-task${feito ? " feito" : ""}${i.status === "atrasado" ? " prob" : ""}" draggable="true" data-id="${i.id}" title="${esc(i.titulo)} · ${esc(st.nome)}">
        <small><span class="cal2-chk${feito ? " on" : ""}" data-chk="${i.id}" title="${feito ? "Reabrir" : "Marcar como feito"}">${feito ? "✓" : ""}</span>${badgeArea(i)}${chipRevisao(i)}${cli}</small>
        <span class="cal2-t"><b>${esc(i.titulo)}</b>${modo === "compacto" ? "" : (i.resumo ? `<span class="cal2-r">${esc(i.resumo)}</span>` : "")}</span></div>`;
    }
    const flags = (i.linkOriginal ? '<span class="cal2-ic" title="Refação de post existente">↻</span>' : "") + (i.linkRef ? '<span class="cal2-ic" title="Tem link de referência">↗</span>' : "");
    const linhaTag = i.linha ? `<span class="cal2-ln">${esc(codigoLinha(i.linha))}</span>` : "";
    const extra = modo === "compacto" ? "" : (i.resumo ? `<span class="cal2-r">${esc(i.resumo)}</span>` : "");
    return `<div class="cal2-post${i.status === "atrasado" ? " prob" : ""}" draggable="true" data-id="${i.id}" title="${esc(i.titulo)} · ${esc(st.nome)}">
      <small>${i.formato && ehFormatoSocial(i.formato) ? badgeFormato(i.formato) : badgeArea(i)}${linhaTag}<span class="cal2-sg" style="--c:${STATUS_COR[i.status]}" title="${esc(st.nome)}">${SIGLA[i.status] || ""}</span>${chipRevisao(i)}${flags}${cli}</small>
      <span class="cal2-t"><b>${esc(i.titulo)}</b>${extra}</span></div>`;
  }

  function fantasma(s, idx) {
    const cor = areaInfo(s.ent.area).cor, rot = rotuloEntregavel(s.ent);
    const cli = multiCliente() ? `<span class="cal2-cli">${esc(iniciais(clienteInfo(s.ent.cliente).nome))}</span>` : "";
    if (s.estado === "coberto") {
      return `<div class="cal2-ghost coberto" data-id="${s.item.id}" title="Coberto por: ${esc(s.item.titulo)}"><small>${cli}<span class="cal2-gl">${esc(rot)}</span><span class="cal2-sdot" style="background:${STATUS_COR[s.item.status]}">${s.item.status === "finalizado" ? "✓" : ""}</span></small><b>${esc(s.item.titulo)}</b></div>`;
    }
    return `<div class="cal2-ghost ${s.estado}" draggable="true" data-slot="${idx}" title="${esc(s.ent.descricao)} · arraste para outro dia da mesma semana/mês"><small>${cli}<span class="cal2-gl">${esc(rot)}</span><span class="cal2-gs">${s.estado === "atrasado" ? "Falta: 1 post · em atraso" : "Falta: 1 post"}</span></small>
      <span class="cal2-gb"><button data-planejar="${idx}">+ Planejar</button><button data-pular="${idx}" title="Não haverá este espaço neste período">Pular</button></span></div>`;
  }

  function periodoVisivel() {
    const r = S.ref;
    if (S.f.view === "semana") { const a = segunda(r); return { ini: a, fim: somaDias(a, 6), rotulo: "esta semana" }; }
    return { ini: new Date(r.getFullYear(), r.getMonth(), 1), fim: new Date(r.getFullYear(), r.getMonth() + 1, 0), rotulo: "neste mês" };
  }

  function placar() {
    if (S.f.view === "kanban" || S.f.view === "lista" || S.f.view === "cobertura") return "";
    const p = periodoVisivel(), pi = iso(p.ini), pf = iso(p.fim);
    const doPeriodo = S.slots.filter((s) => s.data >= pi && s.data <= pf);
    if (!doPeriodo.length) return `<div class="cal2-placar vazio">Nenhum entregável semanal ou mensal com quantidade cadastrado${clienteAtivo() ? " para este cliente" : ""}. Cadastre em Perfil › Entregáveis (informe área ou canal e a quantidade).</div>`;
    const grupos = {};
    doPeriodo.forEach((s) => { const k = s.ent.id; (grupos[k] = grupos[k] || { ent: s.ent, total: 0, ok: 0, atras: 0 }); grupos[k].total++; if (s.estado === "coberto") grupos[k].ok++; if (s.estado === "atrasado") grupos[k].atras++; });
    const chips = Object.values(grupos).map((g) => {
      const cls = g.ok >= g.total ? "ok" : g.atras ? "atraso" : "parcial";
      const cli = multiCliente() ? `<span class="cal2-cli">${esc(iniciais(clienteInfo(g.ent.cliente).nome))}</span>` : "";
      return `<span class="cal2-pc ${cls}">${cli}${esc(rotuloEntregavel(g.ent))} <b>${g.ok}/${g.total}</b></span>`;
    }).join("");
    const faltam = doPeriodo.filter((s) => s.estado !== "coberto").length;
    return `<div class="cal2-placar"><span class="cal2-rl">Planejado ${p.rotulo}</span>${chips}${faltam ? `<button class="cal2-b2 pri" data-act="planejar-tudo">Planejar tudo que falta (${faltam})</button>` : '<span class="cal2-okmsg">Tudo coberto</span>'}</div>`;
  }

  function filtrosHtml() {
    const cli = clienteAtivo();
    const slugs = Object.keys(S.opts.clientes || {});
    const selCli = S.opts.clienteFixo ? "" : `<select class="cal2-sel" data-f="cliente"><option value="">Todos os clientes</option>${slugs.map((s) => `<option value="${esc(s)}"${S.f.cliente === s ? " selected" : ""}>${esc(clienteInfo(s).nome)}</option>`).join("")}</select>`;
    const escopo = S.itens.filter((i) => !cli || i.cliente === cli);
    const areasPresentes = [...new Set(escopo.map(areaDe).concat(entregaveisDoEscopo().map((e) => e.area)))];
    const chipsArea = areasPresentes.length > 1 ? `<div class="cal2-row"><span class="cal2-rl">Área</span>${areasPresentes.map((a) => { const ai = areaInfo(a); return `<button class="cal2-chip${S.f.off.area.includes(a) ? " off" : ""}" data-off="area" data-v="${esc(a)}"><span class="cal2-dot" style="background:${ai.cor}"></span>${esc(ai.nome)}</button>`; }).join("")}</div>` : "";
    const temSocial = escopo.some((i) => areaDe(i) === "social");
    const chipsFormato = temSocial ? `<div class="cal2-row"><span class="cal2-rl">Formato</span>${FORMATOS.map((f) => `<button class="cal2-chip${S.f.off.formato.includes(f.id) ? " off" : ""}" data-off="formato" data-v="${f.id}">${ICONES[f.id]}${f.nome}</button>`).join("")}</div>` : "";
    const linhas = cli ? linhasDoCliente(cli) : [];
    const chipsLinha = linhas.length ? `<div class="cal2-row"><span class="cal2-rl">Linha editorial</span>${linhas.map((l) => { const k = cli + "|" + l.nome; return `<button class="cal2-chip${S.f.off.linha.includes(k) ? " off" : ""}" data-off="linha" data-v="${esc(k)}"><span class="cal2-dot" style="background:${l.cor}"></span>${esc(l.nome)}</button>`; }).join("")}</div>` : "";
    return `<div class="cal2-row">
      ${selCli}
      <select class="cal2-sel" data-f="rede"><option value="">Todos os canais</option>${REDES.map((r) => `<option value="${r}"${S.f.rede === r ? " selected" : ""}>${REDE_NOME[r]}</option>`).join("")}</select>
      <select class="cal2-sel" data-f="tipo"><option value="">Todos os tipos</option>${TIPOS.map((t) => `<option value="${t.id}"${S.f.tipo === t.id ? " selected" : ""}>${t.nome}</option>`).join("")}</select>
      <select class="cal2-sel" data-f="status"><option value="">Todos os status</option><option value="_abertos"${S.f.status === "_abertos" ? " selected" : ""}>Em andamento (não concluídos)</option>${STATUS.map((s) => `<option value="${s.id}"${S.f.status === s.id ? " selected" : ""}>${s.nome}</option>`).join("")}</select>
      <input class="cal2-sel cal2-q" data-f="q" placeholder="Buscar título, linha, cliente..." value="${esc(S.f.q)}">
      ${filtrosAtivos() ? '<button class="cal2-link" data-act="limpar">Limpar filtros</button>' : ""}

    </div>${chipsArea}${chipsFormato}${chipsLinha}`;
  }

  function periodo() {
    const r = S.ref;
    if (S.f.view === "mes") return MESES[r.getMonth()] + " " + r.getFullYear();
    if (S.f.view === "semana") { const a = segunda(r), b = somaDias(a, 6); return `${a.getDate()} ${MESES[a.getMonth()].slice(0, 3).toLowerCase()} – ${b.getDate()} ${MESES[b.getMonth()].slice(0, 3).toLowerCase()} ${b.getFullYear()}`; }
    return "";
  }

  const celulaItens = (di, lista) => {
    const so = S.f.plan === "planejado";
    const reais = so ? [] : lista.filter((i) => i.data === di);
    const sl = S.f.plan === "off" ? [] : slotsDoDia(di).filter((s) => (so ? true : s.estado !== "coberto"));
    return { reais, sl };
  };

  function corpoMes(lista) {
    const r = S.ref, inicio = segunda(new Date(r.getFullYear(), r.getMonth(), 1)), hoje = hojeIso();
    let h = `<div class="cal2-month">${DOW.map((d) => `<div class="cal2-dow">${d}</div>`).join("")}`;
    for (let n = 0; n < 42; n++) {
      const d = somaDias(inicio, n), di = iso(d);
      if (n >= 35 && d.getMonth() !== r.getMonth()) break;
      const { reais, sl } = celulaItens(di, lista);
      const vis = reais.slice(0, 3), resto = reais.length - vis.length;
      h += `<div class="cal2-cell${d.getMonth() !== r.getMonth() ? " out" : ""}${di === hoje ? " today" : ""}" data-drop="data" data-v="${di}"><span class="cal2-dn">${d.getDate()}</span>${vis.map((i) => cartao(i, "compacto")).join("")}${resto > 0 ? `<button class="cal2-mais" data-dia="${di}">+${resto} mais</button>` : ""}${sl.map((s) => fantasma(s, S.slots.indexOf(s))).join("")}</div>`;
    }
    return h + "</div>" + semData(lista);
  }

  function corpoSemana(lista) {
    const a = segunda(S.ref), hoje = hojeIso();
    let h = '<div class="cal2-week">';
    for (let n = 0; n < 7; n++) {
      const d = somaDias(a, n), di = iso(d);
      const { reais, sl } = celulaItens(di, lista);
      h += `<div class="cal2-wcol${di === hoje ? " today" : ""}" data-drop="data" data-v="${di}"><div class="cal2-wh">${DOW[n]}<b>${d.getDate()}</b></div>${reais.map((i) => cartao(i)).join("")}${sl.map((s) => fantasma(s, S.slots.indexOf(s))).join("")}</div>`;
    }
    return h + "</div>" + semData(lista);
  }

  function semData(lista) {
    const sem = lista.filter((i) => !i.data);
    if (!sem.length || S.f.plan === "planejado") return "";
    return `<div class="cal2-sem" data-drop="data" data-v=""><div class="cal2-sem-h">Sem data (${sem.length}) <span>arraste para um dia do calendário (ou solte aqui para tirar a data)</span></div><div class="cal2-sem-b">${sem.map((i) => cartao(i, "compacto")).join("")}</div></div>`;
  }

  function corpoKanban(lista) {
    return `<div class="cal2-kanban">${STATUS.map((st) => {
      const col = lista.filter((i) => i.status === st.id).sort((a, b) => (a.data || "9").localeCompare(b.data || "9"));
      return `<div class="cal2-kcol" data-drop="status" data-v="${st.id}"><div class="cal2-kh"><span><i style="background:${STATUS_COR[st.id]}"></i>${esc(st.nome)}</span><span>${col.length}</span></div>${col.map((i) => cartao(i)).join("") || '<div class="cal2-vazio">—</div>'}</div>`;
    }).join("")}</div>`;
  }

  function corpoLista(lista) {
    const ord = lista.slice().sort((a, b) => (a.data || "9").localeCompare(b.data || "9"));
    if (!ord.length) return '<div class="cal2-vazio-g">Nenhum item com esses filtros.</div>';
    const multi = multiCliente();
    return `<div class="cal2-tw"><table class="cal2-tbl"><thead><tr><th>Data</th>${multi ? "<th>Cliente</th>" : ""}<th>Título</th><th>Área · Categoria</th><th>Linha</th><th>Canal</th><th>Status</th><th>Responsável</th></tr></thead><tbody>${ord.map((i) => `<tr data-id="${i.id}"><td class="mono">${dm(i.data)}</td>${multi ? `<td><span class="cal2-cli">${esc(iniciais(clienteInfo(i.cliente).nome))}</span> ${esc(clienteInfo(i.cliente).nome)}</td>` : ""}<td><b>${esc(i.titulo)}</b></td><td>${i.formato && ehFormatoSocial(i.formato) ? badgeFormato(i.formato) : badgeArea(i)}</td><td>${esc(i.linha || "—")}</td><td>${esc(REDE_NOME[i.rede] || "—")}</td><td><span class="cal2-pill" style="--c:${STATUS_COR[i.status]}">${esc(statusInfo(i.status).nome)}</span></td><td>${esc(i.responsavel || "—")}</td></tr>`).join("")}</tbody></table></div>`;
  }

  /* Cobertura: todos os clientes, esta semana e este mês */
  function corpoCobertura() {
    const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
    const wIni = segunda(hoje), wFim = somaDias(wIni, 6), mIni = new Date(hoje.getFullYear(), hoje.getMonth(), 1), mFim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0);
    const clienteSalvo = S.f.cliente; S.f.cliente = ""; /* cobertura olha todos os clientes */
    const sl = gerarSlots(wIni < mIni ? wIni : mIni, wFim > mFim ? wFim : mFim);
    S.f.cliente = clienteSalvo;
    const semana = sl.filter((s) => s.ent.freq === "semanal" && s.chave === iso(wIni));
    const mes = sl.filter((s) => s.ent.freq === "mensal" && s.chave === iso(mIni));
    const slugs = [...new Set(sl.map((s) => s.ent.cliente))];
    if (!slugs.length) return '<div class="cal2-vazio-g">Nenhum cliente tem entregável semanal ou mensal com quantidade cadastrado. Cadastre em Perfil › Entregáveis de cada cliente (informe área ou canal e a quantidade).</div>';
    const grupo = (lista) => { const g = {}; lista.forEach((s) => { const k = s.ent.id; (g[k] = g[k] || { ent: s.ent, total: 0, ok: 0, atras: 0 }); g[k].total++; if (s.estado === "coberto") g[k].ok++; if (s.estado === "atrasado") g[k].atras++; }); return Object.values(g); };
    const chips = (lista) => grupo(lista).map((g) => `<span class="cal2-pc ${g.ok >= g.total ? "ok" : g.atras ? "atraso" : "parcial"}">${esc(rotuloEntregavel(g.ent))} <b>${g.ok}/${g.total}</b></span>`).join("") || '<span class="cal2-vazio">—</span>';
    const falta = (c) => semana.concat(mes).filter((s) => s.ent.cliente === c && s.estado !== "coberto").length;
    const linhas = slugs.sort((a, b) => falta(b) - falta(a)).map((c) => `<tr><td><span class="cal2-cli">${esc(iniciais(clienteInfo(c).nome))}</span> <b>${esc(clienteInfo(c).nome)}</b></td><td>${chips(semana.filter((s) => s.ent.cliente === c))}</td><td>${chips(mes.filter((s) => s.ent.cliente === c))}</td><td>${falta(c) ? `<span class="cal2-gs">${falta(c)} em aberto</span>` : '<span class="cal2-okmsg">Em dia</span>'}</td><td><button class="cal2-b2" data-ver="${esc(c)}">Ver calendário</button></td></tr>`).join("");
    return `<div class="cal2-tw"><table class="cal2-tbl"><thead><tr><th>Cliente</th><th>Esta semana (${dm(iso(wIni))} a ${dm(iso(wFim))})</th><th>Este mês (${MESES[hoje.getMonth()]})</th><th>Situação</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>`;
  }

  function render() {
    if (!S.root) return;
    const lista = visiveis();
    const p0 = S.f.view === "mes" || S.f.view === "semana" || S.f.view === "cobertura";
    if (p0 && S.f.view !== "cobertura") {
      const de = S.f.view === "mes" ? segunda(new Date(S.ref.getFullYear(), S.ref.getMonth(), 1)) : segunda(S.ref);
      const ate = S.f.view === "mes" ? somaDias(de, 41) : somaDias(de, 6);
      S.slots = gerarSlots(de, ate);
    } else S.slots = [];
    const viewsDef = [["mes", "Mensal"], ["semana", "Semanal"], ["kanban", "Kanban"], ["lista", "Lista"]];
    if (!S.opts.clienteFixo) viewsDef.push(["cobertura", "Cobertura"]);
    const views = viewsDef.map(([v, n]) => `<button class="${S.f.view === v ? "on" : ""}" data-view="${v}">${n}</button>`).join("");
    const planOpts = [["off", "Real"], ["sobrepor", "Sobrepor planejado"], ["planejado", "Só planejado"]];
    const planSeg = S.f.view === "mes" || S.f.view === "semana" ? `<div class="cal2-seg" title="Planejado = espaços esperados pelos entregáveis do contrato">${planOpts.map(([v, n]) => `<button data-plan="${v}" class="${S.f.plan === v ? "on" : ""}">${n}</button>`).join("")}</div>` : "";
    const nav = S.f.view === "mes" || S.f.view === "semana"
      ? `<div class="cal2-nav"><button data-nav="-1" aria-label="Anterior">←</button><button data-nav="0">Hoje</button><span class="cal2-per">${periodo()}</span><button data-nav="1" aria-label="Próximo">→</button></div>`
      : (S.f.view === "cobertura" ? '<div class="cal2-nav"><span class="cal2-per">Cobertura dos entregáveis</span></div>' : `<div class="cal2-nav"><span class="cal2-per">${lista.length} ${lista.length === 1 ? "item" : "itens"}${filtrosAtivos() ? " (filtrado)" : ""}</span></div>`);
    let corpo;
    if (S.carregando) corpo = '<div class="cal2-vazio-g">Carregando...</div>';
    else if (S.erro) corpo = `<div class="cal2-vazio-g" style="color:var(--red);">Erro ao carregar: ${esc(S.erro)}</div>`;
    else if (S.f.view === "mes") corpo = corpoMes(lista);
    else if (S.f.view === "semana") corpo = corpoSemana(lista);
    else if (S.f.view === "kanban") corpo = corpoKanban(lista);
    else if (S.f.view === "cobertura") corpo = corpoCobertura();
    else corpo = corpoLista(lista);
    const vazio = !S.carregando && !S.erro && !S.itens.length && S.f.view !== "cobertura" ? '<div class="cal2-vazio-g">Nenhum item ainda. Use <b>+ Novo item</b> para começar.</div>' : "";
    const foco = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.f === "q";
    const pos = foco ? document.activeElement.selectionStart : 0;
    const filtros = S.f.view === "cobertura" ? "" : filtrosHtml();
    S.root.innerHTML = `<div class="cal2"><div class="cal2-top"><div class="cal2-seg cal2-views">${views}</div>${nav}${planSeg}<button class="cal2-b2" data-act="rotinas">Rotinas</button><button class="cal2-novo" data-act="novo">+ Novo item</button></div>${filtros}${placar()}${vazio}${corpo}<div class="cal2-dica">Arraste uma peça para outro dia (mensal e semanal) ou outra coluna (kanban): a mudança é salva. Em "Sobrepor planejado", os espaços tracejados mostram o que o contrato prevê e ainda não tem item; cada espaço vale para a semana inteira.</div></div>`;
    if (foco) { const q = S.root.querySelector(".cal2-q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }
  }

  /* ---------- eventos (delegação) ---------- */
  function ligar() {
    const root = S.root;
    root.addEventListener("click", (e) => {
      const t = e.target;
      const chk = t.closest("[data-chk]"); if (chk) { e.stopPropagation(); const it = S.itens.find((x) => String(x.id) === chk.dataset.chk); if (it) mover(it.id, "status", it.status === "finalizado" ? "planejado" : "finalizado"); return; }
      const v = t.closest("[data-view]"); if (v) { S.f.view = v.dataset.view; salvarFiltros(); render(); return; }
      const pl = t.closest("[data-plan]"); if (pl) { S.f.plan = pl.dataset.plan; salvarFiltros(); render(); return; }
      const ver = t.closest("[data-ver]"); if (ver) { S.f.cliente = ver.dataset.ver; S.f.view = "semana"; S.f.plan = "sobrepor"; S.ref = new Date(); salvarFiltros(); render(); return; }
      const nv = t.closest("[data-nav]");
      if (nv) { const n = +nv.dataset.nav; if (n === 0) S.ref = new Date(); else S.ref = S.f.view === "mes" ? new Date(S.ref.getFullYear(), S.ref.getMonth() + n, 1) : somaDias(S.ref, 7 * n); render(); return; }
      const off = t.closest("[data-off]");
      if (off) { const arr = S.f.off[off.dataset.off], val = off.dataset.v, i = arr.indexOf(val); if (i >= 0) arr.splice(i, 1); else arr.push(val); salvarFiltros(); render(); return; }
      const co = t.closest("[data-cor]"); if (co) { S.f.cor = co.dataset.cor; salvarFiltros(); render(); return; }
      const mais = t.closest("[data-dia]"); if (mais) { S.ref = parse(mais.dataset.dia); S.f.view = "semana"; salvarFiltros(); render(); return; }
      const pj = t.closest("[data-planejar]"); if (pj) { planejarSlot(S.slots[+pj.dataset.planejar]); return; }
      const pu = t.closest("[data-pular]"); if (pu) { pularSlot(S.slots[+pu.dataset.pular]); return; }
      const act = t.closest("[data-act]");
      if (act) {
        const a = act.dataset.act;
        if (a === "limpar") { S.f = Object.assign(S.f, { cliente: "", rede: "", tipo: "", status: "", q: "", off: { formato: [], linha: [], area: [] } }); salvarFiltros(); render(); }
        else if (a === "novo") editar(null);
        else if (a === "rotinas") rotinasDlg();
        else if (a === "planejar-tudo") planejarTudo();
        return;
      }
      const card = t.closest("[data-id]"); if (card) abrir(card.dataset.id);
    });
    root.addEventListener("change", (e) => { const f = e.target.dataset && e.target.dataset.f; if (!f) return; S.f[f] = e.target.value; if (f === "cliente") S.f.off.linha = []; salvarFiltros(); render(); });
    root.addEventListener("input", (e) => { if (e.target.dataset && e.target.dataset.f === "q") { S.f.q = e.target.value; salvarFiltros(); render(); } });
    root.addEventListener("dragstart", (e) => { const g = e.target.closest && e.target.closest(".cal2-ghost[data-slot]"); if (g) { S.dragSlot = +g.dataset.slot; S.dragId = "slot"; e.dataTransfer.setData("text/plain", "slot"); e.dataTransfer.effectAllowed = "move"; return; } const c = e.target.closest && e.target.closest(".cal2-post"); if (!c) return; S.dragId = c.dataset.id; e.dataTransfer.setData("text/plain", c.dataset.id); e.dataTransfer.effectAllowed = "move"; c.classList.add("drag"); });
    root.addEventListener("dragend", (e) => { S.dragId = null; const c = e.target.closest && e.target.closest(".cal2-post"); if (c) c.classList.remove("drag"); root.querySelectorAll(".drop").forEach((x) => x.classList.remove("drop")); });
    root.addEventListener("dragover", (e) => { const z = e.target.closest && e.target.closest("[data-drop]"); if (z && S.dragId) { e.preventDefault(); z.classList.add("drop"); } });
    root.addEventListener("dragleave", (e) => { const z = e.target.closest && e.target.closest("[data-drop]"); if (z && !z.contains(e.relatedTarget)) z.classList.remove("drop"); });
    root.addEventListener("drop", (e) => { const z = e.target.closest && e.target.closest("[data-drop]"); if (!z || !S.dragId) return; e.preventDefault(); z.classList.remove("drop"); const id = S.dragId; S.dragId = null;
      if (id === "slot") { const s = S.slots[S.dragSlot], v = z.dataset.v; S.dragSlot = null; if (!s || z.dataset.drop !== "data" || !v) return; if (v < s.ini || v > s.fim) { toast("Este espaço vale para " + dm(s.ini) + " a " + dm(s.fim) + ". Solte dentro desse período.", true); return; } guardarPos(s.pid, v); render(); return; }
      mover(id, z.dataset.drop, z.dataset.v); });
  }

  /* ---------- planejar espaço / pular / planejar tudo ---------- */
  function corpoDoSlot(s) {
    const e = s.ent, tipo = TIPO_DA_AREA[e.area] || "tarefa";
    return { cliente: e.cliente, tipo, area: e.area, formato: idDaCategoria(e.area, e.categoria), rede: e.canal || null, titulo: `${rotuloEntregavel(e)}${e.descricao ? ": " + e.descricao : ""}`.slice(0, 140), status: "planejado", prioridade: "media", data: s.data };
  }
  function planejarSlot(s) {
    if (!s) return;
    const c = corpoDoSlot(s);
    editar(null, { cliente: c.cliente, tipo: c.tipo, area: c.area, formato: c.formato || "", rede: c.rede || "", titulo: c.titulo, data: c.data, status: "planejado" });
  }
  async function pularSlot(s) {
    if (!s) return;
    try {
      await inserir("plano_excecoes", [{ cliente: s.ent.cliente, entregavel_id: s.ent.id, periodo: s.chave }], { query: "on_conflict=cliente,entregavel_id,periodo", prefer: "resolution=ignore-duplicates,return=minimal" });
      toast("Espaço pulado neste período"); carregar(true);
    } catch (e) { toast(erroColuna(e.message) ? AVISO_SQL : "Erro: " + String(e.message).slice(0, 80), true); }
  }
  function planejarTudo() {
    const p = periodoVisivel(), pi = iso(p.ini), pf = iso(p.fim);
    const abertos = S.slots.filter((s) => s.data >= pi && s.data <= pf && s.estado !== "coberto");
    if (!abertos.length) return;
    const box = dlg(`<div class="cal2-box"><h3>Planejar tudo que falta</h3><p class="cal2-res">Vou criar ${abertos.length} item(ns) com status Ideia/Backlog nos dias previstos, ${p.rotulo}. Você ajusta título, formato e data depois, arrastando.</p>
      <div class="cal2-lst">${abertos.map((s) => `<div>${dm(s.data)} · ${esc(clienteInfo(s.ent.cliente).nome)} · ${esc(rotuloEntregavel(s.ent))}</div>`).join("")}</div>
      <div class="cal2-btns"><span class="cal2-msg" id="pt-msg"></span><button class="cal2-b2" data-x="cancelar">Cancelar</button><button class="cal2-b2 pri" data-x="criar">Criar ${abertos.length}</button></div></div>`);
    box.addEventListener("click", async (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "cancelar") { box.remove(); return; }
      try { await inserir("itens_trabalho", abertos.map(corpoDoSlot)); box.remove(); toast(`${abertos.length} item(ns) criados`); carregar(true); }
      catch (err) { box.querySelector("#pt-msg").textContent = erroColuna(err.message) ? AVISO_SQL : "Erro: " + String(err.message).slice(0, 100); }
    });
  }

  /* ---------- toast e diálogos ---------- */
  function toast(msg, erro) {
    const t = document.createElement("div"); t.className = "cal2-toast" + (erro ? " erro" : ""); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 3600);
  }
  function fecharDlg() { document.querySelectorAll(".cal2-dlg").forEach((d) => d.remove()); }
  function dlg(html) {
    fecharDlg();
    const box = document.createElement("div"); box.className = "cal2-dlg";
    box.onclick = (e) => { if (e.target === box) box.remove(); };
    box.innerHTML = html; document.body.appendChild(box); return box;
  }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") fecharDlg(); });

  function abrir(id) {
    const i = S.itens.find((x) => String(x.id) === String(id)); if (!i) return;
    const st = statusInfo(i.status), cli = clienteInfo(i.cliente), ar = areaInfo(areaDe(i));
    const dt = i.data ? parse(i.data).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "Sem data";
    const linkAprov = ["planejado", "producao", "revisao_interna", "ajustes", "aguardando_aprovacao", "aprovacao_cliente", "atrasado"].includes(i.status) ? `<button class="cal2-b2" data-x="aprov">🔗 Copiar link de aprovação</button>` : "";
    /* revisão do cliente por card: aprovado (verde) ou com comentário (texto visível) */
    const cardsRev = i.aprovacaoCards || [];
    const aprovadosRev = cardsRev.filter((x) => x.aprovado).length;
    const revisaoHtml = cardsRev.length ? `<div class="cal2-sec"><small>Revisão do cliente · ${aprovadosRev}/${cardsRev.length} aprovados</small><ul class="cal2-rev">${cardsRev.map((c) => {
      const rot = esc(c.rotulo || ("Card " + (c.indice + 1)));
      if (c.aprovado) return `<li class="ok"><span class="cal2-rev-ico">✓</span><b>${rot}</b><span class="cm">aprovado</span></li>`;
      const cm = (c.comentario || "").trim();
      return `<li class="ajuste"><span class="cal2-rev-ico">✎</span><b>${rot}</b><span>Ajuste pedido${cm ? ": " + esc(cm) : ""}</span></li>`;
    }).join("")}</ul></div>` : "";
    const box = dlg(`<div class="cal2-box">
      <div class="cal2-tags"><span class="cal2-cli">${esc(iniciais(cli.nome))}</span><span>${esc(cli.nome)}</span><span class="cal2-tag">${esc(ar.nome)}${categoriaNome(i) ? " · " + esc(categoriaNome(i)) : ""}</span>${i.linha ? `<span class="cal2-tag">${esc(i.linha)}</span>` : ""}${i.formato && ehFormatoSocial(i.formato) ? badgeFormato(i.formato) : ""}<span class="cal2-pill" style="--c:${STATUS_COR[i.status]}">${esc(st.nome)}</span></div>
      <h3>${esc(i.titulo)}</h3>
      ${i.resumo ? `<p class="cal2-res">${esc(i.resumo)}</p>` : ""}
      ${revisaoHtml}
      ${i.objetivo ? `<div class="cal2-sec"><small>Objetivo</small><p>${esc(i.objetivo)}</p></div>` : ""}
      ${i.pontos.length ? `<div class="cal2-sec"><small>Pontos-chave</small><ul>${i.pontos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      <dl><dt>Data</dt><dd>${esc(dt)}</dd><dt>Canal</dt><dd>${esc(REDE_NOME[i.rede] || "—")}</dd><dt>Tipo</dt><dd>${esc((TIPOS.find((t) => t.id === i.tipo) || {}).nome || i.tipo)}</dd>${i.responsavel ? `<dt>Responsável</dt><dd>${esc(i.responsavel)}</dd>` : ""}${i.origemId && i.origemId.startsWith("rotina:") ? "<dt>Origem</dt><dd>Gerada por uma rotina</dd>" : ""}${i.nota ? `<dt>Nota</dt><dd>${esc(i.nota)}</dd>` : ""}</dl>
      ${i.imagens.length ? `<div class="cal2-sec"><small>Imagens de referência (${i.imagens.length})</small><div class="cal2-gal">${i.imagens.map((x, n) => `<a href="${esc(x.src)}" target="_blank" rel="noopener" title="${esc(x.leg || "")}"><img src="${esc(x.src)}" alt="${esc(x.leg || "")}" loading="lazy"><span>${n + 1}${x.leg ? " · " + esc(x.leg) : ""}</span></a>`).join("")}</div></div>` : ""}
      ${i.linkOriginal || i.linkRef ? `<div class="cal2-sec"><small>Links</small><div class="cal2-links">${i.linkOriginal ? `<a href="${esc(i.linkOriginal)}" target="_blank" rel="noopener">Abrir post original ↗</a>` : ""}${i.linkRef ? `<a href="${esc(i.linkRef)}" target="_blank" rel="noopener">Link de referência ↗</a>` : ""}</div></div>` : ""}
      ${i.textoBase ? `<details class="cal2-base"><summary>Texto-base</summary><div>${esc(i.textoBase).replace(/\n/g, "<br>")}</div><button class="cal2-b2" data-x="copiar">Copiar texto</button></details>` : ""}
      <div class="cal2-btns">${linkAprov}<button class="cal2-b2" data-x="editar">Editar</button><button class="cal2-b2 perigo" data-x="excluir">Excluir</button><button class="cal2-b2 pri" data-x="fechar">Fechar</button></div></div>`);
    box.addEventListener("click", (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "fechar") box.remove();
      else if (x.dataset.x === "editar") editar(i.id);
      else if (x.dataset.x === "excluir") confirmarExcluir(i.id);
      else if (x.dataset.x === "copiar") { navigator.clipboard.writeText(i.textoBase).then(() => toast("Texto copiado"), () => toast("Não consegui copiar", true)); }
      else if (x.dataset.x === "aprov") {
        x.disabled = true;
        (async () => {
          try {
            const h = S.opts.headers();
            const r = await fetch("/api/gerar-link-aprovacao", { method: "POST", headers: Object.assign({}, h, { "Content-Type": "application/json" }), body: JSON.stringify({ id: i.id }) });
            const d = await r.json();
            if (!r.ok || !d.ok) throw new Error(d.error || "Falha ao gerar o link");
            await navigator.clipboard.writeText(d.url);
            toast("Link copiado (válido por 7 dias). Mande para o cliente.");
          } catch (err) {
            toast("Não consegui gerar o link: " + String(err.message || err).slice(0, 90), true);
          }
          if (x.isConnected) x.disabled = false;
        })();
      }
    });
  }

  // Confirmação de exclusão (Fase 6): a confirmação abre por cima do
  // detalhe sem fechá-lo — cancelar volta ao detalhe; confirmar exclui
  // do Supabase, fecha tudo e recarrega a lista. Nada é excluído sem
  // a confirmação explícita.
  function confirmarExcluir(id) {
    const i = S.itens.find((x) => String(x.id) === String(id)); if (!i) return;
    const overlay = document.createElement("div"); overlay.className = "cal2-dlg";
    overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
    overlay.innerHTML = `<div class="cal2-box"><h3>Excluir este item?</h3><p class="cal2-res">“${esc(i.titulo)}” será removido do calendário. Esta ação não pode ser desfeita.</p><div class="cal2-btns"><button class="cal2-b2" data-x="cancelar">Cancelar</button><button class="cal2-b2 preto" data-x="confirmar">Excluir definitivamente</button></div></div>`;
    document.body.appendChild(overlay);
    overlay.addEventListener("click", async (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "cancelar") { overlay.remove(); return; }
      if (x.dataset.x === "confirmar") {
        x.disabled = true;
        try {
          const r = await fetch(`${S.opts.supabaseUrl}/rest/v1/itens_trabalho?id=eq.${encodeURIComponent(id)}`, { method: "DELETE", headers: S.opts.headers() });
          if (!r.ok) throw new Error(await r.text());
          overlay.remove(); fecharDlg(); toast("Item excluído");
          await carregar(true);
        } catch (err) { toast("Não consegui excluir: " + String(err.message || err).slice(0, 90), true); x.disabled = false; }
      }
    });
  }

  function editar(id, prefill) {
    const i = id ? S.itens.find((x) => String(x.id) === String(id)) : null;
    const slugs = Object.keys(S.opts.clientes || {});
    const base = i || Object.assign({ cliente: S.opts.clienteFixo || clienteAtivo() || slugs[0] || "", tipo: "post", titulo: "", resumo: "", objetivo: "", pontos: [], nota: "", linkRef: "", linkOriginal: "", textoBase: "", imagens: [], formato: "", rede: "instagram", area: "social", linha: "", status: "planejado", data: "", responsavel: "", prioridade: "media" }, prefill || {});
    const areaAtual = i ? areaDe(i) : (base.area || "social");
    const opt = (arr, sel, vazio) => (vazio ? `<option value="">${vazio}</option>` : "") + arr.map((o) => `<option value="${esc(o.id || o)}"${(o.id || o) === sel ? " selected" : ""}>${esc(o.nome || REDE_NOME[o] || o)}</option>`).join("");
    const linhasExistentes = linhasDoCliente(base.cliente).map((l) => `<option value="${esc(l.nome)}">`).join("");
    const catList = (a) => categoriasDaArea(a).map((c) => `<option value="${esc(c)}">`).join("");
    const catValor = i ? categoriaNome(i) : (base.formato ? (FORMATOS.find((f) => f.id === base.formato) || { nome: base.formato }).nome : "");
    const box = dlg(`<div class="cal2-box cal2-form"><h3>${i ? "Editar item" : "Novo item"}</h3>
      <div class="cal2-g2">
        <label>Cliente<select id="cf-cliente"${S.opts.clienteFixo || i ? " disabled" : ""}>${slugs.map((s) => `<option value="${esc(s)}"${s === base.cliente ? " selected" : ""}>${esc(clienteInfo(s).nome)}</option>`).join("")}</select></label>
        <label>Área<select id="cf-area">${opt(AREAS.map((a) => ({ id: a.id, nome: a.nome })).concat([{ id: "geral", nome: "Geral" }]), areaAtual)}</select></label>
        <label class="full">Título<input id="cf-titulo" value="${esc(base.titulo)}" placeholder="ex: Otimizar campanhas de conversão"></label>
        <label>Categoria<input id="cf-cat" list="cf-cats" value="${esc(catValor)}" placeholder="escolha ou digite uma nova"><datalist id="cf-cats">${catList(areaAtual)}</datalist></label>
        <label>Tipo<select id="cf-tipo">${opt(TIPOS, base.tipo)}</select></label>
        <label>Canal<select id="cf-rede">${opt(REDES, base.rede, "—")}</select></label>
        <label>Status<select id="cf-status">${opt(STATUS.filter((s) => s.id !== "atrasado").map((s) => ({ id: s.id, nome: s.nome })), base.st0 || base.status)}</select></label>
        <label>Data<input id="cf-data" type="date" value="${esc(base.data)}"></label>
        <label>Responsável<input id="cf-resp" value="${esc(base.responsavel)}"></label>
        <label class="full">Linha editorial (opcional)<input id="cf-linha" list="cf-linhas" value="${esc(base.linha)}" placeholder="ex: L2 · Mito ou Realidade?"><datalist id="cf-linhas">${linhasExistentes}</datalist></label>
        <label class="full">Resumo<textarea id="cf-resumo" rows="2">${esc(base.resumo)}</textarea></label>
        <label class="full">Objetivo<textarea id="cf-objetivo" rows="2">${esc(base.objetivo)}</textarea></label>
        <label class="full">Pontos-chave (um por linha)<textarea id="cf-pontos" rows="3">${esc(base.pontos.join("\n"))}</textarea></label>
        <label class="full">Nota<textarea id="cf-nota" rows="2">${esc(base.nota)}</textarea></label>
        <label>Link de referência<input id="cf-linkref" value="${esc(base.linkRef)}" placeholder="https://..."></label>
        <label>Post original (refação)<input id="cf-linkorig" value="${esc(base.linkOriginal)}" placeholder="https://..."></label>
        <label class="full">Texto-base<textarea id="cf-base" rows="3">${esc(base.textoBase)}</textarea></label>
        <label class="full">Imagens (uma URL por linha; opcional "url | legenda")<textarea id="cf-imgs" rows="2">${esc(base.imagens.map((x) => x.src + (x.leg ? " | " + x.leg : "")).join("\n"))}</textarea></label>
      </div>
      <div class="cal2-btns"><span id="cf-msg" class="cal2-msg"></span><button class="cal2-b2" data-x="cancelar">Cancelar</button><button class="cal2-b2 pri" data-x="salvar">Salvar</button></div></div>`);
    const cliSel = box.querySelector("#cf-cliente"), areaSel = box.querySelector("#cf-area");
    cliSel.addEventListener("change", () => { box.querySelector("#cf-linhas").innerHTML = linhasDoCliente(cliSel.value).map((l) => `<option value="${esc(l.nome)}">`).join(""); });
    areaSel.addEventListener("change", () => {
      box.querySelector("#cf-cats").innerHTML = catList(areaSel.value);
      if (!i) box.querySelector("#cf-tipo").value = TIPO_DA_AREA[areaSel.value] || "tarefa";
    });
    box.addEventListener("click", async (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "cancelar") { box.remove(); return; }
      if (x.dataset.x !== "salvar") return;
      const v = (n) => box.querySelector("#cf-" + n).value.trim();
      const titulo = v("titulo"); if (!titulo) { box.querySelector("#cf-msg").textContent = "Informe o título."; return; }
      const area = areaSel.value;
      const corpo = {
        tipo: v("tipo"), titulo, area, formato: idDaCategoria(area, v("cat")), rede: v("rede") || null, linha: v("linha") || null, status: v("status"), data: v("data") || null,
        responsavel: v("resp") || null, descricao: v("resumo") || null, objetivo: v("objetivo") || null, nota: v("nota") || null,
        pontos: v("pontos").split("\n").map((s) => s.trim()).filter(Boolean), link_ref: v("linkref") || null, link_original: v("linkorig") || null,
        texto_base: box.querySelector("#cf-base").value.trim() || null,
        imagens: v("imgs").split("\n").map((s) => s.trim()).filter(Boolean).map((s) => { const [src, leg] = s.split("|").map((p) => p.trim()); return leg ? { src, leg } : { src }; }),
      };
      try {
        if (i) await patch(i.id, corpo);
        else { corpo.cliente = cliSel.value; corpo.prioridade = "media"; await inserir("itens_trabalho", corpo); }
        box.remove(); toast(i ? "Item atualizado" : "Item criado"); carregar(true);
      } catch (err) { box.querySelector("#cf-msg").textContent = erroColuna(err.message) ? AVISO_SQL : "Erro: " + String(err.message || err).slice(0, 120); }
    });
  }

  /* ---------- rotinas (tarefas recorrentes) ---------- */
  function descreveRotina(r) {
    if (r.frequencia === "diaria") return "todo dia útil";
    if (r.frequencia === "semanal") return (r.dias_semana || []).map((d) => DOW_LONGO[d - 1]).join(", ");
    return `todo dia ${r.dia_mes || 1}`;
  }
  function rotinasDlg() {
    const slugs = Object.keys(S.opts.clientes || {});
    const lista = S.rotinas.filter((r) => !S.opts.clienteFixo || r.cliente === S.opts.clienteFixo);
    const box = dlg(`<div class="cal2-box cal2-form"><h3>Rotinas</h3>
      <p class="cal2-res">Tarefa que se repete. O calendário cria sozinho os itens dos próximos 14 dias, cada um com a sua marcação de feito.</p>
      ${S.rotinasOk ? "" : `<div class="cal2-msg" style="margin-bottom:10px;">${AVISO_SQL}</div>`}
      <div class="cal2-lst">${lista.length ? lista.map((r) => `<div>${esc(clienteInfo(r.cliente).nome)} · <b>${esc(r.titulo)}</b> · ${esc(areaInfo(r.area).nome)}${r.categoria ? " · " + esc(r.categoria) : ""} · ${esc(descreveRotina(r))} <button class="cal2-link" data-desativar="${r.id}">desativar</button></div>`).join("") : "<div>Nenhuma rotina ativa.</div>"}</div>
      <h3 style="font-size:14px;margin-top:18px;">Nova rotina</h3>
      <div class="cal2-g2">
        <label>Cliente<select id="rt-cliente"${S.opts.clienteFixo ? " disabled" : ""}>${slugs.map((s) => `<option value="${esc(s)}"${s === (S.opts.clienteFixo || clienteAtivo()) ? " selected" : ""}>${esc(clienteInfo(s).nome)}</option>`).join("")}</select></label>
        <label>Área<select id="rt-area">${AREAS.map((a) => `<option value="${a.id}">${esc(a.nome)}</option>`).join("")}</select></label>
        <label class="full">Título<input id="rt-titulo" placeholder="ex: Revisar campanhas Meta Ads"></label>
        <label>Categoria<input id="rt-cat" list="rt-cats" placeholder="ex: Otimização"><datalist id="rt-cats">${categoriasDaArea(AREAS[0].id).map((c) => `<option value="${esc(c)}">`).join("")}</datalist></label>
        <label>Responsável<input id="rt-resp"></label>
        <label>Repete<select id="rt-freq"><option value="diaria">Todo dia útil</option><option value="semanal" selected>Dias da semana</option><option value="mensal">Uma vez por mês</option></select></label>
        <label id="rt-dm-wrap" style="display:none;">Dia do mês<input id="rt-dm" type="number" min="1" max="28" value="5"></label>
        <div class="full" id="rt-dias-wrap"><span class="cal2-rl">Dias</span><div class="cal2-dias">${DOW.slice(0, 5).map((d, n) => `<label class="cal2-dia"><input type="checkbox" value="${n + 1}"${n === 0 || n === 2 || n === 4 ? " checked" : ""}>${d}</label>`).join("")}</div></div>
      </div>
      <div class="cal2-btns"><span id="rt-msg" class="cal2-msg"></span><button class="cal2-b2" data-x="fechar">Fechar</button><button class="cal2-b2 pri" data-x="salvar">Criar rotina</button></div></div>`);
    const freq = box.querySelector("#rt-freq");
    const ajusta = () => { box.querySelector("#rt-dias-wrap").style.display = freq.value === "semanal" ? "" : "none"; box.querySelector("#rt-dm-wrap").style.display = freq.value === "mensal" ? "" : "none"; };
    freq.addEventListener("change", ajusta); ajusta();
    box.querySelector("#rt-area").addEventListener("change", (e) => { box.querySelector("#rt-cats").innerHTML = categoriasDaArea(e.target.value).map((c) => `<option value="${esc(c)}">`).join(""); });
    box.addEventListener("click", async (e) => {
      const des = e.target.closest("[data-desativar]");
      if (des) { try { const r = await fetch(`${S.opts.supabaseUrl}/rest/v1/rotinas?id=eq.${des.dataset.desativar}`, { method: "PATCH", headers: Object.assign({}, S.opts.headers(), { Prefer: "return=minimal" }), body: JSON.stringify({ ativo: false }) }); if (!r.ok) throw new Error(await r.text()); box.remove(); toast("Rotina desativada (os itens já criados continuam)"); carregar(true); } catch (err) { toast("Erro: " + String(err.message).slice(0, 80), true); } return; }
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "fechar") { box.remove(); return; }
      const v = (n) => box.querySelector("#rt-" + n).value.trim();
      if (!v("titulo")) { box.querySelector("#rt-msg").textContent = "Informe o título."; return; }
      const dias = [...box.querySelectorAll(".cal2-dias input:checked")].map((c) => +c.value);
      if (v("freq") === "semanal" && !dias.length) { box.querySelector("#rt-msg").textContent = "Marque ao menos um dia."; return; }
      const corpo = { cliente: v("cliente"), area: v("area"), categoria: v("cat") || null, titulo: v("titulo"), responsavel: v("resp") || null, frequencia: v("freq"), dias_semana: v("freq") === "semanal" ? dias : null, dia_mes: v("freq") === "mensal" ? +v("dm") || 1 : null, ativo: true, inicio: hojeIso() };
      try { await inserir("rotinas", corpo); box.remove(); toast("Rotina criada"); await carregar(true); gerarRotinas(); }
      catch (err) { box.querySelector("#rt-msg").textContent = erroColuna(err.message) ? AVISO_SQL : "Erro: " + String(err.message).slice(0, 100); }
    });
  }

  /* ---------- estilo (injetado uma vez) ---------- */
  function injetarCss() {
    if (document.getElementById("cal2-css")) return;
    const s = document.createElement("style"); s.id = "cal2-css";
    s.textContent = `
:root{--c-bg:#ffffff;--c-bg2:#fffaf0;--c-cream:#faf2e2;--c-ink:#17130c;--c-muted:#6f675a;--c-faint:#a29885;--c-line:#17130c;--c-line-soft:#e9ddc6;--c-accent:#ff5c00;--c-accent-soft:#ffe9d6;--c-ok:#1c7c43;--c-ok-soft:#e2f2e6;--c-warn:#b45f06;--c-warn-soft:#fdeed3;--c-bad:#cf2e1f;--c-bad-soft:#fbe7e3;--c-sh:3px 3px 0 #17130c;--c-sh-sm:2px 2px 0 #17130c}
.cal2 button{font-family:inherit;cursor:pointer}
.cal2-top{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px}
.cal2-seg{display:flex;gap:8px}
.cal2-seg button{border:2px solid var(--c-line);background:var(--c-bg);color:var(--c-ink);font-size:11.5px;font-weight:700;padding:6px 12px;border-radius:8px}
.cal2-seg button.on{background:var(--c-accent);color:var(--c-ink);box-shadow:var(--c-sh-sm)}
.cal2-nav{display:flex;align-items:center;gap:6px}
.cal2-nav button{height:30px;min-width:30px;padding:0 9px;border-radius:8px;border:2px solid var(--c-line);background:var(--c-bg);color:var(--c-ink);font-size:12px;font-weight:700}
.cal2-nav button:hover{box-shadow:var(--c-sh-sm)}
.cal2-per{font-size:14px;font-weight:800;min-width:150px;text-align:center;text-transform:capitalize}
.cal2-novo{background:var(--c-accent);color:var(--c-ink);border:2px solid var(--c-line);border-radius:8px;padding:8px 14px;font-size:12.5px;font-weight:700;box-shadow:var(--c-sh-sm)}
.cal2-top .cal2-b2{margin-left:auto}
.cal2-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:9px}
.cal2-rl{font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--c-faint);margin-right:2px}
.cal2-sel{background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:7px 10px;color:var(--c-ink);font-family:inherit;font-size:12px;max-width:190px}
.cal2-q{min-width:200px;max-width:260px}
.cal2-sel:focus{outline:none;border-color:var(--c-ink)}
.cal2-chip{display:inline-flex;align-items:center;gap:6px;background:var(--c-bg);border:2px solid var(--c-line);color:var(--c-ink);font-size:11.5px;font-weight:600;padding:5px 11px;border-radius:8px}
.cal2-chip svg{width:13px;height:13px}
.cal2-chip.off{opacity:.38;text-decoration:line-through}
.cal2-dot{width:9px;height:9px;border-radius:50%;flex:none}
.cal2-link{background:none;border:none;color:var(--c-ink);font-size:12px;font-weight:700;text-decoration:underline}
.cal2-placar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:9px 12px;margin-bottom:12px;box-shadow:var(--c-sh)}
.cal2-placar.vazio{color:var(--c-muted);font-size:12px}
.cal2-pc{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;padding:4px 10px;border-radius:8px;border:2px solid var(--c-line);background:var(--c-bg);color:var(--c-ink)}
.cal2-pc b{font-family:'IBM Plex Mono',monospace;color:var(--c-ink)}
.cal2-pc.ok b{color:var(--c-ok)}
.cal2-pc.parcial b{color:var(--c-warn)}
.cal2-pc.atraso b{color:var(--c-bad)}
.cal2-okmsg{color:var(--c-ink);font-size:12px;font-weight:700}
.cal2-gs{color:var(--c-ink);font-size:11px;font-weight:700}
.cal2-placar .cal2-b2{margin-left:auto}
.cal2-month{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:1px;background:var(--c-line);border:2px solid var(--c-line);border-radius:8px;overflow:hidden}
.cal2-dow{background:var(--c-bg2);color:var(--c-faint);font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;text-align:center;padding:7px 0}
.cal2-cell{background:var(--c-bg);min-height:112px;padding:5px;display:flex;flex-direction:column;gap:4px;min-width:0}
.cal2-cell.out{background:var(--c-bg2);opacity:.55}
.cal2-cell.today{box-shadow:inset 0 0 0 2px var(--c-line)}
.cal2-dn{font-size:11px;font-weight:700;color:var(--c-faint)}
.cal2-cell.today .cal2-dn{color:var(--c-ink)}
.cal2-mais{background:none;border:none;color:var(--c-muted);font-size:10.5px;text-align:left;padding:0 2px;font-weight:700}
.cal2-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}
.cal2-wcol{background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:8px;min-height:240px;display:flex;flex-direction:column;gap:6px;min-width:0;box-shadow:var(--c-sh-sm)}
.cal2-wcol.today{background:var(--c-bg2)}
.cal2-wh{font-size:11px;font-weight:800;color:var(--c-faint);text-transform:uppercase;display:flex;justify-content:space-between;padding-bottom:6px;border-bottom:1px solid var(--c-line-soft)}
.cal2-wh b{color:var(--c-ink)}
.cal2-post{position:relative;background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:6px 7px;cursor:grab;text-align:left;min-width:0;display:flex;flex-direction:column;gap:4px;box-shadow:var(--c-sh-sm)}
.cal2-post:hover{transform:translateY(-1px)}
.cal2-post.drag{opacity:.35}
.cal2-post.prob{outline:2px solid var(--c-bad)}
.cal2-task.feito .cal2-t b{text-decoration:line-through;color:var(--c-faint)}
.cal2-post small{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.cal2-t{display:flex;flex-direction:column;gap:2px;min-width:0}
.cal2-t b{font-size:11.5px;line-height:1.3;font-weight:700;overflow-wrap:anywhere;color:var(--c-ink)}
.cal2-r{font-size:10.5px;color:var(--c-muted);line-height:1.35;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.cal2-chk{width:15px;height:15px;border-radius:4px;border:2px solid var(--c-faint);display:inline-flex;align-items:center;justify-content:center;font-size:10px;font-weight:800;color:#fff;flex:none;cursor:pointer}
.cal2-chk:hover{border-color:var(--c-ok)}
.cal2-chk.on{background:var(--c-ok);border-color:var(--c-ok)}
.cal2-badge{display:inline-flex;align-items:center;gap:4px;font-size:9.5px;font-weight:800;text-transform:uppercase;letter-spacing:.03em;padding:2px 6px;border-radius:6px;background:var(--c-bg);color:var(--c-ink);border:2px solid var(--c-line)}
.cal2-badge svg{width:11px;height:11px;flex:none}
.cal2-badge em{font-style:normal}
.cal2-b-area{color:var(--c-ink);background:var(--c-bg)}
.cal2-b-reel,.cal2-b-carrossel,.cal2-b-estatico,.cal2-b-stories,.cal2-b-fixado{background:var(--c-bg);color:var(--c-ink)}
.cal2-ln{font-size:9.5px;font-weight:800;color:var(--c-ink)}
.cal2-ic{font-size:11px;color:var(--c-muted)}
.cal2-cli{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:18px;padding:0 4px;border-radius:6px;font-size:9px;font-weight:800;color:var(--c-ink);background:var(--c-bg);border:2px solid var(--c-line);flex:none}
.cal2-sg{font-size:9px;font-weight:800;letter-spacing:.04em;padding:1px 5px;border-radius:4px;border:2px solid var(--c-line);color:var(--c-ink);line-height:1.3;flex:none}
.cal2-sdot{margin-left:auto;width:14px;height:14px;border-radius:50%;font-size:9px;line-height:14px;text-align:center;color:#fff;font-weight:800;flex:none}
.cal2-ghost{border:2px dashed var(--c-line);border-radius:8px;padding:5px 7px;display:flex;flex-direction:column;gap:4px;background:var(--c-bg);min-width:0}
.cal2-ghost small{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.cal2-gl{font-size:10.5px;font-weight:700;color:var(--c-ink)}
.cal2-ghost.atrasado{border-color:var(--c-bad)}
.cal2-ghost.coberto{border-style:solid;opacity:.9;cursor:pointer}
.cal2-ghost.coberto b{font-size:11px;font-weight:600;overflow-wrap:anywhere}
.cal2-gb{display:flex;gap:6px}
.cal2-gb button{background:var(--c-bg);border:2px solid var(--c-line);color:var(--c-ink);font-size:10.5px;font-weight:700;padding:3px 9px;border-radius:6px}
.cal2-gb button:first-child{background:var(--c-accent);color:var(--c-ink)}
.cal2-sem{margin-top:14px;background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:10px;box-shadow:var(--c-sh)}
.cal2-sem-h{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:var(--c-muted)}
.cal2-sem-h span{text-transform:none;letter-spacing:0;font-weight:500;color:var(--c-faint);margin-left:6px}
.cal2-sem-b{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:7px;margin-top:9px}
.cal2-kanban{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(220px,1fr);gap:10px;overflow-x:auto;padding-bottom:8px;align-items:start}
.cal2-kcol{background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:10px;min-height:130px;display:flex;flex-direction:column;gap:7px;box-shadow:var(--c-sh-sm)}
.cal2-kh{display:flex;justify-content:space-between;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.03em;margin-bottom:3px}
.cal2-kh i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px}
.cal2-kh span:last-child{color:var(--c-faint);font-family:'IBM Plex Mono',monospace}
.drop{outline:2px solid var(--c-accent);outline-offset:-2px;background:var(--c-accent-soft) !important}
.cal2-vazio{color:var(--c-faint);text-align:center;font-size:12px;padding:8px}
.cal2-vazio-g{color:var(--c-muted);text-align:center;font-size:12.5px;padding:26px;background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;margin-bottom:10px}
.cal2-tw{overflow-x:auto;border:2px solid var(--c-line);border-radius:8px}
.cal2-tbl{width:100%;border-collapse:collapse;font-size:12px}
.cal2-tbl th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--c-ink);padding:8px 10px;border-bottom:2px solid var(--c-line);background:var(--c-bg2)}
.cal2-tbl td{padding:9px 10px;border-bottom:1px solid var(--c-line-soft);vertical-align:middle}
.cal2-tbl tbody tr[data-id]{cursor:pointer}.cal2-tbl tbody tr:hover td{background:var(--c-bg2)}
.cal2-tbl td .cal2-pc{margin:2px 4px 2px 0}
.cal2-pill{display:inline-flex;align-items:center;gap:5px;font-size:10.5px;font-weight:700;padding:2px 7px;border-radius:8px;background:#fff;border:2px solid var(--c-line);color:var(--c-ink)}.cal2-pill::before{content:"";width:7px;height:7px;border-radius:50%;background:var(--c,#17130c);flex:none}
.cal2-dica{font-size:11.5px;color:var(--c-muted);background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:9px 12px;margin-top:14px}
.cal2-dlg{position:fixed;inset:0;background:rgba(23,19,12,.6);z-index:100;display:flex;align-items:flex-start;justify-content:center;padding:4vh 14px;overflow-y:auto}
.cal2-box{background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;width:100%;max-width:640px;padding:22px;box-shadow:4px 4px 0 #17130c}
.cal2-box h3{margin:10px 0 6px;font-size:19px;line-height:1.25;color:var(--c-ink)}
.cal2-tags{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;font-weight:700;color:var(--c-muted)}
.cal2-tag{font-weight:800;color:var(--c-ink)}
.cal2-res{margin:0 0 12px;color:var(--c-muted);font-size:13px;line-height:1.55}
.cal2-sec{margin:14px 0}
.cal2-sec small,.cal2-box dt{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:var(--c-faint)}
.cal2-sec p{margin:4px 0 0;font-size:13px;line-height:1.55;color:var(--c-ink)}
.cal2-sec ul{margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.6;color:var(--c-ink)}
.cal2-rev{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
.cal2-rev li{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap;font-size:13px;line-height:1.5;color:var(--c-ink);padding:7px 10px;border:2px solid var(--c-line);border-radius:8px;background:#fff}
.cal2-rev li .cal2-rev-ico{font-weight:800;flex:none}
.cal2-rev li.ok .cal2-rev-ico{color:var(--c-ok)}
.cal2-rev li.ajuste .cal2-rev-ico{color:var(--c-warn)}
.cal2-rev li .cm{color:var(--c-muted)}
.cal2-rev-chip{display:inline-flex;align-items:center;font-family:'IBM Plex Mono',monospace;font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:8px;background:#fff;border:2px solid var(--c-line);color:var(--c-ink);flex:none}
.cal2-rev-chip.ok{color:var(--c-ok)}
.cal2-rev-chip.ajuste{color:var(--c-warn)}
.cal2-box dl{display:grid;grid-template-columns:110px 1fr;gap:7px 12px;margin:14px 0;font-size:13px}
.cal2-box dd{margin:0}
.cal2-gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px;margin-top:7px}
.cal2-gal a{display:flex;flex-direction:column;gap:3px;font-size:10px;color:var(--c-muted);text-decoration:none}
.cal2-gal img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;border:2px solid var(--c-line)}
.cal2-links{display:flex;gap:14px;flex-wrap:wrap;margin-top:5px;font-size:12.5px}
.cal2-base{margin-top:14px;border:2px solid var(--c-line);border-radius:8px;padding:10px 12px}
.cal2-base summary{cursor:pointer;font-weight:700;font-size:12.5px}
.cal2-base div{margin:10px 0;font-size:12.5px;line-height:1.65;color:var(--c-muted);max-height:300px;overflow:auto}
.cal2-lst{display:flex;flex-direction:column;gap:6px;font-size:12.5px;background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:10px 12px;max-height:260px;overflow:auto}
.cal2-dias{display:flex;gap:8px;flex-wrap:wrap;margin-top:5px}
.cal2-dia{display:flex !important;flex-direction:row !important;align-items:center;gap:5px !important;font-size:12px !important;text-transform:none !important;letter-spacing:0 !important;font-weight:600 !important;color:var(--c-ink) !important}
.cal2-dia input{width:auto !important}
.cal2-btns{display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:18px;flex-wrap:wrap}
.cal2-b2{background:var(--c-bg);color:var(--c-ink);border:2px solid var(--c-line);border-radius:8px;padding:8px 15px;font-size:12.5px;font-weight:700;font-family:inherit;cursor:pointer}
.cal2-b2.pri{background:var(--c-accent);border-color:var(--c-line);color:var(--c-ink);box-shadow:var(--c-sh-sm)}
.cal2-b2.perigo{color:var(--c-bad)}
.cal2-b2.preto{background:var(--c-ink);border-color:var(--c-ink);color:#fff;box-shadow:var(--c-sh-sm)}
.cal2-msg{margin-right:auto;font-size:12px;color:var(--c-bad)}
.cal2-g2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cal2-g2 label{display:flex;flex-direction:column;gap:4px;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:var(--c-faint)}
.cal2-g2 .full{grid-column:1/-1}
.cal2-g2 input,.cal2-g2 select,.cal2-g2 textarea{background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:8px 10px;color:var(--c-ink);font-family:inherit;font-size:13px;text-transform:none;letter-spacing:0;font-weight:400;width:100%}
.cal2-g2 textarea{resize:vertical;line-height:1.5}
.cal2-toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:var(--c-bg);border:2px solid var(--c-line);border-radius:8px;padding:10px 16px;font-size:12.5px;font-weight:600;z-index:120;box-shadow:var(--c-sh-sm)}
.cal2-toast.erro{border-color:var(--c-bad)}
@media (max-width:900px){.cal2-week{grid-template-columns:1fr}.cal2-cell{min-height:70px}.cal2-g2{grid-template-columns:1fr}.cal2-r{display:none}}
`;
    document.head.appendChild(s);
  }

  /* ---------- API pública ---------- */
  window.Calendario = {
    init(opts) {
      S.opts = opts;
      S.root = typeof opts.root === "string" ? document.getElementById(opts.root) : opts.root;
      if (!S.root) return;
      injetarCss(); carregarFiltros();
      if (!this._ligado) { ligar(); this._ligado = true; }
      return carregar();
    },
    reload() { return carregar(true); },
    abrir(id) { abrir(id); },
    novo() { editar(null); },
    itens() { return S.itens; },
    /* para a aba Perfil: espaços do contrato de um cliente no período, já casados com os itens */
    cobertura(cliente, de, ate) {
      const ant = S.f.cliente, antFixo = S.opts.clienteFixo;
      S.opts.clienteFixo = antFixo || cliente; const r = gerarSlots(de, ate); S.opts.clienteFixo = antFixo; S.f.cliente = ant; return r;
    },
    /* para a Semana: abre o calendário de um cliente já na semana, com o planejado ligado
       (view "lista" mostra os itens atrasados; "semana"/"mes" mostram os fantasmas) */
    irParaCliente(slug, view) {
      S.f.cliente = slug || ""; S.f.view = view || "semana";
      if (S.f.view === "semana" || S.f.view === "mes") S.f.plan = "sobrepor";
      S.ref = new Date(); salvarFiltros(); render();
    },
    /* para a Semana: abre o diálogo de planejamento de um espaço em aberto (pelo pid do slot) */
    planejar(pid) {
      let s = (S.slots || []).find((x) => x.pid === pid);
      if (!s) {
        const hoje = new Date(); hoje.setHours(0, 0, 0, 0);
        const a = segunda(hoje), b = somaDias(a, 6);
        const cliSalvo = S.f.cliente; S.f.cliente = ""; /* o slot pode ser de outro cliente filtrado fora */
        const r = gerarSlots(a, b);
        S.f.cliente = cliSalvo;
        s = r.find((x) => x.pid === pid);
      }
      if (s) planejarSlot(s);
    },
    /* para a Semana: gera o link de aprovação de um item e copia (mesmo fluxo do diálogo do item) */
    copiarLinkAprovacao(id) {
      return (async () => {
        try {
          const h = S.opts.headers();
          const r = await fetch("/api/gerar-link-aprovacao", { method: "POST", headers: Object.assign({}, h, { "Content-Type": "application/json" }), body: JSON.stringify({ id }) });
          const d = await r.json();
          if (!r.ok || !d.ok) throw new Error(d.error || "Falha ao gerar o link");
          await navigator.clipboard.writeText(d.url);
          toast("Link copiado (válido por 7 dias). Mande para o cliente.");
        } catch (err) {
          toast("Não consegui gerar o link: " + String(err.message || err).slice(0, 90), true);
        }
      })();
    },
    AREAS, FORMATOS, areaDe, areaInfo, categoriasDaArea, statusDe: stEf, rotuloEntregavel,
  };
})();
