# Sistema de Gestão Escolar (POC)

Cenário de credenciais verificáveis para o ensino básico, sobre o backend do Sunbird RC.
Dados fictícios, sem autenticação, interface em português. Não altera `credential-ui` (cenário da Universidade DPI).

## Como subir

1. Suba o backend (identity 3332, credential-schema 3333, credential 3000, oid4vc 3400) com o `start-local-stack.sh` do `sunbird-rc-core` (branch `poc-local`), como em `credential-ui/README.md` (Pré-requisitos).
2. A imagem `sunbird-rc-credential:local` precisa ser dessa branch, que tem o cabeçalho `validationurl` e os ajudantes `formatDate` e `formatNumber`.
3. Rode:

```
cd gestao-escolar
node server.mjs
```

Sem dependências (Node 16+). Porta padrão **5070** (`PORT=...` para mudar). O Chrome bloqueia a 5060.

| Página | Papel |
|---|---|
| `/` | portal com o roteiro |
| `/hub-dados-educacionais/` | Hub de dados educacionais: secretaria estadual envia planilhas CSV |
| `/modulo-credenciais/` | Módulo de Credenciais - Hub de dados: alunos, chaves, emissão em lote |
| `/jornada/` | carteira do estudante (APP do Sistema Nacional de Educação) |
| `/escola/` | Sistema de Gestão da Unidade de Ensino (unidade: Escola Municipal Monteiro Lobato): matrícula manual, por transferência (Credencial Escolar) ou com Certificado de Conclusão |
| `/verificador/` | Portal de Serviços: exemplo de serviço que pede dados da credencial ao aluno |
| `/validar/certificado.html?id=` | validação pública (QR do PDF do certificado) |

O estado fica em `dados/db.json` (fora do git). O botão **Zerar dados** (Módulo de Credenciais) revoga o que foi emitido e apaga os dados. Catálogo e chaves de emissão são mantidos.

## Roteiro da demonstração

1. Zere os dados.
2. No Hub de dados educacionais, envie, nesta ordem, `exemplos/01-matriculas.csv`, `02-frequencia.csv`, `03-notas-parcial.csv` e `04-concluintes-2025.csv`.
3. No Módulo de Credenciais, veja os alunos e emita em lote a Credencial Escolar e o Certificado de Conclusão (chave automática desligada). Ou ligue a chave e envie as matrículas de novo para ver a emissão automática.
4. Envie `05-notas-atualizacao.csv`: quem já tem credencial passa a "histórico desatualizado". Use **Reemitir** em um aluno ou, na aba Emissões, o botão **Atualizar credenciais em lote** (aparece só quando há desatualizadas): ele revoga todas as desatualizadas do tipo, inclusive cópias nas carteiras, e emite de novo num único lote com as notas atuais.
4a. Envie `06-concluintes-2026.csv` (124 alunos que concluíram o ano letivo de 2026, entre eles Bruno, `11122233302`, e dois da Escola Municipal Monteiro Lobato) e emita os certificados. Ao emitir o certificado, a Credencial Escolar da mesma matrícula é **revogada automaticamente** (também a cópia na carteira, se já resgatada). Matrículas de outros anos não são afetadas.
5. Compartilhe com a carteira: no Módulo de Credenciais, aba Alunos, abra o aluno e clique em **Compartilhar** na credencial emitida. Aparece um QR e um link (válidos por 10 min). No APP do Sistema Nacional de Educação, toque em **+** e escaneie o QR, ou abra o link. O Módulo de Credenciais mostra "recebida" quando o aluno aceita. Alternativa: em **+ > Com CPF**, informe CPF e nascimento (ex.: `11122233301`, `2014-03-12`).
6. Apresente a um serviço: no Portal de Serviços (`/verificador/`), escolha um modelo (biblioteca, transporte, transferência, comprovante de conclusão) e gere o pedido. No APP, toque em **Apresentar** e escaneie o QR (ou use **Abrir no APP**). A carteira lista os dados pedidos com caixas de seleção: o aluno desmarca o que não quer enviar. O serviço mostra só o que recebeu, o emissor e a situação. Se um dado pedido for omitido, o serviço recusa.
6a. Matrícula na unidade de ensino (`/escola/`): o Sistema de Gestão da Unidade de Ensino, em uso na Escola Municipal Monteiro Lobato (Maceió/AL, código `AL-MCZ-03`), matricula numa turma de 2026 de três formas:
   - **Formulário**: nome, CPF, nascimento e turma, digitados.
   - **Transferência**: botão "Pedir Credencial Escolar". O QR abre o APP com o pedido e o nome da escola; o aluno vê o que é pedido e o que não é (município, estado, turma, turno e data de consolidação ficam na carteira) e decide. A escola confere emissor, revogação, validade e matrícula ativa, preenche os dados, sugere a turma da mesma série e guarda o histórico recebido. Ao matricular, a matrícula de origem passa a "transferida" e a Credencial Escolar dela é revogada.
   - **Certificado de Conclusão**: botão "Pedir Certificado de Conclusão". A escola aproveita só nome, CPF e nascimento (sem histórico) e sugere a turma da série seguinte. O certificado viaja inteiro (formato sem escolha de campos) e o APP avisa o aluno.
   As matrículas feitas na escola aparecem no Módulo de Credenciais (origem indicada) e podem receber a Credencial Escolar da nova escola.
