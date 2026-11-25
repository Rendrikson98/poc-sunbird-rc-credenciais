# Console de Credenciais (POC local)

Interface web para exercitar o fluxo de credenciais verificáveis do Sunbird RC:
criar a **entidade certificadora** (DID do emissor), **criar** uma credencial
compartilhável via QR (OID4VCI), **adicioná-la a uma carteira** via QR, e
**verificá-la** via consentimento dinâmico (OID4VP).

É uma POC: uma página estática (HTML + JS puro, sem build) que fala direto com
os três microserviços Node do Sunbird RC.

## Pré-requisitos

A stack precisa estar no ar. Use o script da raiz do repositório:

```bash
bash start-local-stack.sh
```

Isso sobe (entre outros): identity (`:3332`), credential-schema (`:3333`),
credential (`:3000`), além de db, keycloak e vault. Com `ENABLE_AUTH=false`
(padrão do `.env`), nenhuma autenticação é necessária.

Confirme que os três respondem:

```bash
curl -s localhost:3332/health
curl -s localhost:3333/health
curl -s localhost:3000/health
```

## Aba "Credencial + QR" (OID4VCI) — pré-requisitos adicionais

A aba **Credencial + QR** gera uma oferta de credencial (QR code) para uma
carteira digital, usando o `oid4vc-service` (porta 3400). Para funcionar, além
da stack acima:

1. **Suba o `oid4vc-service`** (está num profile opcional):
   ```bash
   docker compose --profile oid4vc up -d oid4vc-service
   curl -s localhost:3400/health
   ```

2. **Use imagens locais para `credential-schema` e `identity`.** As imagens
   publicadas `v2.0.3` estão atrás do código-fonte e **não** suportam o OID4VCI:
   - o `credential-schema` `v2.0.3` não persiste o campo `oid4vciConfig` (sem
     ele, nenhum schema aparece em `/credential-schema/oid4vci-configs` e a
     oferta falha com 404);
   - o `identity` `v2.0.3` não tem o endpoint `POST /utils/sign-jwt` que o
     `oid4vc-service` usa ao emitir o token (erro 500 "Error signing JWT").

   Builde e recrie os dois a partir do código local:
   ```bash
   docker build -t sunbird-rc-credential-schema:local services/credential-schema
   docker build -t sunbird-rc-identity:local services/identity-service

   docker compose \
     -f docker-compose.yml -f docker-compose.platform.yml -f docker-compose.override.yml \
     up -d --no-deps credential-schema identity
   ```

3. **O schema precisa estar `PUBLISHED` e com opt-in OID4VCI.** A aba
   "Credencial + QR" já cria assim (status `PUBLISHED` +
   `oid4vciConfig.oid4vciEnabled: true`).

### Como a aba "Credencial + QR" funciona

1. Crie (ou selecione) um schema habilitado para OID4VCI.
2. Preencha os dados do aluno e clique em **"Gerar oferta + QR"**.
3. A UI chama `POST /oid4vc/offer`, recebe o `qr_data`
   (`openid-credential-offer://...`) e renderiza o **QR code** na tela, além de
   mostrar o `credential_offer_uri` copiável.
4. Uma carteira escaneia o QR e puxa a credencial (fluxo pre-authorized_code:
   a wallet troca o código por um token em `/oid4vc/token` e busca a VC em
   `/oid4vc/credential`).

### Limitação importante (POC local)

O QR aponta para `http://localhost:3400` (o `PUBLIC_URL` do serviço). **Um
celular físico não alcança `localhost` do seu computador.** Então o QR só
funciona com uma wallet/emulador rodando na própria máquina. Para testar num
celular real é preciso:

- expor o `oid4vc-service` numa URL pública HTTPS (um túnel como `ngrok` ou
  `cloudflared`), e
- setar `OID4VC_PUBLIC_URL` para essa URL antes de subir o serviço.

Wallets OID4VCI conformes recusam `http://` e `localhost`, por isso o túnel
HTTPS é necessário para um dispositivo físico.

## Cenário Universidade DPI

Simulação de um caso real em quatro partes: (1) a secretaria da universidade
emite credenciais para os alunos, (2) o aluno guarda na carteira do celular, (3)
o restaurante universitário confere o vínculo, (4) uma empresa recebe inscrições
para um estágio e aceita os dados acadêmicos pela carteira. **Partes 1 a 4 prontas.**

### Parte 1 — Secretaria Acadêmica (`universidade.html`)

Abra `http://localhost:5050/universidade.html`.

1. **Login simulado:** informe o nome do operador (sem senha).
2. **Escolha o aluno** na lista (base simulada em `alunos-dpi.json`: Luana,
   Maria e Ana com matrícula ativa, João trancada, Pedro concluída).
3. **Revise** dados cadastrais, vínculo e histórico escolar (o coeficiente de
   rendimento é calculado: média das notas ponderada pela carga horária das
   disciplinas encerradas).
4. **Certifique** marcando a declaração e clique em **Emitir credencial (QR)**.
   O aluno escaneia o QR na carteira.
