# Relatório de avaliação: métricas do repositório e conformidade

Branch `metricas-avaliacao`. Backend `sunbird-rc-core`, branch `poc-local`:
H0 = `9a04edf2` (alterações da POC), H1 = `1398c98c` (compatibilidade OID4VCI 1.0 final), H2 = `1dedbd57` (status list funcional).

## 1. Ambiente e versões

| Item | Versão |
|---|---|
| SO | Windows 11 Pro 10.0.26200 |
| Docker | 29.9.3 |
| Node.js | v22.23.5 |
| Git | 2.40.0.windows.1 |
| cloc | 2.12 (winget `AlDanial.Cloc`) |
| lizard | 1.26.1 (`python -m lizard`, Python 3.10) |

| k6 | regressão das POCs (`load-tests/`, perfil smoke, 1 VU × 3 iterações) |
| walt.id | `waltid/wallet-api2:1.2.0`, `waltid/wallet-api:1.2.0` (Seção 4) |

As bibliotecas do verificador externo estão na Seção 3. Todas as decisões tomadas durante a avaliação estão em `avaliacao/DECISOES.md`, citadas como `Axx`.

## 2. Métricas do repositório

Gerado por `avaliacao/repositorio/medir.sh` (cloc + lizard + git). Dados em `avaliacao/repositorio/resultados/`.

**Conjuntos.** *POC*: `credential-ui/` e `gestao-escolar/` (44 arquivos `.js`/`.mjs`/`.html`/`.json`), sem as bibliotecas de terceiros `jsQR.js` e `qrcode-generator.js`, os CSVs de exemplo e as imagens. A classificação está em `componentes.csv`. *Sunbird RC reutilizado*: `src/` e `prisma/` dos 4 serviços que a stack da POC sobe (118 arquivos `.ts`/`.prisma`), sem testes. O restante do repositório Sunbird RC (registry Java, demais serviços) não é usado pela POC e não entra na conta.

### 2.1 SLOC por componente

SLOC = linhas de código, sem comentários e brancos. Declarativo: JSON, HTML, templates Handlebars, Prisma schema. Imperativo: JavaScript/TypeScript.

| Conjunto | Componente | Declarativo | Imperativo | Total | % declarativo |
|---|---|---:|---:|---:|---:|
| POC | Adaptador de emissão | 1.122 | 2.779 | 3.901 | 28,8% |
| POC | Carteira | 482 | 1.560 | 2.042 | 23,6% |
| POC | Portal verificador | 973 | 1.405 | 2.378 | 40,9% |
| POC | Suporte do cenário¹ | 663 | 2.049 | 2.712 | 24,4% |
| **POC** | **Total** | **3.240** | **7.793** | **11.033** | **29,4%** |
| Sunbird | credential-schema | 46 | 1.797 | 1.843 | 2,5% |
| Sunbird | credentials-service | 43 | 3.399 | 3.442 | 1,2% |
| Sunbird | identity-service | 13 | 2.393 | 2.406 | 0,5% |
| Sunbird | oid4vc-service | 0 | 2.063 | 2.063 | 0,0% |
| **Sunbird** | **Total** | **102** | **9.652** | **9.754** | **1,0%** |

¹ Código que simula o entorno das credenciais (hub de dados, sistema da escola, banco mock, CSV, catálogo, i18n, proxy), reportado à parte. Sem ele, o código das três funções de credencial soma 8.321 SLOC (2.577 declarativos, 5.744 imperativos).

Observações:
- O declarativo das POCs é sobretudo marcação das páginas (HTML/CSS inline). Só 8 linhas de `<script>` inline foram encontradas (`wallet.html`), então a classificação por extensão é segura.
- Os JSON Schemas das credenciais estão embutidos em código JS (por exemplo, `gestao-escolar/lib/emissao.mjs`) e por isso foram contados como imperativos. A proporção declarativa real das POCs é, portanto, um pouco maior que a reportada.

### 2.2 Complexidade ciclomática (por função)

