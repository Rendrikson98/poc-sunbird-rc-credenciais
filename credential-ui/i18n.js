/* i18n.js — Português / Inglês nas páginas da POC (carregar antes do script da página).
 *
 * Como funciona
 *  - O idioma fica em localStorage ('ui-lang'), então vale para todas as páginas.
 *    Também aceita ?lang=pt|en na URL. Padrão: português.
 *  - O texto-fonte das páginas é português. Em inglês, este motor troca cada texto
 *    pelo equivalente de i18n-en.js (chave = texto em português).
 *  - Traduz o HTML estático e também o que o JavaScript monta depois
 *    (MutationObserver), então o código das páginas não precisa chamar nada.
 *  - Trocar de idioma recarrega a página: assim números, datas e telas montadas
 *    pelo JavaScript saem todos no idioma novo.
 *
 * O que NÃO se traduz: nomes de pessoas, ids e DIDs (elementos com class
 * "mono"/"raw" ou translate="no"), o conteúdo da pré-visualização do diploma
 * (iframe) e o PDF, que são o documento emitido. O nome da universidade, os
 * cursos, o grau, o título do diploma e as disciplinas SÃO traduzidos na tela
 * (bloco "terms" e chaves exatas do dicionário); o dado emitido não muda.
 *
 * Dicionário (i18n-en.js): { common: {...}, universidade: {...}, wallet: {...}, ... }.
 * "common" vale para todas as páginas; o bloco com o nome do arquivo da página
 * (sem .html) vale só nela e prevalece sobre o "common".
 *
 * Formato das chaves do dicionário (ver i18n-en.js)
 *  - Texto simples:      'Entrar': 'Sign in'
 *  - Com dados variáveis: 'Matrícula {0} · {1}': 'Enrollment {0} · {1}'
 *    ({n} captura qualquer trecho; o trecho capturado também é traduzido se
 *    for, por inteiro, uma chave conhecida.)
 *  - Frase com elementos no meio (strong, span, button...): cada elemento filho
 *    vira um marcador numerado, na ordem em que aparece: 'toque em <1>Adicionar</1> para'.
 *    Os elementos originais são reaproveitados (ids e eventos continuam valendo).
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'ui-lang';
  var LANGS = ['pt', 'en'];
  var LOCALES = { pt: 'pt-BR', en: 'en-US' };

  // ------------------------------------------------------------------ idioma
  function pickLang() {
    var q = null;
    try { q = new URLSearchParams(location.search).get('lang'); } catch (_) { /* sem URLSearchParams */ }
    if (LANGS.indexOf(q) >= 0) {
      try { localStorage.setItem(STORAGE_KEY, q); } catch (_) { /* armazenamento bloqueado */ }
      return q;
    }
    var s = null;
    try { s = localStorage.getItem(STORAGE_KEY); } catch (_) { /* idem */ }
    return LANGS.indexOf(s) >= 0 ? s : 'pt';
  }

  var lang = pickLang();
  var locale = LOCALES[lang];
  var DEBUG = !!global.__I18N_DEBUG;
  var misses = {};

  function setLang(next) {
    if (LANGS.indexOf(next) < 0 || next === lang) return;
    try { localStorage.setItem(STORAGE_KEY, next); } catch (_) { /* idem */ }
    try {
      // Tira ?lang= da URL: senão, ao recarregar, ele sobrescreveria a escolha.
      var u = new URL(location.href);
      if (u.searchParams.has('lang')) {
        u.searchParams.delete('lang');
        history.replaceState(null, '', u.toString());
      }
    } catch (_) { /* segue */ }
    location.reload();
  }

  // -------------------------------------------------------------- dicionário
  var EXACT = Object.create(null);
  var PATTERNS = [];
  var CACHE = Object.create(null);
  var cacheSize = 0;

  function norm(s) { return String(s).replace(/\s+/g, ' ').trim(); }
  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function compile(dict) {
    Object.keys(dict).forEach(function (key) {
      var k = norm(key);
      var parts = k.split(/\{(\d+)\}/); // [texto, n, texto, n, ..., texto]
      if (parts.length === 1) { EXACT[k] = dict[key]; return; }
      var src = '^', order = [], weight = 0;
      for (var i = 0; i < parts.length; i++) {
        if (i % 2 === 0) { src += escRe(parts[i]); weight += parts[i].length; }
        else { src += '([\\s\\S]*?)'; order.push(parts[i]); }
      }
      PATTERNS.push({ re: new RegExp(src + '$'), order: order, to: dict[key], weight: weight });
    });
    // Chaves com mais texto fixo primeiro: as mais específicas ganham das genéricas.
    PATTERNS.sort(function (a, b) { return b.weight - a.weight; });
  }

  function fillPattern(p, m, depth) {
    return p.to.replace(/\{(\d+)\}/g, function (_, n) {
      var gi = p.order.indexOf(n);
      var g = gi >= 0 ? m[gi + 1] : '';
      var tr = depth < 3 ? lookup(g, depth + 1) : null;
      return tr === null ? g : tr;
    });
  }

  // Termos: trocas por trecho, aplicadas a qualquer texto (inclusive no meio de
  // uma frase e em textos sem tradução própria). Servem para nomes que aparecem
  // espalhados: a universidade, cursos, grau, título do diploma. Os mais longos
  // vêm primeiro ("Bacharel em Engenharia de Software" antes de "Engenharia de Software").
  var TERMS = [];
  function compileTerms(map) {
    Object.keys(map).sort(function (a, b) { return b.length - a.length; }).forEach(function (k) {
      TERMS.push({ re: new RegExp('(^|[^A-Za-zÀ-ÿ])' + escRe(k) + '(?![A-Za-zÀ-ÿ])', 'g'), to: map[k] });
    });
  }
  function applyTerms(s) {
    for (var i = 0; i < TERMS.length; i++) {
      s = s.replace(TERMS[i].re, function (_, pre) { return pre + TERMS[i].to; });
    }
    return s;
  }
  // Tradução do dicionário e/ou dos termos; null se nada mudaria.
  function xlate(s) {
    var r = lookup(s, 0);
    if (r !== null) return r;
    if (!TERMS.length) return null;
    var t2 = applyTerms(s);
    return t2 !== s ? t2 : null;
  }

  // Devolve a tradução de um texto inteiro, ou null se não houver.
  function lookup(str, depth) {
    var k = norm(str);
    if (!k) return null;
    depth = depth || 0;
    if (depth === 0 && k in CACHE) return CACHE[k];
    var out = null;
    if (k in EXACT) {
      out = EXACT[k];
    } else {
      for (var i = 0; i < PATTERNS.length; i++) {
        var m = PATTERNS[i].re.exec(k);
        if (m) { out = fillPattern(PATTERNS[i], m, depth); break; }
      }
    }
    if (depth === 0) {
      if (out !== null) out = applyTerms(out);
      if (cacheSize > 4000) { CACHE = Object.create(null); cacheSize = 0; }
      CACHE[k] = out;
      cacheSize++;
    }
    return out;
  }

  // Tradução para texto fora do DOM (confirm, document.title...). Em português, devolve o próprio texto.
  function t(str) {
    if (lang !== 'en' || str === undefined || str === null) return str;
    var r = xlate(String(str));
    return r === null ? str : r;
  }

  // --------------------------------------------------------- formatos locais
  function num(n, digits) {
    if (typeof n !== 'number' || isNaN(n)) return '—';
    var s = n.toFixed(digits === undefined ? 1 : digits);
    return lang === 'pt' ? s.replace('.', ',') : s;
  }
  // 'AAAA-MM-DD' (ou ISO completo) -> data local; null se não for uma data.
  function date(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    if (!m) return null;
    if (lang === 'pt') return m[3] + '/' + m[2] + '/' + m[1];
    // UTC dos dois lados: evita o dia "voltar" por causa do fuso.
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
      .toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' });
  }
  // Data de um instante (ISO com hora), no fuso do usuário.
  function dateLocal(d) {
    return lang === 'pt'
      ? new Date(d).toLocaleDateString('pt-BR')
      : new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  }
  function dateTime(d, opts) {
    if (lang === 'en') {
      // Mês abreviado em inglês: evita a dúvida entre 11/10 (nov) e 10/11 (out).
      var o = {};
      if (!opts) o = { dateStyle: 'medium', timeStyle: 'medium' };
      else { for (var k in opts) o[k] = opts[k]; if (o.dateStyle === 'short') o.dateStyle = 'medium'; }
      return new Date(d).toLocaleString(locale, o);
    }
    return new Date(d).toLocaleString(locale, opts);
  }
  function time(d, opts) { return new Date(d).toLocaleTimeString(locale, opts); }

  // -------------------------------------------------------------------- DOM
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, SVG: 1, CANVAS: 1, IFRAME: 1, VIDEO: 1, INPUT: 1, OBJECT: 1 };
  // Elementos que podem aparecer no meio de uma frase.
  var INLINE_TAGS = { A: 1, B: 1, BR: 1, BUTTON: 1, CODE: 1, EM: 1, I: 1, MARK: 1, SMALL: 1, SPAN: 1, STRONG: 1, SUB: 1, SUP: 1, U: 1, TIME: 1 };
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

  function tag(el) { return el.tagName ? el.tagName.toUpperCase() : ''; }
  function skip(el) {
    if (SKIP_TAGS[tag(el)]) return true;
    if (el.getAttribute && el.getAttribute('translate') === 'no') return true;
    return !!(el.classList && (el.classList.contains('mono') || el.classList.contains('raw')));
  }

  function miss(kind, key) {
    if (!DEBUG) return;
    var k = kind + '|' + norm(key);
    misses[k] = (misses[k] || 0) + 1;
  }

  function translateText(node) {
    var v = node.nodeValue;
    if (!v || !/\S/.test(v)) return;
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(v);
    var out = xlate(m[2]);
    if (out === null) { miss('text', m[2]); return; }
    if (out !== m[2]) node.nodeValue = m[1] + out + m[3];
  }

  function translateAttrs(el) {
    if (!el.getAttribute) return;
    for (var i = 0; i < ATTRS.length; i++) {
      var v = el.getAttribute(ATTRS[i]);
      if (!v || !/\S/.test(v)) continue;
      var out = xlate(v);
      if (out === null) { miss('attr:' + ATTRS[i], v); continue; }
      if (out !== v) el.setAttribute(ATTRS[i], out);
    }
  }

  // "Unidade": elemento com texto solto + elementos de texto no meio da frase.
  function hasDirectText(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && /\S/.test(n.nodeValue)) return true;
    return false;
  }
  function hasElementKid(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) return true;
    return false;
  }
  function inlineOnly(el) {
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType !== 1) continue;
      if (!INLINE_TAGS[tag(n)] || !inlineOnly(n)) return false;
    }
    return true;
  }

  // Texto da unidade com os elementos filhos como marcadores numerados.
  function serialize(el) {
    var out = '', idx = 0;
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) {
        out += n.nodeValue;
      } else if (n.nodeType === 1) {
        idx++;
        out += n.firstChild ? '<' + idx + '>' + serialize(n) + '</' + idx + '>' : '<' + idx + '/>';
      }
    }
    return out;
  }

  function parseTagged(s) {
    var root = { kids: [] }, stack = [root], re = /<(\/?)(\d+)(\/?)>/g, last = 0, m;
    while ((m = re.exec(s))) {
      var top = stack[stack.length - 1];
      if (m.index > last) top.kids.push({ text: s.slice(last, m.index) });
      last = re.lastIndex;
      if (m[1]) { if (stack.length > 1) stack.pop(); }
      else if (m[3]) top.kids.push({ k: +m[2], kids: [], empty: true });
      else { var node = { k: +m[2], kids: [] }; top.kids.push(node); stack.push(node); }
    }
    if (last < s.length) stack[stack.length - 1].kids.push({ text: s.slice(last) });
    return root.kids;
  }

  function fillTagged(parent, items, origEls) {
    items.forEach(function (it) {
      if (it.text !== undefined) { parent.appendChild(document.createTextNode(it.text)); return; }
      var el = origEls[it.k - 1];
      if (!el) return;
      if (!it.empty) {
        var inner = Array.prototype.slice.call(el.children);
        while (el.firstChild) el.removeChild(el.firstChild);
        fillTagged(el, it.kids, inner);
      }
      parent.appendChild(el);
    });
  }

  // Remonta o elemento com o texto traduzido, reaproveitando os filhos originais.
  function applyTagged(el, str) {
    var origEls = Array.prototype.slice.call(el.children);
    var items = parseTagged(str);
    while (el.firstChild) el.removeChild(el.firstChild);
    fillTagged(el, items, origEls);
  }

  function walk(node) {
    if (node.nodeType === 3) {
      if (!node.parentNode || !skip(node.parentNode)) translateText(node);
      return;
    }
    if (node.nodeType !== 1) return;
    translateAttrs(node);
    if (skip(node)) return;
    if (hasDirectText(node) && hasElementKid(node) && inlineOnly(node)) {
      var key = serialize(node);
      var out = lookup(key, 0);
      if (out !== null) {
        if (norm(out) !== norm(key)) applyTagged(node, out);
        return;
      }
      miss('unit', key);
    }
    var kids = Array.prototype.slice.call(node.childNodes);
    for (var i = 0; i < kids.length; i++) walk(kids[i]);
  }

  var observer = null;
  function onMutations(records) {
    var seen = [];
    records.forEach(function (r) {
      var target = r.target;
      if (r.type === 'attributes') { translateAttrs(target); return; }
      if (r.type === 'characterData') target = target.parentNode || target;
      if (target === document.body || target === document.documentElement) {
        Array.prototype.forEach.call(r.addedNodes, walk);
        return;
      }
      if (seen.indexOf(target) >= 0) return;
      seen.push(target);
      walk(target);
    });
    observer.takeRecords(); // descarta as mudanças que o próprio tradutor acabou de fazer
  }

  // ------------------------------------------------------------ seletor PT/EN
  var STYLE = [
    '.i18n-switch{display:inline-flex;flex:0 0 auto;border:1px solid rgba(255,255,255,.6);border-radius:999px;overflow:hidden;background:rgba(255,255,255,.08)}',
    '.i18n-switch>button.i18n-opt{all:unset;box-sizing:border-box;cursor:pointer;padding:6px 11px;color:#fff;font:700 12px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;letter-spacing:.05em}',
    '.i18n-switch>button.i18n-opt:hover{background:rgba(255,255,255,.2)}',
    '.i18n-switch>button.i18n-opt[aria-pressed="true"]{background:#fff;color:#1e3a8a;cursor:default}',
    '.i18n-switch>button.i18n-opt:focus-visible{outline:2px solid #f59e0b;outline-offset:-2px}',
    '.i18n-switch.i18n-compact>button.i18n-opt{padding:4px 8px;font-size:11px}',
    '.i18n-switch.i18n-float{position:fixed;top:10px;right:10px;z-index:100;background:#1e3a8a}'
  ].join('');

  function buildSwitch(host) {
    host.classList.add('i18n-switch');
    if (host.getAttribute('data-lang-switch') === 'compact') host.classList.add('i18n-compact');
    host.setAttribute('role', 'group');
    host.setAttribute('aria-label', 'Idioma / Language');
    host.setAttribute('translate', 'no');
    host.innerHTML = '';
    [['pt', 'PT', 'Português'], ['en', 'EN', 'English']].forEach(function (o) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'i18n-opt';
      b.textContent = o[1];
      b.lang = o[0];
      b.title = o[2];
      b.setAttribute('aria-label', o[2]);
      b.setAttribute('aria-pressed', String(lang === o[0]));
      b.addEventListener('click', function () { setLang(o[0]); });
      host.appendChild(b);
    });
  }

  function mountSwitches() {
    var st = document.createElement('style');
    st.textContent = STYLE;
    document.head.appendChild(st);
    var hosts = document.querySelectorAll('[data-lang-switch]');
    if (!hosts.length) {
      var f = document.createElement('div');
      f.className = 'i18n-float';
      document.body.appendChild(f);
      hosts = [f];
    }
    Array.prototype.forEach.call(hosts, buildSwitch);
  }

  // -------------------------------------------------------------------- init
  function init() {
    document.documentElement.lang = lang === 'en' ? 'en' : 'pt-BR';
    mountSwitches();
    if (lang !== 'en') return;
    // Dicionário: bloco "common" + bloco da própria página (o da página prevalece
    // quando a mesma palavra tem sentidos diferentes, ex.: "Matrícula").
    var dict = global.I18N_EN || {};
    var scope = (location.pathname.split('/').pop() || '').replace(/\.html$/, '');
    compile(dict.common || {});
    compile(dict[scope] || {});
    compileTerms(dict.terms || {});
    var tt = xlate(document.title);
    if (tt !== null) document.title = tt;
    walk(document.body);
    observer = new MutationObserver(onMutations);
    observer.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
  }

  global.I18N = { lang: lang, locale: locale, t: t, num: num, date: date, dateLocal: dateLocal, dateTime: dateTime, time: time, setLang: setLang, misses: misses, lookup: lookup };
  global.t = t;

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init);
})(window);
