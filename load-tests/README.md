# Testes de carga (k6) das POCs de credenciais

Decisões e justificativas: [DECISOES.md](DECISOES.md). Resultados e conclusões da rodada de 25 e 26/11: [RESULTADOS.md](RESULTADOS.md). Este arquivo diz como preparar e rodar, e documenta a lib.
**Todos os comandos rodam a partir de `load-tests/`** (os caminhos de `resultados/` e `.dados/` são relativos a ele).

## Pré-requisitos

- k6 v2.4+ (`"/c/Program Files/k6/k6.exe"` se não estiver no PATH) e Node 22 (os scripts de seed usam só a biblioteca padrão e `fetch`).
- Backend no ar (identity 3332, credential-schema 3333, credential 3000, oid4vc 3400), a gestão escolar em `http://localhost:5070` com `GE_DELAY_MS=0`
  e a Universidade DPI em `http://localhost:5050` (`node credential-ui/serve.mjs`). Outras bases: `GE_URL`, `DPI_URL`.

## Preparar os dados (seed)

```
node seed/ge-seed.mjs --alunos 5000 --emitir-escolar     # zera a gestão escolar e semeia (D06). ~20 s
node seed/dpi-seed.mjs                                   # prepara a Universidade DPI (idempotente). <1 s
```

`ge-seed.mjs`: `--alunos N` (5000), `--concluintes M` (= alunos; matrículas de 2025 concluídas, sem certificado, para o G2),
`--emitir-escolar` (emite em lote a Credencial Escolar e espera a fila), `--sem-reset`, `--disciplinas K` (notas por aluno, 4),
`--linhas-por-lote L` (10000), `--semente S`. Mantém a emissão automática desligada (`PUT /dados/ge/config`). Grava `.dados/*.csv` e `.dados/ge-seed.json`.
**Zerar revoga o que foi emitido** (a gestão escolar não tem outro modo de zerar).
`dpi-seed.mjs`: `--alunos N` (100) alunos fictícios com 8 períodos. Grava `.dados/dpi.json`. As claims trazem `validoAte` do semestre atual: rode de novo se o semestre virar.

Formato de `.dados/ge-seed.json`:
`{ geradoEm, geUrl, anoLetivo (2026), anoConcluintes (2025), alunos, concluintesTotal, emitiuEscolar, tempos_ms, dbJsonMB,
confianca: { issuerDid, escolar: { schemaId, version, vct }, certificado: { schemaId, version } },
escolares: [{ cpf, nascimento, emissaoId, numeroMatricula, escola, turma }],   // Credencial Escolar emitida (pronta para resgate)
concluintes: [{ cpf, nascimento, escola, turma }],                              // matrícula 2025 concluída, SEM certificado (o G2 emite)
semCredencial: [...] }`   // só sem --emitir-escolar

Formato de `.dados/dpi.json`:
`{ geradoEm, dpiUrl, issuerDid, issuerNome, credencial: { schemaId, version, vct, nomeSchema },
diploma: { schemaId, version, templateId, templateIdEn, nomeSchema }, validoAte,
alunos: [{ matricula, cpf, nomeCompleto, claims (montarClaims, 8 períodos), claimsDiploma (montarClaimsDiploma) }] }`

## Monitor (CPU e memória)

```
node monitor/coletar.mjs --rotulo g1-carga --duracao 420          # em outro terminal, junto do k6
```
`--intervalo 5` (s), `--portas 5070,5050`. Grava `resultados/monitor-<rotulo>-<timestamp>.csv` com `ts,fonte,nome,cpu_pct,mem_mb`
(`docker`: `docker stats`; `node`: processo que escuta na porta; `cpu_pct` 100 = 1 núcleo). Sem `--duracao`, roda até Ctrl+C.

## Autoteste da lib

```
k6 run lib/autoteste.js        # 1 VU, 1 iteração: escolar, resgate do APP, certificado (ldp_vc), DPI (RU e estágio)
AUTOTESTE_CERT=0 k6 run lib/autoteste.js   # sem emitir o certificado (que consome um concluinte do G2)
```