7. O certificado tem **Ver PDF** e **Baixar PDF**. Revogue uma emissão no Módulo de Credenciais: a carteira passa a mostrar "Revogada", e o serviço e a validação pública também.

## Planilhas

Colunas obrigatórias (cabeçalho exato, separador vírgula):

| Tipo | Colunas |
|---|---|
| matrícula | `cpf,nome,data_nascimento,escola,turma,ano_letivo,situacao` |
| frequência | `cpf,escola,turma,ano_letivo,aulas_dadas,faltas,percentual` |
| notas | `cpf,escola,turma,ano_letivo,disciplina,nota` |
| concluintes | `cpf,escola,turma,ano_letivo,data_conclusao` |

O aluno é identificado pelo CPF. A matrícula é localizada por CPF + escola + turma e o número é gerado pelo sistema. Notas podem chegar a qualquer momento, inclusive parciais, e atualizam as anteriores. Concluinte é quem concluiu o ano letivo.

O catálogo (3 UFs, 6 municípios, 12 escolas, turmas) está em `lib/catalogo.mjs`, e a aba de catálogo do Hub de dados educacionais lista os códigos válidos.

## Volume

As planilhas de exemplo têm **550 alunos**: os 14 do roteiro original (CPFs `11122233301` a `11122233314`, inalterados), 520 gerados (CPFs começando por `7`, com dígitos verificadores válidos, nomes fictícios) e 16 da Escola Municipal Monteiro Lobato (`AL-MCZ-03`, CPFs começando por `8`, um por turma do 1º ano ao 3º ano do Médio, ativos em 2026), que aparecem direto no Sistema de Gestão da Unidade de Ensino ao enviar as planilhas. A planilha de matrícula traz só matrículas **ativas** (situação no momento da matrícula): 531 de 2026 e 19 de 2025. As 19 de 2025 passam a concluídas quando chega `04-concluintes-2025.csv`; transferência e cancelamento acontecem depois, pelos fluxos do sistema (por exemplo, a transferência na unidade de ensino). As listas de alunos e de emissões do Módulo de Credenciais são paginadas (25, 50 ou 100 por página). Um lote com as 531 Credenciais Escolares de 2026 leva cerca de 20 s: a pausa entre emissões encolhe nos lotes grandes.

## Credenciais

- **Credencial Escolar** (SD-JWT): dados da matrícula e histórico escolar até a emissão. "Emitida" significa pronta para resgate; a assinatura acontece no resgate.
- **Certificado de Conclusão** (`ldp_vc`): registro assinado na emissão, com PDF e validação. A carteira recebe uma cópia no resgate. Quando é emitido, a Credencial Escolar da mesma matrícula é revogada automaticamente.
- Cada tipo tem sua chave de geração automática. Com a chave desligada, use o botão de lote. Falhas aparecem por aluno e podem ser reprocessadas.

## Celular

No modal Compartilhar, o campo "Endereço da carteira" define a base do link e do QR; troque `localhost` pelo endereço que o celular alcança. Abra `http://<IP do computador>:5070/jornada/` na mesma rede, ou use um túnel. O QR do PDF aponta para o host usado ao abrir o PDF, então gere o PDF por esse mesmo endereço se for validar pelo celular. O Compartilhar e a câmera (leitura de QR) também exigem HTTPS ou localhost. A carteira usa Web Crypto, que exige `localhost` ou HTTPS; pelo IP em HTTP o resgate não funciona, então use túnel HTTPS.

## Configuração

`GE_DELAY_MS` (padrão 500): pausa entre emissões do lote, para o andamento ser visível.
`IDENTITY_URL`, `SCHEMA_URL`, `CREDENTIAL_URL`, `OID4VC_URL`: endereços do backend, se diferirem do padrão.
