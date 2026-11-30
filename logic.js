/* CRM Irrigação · Administrador — lógica pura (sem DOM), testada em Node e usada pelo app.js. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logica = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var STATUS = ['Pendente', 'Liberada', 'Rejeitada'];
  var ROTULO_STATUS = { Pendente: 'Pendente', Liberada: 'Liberada', Rejeitada: 'Rejeitada' };

  function ehNum(v) { return v !== '' && v !== null && v !== undefined && isFinite(Number(v)); }

  /** 1234567.5 → "1.234.567,50" */
  function fmtNum(n, casas) {
    if (!ehNum(n)) return '';
    casas = casas === undefined ? 0 : casas;
    var neg = Number(n) < 0;
    var p = Math.abs(Number(n)).toFixed(casas).split('.');
    return (neg ? '-' : '') + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (p.length > 1 ? ',' + p[1] : '');
  }
  function fmtReais(n, casas) { return ehNum(n) ? 'R$ ' + fmtNum(n, casas === undefined ? 0 : casas) : ''; }

  /** Custo por hectare do projeto: o valor lido do PDF; se faltar, valor total ÷ área. */
  function rsPorHa(p) {
    if (!p) return null;
    if (ehNum(p.rs_ha) && Number(p.rs_ha) > 0) return Number(p.rs_ha);
    if (ehNum(p.valor_total) && ehNum(p.area_ha) && Number(p.valor_total) > 0 && Number(p.area_ha) > 0) return Number(p.valor_total) / Number(p.area_ha);
    return null;
  }

  /** "R$ 5.400.000 · R$ 30.000/ha" (o custo por hectare sempre acompanha o valor do projeto). */
  function textoValorProjeto(p) {
    if (!p || !ehNum(p.valor_total) || Number(p.valor_total) <= 0) return '';
    var h = rsPorHa(p);
    return fmtReais(p.valor_total) + (h ? ' · ' + fmtReais(h) + '/ha' : '');
  }

  function quandoCurto(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(String(s || ''));
    return m ? m[3] + '/' + m[2] + (m[4] ? ' ' + m[4] : '') : String(s || '');
  }
  function quandoLongo(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(String(s || ''));
    return m ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] ? ' ' + m[4] : '') : String(s || '');
  }
  function mesBR(s) { var m = /^(\d{4})-(\d{2})$/.exec(String(s || '')); return m ? MESES[+m[2] - 1] + '/' + m[1] : String(s || ''); }
  function dataBR(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(s || ''); }
  function estrelas(n) { n = Math.max(0, Math.min(5, Number(n) || 0)); return '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n); }

  function rotuloOpcao(def, v) {
    var o = (def.opcoes || []).filter(function (x) { return x.v === v; })[0];
    return o ? o.t : String(v);
  }

  /** Valor de um campo, pronto para ler na tela. */
  function textoCampo(def, v) {
    if (v === undefined || v === null || v === '') return '';
    switch (def.tipo) {
      case 'opcoes': return rotuloOpcao(def, v);
      case 'multi': return String(v).split(/\s*;\s*/).map(function (x) { return rotuloOpcao(def, x); }).join(', ');
      case 'estrelas': return estrelas(v) + ' (' + v + '/5)';
      case 'mes': return mesBR(v);
      case 'data': return dataBR(v);
      case 'numero': return fmtNum(v, Number(v) % 1 ? 1 : 0);
      case 'valor': return ehNum(v) ? fmtReais(v, Number(v) % 1 ? 2 : 0) : String(v);
      case 'sim_nao': return simNao(v) || String(v);
      default: return String(v);
    }
  }

  /** 'sim' / 'Sim' / 'nao' / 'Não' → 'Sim' | 'Não' ('' quando não dá para saber). */
  function simNao(v) { var t = String(v == null ? '' : v).trim(); return /^s/i.test(t) ? 'Sim' : /^n/i.test(t) ? 'Não' : ''; }

  /** Número no padrão brasileiro: "1.234.567,89", "R$ 85.000", 85000. null quando não dá para entender. (Igual ao do servidor.) */
  function parseNumeroBR(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = String(v == null ? '' : v).replace(/^R\$\s*/i, '').replace(/\s+/g, '');
    if (s === '' || /[^0-9.,\-]/.test(s)) return null;
    if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    var n = Number(s);
    return isFinite(n) ? n : null;
  }

  /** "R$ 5.800.000 · R$ 19.333/ha": o custo por hectare acompanha todo valor de projeto/negócio quando a área do projeto é conhecida. */
  function textoValorHa(v, area) {
    if (!ehNum(v) || v === '') return '';
    var base = fmtReais(v, Number(v) % 1 ? 2 : 0);
    return ehNum(area) && Number(area) > 0 ? base + ' · ' + fmtReais(Number(v) / Number(area)) + '/ha' : base;
  }
  /** Como textoCampo, mas com o R$/ha nos campos de valor. */
  function textoCampoHa(def, v, area) { return def.tipo === 'valor' ? textoValorHa(v, area) : textoCampo(def, v); }

  function semAcento(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }

  function textoBusca(v) {
    return semAcento([v.cliente, v.fazenda, v.municipio, v.vendedor, v.telefone, v.negocio, v.campos && v.campos.assunto, v.campos && v.campos.observacoes, v.campos && v.campos.concorrente_nome].join(' '));
  }

  /** Filtros da lista. status: '' (todas) | Pendente | Liberada | Rejeitada. */
  function filtrar(visitas, f) {
    f = f || {};
    var termos = semAcento(f.busca || '').split(/\s+/).filter(Boolean);
    return visitas.filter(function (v) {
      if (f.status && v.status !== f.status) return false;
      if (f.vendedor && v.vendedor !== f.vendedor) return false;
      if (!termos.length) return true;
      var t = textoBusca(v);
      return termos.every(function (x) { return t.indexOf(x) >= 0; });
    });
  }

  function contarStatus(visitas) {
    var c = { Pendente: 0, Liberada: 0, Rejeitada: 0 };
    visitas.forEach(function (v) { if (c[v.status] !== undefined) c[v.status]++; });
    return c;
  }

  /** Visitas pendentes cujo id não está entre os já vistos (lista de ids de qualquer situação). */
  function novasPendentes(idsAntes, visitas) {
    var antes = {};
    (idsAntes || []).forEach(function (i) { antes[i] = true; });
    return visitas.filter(function (v) { return v.status === 'Pendente' && !antes[v.id]; });
  }

  function idsPendentes(visitas) { return visitas.filter(function (v) { return v.status === 'Pendente'; }).map(function (v) { return v.id; }); }

  /** Troca, na lista, as visitas que voltaram atualizadas do servidor (pelo id), mantendo a posição. */
  function mesclar(lista, atualizadas) {
    var por = {};
    atualizadas.forEach(function (v) { por[v.id] = v; });
    return lista.map(function (v) { return por[v.id] || v; });
  }
  function remover(lista, ids) { var s = {}; ids.forEach(function (i) { s[i] = true; }); return lista.filter(function (v) { return !s[v.id]; }); }

  /** Agrupa os ids pela situação anterior: serve para o "Desfazer" de ações em lote. */
  function agruparPorStatus(lista, ids) {
    var por = {};
    lista.forEach(function (v) { por[v.id] = v.status; });
    var g = {};
    ids.forEach(function (i) { var s = por[i]; if (s) (g[s] = g[s] || []).push(i); });
    return g;
  }

  function dividir(ids, n) { var o = []; for (var i = 0; i < ids.length; i += n) o.push(ids.slice(i, i + n)); return o; }

  /* ---------- formulário de edição ---------- */

  /** Valor atual de um campo como o formulário o usa (texto; multi vira lista). */
  function valorInicial(def, v) {
    var x = v.campos ? v.campos[def.key] : undefined;
    if (def.tipo === 'multi') return x ? String(x).split(/\s*;\s*/).filter(Boolean) : [];
    if (x === undefined || x === null || x === '') return '';
    if (def.tipo === 'valor') return ehNum(x) ? fmtNum(x, Number(x) % 1 ? 2 : 0) : String(x);
    if (def.tipo === 'sim_nao') return simNao(x);
    return String(x);
  }

  function igualValor(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) return [].concat(a || []).join('; ') === [].concat(b || []).join('; ');
    return String(a == null ? '' : a).trim() === String(b == null ? '' : b).trim();
  }
  /** Igualdade que entende o tipo: valores em R$ comparam como número ("5.800.000" = "5800000,00"). */
  function igualPorTipo(def, a, b) {
    if (def && (def.tipo === 'valor' || def.tipo === 'numero')) {
      var x = parseNumeroBR(a), y = parseNumeroBR(b);
      if (x !== null && y !== null) return x === y;
    }
    return igualValor(a, b);
  }

  /** Só o que mudou: { campo: novoValor }. Identificação sai de visita[key]; os demais, de visita.campos[key]. */
  function alteracoes(defs, ident, visita, form) {
    var out = {};
    ident.forEach(function (d) {
      if (form[d.key] === undefined) return;
      if (!igualValor(visita[d.key], form[d.key])) out[d.key] = String(form[d.key]).trim();
    });
    defs.forEach(function (d) {
      if (form[d.key] === undefined) return;
      if (!igualPorTipo(d, valorInicial(d, visita), form[d.key])) out[d.key] = form[d.key];
    });
    return out;
  }

  /**
   * Editar o negócio inteiro: só o que mudou. Devolve { ident:{}, campos:{}, brancos:[rótulos] }.
   * Campo que tinha valor e ficou vazio vai como null ("apagar"). Identificação não pode ficar em branco (vai em "brancos").
   */
  function alteracoesNegocio(defs, ident, n, form) {
    var out = { ident: {}, campos: {}, brancos: [] };
    ident.forEach(function (d) {
      if (form[d.key] === undefined) return;
      var novo = String(form[d.key]).replace(/\s+/g, ' ').trim(), antes = String(n[d.key] == null ? '' : n[d.key]).trim();
      if (novo === antes) return;
      if (novo === '') { out.brancos.push(d.rotulo); return; }
      out.ident[d.key] = novo;
    });
    defs.forEach(function (d) {
      if (d.leitura || form[d.key] === undefined) return;
      var antes = valorInicial(d, n), novo = form[d.key];
      if (igualPorTipo(d, antes, novo)) return;
      var vazio = Array.isArray(novo) ? novo.length === 0 : String(novo).trim() === '';
      out.campos[d.key] = vazio ? null : (Array.isArray(novo) ? novo : String(novo).trim());
    });
    return out;
  }

  /** Confere a edição do negócio antes de enviar (o servidor confere de novo). Devolve a mensagem do primeiro problema ou ''. */
  function erroEdicaoNegocio(alt, n, defs, motivosPorEtapa) {
    if (alt.brancos.length) return 'Não dá para deixar em branco: ' + alt.brancos.join(', ') + '. Troque por outro valor.';
    var porKey = {};
    defs.forEach(function (d) { porKey[d.key] = d; });
    var chaves = Object.keys(alt.campos);
    for (var i = 0; i < chaves.length; i++) {
      var k = chaves[i], d = porKey[k], v = alt.campos[k];
      if (!d) return 'Campo não editável: ' + k + '.';
      if (v === null) { if (k === 'etapa') return 'Etapa do funil: não pode ficar em branco.'; continue; }
      if (d.tipo === 'valor' || d.tipo === 'numero') {
        var num = parseNumeroBR(v);
        if (num === null || num < 0) return d.rotulo + ': número inválido.';
      }
    }
    if ('etapa' in alt.campos || 'motivo' in alt.campos) {
      var c = n.campos || {};
      var etapa = 'etapa' in alt.campos ? alt.campos.etapa : c.etapa;
      var motivo = 'motivo' in alt.campos ? alt.campos.motivo : c.motivo;
      if (etapa === 'Perdidos' && !motivo) return 'Perdidos: escolha o motivo da perda.';
      var ok = motivosDaEtapa(motivosPorEtapa, etapa);
      if (ok && motivo && ok.indexOf(motivo) < 0) return 'O motivo escolhido não combina com a etapa.';
    }
    return '';
  }

  /* ---------- configuração (endereço do servidor + código) ---------- */

  function urlHttps(u) {
    u = String(u || '').trim();
    return /^https:\/\/[^\s"'<>]{4,600}$/.test(u) ? u : '';
  }
  function urlServidorValida(u) {
    u = urlHttps(u);
    return /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(u) ? u : '';
  }
  function codigoNormal(c) { return String(c || '').replace(/\s+/g, '').toUpperCase(); }

  function b64urlDe(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlPara(t) {
    t = String(t).replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    var bin = atob(t), b = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    return b;
  }
  function codificarCfg(cfg) { return b64urlDe(new TextEncoder().encode(JSON.stringify({ u: cfg.u || '', c: cfg.c || '', b: cfg.b || '', o: cfg.o || '' }))); }

  /** "#cfg=..." → { u, c, b } válido, ou null. */
  function lerCfgDoHash(hash) {
    var m = /(?:^#|&)cfg=([A-Za-z0-9_-]+)/.exec(String(hash || ''));
    if (!m) return null;
    try {
      var j = JSON.parse(new TextDecoder().decode(b64urlPara(m[1])));
      var u = urlServidorValida(j.u), c = codigoNormal(j.c);
      if (!u || !/^[A-Z0-9]{6,32}$/.test(c)) return null;
      return { u: u, c: c, b: urlHttps(j.b), o: nomeOperador(j.o) };
    } catch (e) { return null; }
  }


  /* ---------- identidade do servidor, operador e perfil ---------- */

  var APP_SERVIDOR = 'crm-administrador';
  var SERVIDOR_MINIMO = '1.2.0';

  /** '1.10.0' < '1.2.0'? Compara número a número. */
  function versaoMenor(v, min) {
    var a = String(v || '').split('.').map(Number), b = String(min || '').split('.').map(Number);
    for (var i = 0; i < 3; i++) { var x = a[i] || 0, y = b[i] || 0; if (x !== y) return x < y; }
    return false;
  }
  var PERFIS = { administrador: 'Administrador', escritorio: 'Escritório' };

  /** Nome de quem opera (vai para o registro de alterações): 2 a 40 caracteres, sem controles. */
  function nomeOperador(s) {
    s = String(s == null ? '' : s).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
    return s.length >= 2 ? s : '';
  }

  /**
   * Confere se a resposta veio mesmo do servidor do administrador/escritório (e não, por exemplo, do BI colado no lugar).
   * Devolve { ok:true } ou { ok:false, msg }.
   */
  function verificarServidor(r) {
    if (!r || r.ok !== true) return { ok: false, msg: (r && r.msg) || 'Não consegui entrar.' };
    if (r.app === APP_SERVIDOR && !versaoMenor(r.admin, SERVIDOR_MINIMO)) return { ok: true };
    if (r.admin) return { ok: false, msg: 'O servidor está na versão ' + r.admin + ' e este app precisa da ' + SERVIDOR_MINIMO + ' ou mais nova. Atualize o código do Apps Script e crie uma nova versão da implantação.' };
    return { ok: false, msg: 'Esse endereço respondeu, mas não é o do servidor do Administrador/Escritório. Confira se o endereço do BI não foi colado no campo do servidor.' };
  }

  /** Endereços do servidor e do BI não podem ser o mesmo. Devolve a mensagem de erro ou ''. */
  function erroEnderecos(servidor, bi) {
    if (bi && !urlHttps(bi)) return 'O endereço do BI deve começar com https://.';
    if (bi && servidor && semQuery(bi) === semQuery(servidor)) return 'O endereço do BI é igual ao do servidor. Cada um tem o seu endereço.';
    return '';
  }
  function semQuery(u) { return String(u || '').split(/[?#]/)[0].replace(/\/+$/, ''); }

  /* ---------- negócios ---------- */

  function textoBuscaNegocio(n) { return semAcento([n.rotulo, n.cliente, n.fazenda, n.municipio, n.vendedor, n.id, n.proxima_acao].join(' ')); }

  /** Filtros da lista de negócios: busca (todas as palavras), vendedor (dono) e etapa ('' = todas; '__sem__' = sem etapa). */
  function filtrarNegocios(lista, f) {
    f = f || {};
    var termos = semAcento(f.busca || '').split(/\s+/).filter(Boolean);
    return lista.filter(function (n) {
      if (f.vendedor && n.vendedor !== f.vendedor) return false;
      if (f.etapa === '__sem__' ? !!n.etapa : (f.etapa && n.etapa !== f.etapa)) return false;
      if (!termos.length) return true;
      var t = textoBuscaNegocio(n);
      return termos.every(function (x) { return t.indexOf(x) >= 0; });
    });
  }

  function rotuloEtapa(defs, etapa) {
    var d = (defs || []).filter(function (x) { return x.key === 'etapa'; })[0];
    return etapa ? (d ? rotuloOpcao(d, etapa) : String(etapa)) : 'Sem etapa';
  }

  /** Motivos aceitos para a etapa (lista de valores) ou null quando a etapa não restringe o motivo. */
  function motivosDaEtapa(motivosPorEtapa, etapa) {
    var l = motivosPorEtapa && motivosPorEtapa[etapa];
    return Array.isArray(l) ? l : null;
  }

  /** Etapas na ordem oficial do funil (as que o servidor mandou em defs.etapas); as desconhecidas vão para o fim. */
  function ordenarEtapas(etapas, oficiais) {
    var pos = {};
    (oficiais || []).forEach(function (e, i) { pos[e] = i; });
    return (etapas || []).slice().sort(function (a, b) {
      var x = pos[a] === undefined ? 999 : pos[a], y = pos[b] === undefined ? 999 : pos[b];
      return x !== y ? x - y : String(a).localeCompare(String(b));
    });
  }

  /** Vendedores que podem receber negócios: só os ativos, em ordem alfabética (sem o dono atual quando 'excluir' vier). */
  function destinosTroca(equipe, excluir) {
    return (equipe || []).filter(function (e) { return e.ativo && e.nome !== excluir; })
      .sort(function (a, b) { return String(a.nome).localeCompare(String(b.nome)); });
  }

  /** Junta as respostas de vários blocos de "trocar_vendedor" (a lista é enviada de 50 em 50). */
  function somarTroca(a, b) {
    if (!a) return b;
    function un(x, y) { var m = {}; return (x || []).concat(y || []).filter(function (i) { if (m[i]) return false; m[i] = true; return true; }); }
    return { ok: true, para: b.para || a.para, trocados: un(a.trocados, b.trocados), ja_eram: un(a.ja_eram, b.ja_eram), nao_encontrados: un(a.nao_encontrados, b.nao_encontrados),
      nao_confirmados: un(a.nao_confirmados, b.nao_confirmados), sem_acesso: !!(a.sem_acesso || b.sem_acesso), aviso: a.aviso || b.aviso || '' };
  }

  /** O que dizer ao administrador depois de trocar o vendedor: { tom: 'ok'|'aviso', titulo, linhas[] }. */
  function resumoTroca(r, para) {
    var n = (r.trocados || []).length, linhas = [], tom = 'ok';
    var neg = function (k) { return k === 1 ? '1 negócio' : k + ' negócios'; };
    var nome = r.para || para;
    var titulo = n ? neg(n) + (n === 1 ? ' passou' : ' passaram') + ' para ' + nome + '.' : 'Nada foi trocado.';
    if (n) linhas.push('Na próxima rodada do Processador (até 10 min) ' + (n === 1 ? 'o negócio sai' : 'os negócios saem') + ' do celular do antigo dono e entra' + (n === 1 ? '' : 'm') + ' no de ' + nome + ' (o celular busca a cada 5 min). Os dois recebem um aviso.');
    if ((r.ja_eram || []).length) linhas.push(neg(r.ja_eram.length) + (r.ja_eram.length === 1 ? ' já era' : ' já eram') + ' de ' + nome + '.');
    if ((r.nao_encontrados || []).length) { tom = 'aviso'; linhas.push(neg(r.nao_encontrados.length) + (r.nao_encontrados.length === 1 ? ' não está' : ' não estão') + ' na aba Carteira (ainda sem visita liberada?) e ficou de fora.'); }
    if ((r.nao_confirmados || []).length) { tom = 'aviso'; linhas.push(neg(r.nao_confirmados.length) + ' não deu para confirmar, porque o Processador estava gravando a Carteira ao mesmo tempo. Tente de novo.'); }
    if (r.sem_acesso) { tom = 'aviso'; linhas.push(nome + ' ainda não tem código de acesso (aba Vendedores): só verá os negócios depois de receber um.'); }
    if (!n && tom === 'ok' && !(r.ja_eram || []).length) tom = 'aviso';
    return { tom: tom, titulo: titulo, linhas: linhas };
  }

  /** Campos que o formulário mostra: os atuais e, dos antigos (legado), só os que ainda têm valor. */
  function camposVisiveis(defs, visita) {
    return defs.filter(function (d) { return !d.legado || valorInicial(d, visita) !== ''; });
  }

  /* ---------- lançamento de visita ---------- */

  function hojeISO(d) {
    d = d || new Date();
    function dois(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate());
  }

  /** Data AAAA-MM-DD existente e não posterior a amanhã (tolera o fuso). */
  function dataValida(s, hoje) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return false;
    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return false;
    var h = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(hoje || hojeISO()));
    var limite = h ? Date.UTC(+h[1], +h[2] - 1, +h[3]) + 86400000 : Infinity;
    return d.getTime() <= limite;
  }

  /**
   * form: { vendedor, negocio ('NOVO' | id), data, hora, ident{cliente,fazenda,municipio,telefone}, campos{} (só os tocados), pdf{nome,b64}|null }
   * Devolve a mensagem do primeiro problema ou ''.
   */
  function erroLancamento(form, motivosPorEtapa, hoje, defsCampos) {
    if (!form.vendedor) return 'Escolha em nome de qual vendedor a visita será lançada.';
    if (!form.negocio) return 'Escolha o negócio ou "Novo negócio".';
    if (!dataValida(form.data, hoje)) return 'Informe a data da visita (não pode ser futura).';
    if (form.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(form.hora)) return 'Hora inválida.';
    if (form.negocio === 'NOVO' && !String((form.ident || {}).cliente || '').trim()) return 'Informe o nome do cliente.';
    var c = form.campos || {};
    if (!form.pdf && !String(c.assunto || '').trim()) return 'Escreva o que foi tratado na visita ou anexe o PDF do projeto.';
    if (c.etapa === 'Perdidos' && !c.motivo) return 'Perdidos: escolha o motivo da perda.';
    var ok = motivosDaEtapa(motivosPorEtapa, c.etapa);
    if (ok && c.motivo && ok.indexOf(c.motivo) < 0) return 'O motivo escolhido não combina com a etapa.';
    var ks = Object.keys(c);
    for (var i = 0; i < ks.length; i++) {
      var d = (defsCampos || []).filter(function (x) { return x.key === ks[i]; })[0];
      if (d && (d.tipo === 'valor' || d.tipo === 'numero') && String(c[ks[i]] == null ? '' : c[ks[i]]).trim() !== '') {
        var num = parseNumeroBR(c[ks[i]]);
        if (num === null || num < 0) return d.rotulo + ': número inválido.';
      }
    }
    return '';
  }

  /** Pedido para o servidor: só vai o que foi preenchido. */
  function pedidoLancamento(form, registroId) {
    var campos = {};
    Object.keys(form.campos || {}).forEach(function (k) {
      var v = form.campos[k];
      if (Array.isArray(v) ? v.length : String(v == null ? '' : v).trim() !== '') campos[k] = v;
    });
    var ident = {};
    Object.keys(form.ident || {}).forEach(function (k) { var v = String(form.ident[k] == null ? '' : form.ident[k]).trim(); if (v) ident[k] = v; });
    var p = { vendedor: form.vendedor, negocio: form.negocio, data: form.data, ident: ident, campos: campos, registro_id: registroId };
    if (form.hora) p.hora = form.hora;
    if (form.pdf) p.pdf = { nome: form.pdf.nome, b64: form.pdf.b64 };
    return p;
  }

  /** "alteração" que o app mostra na ficha (ação do registro). */
  function rotuloAlteracao(a) {
    return { 'editou visita': 'editou uma visita', 'lançou visita': 'lançou uma visita', 'anexou PDF': 'anexou o PDF do projeto', 'rejeitou visita': 'rejeitou uma visita', 'excluiu visita': 'excluiu uma visita', 'corrigiu identificação': 'corrigiu a identificação', 'editou o negócio': 'editou o negócio', 'trocou vendedor': 'passou o negócio para outro vendedor' }[a] || String(a || '');
  }

  /* ---------- links ---------- */

  function linkSeguro(u) { return /^https:\/\/(drive|docs)\.google\.com\//.test(String(u || '')) ? String(u) : ''; }
  function mapaUrl(gps) { return gps && ehNum(gps.lat) && ehNum(gps.lng) ? 'https://www.google.com/maps?q=' + gps.lat + ',' + gps.lng : ''; }
  function telefoneLink(t) {
    var d = String(t || '').replace(/\D/g, '');
    return d.length >= 8 ? 'tel:' + (String(t).trim().charAt(0) === '+' ? '+' : '') + d : '';
  }

  /** Mensagem amigável para falhas de rede. */
  function msgRede(e) {
    if (e && e.name === 'AbortError') return 'O servidor demorou demais para responder. Tente de novo.';
    return 'Sem conexão com o servidor. Confira a internet e o endereço configurado.';
  }

  function textoAplicado(status, n) {
    var plural = n !== 1;
    var parte = status === 'Liberada' ? 'liberada' : status === 'Rejeitada' ? 'rejeitada' : 'devolvida para pendente';
    if (plural) parte = parte.replace('liberada', 'liberadas').replace('rejeitada', 'rejeitadas').replace('devolvida', 'devolvidas');
    return (plural ? n + ' visitas ' : '1 visita ') + parte;
  }

  return {
    STATUS: STATUS, ROTULO_STATUS: ROTULO_STATUS, MESES: MESES,
    ehNum: ehNum, fmtNum: fmtNum, fmtReais: fmtReais, rsPorHa: rsPorHa, textoValorProjeto: textoValorProjeto,
    quandoCurto: quandoCurto, quandoLongo: quandoLongo, mesBR: mesBR, dataBR: dataBR, estrelas: estrelas,
    rotuloOpcao: rotuloOpcao, textoCampo: textoCampo, semAcento: semAcento, filtrar: filtrar, contarStatus: contarStatus,
    novasPendentes: novasPendentes, idsPendentes: idsPendentes, mesclar: mesclar, remover: remover, agruparPorStatus: agruparPorStatus, dividir: dividir,
    valorInicial: valorInicial, igualValor: igualValor, igualPorTipo: igualPorTipo, alteracoes: alteracoes, alteracoesNegocio: alteracoesNegocio, erroEdicaoNegocio: erroEdicaoNegocio,
    simNao: simNao, parseNumeroBR: parseNumeroBR, textoValorHa: textoValorHa, textoCampoHa: textoCampoHa, versaoMenor: versaoMenor, SERVIDOR_MINIMO: SERVIDOR_MINIMO,
    ordenarEtapas: ordenarEtapas, destinosTroca: destinosTroca, somarTroca: somarTroca, resumoTroca: resumoTroca,
    urlHttps: urlHttps, urlServidorValida: urlServidorValida, codigoNormal: codigoNormal, codificarCfg: codificarCfg, lerCfgDoHash: lerCfgDoHash,
    linkSeguro: linkSeguro, mapaUrl: mapaUrl, telefoneLink: telefoneLink, msgRede: msgRede, textoAplicado: textoAplicado,
    APP_SERVIDOR: APP_SERVIDOR, PERFIS: PERFIS, nomeOperador: nomeOperador, verificarServidor: verificarServidor, erroEnderecos: erroEnderecos,
    filtrarNegocios: filtrarNegocios, rotuloEtapa: rotuloEtapa, motivosDaEtapa: motivosDaEtapa, camposVisiveis: camposVisiveis,
    hojeISO: hojeISO, dataValida: dataValida, erroLancamento: erroLancamento, pedidoLancamento: pedidoLancamento, rotuloAlteracao: rotuloAlteracao,
  };
});
