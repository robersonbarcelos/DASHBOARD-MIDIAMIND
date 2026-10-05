// Sincroniza documentos de um cliente (pasta em Master-social-design-system/clients/)
// para a tabela perfil_documentos do Supabase, que alimenta a aba Perfil > Identidade.
//
// Uso:
//   node tools/sync-perfil-docs.js bnb-connect            grava
//   node tools/sync-perfil-docs.js bnb-connect --dry-run  só mostra o que gravaria
//   node tools/sync-perfil-docs.js --all                  todos os clientes do config
//
// Variável opcional MASTER_PATH aponta pra raiz do Master Social Design System
// (padrão: pasta irmã de META-ADS-RATOS).

const fs = require("fs");
const path = require("path");

const SUPABASE_URL = "https://pgqpdjtandledmrgmych.supabase.co";
const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_tFx7JYCHVE138hba9Qq4sQ_4RPnJLVv";

const MASTER = process.env.MASTER_PATH || path.resolve(__dirname, "..", "..", "Master-social-design-system");
const config = JSON.parse(fs.readFileSync(path.join(__dirname, "perfil-docs.config.json"), "utf8"));

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const alvo = args.filter((a) => !a.startsWith("--"))[0];
const slugs = args.includes("--all") ? Object.keys(config).filter((k) => !k.startsWith("_")) : alvo ? [alvo] : [];

if (!slugs.length) {
  console.error("Informe o slug do cliente ou --all. Ex: node tools/sync-perfil-docs.js bnb-connect");
  process.exit(1);
}

async function sincronizar(slug) {
  const cfg = config[slug];
  if (!cfg) { console.error(`[${slug}] sem entrada em perfil-docs.config.json`); return false; }

  const pasta = path.join(MASTER, "clients", cfg.pasta);
  if (!fs.existsSync(pasta)) { console.error(`[${slug}] pasta não encontrada: ${pasta}`); return false; }

  const linhas = [];
  let faltando = 0;
  cfg.docs.forEach((d, i) => {
    const arq = path.join(pasta, d.arquivo);
    if (!fs.existsSync(arq)) { console.warn(`[${slug}] arquivo ausente, pulando: ${d.arquivo}`); faltando++; return; }
    let conteudo = fs.readFileSync(arq, "utf8");
    let redigidos = 0;
    (cfg.redigir || []).forEach((r) => {
      const partes = conteudo.split(r.de);
      redigidos += partes.length - 1;
      conteudo = partes.join(r.para);
    });
    console.log(`[${slug}] ${d.categoria.padEnd(18)} ${d.arquivo} (${conteudo.length} chars${redigidos ? `, ${redigidos} termo(s) redigido(s)` : ""})`);
    linhas.push({ cliente: slug, arquivo: d.arquivo, titulo: d.titulo, categoria: d.categoria, ordem: i, conteudo, atualizado_em: new Date().toISOString() });
  });

  if (dryRun) { console.log(`[${slug}] dry-run: ${linhas.length} documento(s), nada gravado.`); return true; }
  if (!linhas.length) { console.error(`[${slug}] nenhum documento pra gravar.`); return false; }

  const resp = await fetch(`${SUPABASE_URL}/rest/v1/perfil_documentos?on_conflict=cliente,arquivo`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: "Bearer " + SUPABASE_PUBLISHABLE_KEY,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(linhas),
  });
  if (!resp.ok) { console.error(`[${slug}] erro ${resp.status}: ${await resp.text()}`); return false; }
  console.log(`[${slug}] ok: ${linhas.length} documento(s) gravado(s)${faltando ? `, ${faltando} ausente(s)` : ""}.`);
  return true;
}

(async () => {
  let ok = true;
  for (const s of slugs) ok = (await sincronizar(s)) && ok;
  process.exitCode = ok ? 0 : 1;
})();