| Conjunto | Componente | Funções | Mediana | p90 | Máximo | % CCN > 10 | % CCN > 20 |
|---|---|---:|---:|---:|---:|---:|---:|
| POC | Adaptador de emissão | 391 | 2 | 6 | 81 | 3,58% | 0,26% |
| POC | Carteira | 261 | 2 | 7 | 31 | 6,13% | 1,15% |
| POC | Portal verificador | 176 | 2 | 8 | 25 | 6,82% | 1,14% |
| POC | Suporte do cenário | 244 | 2 | 6 | 29 | 4,51% | 1,23% |
| **POC** | **Total** | **1.072** | **2** | **7** | **81** | **4,94%** | **0,84%** |
| Sunbird | credential-schema | 59 | 1 | 5 | 26 | 3,39% | 1,69% |
| Sunbird | credentials-service | 105 | 2 | 6 | 19 | 5,71% | 0,00% |
| Sunbird | identity-service | 90 | 1 | 7 | 24 | 1,11% | 1,11% |
| Sunbird | oid4vc-service | 139 | 2 | 7 | 66 | 5,04% | 1,44% |
| **Sunbird** | **Total** | **393** | **2** | **7** | **66** | **4,07%** | **1,02%** |

p90 pelo método do posto mais próximo (nearest-rank). Os máximos são o roteador HTTP da gestão escolar (`server.mjs` → `api`, CCN 81, uma cadeia de rotas) e a verificação de apresentação OID4VP do Sunbird (`oid4vp.service.ts` → `submitResponse`, CCN 66).

### 2.3 Arquivos do Sunbird RC modificados

Base upstream `6bac77b7` → `poc-local` `9a04edf2` (H0): **9 arquivos, +196/−10 linhas**.

| Arquivo | Status | + | − |
|---|---|---:|---:|
| `services/credentials-service/src/credentials/credentials.controller.ts` | M | 12 | 1 |
| `services/credentials-service/src/credentials/credentials.service.ts` | M | 6 | 3 |
| `services/credentials-service/src/credentials/utils/rendering.utils.service.ts` | M | 55 | 6 |
| `services/credentials-service/src/credentials/utils/rendering.utils.service.spec.ts` | A | 38 | 0 |
| `docker-compose.override.yml` | M | 6 | 0 |
| `enable-v2.sh` | M | 4 | 0 |
| `.env.poc` | A | 37 | 0 |
| `.gitattributes` | A | 2 | 0 |
| `start-local-stack.sh` | A | 36 | 0 |

Só 3 arquivos de código de produção foram alterados (+73/−10), todos no `credentials-service`, para o link de validação nos PDFs. O resto é teste, configuração e script de inicialização local. As correções de conformidade feitas nesta avaliação (H1, H2) estão nas seções 4 e 5.

**Correções da avaliação** (`git diff --numstat`):

| Trecho | Arquivos | Linhas | Código de produção | Testes |
|---|---:|---|---|---|
| H0 → H1 (`oid4vc-service`) | 5 | +233/−5 | 3 arquivos, +27/−5 (`main.ts`, `oid4vci.service.ts`, `pop.service.ts`) | 2 arquivos novos, +206 |
| H1 → H2 (`credentials-service`) | 4 | +47/−5 | 3 arquivos, +17/−5 (`credentials.service.ts`, `status-list.service.ts`, `revocation-list.helper.ts`) | 1 arquivo novo, +30 |
| **Upstream → H2 (total)** | **17** | **+476/−20** | **8 arquivos `.ts`, +117/−20** | 4 arquivos novos, +274 |

As medidas vêm de `git diff --numstat 9a04edf2 1398c98c`, `1398c98c 1dedbd57` e `6bac77b7 1dedbd57` no `sunbird-rc-core`. As métricas de SLOC e de complexidade da Seção 2.1 e 2.2 foram medidas no H0. As correções somam 34 linhas líquidas de produção sobre 9.754 SLOC (cerca de 0,35%).

### 2.4 Histórico de commits