## Como escrever um cenário

```js
import { SharedArray } from 'k6/data';
import { montarScenarios, limites, OPCOES_BASE } from '../lib/perfis.js';
import { criarFluxo } from '../lib/fluxo.js';
import { criarResumo } from '../lib/resumo.js';
import { ofertaGe } from '../lib/emissor.js';
import { receber } from '../lib/carteira.js';

const escolares = new SharedArray('escolares', () => JSON.parse(open('../.dados/ge-seed.json')).escolares); // SharedArray: 1 cópia para todos os VUs
const fluxo = criarFluxo('g1_resgate');                       // métricas fluxo_g1_resgate_ms / _ok (criar no init)
export const options = { ...OPCOES_BASE, scenarios: montarScenarios('g1_resgate'), thresholds: limites([{ id: 'g1_resgate', tipo: 'interativo' }]) };
export default async function () {                            // async: a carteira usa crypto.subtle
  const e = escolares[Math.floor(Math.random() * escolares.length)];
  await fluxo.executar(async () => receber(ofertaGe(e.emissaoId, e.cpf, e.nascimento).qr_data));
}
export const handleSummary = criarResumo('g1');
```

Rode: `PERFIL=carga k6 run cenarios/g1.js` (padrão `smoke`). Sobrescritas: `TAXA` ou `TAXA_<ID>` (it/s), `DURACAO` (patamar; no estresse, o total), `SUBIDA`, `VUS_MAX`, `LOTE` (G2).
Para passar dados do `setup()` aos VUs: `export async function setup()` pode ser async e devolver JSON puro (entradas da carteira, com chaves em JWK, valem).

## API da lib (`lib/`)

**`perfis.js`**
- `PERFIL`, `PERFIS`: perfil atual (`__ENV.PERFIL`, padrão `smoke`) e lista válida.
- `TAXAS`: tabela `{ <fluxo>: { smoke, carga, pico, estresse } }` em iterações/s, com a origem de cada número em D05. Fluxos: `g1_resgate, g3_validacao, g4_validacao, g4_pdf, g5_leitura, u1_restaurante, u2_resgate, u3_candidatura, u4_pdf, u4_validacao`.
- `taxaDe(id)`: taxa efetiva do fluxo no perfil atual (com sobrescritas de env).
- `montarScenarios(fluxos)`: `options.scenarios`; `fluxos` = `'id'`, ou lista de `'id'` / `{ id, exec }` (`exec` = função exportada). Executor `constant-arrival-rate` (smoke) ou `ramping-arrival-rate` (demais), unidade de 10 s.
- `limites([{ id, tipo }])`: thresholds de D08; `tipo` = `interativo | restaurante | validacao | pdf`. Vazio no estresse.
- `loteDe('g2')`, `LOTES`, `scenarioUnico(exec?, maxDuration?)`: lote único do G2 (1 VU, 1 iteração).
- `OPCOES_BASE`: `summaryTrendStats` com p99.

**`http.js`**
- `GE_URL`, `DPI_URL`, `GE_OID4VC`, `DPI_OID4VC`, `apiGe(svc)`, `apiDpi(svc)`: bases (`svc` = identity|schema|credential|oid4vc).
- `get(url, opts)`, `post(url, corpo, opts)`, `put(url, corpo, opts)`: JSON; devolvem o corpo já interpretado; lançam `Error` com etapa, URL, status e 300 caracteres do corpo se o status não estiver em `opts.ok` (padrão `[200]`).
- `bruto(metodo, url, corpo, opts)`: não lança por status; devolve `{ status, dados, res }`. `opts`: `{ name (tag da etapa), ok, token, headers, tags, timeout, binario }`.

