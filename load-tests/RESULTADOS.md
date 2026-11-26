# Resultados dos testes de carga (k6)

Consolidação das execuções válidas. Decisões, taxas (D05) e critérios (D08) estão em [DECISOES.md](DECISOES.md); o método está no [README.md](README.md). Números copiados dos resumos `resultados/*.txt`; nada foi recalculado.

## Ambiente

- Uma única máquina: notebook Windows 11, 8 núcleos lógicos, 16 GB de RAM (15,7 GB). O k6, as duas POCs (Node: gestão escolar na 5070, Universidade DPI na 5050) e o backend Sunbird RC (6 containers Docker, branch `poc-local`, sem ajustes de desempenho) rodam juntos. Os números servem para comparar cenários e achar gargalos, não para dimensionar produção (D12).
- k6 v2.4.0; gestão escolar com `GE_DELAY_MS=0`; modelo de chegada por taxa (`ramping-arrival-rate`), D04.
- Perfis: `carga` (5 min + 1 min de subida), `pico` (~3x), `estresse` (rampa em 5 degraus até ~10x, 10 min).
- Limites (D08): erros HTTP < 1%; fluxo interativo p95 < 2 s (`carga`) e < 5 s (`pico`); RU (U1) < 2 s; validação pública p95 < 1 s; PDF p95 < 5 s. `estresse` não tem threshold (registra onde quebra).
- Legenda das tabelas: **req.** = `http_reqs`; **p95** em ms do fluxo principal (`fluxo_*_ms`); **sucesso** = `fluxo_*_ok`; **falha HTTP** = `http_req_failed`; **drop** = `dropped_iterations` (ausente no resumo = 0). Veredito: ✓ aprovado, ✗ reprovado, "n/a" = estresse sem threshold.
- Horários nos nomes dos arquivos `.txt` são UTC e marcam o fim da execução (local = UTC−3).

Observação sobre a lista de execuções válidas: ver "Inconsistências com os logs" no fim.

## Bloco A: base da gestão escolar com 5.000 alunos e 5.000 concluintes

| Cenário / perfil | Taxa alvo (D05) | Req. | p95 (ms) | Sucesso | Falha HTTP | Drop | Veredito |
|---|---|---:|---:|---:|---:|---:|:--:|
| G1 resgate / carga | 4,3/s | 9.933 | 328 | 100,00% | 0,00% | 0 | ✓ |
| G3 verificação / carga | 5/s | 8.495 | 31 | 100,00% | 0,00% | 0 | ✓ |
| G2 lote de certificados / carga | lote de 5.000 | 660 | lote: 689,3 s (sem p95) | 100,00% | 0,00% | 0 | ✓ |
| G4 validação + PDF / carga | 2 val/s + 1 PDF/s | 2.311 | val 156; PDF 479 | 100% / 100% | 0,00% | 0 | ✓ |
| G4 validação + PDF / pico | 5 val/s + 3 PDF/s | 5.670 | val 149; PDF 508 | 100% / 100% | 0,00% | 0 | ✓ |
| G4 validação + PDF / estresse | até 20 val/s + 10 PDF/s | 18.345 | val 22.691; PDF 19.915 | 95,02% / 97,17% | 1,55% | 1.210 | n/a |
| G1 resgate / estresse | até 45/s | 61.265 | 40.704 | 49,93% | 8,77% | 3.195 | n/a |
| G3 verificação / estresse | até 50/s | 75.245 | 32 | 100,00% | 0,00% | 0 | n/a |

Detalhes:

- G2 carga: 5.000 certificados em 689,3 s (11,5 min), **435,2 cert/min** (7,25/s), 0 falhas. Extrapolação linear para 730 mil: 28,0 h com um único trabalhador (o próprio resumo avisa que o real tende a ser pior).
- G1 carga: média do fluxo 206 ms; p99 420 ms.
- G4 estresse: p99 do PDF 45.011 ms e da validação 60.008 ms (timeout de 60 s); média `http_req_duration` 2.747 ms.
- G1 estresse: iterações 10.304 (16,73/s médios) contra a taxa alvo que chega a 45/s; p99 do fluxo 47.853 ms.

## Bloco B: G5 (operadores navegando durante o lote), base 5.000 + 5.000

| Cenário / perfil | Taxa alvo (D05) | Req. | p95 (ms) | Sucesso | Falha HTTP | Drop | Veredito |
|---|---|---:|---:|---:|---:|---:|:--:|
| G5 leituras / carga (`DURACAO=10m`) | 10/s durante lote de 5.000 | 4.976 | 60.000 | 0,24% | 99,28% | 1.284 | ✗ |

