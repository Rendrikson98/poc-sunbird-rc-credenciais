// Falha (exit 1) se a árvore de dependências contiver pacotes que comprometeriam a independência do verificador.
import { execSync } from 'node:child_process';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const PROIBIDOS = [/^@digitalbazaar\//, /^jsonld$/, /^jsonld-signatures$/, /^jose$/, /^did-jwt-vc$/, /^did-jwt$/,
  /^vc-revocation-list$/, /^@transmute\//, /^@digitalcredentials\//, /^rdf-canonize$/];

export function auditar(raiz = dirname(fileURLToPath(import.meta.url))) {
  // npm ls sai com código != 0 em árvores com problemas; ainda assim o JSON é útil.
  let saida;
  try { saida = execSync('npm ls --all --json', { cwd: raiz, encoding: 'utf8', maxBuffer: 1 << 26 }); }
  catch (e) { saida = e.stdout; }
  const achados = new Set(), vistos = new Set();
  const andar = (deps = {}) => {
    for (const [nome, d] of Object.entries(deps)) {
      vistos.add(`${nome}@${d.version}`);
      if (PROIBIDOS.some((r) => r.test(nome))) achados.add(`${nome}@${d.version}`);
      andar(d.dependencies);
    }
  };
  andar(JSON.parse(saida).dependencies);
  return { achados: [...achados], total: vistos.size };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { achados, total } = auditar();
  if (achados.length) { console.error('FALHA: pacotes proibidos na árvore:', achados.join(', ')); process.exit(1); }
  console.log(`OK: ${total} pacotes distintos, nenhum proibido.`);
}