5. Em **Credenciais emitidas**, o operador vê as credenciais do aluno (depois
   que ele as aceita na carteira) e pode **revogá-las**, por exemplo quando a
   situação da matrícula muda.

Na primeira execução, a página cria a identidade digital da universidade (um
DID emissor com o nome "Universidade DPI") e o schema `CredencialAcademicaDPI`.
Nas seguintes, ela os encontra no backend e reutiliza.

**Uma credencial só, em SD-JWT.** A Credencial Acadêmica reúne vínculo e
histórico, mas usa o formato `vc+sd-jwt`, em que cada campo de primeiro nível é
uma revelação separada. A carteira envia ao verificador só os campos pedidos: o
restaurante recebe a situação da matrícula sem o histórico. (Isso não seria
possível com `ldp_vc`, em que a credencial vai inteira.) A granularidade é por
campo: o histórico (`periodos`) vai inteiro ou não vai.

**Validade.** A credencial traz o campo `validoAte` (fim do semestre atual),
assinado pela universidade. O `oid4vc-service` não permite definir a expiração
padrão (`exp`) na oferta, então são os verificadores da POC que vão conferir
esse campo.

### Parte 2 — Carteira Estudantil (`wallet.html`)

A carteira tem a identidade da Universidade DPI e mostra a Credencial Acadêmica
como uma carteirinha (nome, curso, matrícula, validade, coeficiente e situação).
Tocar em **Detalhes** abre os dados pessoais, o vínculo, o histórico por período
e a verificação.

- **Ao receber**, a carteira confere sozinha que cada campo pertence à
  credencial e que a assinatura é da universidade (chave pública publicada no
  DID do emissor). Se algo não conferir, a credencial é descartada.
- **Ao apresentar** (botão **Apresentar** no cartão → QR do verificador), a
  tela de consentimento mostra o que será compartilhado, o que **não** será e o
  que sempre vai junto (emissor, identificador da credencial e a chave do
  titular). A carteira envia só os campos pedidos, com uma prova de que o aluno
  é o dono da credencial, amarrada àquele pedido e àquele verificador.
- **Situação:** ao abrir, a carteira consulta se a credencial foi revogada e
  confere o `validoAte`; credenciais revogadas ou vencidas ganham um carimbo.
- Revogar é papel da universidade (painel da Secretaria). A carteira só permite
  **remover do aparelho**, o que não revoga nada.
- O verificador ainda aparece como um endereço (`localhost:3400`): no modo de
  pedido não assinado usado na POC, a identidade dele não é confirmada, e a
  carteira avisa isso.
- O verificador genérico antigo (`verifier.html`) pede `ldp_vc` e não reconhece
  a Credencial Acadêmica; os verificadores do restaurante e do estágio (partes 3
  e 4) a pedem em SD-JWT.

### Parte 3 — Restaurante Universitário (`restaurante.html`)

Um totem na entrada. Abra `http://localhost:5050/restaurante.html`. O QR fica
sempre na tela e se renova sozinho antes de expirar. O aluno toca em
**Apresentar** na carteira, escaneia e autoriza. O totem mostra **ACESSO
LIBERADO** (verde) ou **ACESSO NEGADO** (vermelho, com o motivo) e volta ao QR
depois de 6 segundos.

**O que é pedido:** só a situação da matrícula e a validade (revelações), mais o
emissor (`iss`) e o id da credencial (`jti`), que ficam na parte assinada e
sempre acompanham a credencial. Nome, CPF, curso e histórico não são pedidos e
não saem da carteira.

**Regra de acesso.** Liberado somente se todas as condições valerem:

1. apresentação autêntica (assinatura da universidade, posse da chave pelo
   aluno, código de uso único do pedido), conferida pelo `oid4vc-service`;
2. emissor igual ao DID confiável da Universidade DPI;
3. credencial não revogada;
4. `validoAte` não passou;
5. situação **ATIVA**.

Se a consulta de revogação falhar, o acesso é negado (falha fechada).

Por que pedir `iss` e `jti`:

- O resultado da verificação não informa o emissor, e o tipo da credencial
  (`vct`) é só um nome que outro emissor poderia repetir. O totem compara o
  `iss` com o DID da universidade, que ele obtém do schema
  `CredencialAcademicaDPI` ao iniciar.
- Com o `jti`, a revogação é consultada por id e a resposta traz só o status.
  (O verificador genérico antigo buscava a credencial pelo titular, e essa busca
  devolve a credencial inteira.)

**Registro:** contadores de liberados e negados do dia e os últimos acessos, sem
nenhum dado pessoal nem id de credencial.

Limites conhecidos:

- A prova de posse garante que quem apresenta tem a chave da carteira, não que
  é a pessoa da credencial. Um aluno que empresta o celular empresta o acesso;
  impedir isso exigiria biometria ou foto, fora do escopo da POC.
- O `jti` (e o identificador do titular) é o mesmo a cada refeição, então um
  restaurante que guardasse esses valores conseguiria acompanhar a frequência de
  um aluno. O totem não guarda; resolver de verdade exigiria credenciais de uso
  único ou provas sem identificador fixo.