Reprovado nos 3 thresholds (p95 < 2 s, sucesso > 99%, erros < 1%). Por rota (p95): lista de alunos 54.414 ms; lista de emissões 52.283 ms; detalhe do aluno 4.914 ms; `config` 154 ms. Execução terminou com código 99 (L08). O resumo não informa se o lote terminou dentro da janela (campo "restavam undefined na fila", ver inconsistências).

## Bloco C: Universidade DPI com 2.000 alunos (L01)

| Cenário / perfil | Taxa alvo (D05) | Req. | p95 (ms) | Sucesso | Falha HTTP | Drop | Veredito |
|---|---|---:|---:|---:|---:|---:|:--:|
| U1 restaurante / carga | 1,7/s (+ 8 totens de fundo) | 4.836 | 31 | 100,00% | 0,00% | 0 | ✓ |
| U1 restaurante / pico | 3,5/s (+ 16 totens) | 9.162 | 30 | 100,00% | 0,00% | 0 | ✓ |
| U1 restaurante / estresse | até 20/s (+ 94 totens) | 67.662 | 214 | 100,00% | 0,00% | 0 | n/a |
| U2 resgate / carga | 0,5/s | 1.148 | 160 | 100,00% | 0,00% | 0 | ✓ |
| U2 resgate / pico | 2,5/s | 5.509 | 151 | 100,00% | 0,00% | 0 | ✓ |
| U3 candidatura / carga | 0,2/s | 430 | 36 | 100,00% | 0,00% | 0 | ✓ |
| U3 candidatura / pico | 1/s | 1.675 | 32 | 100,00% | 0,00% | 0 | ✓ |
| U4 PDF + validação / carga | 0,3 PDF/s + 0,3 val/s | 423 | PDF 467; val 152 | 100% / 100% | 0,00% | 0 | ✓ |
| U4 PDF + validação / pico | 2 PDF/s + 1 val/s | 1.601 | PDF 483; val 169 | 100% / 100% | 0,00% | 0 | ✓ |
| U4 PDF + validação / estresse | 10 PDF/s + 10 val/s (DF05) | 7.100 | PDF 41.797; val 29.498 | 98,60% / 94,52% | 0,48% | 2.497 | n/a |

Detalhes:

- U1 estresse: p99 1.146 ms, máx 4.284 ms; 100% de sucesso até o fim da rampa (107 req/s no total).
- U4 estresse: p99 do PDF 60.013 ms (timeout) e da validação 49.792 ms.

## Bloco D: gestão escolar com 20.000 alunos e 20.000 concluintes

| Cenário / perfil | Taxa alvo (D05) | Req. | p95 (ms) | Sucesso | Falha HTTP | Drop | Veredito |
|---|---|---:|---:|---:|---:|---:|:--:|
| G1 resgate / pico | 13/s | 28.392 | 3.595 | 100,00% | 0,00% | 38 | ✓ |
| G3 verificação / pico | 15/s | 23.870 | 28 | 100,00% | 0,00% | 0 | ✓ |
| G2 lote de certificados / pico | lote de 20.000 | 2.081 | n/d (lote não terminou) | 0,00% no resumo | 0,00% | 0 | ✗ |
| G5 leituras / pico (`DURACAO=40m`) | 30/s durante lote de 20.000 | 72.280 | 1 (amostras são erros instantâneos) | 0,00% | 99,99% | 175 | ✗ |

Detalhes:

- G1 pico: p95 3.595 ms (dentro do limite de 5 s de `pico`), mas com base de 20.000 o p95 é ~11x o de `carga` com base de 5.000 (328 ms). Iterações 4.056 (12,18/s). Os dois p95 são de taxas diferentes (4,3/s contra 13/s).
- G2 pico, **reprovado (L09)**: o k6 saiu com código 0 e threshold `fluxo_g2_lote_ok rate==1` marcado OK, mas passou de forma vazia (a única iteração foi interrompida em 60 min sem gravar amostra). Foram emitidos **9.814 de 20.000** certificados, 10.186 ficaram na fila, 0 falhas: **~163 cert/min**, contra ~435 cert/min no lote de 5.000 (`db.json` de ~20 MB para ~75 MB). A contagem veio de `GET /dados/ge/emissoes` lido logo após o teste (não está no `.txt`). Projeção para 730 mil com essa vazão: mais de 70 h.
- G5 pico, **reprovado (L11)**: das 72.280 leituras, 99,99% falharam, quase todas com `connection refused` instantâneo e o resto por timeout de 60 s. O p95 de 1 ms vem dessas falhas imediatas e não indica servidor rápido (o threshold de p95 aparece OK por isso). Execução manual fora do plano (`g5-pico-manual.log`, L10), código 99, 2.433 s.