| Métrica | Valor |
|---|---|
| Primeiro commit | 2026-11-25 |
| Último commit | 2026-11-26 |
| Dias corridos | 1 |
| Dias com commit | 2 |
| Commits | 4 |
| Desenvolvedores distintos | 2 |

**Ressalva:** esses números **não medem o esforço de desenvolvimento**. O código das duas POCs entrou no repositório num único commit, sem histórico anterior disponível, e os commits seguintes são dos testes de carga.

## 3. Verificação por biblioteca externa

**Verificador.** `avaliacao/conformidade/verificador-externo/verificar.mjs`, em JavaScript (Node 22). Não compartilha nenhuma biblioteca com o backend, que usa `@digitalbazaar/*`, `jsonld`, `jsonld-signatures` e `jose`. A auditoria `auditar-dependencias.mjs` confirma que nenhum pacote proibido aparece na árvore de dependências.

| Biblioteca | Versão | Uso |
|---|---|---|
| jsonld-streaming-parser | 5.0.2 | JSON-LD → RDF, com contextos locais |
| rdfjs-c14n | 3.1.4 | canonicalização RDFC-1.0 |
| n3 | 1.26.0 | serialização N-Quads |
| @noble/curves | 2.4.0 | Ed25519 e P-256 (ES256) |
| @noble/hashes | 2.4.0 | SHA-256 (hash do proof e digests das divulgações) |
| @scure/base | 2.4.0 | base58btc e base64url |

O SD-JWT (assinatura ES256, digests `_sd` e `cnf`) é verificado por código próprio, sem uma biblioteca de SD-JWT.

**Amostra A** (status list desligada, como na POC):
- 50 `ldp_vc`, escolhidos entre os 5.000 Certificados de Conclusão já emitidos pelo fluxo da gestão escolar;
- 50 `vc+sd-jwt` novos, emitidos por um cliente OID4VCI mínimo;
- 10 revogadas por formato, pelas rotas normais da POC e do Sunbird;
- 1 adulterada por formato.

A seleção usa semente 20261127. Os DIDs e contextos JSON-LD foram salvos em snapshot antes da verificação, e a verificação rodou sem rede: o `fetch` foi bloqueado e nenhuma chamada saiu. Os dados por item estão em `verificador-externo/amostra-a/resultado.csv`.

| Formato | Total | Assinaturas aceitas | Assinaturas rejeitadas | Revogadas (Sunbird) | Revogadas detectadas (externo) | Revogação não verificável |
|---|---|---|---|---|---|---|
| ldp_vc (Ed25519Signature2020) | 50 | 50 | 0 | 10 | 0 | 50 |
| ldp_vc adulterada | 1 | 0 | 1 | 0 | 0 | 1 |
| vc+sd-jwt (ES256) | 50 | 50 | 0 | 10 | 0 | 50 |
| vc+sd-jwt adulterada | 1 | 0 | 1 | 0 | 0 | 1 |
| vc+sd-jwt recebida pela walt.id v2 (cruzamento) | 1 | 1 | 0 | 0 | 0 | 1 |

**Resultados:**
- As 100 credenciais íntegras têm assinatura válida, e as 2 adulteradas (um campo do `credentialSubject` no ldp_vc, uma divulgação no SD-JWT) foram rejeitadas. O `POST /credentials/verify` do Sunbird concorda nos 102 casos (`proof` OK ou NOK).
- **Revogação depende do emissor.** As 20 revogadas continuam com assinatura válida. Só o próprio Sunbird (`GET /credentials/:id/verify` → `REVOKED`) sabe da revogação. Com a status list desligada, nenhuma credencial carrega `credentialStatus`, e o verificador externo só pode responder "não verificável". A Seção 5 repete a revogação com a status list ligada.
- O SD-JWT recebido pela walt.id v2 (formato `dc+sd-jwt`) também verifica.