- Na carteira, o restaurante aparece como `localhost:3400`: no modo de pedido
  não assinado da POC, a identidade do verificador não é confirmada.

### Parte 4 — Inscrição em estágio na TechNova (`estagio.html`)

Portal de carreiras de uma empresa fictícia, a **TechNova Soluções**, com
identidade visual própria (verde-petróleo e coral), para não se confundir com
os sistemas da universidade. Abra `http://localhost:5050/estagio.html`.

**Candidatar-se.** Um formulário comum de inscrição para a vaga "Estágio em
Desenvolvimento de Software", com duas formas de preencher:

- **Manual:** o candidato digita nome, e-mail, instituição, curso e situação da
  matrícula e anexa o histórico em PDF. O upload é simulado: só o nome do
  arquivo é registrado.
- **Carteira digital:** **Usar carteira digital** abre um QR (com **Copiar
  código** para quem não tem câmera). Depois que o aluno autoriza na carteira,
  nome, instituição, curso e situação da matrícula ficam preenchidos e
  bloqueados, com o selo "verificado". O histórico aparece por período no lugar
  do anexo. O candidato completa e-mail, telefone e motivação.
  **Preencher manualmente** descarta os dados da credencial.

**O que é pedido à carteira:** `nomeCompleto`, `curso`, `situacaoMatricula` e
`periodos` (revelações), mais `iss` e `jti` (parte assinada). CPF, nascimento,
e-mail, matrícula, coeficiente e validade ficam na carteira.

**O portal não avalia o candidato.** Ele não aplica regra de aptidão, e uma
matrícula trancada ou concluída também é aceita: a análise é do RH. O portal só
garante a origem dos dados e os aceita quando:

1. a apresentação é autêntica (conferida pelo `oid4vc-service`);
2. o emissor é o DID confiável da Universidade DPI;
3. a credencial não foi revogada (falha fechada se a consulta falhar);
4. os quatro campos pedidos vieram.

Se algo falhar, o modal mostra o motivo e gera um novo código. O candidato pode
tentar de novo ou preencher à mão.

**Recrutamento (RH).** A segunda aba lista as inscrições (guardadas no
`localStorage` do navegador) e mostra a origem dos dados acadêmicos:
"Credencial verificável" ou "Manual + PDF". No detalhe de uma inscrição
verificada aparecem o emissor, a data da conferência, o histórico recebido e o
botão **Consultar a universidade**, que confere de novo se a credencial foi
revogada. As inscrições manuais trazem o aviso de que o PDF precisa ser
conferido à mão.

Limites conhecidos:

- A situação da matrícula vale no momento da conferência. O portal não pede
  `validoAte`, porque a inscrição registra a data em que os dados foram
  conferidos.
- Os dados vindos da credencial podem ser alterados por quem tem acesso ao
  navegador (`localStorage`). Num sistema real, a empresa guardaria a
  apresentação recebida no servidor.
- Como no restaurante, a empresa aparece na carteira como `localhost:3400`.

### Diploma com modelo HTML (`diploma-dpi.hbs.html`)

Além da Credencial Acadêmica, a Secretaria emite o **Diploma** para alunos com
curso concluído e registro lançado na base (na POC, só o Pedro). Ele é uma
credencial separada, `DiplomaDPI`, em `ldp_vc`, e tem um modelo HTML cadastrado
no Sunbird RC, a partir do qual o serviço gera o PDF.

**Como funciona no Sunbird RC:**

1. O modelo Handlebars é cadastrado no credential-schema, ligado ao schema:
   `POST /template {schemaId, schemaVersion, template, type:'Handlebar'}` →
   `templateId`. (Também há `GET /template?schemaId=`, `PUT` e `DELETE`.)
2. O credential-service preenche o modelo com o `credentialSubject` da
   credencial guardada e devolve HTML ou PDF:
   `GET /credentials/:id` com `Accept: text/html` ou `application/pdf` e o
   header `templateid`.

**Na POC:**

- Ao entrar, a Secretaria cria o schema `DiplomaDPI` (mesmo DID emissor) e
  cadastra o modelo lido de `diploma-dpi.hbs.html`. Se o arquivo mudar, o
  modelo cadastrado é atualizado (mesmo `templateId`). Para mudar o visual,
  edite o arquivo e recarregue a Secretaria.
- Na tela do aluno, a seção **Diploma** mostra título, conclusão, colação e
  registro, com **Pré-visualizar diploma** (montado no navegador com o mesmo
  modelo, num iframe sem scripts). O nome do operador vai no diploma como
  responsável pela Secretaria Acadêmica.
- **Emitir diploma** (depois de o operador certificar) assina e registra o
  diploma direto no credential-service (`POST /credentials/issue`). Ele passa
  a existir na hora, com PDF, tenha o aluno carteira ou não. O titular desse
  registro é a matrícula (`urn:dpi:matricula:<n>`), já que a chave do aluno
  ainda não existe. Com um diploma válido registrado, o botão fica bloqueado
  até ele ser revogado.
