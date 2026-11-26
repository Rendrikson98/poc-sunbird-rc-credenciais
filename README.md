# poc-sunbird-rc

Duas POCs de credenciais verificáveis sobre o backend do [Sunbird RC](https://github.com/Sunbird-RC/sunbird-rc-core):

| Pasta | Cenário | Porta |
|---|---|---|
| [`credential-ui/`](credential-ui/README.md) | Universidade DPI: secretaria, carteira, restaurante, estágio e diploma | 5050 |
| [`gestao-escolar/`](gestao-escolar/README.md) | Ensino básico: hub de dados, módulo de credenciais, escola, carteira e verificador | 5070 |

As duas são Node puro (sem `npm install`, sem build) e usam o mesmo backend.

## Pré-requisitos

- Node 16+ e Docker Desktop.
- No Windows, rode os comandos `bash` no Git Bash.
- O backend `sunbird-rc-core` na branch `poc-local`, clonado ao lado deste repositório (`../sunbird-rc-core`). Essa branch tem as alterações do `credentials-service` que as POCs usam, o `.env.poc` e o `start-local-stack.sh`.

### Primeira vez: construir as imagens

```bash
cd ../sunbird-rc-core
docker build -t sunbird-rc-identity:local          services/identity-service
docker build -t sunbird-rc-credential-schema:local services/credential-schema
docker build -t sunbird-rc-credential:local        services/credentials-service
docker build -t sunbird-rc-oid4vc-service:local    services/oid4vc-service
```

## Como rodar

1. **Abra o Docker Desktop** e espere ele iniciar.

2. **Suba o backend:**
   ```bash
   cd ../sunbird-rc-core
   bash start-local-stack.sh
   ```
   O script cria o `.env` na primeira vez, destrava o Vault e sobe db, vault, identity (`:3332`), credential-schema (`:3333`), credential (`:3000`) e oid4vc-service (`:3400`). Leva cerca de 1 minuto. Se os containers já estiverem rodando, ele só confere e termina.

3. **Suba as POCs**, cada uma num terminal:
   ```bash
   cd credential-ui && node serve.mjs
   cd gestao-escolar && node server.mjs
   ```

4. **Abra no navegador:**
   - Universidade DPI: http://localhost:5050/universidade.html
   - Gestão escolar: http://localhost:5070/

## Como desligar

Feche os terminais das POCs com `Ctrl+C` e pare o backend:

```bash
cd ../sunbird-rc-core
docker compose --profile oid4vc stop
```

## Quando precisar

- **Mudou o código de um serviço do backend:** reconstrua a imagem dele e recrie o container. Exemplo com o credential:
  ```bash
  docker build -t sunbird-rc-credential:local services/credentials-service
  docker compose up -d --force-recreate credential
  ```
- **Apagar os dados da gestão escolar:** botão **Zerar dados** no Módulo de Credenciais.
- **Usar no celular:** veja as seções sobre túnel HTTPS nos READMEs de cada POC.

## Cuidados

- Não apague `../sunbird-rc-core/keys.txt` nem as pastas `db-data` e `vault-data`. O `keys.txt` destrava o Vault, e sem esses arquivos os emissores (DIDs) e as credenciais criados se perdem.
- Depois de reiniciar o computador, rode `bash start-local-stack.sh` de novo.