**Armadilha de interoperabilidade (A41).** Na primeira rodada, 28 dos 50 SD-JWTs íntegros foram rejeitados pelo verificador externo. O `p256.verify` do noble exige s baixo por padrão, mas o JWS (RFC 7518) não exige isso, e o Sunbird não normaliza s. Confirmei por conta própria: 28 das 50 assinaturas têm s > n/2, e o `crypto` do Node valida as 50. Com o verificador corrigido, todas passam, e um teste de regressão cobre o caso. É uma divergência real entre implementações ES256: um verificador estrito em s rejeitaria cerca de metade das credenciais do Sunbird.

**Limitações:**
- **Emissor sem resolução pública.** O emissor dos dois formatos é `did:issuer:<uuid>`, um método DID que só o identity-service do Sunbird resolve (A27). O verificador externo usa um snapshot do documento DID, e um verificador de terceiros precisaria recebê-lo por outro canal. O `did:rcw` identifica as credenciais, não o emissor.
- **Uma só matrícula.** Os 50 SD-JWTs vêm da mesma matrícula, com titulares e `jti` diferentes. Isso testa assinatura e revogação, mas não a variedade de dados.
- **Mesmo `vct`.** Os SD-JWTs saíram com `vct` em `host.docker.internal:3401`, porque o proxy de captura estava ativo (A36/A40). Isso não altera a verificação criptográfica.

## 4. Interoperabilidade com a carteira walt.id

**Carteiras.** Usei duas, ambas na tag `1.2.0`, a mesma release nas duas (A16):
- `waltid/wallet-api2:1.2.0` (v2, OID4VCI/OID4VP 1.0 final), na porta 7006;
- `waltid/wallet-api:1.2.0` (v1, a referência legada, já deprecated), na porta 7001.

Elas rodaram em Docker (`avaliacao/conformidade/walt-id/docker-compose.yml`), e a v1 usou SQLite com a configuração de exemplo pública do repositório da walt.id (A17).

**Ajustes de ambiente, sem mudar as POCs:**
- `OID4VC_PUBLIC_URL=http://host.docker.internal:<porta>` durante a fase, para os containers alcançarem o emissor. Ela foi restaurada para `http://localhost:3400` no fim (A19/A53).
- Um proxy transparente em `:3401` gravou o tráfego como evidência (A36).

O fluxo é o pré-autorizado da Credencial Escolar (`vc+sd-jwt`), conduzido pela API REST das carteiras (`fluxo.mjs`).

**Matriz:**

| Linha | OID4VCI completou? | OID4VP completou? | Modo de `client_id` | Erro / ajuste |
|---|---|---|---|---|
| v2 sem correção (H0) | Não | n/a | n/a | `CredentialFormat does not contain element with name 'vc+sd-jwt'`: a v2 recusa o metadata antes do token (A23) |
| v2 com correção (H1) | Sim (`dc+sd-jwt` armazenada) | Sim (`verified`, 7/7 checks OK, 2 claims reveladas) | `redirect_uri:` (sem assinatura) | 6 ajustes aditivos no `oid4vc-service`, encontrados em sequência (abaixo) |
| v2, OID4VP assinado | n/a | Não testável | `did:` (Sunbird) | O Sunbird recusa criar o pedido: sem verifier DID resolvível, porque o emissor é `did:rcw` e o `VERIFIER_DID` está vazio (A52) |
| v1 sem correção (H0) | Não | n/a | n/a | `invalid_proof: inline jwk header not permitted alongside a registry-resolved holder DID` |
| v1 com correção (H1) | Não | n/a | n/a | O mesmo erro, agora pela causa certa: o PoP da v1 tem `kid` + `jwk`, o que o OID4VCI 1.0, Apêndice F.1, proíbe. Defeito da carteira, sem correção no Sunbird (A25/A35) |

**Correções no H1, todas aditivas.** As carteiras das POCs continuam lendo `credential`/`format` e passaram na regressão k6 (g1, u2, g3, u3; 0% de falhas).