- **Enviar para a carteira (QR)**, em cada diploma registrado, gera pelo
  OID4VCI uma cópia com exatamente os dados do registro, amarrada à chave do
  aluno. Registro e cópias se ligam pelo `numeroRegistro`; a seção mostra
  quantas cópias o aluno tem. Enquanto o QR está aberto, a página avisa quando
  o aluno aceita.
- **Revogar diploma** revoga o registro e todas as cópias com o mesmo número.
- Em **Credenciais emitidas**, cada item mostra o tipo (Credencial Acadêmica,
  registro do diploma ou cópia na carteira), e os diplomas têm **Ver PDF** e
  **Baixar PDF**.
- A Credencial Acadêmica continua só pelo OID4VCI: ela só existe depois que o
  aluno a aceita na carteira.
- Na carteira, o diploma tem um cartão próprio (creme e dourado) com **Ver
  PDF**. No detalhe aparecem **Ver PDF** e **Baixar PDF**. A carteira descobre o
  modelo pelo schema `DiplomaDPI` do mesmo emissor.

**Por que `ldp_vc` e não SD-JWT:** o credential-service guarda o SD-JWT
"envelopado", sem `credentialSubject`, e a renderização falha
(`Cannot set properties of undefined (setting 'qr')`). Para o diploma isso não
é perda: ele é feito para ser mostrado inteiro.

**Cuidados com o modelo:**

- O modelo recebe só o `credentialSubject` (mais `qr`), e o Handlebars do
  serviço não tem helpers. Por isso a credencial traz `dataConclusaoExtenso` e
  `dataColacaoExtenso` prontos.
- O PDF é gerado pelo wkhtmltopdf (WebKit antigo, A4, sem JavaScript): use
  tabelas e CSS simples (sem flexbox, grid ou variáveis CSS) e imagens
  embutidas (o logo está em SVG inline). O wkhtmltopdf aplica "smart
  shrinking" (~0,8); o `zoom: 1.25` no `body` compensa. As fontes
  Georgia/Times não existem no container, então o PDF sai em fonte sem serifa.
- **Orientação:** o diploma é A4 paisagem. O wkhtmltopdf ignora o `@page` do
  CSS, então o modelo declara `<meta name="pdf-orientation" content="landscape">`.
  Sem esse meta, o PDF continua em retrato.

**Mudanças no credential-service** (`services/credentials-service`, exigem
reconstruir a imagem `sunbird-rc-credential:local` e recriar o container):

- `rendering.utils.service.ts`: lê o meta `pdf-orientation` do modelo e passa
  `orientation` ao wkhtmltopdf.
- `rendering.utils.service.ts`: entrega ao modelo `credentialId`,
  `validationUrl`, `validationPage` e `validationQr` (configurável por
  `CREDENTIAL_VALIDATION_URL`).
- `credentials.controller.ts`: `GET /credentials/:id` passa a responder com
  `Content-Type: application/pdf` ou `text/html; charset=utf-8`. Antes o PDF
  saía sem tipo e o navegador mostrava os bytes como texto. (O serviço roda em
  Fastify; o header é definido com `@Res({ passthrough: true })`.) As páginas
  da POC também fixam o tipo `application/pdf` ao montar o arquivo, então
  funcionam mesmo com a imagem antiga.
- Ao cadastrar, o serviço avisa quando os campos do modelo não batem com os
  obrigatórios do schema. É só um aviso.
- O `qr` que o serviço oferece não foi usado: o conteúdo vem compactado em
  PixelPass (não abre na câmera comum) e aponta para
  `http://credential:3000/...`, endereço interno do Docker. O diploma usa o
  `validationQr` (abaixo).

### QR de validação impresso no diploma (`validar-diploma.html`)

O PDF do diploma traz no rodapé um QR comum, o endereço da página de validação
e o código do diploma (o id da credencial). Quem recebe o papel ou o PDF
escaneia com a câmera do celular, ou abre o endereço e digita o código, e vê
na página da universidade se o diploma é autêntico e continua válido.

**Como o QR chega ao modelo:** o credential-service passou a entregar ao
modelo, além do `credentialSubject`:

| Variável | Conteúdo |
|---|---|
| `credentialId` | id da credencial (código impresso) |
| `validationUrl` | link de validação, montado com `CREDENTIAL_VALIDATION_URL` |
| `validationPage` | o mesmo endereço sem o código, para imprimir |
| `validationQr` | imagem PNG (data URL) de um QR comum do link |

`CREDENTIAL_VALIDATION_URL` fica no `docker-compose.yml` (serviço
`credential`); o padrão é `http://localhost:5050/validar-diploma.html?id=`. O id
é anexado ao fim, ou substitui `{id}` se o valor tiver esse marcador. Sem a
variável, não há link nem QR, e o modelo usa o texto antigo (`{{#if validationQr}}`).

**Para validar pelo celular**, o endereço precisa ser alcançável por ele:
defina no `.env` `CREDENTIAL_VALIDATION_URL=https://<túnel>/validar-diploma.html?id=`
(ou `http://<IP do Mac>:5050/...`) e recrie o container `credential`. Os PDFs
gerados depois disso trazem o novo endereço; o QR é montado a cada geração do
PDF, não fica gravado na credencial.