**`jwt.js`** (`gerarChave`, `assinarES256`, `verificarES256` são async)
- `b64url(x)`, `b64urlJson(obj)`, `b64urlTexto(s)`, `b64urlBytes(s)`, `sha256b64url(texto)`: codificação.
- `gerarChave()`: `{ publicJwk, privateJwk }` P-256. `didJwk(publicJwk)`: `did:jwk:...`.
- `assinarES256(privateJwk, header, payload)`: JWS compacto. `verificarES256(jws, publicJwk)`: boolean.
- `parseSdJwt(compacto)`: `{ issuerJwt, header, payload, disclosures: [{ raw, name, value }] }`. `revelacoesConferem(parsed)`: boolean.

**`carteira.js`** (`receber` e `apresentar` são async: o cenário precisa de `export default async function`)
- `receber(qrOuOferta, { oid4vcBase, tag, conferirEmissor })`: resgate OID4VCI; devolve a entrada da carteira (JSON puro, com `holderPrivateJwk`).
- `lerPedido(qr, { oid4vcBase, tag })`: síncrona; lê o pedido OID4VP (`client_id, nonce, state, dcql_query`).
- `apresentar(entrada, pedido, { campos, queryId, oid4vcBase, tag })`: SD-JWT (só as revelações pedidas + KB-JWT) ou ldp_vc (JWT-VP); posta em `/vp/response`.
- `camposPedidos(consultaDcql)`: nomes dos campos de uma consulta DCQL.

**`verificador.js`** (lado do verificador, síncrono)
- `dcqlEscolar(vct, campos)`, `dcqlCertificado(campos)`, `CAMPOS_GE`, `dcqlRestaurante(vct)`, `dcqlEstagio(vct)`: o DCQL das páginas.
- `criarPedido(oid4vcBase, dcql)`: `{ transactionId, qr }`. `statusPedido(oid4vcBase, tx)`: `{ status, checks, claims, ... }`. `verificacaoOk(st)`: `{ ok, ruins, checks }`.
- `statusCredencial(credentialBase, jti)`: `'ISSUED' | 'REVOKED' | null` (a consulta de revogação dos verificadores). `descobrirConfianca(raizUrl, nomeSchema, formato)`: `{ schemaId, version, trustedDid, vct }`.

**`emissor.js`** (lado emissor, síncrono)
- DPI: `ofertaDpi(dpi, aluno)` (oferta da Credencial Acadêmica como a Secretaria), `emitirDiploma(dpi, aluno)` (credencial `.id`), `pdfDiploma(dpi, credencialId)`.
- Gestão escolar: `compartilharGe(emissaoId)`, `consultaGe(cpf, nascimento)`, `ofertaGe(emissaoId, cpf, nascimento)`, `confirmarResgateGe(...)`: as rotas do Módulo de Credenciais e do APP.

**`fluxo.js`**: `criarFluxo(id)` (no init) devolve `{ executar(fn) }`; mede o fluxo inteiro em `fluxo_<id>_ms` (Trend) e `fluxo_<id>_ok` (Rate) e devolve `{ ok, valor, erro }` sem relançar.

**`resumo.js`**: `criarResumo(cenario)` para `export const handleSummary`: grava `resultados/<cenario>-<perfil>-<timestamp>.json` e `.txt` e imprime o texto. Sem rede (sem jslib).

## Cenários da Universidade DPI

Pré-requisitos comuns: backend e Universidade DPI (`http://localhost:5050`) no ar e `node seed/dpi-seed.mjs` executado. Comando: `PERFIL=<smoke|carga|pico|estresse> k6 run cenarios/<u>.js` (a partir de `load-tests/`). Decisões: DECISOES.md, DU01 a DU08.

