# Emissor parado — configuração A

Cada célula: dimensão = resultado (contagens). `ok` = resultado correto frente à verdade conhecida da amostra (inclui 1 adulterada por formato na assinatura).

## ldp_vc

| Estado | Containers | Assinatura (externa) | Revogação (externa) | Sunbird verify |
|---|---|---|---|---|
| 1 tudo no ar | credential=running identity=running | ok: ok 51 | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | ok: ok 51 |
| 2 credential parado | credential=exited identity=running | ok: ok 51 | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | indisponivel: indisponivel 51<br>_indisponivel: GET verify: ECONNREFUSED_ |
| 3 credential+identity parados | credential=exited identity=exited | indisponivel: indisponivel 51<br>_indisponivel: DID did:issuer:17c7c39b-5855-4b26-9c35-44dbd559c59d não resolvido: ECONNRESET_ | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | indisponivel: indisponivel 51<br>_indisponivel: GET verify: ECONNREFUSED_ |
| 4 parados + cache | credential=exited identity=exited | ok: ok 51 | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | indisponivel: indisponivel 51<br>_indisponivel: GET verify: ECONNREFUSED_ |

## vc+sd-jwt

| Estado | Containers | Assinatura (externa) | Revogação (externa) | Sunbird verify |
|---|---|---|---|---|
| 1 tudo no ar | credential=running identity=running | ok: ok 51 | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | ok: ok 51 |
| 2 credential parado | credential=exited identity=running | ok: ok 51 | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | indisponivel: indisponivel 51<br>_indisponivel: GET verify: ECONNREFUSED_ |
| 3 credential+identity parados | credential=exited identity=exited | indisponivel: indisponivel 51<br>_indisponivel: DID did:issuer:17c7c39b-5855-4b26-9c35-44dbd559c59d não resolvido: ECONNRESET_ | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | indisponivel: indisponivel 51<br>_indisponivel: GET verify: ECONNREFUSED_ |
| 4 parados + cache | credential=exited identity=exited | ok: ok 51 | nao_verificavel: nao_verificavel 51<br>_nao_verificavel: credencial sem credentialStatus: a revogação só existe no banco do emissor_ | indisponivel: indisponivel 51<br>_indisponivel: GET verify: ECONNREFUSED_ |