**A página de validação** (identidade da DPI, pública):

- lê `?id=` do link ou o código digitado (aceita o id completo, só o UUID ou o
  link inteiro colado);
- busca a credencial e confere: tipo `DiplomaDPI`, emissor igual ao DID da
  universidade (autor do schema), assinatura (`/credentials/:id/verify`) e
  revogação;
- mostra **Diploma válido**, **Diploma revogado**, **Documento não
  reconhecido** ou **Diploma não encontrado**, com nome, curso, título,
  conclusão, colação, registro e o CPF parcial (`***.555.666-**`). Se o serviço
  não responder, não declara o diploma válido (falha fechada).

**Por que o link usa o id e não o número de registro:** o registro é
sequencial, então trocar o número revelaria diplomas (e CPFs) de outras
pessoas. O id é aleatório: só quem tem o diploma em mãos chega à página dele.

**Registro e cópia na carteira:** cada um tem seu id, então o PDF gerado pela
Secretaria aponta para o registro e o gerado pela carteira aponta para a cópia
do aluno. Os dois validam, e revogar o diploma derruba os dois.

**Apresentar o diploma da carteira** continua possível: o botão
**Apresentar** do cartão responde a pedidos OID4VP de credencial `ldp_vc` do
tipo `DiplomaDPI`. No verificador genérico (`verifier.html`), informe o tipo
`DiplomaDPI`. Diferente da Credencial Acadêmica, o diploma vai inteiro (não há
revelação seletiva em `ldp_vc`).

Limites conhecidos:

- O PDF é uma cópia de leitura, sem assinatura própria. A prova é a validação
  pelo QR (consulta ao emissor) ou a credencial na carteira.
- A página de validação usa o proxy `/api/credential`, que expõe a API inteira
  do credential-service a quem alcançar o servidor (no túnel, à internet).
  Num sistema real, a validação teria um endpoint público próprio, só de
  leitura e só para diplomas.
- `GET /credentials/:id` e as rotas `/template` não têm autenticação nesta POC:
  quem souber o id gera o PDF, e qualquer um pode alterar o modelo.
- O verificador do restaurante e o portal de estágio pedem a Credencial
  Acadêmica (SD-JWT), não o diploma.

### Idioma: português e inglês

Todas as páginas do cenário (Secretaria, carteira, restaurante, estágio e
validação de diploma) têm um seletor **PT | EN** no cabeçalho. A escolha vale
para todas as páginas (fica no `localStorage`, chave `ui-lang`) e também pode
vir na URL: `?lang=en` ou `?lang=pt`. O padrão é português. Trocar de idioma
recarrega a página.

- **Português não muda nada:** em português o motor de tradução fica desligado;
  só o seletor é acrescentado. Ele foi posicionado para não mover o layout
  existente: na carteira fica fora do fluxo, na barra de status; nos demais
  cabeçalhos entra no espaço do espaçador flexível. (Exceção: na Secretaria, em
  janela de ~820 px, o cabeçalho já é apertado e o título encolhe um pouco.)
- **Números e datas** seguem o idioma: `8,47` e `21/02/2025` viram `8.47` e
  `Feb 21, 2025`; data e hora em inglês usam o mês abreviado, para não confundir
  `11/10` com `10/11`.
- **Nomes traduzidos na tela:** "Universidade DPI" vira "DPI University", e os
  cursos, o grau, o título do diploma, as disciplinas e as datas por extenso
  também (ex.: `Engenharia de Software (Bacharelado)` vira `Software
  Engineering (Bachelor's)`). É só exibição: o dado emitido na credencial
  continua em português (o bloco "Detalhes técnicos" da carteira mostra o JSON
  bruto, sem tradução).
- **O que continua em português:** nomes de pessoas, ids e DIDs, a
  pré-visualização do diploma (iframe) e o **PDF do diploma**, que são o
  documento emitido. O seletor de arquivo do navegador ("Escolher arquivo")
  segue o idioma do próprio navegador.

**Como funciona:** `i18n.js` troca cada texto pelo equivalente de
`i18n-en.js`, tanto no HTML estático quanto no que o JavaScript monta depois
(`MutationObserver`), então o código das páginas quase não muda. As exceções
são `confirm()` e títulos de janela, que passam por `t('texto em português')`,
e os formatos de número e data (`I18N.num`, `I18N.date`, `I18N.dateTime`).

**Para ajustar ou acrescentar uma tradução**, edite `i18n-en.js`:

- a chave é o texto em português, exatamente como a tela mostra; o bloco
  `common` vale para todas as páginas e o bloco com o nome da página vale só
  nela (útil quando a mesma palavra muda de sentido, como "Matrícula");
- o bloco `terms` troca um nome em **qualquer** texto, inclusive no meio de uma
  frase (a universidade, cursos, grau, título do diploma); para um curso ou uma
  disciplina nova, acrescente a linha ali ou, para disciplinas, em `common`
  (chave exata, para não ser cortada por um termo parecido);
