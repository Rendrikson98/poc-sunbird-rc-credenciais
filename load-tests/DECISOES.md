# Testes de carga (k6): registro de decisões

Documento-mestre dos testes de carga das duas POCs. Cada decisão tem um número
(D01, D02, ...), o que foi decidido e o porquê. Decisões tomadas durante a
implementação são acrescentadas no fim, na seção "Decisões de implementação".

## Contexto medido antes de decidir

- Máquina de teste: notebook Windows 11, 8 núcleos lógicos, 15,7 GB de RAM. O k6,
  as duas POCs (Node) e o backend (6 containers Docker) rodam **na mesma máquina**.
- k6 v2.4.0 (instalado via `winget install GrafanaLabs.k6`).
- O k6 assina ES256 nativamente (`crypto.subtle`, ECDSA P-256, assinatura de
  64 bytes no formato IEEE P1363, ~1 ms). Conferido antes de começar.
- Gestão escolar: a emissão em lote usa **uma fila com um único trabalhador**
  (`gestao-escolar/lib/emissao.mjs`, `trabalhar()`), e o estado inteiro fica num
  único `dados/db.json`, regravado por inteiro no máximo a cada 300 ms
  (`lib/db.mjs`). As buscas em `db.emissoes` são lineares. Com 550 alunos o
  arquivo já tem 1,2 MB.
- Universidade DPI: a lógica fica no navegador; o servidor `serve.mjs` só serve
  as páginas e faz proxy (`/api/*`) para o backend.
- Backend: o `oid4vc-service` guarda ofertas e pedidos de apresentação em
  memória (`SESSION_STORE=memory`).

## Números de referência