## Bloco E: carga mista

| Cenário / perfil | Taxa alvo (D05) | Req. | p95 (ms) | Sucesso | Falha HTTP | Drop | Veredito |
|---|---|---:|---:|---:|---:|---:|:--:|
| M1 (U1 pico + lote G2 de 5.000) | U1 3,5/s + lote 5.000 | 18.363 | U1 78 | 100,00% (U1 e lote) | 0,00% | 0 | ✓ |

- Lote do G2 dentro do M1: 5.000 certificados em 775,3 s (12,9 min), **387,0 cert/min**, 0 falhas (isolado, G2 carga: 435,2 cert/min em 689,3 s).
- U1 durante o lote (primeiros 9 min): mediana 36 ms, p95 79 ms, máx 177 ms; depois: mediana 31 ms, p95 71 ms, máx 106 ms. U1 pico isolado: p95 30 ms, mediana 24 ms (ver Bloco C).

## M2 soak

G1 + G3 + U1 juntos, a 50% da `carga`, por 30 min (31 min com a subida), base GE 5.000 + DPI 2.000. Código 0, nenhum threshold violado.

| Fluxo | p95 1º terço | p95 2º terço | p95 3º terço | Último / primeiro | Sucesso |
|---|---:|---:|---:|---:|---:|
| G1 resgate | 291 ms | 311 ms | 304 ms | 1,04x | 100,00% |
| G3 passe | 173 ms | 175 ms | 177 ms | 1,02x | 100,00% |
| U1 catraca | 41 ms | 44 ms | 43 ms | 1,05x | 100,00% |

Total: 64.610 requisições (34,5/s), 10.270 iterações, 0,00% de falha HTTP. Memória, do início ao fim (`monitor-m2-soak-*.csv`): credential 154→155 MB, credential-schema 134→134 MB, db 237→237 MB, vault 277→292 MB, identity 146→172 MB, oid4vc 103→126 MB. O Node da 5070 oscilou de 110 a 103 MB (máx. 166 MB) e o da 5050 de 28 a 24 MB. Sem deriva de latência. O crescimento de identity e oid4vc (+25 MB em 30 min) é pequeno, mas só um soak mais longo diria se estabiliza.

## Recursos (pico de CPU e memória por execução)

Do `monitor-*.csv` de cada execução. CPU em % de um núcleo (100 = 1 núcleo). Mostrados o container de maior CPU e o processo Node da gestão escolar (5070); "mem" é o máximo observado do mesmo item.

| Execução | Maior CPU (container) | Node 5070 (CPU / mem) |
|---|---|---|
| G1 carga | credential 42% / 142 MB | 35% / 153 MB |
| G3 carga | credential 41% / 136 MB | 18% / 134 MB |
| G2 carga | credential 50% / 151 MB | 69% / 166 MB |
| G4 carga | credential 51% / 158 MB | 57% / 116 MB |
| G4 pico | credential 163% / 166 MB | 58% / 116 MB |
| G4 estresse | credential 297% / 377 MB | 86% / 129 MB |
| G1 estresse | identity 147% / 281 MB (credential 130% / 388 MB, oid4vc 91% / 225 MB) | 67% / 186 MB |
| G3 estresse | identity 44% / 177 MB (credential 44% / 386 MB) | 37% / 130 MB |
| G5 carga | credential 38% / 147 MB | 106% / 151 MB |
| U1 carga | credential 59% / 132 MB | n/a (POC DPI na 5050) |
| U1 pico | credential 63% / 140 MB | n/a |
| U1 estresse | db 265% / 232 MB (vault 206%, credential 185%, oid4vc 91%) | n/a |
| U2 carga | credential 14% / 149 MB | n/a |
| U2 pico | credential 24% / 150 MB | n/a |
| U3 carga | db 6% / 240 MB | n/a |
| U3 pico | identity 13% / 147 MB | n/a |
| U4 carga | credential 46% / 152 MB | n/a |
| U4 pico | credential 76% / 158 MB | n/a |
| U4 estresse | credential 701% / 318 MB (identity 235%, credential-schema 170%, db 126%) | n/a |
| G1 pico (20k) | identity 149% / 174 MB (credential 107% / 226 MB, db 92% / 263 MB) | 89% / 305 MB |
| G3 pico (20k) | identity 25% / 174 MB | 52% / 175 MB |
| G2 pico (20k) | db 69% / 286 MB | 102% / 370 MB |
| G5 pico (20k) | db 12% / 244 MB | 113% / 210 MB |
| M1 pico | db 90% / 307 MB (credential 60%) | 80% / 160 MB |