| Cenário | O que mede | Taxa (carga / pico / estresse) | Limite |
|---|---|---|---|
| `u1.js` RU no almoço | fluxo da catraca: pedido, apresentação, status, revogação por jti e regra de acesso; mais totens de fundo (polling 1,5 s, renovação 270 s) | 1,7 / 3,5 / até 20 por s | p95 < 2 s |
| `u2.js` início do semestre | oferta da Secretaria, resgate na carteira e detecção do recebimento pela Secretaria | 0,5 / 2,5 / até 15 por s | p95 < 2 s (carga), 5 s (pico) |
| `u3.js` prazo do estágio | pedido do portal com histórico completo (8 períodos), apresentação, revogação e aceitação | 0,2 / 1 / até 8 por s | p95 < 2 s (carga), 5 s (pico) |
| `u4.js` colação | dois fluxos: `pdf` (wkhtmltopdf, confere `%PDF` e paisagem) e `validacao` (visita à página pública) | PDF 0,3 / 2 / 10; validação 0,3 / 1 / 10 por s | PDF p95 < 5 s; validação p95 < 1 s |

Variáveis extras: `u1.js` `TOTENS` (nº de totens de fundo; `0` desliga) e `CREDENCIAIS` (padrão 20); `u3.js` `CREDENCIAIS`; `u4.js` `DIPLOMAS` (padrão 30, emitidos no `setup()`). Sobrescritas gerais (`TAXA_U1_RESTAURANTE`, `DURACAO`, `SUBIDA`, `VUS_MAX`) valem como na seção "Como escrever um cenário". Ids de taxa: `u1_restaurante`, `u2_resgate`, `u3_candidatura`, `u4_pdf`, `u4_validacao`.

## Cenários da gestão escolar

Pré-requisitos comuns: backend e gestão escolar (`http://localhost:5070`, `GE_DELAY_MS=0`) no ar e `.dados/ge-seed.json`. Comando: `PERFIL=<smoke|carga|pico|estresse> k6 run cenarios/<g>.js` (a partir de `load-tests/`). Decisões: DECISOES.md, DG01 a DG08. Definições e taxas: D05.

| Cenário | O que mede | Taxa (carga / pico / estresse) | Limite |
|---|---|---|---|
| `g1.js` resgate em massa | APP: consulta CPF+nascimento, oferta, token, credencial com prova de posse, confirmação | 4,3 / 13 / até 45 por s | p95 < 2 s (carga), 5 s (pico) |
| `g2.js` lote de fim de ano | tempo até esvaziar a fila do lote de certificados, vazão (cert/min), falhas, extrapolação p/ 730 mil | não é taxa: 1 disparo (lote = concluintes semeados) | sem falhas |
| `g3.js` Portal de Serviços (transporte) | pedido OID4VP, apresentação, status, emissor, revogação; 50 carteiras no `setup()` (`G3_CARTEIRAS`) | 5 / 15 / até 50 por s | p95 < 2 s (carga), 5 s (pico) |
| `g4.js` validação pública e PDF | `validar` (3 GETs como a página) e `pdf` (`/dados/certificados/<id>/pdf`); certificados do G2 ou emitidos no `setup()` (`G4_CERTS`, 50) | validação 2 / 5 / 20; PDF 1 / 3 / 10 por s | validação p95 < 1 s; PDF p95 < 5 s |
| `g5.js` operadores durante um lote | leituras das telas (alunos, detalhe, config, emissões) com o lote de certificados rodando; vigia da fila | 10 / 30 / 100 por s | p95 < 2 s (carga), 5 s (pico) |

Seed por cenário (zera a base):

```
# G1, G3: base padrão
node seed/ge-seed.mjs --alunos 5000 --emitir-escolar                    # carga (pico: --alunos 20000)
# G2, G5: o lote é o nº de concluintes
node seed/ge-seed.mjs --alunos 100  --concluintes 50 --emitir-escolar   # smoke (lote de 50)
node seed/ge-seed.mjs --alunos 5000 --concluintes 5000 --emitir-escolar # carga (lote de 5.000)
node seed/ge-seed.mjs --alunos 20000 --concluintes 20000 --emitir-escolar # pico (lote de 20.000)
# G4: roda depois do G2 (reusa os certificados); sozinho, basta ter concluintes (emite G4_CERTS no setup)
```

