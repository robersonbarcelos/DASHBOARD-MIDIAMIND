// Importa o CALENDARIO do painel bnbconnect (repo robersonbarcelos/bnbconnect) para itens_trabalho.
//
// Uso:
//   node tools/importar-calendario-bnbconnect.js --dry-run     só mostra o que faria
//   node tools/importar-calendario-bnbconnect.js               insere as peças que ainda não existem
//   (o repositório é privado: o script clona com as credenciais de git da máquina; use --repo <pasta> para apontar um clone local)
//   --desde AAAA-MM-DD   só importa peças com data a partir dela (ex.: --desde 2026-10-19)
//   node tools/importar-calendario-bnbconnect.js --atualizar   também atualiza o CONTEÚDO das que já existem
//                                                              (título, textos, linha, formato, links, imagens),
//                                                              sem tocar em data nem status mexidos no dashboard
//
// Cada peça vira um item com origem_id = "bnbconnect:<id>", então rodar de novo não duplica.
// Requer as colunas novas de itens_trabalho (supabase/calendario-v2.sql).

const SUPABASE_URL = "https://pgqpdjtandledmrgmych.supabase.co";
const KEY = "sb_publishable_tFx7JYCHVE138hba9Qq4sQ_4RPnJLVv";
const CLIENTE = "bnb-connect";
const REPO = "https://github.com/robersonbarcelos/bnbconnect.git";
const SITE = "https://bnbconnect.vercel.app/";

const dryRun = process.argv.includes("--dry-run");
const atualizar = process.argv.includes("--atualizar");
const iDesde = process.argv.indexOf("--desde");
const DESDE = iDesde > 0 ? process.argv[iDesde + 1] : "";
const H = { apikey: KEY, Authorization: "Bearer " + KEY, "Content-Type": "application/json" };

const STATUS_MAP = { ideia: "planejado", roteiro: "planejado", producao: "planejado", aprovacao: "aguardando_aprovacao", agendado: "finalizado", publicado: "finalizado" };
const fmtKey = (f) => { f = (f || "").toLowerCase(); if (/reel|v[ií]deo/.test(f)) return "reel"; if (/carross/.test(f)) return "carrossel"; if (/stor/.test(f)) return "stories"; if (/fixad|destaq/.test(f)) return "fixado"; return "estatico"; };
const abs = (src) => (/^https?:/.test(src) ? src : SITE + src.replace(/^\//, ""));

function extrairArray(html, nome) {
  const ini = html.indexOf(`const ${nome} = [`);
  if (ini < 0) throw new Error(`const ${nome} não encontrado no repo`);
  const fim = html.indexOf("\n];", ini);
  return new Function("return " + html.slice(ini + `const ${nome} = `.length, fim + 2))();
}

function lerFonte() {
  const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
  const i = process.argv.indexOf("--repo");
  let pasta = i > 0 ? process.argv[i + 1] : null;
  if (!pasta) {
    pasta = path.join(os.tmpdir(), "bnbconnect-src");
    fs.rmSync(pasta, { recursive: true, force: true });
    execFileSync("git", ["clone", "--depth", "1", "--quiet", REPO, pasta], { stdio: "inherit" });
  }
  return fs.readFileSync(path.join(pasta, "index.html"), "utf8");
}

async function main() {
  const html = lerFonte();
  const linhas = extrairArray(html, "CAL_LINHAS");
  const pecas = extrairArray(html, "CALENDARIO");
  const nomeLinha = (n) => { if (!n) return "Fixados / Destaques"; const l = linhas.find((x) => x.n === n); return `L${n} · ${l ? l.nome : "Linha " + n}`; };

  const itens = pecas.filter((p) => !DESDE || (p.data && p.data >= DESDE)).map((p) => {
    const imagens = [];
    (p.imgs || []).forEach((x) => imagens.push(x.leg ? { src: abs(x.src), leg: x.leg } : { src: abs(x.src) }));
    if (p.img) imagens.push({ src: abs(p.img), leg: "Referência" });
    const painel = p.ref ? `Detalhe completo no item ${p.ref} do painel: ${SITE}#item-${p.ref.replace(/\./g, "-")}` : "";
    return {
      cliente: CLIENTE, origem_id: "bnbconnect:" + p.id, tipo: "post", prioridade: "media",
      titulo: p.titulo, descricao: p.resumo || null, objetivo: p.objetivo || null, pontos: p.pontos || [],
      nota: [p.nota, painel].filter(Boolean).join("\n\n") || null,
      link_ref: p.refLink || null, link_original: p.link || null, texto_base: p.base || null, imagens,
      formato: fmtKey(p.formato), rede: (p.canal || "Instagram").toLowerCase(), linha: nomeLinha(p.linha),
      status: STATUS_MAP[p.status] || "planejado", data: p.data || null,
    };
  });

  console.log(`Fonte: ${pecas.length} peças, ${linhas.length} linhas editoriais.`);
  const ex = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho?cliente=eq.${CLIENTE}&origem_id=not.is.null&select=id,origem_id`, { headers: H });
  let existentes = new Map();
  if (ex.ok) existentes = new Map((await ex.json()).map((r) => [r.origem_id, r.id]));
  else if (dryRun) console.warn("Aviso: colunas novas ainda não existem no banco (rode supabase/calendario-v2.sql). Simulando sem itens existentes.");
  else throw new Error("Erro lendo itens existentes (as colunas novas já existem?): " + (await ex.text()));

  const novos = itens.filter((i) => !existentes.has(i.origem_id));
  const velhos = itens.filter((i) => existentes.has(i.origem_id));
  console.log(`Novos: ${novos.length} | Já importados: ${velhos.length}${atualizar ? " (serão atualizados no conteúdo)" : " (mantidos como estão)"}`);
  itens.forEach((i) => console.log(`  ${existentes.has(i.origem_id) ? "=" : "+"} ${i.data || "sem data  "}  ${i.formato.padEnd(9)} ${i.linha.slice(0, 34).padEnd(34)} ${i.status.padEnd(10)} ${i.titulo.slice(0, 50)}`));
  if (dryRun) { console.log("\n--dry-run: nada gravado."); return; }

  if (novos.length) {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho`, { method: "POST", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify(novos) });
    if (!r.ok) throw new Error("Erro inserindo: " + (await r.text()));
    console.log(`Inseridos: ${novos.length}`);
  }
  if (atualizar) {
    let n = 0;
    for (const i of velhos) {
      const { cliente, origem_id, tipo, prioridade, status, data, ...conteudo } = i;
      const r = await fetch(`${SUPABASE_URL}/rest/v1/itens_trabalho?id=eq.${existentes.get(origem_id)}`, { method: "PATCH", headers: { ...H, Prefer: "return=minimal" }, body: JSON.stringify({ ...conteudo, atualizado_em: new Date().toISOString() }) });
      if (!r.ok) throw new Error("Erro atualizando " + origem_id + ": " + (await r.text()));
      n++;
    }
    console.log(`Atualizados (conteúdo): ${n}`);
  }
}

main().then(() => { process.exitCode = 0; }).catch((e) => { console.error("ERRO:", e.message); process.exitCode = 1; });