| # | Problema exposto pela v2 | Regra | Correção |
|---|---|---|---|
| 1 | Metadata anuncia `vc+sd-jwt` | OID4VCI 1.0: o formato é `dc+sd-jwt` | `dc+sd-jwt` no modo 1.0 (`vc+sd-jwt` no draft 13) |
| 2 | `credential_signing_alg_values_supported` mistura JOSE e uma suíte LD | Apêndice A | `["ES256"]` no SD-JWT; omitido no `ldp_vc` (A32) |
| 3 | O nonce sem corpo com `Content-Type: application/json` dá 400 | §7: o pedido de nonce não tem corpo | Pedido sem corpo aceito; JSON malformado continua 400 (A33) |
| 4 | O PoP tem `iss` = `client_id` e é tratado como DID | Apêndice F.1 | `iss` só identifica o titular se for um DID (A34) |
| 5 | O pedido vem com `proofs.jwt[]` | §8.2 (1.0) | Aceita `proofs.jwt[0]` além de `proof.jwt` |
| 6 | A resposta tem só `credential` | §8.3 (1.0): `credentials[]` | `credentials: [{credential}]` mais os campos legados |

**Defeito da walt.id.** O `SigningAlgIdSerializer` da v2 (tag v1.2.0, e ainda na `main`) desserializa toda string como algoritmo JOSE e depois exige uma suíte LD nas configurações `ldp_vc`. Com isso, a v2 recusa qualquer metadata que anuncie algoritmos para `ldp_vc`. O Sunbird contorna o problema omitindo o campo, que é opcional (A32).

**Cruzamento.** O SD-JWT que a v2 armazenou foi validado pelo verificador externo (Seção 3).

**Desvios do Sunbird documentados e não corrigidos:**
- `client_id` com prefixo `did:` em vez de `decentralized_identifier:` (OID4VP 1.0 final), no modo assinado (`oid4vp.service.ts`);
- a mensagem de erro da v1 cita um "registry-resolved holder DID", que é enganoso, porque o `kid` da v1 é um thumbprint;
- o `vct` deriva da URL pública, então trocar o host invalida o casamento de DCQL das credenciais já emitidas (A40);
- com `ENABLE_AUTH` desligado na POC, `POST /oid4vc/offer` e `POST /vp/request` aceitam chamadas sem token.

## 5. Verificação com o emissor parado

**Procedimento.** O script `avaliacao/conformidade/emissor-parado/executar.sh <A|B>` verifica a amostra da configuração em 4 estados:
1. tudo no ar;
2. `credential` parado;
3. `credential` e `identity` parados;
4. os dois parados, com o DID e a status list em cache local (snapshot tirado no estado 1).

Cada estado registra o `docker compose ps` real. Um `trap` religa os containers e restaura o `.env` em qualquer saída. Isso foi testado interrompendo o script com SIGINT no estado 3.

**Fontes por estado (A43):**
- Nos estados 1 a 3, o verificador externo busca o DID e a lista ao vivo.
- No estado 4, ele usa o cache.
- Os contextos JSON-LD são sempre locais.
- A verificação do Sunbird usa `GET /credentials/:id/verify`.

**Configurações:**
- **A** (`STATUS_LIST_ENABLED=false`, padrão da POC): usa a amostra da Seção 3.
- **B** (flag ligada, sobre o H2): usa uma amostra própria de 50 + 50, com 10 revogadas por formato e 1 adulterada por formato. Os `ldp_vc` foram emitidos direto no credentials-service, com os mesmos `credentialSubject` da A (A49).

Cada célula cobre 51 itens por formato (50 + 1 adulterada). "ok" quer dizer que o resultado bate com a verdade conhecida da amostra; uma adulterada rejeitada também conta como ok.

**Configuração A** (os dois formatos deram o mesmo resultado):

| Estado | Assinatura (externa) | Revogação (externa) | Sunbird `/verify` |
|---|---|---|---|
| 1 tudo no ar | ok | não verificável | ok (detecta as 10 revogadas) |
| 2 credential parado | ok | não verificável | indisponível |
| 3 credential + identity parados | indisponível (DID não resolve) | não verificável | indisponível |
| 4 parados + cache | ok | não verificável | indisponível |

**Configuração B:**