Nos blocos de U (DPI) o monitor também registra o Node da 5050, que não foi tabulado aqui. A maior memória de container nas execuções ficou em ~390 MB (credential, G1 e G3 estresse); no Node 5070 o maior valor foi 370 MB (G2 pico).

## Gargalos encontrados

Fatos observados, sem interpretação.

1. **Gestão escolar tem um único processo Node, uma única fila de emissão e um `db.json` regravado por inteiro** (contexto de DECISOES.md). O custo cresce com o tamanho da base:
   - G2: 435 cert/min com base de 5.000 (`db.json` ~20 MB) e ~163 cert/min com base de 20.000 (~75 MB); o lote de 20.000 não terminou em 60 min (9.814 emitidos).
   - G1 resgate, p95 do fluxo: 328 ms (carga 4,3/s, base 5.000) e 3.595 ms (pico 13/s, base 20.000).
   - Seed com 20.000 alunos: "enviar notas" (160.000 linhas) levou 221 s contra segundos com 5.000; a espera da fila (`GET /dados/ge/emissoes`) bloqueou o processo e derrubou a conexão (`ECONNRESET`, L08).
2. **G5: leituras dos operadores durante o lote de certificados** deixam de ser atendidas.
   - Base 5.000, 10 leituras/s: 99,28% de falha HTTP; p95 60.000 ms (timeout); lista de alunos p95 54.414 ms, lista de emissões 52.283 ms.
   - Base 20.000, 30 leituras/s: 99,99% de falha (quase todas `connection refused` instantâneo, o resto timeout de 60 s); o Node da 5070 ficou a 100% de um núcleo durante os 40 min, e ao fim não respondia nem a `GET /dados/ge/config`. O lote não terminou na janela.
   - A rota `GET /dados/ge/emissoes` recalcula o histórico de todas as emissões a cada chamada (DF12).
3. **Zerar uma base grande** (`POST /dados/reset`) revoga cada credencial no backend em sequência: ~30.000 credenciais passaram do `headersTimeout` de 300 s do `fetch` do Node e o servidor terminou o reset sozinho em ~13 min (L10).
4. **PDF e validação pública sob estresse** (G4 e U4) degradam quando a taxa chega a 10x:
   - G4 estresse: p95 do PDF 19.915 ms e da validação 22.691 ms; `credential` chegou a 297% de CPU (377 MB); 1.210 iterações descartadas.
   - U4 estresse: p95 do PDF 41.797 ms e da validação 29.498 ms; `credential` chegou a 701% de CPU; 2.497 iterações descartadas.
   - Em `carga` e `pico` os dois ficaram abaixo de 520 ms (PDF) e 170 ms (validação).
5. **G1 estresse (resgate até 45/s)**: 49,93% de sucesso do fluxo, 8,77% de falha HTTP, p95 de 40.704 ms, 3.195 iterações descartadas; `identity` chegou a 147% de CPU, `credential` a 130% e `oid4vc-service` a 91%.
6. **Verificação (G3) e apresentação na Universidade (U1, U2, U3) não apresentaram gargalo** nas taxas testadas: G3 estresse (até 50/s, 124 req/s) 100% de sucesso, p95 32 ms; U1 estresse (até 20/s + 94 totens, 107 req/s) 100% de sucesso, p95 214 ms (p99 1.146 ms). U2 e U3 100% em `carga` e `pico`.
7. **Carga mista (M1)**: o lote de 5.000 ao lado do U1 pico ficou em 387 cert/min (contra 435 isolado) e o U1 manteve p95 de 78 ms.
8. **Aprovação vazia do k6 em G2 pico**: o threshold `rate==1` passou sem amostras (L09); o resumo mostra `fluxo_g2_lote_ok` 0,00% e mesmo assim "OK".
9. **Limite da máquina de teste**: o Claude Code encerrou processos em segundo plano duas vezes por memória baixa (L07, L08), com os containers somando ~1,2 GB no pior ponto; a pressão vem da máquina inteira (VM Docker/WSL, navegador, k6), não dos serviços medidos.