| Referência | Valor | Fonte |
|---|---|---|
| Matrículas na rede pública de Alagoas (2024) | ~730 mil | [MEC, panorama da rede pública 2024 (AL)](https://www.gov.br/mec/pt-br/centrais-de-conteudo/infograficos/panorama-rede-publica-eb-2024/documentos/al.pdf) |
| Matrículas na rede pública de Alagoas (2023) | ~760 mil | idem |
| Estudantes da UFAL (graduação presencial) | ~26 mil | [Estratégia Vestibulares](https://vestibulares.estrategia.com/portal/enem-e-vestibulares/ufal-sisu-cursos-vagas-como-ingressar-e-muito-mais/), [Quero Bolsa](https://querobolsa.com.br/ufal-universidade-federal-de-alagoas) (sem data) |
| Vagas Sisu UFAL 2024 | 5.423 | [TNH1](https://www.tnh1.com.br/noticia/nid/ufal-abrira-inscricao-para-5423-vagas-no-sisu-2024/) |
| Refeições por dia no RU da UFAL | não encontrado | estimativa (D05) |
| Diplomas expedidos por ano na UFAL | não encontrado | estimativa (D05) |

## D01. Estrutura

```
load-tests/
  DECISOES.md        este registro
  README.md          como preparar e rodar
  RESULTADOS.md      resultados consolidados das execuções
  lib/               código comum (perfis, http, carteira OID4VCI/OID4VP, JWT)
  seed/              scripts Node que preparam os dados antes dos testes
  cenarios/          um script k6 por cenário (g1..g5, u1..u4, m1, m2)
  monitor/           coleta de CPU/memória dos containers durante os testes
  resultados/        saída bruta de cada execução (fora do git)
  .dados/            CSVs gerados pelo seed (fora do git)
```

Por quê: um arquivo por cenário deixa cada teste legível sozinho; o que é
comum (principalmente a carteira, que tem criptografia e protocolo) fica em um
lugar só, para não haver duas implementações divergentes do OID4VCI/OID4VP.

## D02. O k6 faz o papel do cliente real, passando pelos servidores das POCs

Os testes chamam as mesmas URLs que o navegador chamaria: `http://localhost:5070`
(gestão escolar: `/dados/*` e o proxy `/api/*`) e `http://localhost:5050/api/*`
(Universidade DPI). Não chamam o backend direto.

Por quê: é o caminho real das requisições. O proxy Node e o servidor da gestão
escolar fazem parte do sistema que está sendo medido. A exceção são as chamadas
que no sistema real vêm de outro lugar (por exemplo, a URL de oferta que o QR
carrega), que seguem a URL que o próprio sistema devolve.

## D03. A carteira roda dentro do k6

A carteira (OID4VCI pre-authorized code + prova de posse ES256; OID4VP com
SD-JWT + KB-JWT, e `ldp_vc` em JWT-VP) é reimplementada em `lib/` com a Web
Crypto do k6, seguindo exatamente `gestao-escolar/jornada/app.js` e
`credential-ui/wallet.js`.

Por quê: o k6 assina ES256 nativamente (conferido); sem serviço auxiliar, cada
aluno virtual gera a própria chave, como o celular real faz. Uma chave nova por
resgate (como o APP faz) custa ~1 ms, então não distorce a medida.

## D04. Perfis de carga

Todo cenário aceita `PERFIL` (variável de ambiente):

| Perfil | Para quê | Forma |
|---|---|---|
| `smoke` | provar que o script funciona | 1 a 2 usuários, ~30 s |
| `carga` | dia normal de uso intenso | taxa realista constante, 5 min (após 1 min de subida) |
| `pico` | o momento mais cheio do ano | ~3x a taxa de `carga`, subida rápida, 5 min |
| `estresse` | achar o limite | taxa crescente até ~10x `carga` em 10 min |
| `soak` | uso prolongado (só M2) | taxa de `carga` reduzida, 30 min |

Executor: `ramping-arrival-rate` / `constant-arrival-rate` (taxa de chegada).
Por quê: no mundo real os alunos chegam no ritmo deles, independentemente de o
sistema estar lento. Com número fixo de usuários (closed model), o sistema lento
receberia menos pedidos e o teste esconderia o problema.

## D05. Taxas por cenário (derivadas dos números de referência)

As contas estão aqui para poderem ser revisadas. Todas ficam em
`lib/perfis.js` e podem ser ajustadas sem mexer nos cenários.

**G1. Resgate na carteira (gestão escolar).** Backend serve o estado inteiro:
730 mil alunos; 40% resgatam na primeira semana; o 1º dia concentra 35% da
semana; a hora de pico concentra 15% do dia:
730.000 × 0,40 × 0,35 × 0,15 ≈ 15.300 resgates/h ≈ **4,3/s** (`carga`).
`pico`: 13/s (divulgação na TV/WhatsApp concentra a procura). `estresse`: até 45/s.

**G2. Emissão em lote no fim do ano letivo.** Todo aluno que concluiu o ano
recebe um Certificado de Conclusão (assinado na emissão). No estado, ~730 mil;
uma rede municipal grande ou uma gerência regional emite de uma vez na casa de
milhares. Lote de `carga`: **5.000 certificados**; `pico`: **20.000**; `smoke`: 50.
Mede o tempo até o lote terminar e a vazão (certificados/min), e extrapola para
730 mil. Aqui a carga não é taxa de chegada: é um disparo e a medição do
esvaziamento da fila.

**G3. Verificação no Portal de Serviços (passe do transporte).** Pico da manhã
(6h30 às 7h30) numa capital: ~30 mil alunos validam o passe na hora de pico
≈ 8,3/s. `carga`: **5/s**; `pico`: 15/s; `estresse`: até 50/s.

**G4. Validação pública e PDF do certificado.** Famílias e escolas validam e
baixam o certificado no fim do ano. `carga`: **2 validações/s + 1 PDF/s**;
`pico`: 5/s + 3/s; `estresse`: PDF crescente até falhar (wkhtmltopdf é o
suspeito principal).

**G5. Operadores navegando durante um lote.** Uma rede com ~100 escolas, um
operador por escola atualizando as listas a cada 10 s ≈ **10 leituras/s**, ao
mesmo tempo que um lote de 5.000 certificados é processado.

**U1. Restaurante Universitário no almoço.** UFAL ~26 mil estudantes; estimativa
de ~6.000 almoços entre 11h00 e 13h00 (o número oficial não foi encontrado):
6.000 / 120 min ≈ 0,8/s; a meia hora mais cheia tem ~2x isso. `carga`:
**1,7/s** (8 totens); `pico`: 3,5/s (fila na hora da saída das aulas);
`estresse`: até 20/s. Meta de experiência: catraca responde em p95 < 2 s.

**U2. Início do semestre (resgate da Credencial Acadêmica).** Depois do e-mail
da secretaria, ~2.000 alunos resgatam em 15 min ≈ 2,2/s. `carga`: **0,5/s**;
`pico`: 2,5/s; `estresse`: até 15/s.

**U3. Fim do prazo do estágio.** ~1.500 candidaturas nas últimas 3 horas, metade
na última hora ≈ 0,2/s. `carga`: **0,2/s**; `pico`: 1/s; `estresse`: até 8/s.
A apresentação carrega o histórico completo (8 períodos), maior que a do RU.

**U4. Colação de grau.** Estimativa de ~3.500 formados/ano (número oficial não
encontrado); no dia da colação, ~500 baixam o PDF na hora seguinte e
empregadores validam. `carga`: **0,3 PDF/s + 0,3 validação/s**; `pico`: 2 PDF/s
+ 1 validação/s; `estresse`: PDF crescente até falhar.

**M1. Carga mista.** U1 `pico` + G2 `carga` ao mesmo tempo (almoço no RU no mesmo
dia em que a rede emite certificados). Mede se uma POC degrada a outra.

**M2. Soak.** G1 + G3 + U1 a 50% da taxa de `carga`, 30 min, com coleta de
memória do `oid4vc-service` (sessões em memória) e do servidor da gestão
escolar.

## D06. Tamanho da base de alunos (seed)

A taxa de chegada vem do tamanho real (D05), mas a base semeada no servidor da
gestão escolar é menor: `carga` usa **5.000 alunos**, `pico` **20.000**. O
resgate pode ser repetido para o mesmo aluno (cada repetição gera uma nova cópia
na carteira, como no APP), então a base não precisa ter 730 mil alunos para
receber a taxa de 730 mil.

Por quê: o servidor guarda tudo num `db.json` regravado por inteiro; uma base de
730 mil não cabe nesse desenho e o teste só mostraria isso. Medir com 5 mil e 20
mil mostra **como** o custo cresce com a base, que é a informação útil para
decidir se o desenho precisa mudar. CPFs gerados com prefixo `9` e dígitos
verificadores válidos, para não colidir com os exemplos (`1`, `7`, `8`).

## D07. Configuração do ambiente durante os testes

- Gestão escolar roda com `GE_DELAY_MS=0`. A pausa padrão (500 ms) existe só para
  a demonstração; com ela o teste mediria a pausa, não o sistema.
- O backend é o da branch `poc-local`, sem ajustes de desempenho.
- Antes de cada cenário da gestão escolar que depende de base limpa, o seed
  zera os dados (`POST /dados/reset`) e semeia de novo.
- A Universidade DPI não tem como zerar; os testes só acrescentam dados.

## D08. Critérios de aprovação (thresholds)

Cada cenário declara thresholds no k6. Valores iniciais:

- erros HTTP < 1% em `carga` e `pico`;
- fluxos interativos (resgate, apresentação, RU): p95 do fluxo inteiro < 2 s em
  `carga`, < 5 s em `pico`; RU < 2 s nos dois;
- validação pública: p95 < 1 s; PDF: p95 < 5 s;
- `estresse` não tem threshold de aprovação: o objetivo é registrar onde quebra.

Métricas customizadas por fluxo (`Trend` do tempo do fluxo inteiro, `Rate` de
sucesso do fluxo), além das métricas HTTP com tag `name` por etapa.

## D09. Coleta de recursos

`monitor/` amostra `docker stats` a cada 5 s em CSV durante a execução, mais o
uso de memória do processo Node da gestão escolar. Por quê: o k6 mostra o
sintoma (latência); a coleta mostra quem está saturado (CPU do
`credential`/`identity`, memória do `oid4vc-service`).

## D10. Resultados

Cada execução grava `resultados/<cenario>-<perfil>-<data>.json` (resumo do k6,
via `handleSummary`) e o texto do resumo. Os números que importam são
consolidados à mão em `RESULTADOS.md`. Os brutos ficam fora do git.

## D11. Equipe e divisão do trabalho

O modelo principal decide, revisa e consolida; a implementação é delegada a
subagentes de custo menor (Sonnet), porque é código de protocolo e
criptografia em que um erro silencioso invalidaria a medição.

1. **Fundação** (1 agente): `lib/`, `seed/`, `monitor/`, smoke de um fluxo de
   ponta a ponta. Vem antes porque todos dependem dele.
2. **Cenários** (2 agentes em paralelo): gestão escolar (G1 a G5) e
   Universidade DPI (U1 a U4), cada um validando com `smoke`.
3. **Combinados** (M1, M2) e **execução** dos perfis, em sequência (rodar em
   paralelo contaminaria as medições).

## D12. O que fica fora

- Teste de interface no navegador (k6 browser): os gargalos estão no backend e
  nos servidores; o navegador só adicionaria custo ao gerador de carga.
- Capacidade de produção: tudo roda num notebook. Os números servem para
  comparar cenários e achar gargalos, não para dimensionar servidores.

## Decisões de implementação

(acrescentadas durante o trabalho)

**DF01. A carteira é assíncrona.** `receber()` e `apresentar()` (e `gerarChave`/`assinarES256`) usam `crypto.subtle`: os cenários usam `export default async function` e `await`. `setup()` também pode ser `async` (testado no k6 2.4). Por quê: o Web Crypto do k6 só tem API assíncrona; o k6 aceita os dois.

**DF02. Estado da carteira = JSON puro.** A entrada devolvida por `receber()` leva as chaves em JWK (`holderPrivateJwk`, `holderPublicJwk`) e o `oid4vcBase`; pode ser criada no `setup()` e passada aos VUs. `holderDid` = `did:jwk:` + base64url do JSON `{kty,crv,x,y}` (mesmo cálculo do APP; o oid4vc aceitou a apresentação ldp_vc com ele). Por quê: o k6 só serializa JSON entre `setup()` e VUs; igualar o DID ao do APP evita rejeição no `holderBinding`.

**DF03. Erros e status esperados.** `get/post/put` lançam `Error` com etapa, método, URL, status e 300 caracteres do corpo. `opts.ok` (padrão `[200]`) vira `responseCallback` do k6, então `http_req_failed` conta só o que foge do esperado. Cada requisição leva `name` fixo por etapa (`oid4vci_oferta`, `oid4vci_token`, `oid4vci_credencial`, `identity_resolver_did`, `oid4vp_pedido`, `oid4vp_resposta`, `vp_pedido_criar`, `vp_status`, `ge_*`, `dpi_*`); `opts.tag` põe um prefixo. Por quê: separar etapas nas métricas sem cardinalidade explosiva de URLs.

**DF04. Taxa em unidade de 10 s.** O k6 exige taxa inteira; `perfis.js` converte para iterações por 10 s (mínimo 0,1/s). VUs: `preAllocated = max(2, 2 x taxa)`, `maxVUs = max(20, 10 x taxa)` (ou `VUS_MAX`). Estresse = 5 degraus iguais de 20%, 40%...100% da taxa máxima (2 min cada, 10 min no total; `DURACAO` sobrescreve o total). Se o gerador saturar, o k6 registra `dropped_iterations`: conferir no resumo antes de culpar o servidor.

**DF05. Taxas que D05 não dá.** smoke = 0,5/s em todos os fluxos (30 s). G5: pico 30/s e estresse 100/s (3x e 10x). Estresse de G4 (validação 20/s, PDF 10/s) e U4 (validação 10/s, PDF 10/s) = 10x a carga, pois D05 só diz "crescente até falhar". Soak = 50% da carga (M2) quando o fluxo não declara outro valor. Por quê: manter a regra de D04 (pico ~3x, estresse ~10x).

**DF06. Resumo sem jslib.** `lib/resumo.js` gera o `.txt` por conta própria (médias/percentis, contadores, thresholds) em vez de importar `jslib.k6.io`, para funcionar sem rede. `OPCOES_BASE.summaryTrendStats` inclui p99.

**DF07. A carteira confere o emissor por padrão.** `receber()` valida as revelações e a assinatura do emissor resolvendo o DID (`/api/identity/did/resolve/...`), como a carteira real; `conferirEmissor:false` desliga. Faz **uma** resolução de DID (a carteira real faz duas: assinatura e nome do emissor). Por quê: manter a carga no `identity` sem duplicar de graça; a diferença é de uma requisição por resgate.

**DF08. URLs reescritas para a base do teste.** `receber`/`lerPedido` trocam `https?://host/(oid4vc|vp)/...` por `<oid4vcBase>/...` (D02). Bases: `GE_OID4VC` (`:5070/api/oid4vc`) e `DPI_OID4VC` (`:5050/api/oid4vc`); o `identity` é derivado da mesma base.

**DF09. Lib além do pedido.** `lib/fluxo.js` (métricas por fluxo de D08), `lib/verificador.js` (DCQL das páginas, criar/ler pedido, status, revogação) e `lib/emissor.js` (oferta da Secretaria DPI, diploma, compartilhar/oferta do APP). Por quê: todos os cenários precisam exatamente disso e, sem lib, cada agente reescreveria o DCQL.

**DF10. Seed da gestão escolar.** Alunos ativos de 2026 (CPFs `9` + sequência, faixa 1..N) e concluintes de 2025 em CPFs distintos (faixa 10.000.000+); as matrículas 2025 entram como `ativa` e viram `concluida` pela planilha de concluintes, como no fluxo real. Cada aluno tem frequência e 4 notas (`--disciplinas`); os concluintes também têm 4 notas. Por quê: CPFs distintos evitam que o certificado do G2 revogue a Credencial Escolar usada no G1; as notas fazem o histórico (e a credencial) ter tamanho realista sem inflar o `db.json` além do necessário.

**DF11. Lotes de planilha.** O corpo aceito pelo servidor é de 8 MB, então 10.000 linhas (~1 MB) cabem num `POST /dados/gp/lotes`; o seed divide por `--linhas-por-lote` (10.000). Nada foi recusado nos testes (5.000 alunos, 45.000 notas). Mesmo assim o custo do lote cresce com o tamanho do banco (ver observação abaixo).

**DF12. Espera da fila no seed.** O seed não pergunta `GET /dados/ge/emissoes` em laço: essa rota recalcula o histórico de todas as emissões a cada chamada (O(n x notas)). Ele consulta o último CPF em `/dados/jornada/consulta` (a fila é FIFO) e só olha a contagem de 30 em 30 s. Por quê: não distorcer o que se está medindo e não travar o único processo Node.

**DF13. A Credencial Escolar "emitida" é quase instantânea.** Ela só congela o conteúdo (sem chamar o backend); o custo está no resgate (oferta + assinatura no oid4vc). A emissão que pesa é a do Certificado (G2, chama o credential-service por aluno).

**DF14. Seed da DPI extrai o código da página.** `dpi-seed.mjs` lê `credential-ui/universidade.js` e executa, num `vm`, as constantes de schema, `montarClaims`, `montarClaimsDiploma` e `fimDoSemestre`; só o resto (DID, schemas, modelo) é reescrito. Se a página mudar de forma que os marcadores sumam, o seed falha com mensagem clara. Por quê: nenhuma cópia para divergir. Alunos fictícios: `LT00001..`, CPF `9` + faixa 20.000.000+, 8 períodos (2023.1 a 2026.2), mesmo formato de `alunos-dpi.json`. O diploma usa título/registro `DPI-LT-nnnnnn`.

**DF15. Dados grandes: `SharedArray`.** `ge-seed.json` com 5.000 alunos tem 1,3 MB e `dpi.json` com 100 alunos, 0,4 MB; os cenários devem lê-los com `SharedArray` (README), não com `JSON.parse(open())` no escopo global (copiaria por VU).

**DF16. Autoteste emite um certificado.** Para provar o `ldp_vc` ele emite o certificado do **último** concluinte de `ge-seed.json` (tirando-o do lote do G2; `AUTOTESTE_CERT=0` pula). Rode o seed de novo antes de medir o G2.

**DF17. Monitor.** CSV em formato longo (`ts,fonte,nome,cpu_pct,mem_mb`); processos Node achados por porta com `Get-NetTCPConnection` + `Get-Process` (PowerShell), CPU calculada pelo tempo de CPU entre amostras. O `docker stats --no-stream` leva ~2 s e é descontado do intervalo de 5 s.

**Observação: custo do seed (`--alunos 5000 --emitir-escolar`, GE_DELAY_MS=0).** 20,7 s no total: zerar 0,4 s; enviar matrículas 2026/2025 0,4 s, frequência 0,3 s, **notas 8,2 s** (45.000 linhas; o servidor busca cada nota por varredura linear, então o custo cresce com o quadrado), concluintes 0,5 s; lote da Credencial Escolar 0,2 s + fila 2,8 s (5.000 emissões); coleta dos ids 4,7 s. `gestao-escolar/dados/db.json`: **18,9 MB** (19.800.978 bytes) com 10.000 alunos/matrículas, 5.000 emissões e 45.000 notas, contra 1,13 MB com 300 alunos (`--alunos 300`, 1,9 s no total). Cada gravação reescreve o arquivo inteiro (no máximo a cada 300 ms), então este tamanho entra na medida de qualquer cenário que altere o estado.

**DU01. Lib sem alteração.** `emitirDiploma` e `pdfDiploma` foram exercitados antes do U4: o diploma é emitido (id `did:rcw:...`), o PDF vem com HTTP 200, `application/pdf`, ~28 KB, começa com `%PDF-` e tem MediaBox `[0 0 842 595]` (A4 paisagem); `/verify` devolve `ISSUED` com `proof OK`. Nada a corrigir.

**DU02. U1: um pedido por aluno, status lido uma vez.** O fluxo é pedido, apresentação, 1 `GET /vp/status` (o poll que acha `verified`), consulta de revogação por jti e a regra de `avaliarAcesso` (emissor = `dpi.issuerDid`, ISSUED, `validoAte` >= hoje, ATIVA). Os polls vazios e a espera de até 1,5 s do totem não entram na métrica: a meta de 2 s é da resposta do sistema, não do intervalo de polling.

**DU03. U1: totens de fundo.** Um segundo cenário (`totens`, `constant-vus`) imita o custo de fundo: cada VU é um totem que cria um pedido, faz `GET /vp/status` a cada 1,5 s por 270 s e renova. Nº de totens = taxa do perfil x 8 / 1,7 (8 em `carga`, 16 em `pico`, 94 em `estresse`), 1 no smoke; `TOTENS=n` sobrescreve, `TOTENS=0` desliga. Requisições de fundo têm `name` `fundo_*` (separadas das do fluxo). Por quê: no sistema real esse polling é a maior parte das requisições ao oid4vc e fica ao lado das catracas. A taxa de totens é fixa na duração (não acompanha a rampa).

**DU04. Credenciais da carteira no `setup()`.** U1 e U3 resgatam `CREDENCIAIS` (padrão 20) credenciais dos 20 primeiros alunos e os VUs sorteiam. Por quê: a apresentação independe do resgate (D05); 20 distribui bem sem pesar no setup, e cada apresentação tem pedido, nonce e KB-JWT novos. U3 reusa os mesmos alunos de U1 (cópias novas no backend; não há conflito).

**DU05. U2: detecção da Secretaria sem o intervalo de 3 s.** O fluxo é oferta, lista de credenciais do aluno (`?tags=dpi-mat-<matrícula>&limit=50`, o "antes" de `aguardarRecebimento`), resgate, e uma nova lista que deve conter a credencial nova. A página repete a lista a cada 3 s; aqui só a consulta que acha o recebimento é feita, para a métrica não somar a espera do intervalo. Se o aluno já tiver >= 50 credenciais a página não mostra a nova (limit 50): o check de detecção é pulado nesse caso. Alunos são sorteados dos 100 do seed, então em `pico`/`estresse` a lista por tag cresce (custo real da consulta).

**DU06. U3: o poll do portal é um GET.** Como em DU02, 1 `GET /vp/status` após a apresentação; checa `aceitarDados` (emissor, não revogada, `nomeCompleto/curso/situacaoMatricula/periodos` presentes) e que `periodos` tenha 8 itens.

**DU07. U4: 30 diplomas no `setup()` (`DIPLOMAS`).** Um por aluno, os VUs sorteiam o id. Cada execução de U4 acrescenta 30 diplomas ao backend (a DPI não zera, D07). PDFs repetidos do mesmo diploma são o caso real (várias pessoas baixando o mesmo, ou o mesmo aluno em português/inglês); o modelo em português é o usado (a página oferece também o inglês, não medido).

**DU08. U4: validação e PDF conferem o conteúdo.** PDF: HTTP 200, `%PDF-` no início, >= 5 KB, MediaBox com largura > altura (lido nos primeiros 64 KB). Validação: cada iteração é uma visita nova à página pública (3 requisições: `oid4vci-configs`, credencial, `/verify`), conferindo tipo `DiplomaDPI`, emissor = autor do schema, `proof OK` e não revogado (`avaliarDiploma`).

**DG01. `lib/ge.js` (novo, sem mexer em assinaturas).** `registrarErro` (só os 3 primeiros erros por VU vão para o log), `sentinelaCertificado`, `elegiveisCertificado`, `dispararLoteCertificado`, `estadoFila`, `esperarFila`. Por quê: G2 e G5 compartilham o disparo do lote e a espera da fila.

**DG02. Acompanhar a fila sem virar carga (G2/G5).** A espera consulta a cada 1 s o último concluinte elegível em `/dados/jornada/consulta` (fila FIFO, DF12). Quando ele aparece, uma única chamada cara a `GET /dados/ge/emissoes?tipo=certificado&porPagina=10` confirma `processando=false` e traz a contagem (falhas); se a sentinela nunca aparecer (falha dela), a mesma chamada é repetida a cada 60 s. A sentinela é achada com `GET /dados/ge/alunos/:cpf` (`elegivelCertificado`), de trás para frente, para sobreviver a um concluinte já consumido pelo autoteste (DF16). Por quê: `GET /emissoes` é O(n x notas); 1 s é a granularidade do tempo medido.

**DG03. G2: lote = o que foi semeado.** O cenário lê `/dados/ge/config` e avisa se o nº de elegíveis difere do `loteDe('g2')` do perfil; vale o seed (`--concluintes N`). Métricas: `g2_lote_tamanho`, `g2_lote_segundos`, `g2_vazao_cert_min`, `g2_falhas`; o resumo acrescenta a extrapolação linear para 730 mil. Thresholds próprios (`g2_falhas==0`, fluxo ok, `http_req_failed<1%`): o p95 de D08 não se aplica a um disparo único. Por quê: D05 define G2 como tempo de esvaziamento.

**DG04. G1 repete o resgate por aluno.** Cada iteração sorteia um aluno de `escolares`, consulta, pede a oferta da própria emissão, resgata e confirma; pode repetir o mesmo aluno (D06). O fluxo falha se a consulta não listar a credencial ou se a credencial recebida não for a do aluno (`numeroMatricula`).

**DG05. G3: 50 carteiras no `setup()` (`G3_CARTEIRAS`).** Alunos espaçados em `escolares` resgatam a Credencial Escolar pelo mesmo caminho do APP; os VUs sorteiam uma carteira por iteração (cada apresentação tem pedido e nonce novos, então reuso é seguro). Emissor e vct vêm de `ge-seed.json` (`confianca`), como a página os descobriria uma vez e guardaria em cache. A iteração faz: pedido, apresentação, **um** status, `iss == emissor`, revogação por `jti` e validade, e falha se vier dado fora do pedido (`cpf`, `historico`). Por quê: a medida é só a verificação (D05); a página consulta o status de 1,5 em 1,5 s, mas o aluno apresenta antes da primeira consulta.

**DG06. G4: certificados do G2 ou emitidos no `setup()` (`G4_CERTS`, 50).** Reusa os certificados já emitidos (primeira página, 200, de `GET /dados/ge/emissoes?tipo=certificado`); se houver menos que `G4_CERTS`, emite os que faltam individualmente (concluintes do fim da lista) e espera pelo último (FIFO). Ordem recomendada: depois do G2; se antes, ele tira até 50 concluintes do lote do G2 (seed de novo antes do G2). Cada validação é uma visita nova (3 GETs: oid4vci-configs, credencial, `/verify`), como `validar/certificado.js`; o PDF usa `GET /dados/certificados/<id>/pdf` e confere `%PDF` e >= 1 KB.

**DG07. G5: o lote é disparado no `setup()` e há um VU "vigia".** O `setup()` dispara o lote de certificados e as leituras começam logo depois (a 1ª subida de `carga` leva 1 min, então no início há menos de 100% da taxa). Uma iteração = uma atualização de tela, 50% aba Alunos (lista p. 1 em 70%, outra página em 30%; detalhe de um aluno da lista em 60%; `config`) e 50% aba Emissões (lista de certificados, a rota cara). Trends por rota (`g5_alunos_lista_ms`, `g5_aluno_detalhe_ms`, `g5_config_ms`, `g5_emissoes_lista_ms`) além do fluxo. Um 2º scenario (1 VU) vigia a sentinela só durante a janela das leituras e grava `g5_lote_terminou`, `g5_lote_segundos`, `g5_fila_restante`. A tela real atualiza a cada 1,5 s; usamos 10 leituras/s de D05 (100 operadores a cada 10 s). Por quê: medir a latência com a fila rodando; se o lote acabar antes do fim, o resumo diz quando (use `DURACAO` maior para cobrir o lote inteiro).

**DG08. Cada execução de G2/G5 consome os concluintes.** Só roda uma vez por seed (o segundo disparo dá 409). Para o smoke use `--alunos 100 --concluintes 50 --emitir-escolar`; ao final deixe a base com `--alunos 5000 --emitir-escolar`.

**Observação (smoke, GE_DELAY_MS=0).** Lote de 50 certificados: ~5 s (~600 certificados/min, ~20 h para 730 mil por extrapolação linear; só indicativo, a vazão cai com o db.json grande). Smoke G1 p95 136 ms, G3 37 ms, G4 validação 150 ms e PDF 450 ms.

## Decisões do líder (revisão das entregas)

**L01. Base da DPI com 2.000 alunos nas execuções medidas.** O seed padrão tinha 100 alunos; com a taxa de `pico`/`estresse` do U2 o mesmo aluno era sorteado dezenas de vezes e a lista por tag (`limit=50`, DU05) deixava de mostrar a credencial nova. 2.000 é da ordem de uma turma de ingresso da UFAL (5.423 vagas Sisu 2024) e mantém o `dpi.json` em 8,7 MB (SharedArray). Comando: `node seed/dpi-seed.mjs --alunos 2000`. Revalidado: U2 smoke 100% ok, p95 233 ms.

**L02. Entregas aceitas após conferência independente.** O líder reexecutou o autoteste (12/12 checks) e conferiu os resumos gravados dos smokes: G1–G5 e U1–U4 com fluxo ok 100%, `http_req_failed` 0% e checks 100%. Taxas propostas em DF05 aceitas.

**L03. Execução medida por script, sem agente acompanhando.** `plano.sh` roda os blocos abaixo em sequência (nunca em paralelo, D11), com o monitor ligado em cada execução e seed antes de cada bloco que precisa de base limpa. Por quê: horas de execução não precisam de raciocínio; um agente só é chamado depois para consolidar os números.

| Bloco | Base | Execuções |
|---|---|---|
| A | 5.000 alunos + 5.000 concluintes | G1 carga, G3 carga, G2 carga (consome os concluintes), G4 carga, G4 pico, G4 estresse, G1 estresse, G3 estresse |
| B | 5.000 + 5.000 | G5 carga |
| C | DPI 2.000 alunos | U1 carga/pico/estresse, U2 carga/pico, U3 carga/pico, U4 carga/pico/estresse |
| D | 20.000 alunos + 20.000 concluintes | G1 pico, G3 pico, G2 pico; depois nova base 20.000 para G5 pico |
| E | 5.000 + 5.000 | M1 (U1 pico + G2 carga), M2 soak (30 min) |

**L04. Estresse só onde há suspeita de gargalo.** Roda estresse em G1, G3, G4, U1 e U4. U2 e U3 não têm estresse: exercitam os mesmos caminhos do backend que G1 (resgate) e U1 (apresentação), só com credenciais maiores; o `pico` deles já mede o efeito do tamanho. G2 não tem estresse: o lote de 20.000 do `pico` é o teste de limite dele.

## Decisões de implementação: combinados e execução do plano (DM)

**DM01. M1/M2 importam os cenários existentes.** `m1.js` e `m2.js` reaproveitam `default`/`setup`/`totem` de `u1.js`, o `default` de `g1.js`, `g3.js` (e `setup`) e `g2.js`, e dão a cada fluxo um `exec` próprio nos scenarios. Mudanças nos existentes, sem alterar comportamento: `u1.js` passou a exportar `scenarios` e `totalS`; `g2.js` extraiu `textoLote(data)` (o texto do lote que o resumo já imprimia). Smokes de G2 e U1 refeitos depois. Por quê: uma só implementação de cada fluxo.

**DM02. M1: U1 em 10 min e lote do G2 = o seed.** O patamar do U1 vai a 10 min (`lib/duracao-padrao.js`, só se `DURACAO` não vier de fora e não for smoke), para cobrir o lote (~8-9 min a ~600 cert/min; o U1 pico padrão tem 5,5 min). Os totens de fundo seguem a mesma duração (DU03). O G2 é disparado junto com o U1 (início = 0, depois do setup). Como o perfil é `pico`, o G2 esperaria 20.000: passa-se `LOTE=5000` (só silencia o aviso; vale o seed de 5.000, D05 M1 "G2 carga").

**DM03. Comparar o U1 com e sem lote por tag de fase.** `m1_u1_ms{fase:lote|pos}`: `lote` = primeiros `LOTE_MIN` min (padrão 9), `pos` = depois. O k6 não compartilha estado entre VUs, então o corte é por tempo, não pelo fim real do lote; conferir o tempo real do lote no resumo e ajustar `LOTE_MIN`. A comparação com o U1 pico isolado é manual (p95 do `fluxo_u1_restaurante_ms` dos dois resumos). O limite p95 < 2 s vale para a fase `lote`.

**DM04. M2: terços por tag.** Cada fluxo grava `m2_<g1|g3|u1>_ms{fase:f1|f2|f3}`; a fase é o terço do tempo decorrido sobre a duração total do U1 (subida incluída). O resumo mostra o p95 de cada terço e a razão último/primeiro, e cada terço tem limite de 2 s (um threshold que só falha no último terço acusa a deriva). Memória: `monitor-m2-soak-*.csv`.

**DM05. `executar.sh`.** Monitor em segundo plano (rótulo `<cenario>-<perfil>`), 6 s de amostras de base antes do k6 e 6 s de recuperação depois; `trap EXIT` desliga o monitor mesmo com falha; devolve o código do k6 (99 = threshold); log em `resultados/<cenario>-<perfil>-<ts>.log` (tee), com a linha final `RESULTADO ... codigo=`. Variáveis `VAR=valor` vão por `env`.

**DM06. `plano.sh`.** Ordem A→E sempre (mesmo se pedir `E A`); seeds por bloco; G5 consome concluintes, então tem seed próprio (bloco B e, no D, um segundo seed de 20.000 antes do G5 pico); G4 fica depois do G2 (bloco A). O bloco E semeia também a DPI (U1 do M1/M2), para rodar sozinho. Pausa de 30 s (`PAUSA`) entre execuções para fila, GC e conexões assentarem; o k6 não limpa nada no servidor. Falha de execução é registrada e o plano segue; falha de seed pula as execuções até o próximo seed (PULADO). `PLANO_ENSAIO=1` só imprime.

**DM07. Duração do G5 no plano.** `DURACAO=10m` no G5 carga (1 min de subida + 10 min cobrem o lote de 5.000) e `G5_PICO_DURACAO` (padrão 40m) no G5 pico, para o lote de 20.000 (~35 min a 600 cert/min; a vazão cai com o db.json grande). Ajuste conforme o tempo medido no G2 pico, que roda antes.

**L05. G5 pico limitado a 40 min.** No `pico`, 30 leituras/s (metade na rota cara `GET /dados/ge/emissoes`, DF12) caem sobre o mesmo processo Node que esvazia a fila de 20.000 certificados. É provável que as leituras atrasem o próprio lote, e esse é justamente o achado que interessa. A janela fica fixa em 40 min: se o lote não terminar, o resumo registra quanto restou na fila, e isso basta como evidência.

**L06. Processos órfãos da preparação.** Um smoke do M1 rodado por engano com patamar de 10 min deixou um k6 (encerra sozinho) e um monitor (não encerra) rodando. O plano só começa depois que o k6 órfão termina. O monitor órfão consome pouco, mas deve ser encerrado pelo usuário (`taskkill //PID 6532 //F`). O líder não o encerrou porque o encerramento tinha sido negado ao subagente. A falha que causou isso (`duracao-padrao.js` sem exceção para o smoke) já foi corrigida (DM).

**L07. Interrupção por falta de memória (25/11, 22h55).** Durante o G4 estresse, o Claude Code encerrou os processos em segundo plano (o plano e os servidores 5050/5070) porque a memória da máquina ficou criticamente baixa. O monitor mostra que os serviços medidos não eram a causa: no pior ponto, os containers somavam ~1,2 GB (credential 322 MB, CPU até 281%) e o Node da 5070 tinha 115 MB. O que pesa é a máquina inteira: VM do Docker/WSL (~2,3 GB), Chrome, compressão de memória do Windows e o k6, em 15,7 GB. Concluídas e válidas até ali: G1 carga, G3 carga, G2 carga, G4 carga e G4 pico. G4 estresse foi descartado (servidores caíram no meio). O líder encerrou os dois processos órfãos do plano (k6 e monitor). O líder não religou os servidores, porque o encerramento veio do controle de memória e religar fica a critério do usuário. A retomada continua do G4 estresse.

**L08. Segunda interrupção e execução fora do Claude Code (26/11).** A retomada da madrugada caiu de novo à 0h09, no início do U1 carga, pelo mesmo motivo da L07. Antes disso, os blocos A e B terminaram, e o G5 carga reprovou: 99% das leituras dos operadores passaram de 60 s durante o lote de 5.000. A pedido do usuário, cada bloco passou a rodar sozinho (C, depois D, depois E), e os servidores e o `plano.sh` agora rodam como processos separados (`Start-Process`), fora do alcance do controle de memória. O bloco C passou inteiro (10/10, 76 min). No bloco D, o seed de 20.000 caiu com `ECONNRESET` (`syscall: read`) depois de ~5 min: a cada 30 s, a espera da fila consulta `GET /dados/ge/emissoes`, que com 20.000 alunos bloqueia o único processo Node por tanto tempo que a conexão keep-alive cai. É o mesmo gargalo do G5, agora atingindo a própria preparação. O "enviar notas" (160.000 linhas) também levou 221 s, contra segundos com 5.000. Correção no seed: as leituras (GET e a consulta da jornada) são repetidas até 5 vezes quando a conexão cai. As escritas não são repetidas, para não duplicar lotes. Com a falha do primeiro seed, o plano pulou G1, G3 e G2 pico.

**L09. G2 pico: o lote de 20.000 não termina em 1 h, e o threshold deu falso OK.** A janela de 60 min do G2 pico acabou com 9.814 certificados emitidos e 10.186 ainda na fila, 0 falhas e o lote ainda processando. A contagem foi lida em `GET /dados/ge/emissoes` logo depois do teste, antes do seed seguinte apagar a base. Isso dá ~163 cert/min, contra ~435 cert/min no lote de 5.000: a vazão cai a pouco mais de um terço quando o `db.json` passa de ~20 MB para ~75 MB. O k6 marcou `fluxo_g2_lote_ok rate==1` como OK porque a única iteração foi interrompida sem gravar amostra (taxa sem amostras não reprova). O resultado vale como **reprovado** no RESULTADOS.md. A projeção para 730 mil alunos com essa vazão passa de 70 h, e piora conforme a base cresce. Correção para próximas rodadas, não aplicada agora para não alterar o plano em andamento: gravar `fluxo_g2_lote_ok=false` no `teardown` quando o lote não termina.

**L10. O seed do G5 pico caiu no "zerar dados" e o G5 pico rodou fora do plano.** Depois do G2 pico, a base tinha ~30.000 credenciais emitidas (20.000 escolares + 9.814 certificados), e o `POST /dados/reset` revoga cada uma em sequência no backend antes de apagar o `db.json`. Isso passou dos 300 s de `headersTimeout` do `fetch` do Node (`UND_ERR_HEADERS_TIMEOUT`), o seed abortou e o plano pulou o G5 pico. O servidor terminou o reset sozinho às 10h28 (~13 min). O líder esperou o `db.json` esvaziar e rodou à mão `ge-seed.mjs --sem-reset` seguido de `executar.sh g5 pico DURACAO=40m`, com log em `resultados/g5-pico-manual.log`. Achado: zerar uma base grande custa uma chamada ao backend por credencial. Num caso real (fim de ano, revogação em massa), essa operação precisa de fila própria e de resposta assíncrona.

**L11. G5 pico: o servidor da gestão escolar deixa de aceitar conexões.** Com 20.000 alunos (`db.json` ~90 MB) e o lote de 20.000 certificados rodando, o processo Node da 5070 ficou a 100% de um núcleo do início ao fim dos 40 min. Das 72.280 leituras, 99,99% falharam: quase todas com `connection refused` instantâneo (a fila de conexões do Windows enche enquanto o event loop está bloqueado) e o resto por timeout de 60 s. Ao fim, o servidor ainda não respondia nem ao `GET /dados/ge/config`. Para seguir ao bloco E sem gastar ~15 min revogando credenciais de teste, o líder encerrou o servidor 5070, que ele mesmo tinha iniciado, moveu o `db.json` para o scratchpad (`db-ge-20k-pos-g5.json`, não apagado) e religou o servidor com a base vazia. As credenciais de teste continuam no backend do Sunbird, sem efeito nos testes.