| Estado | Formato | Assinatura (externa) | Revogação (externa) | Sunbird `/verify` |
|---|---|---|---|---|
| 1 tudo no ar | ldp_vc | ok | ok (10 revogadas, 40 não revogadas) | ok |
| 1 tudo no ar | vc+sd-jwt | ok | não verificável | ok |
| 2 credential parado | ldp_vc | ok | indisponível (lista fora do ar) | indisponível |
| 2 credential parado | vc+sd-jwt | ok | não verificável | indisponível |
| 3 credential + identity parados | ldp_vc | indisponível | indisponível | indisponível |
| 3 credential + identity parados | vc+sd-jwt | indisponível | não verificável | indisponível |
| 4 parados + cache | ldp_vc | ok | ok (pela lista em cache) | indisponível |
| 4 parados + cache | vc+sd-jwt | ok | não verificável | indisponível |

As matrizes completas, com contagens e motivos, estão em `emissor-parado/resultados/{A,B}/matriz.md`.

**Leitura dos resultados:**
- **Assinatura.** Com os dois formatos, a assinatura sobrevive ao emissor parado sempre que o documento DID está disponível, ao vivo ou em cache. O ponto fraco é a resolução do DID: `did:issuer` só é resolvido pelo identity-service, e sem ele (estado 3) nada pode ser verificado. Um método resolvível fora do emissor, como `did:web` hospedado à parte ou `did:key`, removeria essa dependência.
- **Revogação.** Na configuração A, a revogação existe só no banco do emissor: só o `/verify` do Sunbird a conhece, e só com ele no ar. Na B, a status list torna a revogação dos `ldp_vc` verificável por terceiros e, com a lista em cache, também com o emissor fora do ar. O frescor fica limitado à data do cache.
- **SD-JWT.** O payload nunca carrega status. A revogação funciona no Sunbird (`REVOKED`), mas fica invisível para o verificador externo em qualquer estado e configuração.
- **Rota da lista.** A lista é uma `RevocationList2020Credential` cujo id é um DID (`did:rcw:…`), servida por uma rota proprietária (`GET /credentials/status-list/:id`). Um verificador genérico não sabe chegar a ela a partir do `revocationListCredential`, porque o DID não tem um serviço que aponte para a rota. Aqui a URL foi montada pelo verificador.

**Defeitos da status list corrigidos no H2.** Cada um, sozinho, impedia o uso da status list:

| # | Defeito | Antes | Depois |
|---|---|---|---|
| 1 | O `@techsavvyash/bitstring@3.2.0` embrulha `import("base64url-universal")` (D8) | Credencial sem `credentialStatus`; log `TypeError: base64url.encode is not a function` | `credentialStatus` presente, sem erro |
| 2 | A lista é assinada com `proof: {}` e guardada sem o contexto da suíte que o assinador acrescenta (A46) | A lista publicada não verifica fora do Sunbird | A lista verifica; uma lista forjada (bit apagado) é rejeitada |
| 3 | `vc.verifyCredential` é chamado sem `checkStatus` (A50) | `/verify` dá `proof=NOK` em todo `ldp_vc` com status | `proof=OK`; a revogação vem da lista |

As evidências estão em `emissor-parado/resultados/`: `status-list-antes.json`, `status-list-*-so-bitstring.json`, `status-list-depois.json`, `status-list-ida-e-volta.json` e `B-antes-checkStatus/`.

**Limitação.** Uma lista assinada antes do H2 continua inválida até a próxima revogação, que a reassina.

## 6. Achados de conformidade

**Corrigidos no Sunbird RC:**