## Inconsistências com os logs

- `plano-2026-11-25T23-53-20.log` começa no bloco B (seed e G5 carga); **não contém o bloco A**. Os registros do bloco A estão em `plano-2026-11-25T22-15-37.log` (G1, G3, G2 e G4 carga, G4 pico) e `retomada-A.log` (G4, G1 e G3 estresse, 23:30, 23:41 e 23:52 locais = 02:30, 02:41 e 02:52 UTC). A lista de execuções confere com eles. Os G4 estresse (22:54, código 1), G1 estresse (23:04) e G3 estresse (23:15, código 127) do plano de 22:15 e os logs `g*-estresse-…T23-*` são das tentativas interrompidas e foram ignorados.
- Nessas execuções, o timestamp do `.txt` é o fim da execução; o do `.log` e do plano é o início.
- `plano-2026-11-25T23-53-20.log` também registra as tentativas antigas dos blocos C (códigos 127/99/107, servidores fora do ar) e D/E (seed falhou, execuções puladas); ignoradas. Os blocos C, D e E válidos estão em `plano-C.log`, `plano-D.log` (+ `g5-pico-manual.log`) e `plano-E.log`.
- G5 (carga e pico): o resumo imprime "restavam undefined na fila", portanto o `.txt` não diz se o lote terminou; só dá para afirmar "não terminou dentro da janela".
- G2 pico: o `.txt` mostra `fluxo_g2_lote_ok 0,00%` com o threshold `rate==1` marcado OK; os números de 9.814/10.186 vêm de DECISOES.md (L09), não do `.txt`.

## Conclusões

**1. O backend Sunbird RC aguenta o fim de ano letivo; a gestão escolar da POC não.** Em todas as taxas realistas (`carga` e `pico`, que já projetam milhares de alunos por dia), o backend passou com folga. O resgate (OID4VCI) ficou abaixo de 3,6 s, a verificação (OID4VP) abaixo de 180 ms, o PDF abaixo de 520 ms e a catraca abaixo de 80 ms. A Universidade DPI aprovou 10 de 10. O que reprovou foi sempre a gestão escolar: G2 pico e G5 carga e pico.

**2. O gargalo é de arquitetura da POC, não do Sunbird.** São três coisas juntas:
- um único processo Node;
- uma fila de emissão com um só trabalhador;
- um `db.json` inteiro em memória, regravado a cada mudança, com rotas que recalculam tudo a cada chamada.

O custo cresce com a base. A vazão cai de 435 para ~163 cert/min de 5.000 para 20.000 alunos, e com 20.000 o processo fica a 100% e recusa conexões. Para os ~730 mil alunos de Alagoas, a emissão de um ano levaria mais de 70 h, e piora conforme cresce. Para ir além da POC, nesta ordem:
- (a) trocar o `db.json` por um banco de verdade (o próprio Postgres já presente);
- (b) paginar e indexar `GET /dados/ge/emissoes` e a lista de alunos, sem recalcular o histórico;
- (c) tirar a fila do processo HTTP (worker separado, vários trabalhadores, com o backend como limite);
- (d) tornar assíncronas as operações em massa (reset e revogação).

**3. O limite do backend aparece só no estresse, em ~10x a carga.**
- **PDF (wkhtmltopdf):** é o primeiro a ceder. O `credential` chega a 700% de CPU, com p95 de 20 a 42 s.
- **Resgate a 45/s:** cai para 50% de sucesso, com identity, credential e oid4vc juntos.
- **Verificação e catraca:** não quebraram nem no estresse.

Para picos reais de diploma ou certificado, convém gerar o PDF de forma assíncrona (pré-gerar e guardar em cache) e escalar o `credential` horizontalmente.

**4. Estabilidade.** No soak de 30 min, a latência não andou (razão entre os terços de 1,02x a 1,05x), e a memória ficou estável no credential, no db e nas POCs. Identity e oid4vc cresceram cerca de 25 MB, o que vale um soak de horas antes de produção.

**5. Limites deste ensaio.**
- Tudo rodou numa só máquina de 16 GB: o k6 compete com o sistema medido, então os números absolutos são conservadores e servem para comparação, não para dimensionamento.
- A rodada sofreu duas interrupções por memória, o que levou a rodar cada bloco sozinho e fora do Claude Code (L07, L08).
- O G2 pico mostrou que um threshold sem amostras passa vazio; vale corrigir o `teardown` (L09).

