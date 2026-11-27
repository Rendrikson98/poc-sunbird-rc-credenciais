// Tarefa 3.2: uma Credencial Escolar ponta a ponta com o cliente + checagem do proxy do GE usado pelo navegador.
import fs from 'node:fs';
import { gerarCarteira, receber, obterOfertaEscolar, decodificarJwt, GE_URL } from './lib/oid4vci-cliente.mjs';

const o = await obterOfertaEscolar();
const r = await receber(o.qr_data, gerarCarteira());
const [hdr, pl] = decodificarJwt(r.credencial.split('~')[0]);
const out = {
  quando: new Date().toISOString(), qr_data: o.qr_data, formato: r.formato,
  chaves_resposta_credential_endpoint: Object.keys(r.respostaBruta),
  chaves_oferta: Object.keys(r.oferta), credential_issuer: r.oferta.credential_issuer,
  sdjwt: { header: hdr, iss: pl.iss, vct: pl.vct, cnf: pl.cnf, claims_no_payload: Object.keys(pl),
    revelacoes: r.credencial.split('~').slice(1).filter(Boolean).map((d) => JSON.parse(Buffer.from(d, 'base64url'))[1]) },
};
// Proxy que as páginas da POC usam: deve continuar servindo a oferta (uri reescrita para localhost:5070).
const ofertaUri = new URL(o.qr_data.replace('openid-credential-offer://', 'https://x/')).searchParams.get('credential_offer_uri');
const o2 = await obterOfertaEscolar();
const uri2 = new URL(o2.qr_data.replace('openid-credential-offer://', 'https://x/')).searchParams.get('credential_offer_uri');
const caminho = new URL(uri2).pathname;
const via = await fetch(`${GE_URL}/api/oid4vc${caminho}`);
const corpo = await via.text();
out.proxy_poc = { uri_oferta_original: uri2, url_proxy: `${GE_URL}/api/oid4vc${caminho}`, status: via.status,
  tem_pre_authorized_code: corpo.includes('pre-authorized_code'), amostra: corpo.slice(0, 200) };
fs.writeFileSync(new URL('./walt-id/resultados/poc-emissao-apos-url.json', import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