| # | Achado | Efeito | Correção |
|---|---|---|---|
| C1 | O metadata anuncia SD-JWT como `vc+sd-jwt` | Uma carteira 1.0 final recusa o emissor | H1: `dc+sd-jwt` no modo 1.0 |
| C2 | `credential_signing_alg_values_supported` mistura JOSE e suíte LD | Desvio do Apêndice A; interage com um bug da walt.id | H1: algoritmos por formato |
| C3 | O nonce sem corpo, enviado com `Content-Type: application/json`, dá 400 | A v2 não obtém o `c_nonce` | H1 |
| C4 | O `iss` do PoP (`client_id`) é tratado como DID | Um PoP válido pelo Apêndice F.1 é rejeitado | H1 |
| C5 | O pedido só aceita `proof`, e a resposta só traz `credential` | Formatos do draft 13; uma carteira 1.0 não recebe | H1: aditivo (`proofs`, `credentials[]`) |
| C6 | A codificação do bitstring quebra na dependência `@techsavvyash/bitstring@3.2.0` | Com a status list ligada, as credenciais saem sem `credentialStatus` | H2 |
| C7 | A lista publicada é assinada com `proof: {}` e perde o contexto da suíte | A lista não é verificável por terceiros | H2 |
| C8 | `vc.verifyCredential` é chamado sem `checkStatus` | Com a status list ligada, todo `ldp_vc` falha no `/verify` | H2 |

**Documentados e não corrigidos (fora do escopo):**

| # | Achado | Efeito |
|---|---|---|
| N1 | O emissor usa `did:issuer:<uuid>` e as credenciais usam `did:rcw`, métodos que só o identity-service resolve | Sem esse serviço, nenhum terceiro verifica a assinatura (Seção 5, estado 3); o verificador externo depende de um snapshot |
| N2 | O SD-JWT não carrega status | A revogação do SD-JWT nunca é verificável fora do emissor |
| N3 | A status list tem um DID como id e é servida por uma rota proprietária | Um verificador genérico não chega à lista a partir de `revocationListCredential` |
| N4 | O `client_id` assinado do OID4VP usa o prefixo `did:` em vez de `decentralized_identifier:` | Desvio do OID4VP 1.0 final; o modo assinado exige um verifier DID resolvível que a POC não tem |
| N5 | O `vct` deriva da URL pública | Trocar o host invalida o casamento de DCQL das credenciais emitidas |
| N6 | A mensagem de erro do PoP com `kid` + `jwk` cita um "registry-resolved holder DID" | Diagnóstico enganoso para quem integra carteiras |
| N7 | O ES256 do Sunbird não normaliza o s (cerca de metade das assinaturas tem s alto) | Conforme o JWS, mas rejeitado por verificadores estritos em s baixo, como o padrão do `@noble/curves` |

**Defeitos de terceiros:**
- walt.id v1 (1.2.0): o PoP leva `kid` e `jwk` ao mesmo tempo, o que o Apêndice F.1 proíbe.
- walt.id v2 (1.2.0): o `SigningAlgIdSerializer` impede qualquer algoritmo declarado em `ldp_vc`.

## 7. Limitações

- **Esforço real.** Não é mensurável: o código das POCs entrou no repositório num único commit, sem histórico anterior. As métricas de histórico da Seção 2 descrevem só o repositório da avaliação.
- **Formatos.** Só `ldp_vc` e `vc+sd-jwt` foram avaliados. `mso_mdoc` aparece apenas como suporte do backend.
- **Carteira v1.** A walt.id v1 está deprecated. Ela serve de referência legada, e a carteira 1.0 final é a v2.
- **OID4VP assinado.** Não foi testado com carteira, porque exigiria um verifier DID resolvível (`did:web`).
- **Amostras.** São de tamanho pequeno (50 + 10 revogadas por formato e configuração). Os SD-JWTs são todos de uma só matrícula, e os `ldp_vc` da amostra B foram emitidos direto no credentials-service, não pelo fluxo da gestão escolar (A49).
- **Snapshot.** O verificador externo depende do snapshot do DID do emissor e dos contextos JSON-LD, obtidos com o emissor no ar.
- **Listas antigas.** Listas assinadas antes do H2 só ficam verificáveis depois da próxima revogação.
- **Testes do credentials-service.** 5 das 7 suítes já falhavam no código original por um problema de ambiente (`vc.types`). As correções C7 e C8 foram validadas ao vivo, não por teste unitário.
- **Ambiente.** Tudo rodou numa única máquina local (Docker Desktop no Windows). Não houve medição de desempenho nesta avaliação; ela está em `load-tests/`.
