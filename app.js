/* CRM Irrigação · Administrador e Escritório — aplicativo único (PWA). Toda a tela é montada com textContent: nenhum dado da planilha vira HTML. */
(function () {
  'use strict';
  var L = window.Logica;
  var VERSAO_APP = '1.2.0';
  var CH_CFG = 'crm_adm_cfg', CH_FEED = 'crm_adm_feed';
  var MAX_LOTE = 50;

  var S = {
    cfg: null, dados: null, visitas: [], defs: { campos: [], ident: [], motivos_por_etapa: {}, etapas: [] },
    filtro: { status: 'Pendente', vendedor: '', busca: '' }, sel: {},
    offline: false, carregando: false, ocupado: false, ultimaCarga: 0, idsVistos: null,
    aberta: null, editando: false, lixeiraN: 0, camadaDetalhe: null,
    aba: 'visitas', perfil: '', extras: {},
    negocios: [], negInfo: { total: 0, truncado: false, etapas: [] }, negFiltro: { busca: '', vendedor: '', etapa: '' }, negLimite: 100,
    negociosVelhos: false, carregandoNeg: false, fichaId: null, ficha: null,
    selNeg: {}, ajustesEnviados: {},
  };

  /* ---------------- utilidades ---------------- */

  function $(id) { return document.getElementById(id); }

  function h(tag, attrs, filhos) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'texto') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v;
      else if (k === 'value') e.value = v;
      else e.setAttribute(k, v === true ? '' : v);
    });
    (filhos || []).forEach(function (f) {
      if (f === null || f === undefined || f === false) return;
      e.appendChild(typeof f === 'string' ? document.createTextNode(f) : f);
    });
    return e;
  }
  function limpar(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  function lerLS(k) { try { var t = localStorage.getItem(k); return t ? JSON.parse(t) : null; } catch (e) { return null; } }
  function gravarLS(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function apagarLS(k) { try { localStorage.removeItem(k); } catch (e) { /* sem armazenamento */ } }

  function urlDoApp() { return location.origin + location.pathname; }
  function nomeDe(v) { return v.cliente || v.fazenda || '(sem identificação)'; }

  /* ---------------- rede ---------------- */

  /** Sempre devolve um objeto { ok, ... }; falha de rede vira { ok:false, erro:'rede' }. */
  function api(acao, extra, ms) {
    var corpo = JSON.stringify(Object.assign({ acao: acao, codigo: S.cfg.c, operador: S.cfg.o || '' }, extra || {}));
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = setTimeout(function () { if (ctl) ctl.abort(); }, ms || 45000);
    return fetch(S.cfg.u, { method: 'POST', body: corpo, redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.text(); })
      .then(function (txt) {
        clearTimeout(t);
        try { var j = JSON.parse(txt); return j && typeof j === 'object' ? j : { ok: false, erro: 'resposta', msg: 'Resposta inesperada do servidor.' }; }
        catch (e) { return { ok: false, erro: 'resposta', msg: 'O endereço não respondeu como o servidor do CRM. Confira se a implantação está como "Qualquer pessoa" e se o endereço termina em /exec.' }; }
      })
      .catch(function (e) { clearTimeout(t); return { ok: false, erro: 'rede', msg: L.msgRede(e) }; });
  }

  /* ---------------- camadas (folhas) com o botão Voltar do celular ---------------- */

  var pilha = [];

  function abrirCamada(conteudo, opts) {
    opts = opts || {};
    var fundo = h('div', { class: 'camada', role: 'dialog', 'aria-modal': 'true', style: opts.alta ? 'z-index:50' : null }, []);
    var folha = h('div', { class: 'folha' + (opts.cheia ? ' cheia' : '') }, [conteudo]);
    fundo.appendChild(folha);
    fundo.addEventListener('click', function (ev) { if (ev.target === fundo && !opts.fixa) fecharTopo(); });
    // "substitui": troca a camada de cima por esta sem mexer no histórico (evita um back() atrasado fechar a nova camada)
    var trocou = false;
    if (opts.substitui && pilha.length) { removerTopo(); trocou = true; }
    document.body.appendChild(fundo);
    var c = { fundo: fundo, folha: folha, aoFechar: opts.aoFechar || null };
    pilha.push(c);
    try { history[trocou ? 'replaceState' : 'pushState']({ adm: pilha.length }, ''); } catch (e) { /* sem histórico */ }
    return c;
  }
  function removerTopo() {
    var c = pilha.pop();
    if (!c) return;
    if (c.fundo.parentNode) c.fundo.parentNode.removeChild(c.fundo);
    if (c.aoFechar) c.aoFechar();
  }
  /** Fecha a camada de cima (como o botão Voltar) e volta uma entrada do histórico. */
  function fecharTopo() {
    if (!pilha.length) return;
    removerTopo();
    try { history.back(); } catch (e) { /* sem histórico */ }
  }
  /** O botão Voltar do celular leva o histórico ao nível guardado no estado; as camadas acima dele fecham. */
  window.addEventListener('popstate', function () {
    var alvo = history.state && history.state.adm ? history.state.adm : 0;
    while (pilha.length > alvo) removerTopo();
  });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape' && pilha.length) fecharTopo(); });

  function confirmar(titulo, texto, rotuloOk, perigo) {
    return new Promise(function (resolve) {
      var feito = false;
      function fim(v) { if (feito) return; feito = true; resolve(v); }
      var corpo = h('div', { class: 'folha-corpo' }, [
        h('div', { class: 'bloco' }, [h('h3', { texto: titulo }), h('p', { texto: texto, style: 'margin:4px 0 0;color:var(--txt);font-size:1rem' })]),
        h('div', { class: 'linha-botoes', style: 'margin-top:0' }, [
          h('button', { type: 'button', class: 'b-sec', texto: 'Cancelar', onclick: function () { fecharTopo(); } }),
          h('button', { type: 'button', class: perigo ? 'b-perigo' : 'b-pri', texto: rotuloOk, onclick: function () { fim(true); fecharTopo(); } }),
        ]),
      ]);
      abrirCamada(corpo, { alta: true, aoFechar: function () { fim(false); } });
    });
  }

  /* ---------------- avisos na tela ---------------- */

  var timerToast = null;
  function toast(texto, erro, acao) {
    var el = $('toast');
    limpar(el);
    el.className = 'toast' + (erro ? ' erro' : '');
    el.appendChild(h('span', { texto: texto }));
    if (acao) el.appendChild(h('button', { type: 'button', texto: acao.rotulo, onclick: function () { el.hidden = true; acao.fn(); } }));
    el.hidden = false;
    el.onclick = function (ev) { if (ev.target === el || ev.target.tagName === 'SPAN') el.hidden = true; };
    clearTimeout(timerToast);
    timerToast = setTimeout(function () { el.hidden = true; }, acao ? 9000 : 5000);
  }

  function faixa(texto, erro) {
    var f = $('faixa-estado');
    if (!texto) { f.hidden = true; return; }
    f.textContent = texto;
    f.className = 'faixa' + (erro ? ' erro' : '');
    f.hidden = false;
  }

  function atualizarMarcadores() {
    var n = L.contarStatus(S.visitas).Pendente;
    document.title = (n ? '(' + n + ') ' : '') + tituloApp();
    $('n-visitas').textContent = n ? String(n) : '';
    try { if (n && navigator.setAppBadge) navigator.setAppBadge(n); else if (navigator.clearAppBadge) navigator.clearAppBadge(); } catch (e) { /* sem selo */ }
  }

  function tituloApp() { return S.perfil ? 'CRM · ' + (L.PERFIS[S.perfil] || S.perfil) : 'CRM Irrigação'; }

  /* ---------------- configuração ---------------- */

  /** 'config' | 'feed' (= a aba atual) | 'visitas' | 'negocios' | 'bi' */
  function mostrarTela(qual) {
    var conf = qual === 'config';
    if (qual === 'feed') qual = S.aba; else if (!conf) S.aba = qual;
    $('tela-config').hidden = !conf;
    $('tela-feed').hidden = conf || qual !== 'visitas';
    $('tela-negocios').hidden = conf || qual !== 'negocios';
    $('tela-bi').hidden = conf || qual !== 'bi';
    $('abas').hidden = conf;
    $('barra-lote').hidden = conf || qual !== 'visitas' || !Object.keys(S.sel).length;
    $('barra-neg').hidden = conf || qual !== 'negocios' || !Object.keys(S.selNeg).length;
    $('btn-atualizar').hidden = conf || qual === 'bi';
    $('btn-menu').hidden = conf;
    $('btn-lancar').hidden = conf;
    Array.prototype.forEach.call($('abas').querySelectorAll('button[data-aba]'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-aba') === S.aba ? 'true' : 'false'); });
    $('titulo-app').textContent = tituloApp();
  }

  function mostrarConfig(msg, podeVoltar) {
    var el = limpar($('tela-config'));
    var inU = h('input', { type: 'url', id: 'cfg-u', placeholder: 'https://script.google.com/macros/s/…/exec', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', value: S.cfg ? S.cfg.u : '' });
    var inC = h('input', { type: 'password', id: 'cfg-c', autocomplete: 'current-password', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'Código de acesso', value: '' });
    var inO = h('input', { type: 'text', id: 'cfg-o', placeholder: 'Ex.: Maria', maxlength: '40', autocomplete: 'name', value: S.cfg ? S.cfg.o || '' : '' });
    var inB = h('input', { type: 'url', id: 'cfg-b', placeholder: 'https://script.google.com/macros/s/…/exec?…', autocomplete: 'off', value: S.cfg ? S.cfg.b || '' : '' });
    var erro = h('div', { class: 'erro-form', id: 'cfg-erro', hidden: !msg, texto: msg || '' });
    var salvar = h('button', { type: 'button', class: 'b-pri', id: 'cfg-salvar', texto: 'Salvar e entrar' });
    salvar.addEventListener('click', function () {
      var u = L.urlServidorValida(inU.value), c = L.codigoNormal(inC.value || (S.cfg ? S.cfg.c : '')), b = inB.value.trim(), o = L.nomeOperador(inO.value);
      var falha = null;
      if (!u) falha = 'O endereço do servidor deve começar com https://script.google.com/macros/s/ e terminar em /exec.';
      else if (!/^[A-Z0-9]{6,32}$/.test(c)) falha = 'Digite o código de acesso (letras e números).';
      else if (!o) falha = 'Informe o seu nome (de 2 a 40 letras): ele aparece no registro de tudo o que você altera.';
      else falha = L.erroEnderecos(u, b) || null;
      if (falha) { erro.textContent = falha; erro.hidden = false; return; }
      salvar.disabled = true; salvar.textContent = 'Conferindo…';
      var anterior = S.cfg;
      S.cfg = { u: u, c: c, b: b, o: o };
      api('feed', { app_url: urlDoApp() }).then(function (r) {
        salvar.disabled = false; salvar.textContent = 'Salvar e entrar';
        var v = L.verificarServidor(r);
        if (!v.ok) { S.cfg = anterior; erro.textContent = v.msg; erro.hidden = false; return; }
        gravarLS(CH_CFG, S.cfg);
        erro.hidden = true;
        S.aba = 'visitas';
        aplicarDados(r, false);
        mostrarTela('feed');
        toast('Conectado como ' + (r.perfil_rotulo || 'usuário') + '.');
      });
    });
    el.appendChild(h('h2', { texto: 'Conectar ao CRM' }));
    el.appendChild(h('p', { texto: 'Este app serve ao administrador e ao auxiliar (escritório): o código de acesso define o perfil. Informe o endereço do servidor (implantação do Apps Script do administrador) e o seu código. Ficam salvos só neste aparelho.' }));
    el.appendChild(erro);
    el.appendChild(h('label', { class: 'campo' }, ['Endereço do servidor (termina em /exec)', inU]));
    el.appendChild(h('label', { class: 'campo' }, ['Código de acesso', S.cfg ? h('span', { class: 'dica', texto: ' (deixe em branco para manter o atual)' }) : null, inC]));
    el.appendChild(h('label', { class: 'campo' }, ['Seu nome ', h('span', { class: 'dica', texto: '(aparece no registro das alterações)' }), inO]));
    el.appendChild(h('label', { class: 'campo' }, ['Endereço do BI ', h('span', { class: 'dica', texto: '(opcional — se o administrador já o gravou no servidor, deixe em branco)' }), inB]));
    var botoes = [salvar];
    if (podeVoltar) botoes.unshift(h('button', { type: 'button', class: 'b-sec', texto: 'Voltar', onclick: function () { mostrarTela('feed'); } }));
    el.appendChild(h('div', { class: 'linha-botoes' }, botoes));
    if (podeVoltar && S.cfg) {
      el.appendChild(h('div', { class: 'linha-botoes' }, [
        h('button', { type: 'button', class: 'b-sec', texto: 'Copiar link para outro aparelho', onclick: copiarLinkCfg }),
        h('button', { type: 'button', class: 'b-no', texto: 'Sair deste aparelho', onclick: sairDoAparelho }),
      ]));
      el.appendChild(h('p', { class: 'nota', texto: 'Versão do app ' + VERSAO_APP + (S.dados && S.dados.admin ? ' · servidor ' + S.dados.admin : '') + (S.perfil ? ' · perfil ' + (L.PERFIS[S.perfil] || S.perfil) : '') + '.' }));
    }
    mostrarTela('config');
  }

  function copiarLinkCfg() {
    confirmar('Copiar link de configuração', 'O link contém o código de acesso. Cole-o só numa conversa com você mesmo ou direto no outro aparelho.', 'Copiar').then(function (ok) {
      if (!ok) return;
      var link = urlDoApp() + '#cfg=' + L.codificarCfg(S.cfg);
      var fim = function () { toast('Link copiado.'); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(fim, function () { toast('Não consegui copiar.', true); });
      else toast('Seu navegador não permite copiar daqui.', true);
    });
  }

  function sairDoAparelho() {
    confirmar('Sair deste aparelho', 'O endereço, o código e os dados guardados neste aparelho serão apagados. Nada muda na planilha.', 'Sair', true).then(function (ok) {
      if (!ok) return;
      apagarLS(CH_CFG); apagarLS(CH_FEED);
      S.cfg = null; S.dados = null; S.visitas = []; S.sel = {}; S.idsVistos = null; S.perfil = ''; S.extras = {}; S.negocios = []; S.selNeg = {}; S.ajustesEnviados = {}; S.aba = 'visitas';
      try { if (navigator.clearAppBadge) navigator.clearAppBadge(); } catch (e) { /* sem selo */ }
      document.title = 'CRM Irrigação';
      faixa('');
      mostrarConfig('');
    });
  }

  /* ---------------- carga dos dados ---------------- */

  function aplicarDados(d, doCache) {
    S.dados = d;
    S.visitas = d.visitas || [];
    S.defs = d.defs || S.defs;
    S.perfil = d.perfil || S.perfil;
    S.lixeiraN = d.lixeira || 0;
    var ids = {};
    S.visitas.forEach(function (v) { ids[v.id] = true; });
    Object.keys(S.sel).forEach(function (i) { if (!ids[i]) delete S.sel[i]; });
    S.ultimaCarga = Date.now();
    if (!doCache) gravarCache(d);
    renderTudo();
    if (S.aberta && !S.editando) renderDetalhe();
  }

  function gravarCache(d) {
    if (gravarLS(CH_FEED, { quando: Date.now(), dados: d })) return;
    var menor = Object.assign({}, d, { visitas: (d.visitas || []).slice(0, 60) });
    gravarLS(CH_FEED, { quando: Date.now(), dados: menor });
  }

  function carregar(silencioso) {
    if (S.carregando || !S.cfg) return Promise.resolve();
    S.carregando = true;
    $('btn-atualizar').disabled = true;
    if (!silencioso && !S.visitas.length) { limpar($('lista')).appendChild(h('div', { class: 'carregando', texto: 'Carregando visitas…' })); }
    return api('feed', { app_url: urlDoApp() }).then(function (r) {
      S.carregando = false;
      $('btn-atualizar').disabled = false;
      if (!r.ok) return tratarErroFeed(r);
      S.offline = false;
      faixa(r.truncado ? 'Mostrando as ' + r.visitas.length + ' visitas mais recentes (todas as pendentes aparecem).' : '');
      // "nova" = pendente cujo id o administrador nunca viu neste aparelho (restaurar ou desfazer não contam como novas)
      var novas = S.idsVistos ? L.novasPendentes(S.idsVistos, r.visitas) : [];
      aplicarDados(r, false);
      var vistos = {};
      (S.idsVistos || []).concat(S.visitas.map(function (v) { return v.id; })).forEach(function (i) { vistos[i] = true; });
      S.idsVistos = Object.keys(vistos);
      if (novas.length) {
        toast(novas.length === 1 ? '1 visita nova para liberar.' : novas.length + ' visitas novas para liberar.');
        try { if (navigator.vibrate) navigator.vibrate(120); } catch (e) { /* sem vibração */ }
      }
    });
  }

  function tratarErroFeed(r) {
    if (r.erro === 'codigo' || r.erro === 'sem_codigo') { mostrarConfig(r.msg); return; }
    if (r.erro === 'rede') {
      S.offline = true;
      var c = lerLS(CH_FEED);
      var quando = c && c.quando ? new Date(c.quando) : null;
      faixa('Sem conexão. ' + (quando ? 'Mostrando os dados de ' + L.quandoCurto(quando.getFullYear() + '-' + String(quando.getMonth() + 1).padStart(2, '0') + '-' + String(quando.getDate()).padStart(2, '0') + ' ' + String(quando.getHours()).padStart(2, '0') + ':' + String(quando.getMinutes()).padStart(2, '0')) + '. ' : '') + 'Alterações ficam indisponíveis até voltar a internet.', false);
      if (!S.visitas.length) limpar($('lista')).appendChild(h('div', { class: 'vazio', texto: 'Sem conexão e sem dados guardados. Toque em ⟳ para tentar de novo.' }));
      else renderTudo();
      return;
    }
    faixa(r.msg || 'Não consegui carregar as visitas.', true);
    if (!S.visitas.length) limpar($('lista')).appendChild(h('div', { class: 'vazio', texto: 'Não consegui carregar as visitas.' }));
  }

  /* ---------------- tela principal ---------------- */

  function renderTudo() { renderFiltros(); renderVendedores(); renderLista(); renderLote(); atualizarMarcadores(); }

  function renderFiltros() {
    var c = L.contarStatus(S.visitas), el = limpar($('filtros'));
    [['Pendente', 'Pendentes', c.Pendente], ['Liberada', 'Liberadas', c.Liberada], ['Rejeitada', 'Rejeitadas', c.Rejeitada], ['', 'Todas', S.visitas.length]].forEach(function (x) {
      el.appendChild(h('button', {
        type: 'button', class: 'chip', 'aria-pressed': S.filtro.status === x[0] ? 'true' : 'false', 'data-status': x[0],
        onclick: function () { S.filtro.status = x[0]; renderFiltros(); renderLista(); },
      }, [x[1], h('span', { class: 'n', texto: String(x[2]) })]));
    });
  }

  function renderVendedores() {
    var sel = $('filtro-vendedor'), lista = (S.dados && S.dados.vendedores) || [];
    limpar(sel);
    sel.appendChild(h('option', { value: '', texto: 'Vendedor: todos' }));
    lista.forEach(function (n) { sel.appendChild(h('option', { value: n, texto: n })); });
    sel.value = lista.indexOf(S.filtro.vendedor) >= 0 ? S.filtro.vendedor : '';
    if (sel.value !== S.filtro.vendedor) S.filtro.vendedor = sel.value;
  }

  function renderLista() {
    var vis = L.filtrar(S.visitas, S.filtro), el = limpar($('lista'));
    var res = limpar($('resumo-lista'));
    res.appendChild(h('span', { texto: vis.length === 1 ? '1 visita' : vis.length + ' visitas' }));
    if (vis.length > 1 && !S.offline) {
      var todas = vis.every(function (v) { return S.sel[v.id]; });
      res.appendChild(document.createTextNode(' · '));
      res.appendChild(h('button', {
        type: 'button', class: 'b-sec', id: 'sel-todas', style: 'min-height:32px;padding:0 10px;font-size:.8rem',
        texto: todas ? 'Limpar seleção' : 'Selecionar todas',
        onclick: function () { vis.forEach(function (v) { if (todas) delete S.sel[v.id]; else S.sel[v.id] = true; }); renderLista(); renderLote(); },
      }));
    }
    if (!vis.length) {
      var semFiltro = !S.filtro.busca && !S.filtro.vendedor;
      el.appendChild(h('div', { class: 'vazio', texto: S.filtro.status === 'Pendente' && semFiltro ? 'Nenhuma visita pendente. Tudo em dia.' : 'Nenhuma visita encontrada com esses filtros.' }));
      return;
    }
    vis.forEach(function (v) { el.appendChild(cartaoVisita(v)); });
  }

  function cartaoVisita(v) {
    var c = v.campos || {}, defEtapa = S.defs.campos.filter(function (d) { return d.key === 'etapa'; })[0];
    var sub = [v.cliente ? v.fazenda : '', v.municipio].filter(Boolean).join(' · ');
    var meta = [
      h('span', { class: 'selo ' + v.status, texto: v.status }),
      h('span', { texto: L.quandoCurto(v.quando) }),
      h('span', { texto: v.vendedor }),
    ];
    if (v.lancamento && v.lancamento !== 'Campo') meta.push(h('span', { class: 'selo neutro', texto: v.lancamento }));
    if (v.prospect_novo) meta.push(h('span', { class: 'selo neutro', texto: 'Prospect novo' }));
    if (v.revisar) meta.push(h('span', { class: 'selo aviso', texto: 'a conferir' }));
    if (c.etapa && defEtapa) meta.push(h('span', { class: 'selo neutro', texto: L.rotuloOpcao(defEtapa, c.etapa) }));
    if (c.probabilidade) meta.push(h('span', { 'aria-label': 'Probabilidade ' + c.probabilidade + ' de 5', texto: L.estrelas(c.probabilidade) }));
    var valor = L.textoValorProjeto(v.projeto);
    var corpo = h('div', { class: 'v-corpo', role: 'button', tabindex: '0', 'aria-label': 'Abrir visita de ' + nomeDe(v) }, [
      h('div', { class: 'v-nome', texto: nomeDe(v) }),
      sub ? h('div', { class: 'v-sub', texto: sub }) : null,
      h('div', { class: 'v-meta' }, meta),
      valor ? h('div', { class: 'v-valor', texto: valor }) : null,
      c.assunto ? h('div', { class: 'v-assunto', texto: c.assunto }) : null,
    ]);
    var abrir = function () { abrirDetalhe(v.id); };
    corpo.addEventListener('click', abrir);
    corpo.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrir(); } });
    var cx = h('input', { type: 'checkbox', checked: !!S.sel[v.id], 'aria-label': 'Selecionar ' + nomeDe(v), disabled: S.offline });
    cx.addEventListener('change', function () { if (cx.checked) S.sel[v.id] = true; else delete S.sel[v.id]; cartao.classList.toggle('marcada', cx.checked); renderLote(); renderLista_resumoSomente(); });
    var cartao = h('article', { class: 'visita st-' + v.status + (S.sel[v.id] ? ' marcada' : ''), 'data-id': v.id }, [
      h('div', { class: 'v-topo' }, [h('label', { class: 'v-sel' }, [cx]), corpo]),
    ]);
    if (v.status === 'Pendente') {
      cartao.appendChild(h('div', { class: 'v-acoes' }, [
        h('button', { type: 'button', class: 'b-ok', texto: 'Liberar', disabled: S.offline, onclick: function () { aplicarStatus([v.id], 'Liberada'); } }),
        h('button', { type: 'button', class: 'b-no', texto: 'Rejeitar', disabled: S.offline, onclick: function () { aplicarStatus([v.id], 'Rejeitada'); } }),
      ]));
    }
    return cartao;
  }

  /** Atualiza só o botão "Selecionar todas / Limpar seleção" sem refazer a lista inteira. */
  function renderLista_resumoSomente() {
    var b = $('sel-todas');
    if (!b) return;
    var vis = L.filtrar(S.visitas, S.filtro);
    b.textContent = vis.every(function (v) { return S.sel[v.id]; }) ? 'Limpar seleção' : 'Selecionar todas';
  }

  function renderLote() {
    var ids = Object.keys(S.sel), barra = $('barra-lote');
    barra.hidden = !ids.length || !$('tela-config').hidden || S.aba !== 'visitas';
    $('lote-texto').textContent = ids.length === 1 ? '1 visita selecionada' : ids.length + ' visitas selecionadas';
    ['lote-liberar', 'lote-rejeitar', 'lote-excluir'].forEach(function (i) { $(i).disabled = S.offline || S.ocupado; });
  }

  /* ---------------- ações ---------------- */

  function travar(sim) { S.ocupado = sim; renderLote(); document.body.style.cursor = sim ? 'progress' : ''; }

  /** Muda a situação das visitas (em blocos de até 50). Guarda a situação anterior para o "Desfazer". */
  function aplicarStatus(ids, novo, semDesfazer) {
    if (S.offline) { toast('Sem conexão: não dá para alterar agora.', true); return Promise.resolve(false); }
    if (S.ocupado || !ids.length) return Promise.resolve(false);
    var anteriores = L.agruparPorStatus(todasVisitas(), ids);
    travar(true);
    var feitas = 0, naoAch = 0;
    var cadeia = Promise.resolve(null);
    L.dividir(ids, MAX_LOTE).forEach(function (lote) {
      cadeia = cadeia.then(function (falha) {
        if (falha) return falha;
        return api('status', { ids: lote, status: novo }).then(function (r) {
          if (!r.ok) return r;
          guardarVisitas(r.visitas || []);
          feitas += r.alteradas || 0; naoAch += (r.nao_encontradas || []).length;
          return null;
        });
      });
    });
    return cadeia.then(function (falha) {
      travar(false);
      if (falha) {
        if (falha.erro === 'codigo') { mostrarConfig(falha.msg); return false; }
        toast(falha.msg || 'Não consegui alterar.', true);
        if (feitas) { renderTudo(); }
        return false;
      }
      ids.forEach(function (i) { delete S.sel[i]; });
      renderTudo();
      if (S.aberta && !S.editando) renderDetalhe();
      alterou();
      var msg = L.textoAplicado(novo, feitas) + '. O BI atualiza em até 10 min.';
      if (naoAch) { msg = naoAch + ' não encontrada(s) (talvez excluída). ' + msg; carregar(true); }
      toast(msg, false, semDesfazer ? null : { rotulo: 'Desfazer', fn: function () { desfazerStatus(anteriores); } });
      return true;
    });
  }

  function desfazerStatus(anteriores) {
    var passos = Object.keys(anteriores).filter(function (s) { return L.STATUS.indexOf(s) >= 0; });
    passos.reduce(function (p, s) { return p.then(function () { return aplicarStatus(anteriores[s], s, true); }); }, Promise.resolve());
  }

  function excluirVisitas(ids) {
    if (S.offline) { toast('Sem conexão: não dá para excluir agora.', true); return Promise.resolve(false); }
    if (S.ocupado || !ids.length) return Promise.resolve(false);
    travar(true);
    var excluidas = [];
    var cadeia = Promise.resolve(null);
    L.dividir(ids, MAX_LOTE).forEach(function (lote) {
      cadeia = cadeia.then(function (falha) {
        if (falha) return falha;
        return api('excluir', { ids: lote }).then(function (r) {
          if (!r.ok) return r;
          excluidas = excluidas.concat(r.excluidas || []);
          S.visitas = L.remover(S.visitas, r.excluidas || []);
          (r.excluidas || []).forEach(function (i) { delete S.extras[i]; });
          return (r.recusadas || []).length ? { ok: false, msg: 'Uma visita é grande demais para a lixeira e não foi excluída.' } : null;
        });
      });
    });
    return cadeia.then(function (falha) {
      travar(false);
      excluidas.forEach(function (i) { delete S.sel[i]; });
      S.lixeiraN += excluidas.length;
      renderTudo();
      if (excluidas.length) alterou();
      if (falha) toast(falha.msg || 'Não consegui excluir.', true);
      if (excluidas.length) {
        toast(excluidas.length === 1 ? '1 visita excluída. Está na lixeira.' : excluidas.length + ' visitas excluídas. Estão na lixeira.', false, { rotulo: 'Desfazer', fn: function () { restaurar(excluidas); } });
        carregar(true);
      }
      return !falha;
    });
  }

  function restaurar(ids) {
    if (S.offline) { toast('Sem conexão.', true); return Promise.resolve(false); }
    return api('restaurar', { ids: ids }).then(function (r) {
      if (!r.ok) { toast(r.msg || 'Não consegui restaurar.', true); return false; }
      var n = (r.restauradas || []).length;
      S.lixeiraN = Math.max(0, S.lixeiraN - n);
      toast(n === 1 ? '1 visita restaurada.' : n + ' visitas restauradas.');
      carregar(true);
      alterou();
      return true;
    });
  }

  /* ---------------- detalhe ---------------- */

  function par(k, v, extra) {
    if (v === '' || v === null || v === undefined) return null;
    return h('div', { class: 'par' }, [h('span', { class: 'k', texto: k }), h('span', { class: 'v' + (extra ? ' ' + extra : '') }, [v instanceof Node ? v : String(v)])]);
  }
  function link(rot, url) { return url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', texto: rot }) : null; }

  /** Bloco "Projeto lido do PDF": valor, custo por hectare (R$/ha) e números do projeto. */
  function blocoProjeto(p) {
    if (!p) return null;
    var rsha = L.rsPorHa(p);
    return h('div', { class: 'bloco' }, [
      h('h3', { texto: 'Projeto lido do PDF' }),
      L.ehNum(p.valor_total) && p.valor_total > 0 ? par('Valor do projeto', h('span', { class: 'destaque', texto: L.fmtReais(p.valor_total) })) : null,
      L.ehNum(p.valor_total) && p.valor_total > 0 && rsha ? par('Custo por hectare', h('span', { class: 'destaque', texto: L.fmtReais(rsha) + '/ha' })) : null,
      par('Tipo', p.tipo), par('Pivôs', L.ehNum(p.n_pivos) ? L.fmtNum(p.n_pivos) : ''), par('Recalques', L.ehNum(p.n_recalques) ? L.fmtNum(p.n_recalques) : ''),
      par('Área', L.ehNum(p.area_ha) ? L.fmtNum(p.area_ha, 1) + ' ha' : ''), par('Lances', L.ehNum(p.lances) ? L.fmtNum(p.lances) : ''),
      par('Equipamento', L.ehNum(p.valor_equipamento) && p.valor_equipamento > 0 ? L.fmtReais(p.valor_equipamento) : ''),
      par('PVC', L.ehNum(p.valor_pvc) && p.valor_pvc > 0 ? L.fmtReais(p.valor_pvc) : ''), par('Versão / data', [p.versao !== null && p.versao !== undefined ? 'v' + p.versao : '', L.dataBR(p.data)].filter(Boolean).join(' · ')),
      p.avisos && p.avisos.length ? h('ul', { class: 'avisos' }, p.avisos.map(function (a) { return h('li', { texto: a }); })) : null,
    ]);
  }

  function abrirDetalhe(id) {
    S.aberta = id; S.editando = false;
    var corpo = h('div', { id: 'detalhe' }, []);
    var c = abrirCamada(corpo, { cheia: true, aoFechar: function () { S.aberta = null; S.editando = false; S.camadaDetalhe = null; } });
    S.camadaDetalhe = c;
    renderDetalhe();
  }

  function visitaAberta() { return S.visitas.filter(function (v) { return v.id === S.aberta; })[0] || S.extras[S.aberta] || null; }

  /** Visitas conhecidas pelo app: as do feed e as que vieram só pela ficha de um negócio. */
  function todasVisitas() {
    var ids = {};
    S.visitas.forEach(function (v) { ids[v.id] = true; });
    return S.visitas.concat(Object.keys(S.extras).filter(function (i) { return !ids[i]; }).map(function (i) { return S.extras[i]; }));
  }
  function guardarVisitas(vs) {
    S.visitas = L.mesclar(S.visitas, vs);
    vs.forEach(function (v) { S.extras[v.id] = v; });
  }
  /** Depois de qualquer alteração: a lista de negócios fica velha e a ficha aberta (se houver) é relida. */
  function alterou() {
    S.negociosVelhos = true;
    if (S.fichaId) recarregarFicha();
  }

  function renderDetalhe() {
    var raiz = $('detalhe');
    if (!raiz) return;
    var v = visitaAberta();
    limpar(raiz);
    if (!v) { raiz.appendChild(h('div', { class: 'vazio', texto: 'Esta visita não está mais na lista.' })); raiz.appendChild(h('div', { class: 'rodape-folha' }, [h('button', { type: 'button', class: 'b-sec', texto: 'Fechar', onclick: fecharTopo })])); return; }
    var c = v.campos || {};
    raiz.appendChild(h('div', { class: 'folha-topo' }, [h('h2', { texto: nomeDe(v) }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Fechar', texto: '✕', onclick: fecharTopo })]));
    var corpo = h('div', { class: 'folha-corpo' }, []);

    corpo.appendChild(h('div', { class: 'bloco' }, [
      h('h3', { texto: 'Situação' }),
      par('Situação', h('span', { class: 'selo ' + v.status, texto: v.status })),
      par('Quando', L.quandoLongo(v.quando)), par('Vendedor', v.vendedor),
      par('Lançamento', v.lancamento && v.lancamento !== 'Campo' ? v.lancamento + (v.lancado_por ? ' (' + v.lancado_por + ')' : '') : 'Campo'),
      par('Negócio', v.negocio),
      v.negocio || v.negocio_app ? h('div', { class: 'linha-botoes', style: 'margin-top:8px' }, [h('button', { type: 'button', class: 'b-sec', texto: 'Ver o negócio', onclick: function () { verNegocioDaVisita(v.negocio || v.negocio_app); } })]) : null,
    ]));

    if (v.ajuste) corpo.appendChild(h('div', { class: 'aviso-bloco', texto: 'Alteração feita pelo escritório (Editar negócio): só os campos alterados aparecem aqui. Excluir esta linha desfaz a alteração.' }));
    else if (v.lancamento === 'Importação') corpo.appendChild(h('div', { class: 'aviso-bloco', texto: v.atualizacao_3c ? 'Atualização vinda da planilha do 3C. Não é alterada por aqui.' : 'Visita importada do 3C. Não é alterada por aqui.' }));
    var tel = L.telefoneLink(v.telefone);
    corpo.appendChild(h('div', { class: 'bloco' }, [
      h('h3', { texto: 'Cliente' }), par('Cliente', v.cliente), par('Fazenda', v.fazenda), par('Município', v.municipio),
      par('Telefone', tel ? h('a', { href: tel, texto: v.telefone }) : v.telefone), v.prospect_novo ? par('Cadastro', 'Prospect novo') : null,
    ]));

    var bp = blocoProjeto(v.projeto);
    if (bp) corpo.appendChild(bp);

    var areaV = v.projeto && L.ehNum(v.projeto.area_ha) ? Number(v.projeto.area_ha) : null;
    var linhas = S.defs.campos.map(function (d) { return par(d.rotulo, L.textoCampoHa(d, c[d.key], areaV)); }).filter(Boolean);
    if (linhas.length) corpo.appendChild(h('div', { class: 'bloco' }, [h('h3', { texto: v.ajuste ? 'O que foi alterado' : 'O que foi registrado' })].concat(linhas)));
    if (v.revisar) corpo.appendChild(h('div', { class: 'bloco' }, [h('h3', { texto: 'A conferir' }), h('div', { class: 'par' }, [h('span', { class: 'v', texto: v.revisar })])]));

    var links = [link('Abrir PDF do projeto', L.linkSeguro(v.pdf_url)), link('Abrir pasta', L.linkSeguro(v.pasta_url)),
      v.gps ? link('Ver no mapa' + (v.gps.prec ? ' (±' + Math.round(v.gps.prec) + ' m)' : ''), L.mapaUrl(v.gps)) : null];
    Object.keys(v.audios || {}).forEach(function (k) {
      var d = S.defs.campos.filter(function (x) { return x.key === k; })[0];
      links.push(link('Áudio: ' + (d ? d.rotulo : k), L.linkSeguro(v.audios[k])));
    });
    links = links.filter(Boolean);
    if (links.length) corpo.appendChild(h('div', { class: 'bloco' }, [h('h3', { texto: 'Arquivos' }), h('div', { class: 'links' }, links)]));
    raiz.appendChild(corpo);

    var off = S.offline || S.ocupado;
    if (v.lancamento === 'Importação' && !v.ajuste) {
      raiz.appendChild(h('div', { class: 'rodape-folha' }, [h('div', { class: 'linha-botoes', style: 'margin-top:4px' }, [h('button', { type: 'button', class: 'b-sec', texto: 'Fechar', onclick: fecharTopo })])]));
      return;
    }
    if (v.ajuste) {
      raiz.appendChild(h('div', { class: 'rodape-folha' }, [
        h('div', { class: 'linha-botoes', style: 'margin-top:4px' }, [
          h('button', { type: 'button', class: 'b-sec', texto: 'Fechar', onclick: fecharTopo }),
          h('button', { type: 'button', class: 'b-perigo', texto: 'Desfazer este ajuste', disabled: off, onclick: function () {
            confirmar('Desfazer ajuste', 'O negócio volta aos valores de antes do ajuste na próxima rodada do Processador (até 10 min). O vendedor é avisado. A linha fica na lixeira.', 'Desfazer', true).then(function (ok) { if (ok) { fecharTopo(); excluirVisitas([v.id]); } });
          } }),
        ]),
      ]));
      return;
    }
    var botStatus = [];
    if (v.status !== 'Liberada') botStatus.push(h('button', { type: 'button', class: 'b-ok', texto: 'Liberar', disabled: off, onclick: function () { aplicarStatus([v.id], 'Liberada'); } }));
    if (v.status !== 'Rejeitada') botStatus.push(h('button', { type: 'button', class: 'b-no', texto: 'Rejeitar', disabled: off, onclick: function () { aplicarStatus([v.id], 'Rejeitada'); } }));
    if (v.status !== 'Pendente') botStatus.push(h('button', { type: 'button', class: 'b-pend', texto: 'Voltar p/ pendente', disabled: off, onclick: function () { aplicarStatus([v.id], 'Pendente'); } }));
    raiz.appendChild(h('div', { class: 'rodape-folha' }, [
      h('div', { class: 'linha-botoes', style: 'margin-top:4px' }, botStatus),
      h('div', { class: 'linha-botoes', style: 'margin-top:0' }, [
        h('button', { type: 'button', class: 'b-sec', texto: 'Editar', disabled: off, onclick: function () { renderEdicao(); } }),
        h('button', { type: 'button', class: 'b-perigo', texto: 'Excluir', disabled: off, onclick: function () {
          confirmar('Excluir visita', 'A visita de ' + nomeDe(v) + ' sai da lista e dos relatórios. Fica na lixeira e pode ser restaurada.', 'Excluir', true).then(function (ok) { if (ok) { fecharTopo(); excluirVisitas([v.id]); } });
        } }),
      ]),
      h('p', { class: 'nota', texto: 'Mudanças de situação, edições e exclusões aparecem no BI e nas carteiras na próxima rodada do Processador (até 10 min).' }),
    ]));
  }

  /* ---------------- edição ---------------- */

  /**
   * Um campo do formulário. get() devolve o valor original enquanto o campo não for tocado (evita falsas mudanças).
   * opts.area: área do projeto em ha (número ou função) — nos campos de valor mostra o R$/ha logo abaixo.
   */
  function campoForm(def, ini, opts) {
    opts = opts || {};
    var tocado = false, el, get;
    var marcar = function () { tocado = true; };
    var rotulo = function (extra) { return h('label', { class: 'campo' }, [def.rotulo].concat(extra)); };
    if (def.tipo === 'multi') {
      var caixas = def.opcoes.map(function (o) { var cx = h('input', { type: 'checkbox', value: o.v, checked: ini.indexOf(o.v) >= 0 }); cx.addEventListener('change', marcar); return cx; });
      el = h('div', { class: 'campo' }, [h('div', { class: 'campo', style: 'margin-top:12px;font-size:.85rem;color:var(--txt2);font-weight:600', texto: def.rotulo }),
        h('div', { class: 'multi' }, def.opcoes.map(function (o, i) { return h('label', {}, [caixas[i], o.t]); }))]);
      get = function () { return tocado ? caixas.filter(function (c) { return c.checked; }).map(function (c) { return c.value; }) : ini; };
      return { el: el, get: get };
    }
    var entrada, dica = null, refresh = null;
    if (def.tipo === 'opcoes' || def.tipo === 'estrelas' || def.tipo === 'sim_nao') {
      var ops = def.tipo === 'opcoes' ? def.opcoes.map(function (o) { return [o.v, o.t]; })
        : def.tipo === 'estrelas' ? [1, 2, 3, 4, 5].map(function (n) { return [String(n), L.estrelas(n)]; }) : [['Sim', 'Sim'], ['Não', 'Não']];
      if (ini && !ops.some(function (o) { return o[0] === ini; })) ops.push([ini, ini]);
      var semBranco = def.obrigatorio && ini !== '';
      entrada = h('select', {}, (semBranco ? [] : [h('option', { value: '', texto: def.obrigatorio ? '— escolha —' : '— em branco —' })]).concat(ops.map(function (o) { return h('option', { value: o[0], texto: o[1], selected: o[0] === ini }); })));
      entrada.value = ini;
    } else if (def.tipo === 'texto' && def.longo) {
      entrada = h('textarea', { maxlength: '1500', value: ini });
    } else if (def.tipo === 'mes') {
      entrada = h('input', { type: 'month', value: /^\d{4}-\d{2}$/.test(ini) ? ini : '' });
    } else if (def.tipo === 'data') {
      entrada = h('input', { type: 'date', value: /^\d{4}-\d{2}-\d{2}$/.test(ini) ? ini : '' });
    } else {
      var num = def.tipo === 'numero' || def.tipo === 'valor';
      entrada = h('input', { type: 'text', maxlength: def.tipo === 'texto' ? '1500' : '20', inputmode: num ? 'decimal' : null, value: ini, autocomplete: 'off', placeholder: def.tipo === 'valor' ? 'Ex.: 5.800.000' : null });
    }
    if (def.tipo === 'valor') {
      var areaDe = typeof opts.area === 'function' ? opts.area : function () { return opts.area; };
      dica = h('small', { class: 'dica-ha' });
      refresh = function () {
        var t = entrada.value.trim();
        if (!t) { dica.textContent = ''; return; }
        var n = L.parseNumeroBR(t), a = areaDe();
        if (n === null || n < 0) dica.textContent = 'Número inválido.';
        else if (L.ehNum(a) && Number(a) > 0) dica.textContent = L.fmtReais(n, n % 1 ? 2 : 0) + ' · ' + L.fmtReais(n / Number(a)) + '/ha (área do projeto: ' + L.fmtNum(a, 1) + ' ha)';
        else dica.textContent = L.fmtReais(n, n % 1 ? 2 : 0) + ' · R$/ha indisponível: o negócio não tem área de projeto lida do PDF.';
      };
      entrada.addEventListener('input', refresh);
      refresh();
    }
    entrada.addEventListener('input', marcar); entrada.addEventListener('change', marcar);
    get = function () { return tocado ? entrada.value : ini; };
    return { el: rotulo([entrada, dica]), get: get, entrada: entrada, refresh: refresh };
  }

  /** Mostra o motivo só quando a etapa pede (ganho, perda, descarte) e só com os motivos daquela etapa. */
  function ligarMotivo(fe, fm) {
    if (!fe || !fm || !fe.entrada || !fm.entrada) return;
    function aplicar(limpa) {
      var lista = L.motivosDaEtapa(S.defs.motivos_por_etapa, fe.entrada.value);
      fm.el.hidden = !lista;
      Array.prototype.forEach.call(fm.entrada.options, function (o) {
        var fora = !!lista && o.value !== '' && lista.indexOf(o.value) < 0;
        o.hidden = fora; o.disabled = fora;
      });
      if (limpa && fm.entrada.value && (!lista || lista.indexOf(fm.entrada.value) < 0)) {
        fm.entrada.value = '';
        fm.entrada.dispatchEvent(new Event('change'));
      }
    }
    fe.entrada.addEventListener('change', function () { aplicar(true); });
    aplicar(false);
  }

  function renderEdicao() {
    var v = visitaAberta(), raiz = $('detalhe');
    if (!v || !raiz) return;
    S.editando = true;
    limpar(raiz);
    raiz.appendChild(h('div', { class: 'folha-topo' }, [h('h2', { texto: 'Editar · ' + nomeDe(v) }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Cancelar edição', texto: '✕', onclick: function () { S.editando = false; renderDetalhe(); } })]));
    var campos = {}, erro = h('div', { class: 'erro-form', id: 'edit-erro', hidden: true });
    var grupoId = h('div', { class: 'form-grupo' }, []);
    S.defs.ident.forEach(function (d) {
      var f = campoForm({ key: d.key, tipo: 'texto', rotulo: d.rotulo }, String(v[d.key] || ''));
      campos[d.key] = f; grupoId.appendChild(f.el);
    });
    var grupo = h('div', { class: 'form-grupo' }, []);
    L.camposVisiveis(S.defs.campos, v).forEach(function (d) {
      var f = campoForm(d, L.valorInicial(d, v));
      campos[d.key] = f; grupo.appendChild(f.el);
    });
    ligarMotivo(campos.etapa, campos.motivo);
    raiz.appendChild(h('div', { class: 'folha-corpo' }, [
      h('p', { class: 'nota', texto: 'Mudanças valem para os relatórios depois da próxima rodada do Processador (até 10 min). O que foi dito na visita não pode ser deixado em branco: troque por outro valor.' }),
      grupoId, grupo, erro,
    ]));
    var salvar = h('button', { type: 'button', class: 'b-pri', id: 'edit-salvar', texto: 'Salvar alterações' });
    salvar.addEventListener('click', function () {
      var form = {};
      Object.keys(campos).forEach(function (k) { form[k] = campos[k].get(); });
      var alt = L.alteracoes(L.camposVisiveis(S.defs.campos, v), S.defs.ident, v, form);
      if (!Object.keys(alt).length) { toast('Nada foi alterado.'); S.editando = false; renderDetalhe(); return; }
      salvar.disabled = true; salvar.textContent = 'Salvando…';
      api('editar', { id: v.id, alteracoes: alt }).then(function (r) {
        salvar.disabled = false; salvar.textContent = 'Salvar alterações';
        if (!r.ok) {
          if (r.erro === 'codigo') { fecharTopo(); mostrarConfig(r.msg); return; }
          erro.textContent = r.msg || 'Não consegui salvar.'; erro.hidden = false; erro.scrollIntoView({ block: 'nearest' }); return;
        }
        guardarVisitas(r.visitas || []);
        S.editando = false;
        renderTudo(); renderDetalhe(); alterou();
        toast('Salvo. O vendedor é avisado no celular. O BI atualiza em até 10 min.');
      });
    });
    raiz.appendChild(h('div', { class: 'rodape-folha' }, [h('div', { class: 'linha-botoes', style: 'margin-top:0' }, [
      h('button', { type: 'button', class: 'b-sec', texto: 'Cancelar', onclick: function () { S.editando = false; renderDetalhe(); } }), salvar])]));
    raiz.scrollTop = 0;
  }

  /* ---------------- menu e lixeira ---------------- */

  function abrirMenu() {
    var itens = h('div', { class: 'menu-lista' }, [
      h('button', { type: 'button', onclick: function () { abrirLancar({ substitui: true }); } }, ['Lançar visita', h('small', { texto: 'Digitar uma visita em nome de um vendedor, com o PDF do projeto' })]),
      h('button', { type: 'button', onclick: function () { abrirLixeira(true); } }, ['Lixeira', h('small', { texto: S.lixeiraN ? S.lixeiraN + ' visita(s) excluída(s) — dá para restaurar' : 'Nenhuma visita excluída' })]),
      h('button', { type: 'button', onclick: function () { fecharTopo(); mostrarConfig('', true); } }, ['Configurações', h('small', { texto: 'Servidor, código, seu nome e endereço do BI' })]),
      h('button', { type: 'button', onclick: function () { fecharTopo(); atualizarAgora(); } }, ['Atualizar agora']),
    ]);
    abrirCamada(h('div', {}, [
      h('div', { class: 'folha-topo' }, [h('h2', { texto: 'Menu' }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Fechar', texto: '✕', onclick: fecharTopo })]),
      h('div', { class: 'folha-corpo' }, [h('div', { class: 'bloco' }, [itens])]),
    ]));
  }

  function abrirLixeira(substitui) {
    var lista = h('div', { class: 'bloco', id: 'lixeira-lista' }, [h('div', { class: 'carregando', texto: 'Carregando…' })]);
    abrirCamada(h('div', {}, [
      h('div', { class: 'folha-topo' }, [h('h2', { texto: 'Lixeira' }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Fechar', texto: '✕', onclick: fecharTopo })]),
      h('div', { class: 'folha-corpo' }, [h('p', { class: 'nota', texto: 'Visitas excluídas ficam guardadas na aba "Visitas_excluídas" da planilha. Restaurar devolve a visita à lista e aos relatórios (próxima rodada do Processador).' }), lista]),
    ]), { cheia: true, substitui: !!substitui });
    api('lixeira').then(function (r) {
      limpar(lista);
      if (!r.ok) { lista.appendChild(h('div', { class: 'vazio', texto: r.msg || 'Não consegui abrir a lixeira.' })); return; }
      if (!r.itens.length) { lista.appendChild(h('div', { class: 'vazio', texto: 'A lixeira está vazia.' })); return; }
      r.itens.forEach(function (it) {
        var b = h('button', { type: 'button', class: 'b-sec', texto: 'Restaurar', disabled: S.offline });
        b.addEventListener('click', function () {
          b.disabled = true;
          restaurar([it.id]).then(function (ok) { if (ok) { var linha = b.parentNode; if (linha && linha.parentNode) linha.parentNode.removeChild(linha); } else b.disabled = false; });
        });
        lista.appendChild(h('div', { class: 'item-lixeira' }, [
          h('div', { class: 't' }, [nomeCurto(it), h('small', { texto: [it.vendedor, L.quandoCurto(it.quando), 'excluída em ' + L.quandoCurto(it.excluida_em), 'era ' + it.status_antes].filter(Boolean).join(' · ') })]), b]));
      });
    });
  }
  function nomeCurto(it) { return it.cliente || it.fazenda || '(sem identificação)'; }

  /* ---------------- abas ---------------- */

  function irParaAba(aba) {
    mostrarTela(aba);
    if (aba === 'negocios') {
      if (!S.negocios.length || S.negociosVelhos) carregarNegocios(!!S.negocios.length); else renderNegocios();
    }
    if (aba === 'bi') renderBi();
    renderLote(); renderLoteNeg();
  }

  function atualizarAgora() {
    if (S.aba === 'negocios') carregarNegocios(false);
    else carregar(false);
  }

  function urlDoBi() { return (S.cfg && S.cfg.b) || (S.dados && S.dados.bi_url) || ''; }

  function renderBi() {
    var el = limpar($('tela-bi')), url = urlDoBi();
    el.appendChild(h('h2', { texto: 'Painel de gestão (BI)' }));
    if (L.urlHttps(url)) {
      el.appendChild(h('p', { texto: 'Funil, projetos, vendedores, ações e qualidade dos dados. O BI abre em outra aba do navegador e pede o código do BI, que é diferente do código deste app.' }));
      el.appendChild(h('a', { class: 'botao-link', href: url, target: '_blank', rel: 'noopener noreferrer', texto: 'Abrir o BI' }));
    } else {
      el.appendChild(h('p', { texto: 'O endereço do BI ainda não foi informado. O administrador pode gravá-lo no servidor (propriedade BI_URL do script) para valer para todos, ou você pode digitá-lo em ⋮ → Configurações.' }));
    }
  }

  /* ---------------- negócios ---------------- */

  function carregarNegocios(silencioso) {
    if (S.carregandoNeg || !S.cfg) return Promise.resolve();
    S.carregandoNeg = true;
    $('btn-atualizar').disabled = true;
    if (!silencioso) limpar($('neg-lista')).appendChild(h('div', { class: 'carregando', texto: 'Carregando negócios…' }));
    return api('negocios').then(function (r) {
      S.carregandoNeg = false;
      $('btn-atualizar').disabled = false;
      if (!r.ok) {
        if (r.erro === 'codigo' || r.erro === 'sem_codigo') { mostrarConfig(r.msg); return; }
        if (!S.negocios.length) limpar($('neg-lista')).appendChild(h('div', { class: 'vazio', texto: r.msg || 'Não consegui carregar os negócios.' }));
        else toast(r.msg || 'Não consegui atualizar os negócios.', true);
        return;
      }
      S.negocios = r.negocios || [];
      S.negInfo = { total: r.total || 0, truncado: !!r.truncado, etapas: r.etapas || [] };
      S.negociosVelhos = false;
      var existentes = {};
      S.negocios.forEach(function (x) { existentes[x.id] = true; });
      Object.keys(S.selNeg).forEach(function (i) { if (!existentes[i]) delete S.selNeg[i]; });
      renderNegocios();
      renderLoteNeg();
    });
  }

  function renderLoteNeg() {
    var ids = Object.keys(S.selNeg), barra = $('barra-neg');
    barra.hidden = !ids.length || !$('tela-config').hidden || S.aba !== 'negocios';
    $('neg-lote-texto').textContent = ids.length === 1 ? '1 negócio selecionado' : ids.length + ' negócios selecionados';
    $('neg-lote-trocar').disabled = S.offline || S.ocupado;
  }

  function renderNegociosFiltros() {
    var sv = $('neg-vendedor'), se = $('neg-etapa');
    var donos = {};
    S.negocios.forEach(function (n) { if (n.vendedor) donos[n.vendedor] = true; });
    var lista = Object.keys(donos).sort(function (a, b) { return a.localeCompare(b); });
    limpar(sv); sv.appendChild(h('option', { value: '', texto: 'Dono: todos' }));
    lista.forEach(function (n) { sv.appendChild(h('option', { value: n, texto: n })); });
    sv.value = lista.indexOf(S.negFiltro.vendedor) >= 0 ? S.negFiltro.vendedor : '';
    S.negFiltro.vendedor = sv.value;
    limpar(se); se.appendChild(h('option', { value: '', texto: 'Etapa: todas' }));
    L.ordenarEtapas(S.negInfo.etapas, S.defs.etapas).forEach(function (e) { se.appendChild(h('option', { value: e, texto: L.rotuloEtapa(S.defs.campos, e) })); });
    if (S.negocios.some(function (n) { return !n.etapa; })) se.appendChild(h('option', { value: '__sem__', texto: 'Sem etapa' }));
    se.value = Array.prototype.some.call(se.options, function (o) { return o.value === S.negFiltro.etapa; }) ? S.negFiltro.etapa : '';
    S.negFiltro.etapa = se.value;
  }

  function renderNegocios() {
    renderNegociosFiltros();
    var vis = L.filtrarNegocios(S.negocios, S.negFiltro), el = limpar($('neg-lista')), res = limpar($('neg-resumo'));
    res.appendChild(h('span', { texto: (vis.length === 1 ? '1 negócio' : vis.length + ' negócios') + (S.negInfo.truncado ? ' (os ' + S.negocios.length + ' mais recentes de ' + S.negInfo.total + ')' : '') }));
    if (vis.length > 1 && !S.offline) {
      var todos = vis.every(function (x) { return S.selNeg[x.id]; });
      res.appendChild(document.createTextNode(' · '));
      res.appendChild(h('button', {
        type: 'button', class: 'b-sec', id: 'neg-sel-todos', style: 'min-height:32px;padding:0 10px;font-size:.8rem',
        texto: todos ? 'Limpar seleção' : 'Selecionar todos',
        onclick: function () { vis.forEach(function (x) { if (todos) delete S.selNeg[x.id]; else S.selNeg[x.id] = true; }); renderNegocios(); renderLoteNeg(); },
      }));
    }
    if (!vis.length) { el.appendChild(h('div', { class: 'vazio', texto: S.negocios.length ? 'Nenhum negócio com esses filtros.' : 'Nenhum negócio ainda.' })); return; }
    vis.slice(0, S.negLimite).forEach(function (n) { el.appendChild(cartaoNegocio(n)); });
    if (vis.length > S.negLimite) {
      el.appendChild(h('button', { type: 'button', class: 'b-sec mais', texto: 'Mostrar mais (' + (vis.length - S.negLimite) + ' restantes)', onclick: function () { S.negLimite += 100; renderNegocios(); } }));
    }
  }

  function cartaoNegocio(n) {
    var sub = [n.cliente ? n.fazenda : '', n.municipio].filter(Boolean).join(' · ');
    var meta = [h('span', { class: 'selo neutro', texto: L.rotuloEtapa(S.defs.campos, n.etapa) })];
    if (n.vendedor) meta.push(h('span', { texto: n.vendedor }));
    if (n.no_celular === false) meta.push(h('span', { class: 'selo aviso', texto: 'fora do celular' }));
    if (n.probabilidade) meta.push(h('span', { 'aria-label': 'Probabilidade ' + n.probabilidade + ' de 5', texto: L.estrelas(n.probabilidade) }));
    if (n.ultima) meta.push(h('span', { texto: 'visita ' + L.quandoCurto(n.ultima) }));
    var valor = L.textoValorProjeto({ valor_total: n.valor_total, rs_ha: n.rs_ha, area_ha: n.area_ha });
    var prox = n.proxima_acao ? h('div', { class: 'v-prox' }, [h('b', { texto: 'Próxima ação: ' }), n.proxima_acao + (n.proxima_acao_data ? ' (' + L.dataBR(n.proxima_acao_data) + ')' : '')]) : null;
    var corpo = h('div', { class: 'v-corpo', role: 'button', tabindex: '0', 'aria-label': 'Abrir negócio ' + (n.cliente || n.fazenda || n.id) }, [
      h('div', { class: 'v-nome', texto: n.cliente || n.fazenda || '(sem identificação)' }),
      sub ? h('div', { class: 'v-sub', texto: sub }) : null,
      h('div', { class: 'v-meta' }, meta),
      valor ? h('div', { class: 'v-valor', texto: valor }) : null, prox,
    ]);
    var abrir = function () { abrirNegocio(n.id); };
    corpo.addEventListener('click', abrir);
    corpo.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); abrir(); } });
    var cx = h('input', { type: 'checkbox', checked: !!S.selNeg[n.id], 'aria-label': 'Selecionar ' + (n.cliente || n.fazenda || n.id), disabled: S.offline });
    var c = h('article', { class: 'neg' + (S.selNeg[n.id] ? ' marcada' : ''), 'data-id': n.id }, [h('div', { class: 'v-topo' }, [h('label', { class: 'v-sel' }, [cx]), corpo])]);
    cx.addEventListener('change', function () {
      if (cx.checked) S.selNeg[n.id] = true; else delete S.selNeg[n.id];
      c.classList.toggle('marcada', cx.checked); renderLoteNeg();
      var b = $('neg-sel-todos');
      if (b) { var vv = L.filtrarNegocios(S.negocios, S.negFiltro); b.textContent = vv.every(function (x) { return S.selNeg[x.id]; }) ? 'Limpar seleção' : 'Selecionar todos'; }
    });
    return c;
  }

  /* ---------------- ficha do negócio ---------------- */

  /** Da visita aberta para o negócio dela. A ficha por baixo (se houver) é do mesmo negócio: basta fechar a visita. */
  function verNegocioDaVisita(id) {
    if (S.fichaId) { fecharTopo(); return; }
    abrirNegocio(id, true);
  }

  function abrirNegocio(id, substitui) {
    if (!id) return;
    S.fichaId = id; S.ficha = null;
    abrirCamada(h('div', { id: 'ficha' }, []), { cheia: true, substitui: !!substitui, aoFechar: function () { S.fichaId = null; S.ficha = null; } });
    recarregarFicha();
  }

  function recarregarFicha() {
    var raiz = $('ficha');
    if (!raiz || !S.fichaId) return Promise.resolve();
    var id = S.fichaId;
    if (!S.ficha) { limpar(raiz); raiz.appendChild(h('div', { class: 'carregando', texto: 'Carregando o negócio…' })); }
    return api('negocio', { id: id }).then(function (r) {
      if (S.fichaId !== id || !$('ficha')) return;
      if (!r.ok) {
        if (r.erro === 'codigo') { mostrarConfig(r.msg); return; }
        if (S.ficha) { toast(r.msg || 'Não consegui atualizar a ficha.', true); return; }
        limpar($('ficha')).appendChild(h('div', { class: 'vazio', texto: r.msg || 'Não consegui abrir o negócio.' }));
        $('ficha').appendChild(h('div', { class: 'rodape-folha' }, [h('button', { type: 'button', class: 'b-sec', texto: 'Fechar', onclick: fecharTopo })]));
        return;
      }
      S.ficha = r;
      guardarVisitas(r.visitas || []);
      renderFicha();
    });
  }

  function renderFicha() {
    var raiz = $('ficha'), r = S.ficha;
    if (!raiz || !r) return;
    var n = r.negocio, off = S.offline || S.ocupado, c = n.campos || {};
    limpar(raiz);
    raiz.appendChild(h('div', { class: 'folha-topo' }, [h('h2', { texto: n.cliente || n.fazenda || '(sem identificação)' }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Fechar', texto: '✕', onclick: fecharTopo })]));
    var corpo = h('div', { class: 'folha-corpo' }, []);
    var env = S.ajustesEnviados[n.id];
    if (env && Date.now() - env < 20 * 60000) corpo.appendChild(h('div', { class: 'aviso-bloco', texto: 'Você enviou uma alteração às ' + horaDe(env) + '. Ela aparece aqui quando o Processador rodar (até 10 min).' }));
    if (n.importado) corpo.appendChild(h('div', { class: 'aviso-bloco', texto: 'Negócio importado do 3C. Dá para editá-lo por "Editar negócio"; a próxima atualização pelo 3C não sobrescreve o que foi alterado depois da última importação.' }));
    else if (!n.consolidado) corpo.appendChild(h('div', { class: 'aviso-bloco', texto: 'Este negócio ainda não entrou nos relatórios: só tem visita pendente. Libere a visita para ele ser consolidado.' }));
    var tel = L.telefoneLink(n.telefone);
    corpo.appendChild(h('div', { class: 'bloco' }, [
      h('h3', { texto: 'Negócio' }), par('Cliente', n.cliente), par('Fazenda', n.fazenda), par('Município', n.municipio),
      par('Telefone', tel ? h('a', { href: tel, texto: n.telefone }) : n.telefone),
      par('Dono (carteira)', (n.dono || n.vendedor) ? (n.dono || n.vendedor) + (n.no_celular === true ? ' · no celular' : n.no_celular === false ? ' · fora do celular' : '') : ''),
      par('Etapa', c.etapa ? L.rotuloEtapa(S.defs.campos, c.etapa) : ''), par('Visitas', n.n_visitas ? String(n.n_visitas) : ''),
      par('Primeira / última', [L.quandoCurto(n.primeira), L.quandoCurto(n.ultima)].filter(Boolean).join(' → ')), par('Código', n.id),
      n.gps ? par('Local', link('Ver no mapa' + (n.gps.prec ? ' (±' + Math.round(n.gps.prec) + ' m)' : ''), L.mapaUrl(n.gps))) : null,
    ]));
    var bp = blocoProjeto(n.projeto);
    if (bp) corpo.appendChild(bp);
    var areaN = n.projeto && L.ehNum(n.projeto.area_ha) ? Number(n.projeto.area_ha) : null;
    var linhas = S.defs.campos.map(function (d) { return par(d.rotulo, L.textoCampoHa(d, c[d.key], areaN)); }).filter(Boolean);
    if (linhas.length) corpo.appendChild(h('div', { class: 'bloco' }, [h('h3', { texto: 'Situação atual do negócio' })].concat(linhas)));

    var itens = (r.visitas || []).map(function (v) {
      var botao = h('button', { type: 'button', class: 'item-visita' }, [
        h('div', { class: 't' }, [h('span', { class: 'selo ' + v.status, texto: v.status }), h('span', { texto: L.quandoCurto(v.quando) }), h('span', { texto: v.vendedor }),
          v.lancamento && v.lancamento !== 'Campo' ? h('span', { class: 'selo neutro', texto: v.lancamento }) : null]),
        v.ajuste ? h('div', { class: 'd', texto: 'Alterou: ' + (Object.keys(v.campos || {}).map(function (k) { var d = S.defs.campos.filter(function (x) { return x.key === k; })[0]; return d ? d.rotulo : k; }).join(', ') || 'identificação') })
          : v.atualizacao_3c ? h('div', { class: 'd', texto: 'Atualização vinda da planilha do 3C' })
          : v.campos && v.campos.assunto ? h('div', { class: 'd', texto: v.campos.assunto }) : (v.pdf_nome ? h('div', { class: 'd', texto: 'PDF: ' + v.pdf_nome }) : null),
      ]);
      botao.addEventListener('click', function () { abrirDetalhe(v.id); });
      return botao;
    });
    corpo.appendChild(h('div', { class: 'bloco largo' }, [h('h3', { texto: 'Visitas' + (r.mais_visitas ? ' (as ' + r.visitas.length + ' mais recentes)' : '') })].concat(itens.length ? itens : [h('div', { class: 'nota', texto: 'Nenhuma visita.' })])));
    if (r.historico && r.historico.length) {
      corpo.appendChild(h('div', { class: 'bloco largo' }, [h('h3', { texto: 'Histórico' })].concat(r.historico.map(function (x) {
        return h('div', { class: 'hist-item' }, [h('small', { texto: [x.quando, x.tipo, x.vendedor].filter(Boolean).join(' · ') }), x.texto]);
      }))));
    }
    raiz.appendChild(corpo);
    raiz.appendChild(h('div', { class: 'rodape-folha' }, [
      h('div', { class: 'linha-botoes', style: 'margin-top:4px' }, [
        h('button', { type: 'button', class: 'b-pri', texto: 'Lançar visita', disabled: off, onclick: function () { abrirLancar({ negocio: n.id, vendedor: n.dono || n.vendedor }); } }),
        h('button', { type: 'button', class: 'b-sec', texto: 'Anexar PDF do projeto', disabled: off, onclick: function () { abrirLancar({ negocio: n.id, vendedor: n.dono || n.vendedor, pdf: true }); } }),
      ]),
      h('div', { class: 'linha-botoes', style: 'margin-top:0' }, [
        h('button', { type: 'button', class: 'b-sec', texto: 'Editar negócio', disabled: off || !n.consolidado, onclick: function () { abrirEditarNegocio(n); } }),
        h('button', { type: 'button', class: 'b-sec', texto: 'Passar para outro vendedor', disabled: off || !n.consolidado, onclick: function () { abrirTrocarVendedor([n.id]); } }),
      ]),
    ]));
  }

  function horaDe(ms) { var d = new Date(ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }

  /** Aviso com um botão "Entendi" (usado para o resultado de ações com ressalvas). */
  function informar(titulo, linhas, substitui) {
    var corpo = h('div', { class: 'folha-corpo' }, [
      h('div', { class: 'bloco' }, [h('h3', { texto: titulo })].concat(linhas.map(function (l) { return h('p', { texto: l, style: 'margin:6px 0 0;color:var(--txt);font-size:.95rem' }); }))),
      h('div', { class: 'linha-botoes', style: 'margin-top:0' }, [h('button', { type: 'button', class: 'b-pri', texto: 'Entendi', onclick: function () { fecharTopo(); } })]),
    ]);
    abrirCamada(corpo, { alta: true, substitui: !!substitui });
  }

  /* ---------------- editar o negócio inteiro ---------------- */

  var GRUPOS_NEGOCIO = [
    ['Funil', ['etapa', 'motivo', 'probabilidade', 'previsao_compra', 'valor_apresentado', 'valor_fechado', 'captacao', 'origem']],
    ['Próximos passos', ['proxima_acao', 'proxima_acao_data', 'previsao_contato', 'data_visita_prevista', 'responsavel']],
    ['Concorrência e pagamento', ['concorrente', 'concorrente_nome', 'concorrente_valor', 'pagamento_tipo', 'pagamento_detalhe']],
    ['Projeto', ['tipo_sistema', 'segmentacao', 'data_entrega_prevista', 'requisitos', 'energia_eletrica', 'implantacao', 'participantes']],
  ];

  /** Edição total do negócio: vale como um lançamento do escritório (liberado na hora); só o que mudou é enviado. */
  function abrirEditarNegocio(n) {
    if (S.offline) { toast('Sem conexão: não dá para editar agora.', true); return; }
    var registroId = novoRegistroId();
    var area = n.projeto && L.ehNum(n.projeto.area_ha) ? Number(n.projeto.area_ha) : null;
    var fi = {}, fc = {};
    var grupoIdent = h('div', { class: 'form-grupo' }, [h('h3', { style: 'margin:12px 0 0;font-size:.78rem;text-transform:uppercase;letter-spacing:.6px;color:var(--txt2)', texto: 'Identificação' })]);
    S.defs.ident.forEach(function (d) {
      var f = campoForm({ key: d.key, tipo: 'texto', rotulo: d.rotulo }, String(n[d.key] || ''));
      fi[d.key] = f; grupoIdent.appendChild(f.el);
    });
    // Situação em Projetos e "o que foi tratado na visita" não são editáveis aqui; os campos antigos (estimativas) só aparecem se já têm valor.
    var defs = L.camposVisiveis(S.defs.campos, n).filter(function (d) { return !d.leitura && d.key !== 'assunto'; }).map(function (d) { return d.key === 'etapa' ? Object.assign({}, d, { obrigatorio: true }) : d; });
    defs.forEach(function (d) { fc[d.key] = campoForm(d, L.valorInicial(d, n), { area: area }); });
    ligarMotivo(fc.etapa, fc.motivo);
    var iniEtapa = (n.campos || {}).etapa || '';
    var notaProjetos = h('p', { class: 'nota', hidden: true, texto: 'Passar o negócio para "Projetos" cria um pedido ao setor de Projetos (situação "Aguardando Projetos").' });
    if (fc.etapa && fc.etapa.entrada) {
      var mostraNota = function () { notaProjetos.hidden = !(fc.etapa.entrada.value === 'Projetos' && iniEtapa !== 'Projetos'); };
      fc.etapa.entrada.addEventListener('change', mostraNota);
    }
    var usados = {};
    var grupos = [grupoIdent];
    GRUPOS_NEGOCIO.forEach(function (g) {
      var caixa = h('div', { class: 'form-grupo' }, [h('h3', { style: 'margin:12px 0 0;font-size:.78rem;text-transform:uppercase;letter-spacing:.6px;color:var(--txt2)', texto: g[0] })]);
      g[1].forEach(function (k) {
        if (!fc[k]) return;
        caixa.appendChild(fc[k].el); usados[k] = true;
        if (k === 'etapa') {
          caixa.appendChild(notaProjetos);
          var sub = (n.campos || {}).substatus;
          if (sub) caixa.appendChild(h('p', { class: 'nota', texto: 'Situação em Projetos: ' + sub + ' (definida pelo funil, não se edita aqui).' }));
        }
      });
      grupos.push(caixa);
    });
    var outros = h('div', { class: 'form-grupo' }, [h('h3', { style: 'margin:12px 0 0;font-size:.78rem;text-transform:uppercase;letter-spacing:.6px;color:var(--txt2)', texto: 'Outros' })]);
    var temOutros = false;
    defs.forEach(function (d) { if (!usados[d.key]) { outros.appendChild(fc[d.key].el); temOutros = true; } });
    if (temOutros) grupos.push(outros);

    var erro = h('div', { class: 'erro-form', hidden: true });
    var salvar = h('button', { type: 'button', class: 'b-pri', texto: 'Salvar alterações' });
    salvar.addEventListener('click', function () {
      var formI = {}, formC = {};
      Object.keys(fi).forEach(function (k) { formI[k] = fi[k].get(); });
      Object.keys(fc).forEach(function (k) { formC[k] = fc[k].get(); });
      var alt = L.alteracoesNegocio(defs, S.defs.ident, Object.assign({}, n, { campos: n.campos || {} }), Object.assign({}, formI, formC));
      var falha = L.erroEdicaoNegocio(alt, n, defs, S.defs.motivos_por_etapa);
      if (falha) { erro.textContent = falha; erro.hidden = false; erro.scrollIntoView({ block: 'nearest' }); return; }
      if (!Object.keys(alt.ident).length && !Object.keys(alt.campos).length) { toast('Nada foi alterado.'); fecharTopo(); return; }
      erro.hidden = true;
      salvar.disabled = true; salvar.textContent = 'Enviando…';
      api('ajustar_negocio', { negocio: n.id, ident: alt.ident, campos: alt.campos, registro_id: registroId }, 90000).then(function (r) {
        salvar.disabled = false; salvar.textContent = 'Salvar alterações';
        if (!r.ok) {
          if (r.erro === 'codigo') { fecharTopo(); mostrarConfig(r.msg); return; }
          erro.textContent = (r.msg || 'Não consegui salvar.') + (r.erro === 'rede' ? ' Pode tentar de novo: a mesma alteração não duplica.' : ''); erro.hidden = false; erro.scrollIntoView({ block: 'nearest' }); return;
        }
        if (!r.alterados && !r.repetido) { toast(r.msg || 'Nada mudou: os valores já eram esses.'); fecharTopo(); return; }
        S.ajustesEnviados[n.id] = Date.now();
        fecharTopo();
        toast('Alteração enviada.' + (r.pedido_projetos ? ' A etapa Projetos criou o pedido ao setor de Projetos.' : '') + ' O vendedor é avisado; ela aparece aqui e no BI em até 10 min.');
        alterou();
      });
    });
    var corpo = h('div', { class: 'folha-corpo' }, [
      h('p', { class: 'nota', texto: 'Só o que você mudar é enviado, como um lançamento do escritório (entra liberado). O vendedor dono é avisado. Para apagar um valor, deixe o campo em branco; a identificação e a etapa não podem ficar em branco.' }),
    ].concat(grupos, [erro]));
    ['input', 'change'].forEach(function (ev) { corpo.addEventListener(ev, function () { erro.hidden = true; }, true); });
    abrirCamada(h('div', {}, [
      h('div', { class: 'folha-topo' }, [h('h2', { texto: 'Editar · ' + (n.cliente || n.fazenda || '(sem identificação)') }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Fechar', texto: '✕', onclick: fecharTopo })]),
      corpo,
      h('div', { class: 'rodape-folha' }, [h('div', { class: 'linha-botoes', style: 'margin-top:0' }, [h('button', { type: 'button', class: 'b-sec', texto: 'Cancelar', onclick: fecharTopo }), salvar])]),
    ]), { cheia: true, alta: true });
  }

  /* ---------------- passar o negócio para outro vendedor (um ou vários) ---------------- */

  function negocioPorId(id) {
    var x = S.negocios.filter(function (q) { return q.id === id; })[0];
    if (x) return x;
    return S.ficha && S.ficha.negocio && S.ficha.negocio.id === id ? S.ficha.negocio : null;
  }

  function abrirTrocarVendedor(ids) {
    if (S.offline) { toast('Sem conexão: não dá para trocar agora.', true); return; }
    if (!ids.length) return;
    var unico = ids.length === 1, info = unico ? negocioPorId(ids[0]) : null;
    var donoAtual = unico && info ? (info.dono || info.vendedor || '') : '';
    var destinos = L.destinosTroca(S.dados && S.dados.equipe, donoAtual);
    var contagem = {};
    ids.forEach(function (i) { var x = negocioPorId(i); var d = x ? (x.dono || x.vendedor || '(sem dono)') : '(não carregado)'; contagem[d] = (contagem[d] || 0) + 1; });
    var resumo = unico
      ? [info ? (info.cliente || info.fazenda || info.id) : ids[0], 'Hoje com: ' + (donoAtual || '—')]
      : [ids.length + ' negócios selecionados', 'Hoje com: ' + Object.keys(contagem).sort().map(function (d) { return d + ' (' + contagem[d] + ')'; }).join(', ')];
    var sel = h('select', { id: 'tv-vendedor' }, [h('option', { value: '', texto: '— escolha o novo vendedor —' })].concat(destinos.map(function (e) { return h('option', { value: e.nome, texto: e.nome + (e.acesso ? '' : ' (sem código de acesso ainda)') }); })));
    var cel = h('input', { type: 'checkbox', id: 'tv-celular', checked: true });
    var erro = h('div', { class: 'erro-form', hidden: true });
    var ok = h('button', { type: 'button', class: 'b-pri', texto: 'Passar o negócio', disabled: true });
    if (!unico) ok.textContent = 'Passar os ' + ids.length + ' negócios';
    sel.addEventListener('change', function () { ok.disabled = !sel.value; erro.hidden = true; });
    ok.addEventListener('click', function () {
      var para = sel.value;
      if (!para) return;
      ok.disabled = true; ok.textContent = 'Passando…'; erro.hidden = true;
      var total = null, falha = null;
      var cadeia = Promise.resolve();
      L.dividir(ids, MAX_LOTE).forEach(function (lote) {
        cadeia = cadeia.then(function () {
          if (falha) return;
          var pedido = { negocios: lote, para: para };
          if (!cel.checked) pedido.celular = false;
          return api('trocar_vendedor', pedido, 90000).then(function (r) { if (!r.ok) falha = r; else total = L.somarTroca(total, r); });
        });
      });
      cadeia.then(function () {
        ok.disabled = false; ok.textContent = unico ? 'Passar o negócio' : 'Passar os ' + ids.length + ' negócios';
        if (falha && falha.erro === 'codigo') { fecharTopo(); mostrarConfig(falha.msg); return; }
        if (falha && !total) { erro.textContent = (falha.msg || 'Não consegui trocar.') + (falha.erro === 'rede' ? ' Pode tentar de novo.' : ''); erro.hidden = false; return; }
        var feitos = total ? total.trocados : [];
        feitos.forEach(function (i) { delete S.selNeg[i]; });
        S.negociosVelhos = true;
        var res = L.resumoTroca(total || { trocados: [] }, para);
        if (falha) { res.tom = 'aviso'; res.linhas.push('O restante não foi enviado: ' + (falha.msg || 'falha ao falar com o servidor') + '. Tente de novo.'); }
        if (res.tom === 'ok' && !falha) { fecharTopo(); toast(res.titulo + ' O celular dele recebe em até 15 min.'); }
        else informar(res.titulo, res.linhas, true);
        if (S.fichaId) recarregarFicha();
        renderNegocios(); renderLoteNeg();
        carregarNegocios(true);
      });
    });
    var corpo = h('div', { class: 'folha-corpo' }, [
      h('div', { class: 'bloco largo' }, [h('h3', { texto: resumo[0] }), h('div', { class: 'nota', texto: resumo[1] })]),
      h('div', { class: 'bloco largo' }, [
        h('label', { class: 'campo' }, [h('span', {}, ['Novo vendedor ', h('span', { class: 'obrig', texto: '*' })]), sel]),
        h('label', { class: 'multi', style: 'display:flex;gap:8px;align-items:center;margin-top:12px' }, [cel, 'Enviar ao celular do novo vendedor']),
        h('p', { class: 'nota', texto: 'O negócio sai do celular do dono atual e entra no do novo em até 10 min (o celular busca a cada 5 min). Os dois são avisados no app. As visitas antigas continuam no nome de quem as fez.' }),
      ]),
      erro,
    ]);
    abrirCamada(h('div', {}, [
      h('div', { class: 'folha-topo' }, [h('h2', { texto: 'Passar para outro vendedor' }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Fechar', texto: '✕', onclick: fecharTopo })]),
      corpo,
      h('div', { class: 'rodape-folha' }, [h('div', { class: 'linha-botoes', style: 'margin-top:0' }, [h('button', { type: 'button', class: 'b-sec', texto: 'Cancelar', onclick: fecharTopo }), ok])]),
    ]), { cheia: true, alta: true });
  }

  /* ---------------- lançar visita (e/ou anexar o PDF do projeto) ---------------- */

  var GRUPOS_LANCAR = [
    ['A visita', ['assunto', 'etapa', 'motivo', 'probabilidade', 'previsao_compra', 'valor_apresentado', 'valor_fechado', 'proxima_acao', 'proxima_acao_data']],
    ['Concorrência e pagamento', ['concorrente', 'concorrente_nome', 'concorrente_valor', 'pagamento_tipo', 'pagamento_detalhe']],
  ];

  function lerBase64(arquivo) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { var t = String(fr.result || ''); var i = t.indexOf(','); resolve(i >= 0 ? t.slice(i + 1) : ''); };
      fr.onerror = function () { reject(new Error('Não consegui ler o arquivo.')); };
      fr.readAsDataURL(arquivo);
    });
  }

  function novoRegistroId() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* sem uuid */ }
    return (Date.now().toString(16) + '-' + Math.random().toString(16).slice(2, 14) + '-' + Math.random().toString(16).slice(2, 10)).replace(/[^a-z0-9-]/g, '0');
  }

  /** opts: { negocio (id fixo), vendedor (sugerido), pdf (true = abre pedindo o PDF), substitui } */
  function abrirLancar(opts) {
    opts = opts || {};
    if (S.offline) { toast('Sem conexão: não dá para lançar agora.', true); return; }
    var registroId = novoRegistroId();
    var st = { negocio: opts.negocio || 'NOVO', pdf: null, lendo: false };
    var vendedores = (S.dados && S.dados.vendedores) || [];
    var fixo = !!opts.negocio;
    var info = fixo ? (S.negocios.filter(function (x) { return x.id === opts.negocio; })[0] || (S.ficha && S.ficha.negocio && S.ficha.negocio.id === opts.negocio ? S.ficha.negocio : null)) : null;

    var selVend = h('select', { id: 'lc-vendedor' }, [h('option', { value: '', texto: '— escolha o vendedor —' })].concat(vendedores.map(function (n) { return h('option', { value: n, texto: n }); })));
    selVend.value = vendedores.indexOf(opts.vendedor) >= 0 ? opts.vendedor : '';
    var inData = h('input', { type: 'date', id: 'lc-data', value: L.hojeISO(), max: L.hojeISO() });
    var inHora = h('input', { type: 'time', id: 'lc-hora' });
    var inCli = h('input', { type: 'text', id: 'lc-cliente', maxlength: '120', autocomplete: 'off' });
    var inFaz = h('input', { type: 'text', id: 'lc-fazenda', maxlength: '120', autocomplete: 'off' });
    var inMun = h('input', { type: 'text', id: 'lc-municipio', maxlength: '120', autocomplete: 'off' });
    var inTel = h('input', { type: 'text', id: 'lc-telefone', maxlength: '40', inputmode: 'tel', autocomplete: 'off', value: info ? info.telefone || '' : '' });
    var erro = h('div', { class: 'erro-form', id: 'lc-erro', hidden: true });

    // --- negócio: fixo (vindo da ficha) ou escolhido numa lista com busca ---
    var blocoNeg = h('div', { class: 'bloco largo' }, [h('h3', { texto: 'Negócio' })]);
    var blocoIdent = h('div', { class: 'bloco largo' }, []);
    var selNeg = null;
    function atualizarIdent() {
      var novo = st.negocio === 'NOVO';
      limpar(blocoIdent);
      blocoIdent.appendChild(h('h3', { texto: novo ? 'Cliente novo' : 'Contato' }));
      if (novo) {
        blocoIdent.appendChild(h('label', { class: 'campo' }, [h('span', {}, ['Cliente ', h('span', { class: 'obrig', texto: '*' })]), inCli]));
        blocoIdent.appendChild(h('label', { class: 'campo' }, ['Fazenda', inFaz]));
        blocoIdent.appendChild(h('label', { class: 'campo' }, ['Município', inMun]));
      }
      blocoIdent.appendChild(h('label', { class: 'campo' }, [novo ? 'Telefone (opcional)' : 'Telefone (só altere para corrigir)', inTel]));
    }
    function nomeNeg(n) { return n ? [n.cliente, n.fazenda].filter(Boolean).join(' — ') || n.id : opts.negocio; }
    if (fixo) {
      blocoNeg.appendChild(h('div', { class: 'par' }, [h('span', { class: 'k', texto: 'Lançar em' }), h('span', { class: 'v', texto: nomeNeg(info) })]));
    } else {
      var busca = h('input', { type: 'search', placeholder: 'Buscar negócio existente…', autocomplete: 'off', 'aria-label': 'Buscar negócio' });
      selNeg = h('select', { id: 'lc-negocio' }, []);
      var preencher = function () {
        var atual = selNeg.value || st.negocio || 'NOVO';
        limpar(selNeg);
        selNeg.appendChild(h('option', { value: 'NOVO', texto: '➕ Novo negócio (cliente novo)' }));
        L.filtrarNegocios(S.negocios, { busca: busca.value }).slice(0, 200).forEach(function (n) { selNeg.appendChild(h('option', { value: n.id, texto: n.rotulo || nomeNeg(n) })); });
        selNeg.value = Array.prototype.some.call(selNeg.options, function (o) { return o.value === atual; }) ? atual : 'NOVO';
        mudou();
      };
      var mudou = function () {
        var antes = st.negocio;
        st.negocio = selNeg.value || 'NOVO';
        if (antes !== st.negocio) {
          var n = S.negocios.filter(function (x) { return x.id === st.negocio; })[0];
          inTel.value = n ? n.telefone || '' : '';
          if (n && !selVend.value && vendedores.indexOf(n.vendedor) >= 0) selVend.value = n.vendedor;
          atualizarIdent();
          Object.keys(fs).forEach(function (k) { if (fs[k].refresh) fs[k].refresh(); });
        }
      };
      selNeg.addEventListener('change', mudou);
      var tb = null;
      busca.addEventListener('input', function () { clearTimeout(tb); tb = setTimeout(preencher, 150); });
      blocoNeg.appendChild(busca); blocoNeg.appendChild(selNeg);
      if (!S.negocios.length) carregarNegocios(true).then(preencher);
      preencher();
    }
    atualizarIdent();

    // --- campos da visita (só o que for tocado vai; o resto o negócio mantém) ---
    var defs = S.defs.campos.filter(function (d) { return !d.legado && !d.leitura; });
    var fs = {};
    var areaAtual = function () {
      var x = negocioPorId(st.negocio) || info;
      if (!x) return null;
      var a = x.area_ha !== undefined ? x.area_ha : (x.projeto ? x.projeto.area_ha : null);
      return L.ehNum(a) ? Number(a) : null;
    };
    defs.forEach(function (d) {
      var dd = d.key === 'assunto' ? Object.assign({}, d, { rotulo: d.rotulo + ' *' }) : d;
      fs[d.key] = campoForm(dd, d.tipo === 'multi' ? [] : '', { area: areaAtual });
    });
    ligarMotivo(fs.etapa, fs.motivo);
    var usados = {};
    var grupos = GRUPOS_LANCAR.map(function (g) {
      var caixa = h('div', { class: 'form-grupo' }, [h('h3', { style: 'margin:12px 0 0;font-size:.78rem;text-transform:uppercase;letter-spacing:.6px;color:var(--txt2)', texto: g[0] })]);
      g[1].forEach(function (k) { if (fs[k]) { caixa.appendChild(fs[k].el); usados[k] = true; } });
      return caixa;
    });
    var outros = h('div', { class: 'form-grupo' }, [h('h3', { style: 'margin:12px 0 0;font-size:.78rem;text-transform:uppercase;letter-spacing:.6px;color:var(--txt2)', texto: 'Outros' })]);
    defs.forEach(function (d) { if (!usados[d.key]) outros.appendChild(fs[d.key].el); });
    grupos.push(outros);

    // --- PDF ---
    var inPdf = h('input', { type: 'file', id: 'lc-pdf', accept: 'application/pdf,.pdf' });
    var escolhido = h('div', { class: 'pdf-escolhido', hidden: true });
    inPdf.addEventListener('change', function () {
      st.pdf = null; escolhido.hidden = true; erro.hidden = true;
      var f = inPdf.files && inPdf.files[0];
      if (!f) return;
      if (f.size > 12 * 1024 * 1024) { erro.textContent = 'PDF grande demais (máximo 12 MB).'; erro.hidden = false; inPdf.value = ''; return; }
      st.lendo = true;
      lerBase64(f).then(function (b64) {
        st.lendo = false;
        if (b64.indexOf('JVBER') !== 0) { erro.textContent = 'O arquivo escolhido não é um PDF.'; erro.hidden = false; inPdf.value = ''; return; }
        st.pdf = { nome: f.name, b64: b64 };
        escolhido.textContent = 'PDF escolhido: ' + f.name + ' (' + L.fmtNum(f.size / 1024 / 1024, 1) + ' MB)';
        escolhido.hidden = false;
      }, function (e) { st.lendo = false; erro.textContent = e.message; erro.hidden = false; inPdf.value = ''; });
    });
    var blocoPdf = h('div', { class: 'bloco largo' }, [h('h3', { texto: 'PDF do projeto (valor, R$/ha, área e pivôs são lidos dele)' }), inPdf, escolhido,
      h('p', { class: 'nota', texto: 'Use o nome padrão: Cliente - Fazenda - vNN - data. Sem PDF, escreva ao menos o que foi tratado na visita.' })]);

    var salvar = h('button', { type: 'button', class: 'b-pri', id: 'lc-salvar', texto: 'Lançar visita' });
    salvar.addEventListener('click', function () {
      if (st.lendo) { erro.textContent = 'Aguarde o PDF terminar de carregar.'; erro.hidden = false; return; }
      var form = { vendedor: selVend.value, negocio: st.negocio, data: inData.value, hora: inHora.value,
        ident: { cliente: inCli.value, fazenda: inFaz.value, municipio: inMun.value, telefone: inTel.value }, campos: {}, pdf: st.pdf };
      Object.keys(fs).forEach(function (k) { form.campos[k] = fs[k].get(); });
      var falha = L.erroLancamento(form, S.defs.motivos_por_etapa, L.hojeISO(), S.defs.campos);
      if (falha) { erro.textContent = falha; erro.hidden = false; erro.scrollIntoView({ block: 'nearest' }); return; }
      erro.hidden = true;
      salvar.disabled = true; salvar.textContent = st.pdf ? 'Enviando o PDF…' : 'Lançando…';
      api('lancar', L.pedidoLancamento(form, registroId), 180000).then(function (r) {
        salvar.disabled = false; salvar.textContent = 'Lançar visita';
        if (!r.ok) {
          if (r.erro === 'codigo') { fecharTopo(); mostrarConfig(r.msg); return; }
          erro.textContent = (r.msg || 'Não consegui lançar.') + (r.erro === 'rede' ? ' Pode tentar de novo: o mesmo lançamento não duplica.' : ''); erro.hidden = false; erro.scrollIntoView({ block: 'nearest' }); return;
        }
        fecharTopo();
        toast(r.repetido ? 'Este lançamento já tinha sido recebido.' : 'Lançado. Entra liberado no CRM em até 10 minutos.');
        alterou(); carregar(true);
      });
    });

    var corpo = h('div', { class: 'folha-corpo' }, [
      h('div', { class: 'bloco largo' }, [h('h3', { texto: 'Quem e quando' }),
        h('label', { class: 'campo' }, [h('span', {}, ['Em nome do vendedor ', h('span', { class: 'obrig', texto: '*' })]), selVend]),
        h('label', { class: 'campo' }, [h('span', {}, ['Data da visita ', h('span', { class: 'obrig', texto: '*' })]), inData]),
        h('label', { class: 'campo' }, ['Hora (opcional)', inHora])]),
      blocoNeg, blocoIdent,
    ].concat(grupos, [blocoPdf, erro]));
    // o aviso de erro some assim que o usuário mexe em qualquer campo (fase de captura: não apaga o erro do PDF, que é posto depois)
    ['input', 'change'].forEach(function (ev) { corpo.addEventListener(ev, function () { erro.hidden = true; }, true); });
    abrirCamada(h('div', {}, [
      h('div', { class: 'folha-topo' }, [h('h2', { texto: opts.pdf ? 'Anexar PDF do projeto' : 'Lançar visita' }), h('button', { type: 'button', class: 'icone', style: 'color:var(--txt)', 'aria-label': 'Fechar', texto: '✕', onclick: fecharTopo })]),
      h('p', { class: 'nota', style: 'padding:6px 16px 0', texto: 'A visita nasce liberada, sem GPS, na data informada, e o vendedor é avisado no celular. Deixe em branco o que não mudou: o negócio mantém o valor atual.' }),
      corpo,
      h('div', { class: 'rodape-folha' }, [h('div', { class: 'linha-botoes', style: 'margin-top:4px' }, [h('button', { type: 'button', class: 'b-sec', texto: 'Cancelar', onclick: fecharTopo }), salvar])]),
    ]), { cheia: true, alta: !opts.substitui, substitui: !!opts.substitui });
    if (opts.pdf) setTimeout(function () { try { inPdf.focus(); } catch (e) { /* sem foco */ } }, 50);
  }

  /* ---------------- eventos e partida ---------------- */

  function ligarEventos() {
    $('btn-atualizar').addEventListener('click', atualizarAgora);
    $('btn-menu').addEventListener('click', abrirMenu);
    $('btn-lancar').addEventListener('click', function () { abrirLancar(); });
    $('abas').addEventListener('click', function (ev) {
      var b = ev.target && ev.target.closest ? ev.target.closest('button[data-aba]') : null;
      if (b) irParaAba(b.getAttribute('data-aba'));
    });
    var tn = null;
    $('neg-busca').addEventListener('input', function () { clearTimeout(tn); tn = setTimeout(function () { S.negFiltro.busca = $('neg-busca').value; S.negLimite = 100; renderNegocios(); }, 150); });
    $('neg-vendedor').addEventListener('change', function () { S.negFiltro.vendedor = $('neg-vendedor').value; S.negLimite = 100; renderNegocios(); });
    $('neg-etapa').addEventListener('change', function () { S.negFiltro.etapa = $('neg-etapa').value; S.negLimite = 100; renderNegocios(); });
    var tb = null;
    $('busca').addEventListener('input', function () { clearTimeout(tb); tb = setTimeout(function () { S.filtro.busca = $('busca').value; renderLista(); }, 150); });
    $('filtro-vendedor').addEventListener('change', function () { S.filtro.vendedor = $('filtro-vendedor').value; renderLista(); });
    var lote = function (status) {
      return function () {
        var ids = Object.keys(S.sel);
        if (!ids.length) return;
        confirmar(status === 'Liberada' ? 'Liberar visitas' : 'Rejeitar visitas', (status === 'Liberada' ? 'Liberar ' : 'Rejeitar ') + (ids.length === 1 ? '1 visita selecionada?' : ids.length + ' visitas selecionadas?'), status === 'Liberada' ? 'Liberar' : 'Rejeitar', false)
          .then(function (ok) { if (ok) aplicarStatus(ids, status); });
      };
    };
    $('lote-liberar').addEventListener('click', lote('Liberada'));
    $('lote-rejeitar').addEventListener('click', lote('Rejeitada'));
    $('lote-excluir').addEventListener('click', function () {
      var ids = Object.keys(S.sel);
      if (!ids.length) return;
      confirmar('Excluir visitas', 'Excluir ' + (ids.length === 1 ? '1 visita' : ids.length + ' visitas') + '? Saem da lista e dos relatórios, ficam na lixeira e podem ser restauradas.', 'Excluir', true).then(function (ok) { if (ok) excluirVisitas(ids); });
    });
    $('lote-limpar').addEventListener('click', function () { S.sel = {}; renderLista(); renderLote(); });
    $('neg-lote-trocar').addEventListener('click', function () { var ids = Object.keys(S.selNeg); if (ids.length) abrirTrocarVendedor(ids); });
    $('neg-lote-limpar').addEventListener('click', function () { S.selNeg = {}; renderNegocios(); renderLoteNeg(); });
    window.addEventListener('online', function () { if (S.cfg) { faixa(''); S.offline = false; carregar(true); if (S.aba === 'negocios') carregarNegocios(true); } });
    window.addEventListener('offline', function () { if (S.cfg) { S.offline = true; faixa('Sem conexão. Alterações ficam indisponíveis até voltar a internet.', false); renderTudo(); } });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && S.cfg && Date.now() - S.ultimaCarga > 20000 && $('tela-config').hidden) carregar(true); });
    setInterval(function () { if (!document.hidden && S.cfg && !S.ocupado && !S.editando && $('tela-config').hidden && navigator.onLine !== false) carregar(true); }, 60000);
  }

  function iniciar() {
    var hashOriginal = location.hash || '';
    var doHash = L.lerCfgDoHash(hashOriginal);
    if (hashOriginal) { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* sem histórico */ } }
    if (doHash) gravarLS(CH_CFG, doHash);
    S.cfg = lerLS(CH_CFG);
    ligarEventos();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(function () { /* sem offline */ });
    if (!S.cfg || !L.urlServidorValida(S.cfg.u) || !S.cfg.c) {
      S.cfg = null;
      mostrarConfig(/cfg=/.test(hashOriginal) && !doHash ? 'O link de configuração está incompleto ou inválido. Digite os dados abaixo.' : '');
      return;
    }
    if (!L.nomeOperador(S.cfg.o)) { mostrarConfig('Esta versão registra quem altera cada coisa. Informe o seu nome para continuar (o código e o endereço já estão salvos).'); return; }
    var cache = lerLS(CH_FEED);
    if (cache && cache.dados) { aplicarDados(cache.dados, true); S.idsVistos = S.visitas.map(function (v) { return v.id; }); }
    mostrarTela('feed');
    carregar(false);
  }

  iniciar();
})();
