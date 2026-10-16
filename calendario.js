/* Calendário editorial compartilhado (Central de Clientes + painel de cada cliente).
   Uso: Calendario.init({ root, supabaseUrl, headers, clienteFixo, clientes })
     root        elemento ou id onde renderiza
     supabaseUrl https://xxxx.supabase.co
     headers     () => headers do Supabase (apikey + Authorization + Content-Type)
     clienteFixo slug do cliente (painel do cliente) ou null (Central: todos os clientes)
     clientes    { slug: { nome, cor } } usado para nome e cor de cada cliente
   Lê e grava na tabela itens_trabalho. Arrastar uma peça para outro dia ou coluna já grava. */
(function () {
  "use strict";

  const STATUS = [
    { id: "backlog", nome: "Ideia / Backlog", curto: "Ideia" },
    { id: "producao", nome: "Produção", curto: "Produção" },
    { id: "revisao_interna", nome: "Revisão interna", curto: "Revisão" },
    { id: "ajustes", nome: "Ajustes", curto: "Ajustes" },
    { id: "aprovacao_cliente", nome: "Aprovação cliente", curto: "Aprovação" },
    { id: "agendado", nome: "Agendado", curto: "Agendado" },
    { id: "feito", nome: "Publicado / Feito", curto: "Feito" },
    { id: "problema", nome: "Problema", curto: "Problema" },
  ];
  const STATUS_COR = {
    backlog: "var(--muted-2)", producao: "var(--purple)", revisao_interna: "var(--purple)", ajustes: "var(--orange)",
    aprovacao_cliente: "var(--blue)", agendado: "var(--green)", feito: "var(--green)", problema: "var(--red)",
  };
  const FORMATOS = [
    { id: "reel", nome: "Reel" }, { id: "carrossel", nome: "Carrossel" }, { id: "estatico", nome: "Estático" },
    { id: "stories", nome: "Stories" }, { id: "fixado", nome: "Fixado" },
  ];
  const REDES = ["instagram", "facebook", "linkedin", "tiktok", "youtube"];
  const REDE_NOME = { instagram: "Instagram", facebook: "Facebook", linkedin: "LinkedIn", tiktok: "TikTok", youtube: "YouTube" };
  const TIPOS = [
    { id: "post", nome: "Post" }, { id: "campanha", nome: "Campanha" }, { id: "tarefa", nome: "Tarefa" },
    { id: "reuniao", nome: "Reunião" }, { id: "pagamento", nome: "Pagamento" }, { id: "automacao", nome: "Automação" },
  ];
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

  const S = {
    opts: null, root: null, itens: [], carregando: true, erro: null, dragId: null,
    f: { view: "mes", cor: "auto", cliente: "", off: { formato: [], linha: [] }, rede: "", tipo: "", status: "", q: "" },
    ref: new Date(),
  };

  /* ---------- utilidades ---------- */
  const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const iso = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  const parse = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
  const segunda = (d) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
  const dm = (s) => s ? s.slice(8, 10) + "/" + s.slice(5, 7) : "—";
  const hojeIso = () => iso(new Date());
  const lsKey = () => "cal2:" + (S.opts.clienteFixo || "todos");
  const salvarFiltros = () => { try { localStorage.setItem(lsKey(), JSON.stringify(S.f)); } catch (e) { /* sem storage */ } };
  const carregarFiltros = () => { try { const v = JSON.parse(localStorage.getItem(lsKey()) || "null"); if (v) S.f = Object.assign(S.f, v, { off: Object.assign({ formato: [], linha: [] }, v.off) }); } catch (e) { /* ignora */ } };
  const statusInfo = (id) => STATUS.find((s) => s.id === id) || STATUS[0];
  const clienteInfo = (slug) => (S.opts.clientes && S.opts.clientes[slug]) || { nome: slug, cor: "var(--blue)" };
  const iniciais = (nome) => String(nome || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const clienteAtivo = () => S.opts.clienteFixo || S.f.cliente || "";
  const multiCliente = () => !S.opts.clienteFixo && !S.f.cliente;
  const fmtKey = (f) => (ICONES[f] ? f : "generico");
  const codigoLinha = (l) => { if (!l) return ""; const m = /^(L\d+)\b/.exec(l); return m ? m[1] : l.length > 9 ? l.slice(0, 9) + "…" : l; };

  function norm(r) {
    return {
      id: r.id, cliente: r.cliente, tipo: r.tipo || "post", titulo: r.titulo || "", resumo: r.descricao || "", objetivo: r.objetivo || "",
      pontos: Array.isArray(r.pontos) ? r.pontos : [], nota: r.nota || "", linkRef: r.link_ref || "", linkOriginal: r.link_original || "",
      textoBase: r.texto_base || "", imagens: Array.isArray(r.imagens) ? r.imagens : [], formato: r.formato || "", rede: r.rede || "",
      linha: r.linha || "", status: r.status || "backlog", data: r.data || "", responsavel: r.responsavel || "", prioridade: r.prioridade || "media",
      origemId: r.origem_id || "",
    };
  }

  /* linhas por cliente: ordem alfabética (L1, L2...), cor pela posição; "Fixados" fica cinza */
  function linhasDoCliente(slug) {
    const nomes = [...new Set(S.itens.filter((i) => i.cliente === slug && i.linha).map((i) => i.linha))].sort((a, b) => a.localeCompare(b, "pt"));
    let idx = 0;
    return nomes.map((n) => ({ nome: n, cor: /^fixad/i.test(n) ? COR_FIXADOS : PALETA[idx++ % PALETA.length] }));
  }
  function corLinha(item) {
    if (!item.linha) return "var(--muted-2)";
    const l = linhasDoCliente(item.cliente).find((x) => x.nome === item.linha);
    return l ? l.cor : "var(--muted-2)";
  }
  function corDoItem(item) {
    const porCliente = S.f.cor === "cliente" || (S.f.cor === "auto" && multiCliente());
    return porCliente ? clienteInfo(item.cliente).cor : corLinha(item);
  }

  /* ---------- dados ---------- */
  async function carregar() {
    S.carregando = true; S.erro = null; render();
    try {
      let url = `${S.opts.supabaseUrl}/rest/v1/itens_trabalho?select=*&order=data.asc.nullslast&limit=1000`;
      if (S.opts.clienteFixo) url += `&cliente=eq.${encodeURIComponent(S.opts.clienteFixo)}`;
      const r = await fetch(url, { headers: S.opts.headers() });
      if (!r.ok) throw new Error(await r.text());
      S.itens = (await r.json()).map(norm);
    } catch (e) { S.erro = String(e.message || e); }
    S.carregando = false; render();
    if (S.opts.onChange) S.opts.onChange(S.itens);
  }

  async function patch(id, corpo) {
    const r = await fetch(`${S.opts.supabaseUrl}/rest/v1/itens_trabalho?id=eq.${id}`, {
      method: "PATCH", headers: Object.assign({}, S.opts.headers(), { Prefer: "return=minimal" }),
      body: JSON.stringify(Object.assign({}, corpo, { atualizado_em: new Date().toISOString() })),
    });
    if (!r.ok) throw new Error(await r.text());
  }

  async function mover(id, campo, valor) {
    const item = S.itens.find((i) => i.id === id); if (!item) return;
    const antes = item[campo];
    if (antes === valor) return;
    item[campo] = valor; render();
    try { await patch(id, { [campo]: valor || null }); toast(campo === "data" ? `Movido para ${dm(valor)}` : `Status: ${statusInfo(valor).nome}`); if (S.opts.onChange) S.opts.onChange(S.itens); }
    catch (e) { item[campo] = antes; render(); toast("Não consegui salvar: " + String(e.message || e).slice(0, 80), true); }
  }

  /* ---------- filtros ---------- */
  function visiveis() {
    const f = S.f, q = f.q.trim().toLowerCase(), cli = clienteAtivo();
    return S.itens.filter((i) => {
      if (cli && i.cliente !== cli) return false;
      if (f.off.formato.includes(i.formato || "—")) return false;
      if (i.linha && f.off.linha.includes(i.cliente + "|" + i.linha)) return false;
      if (f.rede && i.rede !== f.rede) return false;
      if (f.tipo && i.tipo !== f.tipo) return false;
      if (f.status === "_abertos") { if (i.status === "feito" || i.status === "problema") return false; }
      else if (f.status && i.status !== f.status) return false;
      if (q && !(i.titulo + " " + i.resumo + " " + i.linha + " " + clienteInfo(i.cliente).nome).toLowerCase().includes(q)) return false;
      return true;
    });
  }
  const filtrosAtivos = () => !!(S.f.cliente || S.f.rede || S.f.tipo || S.f.status || S.f.q || S.f.off.formato.length || S.f.off.linha.length);

  /* ---------- render ---------- */
  function badgeFormato(f) {
    const k = fmtKey(f), nome = (FORMATOS.find((x) => x.id === f) || {}).nome || f || "";
    return `<span class="cal2-badge cal2-b-${k}" title="${esc(nome)}">${ICONES[k]}<em>${esc(nome)}</em></span>`;
  }

  function cartao(i, modo) {
    const cor = corDoItem(i), st = statusInfo(i.status);
    const feito = i.status === "feito" || i.status === "agendado";
    const cli = multiCliente() ? `<span class="cal2-cli" style="background:${clienteInfo(i.cliente).cor}" title="${esc(clienteInfo(i.cliente).nome)}">${esc(iniciais(clienteInfo(i.cliente).nome))}</span>` : "";
    const flags = (i.linkOriginal ? '<span class="cal2-ic" title="Refação de post existente">↻</span>' : "") + (i.linkRef ? '<span class="cal2-ic" title="Tem link de referência">↗</span>' : "");
    const linhaTag = i.linha ? `<span class="cal2-ln">${esc(codigoLinha(i.linha))}</span>` : "";
    const extra = modo === "compacto" ? "" : (i.resumo ? `<span class="cal2-r">${esc(i.resumo)}</span>` : "");
    return `<div class="cal2-post${i.status === "problema" ? " prob" : ""}" style="--c:${cor}" draggable="true" data-id="${i.id}" title="${esc(i.titulo)} · ${esc(st.nome)}">
      <small>${i.formato ? badgeFormato(i.formato) : `<span class="cal2-badge cal2-b-generico">${ICONES.generico}<em>${esc((TIPOS.find((t) => t.id === i.tipo) || {}).nome || i.tipo)}</em></span>`}${linhaTag}${flags}${cli}<span class="cal2-sdot" style="background:${STATUS_COR[i.status]}" title="${esc(st.nome)}">${feito ? "✓" : ""}</span></small>
      <span class="cal2-t"><b>${esc(i.titulo)}</b>${extra}</span></div>`;
  }

  function filtrosHtml() {
    const cli = clienteAtivo();
    const slugs = Object.keys(S.opts.clientes || {});
    const selCli = S.opts.clienteFixo ? "" : `<select class="cal2-sel" data-f="cliente"><option value="">Todos os clientes</option>${slugs.map((s) => `<option value="${esc(s)}"${S.f.cliente === s ? " selected" : ""}>${esc(clienteInfo(s).nome)}</option>`).join("")}</select>`;
    const chipsFormato = FORMATOS.map((f) => `<button class="cal2-chip${S.f.off.formato.includes(f.id) ? " off" : ""}" data-off="formato" data-v="${f.id}">${ICONES[f.id]}${f.nome}</button>`).join("");
    const linhas = cli ? linhasDoCliente(cli) : [];
    const chipsLinha = linhas.length ? `<div class="cal2-row"><span class="cal2-rl">Linha editorial</span>${linhas.map((l) => { const k = cli + "|" + l.nome; return `<button class="cal2-chip${S.f.off.linha.includes(k) ? " off" : ""}" data-off="linha" data-v="${esc(k)}"><span class="cal2-dot" style="background:${l.cor}"></span>${esc(l.nome)}</button>`; }).join("")}</div>` : "";
    return `<div class="cal2-row">
      ${selCli}
      <select class="cal2-sel" data-f="rede"><option value="">Todos os canais</option>${REDES.map((r) => `<option value="${r}"${S.f.rede === r ? " selected" : ""}>${REDE_NOME[r]}</option>`).join("")}</select>
      <select class="cal2-sel" data-f="tipo"><option value="">Todos os tipos</option>${TIPOS.map((t) => `<option value="${t.id}"${S.f.tipo === t.id ? " selected" : ""}>${t.nome}</option>`).join("")}</select>
      <select class="cal2-sel" data-f="status"><option value="">Todos os status</option><option value="_abertos"${S.f.status === "_abertos" ? " selected" : ""}>Em andamento (não concluídos)</option>${STATUS.map((s) => `<option value="${s.id}"${S.f.status === s.id ? " selected" : ""}>${s.nome}</option>`).join("")}</select>
      <input class="cal2-sel cal2-q" data-f="q" placeholder="Buscar título, linha, cliente..." value="${esc(S.f.q)}">
      ${filtrosAtivos() ? '<button class="cal2-link" data-act="limpar">Limpar filtros</button>' : ""}
    </div>
    <div class="cal2-row"><span class="cal2-rl">Formato</span>${chipsFormato}
      ${S.opts.clienteFixo ? "" : `<span class="cal2-rl" style="margin-left:auto;">Cor por</span><div class="cal2-seg"><button data-cor="auto" class="${S.f.cor === "auto" ? "on" : ""}">Auto</button><button data-cor="cliente" class="${S.f.cor === "cliente" ? "on" : ""}">Cliente</button><button data-cor="linha" class="${S.f.cor === "linha" ? "on" : ""}">Linha</button></div>`}
    </div>${chipsLinha}`;
  }

  function periodo() {
    const r = S.ref;
    if (S.f.view === "mes") return MESES[r.getMonth()] + " " + r.getFullYear();
    if (S.f.view === "semana") { const a = segunda(r), b = new Date(a); b.setDate(a.getDate() + 6); return `${a.getDate()} ${MESES[a.getMonth()].slice(0, 3).toLowerCase()} – ${b.getDate()} ${MESES[b.getMonth()].slice(0, 3).toLowerCase()} ${b.getFullYear()}`; }
    return "";
  }

  function corpoMes(lista) {
    const r = S.ref, inicio = segunda(new Date(r.getFullYear(), r.getMonth(), 1)), hoje = hojeIso();
    let h = `<div class="cal2-month">${DOW.map((d) => `<div class="cal2-dow">${d}</div>`).join("")}`;
    for (let n = 0; n < 42; n++) {
      const d = new Date(inicio); d.setDate(inicio.getDate() + n); const di = iso(d);
      if (n >= 35 && d.getMonth() !== r.getMonth()) break;
      const dia = lista.filter((i) => i.data === di);
      const vis = dia.slice(0, 3), resto = dia.length - vis.length;
      h += `<div class="cal2-cell${d.getMonth() !== r.getMonth() ? " out" : ""}${di === hoje ? " today" : ""}" data-drop="data" data-v="${di}"><span class="cal2-dn">${d.getDate()}</span>${vis.map((i) => cartao(i, "compacto")).join("")}${resto > 0 ? `<button class="cal2-mais" data-dia="${di}">+${resto} mais</button>` : ""}</div>`;
    }
    return h + "</div>" + semData(lista);
  }

  function corpoSemana(lista) {
    const a = segunda(S.ref), hoje = hojeIso();
    let h = '<div class="cal2-week">';
    for (let n = 0; n < 7; n++) {
      const d = new Date(a); d.setDate(a.getDate() + n); const di = iso(d);
      h += `<div class="cal2-wcol${di === hoje ? " today" : ""}" data-drop="data" data-v="${di}"><div class="cal2-wh">${DOW[n]}<b>${d.getDate()}</b></div>${lista.filter((i) => i.data === di).map((i) => cartao(i)).join("")}</div>`;
    }
    return h + "</div>" + semData(lista);
  }

  function semData(lista) {
    const sem = lista.filter((i) => !i.data);
    if (!sem.length) return "";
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
    return `<div class="cal2-tw"><table class="cal2-tbl"><thead><tr><th>Data</th>${multi ? "<th>Cliente</th>" : ""}<th>Título</th><th>Formato</th><th>Linha</th><th>Canal</th><th>Status</th><th>Responsável</th></tr></thead><tbody>${ord.map((i) => `<tr data-id="${i.id}"><td class="mono">${dm(i.data)}</td>${multi ? `<td><span class="cal2-cli" style="background:${clienteInfo(i.cliente).cor}">${esc(iniciais(clienteInfo(i.cliente).nome))}</span> ${esc(clienteInfo(i.cliente).nome)}</td>` : ""}<td><b>${esc(i.titulo)}</b></td><td>${i.formato ? badgeFormato(i.formato) : esc(i.tipo)}</td><td>${esc(i.linha || "—")}</td><td>${esc(REDE_NOME[i.rede] || "—")}</td><td><span class="cal2-pill" style="--c:${STATUS_COR[i.status]}">${esc(statusInfo(i.status).nome)}</span></td><td>${esc(i.responsavel || "—")}</td></tr>`).join("")}</tbody></table></div>`;
  }

  function render() {
    if (!S.root) return;
    const lista = visiveis();
    const views = [["mes", "Mensal"], ["semana", "Semanal"], ["kanban", "Kanban"], ["lista", "Lista"]]
      .map(([v, n]) => `<button class="${S.f.view === v ? "on" : ""}" data-view="${v}">${n}</button>`).join("");
    const nav = S.f.view === "mes" || S.f.view === "semana"
      ? `<div class="cal2-nav"><button data-nav="-1" aria-label="Anterior">←</button><button data-nav="0">Hoje</button><span class="cal2-per">${periodo()}</span><button data-nav="1" aria-label="Próximo">→</button></div>`
      : `<div class="cal2-nav"><span class="cal2-per">${lista.length} ${lista.length === 1 ? "item" : "itens"}${filtrosAtivos() ? " (filtrado)" : ""}</span></div>`;
    let corpo;
    if (S.carregando) corpo = '<div class="cal2-vazio-g">Carregando...</div>';
    else if (S.erro) corpo = `<div class="cal2-vazio-g" style="color:var(--red);">Erro ao carregar: ${esc(S.erro)}</div>`;
    else if (S.f.view === "mes") corpo = corpoMes(lista);
    else if (S.f.view === "semana") corpo = corpoSemana(lista);
    else if (S.f.view === "kanban") corpo = corpoKanban(lista);
    else corpo = corpoLista(lista);
    const vazio = !S.carregando && !S.erro && !S.itens.length ? '<div class="cal2-vazio-g">Nenhum item ainda. Use <b>+ Novo item</b> para começar.</div>' : "";
    const foco = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.f === "q";
    const pos = foco ? document.activeElement.selectionStart : 0;
    S.root.innerHTML = `<div class="cal2"><div class="cal2-top"><div class="cal2-seg cal2-views">${views}</div>${nav}<button class="cal2-novo" data-act="novo">+ Novo item</button></div>${filtrosHtml()}${vazio}${corpo}<div class="cal2-dica">Arraste uma peça para outro dia (mensal e semanal) ou outra coluna (kanban): a mudança é salva. Clique numa peça para ver os detalhes.</div></div>`;
    if (foco) { const q = S.root.querySelector(".cal2-q"); if (q) { q.focus(); q.setSelectionRange(pos, pos); } }
  }

  /* ---------- eventos (delegação) ---------- */
  function ligar() {
    const root = S.root;
    root.addEventListener("click", (e) => {
      const t = e.target;
      const v = t.closest("[data-view]"); if (v) { S.f.view = v.dataset.view; salvarFiltros(); render(); return; }
      const nv = t.closest("[data-nav]");
      if (nv) { const n = +nv.dataset.nav; if (n === 0) S.ref = new Date(); else S.ref = S.f.view === "mes" ? new Date(S.ref.getFullYear(), S.ref.getMonth() + n, 1) : new Date(S.ref.getFullYear(), S.ref.getMonth(), S.ref.getDate() + 7 * n); render(); return; }
      const off = t.closest("[data-off]");
      if (off) { const arr = S.f.off[off.dataset.off], val = off.dataset.v, i = arr.indexOf(val); if (i >= 0) arr.splice(i, 1); else arr.push(val); salvarFiltros(); render(); return; }
      const co = t.closest("[data-cor]"); if (co) { S.f.cor = co.dataset.cor; salvarFiltros(); render(); return; }
      const mais = t.closest("[data-dia]"); if (mais) { S.ref = parse(mais.dataset.dia); S.f.view = "semana"; salvarFiltros(); render(); return; }
      const act = t.closest("[data-act]");
      if (act && act.dataset.act === "limpar") { S.f = Object.assign(S.f, { cliente: S.opts.clienteFixo ? "" : "", rede: "", tipo: "", status: "", q: "", off: { formato: [], linha: [] } }); salvarFiltros(); render(); return; }
      if (act && act.dataset.act === "novo") { editar(null); return; }
      const card = t.closest("[data-id]"); if (card) abrir(card.dataset.id);
    });
    root.addEventListener("change", (e) => { const f = e.target.dataset && e.target.dataset.f; if (!f) return; S.f[f] = e.target.value; if (f === "cliente") S.f.off.linha = []; salvarFiltros(); render(); });
    root.addEventListener("input", (e) => { if (e.target.dataset && e.target.dataset.f === "q") { S.f.q = e.target.value; salvarFiltros(); render(); } });
    root.addEventListener("dragstart", (e) => { const c = e.target.closest && e.target.closest(".cal2-post"); if (!c) return; S.dragId = c.dataset.id; e.dataTransfer.setData("text/plain", c.dataset.id); e.dataTransfer.effectAllowed = "move"; c.classList.add("drag"); });
    root.addEventListener("dragend", (e) => { S.dragId = null; const c = e.target.closest && e.target.closest(".cal2-post"); if (c) c.classList.remove("drag"); root.querySelectorAll(".drop").forEach((x) => x.classList.remove("drop")); });
    root.addEventListener("dragover", (e) => { const z = e.target.closest && e.target.closest("[data-drop]"); if (z && S.dragId) { e.preventDefault(); z.classList.add("drop"); } });
    root.addEventListener("dragleave", (e) => { const z = e.target.closest && e.target.closest("[data-drop]"); if (z && !z.contains(e.relatedTarget)) z.classList.remove("drop"); });
    root.addEventListener("drop", (e) => { const z = e.target.closest && e.target.closest("[data-drop]"); if (!z || !S.dragId) return; e.preventDefault(); z.classList.remove("drop"); const id = S.dragId; S.dragId = null; mover(id, z.dataset.drop, z.dataset.v); });
  }

  /* ---------- toast e diálogos ---------- */
  function toast(msg, erro) {
    const t = document.createElement("div"); t.className = "cal2-toast" + (erro ? " erro" : ""); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 3200);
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
    const cor = corDoItem(i), st = statusInfo(i.status), cli = clienteInfo(i.cliente);
    const dt = i.data ? parse(i.data).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : "Sem data";
    const linkAprov = i.status === "aprovacao_cliente" ? `<button class="cal2-b2" data-x="aprov">🔗 Copiar link de aprovação</button>` : "";
    const box = dlg(`<div class="cal2-box" style="--c:${cor}">
      <div class="cal2-tags"><span class="cal2-cli" style="background:${cli.cor}">${esc(iniciais(cli.nome))}</span><span>${esc(cli.nome)}</span>${i.linha ? `<span class="cal2-tag" style="color:${cor}">${esc(i.linha)}</span>` : ""}${i.formato ? badgeFormato(i.formato) : ""}<span class="cal2-pill" style="--c:${STATUS_COR[i.status]}">${esc(st.nome)}</span></div>
      <h3>${esc(i.titulo)}</h3>
      ${i.resumo ? `<p class="cal2-res">${esc(i.resumo)}</p>` : ""}
      ${i.objetivo ? `<div class="cal2-sec"><small>Objetivo</small><p>${esc(i.objetivo)}</p></div>` : ""}
      ${i.pontos.length ? `<div class="cal2-sec"><small>Pontos-chave</small><ul>${i.pontos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>` : ""}
      <dl><dt>Data</dt><dd>${esc(dt)}</dd><dt>Canal</dt><dd>${esc(REDE_NOME[i.rede] || "—")}</dd><dt>Tipo</dt><dd>${esc((TIPOS.find((t) => t.id === i.tipo) || {}).nome || i.tipo)}</dd>${i.responsavel ? `<dt>Responsável</dt><dd>${esc(i.responsavel)}</dd>` : ""}${i.nota ? `<dt>Nota</dt><dd>${esc(i.nota)}</dd>` : ""}</dl>
      ${i.imagens.length ? `<div class="cal2-sec"><small>Imagens de referência (${i.imagens.length})</small><div class="cal2-gal">${i.imagens.map((x, n) => `<a href="${esc(x.src)}" target="_blank" rel="noopener" title="${esc(x.leg || "")}"><img src="${esc(x.src)}" alt="${esc(x.leg || "")}" loading="lazy"><span>${n + 1}${x.leg ? " · " + esc(x.leg) : ""}</span></a>`).join("")}</div></div>` : ""}
      ${i.linkOriginal || i.linkRef ? `<div class="cal2-sec"><small>Links</small><div class="cal2-links">${i.linkOriginal ? `<a href="${esc(i.linkOriginal)}" target="_blank" rel="noopener">Abrir post original ↗</a>` : ""}${i.linkRef ? `<a href="${esc(i.linkRef)}" target="_blank" rel="noopener">Link de referência ↗</a>` : ""}</div></div>` : ""}
      ${i.textoBase ? `<details class="cal2-base"><summary>Texto-base</summary><div>${esc(i.textoBase).replace(/\n/g, "<br>")}</div><button class="cal2-b2" data-x="copiar">Copiar texto</button></details>` : ""}
      <div class="cal2-btns">${linkAprov}<button class="cal2-b2" data-x="editar">Editar</button><button class="cal2-b2 pri" data-x="fechar">Fechar</button></div></div>`);
    box.addEventListener("click", (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "fechar") box.remove();
      else if (x.dataset.x === "editar") editar(i.id);
      else if (x.dataset.x === "copiar") { navigator.clipboard.writeText(i.textoBase).then(() => toast("Texto copiado"), () => toast("Não consegui copiar", true)); }
      else if (x.dataset.x === "aprov") { navigator.clipboard.writeText(`${location.origin}/aprovar.html?id=${i.id}`).then(() => toast("Link copiado. Mande para o cliente."), () => toast("Não consegui copiar", true)); }
    });
  }

  function editar(id) {
    const i = id ? S.itens.find((x) => String(x.id) === String(id)) : null;
    const base = i || { cliente: S.opts.clienteFixo || clienteAtivo() || Object.keys(S.opts.clientes || {})[0] || "", tipo: "post", titulo: "", resumo: "", objetivo: "", pontos: [], nota: "", linkRef: "", linkOriginal: "", textoBase: "", imagens: [], formato: "", rede: "instagram", linha: "", status: "backlog", data: "", responsavel: "", prioridade: "media" };
    const slugs = Object.keys(S.opts.clientes || {});
    const opt = (arr, sel, vazio) => (vazio ? `<option value="">${vazio}</option>` : "") + arr.map((o) => `<option value="${esc(o.id || o)}"${(o.id || o) === sel ? " selected" : ""}>${esc(o.nome || REDE_NOME[o] || o)}</option>`).join("");
    const linhasExistentes = linhasDoCliente(base.cliente).map((l) => `<option value="${esc(l.nome)}">`).join("");
    const box = dlg(`<div class="cal2-box cal2-form"><h3>${i ? "Editar item" : "Novo item"}</h3>
      <div class="cal2-g2">
        <label>Cliente<select id="cf-cliente"${S.opts.clienteFixo || i ? " disabled" : ""}>${slugs.map((s) => `<option value="${esc(s)}"${s === base.cliente ? " selected" : ""}>${esc(clienteInfo(s).nome)}</option>`).join("")}</select></label>
        <label>Tipo<select id="cf-tipo">${opt(TIPOS, base.tipo)}</select></label>
        <label class="full">Título<input id="cf-titulo" value="${esc(base.titulo)}" placeholder="ex: Carrossel: Preço atrai. Experiência fideliza."></label>
        <label>Formato<select id="cf-formato">${opt(FORMATOS, base.formato, "—")}</select></label>
        <label>Canal<select id="cf-rede">${opt(REDES, base.rede, "—")}</select></label>
        <label>Linha editorial<input id="cf-linha" list="cf-linhas" value="${esc(base.linha)}" placeholder="ex: L2 · Mito ou Realidade?"><datalist id="cf-linhas">${linhasExistentes}</datalist></label>
        <label>Status<select id="cf-status">${opt(STATUS.map((s) => ({ id: s.id, nome: s.nome })), base.status)}</select></label>
        <label>Data<input id="cf-data" type="date" value="${esc(base.data)}"></label>
        <label>Responsável<input id="cf-resp" value="${esc(base.responsavel)}"></label>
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
    const cliSel = box.querySelector("#cf-cliente");
    cliSel.addEventListener("change", () => { box.querySelector("#cf-linhas").innerHTML = linhasDoCliente(cliSel.value).map((l) => `<option value="${esc(l.nome)}">`).join(""); });
    box.addEventListener("click", async (e) => {
      const x = e.target.closest("[data-x]"); if (!x) return;
      if (x.dataset.x === "cancelar") { box.remove(); return; }
      if (x.dataset.x !== "salvar") return;
      const v = (n) => box.querySelector("#cf-" + n).value.trim();
      const titulo = v("titulo"); if (!titulo) { box.querySelector("#cf-msg").textContent = "Informe o título."; return; }
      const corpo = {
        tipo: v("tipo"), titulo, formato: v("formato") || null, rede: v("rede") || null, linha: v("linha") || null, status: v("status"), data: v("data") || null,
        responsavel: v("resp") || null, descricao: v("resumo") || null, objetivo: v("objetivo") || null, nota: v("nota") || null,
        pontos: v("pontos").split("\n").map((s) => s.trim()).filter(Boolean), link_ref: v("linkref") || null, link_original: v("linkorig") || null,
        texto_base: box.querySelector("#cf-base").value.trim() || null,
        imagens: v("imgs").split("\n").map((s) => s.trim()).filter(Boolean).map((s) => { const [src, leg] = s.split("|").map((p) => p.trim()); return leg ? { src, leg } : { src }; }),
      };
      try {
        if (i) await patch(i.id, corpo);
        else {
          corpo.cliente = cliSel.value; corpo.prioridade = "media";
          const r = await fetch(`${S.opts.supabaseUrl}/rest/v1/itens_trabalho`, { method: "POST", headers: Object.assign({}, S.opts.headers(), { Prefer: "return=minimal" }), body: JSON.stringify(corpo) });
          if (!r.ok) throw new Error(await r.text());
        }
        box.remove(); toast(i ? "Item atualizado" : "Item criado"); carregar();
      } catch (err) {
        const m = String(err.message || err);
        box.querySelector("#cf-msg").textContent = /42703|PGRST204|column/i.test(m)
          ? "O banco ainda não tem as colunas novas. Rode supabase/calendario-colunas.sql no Supabase."
          : "Erro: " + m.slice(0, 120);
      }
    });
  }

  /* ---------- estilo (injetado uma vez) ---------- */
  function injetarCss() {
    if (document.getElementById("cal2-css")) return;
    const s = document.createElement("style"); s.id = "cal2-css";
    s.textContent = `
.cal2{--r:12px}
.cal2 button{font-family:inherit;cursor:pointer}
.cal2-top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}
.cal2-seg{display:flex;gap:2px;background:var(--panel-2);border:1px solid var(--line);border-radius:8px;padding:2px}
.cal2-seg button{border:none;background:transparent;color:var(--muted);font-size:11.5px;font-weight:700;padding:6px 12px;border-radius:6px}
.cal2-seg button.on{background:var(--purple);color:#fff}
.cal2-nav{display:flex;align-items:center;gap:6px}
.cal2-nav button{height:30px;min-width:30px;padding:0 9px;border-radius:7px;border:1px solid var(--line);background:var(--panel-2);color:var(--ink);font-size:12px;font-weight:700}
.cal2-nav button:hover{border-color:var(--muted)}
.cal2-per{font-size:14px;font-weight:800;min-width:150px;text-align:center;text-transform:capitalize}
.cal2-novo{margin-left:auto;background:var(--purple);color:#fff;border:none;border-radius:8px;padding:8px 14px;font-size:12.5px;font-weight:700}
.cal2-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:9px}
.cal2-rl{font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;color:var(--muted-2);margin-right:2px}
.cal2-sel{background:var(--panel-2);border:1px solid var(--line);border-radius:8px;padding:7px 10px;color:var(--ink);font-family:inherit;font-size:12px;max-width:190px}
.cal2-q{min-width:200px;max-width:260px}
.cal2-sel:focus{outline:none;border-color:var(--purple)}
.cal2-chip{display:inline-flex;align-items:center;gap:6px;background:var(--panel-2);border:1px solid var(--line);color:var(--ink);font-size:11.5px;font-weight:600;padding:5px 11px;border-radius:20px}
.cal2-chip svg{width:13px;height:13px}
.cal2-chip.off{opacity:.38;text-decoration:line-through}
.cal2-dot{width:9px;height:9px;border-radius:50%;flex:none}
.cal2-link{background:none;border:none;color:var(--blue);font-size:12px;font-weight:700;text-decoration:underline}
.cal2-month{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:1px;background:var(--line);border:1px solid var(--line);border-radius:10px;overflow:hidden}
.cal2-dow{background:var(--panel-2);color:var(--muted-2);font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;text-align:center;padding:7px 0}
.cal2-cell{background:var(--panel);min-height:112px;padding:5px;display:flex;flex-direction:column;gap:4px;min-width:0}
.cal2-cell.out{background:oklch(19% 0.02 265);opacity:.55}
.cal2-cell.today{box-shadow:inset 0 0 0 2px var(--purple)}
.cal2-dn{font-size:11px;font-weight:700;color:var(--muted-2)}
.cal2-cell.today .cal2-dn{color:var(--purple)}
.cal2-mais{background:none;border:none;color:var(--muted);font-size:10.5px;text-align:left;padding:0 2px;font-weight:700}
.cal2-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}
.cal2-wcol{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:8px;min-height:240px;display:flex;flex-direction:column;gap:6px;min-width:0}
.cal2-wcol.today{border-color:var(--purple)}
.cal2-wh{font-size:11px;font-weight:800;color:var(--muted-2);text-transform:uppercase;display:flex;justify-content:space-between;padding-bottom:6px;border-bottom:1px solid var(--line)}
.cal2-wh b{color:var(--ink)}
.cal2-post{position:relative;background:var(--panel-2);border:1px solid var(--line);border-left:3px solid var(--c);border-radius:7px;padding:6px 7px;cursor:grab;text-align:left;min-width:0;display:flex;flex-direction:column;gap:4px}
.cal2-post:hover{border-color:var(--c)}
.cal2-post.drag{opacity:.35}
.cal2-post.prob{outline:1px dashed var(--red)}
.cal2-post small{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.cal2-t{display:flex;flex-direction:column;gap:2px;min-width:0}
.cal2-t b{font-size:11.5px;line-height:1.3;font-weight:700;overflow-wrap:anywhere}
.cal2-r{font-size:10.5px;color:var(--muted-2);line-height:1.35;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.cal2-badge{display:inline-flex;align-items:center;gap:4px;font-size:9.5px;font-weight:800;text-transform:uppercase;letter-spacing:.03em;padding:2px 6px;border-radius:5px;background:var(--panel);color:var(--muted)}
.cal2-badge svg{width:11px;height:11px;flex:none}
.cal2-badge em{font-style:normal}
.cal2-b-reel{background:oklch(30% 0.07 65);color:var(--orange)}
.cal2-b-carrossel{background:oklch(28% 0.06 300);color:var(--purple)}
.cal2-b-estatico{background:oklch(28% 0.05 258);color:var(--blue)}
.cal2-b-stories{background:oklch(30% 0.08 350);color:oklch(75% 0.15 350)}
.cal2-b-fixado{background:oklch(30% 0.06 155);color:var(--green)}
.cal2-ln{font-size:9.5px;font-weight:800;color:var(--c)}
.cal2-ic{font-size:11px;color:var(--muted)}
.cal2-cli{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:18px;padding:0 4px;border-radius:5px;font-size:9px;font-weight:800;color:#fff;flex:none}
.cal2-sdot{margin-left:auto;width:14px;height:14px;border-radius:50%;font-size:9px;line-height:14px;text-align:center;color:#fff;font-weight:800;flex:none}
.cal2-sem{margin-top:14px;background:var(--panel);border:1px dashed var(--line);border-radius:10px;padding:10px}
.cal2-sem[data-drop].drop{border-color:var(--purple)}
.cal2-sem-h{font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.cal2-sem-h span{text-transform:none;letter-spacing:0;font-weight:500;color:var(--muted-2);margin-left:6px}
.cal2-sem-b{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:7px;margin-top:9px}
.cal2-kanban{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(220px,1fr);gap:10px;overflow-x:auto;padding-bottom:8px;align-items:start}
.cal2-kcol{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px;min-height:130px;display:flex;flex-direction:column;gap:7px}
.cal2-kh{display:flex;justify-content:space-between;font-size:11px;font-weight:800;text-transform:uppercase;letter-spacing:.03em;margin-bottom:3px}
.cal2-kh i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:7px}
.cal2-kh span:last-child{color:var(--muted-2);font-family:'IBM Plex Mono',monospace}
.drop{outline:2px solid var(--purple);outline-offset:-2px;background:oklch(24% 0.03 300) !important}
.cal2-vazio{color:var(--muted-2);text-align:center;font-size:12px;padding:8px}
.cal2-vazio-g{color:var(--muted);text-align:center;font-size:12.5px;padding:26px;background:var(--panel);border:1px dashed var(--line);border-radius:10px;margin-bottom:10px}
.cal2-tw{overflow-x:auto;border:1px solid var(--line);border-radius:10px}
.cal2-tbl{width:100%;border-collapse:collapse;font-size:12px}
.cal2-tbl th{text-align:left;font-size:10px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);padding:8px 10px;border-bottom:1px solid var(--line);background:var(--panel-2)}
.cal2-tbl td{padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
.cal2-tbl tr{cursor:pointer}.cal2-tbl tbody tr:hover td{background:var(--panel-2)}
.cal2-pill{display:inline-flex;font-size:10.5px;font-weight:700;padding:2px 9px;border-radius:20px;border:1px solid var(--c);color:var(--c)}
.cal2-dica{font-size:11.5px;color:var(--muted);background:var(--panel-2);border:1px dashed var(--line);border-radius:8px;padding:9px 12px;margin-top:14px}
.cal2-dlg{position:fixed;inset:0;background:oklch(10% 0.02 265 / .72);z-index:100;display:flex;align-items:flex-start;justify-content:center;padding:4vh 14px;overflow-y:auto}
.cal2-box{background:var(--panel);border:1px solid var(--line);border-top:4px solid var(--c,var(--purple));border-radius:14px;width:100%;max-width:640px;padding:22px}
.cal2-box h3{margin:10px 0 6px;font-size:19px;line-height:1.25}
.cal2-tags{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;font-weight:700;color:var(--muted)}
.cal2-tag{font-weight:800}
.cal2-res{margin:0 0 12px;color:var(--muted);font-size:13px;line-height:1.55}
.cal2-sec{margin:14px 0}
.cal2-sec small,.cal2-box dt{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:var(--muted-2)}
.cal2-sec p{margin:4px 0 0;font-size:13px;line-height:1.55}
.cal2-sec ul{margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.6}
.cal2-box dl{display:grid;grid-template-columns:110px 1fr;gap:7px 12px;margin:14px 0;font-size:13px}
.cal2-box dd{margin:0}
.cal2-gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:8px;margin-top:7px}
.cal2-gal a{display:flex;flex-direction:column;gap:3px;font-size:10px;color:var(--muted);text-decoration:none}
.cal2-gal img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;border:1px solid var(--line)}
.cal2-links{display:flex;gap:14px;flex-wrap:wrap;margin-top:5px;font-size:12.5px}
.cal2-base{margin-top:14px;border:1px solid var(--line);border-radius:10px;padding:10px 12px}
.cal2-base summary{cursor:pointer;font-weight:700;font-size:12.5px}
.cal2-base div{margin:10px 0;font-size:12.5px;line-height:1.65;color:var(--muted);max-height:300px;overflow:auto}
.cal2-btns{display:flex;gap:8px;justify-content:flex-end;align-items:center;margin-top:18px;flex-wrap:wrap}
.cal2-b2{background:var(--panel-2);color:var(--ink);border:1px solid var(--line);border-radius:8px;padding:8px 15px;font-size:12.5px;font-weight:700;font-family:inherit;cursor:pointer}
.cal2-b2.pri{background:var(--purple);border-color:var(--purple);color:#fff}
.cal2-msg{margin-right:auto;font-size:12px;color:var(--red)}
.cal2-g2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.cal2-g2 label{display:flex;flex-direction:column;gap:4px;font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.04em;color:var(--muted-2)}
.cal2-g2 .full{grid-column:1/-1}
.cal2-g2 input,.cal2-g2 select,.cal2-g2 textarea{background:var(--panel-2);border:1px solid var(--line);border-radius:8px;padding:8px 10px;color:var(--ink);font-family:inherit;font-size:13px;text-transform:none;letter-spacing:0;font-weight:400;width:100%}
.cal2-g2 textarea{resize:vertical;line-height:1.5}
.cal2-toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);background:var(--panel-2);border:1px solid var(--green);color:var(--ink);padding:10px 16px;border-radius:9px;font-size:12.5px;font-weight:600;z-index:120}
.cal2-toast.erro{border-color:var(--red)}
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
      if (opts.clienteFixo) S.f.cliente = "";
      if (!this._ligado) { ligar(); this._ligado = true; }
      return carregar();
    },
    reload() { return carregar(); },
    abrir(id) { abrir(id); },
    novo() { editar(null); },
    itens() { return S.itens; },
  };
})();