- `{0}`, `{1}` capturam trechos variáveis: `'Falha ao emitir: {0}': 'Failed to issue: {0}'`;
- frases com um elemento no meio (`<strong>`, `<span>`, botão) marcam o
  elemento por número: `'toque em <1>Adicionar</1> para'`. Os elementos
  originais são reaproveitados, então ids e eventos continuam valendo;
- para ver o que falta traduzir, defina `window.__I18N_DEBUG = true` antes de
  carregar a página em inglês e consulte `I18N.misses` no console (ele lista
  todo texto sem tradução, incluindo dados como nomes, que não se traduzem).

Um texto novo que o código passe a exibir aparece em português até ganhar uma
entrada no dicionário.

## Carteira web simulada (`wallet.html`)

Uma página separada, com **moldura de celular**, que funciona como uma carteira
digital real: recebe uma oferta OID4VCI, executa o handshake completo e
**armazena** a credencial, exibindo-a como um cartão. Redimensione a janela do
navegador para uma largura de celular e ela ocupa a tela inteira, como um app.

Abra em `http://localhost:5050/wallet.html` (precisa estar no modo proxy do
`serve.mjs`; veja abaixo). Dois jeitos de receber a credencial:

- **Botão "Abrir na carteira"** na aba "Credencial + QR" da UI principal: gera a
  oferta e abre a carteira já com ela (caminho sem fricção).
- **Escanear o QR pela webcam**: na carteira, toque em "Adicionar credencial" →
  "Escanear QR" e aponte a câmera para o QR exibido na UI principal. (A câmera
  exige contexto seguro; `http://localhost` é aceito pelos navegadores.)
- **Colar a oferta**: aba "Colar oferta" → cole o `qr_data` ou o
  `credential_offer_uri`.

O que a carteira faz por baixo (fluxo OID4VCI real, validado ponta a ponta):
troca o `pre-authorized_code` por um `access_token`, gera uma chave P-256
(ES256) com a Web Crypto API do navegador, monta o JWT de prova de posse
(header com `jwk` inline), chama `POST /oid4vc/credential` e guarda a VC
assinada no `localStorage`. Toque em `⋯` no cartão para ver a credencial crua.

> A carteira usa o proxy (`/api/oid4vc`) por padrão para evitar CORS. Para
> forçar a porta direta, abra `wallet.html?direct=1` (pode esbarrar em CORS).

### Instalar no celular (PWA)

A carteira é uma **PWA** (`manifest.json` + `sw.js`): dá para instalá-la na tela
inicial do celular e abri-la em tela cheia, como um app. Como ela conversa com
os serviços por caminhos relativos (`/api/*`) na **mesma origem**, basta expor
**uma única porta** (a 5050 do `serve.mjs`) para o celular — o túnel não precisa
expor 3332/3333/3000/3400 separadamente.

Requisitos para o celular: **HTTPS** e **alcance de rede**. As wallets/navegadores
só habilitam PWA, câmera e service worker em contexto seguro, e `localhost` não é
acessível de outro aparelho. Um túnel HTTPS resolve os dois.

Passo a passo com um túnel (ex.: `cloudflared` ou `ngrok`):

1. Deixe a stack, o `oid4vc-service` e o `serve.mjs` (porta 5050) rodando no
   computador.
2. Suba um túnel apontando para a 5050. Exemplos:
   ```bash
   # cloudflared (sem conta): gera uma URL https://<aleatório>.trycloudflare.com
   cloudflared tunnel --url http://localhost:5050

   # ou ngrok
   ngrok http 5050
   ```
   Anote a URL HTTPS pública que o túnel imprime.
3. No celular, abra `https://<sua-url-do-túnel>/wallet.html`.
4. O navegador oferecerá **"Adicionar à tela inicial"** / **"Instalar app"**.
   Instale — a carteira abre em tela cheia, com ícone próprio.

Depois de instalada, o fluxo é o mesmo da versão desktop: toque em 📤 num
cartão (ou "Adicionar credencial") e use a **câmera do celular** para escanear
os QRs do emissor (oferta) e do verificador (apresentação).

> **Por que o proxy é essencial aqui:** os QRs embutem URLs com o `PUBLIC_URL`
> interno (`http://localhost:3400`), que o celular não alcança. A carteira
> reescreve essas URLs para o caminho relativo `/api/oid4vc/...`, então tudo
> passa pela origem HTTPS do túnel. Não é preciso reconfigurar o
> `oid4vc-service`. (Não use `?direct=1` no celular — isso aponta para
> `localhost` e falha.)

> **Isto roda a SUA implementação de carteira, não uma wallet de mercado.** É o
> caminho para demonstrar sua solução num celular real sem as barreiras de
> interoperabilidade (resolução de DID de terceiros, formatos). Para interoperar
> com uma wallet de prateleira (ex.: Inji), seria preciso emitir com `did:web` e
> ajustar formatos — um caminho diferente.

## Verificador (`verifier.html`) — apresentação via OID4VP

Fecha o triângulo **emissor → titular (carteira) → verificador**. O verificador
é uma parte confiável (relying party) que pede ao titular uma credencial e
confere a autenticidade, usando **OID4VP** (OpenID for Verifiable Presentations).

