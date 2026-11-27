# Carteiras walt.id para teste de interoperabilidade

Duas carteiras locais, com tags fixas **1.2.0** (git tag `v1.2.0` de `walt-id/waltid-identity`; configs baixadas dessa tag).

| Serviço | Imagem | Porta | Swagger | OpenAPI |
|---|---|---|---|---|
| Wallet API v2 | `waltid/wallet-api2:1.2.0` | 7006 | http://localhost:7006/swagger | `/api.json` |
| Wallet API v1 (legado, deprecado) | `waltid/wallet-api:1.2.0` | 7001 | http://localhost:7001/swagger | `/api.json` |

```bash
docker compose up -d      # projeto: waltid-avaliacao
docker compose down       # dados persistem em ./data (ignorado pelo git)
```

Ambos têm `extra_hosts: host.docker.internal:host-gateway`; de dentro dos contêineres,
`http://host.docker.internal:3400/health` foi testado (curl) e respondeu 200.
Em URLs de oferta/requisição que apontem para serviços no host, use `host.docker.internal:<porta>`.

## Configuração

- `config-v2/`: original de `waltid-services/waltid-wallet-api2/config` @ v1.2.0, **sem alterações**
  (sem autenticação; persistência SQLite em `data/wallet2.db`).
- `config-v1/`: originais de `docker-compose/wallet-api/config` @ v1.2.0 (que já traz `dev-mode` ligado
  e chaves de auth de exemplo), com 3 ajustes: `db.conf` trocado de Postgres para SQLite (`data/wallet.db`),
  `web.conf` com porta literal 7001, `auth.conf` com `audTokenClaim`/`issTokenClaim` = `http://localhost:7001`
  (no original eram variáveis de ambiente). **Rotas legadas (`/exchange/*`) já vêm habilitadas; nada foi
  alterado para OID4VCI/OID4VP.** Auth legada (`auth`) fica ativa: exige login e Bearer token.

## REST — Wallet API v2 (http://localhost:7006, sem auth)

```bash
# 1. criar carteira -> {"walletId":"..."}   (listar: GET /wallet)
curl -XPOST localhost:7006/wallet -H 'content-type: application/json' -d '{"noDidStore":false}'
# 2. a carteira precisa de chave e DID (senão: "holds no key usable for signing")
curl -XPOST localhost:7006/wallet/$W/keys/generate -H 'content-type: application/json' \
     -d '{"backend":"jwk","keyType":"secp256r1"}'          # -> {"keyId":..}
curl -XPOST localhost:7006/wallet/$W/dids/create -H 'content-type: application/json' \
     -d '{"method":"jwk","options":{}}'
# 3. receber credencial (pre-authorized code); campos opcionais: txCode, did, keyId
curl -XPOST localhost:7006/wallet/$W/credentials/receive -H 'content-type: application/json' \
     -d '{"offerUrl":"openid-credential-offer://?credential_offer_uri=..."}'
#    -> {"credentialIds":[...],"deferredTransactionIds":{}}
# 4. listar
curl localhost:7006/wallet/$W/credentials                  # -> [] / [{id,format,issuer,subject,label,addedAt}]
# 5. apresentar (fluxo DCQL completo); opcionais: keyId, did, runPolicies
curl -XPOST localhost:7006/wallet/$W/credentials/present -H 'content-type: application/json' \
     -d '{"requestUrl":"openid4vp://authorize?..."}'
#    -> {transmission_success, verifier_response, redirect_to, ...}
```
Outras: `GET /wallet/{id}/credentials/{credId}` (bruta), `POST .../credentials/present/preview`, `.../receive/resolve-offer`.
Verificado: passos 1, 2, 4 e a chamada do 3 (chegou a buscar a oferta; 404 esperado com URL falsa).

## REST — Wallet API v1 (http://localhost:7001, Bearer token)

```bash
# 1. registrar (uma vez) e logar -> {"id","token","username"}
curl -XPOST localhost:7001/wallet-api/auth/register -H 'content-type: application/json' \
     -d '{"type":"email","name":"avaliacao","email":"avaliacao@example.com","password":"senha-avaliacao"}'
curl -XPOST localhost:7001/wallet-api/auth/login -H 'content-type: application/json' \
     -d '{"type":"email","email":"avaliacao@example.com","password":"senha-avaliacao"}'
# 2. id da carteira (já criada, com chave e DID padrão, no registro)
curl localhost:7001/wallet-api/wallet/accounts/wallets -H "Authorization: Bearer $T"   # .wallets[0].id = $W
# 3. receber (corpo = a URL em texto puro, NÃO JSON); query opcionais: did, pinOrTxCode, requireUserInput
curl -XPOST "localhost:7001/wallet-api/wallet/$W/exchange/useOfferRequest" \
     -H "Authorization: Bearer $T" -H 'content-type: text/plain' -d 'openid-credential-offer://?credential_offer_uri=...'
# 4. listar
curl localhost:7001/wallet-api/wallet/$W/credentials -H "Authorization: Bearer $T"     # -> []
# 5. apresentar (antes, opcional: POST .../exchange/matchCredentialsForPresentationRequest, mesmo estilo,
#    ou .../exchange/resolvePresentationRequest com a URL em texto puro para ver o que é pedido)
curl -XPOST "localhost:7001/wallet-api/wallet/$W/exchange/usePresentationRequest" \
     -H "Authorization: Bearer $T" -H 'content-type: application/json' \
     -d '{"presentationRequest":"openid4vp://authorize?...","selectedCredentials":["<id da credencial>"]}'
#    opcionais: "did", "disclosures": {"<credId>":["..."]}, "note"
```
