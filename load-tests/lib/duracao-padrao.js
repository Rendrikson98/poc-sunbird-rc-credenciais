// duracao-padrao.js — importe PRIMEIRO no cenário: define DURACAO se não vier de fora (perfis.js lê __ENV ao carregar).
// Usado pelo M1 para cobrir o lote (DM02); no smoke não se aplica; DURACAO=... na linha de comando prevalece.
if (!__ENV.DURACAO && (__ENV.PERFIL || 'smoke') !== 'smoke') __ENV.DURACAO = '10m';