Abra em `http://localhost:5050/verifier.html` (modo proxy). Fluxo:

1. No verificador, escolha o tipo de credencial e **quais campos** quer receber
   (apresentação seletiva), e clique em **"Gerar pedido + QR"**.
2. O verificador mostra um QR (`openid4vp://...`) e fica aguardando.
3. O titular abre a **carteira**, escaneia o QR (ou use "Abrir na carteira"),
   e vê uma tela de **consentimento**: qual verificador está pedindo e exatamente
   quais dados serão compartilhados. Ao aprovar, a carteira monta uma
   *Verifiable Presentation* assinada e a envia.
4. O verificador detecta a resposta (polling) e exibe o **veredito**: VÁLIDA /
   FALHOU, os checks de segurança (assinatura do titular, do emissor, vínculo,
   nonce, destinatário, revogação) e os dados apresentados.

O que foi verificado de fato (validado ponta a ponta): a VP é assinada pela
chave do titular; o `oid4vc-service` confere essa assinatura, confere que a
credencial embutida foi assinada pelo emissor, que o titular é de fato o dono
(holder binding), e que os requisitos do pedido (DCQL) foram satisfeitos.

### Pré-requisito importante: a chave do titular

Para apresentar uma credencial, a carteira precisa assinar com a mesma chave
cujo DID está no `credentialSubject.id`. Por isso a carteira passou a **guardar
a chave privada do titular** (no `localStorage`, nunca sai do navegador) no
momento da emissão. **Só credenciais emitidas após essa mudança podem ser
apresentadas** — credenciais antigas não têm a chave salva e não aparecem como
apresentáveis. Reemita pela aba "Credencial + QR" se necessário.

### Formato

A apresentação usa `ldp_vc` (emita a credencial sem `format` especial). O stack
roda com `OID4VP_SIGN_REQUEST=false` (pedido não assinado), que é o modo
amigável para um verificador e uma carteira ambos no navegador — nenhum DID de
verificador precisa ser resolvível externamente.

## Revogação de credenciais

Revogar = `DELETE /credentials/{id}` no credential-service. Apesar do nome, é um
*soft-delete*: marca a credencial com `status: REVOKED` no banco do emissor.

Quem revoga é a universidade, pelo painel da Secretaria Acadêmica
(`universidade.html` → Credenciais emitidas → Revogar). A carteira não revoga:
ela só consulta a situação e mostra o carimbo "REVOGADA" no cartão. O botão
**Remover da carteira** apenas tira a credencial do aparelho.

Como o verificador detecta a revogação:

- A verificação direta por id (`GET /credentials/{id}/verify`) reflete a
  revogação: `status: REVOKED`, check `revoked: NOK`.
- **Importante:** a verificação OID4VP **por valor** (a que o `oid4vc-service`
  faz internamente) **não** detecta a revogação nesta versão — ela só pegaria
  pela StatusList/bitstring, que está quebrada no código atual (a dependência
  `@techsavvyash/bitstring` lança `base64url.encode is not a function` na
  alocação do índice, então toda credencial é emitida sem `credentialStatus`).
  Por isso `STATUS_LIST_ENABLED` fica `false`.
- Para contornar, o **verificador** (`verifier.js`) faz uma checagem extra após
  a apresentação OID4VP: usa o `holderDid` apresentado para localizar a
  credencial no emissor (`POST /credentials/search`) e consulta o status real
  (`/verify` por id). Se estiver revogada, o veredito vira **"CREDENCIAL
  REVOGADA"**. É uma adaptação da POC (acopla o verificador ao emissor), não o
  mecanismo OID4VP puro — que dependeria da status list funcionando.

## Como abrir a UI

Há duas formas. Comece pela 1; se bater erro de CORS no navegador, vá para a 2.

### 1. Abrir o arquivo direto (modo direto)

Abra `index.html` no navegador (duplo-clique ou arraste pra uma aba). A UI
chama `http://localhost:3332/3333/3000` diretamente. Os três serviços têm CORS
habilitado, então normalmente funciona.

### 2. Via proxy (recomendado se houver CORS)

Sobe um servidor local que serve a UI e repassa as chamadas aos serviços na
mesma origem, eliminando CORS. Requer apenas Node (sem instalar nada):

```bash
cd tools/credential-ui
node serve.mjs
```

Abra `http://localhost:5050`, vá na aba **Configurações** e clique em
**"Usar proxy (/api/*)"**.

Variáveis opcionais do proxy:

```bash
PORT=8088 \
IDENTITY_URL=http://localhost:3332 \
SCHEMA_URL=http://localhost:3333 \
CREDENTIAL_URL=http://localhost:3000 \
node serve.mjs
```

## Abas

A UI principal foi enxugada para o ciclo essencial e tem três abas:

- **Emissor (DID)** — gerar DID (use método `issuer` para a entidade
  certificadora) e resolver DID. Os DIDs criados ficam listados (guardados no
  navegador, pois o serviço não expõe listagem de DIDs).
