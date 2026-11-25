/* i18n-en.js — dicionário português -> inglês das páginas da POC.
 *
 * Formato e regras: ver i18n.js. Resumo:
 *  - chave = texto em português exatamente como a página o exibe;
 *  - {0}, {1}... capturam trechos variáveis (nomes, datas, ids); o trecho
 *    capturado também é traduzido quando for, por inteiro, uma chave conhecida;
 *  - <1>...</1> marca o 1º elemento filho (strong, span, button...) da frase,
 *    <2>...</2> o 2º, e assim por diante; <1/> é um elemento vazio.
 *
 * Fora do dicionário, de propósito: dados das credenciais (nomes, cursos,
 * disciplinas, títulos), ids, DIDs, o conteúdo do diploma (iframe e PDF) e o
 * nome "Universidade DPI".
 */
window.I18N_EN = {

  // =====================================================================
  // Comum a todas as páginas
  // =====================================================================
  common: {
    'Logo da Universidade DPI': 'Universidade DPI logo',
    'Carteira DPI': 'DPI Wallet',
    'Secretaria Acadêmica': "Registrar's Office",
    'Credencial Acadêmica': 'Academic Credential',
    'Credencial': 'Credential',
    'Diploma': 'Diploma',
    'DIPLOMA': 'DIPLOMA',

    'Fechar': 'Close',
    'Cancelar': 'Cancel',
    'Continuar': 'Continue',
    'Atualizar': 'Refresh',
    'Carregando…': 'Loading…',
    'Ver PDF': 'View PDF',
    'Baixar PDF': 'Download PDF',
    'Ver PDF (EN)': 'View PDF (EN)',
    'Baixar PDF (EN)': 'Download PDF (EN)',
    'Versão internacional, em inglês': 'International version, in English',
    'Gerando o PDF internacional (inglês)…': 'Generating the international PDF (English)…',
    'A versão internacional do diploma não está disponível.': 'The international version of the diploma is not available.',
    'A universidade não publicou a versão internacional do diploma.': 'The university has not published the international version of the diploma.',
    'Colar código': 'Paste code',
    'Copiar código': 'Copy code',
    'Código copiado ✓': 'Code copied ✓',
    'Não foi possível copiar': 'Could not copy',
    'Preparando…': 'Preparing…',

    // Situação da matrícula
    'Ativa': 'Active',
    'Trancada': 'Suspended',
    'Concluída': 'Completed',
    'Cancelada': 'Cancelled',
    'ativa': 'active',
    'trancada': 'suspended',
    'concluída': 'completed',
    'cancelada': 'cancelled',

    // Situação da credencial
    'Válida': 'Valid',
    'Válido': 'Valid',
    'Revogada': 'Revoked',
    'Revogado': 'Revoked',
    'Expirada': 'Expired',

    // Situação nas disciplinas
    'APROVADO': 'PASSED',
    'REPROVADO': 'FAILED',
    'CURSANDO': 'IN PROGRESS',
    'aprovado': 'passed',
    'reprovado': 'failed',
    'cursando': 'in progress',

    // Campos
    'Nome completo': 'Full name',
    'CPF': 'CPF',
    'Data de nascimento': 'Date of birth',
    'E-mail': 'E-mail',
    'Curso': 'Program',
    'Instituição': 'Institution',
    'Situação': 'Status',
    'Situação da matrícula': 'Enrollment status',
    'Ingresso': 'Admission',
    'Período atual': 'Current term',
    'Período {0}': 'Term {0}',
    'Título': 'Title',
    'Conclusão do curso': 'Program completion',
    'Colação de grau': 'Degree conferral',
    'Registro': 'Registration no.',
    'Local': 'Place',
    'Reitor(a)': 'Rector',
    'Emissor': 'Issuer',
    'Histórico escolar': 'Academic transcript',
    'Coeficiente de rendimento': 'Grade point average (GPA)',
    'Código': 'Code',
    'Disciplina': 'Subject',
    'CH': 'Hrs',
    'Nota': 'Grade',

    // Mensagens de verificação (restaurante e estágio)
    'A credencial apresentada não é a Credencial Acadêmica ou não tem os dados pedidos.': 'The presented credential is not the Academic Credential or does not have the requested data.',
    'A credencial não passou na verificação de autenticidade.': 'The credential did not pass the authenticity check.',
    'A credencial não passou na verificação.': 'The credential did not pass verification.',
    'A Universidade DPI ainda não configurou a Credencial Acadêmica.': 'Universidade DPI has not set up the Academic Credential yet.',
    'Tipo da Credencial Acadêmica não encontrado nos metadados do emissor.': 'Academic Credential type not found in the issuer metadata.',
    'Serviço de verificação indisponível: {0}': 'Verification service unavailable: {0}',

    // Disciplinas (nomes da base alunos-dpi.json), traduzidas só na tela.
    // Chaves exatas: assim "Introdução à Engenharia de Software" não é cortada
    // pelo termo "Engenharia de Software".
    'Algoritmos e Programação': 'Algorithms and Programming',
    'Análise e Projeto de Sistemas': 'Systems Analysis and Design',
    'Arquitetura de Software': 'Software Architecture',
    'Banco de Dados': 'Databases',
    'Ciência de Dados': 'Data Science',
    'Computação em Nuvem': 'Cloud Computing',
    'Cálculo I': 'Calculus I',
    'Engenharia de Requisitos': 'Requirements Engineering',
    'Estatística Aplicada': 'Applied Statistics',
    'Estruturas de Dados': 'Data Structures',
    'Estágio Supervisionado': 'Supervised Internship',
    'Experiência do Usuário': 'User Experience',
    'Fundamentos de Sistemas de Informação': 'Fundamentals of Information Systems',
    'Gestão de Projetos de TI': 'IT Project Management',
    'Gestão de Projetos': 'Project Management',
    'Governança de TI': 'IT Governance',
    'Inteligência Artificial': 'Artificial Intelligence',
    'Introdução à Engenharia de Software': 'Introduction to Software Engineering',
    'Lógica de Programação': 'Programming Logic',
    'Matemática Discreta': 'Discrete Mathematics',
    'Programação Orientada a Objetos': 'Object-Oriented Programming',
    'Programação Web': 'Web Programming',
    'Segurança da Informação': 'Information Security',
    'Sistemas Operacionais': 'Operating Systems',
    'Trabalho de Conclusão de Curso I': 'Capstone Project I',
    'Trabalho de Conclusão de Curso II': 'Capstone Project II'
  },

  // =====================================================================
  // Termos: trocas por trecho em qualquer texto (ver i18n.js). Os mais longos
  // são aplicados primeiro.
  // =====================================================================
  terms: {
    'Universidade DPI': 'DPI University',
    'Bacharel em Engenharia de Software': 'Bachelor of Software Engineering',
    'Bacharel em Ciência da Computação': 'Bachelor of Computer Science',
    'Bacharel em Sistemas de Informação': 'Bachelor of Information Systems',
    'Engenharia de Software': 'Software Engineering',
    'Ciência da Computação': 'Computer Science',
    'Sistemas de Informação': 'Information Systems',
    'Bacharelado': "Bachelor's",
    'Prof.ª Dra.': 'Prof. Dr.'
  },

  // =====================================================================
  // Secretaria Acadêmica (universidade.html)
  // =====================================================================
  universidade: {
    'Universidade DPI — Secretaria Acadêmica': "Universidade DPI — Registrar's Office",

    // Login
    'Secretaria Acadêmica · Emissão de credenciais': "Registrar's Office · Credential issuance",
    'Nome do operador': 'Operator name',
    'ex.: Carla Mendes': 'e.g.: Carla Mendes',
    'Entrar': 'Sign in',
    'Acesso simulado para a POC — sem senha.': 'Simulated access for the PoC — no password.',

    // Cabeçalho
    'Secretaria Acadêmica · Credenciais verificáveis': "Registrar's Office · Verifiable credentials",
    'Identidade digital (DID) da universidade como emissora': 'Digital identity (DID) of the university as issuer',
    'Emissor: {0} DID: {1} Schema: {2}': 'Issuer: {0} DID: {1} Schema: {2}',
    'Preparando emissor…': 'Preparing issuer…',
    'Emissor indisponível': 'Issuer unavailable',
    'Sair': 'Sign out',

    // Lista de alunos
    'Alunos': 'Students',
    'Buscar aluno': 'Search student',
    'Buscar por nome ou matrícula': 'Search by name or student ID',
    'Nenhum aluno encontrado.': 'No student found.',
    'Selecione um aluno para revisar os dados e emitir a credencial acadêmica.': 'Select a student to review the data and issue the academic credential.',

    // Detalhe do aluno
    'Matrícula {0} · {1} ({2})': 'Student ID {0} · {1} ({2})',
    'Dados cadastrais': 'Registration data',
    'E-mail institucional': 'Institutional e-mail',
    'Vínculo de matrícula': 'Enrollment',
    'Credencial válida até': 'Credential valid until',

    // Certificação e emissão
    'Certificação e emissão': 'Certification and issuance',
    'Eu, <1>{0}</1>, certifico que conferi os dados cadastrais, o vínculo e o histórico escolar acima e que estão corretos para emissão da Credencial Acadêmica assinada pela Universidade DPI.':
      'I, <1>{0}</1>, certify that I have checked the registration data, the enrollment and the academic transcript above and that they are correct for issuing the Academic Credential signed by Universidade DPI.',
    'Emitir credencial (QR)': 'Issue credential (QR)',
    'A credencial vale até {0}.': 'The credential is valid until {0}.',
    'Gerando…': 'Generating…',
    'Emitindo…': 'Issuing…',
    'O emissor ainda não está pronto.': 'The issuer is not ready yet.',
    'Falha ao emitir: {0}': 'Failed to issue: {0}',

    // Diploma
    'Disponível depois da conclusão do curso e da colação de grau.': 'Available after the program is completed and the degree is conferred.',
    'Curso concluído, mas o registro do diploma ainda não foi lançado na base.': 'Program completed, but the diploma record has not been entered in the database yet.',
    'Eu, <1>{0}</1>, certifico que conferi a conclusão do curso, a colação de grau e o registro acima. O diploma será assinado digitalmente pela Universidade DPI e levará meu nome como responsável pela Secretaria Acadêmica.':
      "I, <1>{0}</1>, certify that I have checked the program completion, the degree conferral and the registration above. The diploma will be digitally signed by Universidade DPI and will carry my name as the person responsible for the Registrar's Office.",
    'Pré-visualizar diploma': 'Preview diploma',
    'Emitir diploma': 'Issue diploma',
    "Assina e registra o diploma. O envio para a carteira do aluno é um passo à parte.": "Signs and registers the diploma. Sending it to the student's wallet is a separate step.",
    'Já existe um diploma válido para este aluno. Para reemitir, revogue o atual.': 'This student already has a valid diploma. To reissue, revoke the current one.',
    'Este aluno já tem um diploma válido. Revogue-o antes de emitir outro.': 'This student already has a valid diploma. Revoke it before issuing another.',
    'O diploma ainda não está pronto para emissão.': 'The diploma is not ready to be issued yet.',
    'Diploma emitido. Já é possível baixar o PDF e enviá-lo à carteira do aluno.': "Diploma issued. You can now download the PDF and send it to the student's wallet.",
    'Falha ao emitir o diploma: {0}': 'Failed to issue the diploma: {0}',
    'Diplomas emitidos': 'Issued diplomas',
    'Nenhum diploma emitido ainda.': 'No diploma issued yet.',
    'Registro {0}': 'Registration {0}',
    'Emitido em {0} · <1>{1}</1>': 'Issued on {0} · <1>{1}</1>',
    'Na carteira do aluno: {0} cópia(s), {1} válida(s).': "In the student's wallet: {0} copy/copies, {1} valid.",
    'Na carteira do aluno: ainda não enviado.': "In the student's wallet: not sent yet.",
    'Enviar para a carteira (QR)': 'Send to wallet (QR)',
    'Revogar diploma': 'Revoke diploma',
    'Cópias na carteira emitidas antes do registro (sem diploma registrado correspondente):': 'Wallet copies issued before registration (no matching registered diploma):',
    'Falha ao gerar o QR: {0}': 'Failed to generate the QR: {0}',
    'Revogar o diploma {0}? As {1} cópia(s) na carteira do aluno também serão revogadas. Os verificadores passarão a recusá-lo. Esta ação não pode ser desfeita.':
      "Revoke diploma {0}? The {1} copy/copies in the student's wallet will also be revoked. Verifiers will start rejecting it. This action cannot be undone.",
    'Revogar o diploma {0}? Os verificadores passarão a recusá-lo. Esta ação não pode ser desfeita.': 'Revoke diploma {0}? Verifiers will start rejecting it. This action cannot be undone.',
    'Revogação incompleta: {0} credencial(is) falharam. Tente de novo.': 'Incomplete revocation: {0} credential(s) failed. Try again.',
    'Diploma revogado.': 'Diploma revoked.',
    'O modelo do diploma ainda não foi carregado.': 'The diploma template has not been loaded yet.',
    'Gerando o PDF do diploma…': 'Generating the diploma PDF…',
    'Diploma pronto.': 'Diploma ready.',
    'Não foi possível gerar o PDF: {0}': 'Could not generate the PDF: {0}',
    'Diploma indisponível: {0}': 'Diploma unavailable: {0}',
    'Emissor não preparado.': 'Issuer not prepared.',
    'Modelo do diploma não encontrado ({0}).': 'Diploma template not found ({0}).',

    // Pré-visualização do diploma
    'Pré-visualização do diploma': 'Diploma preview',
    'Prévia montada neste navegador com o mesmo modelo cadastrado no credential-service. O PDF oficial é gerado pelo serviço a partir da credencial emitida.':
      'Preview built in this browser with the same template registered in the credential-service. The official PDF is generated by the service from the issued credential.',

    // Credenciais emitidas
    'Credenciais emitidas para este aluno': 'Credentials issued to this student',
    'Aparecem aqui depois que o aluno aceita a credencial na carteira. <1>Atualizar</1>': 'They appear here after the student accepts the credential in the wallet. <1>Refresh</1>',
    'Nenhuma credencial emitida ainda.': 'No credential issued yet.',
    'Diploma · registro da universidade': 'Diploma · university record',
    "Diploma · cópia na carteira do aluno": "Diploma · copy in the student's wallet",
    'Este aluno já tem {0} credencial(is) válida(s). Se a situação ou o histórico mudaram, revogue a anterior depois de emitir a nova.':
      'This student already has {0} valid credential(s). If the status or the transcript changed, revoke the previous one after issuing the new one.',
    'Revogar': 'Revoke',
    'Revogar esta credencial? Ela passará a ser recusada pelos verificadores. Esta ação não pode ser desfeita.': 'Revoke this credential? Verifiers will start rejecting it. This action cannot be undone.',
    'Credencial revogada.': 'Credential revoked.',
    'Falha ao revogar: {0}': 'Failed to revoke: {0}',
    'Não foi possível consultar: {0}': 'Could not query: {0}',

    // Registro de atividades
    'Registro de atividades': 'Activity log',
    'Nenhuma atividade registrada.': 'No activity recorded.',
    '{0} — <1>{1}</1>: {2}': '{0} — <1>{1}</1>: {2}',
    'Credencial ofertada (QR gerado)': 'Credential offered (QR generated)',
    'Diploma ofertado (QR gerado)': 'Diploma offered (QR generated)',
    'Diploma emitido e registrado ({0})': 'Diploma issued and registered ({0})',
    'Diploma enviado para a carteira (QR gerado, {0})': 'Diploma sent to wallet (QR generated, {0})',
    'Diploma revogado ({0}, {1} cópia(s))': 'Diploma revoked ({0}, {1} copy/copies)',
    'Credencial revogada ({0})': 'Credential revoked ({0})',
    'Diploma aceito(a) na carteira': 'Diploma accepted in the wallet',
    'Credencial aceito(a) na carteira': 'Credential accepted in the wallet',

    // QR para a carteira
    'Credencial Acadêmica pronta para o aluno': 'Academic Credential ready for the student',
    'Diploma pronto para o aluno': 'Diploma ready for the student',
    'Enviar diploma para a carteira do aluno': "Send diploma to the student's wallet",
    'QR code da oferta de credencial': 'Credential offer QR code',
    '{0} · matrícula {1}': '{0} · student ID {1}',
    'O aluno abre a <1>carteira</1> no celular.': 'The student opens the <1>wallet</1> on their phone.',
    'Toca em <1>Adicionar credencial</1> e escaneia este QR.': 'Taps <1>Add credential</1> and scans this QR.',
    'A credencial é assinada pela Universidade DPI e guardada no celular do aluno.': "The credential is signed by Universidade DPI and stored on the student's phone.",
    'O QR só transporta um código de uso único. Os dados viajam direto para a carteira do aluno, assinados pela universidade.':
      "The QR only carries a single-use code. The data travels directly to the student's wallet, signed by the university.",
    'Abrir na carteira deste computador (atalho de teste)': "Open in this computer's wallet (test shortcut)",
    'Válido por 10 minutos': 'Valid for 10 minutes',
    'Válido por {0}': 'Valid for {0}',
    'QR expirado — gere um novo.': 'QR expired — generate a new one.',
    'Oferta utilizada.': 'Offer used.',
    '✓ Diploma recebido pelo aluno.': '✓ Diploma received by the student.',
    '✓ Credencial recebida pelo aluno.': '✓ Credential received by the student.',

    // Erros de carregamento
    'Falha ao carregar a base de alunos: {0}': 'Failed to load the student database: {0}',
    'Não foi possível preparar o emissor: {0}. Os serviços estão no ar?': 'Could not prepare the issuer: {0}. Are the services up?'
  },

  // =====================================================================
  // Carteira Estudantil (wallet.html)
  // =====================================================================
  wallet: {
    'Carteira Estudantil — Universidade DPI': 'Student Wallet — Universidade DPI',
    'Carteira Estudantil': 'Student Wallet',
    'Universidade DPI · credenciais verificáveis': 'Universidade DPI · verifiable credentials',
    'Minhas credenciais': 'My credentials',
    'Nenhuma credencial ainda.': 'No credentials yet.',
    'Na Secretaria Acadêmica, peça sua Credencial Acadêmica e toque em <1>Adicionar credencial</1> para escanear o QR.':
      "At the Registrar's Office, request your Academic Credential and tap <1>Add credential</1> to scan the QR.",
    '＋ Adicionar credencial': '＋ Add credential',
    'Adicionar credencial': 'Add credential',

    // Folha de leitura
    'Escaneie o QR exibido pela Secretaria Acadêmica.': "Scan the QR shown by the Registrar's Office.",
    'Escaneie o QR do verificador (restaurante, empresa…).': "Scan the verifier's QR (restaurant, company…).",
    'Apresentar credencial': 'Present credential',
    'Escanear QR': 'Scan QR',
    'Aponte a câmera para o QR code.': 'Point the camera at the QR code.',
    'Aponte a câmera para o QR da Secretaria.': "Point the camera at the Registrar's Office QR.",
    'Aponte a câmera para o QR do verificador.': "Point the camera at the verifier's QR.",
    'Parar câmera': 'Stop camera',
    'Código do QR': 'QR code content',
    'Cole aqui o conteúdo do QR (openid-credential-offer://… ou openid4vp://…)': 'Paste the QR content here (openid-credential-offer://… or openid4vp://…)',
    'Não foi possível acessar a câmera ({0}). Use "Colar código".': 'Could not access the camera ({0}). Use "Paste code".',
    'Cole o código primeiro.': 'Paste the code first.',

    // Progresso do recebimento
    'Recebendo credencial…': 'Receiving credential…',
    'Lendo a oferta…': 'Reading the offer…',
    'Obtendo autorização…': 'Getting authorization…',
    'Gerando sua chave de titular…': 'Generating your holder key…',
    'Recebendo a credencial…': 'Receiving the credential…',
    'Conferindo a assinatura do emissor…': "Checking the issuer's signature…",
    'Identificando o emissor…': 'Identifying the issuer…',
    'Lendo o pedido de verificação…': 'Reading the verification request…',
    'Enviando ao verificador…': 'Sending to the verifier…',
    'Credencial Acadêmica guardada na carteira.': 'Academic Credential saved in the wallet.',
    'Credencial guardada na carteira.': 'Credential saved in the wallet.',
    'Falha: {0}': 'Failed: {0}',
    'O verificador recusou: {0}': 'The verifier declined: {0}',

    // Cartões
    'Detalhes': 'Details',
    'Apresentar': 'Present',
    'Matrícula': 'Student ID',
    'Válida até': 'Valid until',
    'CR': 'GPA',
    'Grau': 'Degree level',
    'Colação': 'Conferral',
    'Diploma de graduação': 'Undergraduate diploma',
    'Credencial Acadêmica de {0}': 'Academic Credential of {0}',
    'Diploma de {0}': 'Diploma of {0}',
    'Titular': 'Holder',
    'REVOGADA': 'REVOKED',
    'EXPIRADA': 'EXPIRED',
    'Matrícula ativa': 'Active enrollment',
    'Matrícula trancada': 'Suspended enrollment',
    'Matrícula concluída': 'Completed enrollment',
    'Matrícula cancelada': 'Cancelled enrollment',

    // Detalhe
    'Dados pessoais': 'Personal data',
    'Vínculo': 'Enrollment',
    'Outros dados': 'Other data',
    'Verificação': 'Verification',
    'Título': 'Title',
    'Registro do diploma': 'Diploma registration no.',
    'Conclusão (por extenso)': 'Completion (written out)',
    'Colação (por extenso)': 'Conferral (written out)',
    'Secretaria Acadêmica': "Registrar's Office",
    'Assinatura': 'Signature',
    'Conferida pela carteira': 'Checked by the wallet',
    'Não confere': 'Does not match',
    'Não conferida': 'Not checked',
    'Revogada pelo emissor': 'Revoked by the issuer',
    'Emitida em': 'Issued on',
    'Formato': 'Format',
    '{0} · {1} campos revelados separadamente': '{0} · {1} fields disclosed separately',
    '{0} · sem seleção de campos': '{0} · no field selection',
    '{0} período(s), {1} disciplina(s)': '{0} term(s), {1} subject(s)',
    'Coeficiente de rendimento <1>{0}</1>': 'Grade point average (GPA) <1>{0}</1>',
    'Detalhes técnicos': 'Technical details',
    'DID do emissor': 'Issuer DID',
    'Id da credencial': 'Credential ID',
    'Seu DID (titular)': 'Your DID (holder)',
    'Remover da carteira': 'Remove from wallet',
    'A universidade revogou esta credencial. Verificadores vão recusá-la.': 'The university revoked this credential. Verifiers will reject it.',
    'Esta credencial passou da validade. Peça uma nova na Secretaria Acadêmica.': "This credential has expired. Ask for a new one at the Registrar's Office.",
    'O PDF é gerado pela universidade a partir desta credencial. A prova de autenticidade é a credencial assinada que está na carteira, não o arquivo.':
      'The PDF is generated by the university from this credential. The proof of authenticity is the signed credential in the wallet, not the file.',
    'Remover esta credencial do aparelho? Ela continua válida na universidade; você pode pedir outra depois.':
      'Remove this credential from the device? It remains valid at the university; you can request another one later.',

    // Consentimento (OID4VP)
    'Pedido de verificação': 'Verification request',
    'quer verificar sua credencial': 'wants to verify your credential',
    'quer verificar sua credencial · identidade do verificador não confirmada': 'wants to verify your credential · verifier identity not confirmed',
    'Você vai compartilhar': 'You will share',
    'Não será compartilhado': 'Will not be shared',
    'Compartilhar': 'Share',
    'Recusar': 'Decline',
    'Você recusou o compartilhamento.': 'You declined the sharing.',
    'Credencial apresentada.': 'Credential presented.',
    'Identificador da credencial': 'Credential identifier',
    'Tipo de credencial': 'Credential type',
    'Data de emissão': 'Issue date',
    'Seu identificador de titular': 'Your holder identifier',
    'Também vão junto, sempre: o emissor (Universidade DPI), o identificador da credencial e sua chave de titular, que prova que a credencial é sua.':
      'Also always sent along: the issuer (Universidade DPI), the credential identifier and your holder key, which proves the credential is yours.',
    'Esta credencial foi revogada pela universidade. O verificador deve recusá-la.': 'This credential was revoked by the university. The verifier should reject it.',
    'Esta credencial está vencida. O verificador deve recusá-la.': 'This credential has expired. The verifier should reject it.',
    'Este formato de credencial não permite escolher campos: o verificador receberá a credencial inteira, mesmo que só exiba o que pediu.':
      'This credential format does not allow choosing fields: the verifier will receive the whole credential, even if it only displays what it asked for.',

    // PDF do diploma
    'Gerando o diploma…': 'Generating the diploma…',
    'Gerando o PDF do diploma…': 'Generating the diploma PDF…',
    'Diploma pronto.': 'Diploma ready.',
    'Não foi possível gerar o PDF: {0}': 'Could not generate the PDF: {0}',
    'A universidade não publicou o modelo do diploma.': 'The university has not published the diploma template.',
    'a universidade respondeu HTTP {0}': 'the university responded HTTP {0}',

    // Erros
    'Código vazio.': 'Empty code.',
    'Código não reconhecido.': 'Code not recognized.',
    'Oferta sem código pré-autorizado (fluxo não suportado).': 'Offer without a pre-authorized code (flow not supported).',
    'A credencial recebida está inconsistente (revelação não confere). Ela foi descartada.': 'The received credential is inconsistent (a disclosure does not match). It was discarded.',
    'A assinatura do emissor não confere. A credencial foi descartada.': "The issuer's signature does not match. The credential was discarded.",
    'Pedido sem endereço (request_uri).': 'Request without an address (request_uri).',
    'Pedidos assinados ainda não são suportados nesta POC.': 'Signed requests are not supported in this PoC yet.',
    'Nenhuma credencial da carteira atende a este pedido.': 'No credential in the wallet satisfies this request.'
  },

  // =====================================================================
  // Restaurante Universitário (restaurante.html)
  // =====================================================================
  restaurante: {
    'Restaurante Universitário — Universidade DPI': 'University Restaurant — Universidade DPI',
    'Restaurante Universitário': 'University Restaurant',
    'Universidade DPI · controle de acesso': 'Universidade DPI · access control',
    'Acessos de hoje': "Today's entries",
    'liberados hoje': 'granted today',
    'negados hoje': 'denied today',
    'QR code do pedido de verificação de vínculo': 'Enrollment verification request QR code',
    'Aproxime sua Carteira Estudantil': 'Hold up your Student Wallet',
    'Abra a <1>Carteira DPI</1> no celular.': 'Open the <1>DPI Wallet</1> on your phone.',
    'Na Credencial Acadêmica, toque em <1>Apresentar</1>.': 'On the Academic Credential, tap <1>Present</1>.',
    'Escaneie este QR e autorize o compartilhamento.': 'Scan this QR and authorize the sharing.',
    'O restaurante vai conferir apenas': 'The restaurant will only check',
    'se a sua matrícula está <1>ativa</1>;': 'whether your enrollment is <1>active</1>;',
    'até quando a credencial é válida;': 'until when the credential is valid;',
    'que ela foi emitida pela Universidade DPI e não foi revogada.': 'that it was issued by Universidade DPI and has not been revoked.',
    'Não pedimos nome, CPF, curso nem histórico.': 'We do not ask for your name, CPF, program or transcript.',
    'Sem câmera? Copie e cole em <1>Colar código</1> na carteira.': 'No camera? Copy and paste into <1>Paste code</1> in the wallet.',
    'Novo código em {0}': 'New code in {0}',
    'Serviço de verificação indisponível. Nova tentativa em 10s…': 'Verification service unavailable. Trying again in 10s…',
    'Não foi possível iniciar o totem: {0}': 'Could not start the kiosk: {0}',

    // Resultado
    'ACESSO LIBERADO': 'ACCESS GRANTED',
    'ACESSO NEGADO': 'ACCESS DENIED',
    'Bom apetite!': 'Enjoy your meal!',
    'Próximo': 'Next',
    'Conferindo…': 'Checking…',
    'Verificando a situação da credencial com a universidade.': 'Checking the credential status with the university.',
    'Matrícula': 'Enrollment',
    'Matrícula<1>{0}</1>': 'Enrollment<1>{0}</1>',
    'Válida até': 'Valid until',
    'Válida até<1>{0}</1>': 'Valid until<1>{0}</1>',

    // Rodapé e registro do dia
    'Emissor confiável: <1>{0}</1> <2>{1}</2>': 'Trusted issuer: <1>{0}</1> <2>{1}</2>',
    'Emissor confiável: <1>{0}</1> <2/>': 'Trusted issuer: <1>{0}</1> <2/>',
    'Últimos acessos (sem dados pessoais)': 'Latest entries (no personal data)',
    'Nenhum acesso hoje.': 'No entries today.',
    '{0} — liberado': '{0} — granted',
    '{0} — negado: {1}': '{0} — denied: {1}',

    // Motivos
    'A credencial apresentada não trouxe os dados pedidos.': 'The presented credential did not include the requested data.',
    'Credencial não emitida pela Universidade DPI.': 'Credential not issued by Universidade DPI.',
    'Não foi possível confirmar a situação da credencial. Tente novamente.': 'Could not confirm the credential status. Please try again.',
    'Credencial revogada pela universidade. Procure a Secretaria Acadêmica.': "Credential revoked by the university. Contact the Registrar's Office.",
    'Credencial vencida em {0}. Peça uma nova na Secretaria.': "Credential expired on {0}. Ask for a new one at the Registrar's Office.",
    'Matrícula {0}. O acesso é exclusivo para matrícula ativa.': 'Enrollment {0}. Access is only for active enrollment.',
    'Matrícula ativa confirmada.': 'Active enrollment confirmed.',
    'Apresentação feita para outro pedido. Escaneie o QR novamente.': 'Presentation made for another request. Scan the QR again.',
    'A Universidade DPI ainda não configurou a Credencial Acadêmica. Abra a Secretaria Acadêmica uma vez.': "Universidade DPI has not set up the Academic Credential yet. Open the Registrar's Office once."
  },

  // =====================================================================
  // Portal de estágio da TechNova (estagio.html)
  // =====================================================================
  estagio: {
    'TechNova Soluções — Inscrição no Programa de Estágio': 'TechNova Soluções — Internship Program Application',
    'Portal de Carreiras · Programa de Estágio 2027': 'Careers Portal · Internship Program 2027',
    'Candidatar-se': 'Apply',
    'Recrutamento (RH)': 'Recruitment (HR)',
    'Áreas do portal': 'Portal sections',

    // Vaga
    'Estágio': 'Internship',
    'Híbrido · Maceió': 'Hybrid · Maceió',
    '30h/semana': '30h/week',
    'Estágio em Desenvolvimento de Software': 'Software Development Internship',
    'Venha construir com a gente produtos digitais usados por milhares de pessoas.': 'Come build with us digital products used by thousands of people.',
    'O que você vai fazer': "What you'll do",
    'Desenvolver funcionalidades web com acompanhamento de um mentor;': "Build web features with a mentor's guidance;",
    'Escrever testes e participar das revisões de código;': 'Write tests and take part in code reviews;',
    'Participar das cerimônias do time ágil.': 'Take part in the agile team ceremonies.',
    'Bolsa': 'Stipend',
    'R$ 1.800,00': 'R$ 1,800.00',
    'Vagas': 'Openings',
    'Público': 'Audience',
    'Graduação em TI': 'IT undergraduates',
    'Inscrições até': 'Applications until',
    '30/10/2026': 'Oct 30, 2026',

    // Atalho da carteira
    'Preencha com a sua credencial acadêmica': 'Fill in with your academic credential',
    'Use a carteira digital da sua universidade. Nome, curso, situação da matrícula e histórico chegam conferidos, e você não precisa anexar o histórico em PDF.':
      "Use your university's digital wallet. Name, program, enrollment status and transcript arrive verified, and you do not need to attach the transcript as a PDF.",
    'Usar carteira digital': 'Use digital wallet',
    'Indisponível': 'Unavailable',
    'indisponível — {0}': 'unavailable — {0}',
    'Dados acadêmicos recebidos da credencial verificável': 'Academic data received from the verifiable credential',
    'Preencher manualmente': 'Fill in manually',
    'Emitida por {0}, conferida em {1}. Complete e-mail e os demais campos.': 'Issued by {0}, checked on {1}. Complete the e-mail and the other fields.',

    // Formulário
    'Dados pessoais': 'Personal data',
    'Nome completo <1>*</1><2>verificado</2>': 'Full name <1>*</1><2>verified</2>',
    'E-mail <1>*</1>': 'E-mail <1>*</1>',
    'Telefone': 'Phone',
    'Formação': 'Education',
    'Instituição de ensino <1>*</1><2>verificado</2>': 'Educational institution <1>*</1><2>verified</2>',
    'Curso <1>*</1><2>verificado</2>': 'Program <1>*</1><2>verified</2>',
    'Situação da matrícula <1>*</1><2>verificado</2>': 'Enrollment status <1>*</1><2>verified</2>',
    'verificado': 'verified',
    'Selecione…': 'Select…',
    'Histórico escolar <1>*</1>': 'Academic transcript <1>*</1>',
    'Anexe o histórico escolar em PDF': 'Attach the academic transcript as a PDF',
    'O arquivo será analisado pela equipe de recrutamento. (Simulação: o arquivo não é enviado.)': 'The file will be reviewed by the recruitment team. (Simulation: the file is not uploaded.)',
    'Arquivo do histórico': 'Transcript file',
    'Selecionado: {0}': 'Selected: {0}',
    'Sobre você': 'About you',
    'Por que você quer estagiar na TechNova?': 'Why do you want to intern at TechNova?',
    'Autorizo a TechNova Soluções a tratar os dados desta inscrição exclusivamente para o processo seletivo, conforme a LGPD. <1>*</1>':
      'I authorize TechNova Soluções to process the data in this application exclusively for the selection process, in accordance with the LGPD (Brazilian data protection law). <1>*</1>',
    'Limpar': 'Clear',
    'Enviar inscrição': 'Submit application',
    'Preencha: {0}.': 'Fill in: {0}.',
    'nome completo': 'full name',
    'e-mail válido': 'valid e-mail',
    'instituição': 'institution',
    'curso': 'program',
    'situação da matrícula': 'enrollment status',
    'histórico escolar (anexo ou carteira digital)': 'academic transcript (attachment or digital wallet)',
    'autorização de uso dos dados': 'authorization to use the data',

    // Confirmação
    'Inscrição enviada': 'Application submitted',
    'Seus dados acadêmicos foram recebidos já conferidos com a universidade. Guarde o protocolo.': 'Your academic data was received already verified with the university. Keep the protocol number.',
    'O histórico anexado será conferido pela equipe de recrutamento. Guarde o protocolo.': 'The attached transcript will be checked by the recruitment team. Keep the protocol number.',
    'Nova inscrição': 'New application',

    // Modal da carteira
    'Compartilhar dados acadêmicos': 'Share academic data',
    'Escaneie com a carteira digital da sua universidade e autorize o compartilhamento.': "Scan with your university's digital wallet and authorize the sharing.",
    'QR code do pedido de dados acadêmicos': 'Academic data request QR code',
    'Sem câmera? Cole em <1>Colar código</1> na carteira.': 'No camera? Paste into <1>Paste code</1> in the wallet.',
    'A TechNova vai receber apenas': 'TechNova will only receive',
    'nome completo;': 'full name;',
    'curso;': 'program;',
    'situação da matrícula;': 'enrollment status;',
    'histórico escolar (disciplinas, notas e situação por período);': 'academic transcript (subjects, grades and status per term);',
    'o emissor e o identificador da credencial, para confirmar a origem e se ela não foi revogada.': 'the issuer and the credential identifier, to confirm the source and that it has not been revoked.',
    'CPF, data de nascimento, e-mail e número de matrícula não são pedidos.': 'CPF, date of birth, e-mail and student ID number are not requested.',
    'Aguardando a carteira…': 'Waiting for the wallet…',
    'Código válido por {0}': 'Code valid for {0}',
    'Credencial recebida. Confirmando com a universidade…': 'Credential received. Confirming with the university…',
    '{0} Um novo código foi gerado.': '{0} A new code was generated.',
    'A credencial não trouxe os dados pedidos.': 'The credential did not include the requested data.',
    'Dados conferidos.': 'Data verified.',
    'A credencial não trouxe: {0}.': 'The credential did not include: {0}.',
    'A credencial não foi emitida por uma instituição reconhecida pelo portal.': 'The credential was not issued by an institution recognized by the portal.',
    'A credencial foi revogada pela universidade.': 'The credential was revoked by the university.',
    'Não foi possível confirmar com a universidade se a credencial continua válida. Tente de novo ou preencha manualmente.':
      'Could not confirm with the university whether the credential is still valid. Try again or fill in manually.',
    'A apresentação foi feita para outro pedido. Escaneie o QR novamente.': 'The presentation was made for another request. Scan the QR again.',

    // Recrutamento (RH)
    'Inscrições recebidas': 'Applications received',
    'Estágio em Desenvolvimento de Software · <1>{0}</1> inscrição(ões)': 'Software Development Internship · <1>{0}</1> application(s)',
    'Apagar inscrições (simulação)': 'Delete applications (simulation)',
    'Apagar todas as inscrições desta simulação?': 'Delete all applications from this simulation?',
    'Protocolo': 'Protocol',
    'Candidato': 'Candidate',
    'Matrícula': 'Enrollment',
    'Origem dos dados acadêmicos': 'Source of academic data',
    'Recebida em': 'Received on',
    'Nenhuma inscrição recebida.': 'No application received.',
    'Credencial verificável': 'Verifiable credential',
    'Manual + PDF': 'Manual + PDF',
    'Inscrição {0}': 'Application {0}',
    'Nome': 'Name',
    'Motivação': 'Motivation',
    'Origem dos dados': 'Data source',
    'Preenchimento manual': 'Manual entry',
    'Histórico anexado': 'Attached transcript',
    'Conferida em': 'Checked on',
    '{0} · não revogada': '{0} · not revoked',
    'Situação hoje': 'Status today',
    'Consultar a universidade': 'Check with the university',
    'consultando…': 'checking…',
    'válida (não revogada)': 'valid (not revoked)',
    'REVOGADA pela universidade': 'REVOKED by the university',
    'não foi possível consultar': 'could not check',
    'Histórico escolar (recebido da credencial)': 'Academic transcript (received from the credential)',
    'Dados acadêmicos declarados pelo candidato. O histórico em PDF precisa ser conferido manualmente com a instituição.':
      'Academic data declared by the candidate. The PDF transcript must be checked manually with the institution.',
    '<1>{0}</1>períodos': '<1>{0}</1>term(s)',
    '<1>{0}</1>disciplinas': '<1>{0}</1>subject(s)',
    '<1>{0}</1>aprovações': '<1>{0}</1>passed',
    '<1>{0}</1>reprovações': '<1>{0}</1>failed',
    '<1>{0}</1>em curso': '<1>{0}</1>in progress',
    'períodos': 'term(s)',
    'disciplinas': 'subject(s)',
    'aprovações': 'passed',
    'reprovações': 'failed',
    'em curso': 'in progress',

    // Rodapé
    'Empresa fictícia para a POC. Emissor aceito para credenciais acadêmicas: <1>{0}</1> <2>{1}</2>': 'Fictional company for the PoC. Accepted issuer for academic credentials: <1>{0}</1> <2>{1}</2>',
    'Empresa fictícia para a POC. Emissor aceito para credenciais acadêmicas: <1>{0}</1> <2/>': 'Fictional company for the PoC. Accepted issuer for academic credentials: <1>{0}</1> <2/>'
  },

  // =====================================================================
  // Validação de diploma (validar-diploma.html)
  // =====================================================================
  'validar-diploma': {
    'Validação de diploma — Universidade DPI': 'Diploma validation — Universidade DPI',
    'Validação de diploma': 'Diploma validation',
    'Informe o código do diploma': 'Enter the diploma code',
    'Escaneie o QR impresso no diploma ou digite o código que aparece ao lado dele.': 'Scan the QR printed on the diploma or type the code shown next to it.',
    'Consultando a universidade…': 'Checking with the university…',

    // Veredictos
    'Diploma válido': 'Valid diploma',
    'Emitido pela Universidade DPI, com assinatura íntegra e não revogado.': 'Issued by Universidade DPI, with an intact signature and not revoked.',
    'Diploma revogado': 'Revoked diploma',
    'A Universidade DPI revogou este diploma. Ele não tem mais validade.': 'Universidade DPI has revoked this diploma. It is no longer valid.',
    'Diploma inválido': 'Invalid diploma',
    'A assinatura digital não confere. Não aceite este documento.': 'The digital signature does not match. Do not accept this document.',
    'Documento não reconhecido': 'Document not recognized',
    'Este código não corresponde a um diploma emitido pela Universidade DPI.': 'This code does not match a diploma issued by Universidade DPI.',
    'Diploma não encontrado': 'Diploma not found',
    'Nenhum diploma da Universidade DPI tem este código. Confira se foi digitado corretamente.': 'No Universidade DPI diploma has this code. Check that it was typed correctly.',
    'Não foi possível validar agora': 'Could not validate right now',
    'O serviço da universidade não respondeu. Tente novamente em instantes.': 'The university service did not respond. Please try again shortly.',

    // O que foi conferido
    'O que foi conferido': 'What was checked',
    'Documento do tipo diploma': 'Document of type diploma',
    'Credencial DiplomaDPI.': 'DiplomaDPI credential.',
    'Este código não corresponde a um diploma.': 'This code does not match a diploma.',
    'Emitido pela Universidade DPI': 'Issued by Universidade DPI',
    'O emissor é a identidade digital da universidade.': 'The issuer is the digital identity of the university.',
    'O emissor não é a Universidade DPI.': 'The issuer is not Universidade DPI.',
    'Assinatura digital íntegra': 'Intact digital signature',
    'Os dados não foram alterados desde a emissão.': 'The data has not been changed since issuance.',
    'A assinatura não confere.': 'The signature does not match.',
    'Não foi possível conferir agora.': 'Could not check right now.',
    'Não revogado': 'Not revoked',
    'O diploma continua válido.': 'The diploma is still valid.',
    'A universidade revogou este diploma.': 'The university revoked this diploma.',
    'Não foi possível consultar agora.': 'Could not query right now.',
    'Consulta feita em {0}.': 'Checked on {0}.',

    // Dados do diploma
    'Emitido em': 'Issued on',

    // Rodapé e busca
    'Validar outro diploma': 'Validate another diploma',
    'Código de validação': 'Validation code',
    'Validar': 'Validate',
    'A validação consulta a Universidade DPI no momento do acesso: um diploma revogado depois de impresso aparece aqui como revogado. O CPF é exibido parcialmente.':
      'The validation queries Universidade DPI at the time of access: a diploma revoked after it was printed appears here as revoked. The CPF is partially displayed.',
    'Universidade DPI · Secretaria Acadêmica (POC)': "Universidade DPI · Registrar's Office (PoC)",
    'A universidade ainda não publicou o modelo de diploma.': 'The university has not published the diploma template yet.'
  }
};

// Datas por extenso que vêm nas credenciais de diploma ("13 de dezembro de 2024"
// -> "December 13, 2024"). O "1º" tem entrada própria para não sair "1º" em inglês.
(function (dict) {
  var pt = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  var en = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  pt.forEach(function (mes, i) {
    dict.common['{0} de ' + mes + ' de {1}'] = en[i] + ' {0}, {1}';
    dict.common['1º de ' + mes + ' de {1}'] = en[i] + ' 1, {1}';
  });
})(window.I18N_EN);