G2 e G5 consomem os concluintes: semeie de novo antes de repetir. Ordem sugerida: seed padrão, G1, G3; seed com concluintes, G2, G4; seed de novo, G5. O G5 deve usar `DURACAO` maior que o tempo do lote medido no G2 para as leituras cobrirem o lote inteiro. Variáveis extras: `G3_CARTEIRAS`, `G4_CERTS`, `LOTE` (só para o aviso do G2/G5; vale o seed).

## Cenários combinados e execução do plano

**`cenarios/m1.js`** (D05 M1): U1 `pico` com os totens de fundo + G2 disparando um lote de certificados ao mesmo tempo. Reaproveita `u1.js` e `g2.js`. Métrica principal: p95 do U1 (`m1_u1_ms{fase:lote}` e `fluxo_u1_restaurante_ms`) contra o U1 pico isolado; o resumo traz também tamanho, tempo e vazão do lote. Duração do patamar: 10 min (cobre o lote de 5.000, ~8-9 min; `DURACAO` sobrescreve; `LOTE_MIN` = janela da fase `lote`, padrão 9). Seed: `ge-seed.mjs --alunos 5000 --concluintes 5000 --emitir-escolar` e `dpi-seed.mjs --alunos 2000`; o lote consome os concluintes. Rodar: `bash executar.sh m1 pico LOTE=5000` (smoke: seed `--alunos 100 --concluintes 50`, `bash executar.sh m1 smoke LOTE=50`, e depois reponha a base de 5.000).

**`cenarios/m2.js`** (D05 M2, soak): G1 + G3 + U1 (4 totens) a 50% da taxa de `carga` por 30 min (+1 min de subida). Métricas por fluxo separadas (`fluxo_g1_resgate_*`, `fluxo_g3_validacao_*`, `fluxo_u1_restaurante_*`); o resumo compara o p95 dos três terços (`m2_<fluxo>_ms{fase:f1|f2|f3}`). A memória vem do monitor. Rodar: `bash executar.sh m2 soak` (curto: `bash executar.sh m2 soak DURACAO=3m`). Não consome concluintes.

**`executar.sh`**: `bash executar.sh <cenario> <perfil> [VAR=valor ...]`. Liga o monitor (`resultados/monitor-<cenario>-<perfil>-<ts>.csv`), roda o k6, desliga o monitor (mesmo com falha), grava `resultados/<cenario>-<perfil>-<ts>.log` e devolve o código do k6 (99 = threshold violado). O k6 também grava o `.json` e `.txt` do resumo.

**`plano.sh`**: executa o plano L03 (DECISOES.md) sem supervisão: `bash plano.sh` (A→E) ou `bash plano.sh A C`; `PLANO_ENSAIO=1 bash plano.sh` imprime os passos sem executar. Variáveis: `PAUSA` (s entre execuções, 30), `G5_PICO_DURACAO` (40m). Grava `resultados/plano-<ts>.log` com início, fim, código e duração de cada seed e execução (e o tamanho do `db.json` depois de cada seed). Uma falha não interrompe o plano; no fim lista os problemas. Decisões: DM01 a DM07. Nunca rode dois planos ou duas execuções ao mesmo tempo.

Duração estimada (inclui seeds, 12 s de monitor e 30 s de pausa por execução; k6 sem a subida inclusa nos 5-6 min dos perfis):

| Bloco | Conteúdo | Estimativa |
|---|---|---|
| A | seed + G1/G3/G2 carga, G4 carga/pico/estresse, G1/G3 estresse | ~1 h 10 min |
| B | seed + G5 carga (11 min) | ~15 min |
| C | seed DPI + U1 x3, U2 x2, U3 x2, U4 x3 | ~1 h 15 min |
| D | 2 seeds de 20.000 (alguns min cada) + G1/G3 pico + G2 pico (lote 20.000, ~35-45 min) + G5 pico (40 min) | ~1 h 50 min |
| E | seeds + M1 (~11 min) + M2 (~32 min) | ~50 min |
| Total | | ~5 h 20 min |

Resultados: `resultados/` (logs, `.json`/`.txt` de resumo, CSVs do monitor, `plano-<ts>.log`); fora do git.