- **Credencial + QR** — cria um schema habilitado para OID4VCI e gera a
  **oferta de credencial + QR** para a carteira. É o passo de "criar credencial
  compartilhável".
- **Configurações** — endpoints dos serviços e alternância do modo proxy
  (salvos no navegador).

O restante do ciclo acontece nas páginas separadas: a **Carteira**
(`wallet.html`) recebe e apresenta credenciais via QR, e o **Verificador**
(`verifier.html`) pede e confere credenciais via QR. Links no cabeçalho.

## Ordem do fluxo (resumo técnico)

1. `POST :3332/did/generate` com `{ content: [{ method: "issuer", ... }] }`
   → o `id` retornado é o **Issuer DID**.
2. `POST :3333/credential-schema` com o envelope W3C
   (`type/version/name/author/authored/schema`) → o `schema.id` retornado é o
   **Schema DID** e `schema.version` é a versão (padrão `1.0.0`).
3. `POST :3000/credentials/issue` com `credential` (W3C VC),
   `credentialSchemaId`, `credentialSchemaVersion` e `tags` → o
   `credential.id` retornado é o **Credential DID**. O `credentialSubject` é
   validado contra o JSON Schema do passo 2.
4. Verificar: `GET :3000/credentials/{id}/verify`. Ver:
   `GET :3000/credentials/{id}`.

## Dicas e erros comuns

Os três pontos abaixo foram observados na imagem `v2.0.3` em execução e já
estão tratados no schema padrão da UI. Valem como aviso se você editar o schema.

- **Não use `"format"` no JSON Schema**: a imagem `v2.0.3` do credential-service
  valida o `credentialSubject` com AJV sem `ajv-formats`. Qualquer `format`
  (`date`, `date-time`, `email`, ...) derruba a emissão com **500**
  (`unknown format ... ignored`). Use `"pattern"` no lugar — é o que o schema
  do Aluno faz (data e e-mail validados por regex).
- **Declare `id` nas `properties`**: o `credentialSubject.id` (DID do titular) é
  obrigatório e é validado junto com o resto. Com `additionalProperties:false`,
  se o schema não declarar `id`, a emissão retorna **400**
  (`must NOT have additional properties`).
- **Subject DID**: se você não informar um "Subject DID", a UI gera um
  automaticamente (método `rcw`) antes de emitir, pois o campo é obrigatório.

Outros:

- **"Falha de rede / CORS"**: use o proxy (forma 2 acima).
- **Schema: 400 "Schema validation failed"**: o envelope externo está
  incompleto. Precisa de `type`, `name`, `author`, `authored` e um `schema`
  interno com `$id`, `$schema`, `description`, `type`, `properties`,
  `required`, `additionalProperties`. O botão "Carregar schema do Aluno" já
  traz um exemplo válido.
- **Emissão: 400 com erros de AJV**: o `credentialSubject` não bate com o
  schema (campo faltando, tipo errado, ou propriedade extra com
  `additionalProperties:false`).
- **`author` / `issuer` inválidos**: precisam ser DIDs resolvíveis pelo
  identity-service. Gere o emissor primeiro.
- **Documentação viva dos serviços (Swagger)**: cada serviço publica em
  `/api` — `http://localhost:3332/api`, `http://localhost:3333/api`,
  `http://localhost:3000/api`.

## Arquivos

| Arquivo | Papel |
|---|---|
| `index.html` | Estrutura das abas e estilos |
| `app.js` | Cliente HTTP + lógica de cada aba |
| `serve.mjs` | Servidor estático + proxy reverso (Node puro) |
| `qrcode-generator.js` | Biblioteca de geração de QR (MIT, servida localmente) |
| `wallet.html` | Carteira web simulada (moldura de celular) |
| `wallet.js` | Cliente OID4VCI + OID4VP da carteira (receber e apresentar) |
| `verifier.html` | Portal do verificador (relying party) |
| `verifier.js` | Cliente OID4VP do verificador (pedido + polling + veredito) |
| `jsQR.js` | Leitor de QR por câmera (Apache-2.0, servido localmente) |
| `manifest.json` | Manifesto PWA da carteira (instalável no celular) |
| `sw.js` | Service worker da carteira (shell offline; não cacheia `/api/*`) |
| `icons/` | Ícones da PWA (192 e 512 px) |
| `universidade.html` / `universidade.js` | Secretaria Acadêmica da Universidade DPI (emissor) |
| `alunos-dpi.json` | Base simulada de alunos, vínculos e históricos |
| `dpi-logo.svg` | Logo da Universidade DPI |
| `restaurante.html` / `restaurante.js` | Totem de acesso do Restaurante Universitário (verificador) |
| `estagio.html` / `estagio.js` | Portal de inscrição em estágio da TechNova Soluções (verificador) |
| `diploma-dpi.hbs.html` | Modelo Handlebars do Diploma DPI (cadastrado no credential-schema; gera HTML/PDF) |
| `validar-diploma.html` / `validar-diploma.js` | Página pública de validação do diploma (aberta pelo QR impresso) |
| `i18n.js` / `i18n-en.js` | Seletor PT/EN: motor de tradução e dicionário português → inglês |
