/* app.js — CRM Copasul · app do vendedor 2.2 (PWA, funciona sem sinal)
 * 2.2.0 (10/dez/2026): "📎 Anexar arquivos" para a engenharia, caixas Ambiental e Detalhes do cliente (acumulam), "Últimas ações" com
 * o botão Concluída e atualização automática do app (sw.js rede primeiro).
 * Fluxo: tela inicial = funil de 8 etapas com a carteira do vendedor → escolhe a etapa → cria um negócio (Prospecção) ou avança/atualiza/reativa
 * um negócio → formulário da etapa (voz OU digitação, GPS ou coordenada manual, KML/KMZ e fotos comprimidas, proposta) → salva → envia quando
 * houver sinal. Os arquivos que a engenharia entregou (Projetos) são baixados para o aparelho e abrem sem internet.
 * O aparelho se atualiza sozinho com o escritório (status, textos, carteira, avisos e arquivos de Projetos). Sem vídeo. */
(function () {
  'use strict';
  const L = window.Logic;
  const $ = (s, r) => (r || document).querySelector(s);

  /* ---------- helper de DOM ---------- */
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach((k) => {
        const v = attrs[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'value') el.value = v;
        else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      });
    }
    Array.prototype.slice.call(arguments, 2).flat(Infinity).forEach((f) => {
      if (f === null || f === undefined || f === false) return;
      el.append(f.nodeType ? f : document.createTextNode(String(f)));
    });
    return el;
  }
  /** Troca o conteúdo de uma tela ignorando itens nulos (replaceChildren escreveria a palavra "null"). */
  function montar(raiz) { raiz.replaceChildren(...Array.prototype.slice.call(arguments, 1).filter((x) => x)); }

  /* ---------- estado ---------- */
  const S = {
    vendedor: '', vendedores: [], endpoint: '', token: '',
    tela: 'funil', etapaTela: '', fichaId: '', fichaDe: 'lista', visitaDe: 'funil', draft: null, registros: [],
    srv: { negocios: [], visitas: [], meta: null }, lista: [],
    avisos: [], vistos: {}, entregas: {}, baixando: false, baixaErro: '',
    filtro: { busca: '', municipio: '', etapa: '', vencidas: false, ultimas: false },
    sync: { rodando: false, erro: '', aviso: '', ultimaTentativa: 0 },
    histAberto: '',
    gps: { status: 'idle', best: null, watchId: null, timer: null },
    rec: null, enviando: false, instalar: null, aguardandoLink: false,
  };
  const novoDraft = () => ({
    negocioSel: '', destino: '', valores: {}, digitado: {}, abertos: {}, texto: { cliente: '', fazenda: '', municipio: '', telefone: '' }, audios: {}, pdf: null, anexos: [],
    coordManual: '', presenca: 'local', telefoneInicial: '', ambPontos: [],
  });
  const temOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  /* ---------- negócios do aparelho = carteira do escritório + o que foi feito aqui e ainda não voltou ---------- */
  const negocioPorId = (id) => S.lista.find((n) => n.id === id) || null;
  const srvVisitasPorId = () => { const m = {}; S.srv.visitas.forEach((v) => { m[v.id] = v; }); return m; };
  function recomputar() { S.lista = L.unirNegocios(S.registros, S.srv.negocios, S.srv.visitas); }

  /* ---------- configuração local ---------- */
  const CFG_KEY = 'crmcopasul.cfg';
  function lerCfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch (e) { return {}; } }
  /* 2.3.0 — mensagens do Ambiental já vistas neste aparelho: { idNegocio: momento da última vista } */
  const AMB_VISTO_KEY = 'crmcopasul.ambVisto';
  let ambVistoCache = null;
  function ambVisto() {
    if (ambVistoCache) return ambVistoCache;
    try { const o = JSON.parse(localStorage.getItem(AMB_VISTO_KEY) || '{}'); ambVistoCache = o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (e) { ambVistoCache = {}; }
    return ambVistoCache;
  }
  function marcarAmbVisto(n) {
    const ult = L.ultimaMsgAmb(n);
    const v = ambVisto();
    if (!ult || (v[n.id] || '') >= ult) return;
    v[n.id] = ult;
    try { localStorage.setItem(AMB_VISTO_KEY, JSON.stringify(v)); } catch (e) { /* sem storage: volta a aparecer como nova */ }
  }
  function gravarCfg() {
    try { localStorage.setItem(CFG_KEY, JSON.stringify({ vendedor: S.vendedor, endpoint: S.endpoint, token: S.token, vendedores: S.vendedores })); } catch (e) { /* sem storage */ }
  }
  const b64uEnc = (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const b64uDec = (s) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))));
  /** Lê o link "#cfg=" SEM aplicar nada e tira o código da barra de endereço. */
  function lerLinkConfig() {
    const m = location.hash.match(/#cfg=([^&]+)/);
    if (!m) return null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* sem histórico */ }
    let o = null;
    try { o = JSON.parse(b64uDec(m[1])); } catch (e) { o = null; }
    return L.planoLinkCfg(o, S);
  }
  function aplicarPlanoLink(p) { Object.assign(S, p.novo); gravarCfg(); }
  const qtdPendentes = () => S.registros.filter((r) => r.status !== 'enviado').length;
  /** Pede o OK do vendedor antes de usar o link. Enquanto a pergunta está aberta, nada é enviado nem buscado. */
  function confirmarLink(p) {
    return new Promise((resolve) => {
      const pend = qtdPendentes();
      const fim = (ok) => { fecharModal(); if (ok) aplicarPlanoLink(p); S.aguardandoLink = false; resolve(ok); };
      const endereco = !p.novo.endpoint ? 'não vem no link'
        : L.enderecoCurto(p.novo.endpoint) + (!p.mudaEndereco ? ' (o mesmo de hoje)' : S.endpoint ? ' (MUDA; hoje: ' + L.enderecoCurto(S.endpoint) + ')' : '');
      const codigo = p.apagaCodigo ? 'o atual será apagado; digite o novo em Config'
        : !p.novo.token ? 'a digitar em Config' : p.novo.token === S.token ? 'o mesmo de hoje' : 'o que vem no link';
      modal([
        h('h3', null, 'Usar a configuração do link?'),
        h('p', { class: 'ajuda' }, 'Só confirme se o link veio do escritório ou se foi você que gerou.'),
        h('div', { class: 'ajuda', id: 'link-endereco' }, 'Endereço do recebedor: ' + endereco),
        h('div', { class: 'ajuda', id: 'link-vendedor' }, 'Vendedor: ' + (p.novo.vendedor || 'a escolher')),
        h('div', { class: 'ajuda', id: 'link-codigo' }, 'Código de acesso: ' + codigo),
        pend && p.mudaEndereco ? h('div', { class: 'ajuda msg-erro', id: 'link-pendentes' }, 'Atenção: há ' + pend + ' registro(s) ainda não enviado(s). Se usar o link, eles irão para o novo endereço.') : null,
        h('button', { class: 'btn primario', type: 'button', id: 'btn-link-cancelar', onclick: () => fim(false) }, 'Cancelar'),
        h('button', { class: 'btn', type: 'button', id: 'btn-link-usar', onclick: () => fim(true) }, 'Usar o link'),
      ]);
    });
  }

  /* ---------- banco local (IndexedDB) ----------
   * v1: registros (visitas feitas aqui), arquivos (áudios/PDF/anexos), rascunho.
   * v2: negocios + visitas_srv + meta = a carteira que veio do escritório. Desde a 2.1.0 é um arquivo permanente: só muda o que o escritório mudou
   *     (cada negócio guarda "_v", a versão que veio de lá) e só sai o que o escritório retirou;
   *     meta também guarda 'avisos' e 'avisos_vistos'.
   * v3: entregaveis = arquivos que a engenharia entregou (chave "negocio/slot"), guardados para abrir sem sinal. */
  const DB = {
    _db: null,
    abrir() {
      if (this._db) return this._db;
      this._db = new Promise((res, rej) => {
        const r = indexedDB.open('crm-copasul', 3);
        r.onupgradeneeded = () => {
          const db = r.result;
          if (!db.objectStoreNames.contains('registros')) db.createObjectStore('registros', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('arquivos')) db.createObjectStore('arquivos', { keyPath: 'chave' }).createIndex('registro', 'registroId');
          if (!db.objectStoreNames.contains('rascunho')) db.createObjectStore('rascunho');
          if (!db.objectStoreNames.contains('negocios')) db.createObjectStore('negocios', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('visitas_srv')) db.createObjectStore('visitas_srv', { keyPath: 'id' });
          if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
          if (!db.objectStoreNames.contains('entregaveis')) db.createObjectStore('entregaveis', { keyPath: 'chave' });
        };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
      });
      return this._db;
    },
    async _tx(stores, modo, fn) {
      const db = await this.abrir();
      return new Promise((res, rej) => {
        const t = db.transaction(stores, modo);
        let out;
        try { out = fn(t); } catch (e) { rej(e); return; }
        t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
        t.onerror = () => rej(t.error);
        t.onabort = () => rej(t.error || new Error('transação cancelada'));
      });
    },
    put(store, val, key) { return this._tx(store, 'readwrite', (t) => (key !== undefined ? t.objectStore(store).put(val, key) : t.objectStore(store).put(val))); },
    get(store, key) { return this._tx(store, 'readonly', (t) => t.objectStore(store).get(key)); },
    apagar(store, key) { return this._tx(store, 'readwrite', (t) => t.objectStore(store).delete(key)); },
    todos(store) { return this._tx(store, 'readonly', (t) => t.objectStore(store).getAll()); },
    todosRegistros() { return this.todos('registros'); },
    arquivosDoRegistro(id) { return this._tx('arquivos', 'readonly', (t) => t.objectStore('arquivos').index('registro').getAll(id)); },
    salvarRegistro(reg, arqs) {
      return this._tx(['registros', 'arquivos'], 'readwrite', (t) => {
        t.objectStore('registros').put(reg);
        arqs.forEach((a) => t.objectStore('arquivos').put(a));
      });
    },
    /** Apaga só os áudios/PDF/anexos do registro (o registro e os textos ficam). */
    limparArquivos(id) {
      return this._tx('arquivos', 'readwrite', (t) => {
        const rq = t.objectStore('arquivos').index('registro').openKeyCursor(IDBKeyRange.only(id));
        rq.onsuccess = () => { const c = rq.result; if (c) { t.objectStore('arquivos').delete(c.primaryKey); c.continue(); } };
      });
    },
    excluirRegistro(id) {
      return this._tx(['registros', 'arquivos'], 'readwrite', (t) => {
        t.objectStore('registros').delete(id);
        const rq = t.objectStore('arquivos').index('registro').openKeyCursor(IDBKeyRange.only(id));
        rq.onsuccess = () => { const c = rq.result; if (c) { t.objectStore('arquivos').delete(c.primaryKey); c.continue(); } };
      });
    },
    /** Troca a carteira inteira de uma vez (tudo ou nada). */
    salvarCarteira(negocios, visitas, meta) {
      return this._tx(['negocios', 'visitas_srv', 'meta'], 'readwrite', (t) => {
        const n = t.objectStore('negocios'), v = t.objectStore('visitas_srv');
        n.clear(); v.clear();
        negocios.forEach((x) => n.put(x));
        visitas.forEach((x) => v.put(x));
        t.objectStore('meta').put(meta, 'sync');
      });
    },
    /** 2.1.0: aplica o que mudou na carteira, tudo ou nada. Os negócios que não estão aqui continuam como estão; só sai o que está em "retirarIds". */
    aplicarCarteira(novos, retirarIds, visitas, meta) {
      return this._tx(['negocios', 'visitas_srv', 'meta'], 'readwrite', (t) => {
        const n = t.objectStore('negocios');
        (novos || []).forEach((x) => n.put(x));
        (retirarIds || []).forEach((id) => n.delete(id));
        if (visitas) { const v = t.objectStore('visitas_srv'); v.clear(); visitas.forEach((x) => v.put(x)); }
        if (meta) t.objectStore('meta').put(meta, 'sync');
      });
    },
    limparCarteira() {
      return this._tx(['negocios', 'visitas_srv', 'meta', 'entregaveis'], 'readwrite', (t) => {
        t.objectStore('negocios').clear(); t.objectStore('visitas_srv').clear(); t.objectStore('meta').clear(); t.objectStore('entregaveis').clear();
      });
    },
  };

  /* ---------- avisos na tela ---------- */
  let tToast;
  function toast(msg, tipo) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (tipo === 'erro' ? ' erro' : '');
    t.hidden = false;
    clearTimeout(tToast);
    tToast = setTimeout(() => { t.hidden = true; }, tipo === 'erro' ? 5500 : 3000);
  }
  function modal(conteudo) {
    const m = $('#modal');
    m.replaceChildren(h('div', { class: 'caixa' }, conteudo));
    m.hidden = false;
  }
  const fecharModal = () => { $('#modal').hidden = true; };

  /* ---------- GPS (melhor leitura em até 25 s) e coordenada digitada ---------- */
  function pararGPS() {
    if (S.gps.watchId !== null) { try { navigator.geolocation.clearWatch(S.gps.watchId); } catch (e) { /* */ } S.gps.watchId = null; }
    clearTimeout(S.gps.timer);
  }
  function finalizarGPS() {
    pararGPS();
    S.gps.status = S.gps.best ? (S.gps.best.acc <= 50 ? 'ok' : 'fraco') : 'sem_sinal';
    renderGps();
  }
  const formDoDraft = () => L.formDaEtapa(S.draft.destino);
  const precisaGps = () => !!(S.draft && S.draft.negocioSel && formDoDraft().gps && S.draft.presenca !== 'distancia');
  function iniciarGPS() {
    pararGPS();
    if (!precisaGps()) return; // etapas sem local, ou visita à distância: não marca ponto
    if (!('geolocation' in navigator)) { S.gps.status = 'indisponivel'; renderGps(); return; }
    S.gps.status = 'buscando';
    S.gps.best = null;
    renderGps();
    S.gps.watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const c = pos.coords;
        if (!S.gps.best || c.accuracy < S.gps.best.acc) S.gps.best = { lat: c.latitude, lng: c.longitude, acc: c.accuracy, ts: pos.timestamp || Date.now() };
        if (c.accuracy <= 15) finalizarGPS(); else renderGps();
      },
      (err) => {
        if (err.code === 1) { pararGPS(); S.gps.status = 'negado'; renderGps(); }
        else finalizarGPS();
      },
      { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
    );
    S.gps.timer = setTimeout(finalizarGPS, 25000);
  }
  const coordManual = () => L.parseCoord(S.draft.coordManual);
  function renderGps() {
    const c = $('#gps-corpo');
    if (!c) return;
    const g = S.gps, b = g.best, man = coordManual();
    const rot = { idle: ['', ''], buscando: ['atencao', 'Buscando satélites…'], ok: ['ok', 'Ponto marcado'], fraco: ['atencao', 'Precisão baixa'],
      negado: ['erro', 'Localização bloqueada'], sem_sinal: ['erro', 'Sem sinal de GPS'], indisponivel: ['erro', 'GPS indisponível'] }[g.status] || ['', ''];
    const detalhe = b
      ? 'Precisão ±' + Math.round(b.acc) + ' m · ' + new Date(b.ts).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })
      : g.status === 'negado' ? 'Libere a localização nas permissões do navegador, ou digite a coordenada abaixo.' : 'Vá para céu aberto e aguarde alguns segundos, ou digite a coordenada abaixo.';
    // o cartão é montado uma vez; as leituras de GPS só atualizam o estado (refazer o campo derrubaria o teclado de quem digita a coordenada)
    if (!c.querySelector('#in-coord')) {
      const entrada = h('input', { type: 'text', id: 'in-coord', value: S.draft.coordManual || '', placeholder: 'Ex.: -21.512345, -52.345678', autocomplete: 'off', inputmode: 'text', 'aria-label': 'Coordenada manual (latitude, longitude)',
        oninput: (e) => { S.draft.coordManual = e.target.value; agendarRascunho(); atualizarAvisoCoord(); renderGpsEstado(); } });
      c.replaceChildren(
        h('div', { class: 'gps-linha', id: 'gps-estado' }),
        h('div', { class: 'ajuda', id: 'gps-detalhe' }),
        h('div', { class: 'linha-limpar' }, h('button', { class: 'btn pequeno', type: 'button', id: 'btn-gps-atualizar', onclick: iniciarGPS, text: 'Atualizar GPS' })),
        h('div', { class: 'campo coord' }, h('div', { class: 'rotulo' }, h('span', null, 'Ou digite a coordenada')),
          entrada, h('div', { class: 'ajuda', id: 'coord-aviso' }), h('div', { class: 'ajuda' }, 'Se digitar, vale a coordenada digitada (copie do Google Maps ou do Earth: latitude, longitude).')));
    }
    const det = $('#gps-detalhe');
    if (det) det.textContent = detalhe;
    renderGpsEstado(rot, b, man);
    atualizarAvisoCoord();
  }
  function renderGpsEstado(rot, b, man) {
    const el = $('#gps-estado');
    if (!el) return;
    man = man === undefined ? coordManual() : man;
    b = b === undefined ? S.gps.best : b;
    if (man) { el.replaceChildren(h('span', { class: 'gps-coord', text: man.lat.toFixed(6) + ', ' + man.lng.toFixed(6) }), h('span', { class: 'estado ok', text: 'Ponto digitado' })); return; }
    const r = rot || ({ idle: ['', ''], buscando: ['atencao', 'Buscando satélites…'], ok: ['ok', 'Ponto marcado'], fraco: ['atencao', 'Precisão baixa'],
      negado: ['erro', 'Localização bloqueada'], sem_sinal: ['erro', 'Sem sinal de GPS'], indisponivel: ['erro', 'GPS indisponível'] }[S.gps.status] || ['', '']);
    el.replaceChildren(h('span', { class: 'gps-coord', text: b ? b.lat.toFixed(6) + ', ' + b.lng.toFixed(6) : '—' }), h('span', { class: 'estado ' + r[0], text: r[1] }));
  }
  function atualizarAvisoCoord() {
    const el = $('#coord-aviso');
    if (!el) return;
    const t = (S.draft.coordManual || '').trim();
    const c = L.parseCoord(t);
    el.className = 'ajuda' + (t && !c ? ' msg-erro' : '');
    el.textContent = !t ? '' : !c ? 'Não entendi. Use: latitude, longitude (ex.: -21.512345, -52.345678).' : !L.coordNoBrasil(c) ? 'Atenção: essa coordenada fica fora do Brasil. Confira os sinais e a ordem (latitude primeiro).' : '✓ Coordenada válida.';
  }
  /** Ponto que vai no registro: digitado (vale sempre) ou o melhor do GPS; sem ponto em visita à distância e em etapas sem local. */
  function gpsDoRegistro() {
    if (!formDoDraft().gps || S.draft.presenca === 'distancia') return null;
    const man = coordManual();
    if (man) return { lat: man.lat, lng: man.lng, acuraciaM: null, capturadoEm: new Date().toISOString(), manual: true };
    const b = S.gps.best;
    return b ? { lat: b.lat, lng: b.lng, acuraciaM: Math.round(b.acc), capturadoEm: new Date(b.ts).toISOString() } : null;
  }

  /* ---------- áudio ---------- */
  const urlCache = new WeakMap();
  function urlDe(blob) {
    if (!urlCache.has(blob)) urlCache.set(blob, URL.createObjectURL(blob));
    return urlCache.get(blob);
  }
  function liberarUrls() {
    const d = S.draft;
    if (!d) return;
    Object.keys(d.audios).forEach((k) => { const b = d.audios[k].blob; if (urlCache.has(b)) { URL.revokeObjectURL(urlCache.get(b)); urlCache.delete(b); } });
    d.anexos.forEach((a) => { if (urlCache.has(a.blob)) { URL.revokeObjectURL(urlCache.get(a.blob)); urlCache.delete(a.blob); } });
  }

  async function alternarGravacao(def) {
    if (S.rec && S.rec.key === def.key) { await pararGravacao(); return; }
    if (S.rec) await pararGravacao();
    await iniciarGravacao(def);
  }
  async function iniciarGravacao(def) {
    if (!navigator.mediaDevices || !window.MediaRecorder) { toast('Este navegador não grava áudio. Digite o texto.', 'erro'); return; }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
    } catch (e) {
      toast(e && e.name === 'NotAllowedError' ? 'Microfone bloqueado. Libere nas permissões do navegador ou digite o texto.' : 'Não consegui abrir o microfone.', 'erro');
      return;
    }
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m));
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
    const partes = [];
    mr.ondataavailable = (e) => { if (e.data && e.data.size) partes.push(e.data); };
    const rec = { key: def.key, def, mr, stream, partes, t0: Date.now(), mime: mr.mimeType || mime || 'audio/webm', timer: null, wake: null };
    rec.parado = new Promise((res) => { mr.onstop = () => res(); });
    S.rec = rec;
    mr.start(1000);
    try { if (navigator.wakeLock) rec.wake = await navigator.wakeLock.request('screen'); } catch (e) { /* opcional */ }
    if (navigator.vibrate) navigator.vibrate(40);
    rec.timer = setInterval(() => {
      const s = (Date.now() - rec.t0) / 1000;
      const el = document.getElementById('info-' + def.key);
      if (el) el.textContent = '● gravando ' + L.fmtDur(s);
      if (s >= def.max) pararGravacao();
    }, 250);
    renderVisita();
  }
  async function pararGravacao() {
    const rec = S.rec;
    if (!rec) return;
    S.rec = null;
    clearInterval(rec.timer);
    const dur = (Date.now() - rec.t0) / 1000;
    if (rec.mr.state !== 'inactive') { try { rec.mr.stop(); } catch (e) { /* */ } await rec.parado; }
    rec.stream.getTracks().forEach((t) => t.stop());
    try { if (rec.wake) rec.wake.release(); } catch (e) { /* */ }
    if (navigator.vibrate) navigator.vibrate(20);
    const blob = new Blob(rec.partes, { type: rec.mime });
    if (blob.size < 300 || dur < 0.6) { toast('Gravação muito curta. Tente de novo.', 'erro'); renderVisita(); return; }
    S.draft.audios[rec.key] = { blob, mime: rec.mime, dur };
    agendarRascunho();
    renderVisita();
  }
  function apagarAudio(key) {
    const a = S.draft.audios[key];
    if (a && urlCache.has(a.blob)) { URL.revokeObjectURL(urlCache.get(a.blob)); urlCache.delete(a.blob); }
    delete S.draft.audios[key];
    agendarRascunho();
    renderVisita();
  }

  /* ---------- rascunho (não perde nada se o app fechar) ---------- */
  let tRasc;
  function agendarRascunho() {
    clearTimeout(tRasc);
    tRasc = setTimeout(() => { DB.put('rascunho', S.draft, 'atual').catch(() => {}); }, 350);
  }
  const draftTemConteudo = () => {
    const d = S.draft;
    return !!(Object.keys(d.valores).length || Object.keys(d.audios).length || d.pdf || d.anexos.length || (d.ambPontos || []).length || d.coordManual || d.texto.cliente || d.texto.fazenda || d.texto.municipio || (d.texto.telefone || '') !== (d.telefoneInicial || ''));
  };

  /* ---------- fotos e arquivos de campo (sem vídeo) ---------- */
  /** Foto → JPEG com o lado maior de até 1600 px e qualidade 80%, antes de gravar no aparelho. */
  async function comprimirFoto(file) {
    let fonte = null, w = 0, hh = 0, url = '';
    try { fonte = await createImageBitmap(file, { imageOrientation: 'from-image' }); w = fonte.width; hh = fonte.height; } catch (e) { fonte = null; }
    if (!fonte) {
      url = URL.createObjectURL(file);
      fonte = await new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = () => rej(new Error('Não consegui abrir a foto ' + file.name + '.')); img.src = url; });
      w = fonte.naturalWidth; hh = fonte.naturalHeight;
    }
    try {
      const d = L.dimensoesFoto(w, hh);
      const cv = document.createElement('canvas');
      cv.width = d.w; cv.height = d.h;
      cv.getContext('2d').drawImage(fonte, 0, 0, d.w, d.h);
      const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', L.FOTO_QUALIDADE));
      if (!blob) throw new Error('Não consegui comprimir a foto ' + file.name + '.');
      return blob;
    } finally { if (fonte && fonte.close) fonte.close(); if (url) URL.revokeObjectURL(url); }
  }
  /** Acrescenta arquivos escolhidos ao rascunho. aceitos: tipos permitidos neste bloco ('kml', 'foto', 'proposta'). */
  async function adicionarAnexos(files, aceitos) {
    let n = 0;
    for (const f of Array.prototype.slice.call(files || [])) {
      const tipo = L.tipoAnexo(f.name, f.type);
      if (!tipo || tipo === 'video' || aceitos.indexOf(tipo) < 0) { toast(f.name + ': ' + (tipo === 'video' ? L.erroAnexo('video') : 'este tipo de arquivo não vale aqui.'), 'erro'); continue; }
      try {
        let blob = f;
        if (tipo === 'foto') blob = await comprimirFoto(f);
        const erro = L.erroAnexo(tipo, f.name, blob.size);
        if (erro) { toast(f.name + ': ' + erro, 'erro'); continue; }
        S.draft.anexos.push({ id: L.gerarId(), tipo, nomeOriginal: f.name, mime: tipo === 'foto' ? 'image/jpeg' : (f.type || 'application/octet-stream'), blob, bytes: blob.size });
        n++;
      } catch (e) { toast(String((e && e.message) || e), 'erro'); }
    }
    if (n) { agendarRascunho(); renderVisita(); }
  }
  /** "📎 Anexar arquivos": PDF, Word, Excel, PowerPoint, DWG, DXF, CSV, TXT, KML/KMZ e fotos para a engenharia. Recusa o que pode comprometer a segurança. */
  async function adicionarArquivos(files) {
    let n = 0;
    const recusados = [];
    for (const f of Array.prototype.slice.call(files || [])) {
      const c = L.classificarArquivo(f.name, f.type, f.size);
      if (c.erro) { recusados.push(f.name + ': ' + c.erro); continue; }
      try {
        if (c.tipo === 'foto') {
          const blob = await comprimirFoto(f);
          const erro = L.erroAnexo('foto', f.name, blob.size);
          if (erro) { recusados.push(f.name + ': ' + erro); continue; }
          S.draft.anexos.push({ id: L.gerarId(), tipo: 'foto', nomeOriginal: f.name, mime: 'image/jpeg', blob, bytes: blob.size });
        } else {
          const erro = L.erroConteudo(c.ext, new Uint8Array(await f.arrayBuffer()));
          if (erro) { recusados.push(f.name + ': ' + erro); continue; }
          S.draft.anexos.push({ id: L.gerarId(), tipo: c.tipo, nomeOriginal: f.name, mime: c.tipo === 'kml' ? (f.type || 'application/octet-stream') : c.mime, blob: f, bytes: f.size });
        }
        n++;
      } catch (e) { recusados.push(f.name + ': ' + String((e && e.message) || e)); }
    }
    if (recusados.length) toast('Não anexado — ' + recusados.join(' · '), 'erro');
    else if (n) toast(n + (n === 1 ? ' arquivo anexado ✓' : ' arquivos anexados ✓'));
    if (n) { agendarRascunho(); renderVisita(); }
  }
  function removerAnexo(id) {
    const a = S.draft.anexos.find((x) => x.id === id);
    if (a && urlCache.has(a.blob)) { URL.revokeObjectURL(urlCache.get(a.blob)); urlCache.delete(a.blob); }
    S.draft.anexos = S.draft.anexos.filter((x) => x.id !== id);
    agendarRascunho(); renderVisita();
  }

  /* ---------- valores atuais (último estado conhecido do negócio) e valores efetivos da tela ---------- */
  const atualDoNegocio = (id) => { const n = negocioPorId(id); return n ? n.campos : {}; };
  const negocioAtualMapa = () => (S.draft.negocioSel && S.draft.negocioSel !== 'NOVO' ? atualDoNegocio(S.draft.negocioSel) : {});
  /** O que o negócio já tem, pronto para a tela: o motivo guardado só vale se combina com a etapa de destino (ganho × perda). */
  function atualParaTela() {
    const a = Object.assign({}, negocioAtualMapa());
    const m = L.motivosDaEtapa(S.draft.destino);
    if (a.motivo !== undefined && !(m && m.indexOf(a.motivo) >= 0)) delete a.motivo;
    return a;
  }
  function valoresEfetivos() {
    const ef = atualParaTela();
    Object.keys(S.draft.valores).forEach((k) => { const v = S.draft.valores[k]; if (v === null) delete ef[k]; else ef[k] = v; });
    return ef;
  }
  const areaDoDraft = () => L.areaDoNegocio(S.draft.negocioSel && S.draft.negocioSel !== 'NOVO' ? negocioPorId(S.draft.negocioSel) : null);

  function alternarValor(key, v) {
    if (S.draft.valores[key] === v) delete S.draft.valores[key];
    else S.draft.valores[key] = v;
    agendarRascunho();
    renderVisita();
  }
  function definirValor(key, v) { S.draft.valores[key] = v; delete S.draft.digitado[key]; agendarRascunho(); renderVisita(); }
  function desfazerValor(key) { delete S.draft.valores[key]; delete S.draft.digitado[key]; agendarRascunho(); renderVisita(); }

  /* ---------- componentes de campo ---------- */
  function envolver(def, filhos) {
    return h('div', { class: 'campo', 'data-campo': def.key },
      h('div', { class: 'rotulo' }, h('span', null, def.rotulo), def.obrigatorio ? h('span', { class: 'obrig' }, 'obrigatório') : null),
      def.tipo === 'voz' && def.exemplo ? h('p', { class: 'exemplo' }, def.exemplo) : null,
      def.dica ? h('p', { class: 'exemplo' }, def.dica) : null,
      filhos);
  }

  function textoAtual(def, v) {
    if (v === undefined || v === null) return '';
    return L.textoCampo(def, v, areaDoDraft());
  }

  function notaAtual(def, atualV) {
    const tocado = temOwn(S.draft.valores, def.key);
    const sel = tocado ? S.draft.valores[def.key] : undefined;
    const linhas = [];
    if (!tocado && atualV !== undefined) linhas.push(h('div', { class: 'atual' }, 'Atual: ' + textoAtual(def, atualV) + ' (mantido se você não tocar)'));
    if (tocado && sel === null) linhas.push(h('div', { class: 'atual' }, 'O valor será apagado.'));
    const acoes = [];
    if (tocado) acoes.push(h('button', { class: 'link', type: 'button', onclick: () => desfazerValor(def.key) }, 'Desfazer alteração'));
    if (atualV !== undefined && sel !== null) acoes.push(h('button', { class: 'link', type: 'button', onclick: () => definirValor(def.key, null) }, 'Apagar valor'));
    return h('div', { class: 'linha-limpar' }, linhas, acoes.map((a, i) => (i ? [' · ', a] : a)));
  }

  function campoOpcoes(def, atual) {
    const tocado = temOwn(S.draft.valores, def.key);
    const sel = tocado ? S.draft.valores[def.key] : undefined;
    const atualV = atual[def.key];
    const opcoes = L.opcoesDoCampo(def, S.draft.destino).slice();
    // valor vindo do CRM antigo que não está na lista do app: aparece como chip extra para poder ser mantido
    if (def.key !== 'motivo' && atualV !== undefined && atualV !== null && atualV !== '' && !opcoes.some((o) => o.v === atualV)) opcoes.push({ v: atualV, t: String(atualV) + ' (atual)' });
    const chips = opcoes.map((o) =>
      h('button', { type: 'button', 'data-v': o.v, class: 'chip' + (sel === o.v ? ' sel' : '') + (!tocado && atualV === o.v ? ' atualmarca' : ''), onclick: () => alternarValor(def.key, o.v) }, o.t));
    return envolver(def, [h('div', { class: 'chips' }, chips), notaAtual(def, atualV)]);
  }
  function campoSimNao(def, atual) {
    const tocado = temOwn(S.draft.valores, def.key);
    const sel = tocado ? S.draft.valores[def.key] : undefined;
    const atualV = atual[def.key];
    const chips = [['sim', 'Sim'], ['nao', 'Não']].map(([v, t]) =>
      h('button', { type: 'button', 'data-v': v, class: 'chip' + (sel === v ? ' sel' : '') + (!tocado && atualV === v ? ' atualmarca' : ''), onclick: () => alternarValor(def.key, v) }, t));
    return envolver(def, [h('div', { class: 'chips' }, chips), notaAtual(def, atualV)]);
  }
  function campoMulti(def, atual) {
    const tocado = temOwn(S.draft.valores, def.key);
    const sel = tocado && Array.isArray(S.draft.valores[def.key]) ? S.draft.valores[def.key] : [];
    const atualV = atual[def.key];
    const chips = def.opcoes.map((o) =>
      h('button', {
        type: 'button', 'data-v': o.v, class: 'chip' + (sel.indexOf(o.v) >= 0 ? ' sel' : '') + (!tocado && Array.isArray(atualV) && atualV.indexOf(o.v) >= 0 ? ' atualmarca' : ''),
        onclick: () => {
          const base = tocado && Array.isArray(S.draft.valores[def.key]) ? S.draft.valores[def.key].slice() : (Array.isArray(atualV) ? atualV.slice() : []);
          const i = base.indexOf(o.v);
          if (i >= 0) base.splice(i, 1); else base.push(o.v);
          if (base.length) S.draft.valores[def.key] = base; else delete S.draft.valores[def.key];
          agendarRascunho(); renderVisita();
        },
      }, o.t));
    return envolver(def, [h('div', { class: 'chips' }, chips), notaAtual(def, atualV)]);
  }
  function campoEstrelas(def, atual) {
    const tocado = temOwn(S.draft.valores, def.key);
    const sel = tocado ? S.draft.valores[def.key] : undefined;
    const atualV = atual[def.key];
    const estrelas = [1, 2, 3, 4, 5].map((n) =>
      h('button', { type: 'button', 'aria-label': n + ' de 5', 'data-v': n, class: 'estrela' + (sel >= n ? ' on' : '') + (!tocado && atualV >= n ? ' atualmarca' : ''), onclick: () => alternarValor(def.key, n) }, '★'));
    return envolver(def, [h('div', { class: 'estrelas' }, estrelas), notaAtual(def, atualV)]);
  }
  function campoDataMes(def, atual) {
    const tocado = temOwn(S.draft.valores, def.key);
    const sel = tocado ? S.draft.valores[def.key] : '';
    const entrada = h('input', {
      type: def.tipo === 'mes' ? 'month' : 'date', id: 'in-' + def.key, value: sel || '', 'aria-label': def.rotulo,
      onchange: (e) => { if (e.target.value) definirValor(def.key, e.target.value); else desfazerValor(def.key); },
    });
    return envolver(def, [entrada, notaAtual(def, atual[def.key])]);
  }

  /** Valor em reais digitado; o R$/ha aparece ao lado enquanto digita (área do projeto do negócio). */
  function campoValor(def, atual) {
    const key = def.key, area = areaDoDraft();
    const tocado = temOwn(S.draft.valores, key);
    const atualV = atual[key];
    const txt = temOwn(S.draft.digitado, key) ? S.draft.digitado[key] : (tocado && typeof S.draft.valores[key] === 'number' ? L.fmtNum(S.draft.valores[key], 2) : '');
    const dicaArea = area ? 'Área do projeto: ' + L.fmtNum(area, 2) + ' ha' : 'Este negócio ainda não tem a área do projeto: o R$/ha só pode ser calculado depois.';
    const info = h('div', { class: 'ha-linha', id: 'ha-' + key });
    const mostrar = (t, v) => {
      if (!t.trim()) { info.className = 'ha-linha'; info.textContent = dicaArea; }
      else if (v === null) { info.className = 'ha-linha msg-erro'; info.textContent = 'Valor inválido. Digite só números (ex.: 6.162.000,00).'; }
      else { info.className = 'ha-linha ok'; info.textContent = v > 0 ? L.valorComHa(v, area) : 'R$ 0,00'; }
    };
    const entrada = h('input', { type: 'text', inputmode: 'decimal', id: 'in-' + key, value: txt, placeholder: 'Ex.: 6.162.000,00', autocomplete: 'off', 'aria-label': def.rotulo,
      oninput: (e) => {
        const t = e.target.value, v = L.parseValor(t);
        if (!t.trim()) { delete S.draft.valores[key]; delete S.draft.digitado[key]; }
        else { S.draft.digitado[key] = t; if (v === null) delete S.draft.valores[key]; else S.draft.valores[key] = v; }
        mostrar(t, v); agendarRascunho();
      } });
    mostrar(txt, L.parseValor(txt));
    const atualTxt = !tocado && typeof atualV === 'number' ? h('div', { class: 'atual' }, 'Atual: ' + L.valorComHa(atualV, area) + ' (mantido se você não digitar)') : null;
    return envolver(def, [h('div', { class: 'prefixo' }, h('span', null, 'R$'), entrada), info, atualTxt]);
  }

  /** Voz OU digitação: caixa de texto + microfone. O áudio é transcrito no escritório; se houver os dois, vale o transcrito (o digitado cobre uma falha). */
  function widgetVoz(def) {
    const a = S.draft.audios[def.key];
    const gravando = S.rec && S.rec.key === def.key;
    const caixa = h('div', { class: 'voz' });
    caixa.append(h('button', {
      id: 'mic-' + def.key, type: 'button', 'aria-label': def.rotulo + ': gravar',
      class: 'mic' + (gravando ? ' gravando' : a ? ' feito' : ''), onclick: () => alternarGravacao(def),
    }, gravando ? '⏹ Parar' : a ? '🎤 Regravar' : '🎤 Gravar'));
    if (gravando) caixa.append(h('span', { class: 'voz-info', id: 'info-' + def.key }, '● gravando 0:00'));
    else if (a) {
      caixa.append(h('audio', { controls: true, src: urlDe(a.blob), preload: 'metadata' }),
        h('span', { class: 'voz-info' }, L.fmtDur(a.dur)),
        h('button', { class: 'btn pequeno perigo', type: 'button', onclick: () => apagarAudio(def.key) }, 'Apagar'));
    } else caixa.append(h('span', { class: 'voz-info', id: 'info-' + def.key }, 'até ' + L.fmtDur(def.max)));
    return caixa;
  }
  function campoVoz(def, atual) {
    const key = def.key;
    const a = S.draft.audios[key];
    const tocado = temOwn(S.draft.valores, key);
    const digitado = tocado && typeof S.draft.valores[key] === 'string' ? S.draft.valores[key] : '';
    const av = atual ? atual[key] : undefined;
    const area = h('textarea', { id: 'in-' + key, rows: 2, value: digitado, placeholder: 'Digite aqui ou grave com o microfone', 'aria-label': def.rotulo,
      oninput: (e) => { const v = e.target.value; if (v.trim()) S.draft.valores[key] = v; else delete S.draft.valores[key]; agendarRascunho(); } });
    const notas = [];
    if (!tocado && av !== undefined && av !== null && av !== '' && !a) notas.push(h('div', { class: 'atual', 'data-atual': key }, 'Atual: ' + L.textoCampo(def, av) + ' (mantido se você não gravar nem digitar)'));
    if (a && digitado) notas.push(h('div', { class: 'atual' }, 'O texto do áudio substitui o digitado; se a transcrição falhar, vale o digitado.'));
    if (tocado && S.draft.valores[key] === null) notas.push(h('div', { class: 'atual' }, 'O valor será apagado.'));
    const acoes = [];
    if (tocado && S.draft.valores[key] === null) acoes.push(h('button', { class: 'link', type: 'button', onclick: () => desfazerValor(key) }, 'Desfazer'));
    else if (av !== undefined && av !== null && av !== '' && !digitado && !a) acoes.push(h('button', { class: 'link', type: 'button', onclick: () => definirValor(key, null) }, 'Apagar valor'));
    return envolver(def, [area, widgetVoz(def), notas, h('div', { class: 'linha-limpar' }, acoes)]);
  }
  /** Município: digitado (com sugestões da região) OU falado (o escritório completa a identificação). */
  function campoTextoVoz(def) {
    return envolver(def, h('div', { class: 'texto-voz' },
      h('input', { type: 'text', id: 'in-' + def.key, list: 'dl-municipios', placeholder: def.exemplo, value: S.draft.texto[def.key], autocomplete: 'off', 'aria-label': def.rotulo,
        oninput: (e) => { S.draft.texto[def.key] = e.target.value; agendarRascunho(); } }),
      widgetVoz(def)));
  }
  /** Cliente, fazenda: só digitados (identificação do negócio novo). */
  function campoTextoIdent(def) {
    return envolver(def, h('input', { type: 'text', id: 'in-' + def.key, placeholder: def.exemplo, value: S.draft.texto[def.key] || '', autocomplete: 'off', autocapitalize: 'words', 'aria-label': def.rotulo,
      oninput: (e) => { S.draft.texto[def.key] = e.target.value; agendarRascunho(); } }));
  }
  /** Texto curto digitado de uma etapa (ex.: nome do responsável). */
  function campoTextoCampo(def, atual) {
    const tocado = temOwn(S.draft.valores, def.key);
    const v = tocado && typeof S.draft.valores[def.key] === 'string' ? S.draft.valores[def.key] : '';
    const atualV = atual[def.key];
    return envolver(def, [h('input', { type: 'text', id: 'in-' + def.key, placeholder: def.exemplo, value: v, autocomplete: 'off', autocapitalize: 'words', 'aria-label': def.rotulo,
      oninput: (e) => { const t = e.target.value; if (t.trim()) S.draft.valores[def.key] = t; else delete S.draft.valores[def.key]; agendarRascunho(); } }),
      atualV !== undefined && !tocado ? h('div', { class: 'atual' }, 'Atual: ' + atualV + ' (mantido se você não digitar)') : null]);
  }
  /** Telefone: só digitado (teclado numérico). */
  function campoTelefone(def) {
    return envolver(def, h('input', { type: 'tel', inputmode: 'tel', id: 'in-' + def.key, placeholder: def.exemplo, value: S.draft.texto[def.key] || '', autocomplete: 'off', 'aria-label': def.rotulo,
      oninput: (e) => { S.draft.texto[def.key] = e.target.value; agendarRascunho(); } }));
  }

  function renderCampo(def, atual) {
    switch (def.tipo) {
      case 'voz': return campoVoz(def, atual);
      case 'texto_voz': return campoTextoVoz(def);
      case 'texto': return def.grupo === 'ident' ? campoTextoIdent(def) : campoTextoCampo(def, atual);
      case 'telefone': return campoTelefone(def);
      case 'opcoes': return campoOpcoes(def, atual);
      case 'sim_nao': return campoSimNao(def, atual);
      case 'multi': return campoMulti(def, atual);
      case 'estrelas': return campoEstrelas(def, atual);
      case 'mes': case 'data': return campoDataMes(def, atual);
      case 'valor': return campoValor(def, atual);
      default: return null;
    }
  }

  /* ---------- blocos de arquivos do formulário ---------- */
  const iconeArquivo = (nome) => {
    const e = (/\.([a-z0-9]+)$/i.exec(String(nome || '')) || ['', ''])[1].toLowerCase();
    return e === 'pdf' ? '📕' : e === 'docx' ? '📘' : e === 'xlsx' || e === 'csv' ? '📗' : e === 'pptx' ? '📙' : e === 'dwg' || e === 'dxf' ? '📐' : '📄';
  };
  const linhaArquivo = (a, mini) => h('div', { class: 'anexo', 'data-anexo': a.tipo },
    mini ? h('img', { class: 'mini', src: urlDe(a.blob), alt: '' }) : h('span', { class: 'mini ico' }, a.tipo === 'kml' ? '🗺' : iconeArquivo(a.nomeOriginal)),
    h('div', { class: 'anexo-txt' }, h('div', { class: 'anexo-nome' }, a.nomeOriginal), h('div', { class: 'ajuda' }, L.fmtBytes(a.bytes))),
    h('button', { class: 'btn pequeno perigo', type: 'button', 'data-acao': 'remover-anexo', onclick: () => removerAnexo(a.id) }, 'Remover'));

  /** Anexos para a engenharia: croqui KML/KMZ, fotos da área e arquivos (PDF, Word, Excel, PowerPoint, DWG, DXF, CSV, TXT). Sem vídeo. */
  function blocoAnexos() {
    const via = (aceitos) => (e) => { adicionarAnexos(e.target.files, aceitos); e.target.value = ''; };
    const kml = h('input', { type: 'file', id: 'in-kml', accept: '.kml,.kmz,application/vnd.google-earth.kml+xml,application/vnd.google-earth.kmz', multiple: true, onchange: via(['kml']) });
    const foto = h('input', { type: 'file', id: 'in-foto', accept: 'image/*', multiple: true, onchange: via(['foto']) });
    const cam = h('input', { type: 'file', id: 'in-camera', accept: 'image/*', capture: 'environment', onchange: via(['foto']) });
    // sem "accept": no Android o seletor esconderia DWG/DXF (tipo desconhecido); a conferência é feita aqui e de novo no recebedor
    const arq = h('input', { type: 'file', id: 'in-arquivos', multiple: true, onchange: (e) => { adicionarArquivos(e.target.files); e.target.value = ''; } });
    const itens = S.draft.anexos.filter((a) => a.tipo === 'kml' || a.tipo === 'foto' || a.tipo === 'engenharia');
    return h('div', { class: 'card', id: 'bloco-anexos' }, h('h2', null, 'Anexos para a engenharia'),
      h('p', { class: 'ajuda' }, 'Croqui em KML/KMZ, fotos da área e arquivos que a engenharia vai abrir: PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), DWG, DXF, CSV ou TXT — até 12 MB cada. As fotos são reduzidas aqui mesmo (até 1600 px).'),
      h('p', { class: 'ajuda', id: 'anexos-recusa' }, 'Por segurança não são aceitos: vídeo, arquivos compactados (zip, rar, 7z), Office antigo (.doc, .xls, .ppt) ou com macro/objeto embutido, páginas da web ou SVG, programas e scripts.'),
      h('div', { class: 'arquivo-linha' },
        h('button', { class: 'btn', type: 'button', id: 'btn-kml', onclick: () => kml.click() }, '🗺 Anexar KML/KMZ'),
        h('button', { class: 'btn', type: 'button', id: 'btn-foto', onclick: () => foto.click() }, '🖼 Escolher fotos'),
        h('button', { class: 'btn', type: 'button', id: 'btn-camera', onclick: () => cam.click() }, '📷 Tirar foto'),
        h('button', { class: 'btn', type: 'button', id: 'btn-arquivos', onclick: () => arq.click() }, '📎 Anexar arquivos'),
        kml, foto, cam, arq),
      itens.length ? h('div', { class: 'anexos' }, itens.map((a) => linhaArquivo(a, a.tipo === 'foto'))) : h('div', { class: 'ajuda', id: 'anexos-vazio' }, 'Nenhum arquivo ainda.'));
  }

  /** Proposta (PDF → o escritório lê valores e R$/ha; Excel/CSV ficam guardados na pasta do negócio). */
  function blocoProposta(obrigatoria) {
    const entrada = h('input', { type: 'file', id: 'in-proposta', accept: '.pdf,.xlsx,.xls,.csv,application/pdf', onchange: onProposta });
    const p = S.draft.pdf, plan = S.draft.anexos.find((a) => a.tipo === 'proposta');
    const atual = p ? { nome: p.name, bytes: p.size } : plan ? { nome: plan.nomeOriginal, bytes: plan.bytes } : null;
    return h('div', { class: 'card', id: 'bloco-proposta' }, h('h2', null, obrigatoria ? 'Proposta final (PDF, Excel ou CSV)' : 'PDF da proposta (opcional)'),
      h('div', { class: 'arquivo-linha' },
        h('button', { class: 'btn', type: 'button', id: 'btn-proposta', onclick: () => entrada.click() }, atual ? 'Trocar arquivo' : '📎 Anexar proposta'),
        entrada,
        atual ? h('span', { class: 'voz-info' }, atual.nome + ' · ' + L.fmtBytes(atual.bytes)) : null,
        atual ? h('button', { class: 'btn pequeno perigo', type: 'button', id: 'btn-proposta-remover', onclick: () => { S.draft.pdf = null; S.draft.anexos = S.draft.anexos.filter((a) => a.tipo !== 'proposta'); agendarRascunho(); renderVisita(); } }, 'Remover') : null),
      h('div', { class: 'ajuda' }, 'Use o nome padrão "Cliente - Fazenda - vNN - data". No PDF, os valores do projeto (pivôs, lances, hectares, R$/ha) são lidos no escritório.'));
  }
  async function onProposta(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const ehPdf = /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
    if (ehPdf) {
      if (f.size > 8 * 1048576) { toast('PDF maior que 8 MB. Reduza o arquivo antes de anexar.', 'erro'); return; }
      S.draft.anexos = S.draft.anexos.filter((a) => a.tipo !== 'proposta');
      S.draft.pdf = { blob: f, name: f.name, size: f.size };
      agendarRascunho(); renderVisita();
      return;
    }
    const tipo = L.tipoAnexo(f.name, f.type);
    const erro = tipo === 'proposta' ? L.erroAnexo(tipo, f.name, f.size) : 'Use PDF, Excel (.xlsx/.xls) ou CSV.';
    if (erro) { toast(erro, 'erro'); return; }
    S.draft.pdf = null;
    S.draft.anexos = S.draft.anexos.filter((a) => a.tipo !== 'proposta');
    S.draft.anexos.push({ id: L.gerarId(), tipo: 'proposta', nomeOriginal: f.name, mime: f.type || 'application/octet-stream', blob: f, bytes: f.size });
    agendarRascunho(); renderVisita();
  }

  /* ---------- arquivos que a engenharia entregou (Projetos): baixados para o aparelho e abertos sem sinal ---------- */
  function b64ParaBlob(b64, mime) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: mime || 'application/octet-stream' });
  }
  async function baixarEntrega(n, item) {
    const j = await postar({ acao: 'entregavel', id: item.id });
    const blob = b64ParaBlob(j.b64, j.mime || item.mime);
    const meta = { chave: L.chaveEntrega(n.id, item.slot), negocioId: n.id, slot: item.slot, nome: item.nome || j.nome || item.slot, id: item.id, mime: blob.type, bytes: blob.size, baixadoEm: new Date().toISOString(), blob };
    await DB.put('entregaveis', meta);
    S.entregas[meta.chave] = meta;
  }
  /** Baixa o que falta. So = negócio (botão da ficha); sem So, baixa dos negócios que o vendedor vai apresentar (automático após cada atualização). */
  async function baixarPendentes(so, manual) {
    if (S.baixando) return;
    if (!navigator.onLine) { if (manual) toast('Sem sinal. Os arquivos baixam quando houver internet.', 'erro'); return; }
    const alvos = (so ? [so] : S.lista.filter((n) => n.srv)).map((n) => ({ n, itens: so || L.baixaAutomatica(n) ? L.entregaPendente(n, S.entregas) : [], amb: L.ambPendente(n, S.entregas) }))
      .filter((x) => x.itens.length || x.amb.length);
    if (!alvos.length) { if (manual) toast('Tudo já está no aparelho ✓'); return; }
    S.baixando = true; S.baixaErro = '';
    refrescarEntregas();
    let ok = 0;
    try {
      for (const a of alvos) {
        for (const it of a.itens) { await baixarEntrega(a.n, it); ok++; refrescarEntregas(); }
        for (const it of a.amb) { await baixarArquivoAmb(a.n, it); ok++; refrescarEntregas(); }
      }
    } catch (e) {
      S.baixaErro = String((e && e.message) || e);
      if (manual) toast('Não baixou: ' + S.baixaErro, 'erro');
    } finally {
      S.baixando = false;
      refrescarEntregas();
    }
    if (ok && manual) toast(ok + ' arquivo(s) baixado(s) ✓');
  }
  /** Arquivos de negócios que saíram da carteira, ou versões antigas (o id mudou), saem do aparelho. */
  async function limparEntregasObsoletas() {
    if (!S.srv.negocios.length) return; // carteira vazia/ausente: não apaga nada por precaução
    const validos = {};
    S.srv.negocios.forEach((n) => { ((n.entrega && n.entrega.itens) || []).forEach((i) => { if (i && i.id) validos[L.chaveEntrega(n.id, i.slot)] = i.id; }); });
    // 2.4.0: arquivos do Ambiental ficam enquanto o Ambiental não retirar
    S.srv.negocios.forEach((n) => { ((n.amb && n.amb.arquivos) || []).forEach((a) => { if (a && a.id) validos[L.chaveAmb(n.id, a.id)] = a.id; }); });
    for (const ch of Object.keys(S.entregas)) {
      if (validos[ch] === S.entregas[ch].id) continue;
      try { await DB.apagar('entregaveis', ch); delete S.entregas[ch]; } catch (e) { /* tenta na próxima */ }
    }
  }
  function abrirEntrega(chave) {
    const e = S.entregas[chave];
    if (!e) { toast('Arquivo ainda não está no aparelho.', 'erro'); return; }
    // só PDF e fotos abrem na tela; o resto é apenas baixado (e o que o navegador executaria vai como arquivo comum)
    const blob = L.executaNoNavegador(e.mime) ? new Blob([e.blob], { type: 'application/octet-stream' }) : e.blob;
    const url = URL.createObjectURL(blob);
    if (L.abreNoNavegador(e.mime)) window.open(url, '_blank');
    else { const a = h('a', { href: url, download: e.nome }); document.body.append(a); a.click(); a.remove(); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
  async function compartilharEntrega(chave) {
    const e = S.entregas[chave];
    if (!e) return;
    const arquivo = new File([e.blob], e.nome, { type: e.mime });
    try {
      if (navigator.canShare && navigator.canShare({ files: [arquivo] })) await navigator.share({ files: [arquivo], title: e.nome });
      else abrirEntrega(chave);
    } catch (err) { if (err && err.name !== 'AbortError') toast('Não consegui compartilhar: ' + err.message, 'erro'); }
  }
  /* ---------- 2.4.0: Encaminhar / Imprimir (Projetos e Ambiental), arquivos do Ambiental no aparelho ---------- */
  /** Registro leve "uso" (quem encaminhou/imprimiu o quê) — vai ao escritório como uma ação concluída; não repete em 10 minutos. */
  async function registrarUso(n, acao, origem, nome) {
    if (!n || !n.srv || !S.vendedor || L.usoRepetido(S.registros, n.id, acao, nome, Date.now())) return;
    const reg = L.registroUso({ id: L.gerarId(), acao, origem, arquivo: nome, vendedor: S.vendedor, criadoEm: new Date().toISOString(), negocioId: n.id,
      nomeNegocio: L.rotuloNegocio(n), cliente: n.cliente, fazenda: n.fazenda, municipio: n.municipio });
    try { await DB.salvarRegistro(reg, []); S.registros.push(reg); recomputar(); atualizarTopo(); enviarPendentes(); } catch (e) { /* o uso é só registro: não atrapalha o vendedor */ }
  }
  function baixarParaComputador(e) {
    const url = URL.createObjectURL(new Blob([e.blob], { type: 'application/octet-stream' }));
    const a = h('a', { href: url, download: e.nome }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 120000);
  }
  /** Encaminhar: no celular abre o "compartilhar" (WhatsApp, e-mail…); no computador sem esse recurso, baixa o arquivo para anexar. */
  async function encaminharArquivo(chave, n, origem) {
    const e = S.entregas[chave];
    if (!e) { toast('Arquivo ainda não está no aparelho.', 'erro'); return; }
    const arquivo = new File([e.blob], e.nome, { type: L.executaNoNavegador(e.mime) ? 'application/octet-stream' : e.mime });
    try {
      if (navigator.canShare && navigator.canShare({ files: [arquivo] })) await navigator.share({ files: [arquivo], title: e.nome });
      else { baixarParaComputador(e); toast('Arquivo baixado: anexe no e-mail ou na conversa.'); }
      registrarUso(n, 'encaminhar', origem, e.nome);
    } catch (err) { if (err && err.name !== 'AbortError') toast('Não consegui encaminhar: ' + err.message, 'erro'); }
  }
  /** Imprimir (só PDF e foto): no computador abre a janela de impressão; no celular abre o arquivo para imprimir pelo visualizador. */
  function imprimirArquivo(chave, n, origem) {
    const e = S.entregas[chave];
    if (!e) { toast('Arquivo ainda não está no aparelho.', 'erro'); return; }
    if (!L.podeImprimir(e.mime)) { toast('Só PDF e foto podem ser impressos por aqui. Use Encaminhar.', 'erro'); return; }
    const url = URL.createObjectURL(e.blob);
    const celular = L.ehCelular(navigator.userAgent, navigator.maxTouchPoints > 1 && !matchMedia('(pointer: fine)').matches);
    if (celular) {
      window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 120000);
    } else {
      const fr = document.createElement('iframe');
      fr.className = 'quadro-impressao';
      fr.title = 'Impressão';
      const fim = () => setTimeout(() => { fr.remove(); URL.revokeObjectURL(url); }, 120000);
      const imprimir = () => { try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch (x) { window.open(url, '_blank'); } fim(); };
      if (/^image\//.test(e.mime)) {
        document.body.append(fr);
        const d = fr.contentDocument;
        const img = d.createElement('img');
        img.style.maxWidth = '100%';
        img.onload = imprimir;
        img.src = url;
        d.body.append(img);
      } else {
        fr.addEventListener('load', imprimir, { once: true });
        fr.src = url;
        document.body.append(fr);
      }
    }
    registrarUso(n, 'imprimir', origem, e.nome);
  }
  /** Botões de um arquivo já no aparelho: Abrir, Encaminhar, Imprimir. */
  const botoesArquivo = (chave, n, origem) => {
    const e = S.entregas[chave];
    return [
      h('button', { class: 'btn pequeno primario', type: 'button', 'data-acao': 'abrir-entrega', onclick: () => abrirEntrega(chave) }, 'Abrir'),
      h('button', { class: 'btn pequeno', type: 'button', 'data-acao': 'encaminhar', onclick: () => encaminharArquivo(chave, n, origem) }, 'Encaminhar'),
      e && L.podeImprimir(e.mime) ? h('button', { class: 'btn pequeno', type: 'button', 'data-acao': 'imprimir', onclick: () => imprimirArquivo(chave, n, origem) }, 'Imprimir') : null,
    ];
  };
  async function baixarArquivoAmb(n, a) {
    const j = await postar({ acao: 'entregavel', id: a.id });
    const blob = b64ParaBlob(j.b64, j.mime || a.mime);
    const meta = { chave: L.chaveAmb(n.id, a.id), negocioId: n.id, slot: 'amb_' + a.id, nome: a.nome || j.nome || 'arquivo', id: a.id, mime: blob.type, bytes: blob.size, baixadoEm: new Date().toISOString(), blob };
    await DB.put('entregaveis', meta);
    S.entregas[meta.chave] = meta;
  }
  /** "Último envio à engenharia: data · nomes" (o que o escritório recebeu; recusado = não passou na conferência de segurança). */
  function linhaEnvio(x, titulo, id) {
    if (!x) return null;
    return h('div', { class: 'envio-linha', id },
      h('div', { class: 'acum-tit' }, titulo + (x.pendente ? ' — aguardando o escritório liberar' : '')),
      h('div', null, L.textoEnvio(x) + (x.por ? ' · ' + x.por : '')),
      x.itens.some((i) => i.recusado) ? h('div', { class: 'ajuda msg-erro' }, 'O que está como recusado não chegou: mande em outro formato (ex.: PDF) ou salve sem macros.') : null);
  }
  function cardEnvioEng(n) {
    const x = n.envios && n.envios.eng;
    return x ? h('div', { class: 'card', id: 'ficha-envio-eng' }, h('h2', null, 'Enviado à engenharia'), linhaEnvio(x, 'Último envio', 'envio-eng')) : null;
  }

  /* ---------- 2.4.0: caixa "Informação para o Ambiental" — arquivos, foto e pontos de GPS ---------- */
  async function adicionarAmbiental(files) {
    let n = 0;
    const recusados = [];
    for (const f of Array.prototype.slice.call(files || [])) {
      const c = L.classificarAmbiental(f.name, f.type, f.size);
      if (c.erro) { recusados.push(f.name + ': ' + c.erro); continue; }
      try {
        if (c.foto) {
          const blob = await comprimirFoto(f);
          const erro = L.erroAnexo('foto', f.name, blob.size);
          if (erro) { recusados.push(f.name + ': ' + erro); continue; }
          S.draft.anexos.push({ id: L.gerarId(), tipo: 'ambiental', foto: true, nomeOriginal: f.name, mime: 'image/jpeg', blob, bytes: blob.size });
        } else {
          if (c.ext !== 'kml' && c.ext !== 'kmz') {
            const erro = L.erroConteudo(c.ext, new Uint8Array(await f.arrayBuffer()));
            if (erro) { recusados.push(f.name + ': ' + erro); continue; }
          }
          S.draft.anexos.push({ id: L.gerarId(), tipo: 'ambiental', nomeOriginal: f.name, mime: c.ext === 'kml' || c.ext === 'kmz' ? (f.type || 'application/octet-stream') : c.mime, blob: f, bytes: f.size });
        }
        n++;
      } catch (e) { recusados.push(f.name + ': ' + String((e && e.message) || e)); }
    }
    if (recusados.length) toast('Não anexado — ' + recusados.join(' · '), 'erro');
    else if (n) toast(n + (n === 1 ? ' arquivo para o Ambiental ✓' : ' arquivos para o Ambiental ✓'));
    if (n) { (S.draft.abertos || (S.draft.abertos = {})).ambiental = true; agendarRascunho(); renderVisita(); }
  }
  /** Um ponto por toque, sem precisar de internet (só o GPS do aparelho). */
  function coletarPontoAmb() {
    const pts = S.draft.ambPontos || (S.draft.ambPontos = []);
    if (pts.length >= L.MAX_PONTOS_AMB) { toast('No máximo ' + L.MAX_PONTOS_AMB + ' pontos por anotação.', 'erro'); return; }
    if (!navigator.geolocation) { toast('Este aparelho não tem GPS disponível no navegador.', 'erro'); return; }
    const rotulo = window.prompt('Nome do ponto (ex.: captação, barramento, sede, divisa):', 'Ponto ' + (pts.length + 1));
    if (rotulo === null) return;
    toast('Pegando o ponto… fique parado alguns segundos.');
    navigator.geolocation.getCurrentPosition((p) => {
      const pt = L.pontoAmb(p.coords.latitude, p.coords.longitude, p.coords.accuracy, rotulo || 'Ponto ' + (pts.length + 1), new Date().toISOString());
      if (!pt) { toast('O GPS não devolveu um ponto válido. Tente de novo.', 'erro'); return; }
      pts.push(pt);
      (S.draft.abertos || (S.draft.abertos = {})).ambiental = true;
      agendarRascunho(); renderVisita();
      toast('Ponto "' + pt.rotulo + '" guardado ✓' + (pt.prec !== null ? ' (±' + pt.prec + ' m)' : ''));
    }, (err) => {
      toast(err && err.code === 1 ? 'O GPS está bloqueado para este app. Libere a localização nas permissões do navegador.' : 'Não consegui o ponto. Vá para céu aberto e tente de novo.', 'erro');
    }, { enableHighAccuracy: true, timeout: 45000, maximumAge: 0 });
  }
  function removerPontoAmb(i) {
    (S.draft.ambPontos || []).splice(i, 1);
    agendarRascunho(); renderVisita();
  }
  function blocoAmbiental() {
    const arq = h('input', { type: 'file', id: 'in-amb-arquivos', multiple: true, onchange: (e) => { adicionarAmbiental(e.target.files); e.target.value = ''; } });
    const cam = h('input', { type: 'file', id: 'in-amb-camera', accept: 'image/*', capture: 'environment', onchange: (e) => { adicionarAmbiental(e.target.files); e.target.value = ''; } });
    const itens = S.draft.anexos.filter((a) => a.tipo === 'ambiental');
    const pts = S.draft.ambPontos || [];
    return h('div', { class: 'amb-anexos', id: 'amb-anexos' },
      h('div', { class: 'arquivo-linha' },
        h('button', { class: 'btn', type: 'button', id: 'btn-amb-arquivos', onclick: () => arq.click() }, '📎 Anexar arquivos'),
        h('button', { class: 'btn', type: 'button', id: 'btn-amb-camera', onclick: () => cam.click() }, '📷 Tirar foto'),
        h('button', { class: 'btn', type: 'button', id: 'btn-amb-ponto', onclick: coletarPontoAmb }, '📍 Coletar ponto GPS'),
        arq, cam),
      h('p', { class: 'ajuda' }, 'KML/KMZ, PDF, foto ou print de tela, Word (.docx), Excel (.xlsx), DWG — até 12 MB cada, com as mesmas regras de segurança dos anexos da engenharia. Pontos: até ' + L.MAX_PONTOS_AMB + ', funcionam sem internet.'),
      itens.length ? h('div', { class: 'anexos' }, itens.map((a) => linhaArquivo(a, !!a.foto))) : null,
      pts.length ? h('div', { class: 'amb-pontos', id: 'amb-pontos' }, pts.map((p, i) => h('div', { class: 'anexo', 'data-ponto': i },
        h('span', { class: 'mini ico' }, '📍'),
        h('div', { class: 'anexo-txt' }, h('div', { class: 'anexo-nome' }, p.rotulo),
          h('div', { class: 'ajuda' }, p.lat.toFixed(6) + ', ' + p.lng.toFixed(6) + ' · ' + L.gms(p.lat, 'N', 'S') + ' ' + L.gms(p.lng, 'E', 'W') + (p.prec !== null ? ' · ±' + p.prec + ' m' : ''))),
        h('button', { class: 'btn pequeno perigo', type: 'button', onclick: () => removerPontoAmb(i) }, 'Remover')))) : null);
  }
  /** Ficha: arquivos que o Ambiental mandou (no aparelho; abrir, encaminhar, imprimir). */
  function listaArquivosAmb(n, novos) {
    const arqs = (n.amb && n.amb.arquivos) || [];
    if (!arqs.length) return null;
    const pend = L.ambPendente(n, S.entregas);
    return h('div', { class: 'amb-arqs', id: 'amb-arquivos' }, h('div', { class: 'acum-tit' }, 'Arquivos do Ambiental (' + arqs.length + ')'),
      arqs.map((a) => {
        const ch = L.chaveAmb(n.id, a.id), g = S.entregas[ch], ok = !!g && g.id === a.id;
        return h('div', { class: 'entrega-linha', 'data-amb-arquivo': a.id },
          h('div', { class: 'entrega-nome' }, a.nome, novos[a.id] ? h('span', { class: 'estado amb' }, ' novo') : null),
          h('div', { class: 'ajuda' }, [a.quando, a.de ? 'por ' + a.de : '', a.bytes ? L.fmtBytes(a.bytes) : ''].filter(Boolean).join(' · ')),
          h('div', { class: 'reg-acoes' }, ok ? h('span', { class: 'estado ok' }, 'no aparelho ✓') : h('span', { class: 'estado atencao' }, S.baixando ? 'baixando…' : 'ainda não baixado'),
            ok ? botoesArquivo(ch, n, 'ambiental') : null));
      }),
      pend.length ? h('div', { class: 'reg-acoes' }, h('button', { class: 'btn primario', type: 'button', id: 'btn-baixar-amb', disabled: S.baixando ? true : null, onclick: () => baixarPendentes(n, true) }, S.baixando ? 'Baixando…' : 'Baixar ' + (pend.length > 1 ? 'tudo (' + pend.length + ')' : 'arquivo'))) : null);
  }

  function cardEntrega(n, titulo) {
    const itens = L.itensEntrega(n);
    if (!itens.length) return h('div', { class: 'card', id: 'card-entrega' }, h('h2', null, titulo), h('p', { class: 'ajuda' }, 'A engenharia ainda não entregou arquivos para este negócio.'));
    const pend = L.entregaPendente(n, S.entregas);
    const linhas = itens.map((i) => {
      const ch = L.chaveEntrega(n.id, i.slot), g = S.entregas[ch], ok = !!g && g.id === i.id;
      return h('div', { class: 'entrega-linha', 'data-slot': i.slot },
        h('div', { class: 'entrega-nome' }, L.rotuloSlot(i.slot)),
        h('div', { class: 'ajuda' }, (i.nome || '') + (i.bytes ? ' · ' + L.fmtBytes(i.bytes) : '')),
        h('div', { class: 'reg-acoes' },
          ok ? h('span', { class: 'estado ok' }, 'no aparelho ✓') : h('span', { class: 'estado atencao' }, S.baixando ? 'baixando…' : 'ainda não baixado'),
          ok ? botoesArquivo(ch, n, 'projetos') : null));
    });
    const quando = n.entrega && n.entrega.quando ? ' · entregue em ' + L.fmtQuando(n.entrega.quando) : '';
    return h('div', { class: 'card', id: 'card-entrega' }, h('h2', null, titulo),
      h('div', { class: 'ajuda' }, 'Entrega v' + (n.entrega.versao || 1) + quando + '. Depois de baixados, os arquivos abrem sem internet. Encaminhar e Imprimir ficam registrados no histórico do negócio.'),
      linhas,
      pend.length ? h('div', { class: 'reg-acoes' }, h('button', { class: 'btn primario', type: 'button', id: 'btn-baixar-entrega', disabled: S.baixando ? true : null, onclick: () => baixarPendentes(n, true) }, S.baixando ? 'Baixando…' : 'Baixar ' + (pend.length > 1 ? 'tudo (' + pend.length + ')' : 'arquivo'))) : null,
      S.baixaErro ? h('div', { class: 'ajuda msg-erro' }, 'Último erro: ' + S.baixaErro) : null);
  }
  /** Atualiza as telas que mostram arquivos entregues, sem mexer no formulário em digitação. */
  function refrescarEntregas() {
    if (S.tela === 'ficha') renderFicha();
    else if (S.tela === 'visita') { const c = $('#card-entrega'); if (c && S.draft.negocioSel && negocioPorId(S.draft.negocioSel)) c.replaceWith(cardEntrega(negocioPorId(S.draft.negocioSel), 'Arquivos recebidos de Projetos')); }
    else if (S.tela === 'config') renderConfig();
  }

  /* ---------- avisos de alteração (escritório/administrador) com "Ciente" ---------- */
  const avisosPend = () => L.avisosPendentes(S.avisos, S.vistos);
  const negocioDoAviso = (a) => S.lista.find((n) => L.avisosDoNegocio([a], n).length) || null;
  function marcarCiente(ids) {
    (Array.isArray(ids) ? ids : [ids]).forEach((id) => { S.vistos[id] = true; });
    const lista = Object.keys(S.vistos).slice(-400);
    S.vistos = {};
    lista.forEach((k) => { S.vistos[k] = true; });
    DB.put('meta', lista, 'avisos_vistos').catch(() => {});
    renderTudo();
  }
  function linhaAviso(a, comNegocio) {
    const t = L.textoAviso(a);
    const n = comNegocio ? negocioDoAviso(a) : null;
    return h('div', { class: 'linha-acao aviso', 'data-aviso': a.id },
      comNegocio ? h('strong', null, n ? L.rotuloNegocio(n) : (a.rotulo || 'Negócio')) : null,
      h('span', null, t.titulo + (t.quando ? ' · ' + t.quando : '')),
      t.detalhe ? h('span', null, t.detalhe) : null,
      h('div', { class: 'reg-acoes' },
        n ? h('button', { class: 'btn pequeno', type: 'button', 'data-acao': 'ver-negocio', onclick: () => abrirFicha(n.id, S.tela) }, 'Ver negócio') : null,
        h('button', { class: 'btn pequeno primario', type: 'button', 'data-acao': 'ciente', onclick: () => marcarCiente(a.id) }, 'Ciente')));
  }
  function cardAvisos(avisos, o) {
    if (!avisos.length) return null;
    const vis = o.limite ? avisos.slice(0, o.limite) : avisos;
    return h('div', { class: 'card em-andamento', id: o.id },
      h('h2', null, o.titulo + ' (' + avisos.length + ')'),
      vis.map((a) => linhaAviso(a, o.comNegocio)),
      avisos.length > 1 ? h('button', { class: 'link', type: 'button', 'data-acao': 'ciente-todos', onclick: () => marcarCiente(avisos.map((a) => a.id)) }, 'Ciente em todos (' + avisos.length + ')') : null);
  }

  /* ---------- peças de lista ---------- */
  function tagData(data) {
    const e = L.acaoVencida(data);
    return e === 'vencida' ? h('span', { class: 'estado erro' }, 'vencida') : e === 'hoje' ? h('span', { class: 'estado atencao' }, 'hoje') : null;
  }
  /** Valores do negócio sempre com o custo por hectare: projeto vigente, valor apresentado e valor fechado. */
  function linhasValores(n) {
    const c = n.campos || {}, area = L.areaDoNegocio(n), out = [];
    if (L.temValorProjeto(n.projeto)) { const rs = L.valorPorHa(n.projeto); out.push('Projeto: ' + L.fmtReais(n.projeto.valor_total) + (rs ? ' · ' + L.fmtReais(rs) + '/ha' : ' · R$/ha: sem área do projeto')); }
    if (typeof c.valor_apresentado === 'number' && c.valor_apresentado > 0) out.push('Apresentado: ' + L.valorComHa(c.valor_apresentado, area));
    if (typeof c.valor_fechado === 'number' && c.valor_fechado > 0) out.push('Fechado: ' + L.valorComHa(c.valor_fechado, area));
    return out;
  }
  /** Lista longa em partes: as primeiras e um botão "Mostrar mais". Preenche um contêiner que já existe. */
  function pintarPaginado(caixa, itens, fazer) {
    let lim = L.LISTA_PAGINA;
    const pintar = () => {
      const filhos = itens.slice(0, lim).map((x) => fazer(x));
      if (itens.length > lim) filhos.push(h('button', { class: 'btn', type: 'button', 'data-mais': '1', onclick: () => { lim = L.proximoLimite(lim, itens.length); pintar(); } }, 'Mostrar mais (' + (itens.length - lim) + ' restantes)'));
      caixa.replaceChildren(...filhos);
    };
    pintar();
  }
  function listaPaginada(itens, chave, fazer) {
    const caixa = h('div', { class: 'lista-itens', 'data-pag': chave });
    pintarPaginado(caixa, itens, fazer);
    return caixa;
  }
  function itemLista(n, o) {
    o = o || {};
    const c = n.campos || {};
    const e = L.etapaDe(n), sub = L.substatusDe(n);
    const nAvisos = L.avisosDoNegocio(avisosPend(), n).length;
    const aoClicar = o.destino ? () => iniciarVisita(n.id, o.destino) : () => abrirFicha(n.id, S.tela);
    return h('button', { type: 'button', class: 'neg', 'data-id': n.id, onclick: aoClicar },
      h('div', { class: 'neg-nome' }, L.rotuloNegocio(n)),
      h('div', { class: 'neg-linha' },
        e && !o.semEtapa ? h('span', { class: 'estado' }, L.rotuloEtapa(e)) : null,
        sub ? h('span', { class: 'estado ' + (sub === L.SUB_PRONTO ? 'ok' : 'atencao'), 'data-selo': 'situacao' }, sub) : null,
        nAvisos ? h('span', { class: 'estado atencao', 'data-selo': 'alterado' }, 'alterado pelo escritório') : null,
        L.novidadesAmb(n, ambVisto()).length ? h('span', { class: 'estado amb', 'data-selo': 'ambiental' }, L.mensagensAmbNovas(n, ambVisto()).length ? '📩 mensagem do Ambiental' : '📎 arquivo do Ambiental') : null,
        n.amb && n.amb.arquivado ? h('span', { class: 'estado', 'data-selo': 'amb-arquivado' }, 'Ambiental: processo arquivado') : null,
        !n.srv ? h('span', { class: 'estado atencao' }, 'aguardando liberação') : null,
        foraDaCarteira(n.id) ? h('span', { class: 'estado atencao', 'data-selo': 'fora' }, 'fora da carteira do escritório') : null,
        n.srv && n.naoLiberadas.length ? h('span', { class: 'estado atencao' }, n.naoLiberadas.length + ' visita' + (n.naoLiberadas.length > 1 ? 's' : '') + ' não liberada' + (n.naoLiberadas.length > 1 ? 's' : '')) : null,
        L.itensEntrega(n).length && L.projetoPronto(n) ? h('span', { class: 'estado ok' }, L.itensEntrega(n).length + ' arquivo' + (L.itensEntrega(n).length > 1 ? 's' : '') + ' de Projetos') : null),
      linhasValores(n).map((t) => h('div', { class: 'neg-proj' }, t)),
      linhaAcao(n));
  }
  const listaVazia = (txt) => h('div', { class: 'vazio pequeno' }, txt);

  /* ---------- tela: Funil (início) ---------- */
  const ICONE_ETAPA = { 'Prospecção': '🌱', 'Oportunidade Mapeada': '📍', 'Projetos': '📐', 'Apresentação': '🎯', 'Negociação': '🤝', 'Fechamento': '✅', 'Perdidos': '✖', 'Arquivado': '🗄' };
  function abrirEtapa(e) { S.etapaTela = e; mostrarTela('etapa'); }

  function renderFunil() {
    const raiz = $('#view-funil');
    const venc = L.acoesVencidas(S.lista);
    const nAbertas = L.ultimasAcoes(S.lista).length;
    const cont = L.contagemPorEtapa(S.lista), sub = L.subListasProjetos(S.lista);
    const emAndamento = S.draft && S.draft.negocioSel && S.draft.destino && draftTemConteudo();
    const nomeAndamento = emAndamento ? (S.draft.negocioSel === 'NOVO' ? 'novo negócio' : (negocioPorId(S.draft.negocioSel) ? L.rotuloNegocio(negocioPorId(S.draft.negocioSel)) : 'negócio')) + ' · ' + S.draft.destino : '';
    const cartoes = L.ETAPAS.map((e) => {
      const nAbaixo = e.v === 'Projetos' && cont.Projetos ? sub.aguardando.length + ' aguardando · ' + sub.pronto.length + ' pronto' + (sub.pronto.length === 1 ? '' : 's') : '';
      return h('button', { type: 'button', class: 'etapa-card' + (cont[e.v] ? '' : ' vazia'), 'data-etapa': e.v, onclick: () => abrirEtapa(e.v) },
        h('span', { class: 'etapa-num' }, ICONE_ETAPA[e.v] + ' ' + e.n),
        h('span', { class: 'etapa-nome' }, e.t),
        h('span', { class: 'etapa-cont', 'data-cont': e.v }, String(cont[e.v])),
        nAbaixo ? h('span', { class: 'etapa-sub' }, nAbaixo) : null);
    });
    montar(raiz,
      h('div', { class: 'card' },
        h('div', { class: 'reg-acoes' },
          h('button', { class: 'btn', id: 'btn-sync', type: 'button', onclick: () => { sincronizar(true); enviarPendentes(); } }, '↻ Atualizar')),
        h('div', { class: 'ajuda', id: 'sync-info' }, textoSync()),
        S.lista.length ? h('button', { class: 'link', type: 'button', id: 'btn-ver-tudo', onclick: () => { S.filtro = { busca: '', municipio: '', etapa: '', vencidas: false, ultimas: false }; mostrarTela('lista'); } },
          'Ver tudo: ' + S.lista.length + ' negócio' + (S.lista.length === 1 ? '' : 's') + ' no aparelho, com o histórico') : null,
        nAbertas ? h('button', { class: 'link', type: 'button', id: 'btn-ultimas-acoes', onclick: () => { S.filtro = { busca: '', municipio: '', etapa: '', vencidas: false, ultimas: true }; mostrarTela('lista'); } },
          'Últimas ações abertas: ' + nAbertas) : null),
      cardAvisos(avisosPend(), { id: 'card-avisos', titulo: 'Avisos do escritório', comNegocio: true, limite: 5 }),
      cardMsgAmbiental(),
      emAndamento ? h('div', { class: 'card em-andamento', id: 'card-andamento' }, h('h2', null, 'Visita em andamento'), h('div', null, nomeAndamento),
        h('div', { class: 'reg-acoes' }, h('button', { class: 'btn primario pequeno', type: 'button', id: 'btn-continuar', onclick: () => iniciarVisita(S.draft.negocioSel, S.draft.destino) }, 'Continuar'),
          h('button', { class: 'btn pequeno perigo', type: 'button', onclick: () => { descartarVisita(); } }, 'Descartar'))) : null,
      venc.length ? h('div', { class: 'card alerta-acoes', id: 'card-vencidas' }, h('h2', null, 'Ações vencidas ou de hoje (' + venc.length + ')'),
        venc.slice(0, 5).map((x) => h('button', { type: 'button', class: 'linha-acao', 'data-id': x.n.id, onclick: () => abrirFicha(x.n.id, 'funil') },
          h('strong', null, L.rotuloNegocio(x.n)),
          h('span', null, (x.n.campos.proxima_acao || 'Próxima ação') + ' · ' + L.fmtDataBR(x.n.campos.proxima_acao_data) + ' ', tagData(x.n.campos.proxima_acao_data)))),
        venc.length > 5 ? h('button', { class: 'link', type: 'button', onclick: () => { S.filtro = { busca: '', municipio: '', etapa: '', vencidas: true, ultimas: false }; mostrarTela('lista'); } }, 'Ver todas (' + venc.length + ')') : null) : null,
      h('div', { class: 'funil-titulo' }, 'Funil de vendas', h('span', { class: 'ajuda' }, ' · toque na etapa')),
      h('div', { class: 'funil-grade', id: 'funil-grade' }, cartoes),
      cont[''] ? h('button', { type: 'button', class: 'etapa-card sem-etapa', 'data-etapa': '', onclick: () => abrirEtapa('') },
        h('span', { class: 'etapa-nome' }, 'Sem etapa definida'), h('span', { class: 'etapa-cont' }, String(cont['']))) : null,
      !S.lista.length ? listaVazia('Nenhum negócio ainda. Toque em Prospecção para criar o primeiro, ou aguarde o escritório enviar a sua carteira.') : null);
  }

  /** Funil: negócios com mensagem nova do Ambiental (2.3.0). */
  function cardMsgAmbiental() {
    const lista = L.negociosComMsgAmb(S.lista, ambVisto());
    if (!lista.length) return null;
    return h('div', { class: 'card alerta-amb', id: 'card-amb' }, h('h2', null, '📩 Novidade do Ambiental (' + lista.length + ')'),
      lista.slice(0, 5).map((n) => { const m = L.novidadesAmb(n, ambVisto())[0];
        return h('button', { type: 'button', class: 'linha-acao', 'data-id': n.id, onclick: () => abrirFicha(n.id, 'funil') },
          h('strong', null, L.rotuloNegocio(n)), h('span', null, (m.de ? m.de + ' · ' : '') + m.quando)); }),
      lista.length > 5 ? h('button', { class: 'link', type: 'button', id: 'btn-amb-todas', onclick: () => { S.filtro = { busca: '', municipio: '', etapa: '', vencidas: false, ultimas: false, ambNovas: true }; mostrarTela('lista'); } }, 'Ver todas (' + lista.length + ')') : null);
  }

  /* ---------- tela: uma etapa do funil ---------- */
  const TITULO_LISTA = { 'Prospecção': 'Lista Prospecção', 'Oportunidade Mapeada': 'Em Oportunidade Mapeada', 'Projetos': 'Em Projetos', 'Apresentação': 'Já em Apresentação',
    'Negociação': 'Em Negociação', 'Fechamento': 'Negócios fechados', 'Perdidos': 'Lista de perdidos', 'Arquivado': 'Lista de arquivados' };
  function renderEtapa() {
    const raiz = $('#view-etapa');
    const e = S.etapaTela;
    const voltar = h('div', { class: 'barra-voltar' }, h('button', { class: 'btn pequeno', type: 'button', id: 'btn-etapa-voltar', onclick: () => mostrarTela('funil') }, '← Funil'));
    if (e === '') {
      montar(raiz, voltar, h('div', { class: 'card' }, h('h2', null, 'Sem etapa definida'), h('p', { class: 'ajuda' }, 'Negócios que ainda não têm etapa no funil. Abra o negócio e escolha para onde ele vai.'),
        L.negociosSemEtapa(S.lista).map((n) => itemLista(n, { semEtapa: true }))));
      return;
    }
    const def = L.ETAPAS.find((x) => x.v === e);
    const grupos = L.origensDaEtapa(S.lista, e);
    const emEtapa = L.negociosDaEtapa(S.lista, e);
    const blocos = [];
    if (e === 'Prospecção') blocos.push(h('div', { class: 'card' }, h('button', { class: 'btn grande primario', id: 'btn-novo-negocio', type: 'button', onclick: () => iniciarVisita('NOVO', 'Prospecção') }, '➕ Criar novo negócio')));
    grupos.forEach((g, i) => {
      blocos.push(h('div', { class: 'card grupo', 'data-grupo': g.titulo },
        h('h2', null, g.titulo + ' (' + g.itens.length + ')'),
        g.itens.length ? listaPaginada(g.itens, 'grupo-' + i, (n) => itemLista(n, { destino: e, semEtapa: g.de !== 'várias' && g.de !== 'Arquivado' ? true : false })) : listaVazia('Nenhum negócio aqui.'),
        g.ocultos ? h('p', { class: 'ajuda' }, g.ocultos + ' em Projetos ainda aguardando o projeto da engenharia (aparecem aqui quando o projeto ficar pronto).') : null));
    });
    if (e === 'Projetos') {
      const s = L.subListasProjetos(S.lista);
      blocos.push(h('div', { class: 'card grupo', 'data-grupo': 'Aguardando Projetos' }, h('h2', null, 'Aguardando Projetos (' + s.aguardando.length + ')'),
        s.aguardando.length ? h('div', { class: 'lista-itens' }, s.aguardando.map((n) => itemLista(n, { semEtapa: true }))) : listaVazia('Nenhum negócio aguardando a engenharia.')));
      blocos.push(h('div', { class: 'card grupo', 'data-grupo': 'Projeto Pronto' }, h('h2', null, 'Projeto pronto (' + s.pronto.length + ')'),
        s.pronto.length ? h('div', { class: 'lista-itens' }, s.pronto.map((n) => itemLista(n, { semEtapa: true }))) : listaVazia('Nenhum projeto pronto ainda.')));
    } else {
      blocos.push(h('div', { class: 'card grupo', 'data-grupo': TITULO_LISTA[e] }, h('h2', null, TITULO_LISTA[e] + ' (' + emEtapa.length + ')'),
        emEtapa.length ? listaPaginada(emEtapa, 'etapa', (n) => itemLista(n, { semEtapa: true })) : listaVazia('Nenhum negócio nesta etapa.')));
    }
    montar(raiz, voltar, h('div', { class: 'etapa-cabecalho' }, h('span', { class: 'etapa-num' }, ICONE_ETAPA[e] + ' ' + def.n), h('strong', null, def.t)), ...blocos);
  }

  /* ---------- tela: Negócios (busca e filtros sobre a carteira inteira) ---------- */
  /* ---------- próxima ação: aberta ou concluída (2.2.0) ---------- */
  /** Linha da próxima ação no cartão do negócio: aberta (com vencida/hoje) ou concluída. */
  function linhaAcao(n) {
    const a = L.acaoDoNegocio(n);
    if (!a) return null;
    const txt = (a.texto || 'Próxima ação') + (a.data ? ' · ' + L.fmtDataBR(a.data) : '');
    if (a.concluida) return h('div', { class: 'neg-acao feita', 'data-acao-estado': 'concluida' }, '✓ ' + txt + ' · concluída');
    return h('div', { class: 'neg-acao', 'data-acao-estado': a.estado }, '➜ ' + txt + ' ', tagData(a.data));
  }
  function botaoConcluir(n) {
    if (!L.acaoAberta(n)) return null;
    if (!n.srv) return h('div', { class: 'ajuda' }, 'O botão Concluída aparece quando o escritório liberar este negócio.');
    return h('button', { class: 'btn pequeno concluir', type: 'button', 'data-acao': 'concluir', onclick: () => concluirAcao(n.id) }, '✓ Concluída');
  }
  /** Item da lista em "Últimas ações": o negócio + o botão Concluída. */
  const itemComAcao = (n) => h('div', { class: 'neg-com-acao', 'data-id': n.id }, itemLista(n), botaoConcluir(n));
  /** Marca a próxima ação como concluída: registro leve (tipoRegistro "acao"), sem arquivo; vai para o escritório como qualquer envio. */
  async function concluirAcao(id) {
    const n = negocioPorId(id);
    const a = n && L.acaoAberta(n);
    if (!a || !n.srv) return;
    if (!S.vendedor) { pedirVendedor(); return; }
    if (!confirm('Marcar como concluída a ação "' + (a.texto || 'sem texto') + '"' + (a.data ? ' (' + L.fmtDataBR(a.data) + ')' : '') + '?')) return;
    const agora = new Date();
    const reg = {
      esquema: 1, id: L.gerarId(), versaoApp: L.APP_VERSAO, tipoRegistro: 'acao',
      nomeRelatorio: 'Ação concluída - ' + L.nomeRelatorio({ vendedor: S.vendedor, cliente: n.cliente, fazenda: n.fazenda, municipio: n.municipio, data: agora }),
      vendedor: S.vendedor, criadoEm: agora.toISOString(), negocioId: n.id, prospectNovo: false,
      identificacao: { cliente: n.cliente, fazenda: n.fazenda, municipio: n.municipio, telefone: '', porVoz: {} },
      gps: null, campos: { acao_status: L.ACAO_CONCLUIDA, acao_ref: a.ref }, audios: {}, pdf: null,
      status: 'pendente', enviados: {}, tentativas: 0, ultimoErro: '', bytes: 0,
    };
    try {
      await DB.salvarRegistro(reg, []);
      S.registros.push(reg);
      recomputar();
      toast('Ação concluída ✓ — pendente de envio');
      renderTudo();
      enviarPendentes();
    } catch (e) { toast('Não consegui salvar: ' + (e && e.message ? e.message : e), 'erro'); }
  }
  function cardAcaoFicha(n) {
    const a = L.acaoDoNegocio(n);
    if (!a) return null;
    const cc = a.concluida;
    return h('div', { class: 'card', id: 'ficha-acao', 'data-acao-estado': cc ? 'concluida' : a.estado }, h('h2', null, 'Próxima ação'),
      h('div', null, a.texto || '—'),
      a.data ? h('div', { class: 'ajuda' }, 'Para ' + L.fmtDataBR(a.data) + ' ', cc ? null : tagData(a.data)) : null,
      cc ? h('div', { class: 'estado ok', id: 'acao-concluida' }, '✓ Concluída' + (cc.pendente ? ' — aguardando envio ao escritório' : (cc.em ? ' em ' + cc.em : '') + (cc.por ? ' por ' + cc.por : '')))
        : h('div', { class: 'reg-acoes' }, botaoConcluir(n)));
  }
  /** Ficha: situação no CRM – Ambiental, mensagens e anotações (com quem recebeu). Marca as mensagens como vistas. (2.3.0) */
  const TOM_AMB = { 'Novo': 'atencao', 'Recebido': 'ok', 'Em andamento': 'atencao', 'Aguardando vendedor': 'alerta', 'Concluído': 'ok', 'Processo arquivado': '' };
  function cardAmbientalFicha(n) {
    const notas = L.notasDoNegocio(n, 'ambiental');
    const a = n.amb;
    const envAmb = n.envios && n.envios.amb;
    if (!notas.length && !a && !envAmb) return null;
    const novas = L.mensagensAmbNovas(n, ambVisto());
    const idsNovas = {};
    novas.forEach((m) => { idsNovas[m.id + '|' + m.em] = true; });
    const arqNovos = {};
    L.novidadesAmb(n, ambVisto()).forEach((x) => { if (x.arquivo) arqNovos[x.id] = true; });
    const resp = acoesDoNegocio(n).find((x) => x.atualizar);
    let sit = null;
    if (a && a.situacao) {
      const det = a.situacao === 'Novo' ? 'aguardando a equipe do Ambiental receber'
        : (a.por ? 'por ' + a.por : '') + (a.desde ? (a.por ? ' · ' : '') + a.desde : '');
      sit = h('div', { class: 'amb-sit', id: 'amb-situacao' }, h('span', { class: 'estado ' + (TOM_AMB[a.situacao] || ''), 'data-amb': a.situacao }, a.situacao), det ? ' ' + det : '',
        a.arquivado ? h('div', { class: 'amb-arquivado', id: 'amb-arquivado' }, h('div', { class: 'acum-tit' }, 'Motivo do arquivamento'), h('div', null, a.arquivado.motivo),
          h('div', { class: 'ajuda' }, 'Uma anotação nova não reabre sozinha: o Ambiental decide se retoma o processo.')) : null,
        a.resposta && !a.arquivado ? h('div', { class: 'ajuda' }, 'Sua anotação mais recente ainda não foi recebida pelo Ambiental.') : null);
    } else if (notas.some((x) => x.pendente)) sit = h('div', { class: 'ajuda', id: 'amb-situacao' }, 'Aguardando o envio ao escritório.');
    const card = h('div', { class: 'card', id: 'ficha-ambiental' }, h('h2', null, 'Ambiental'), sit,
      a && a.mensagens.length ? h('div', { class: 'amb-msgs', id: 'amb-msgs' }, h('div', { class: 'acum-tit' }, 'Mensagens do Ambiental (a mais recente primeiro)'),
        a.mensagens.map((m) => h('div', { class: 'amb-msg' + (idsNovas[m.id + '|' + m.em] ? ' nova' : '') },
          h('div', { class: 'acum-cab' }, m.quando + (m.de ? ' · ' + m.de : '') + (idsNovas[m.id + '|' + m.em] ? ' · nova' : '')), h('div', { class: 'acum-txt' }, m.texto)))) : null,
      resp ? h('div', { class: 'reg-acoes' }, h('button', { class: 'btn primario', type: 'button', id: 'btn-responder-amb', onclick: () => iniciarVisita(n.id, resp.destino, { abrir: 'ambiental' }) }, 'Responder ao Ambiental'))
        : h('div', { class: 'ajuda' }, 'Para responder, escolha a etapa do negócio (Funil) e use a caixa “Informação para o Ambiental”.'),
      listaArquivosAmb(n, arqNovos),
      linhaEnvio(envAmb, 'Enviados ao Ambiental', 'envio-amb'),
      notas.length ? h('div', { class: 'acum-ant' }, h('div', { class: 'acum-tit' }, 'Informação para o Ambiental (' + notas.length + ')'), notas.map(linhaNota)) : null);
    marcarAmbVisto(n);
    return card;
  }
  function cardNotasFicha(n, key, titulo) {
    const lista = L.notasDoNegocio(n, key);
    if (!lista.length) return null;
    return h('div', { class: 'card', id: 'ficha-' + key }, h('h2', null, titulo + ' (' + lista.length + ')'), lista.map(linhaNota));
  }

  const filtroAtivo = () => !!(S.filtro.busca || S.filtro.municipio || S.filtro.etapa || S.filtro.vencidas || S.filtro.ultimas || S.filtro.ambNovas);
  function renderItensLista() {
    const caixa = document.getElementById('lista-itens');
    if (!caixa) return;
    const vistos = L.filtrarNegocios(S.lista, Object.assign({}, S.filtro, { ambVisto: ambVisto() }));
    const cont = document.getElementById('lista-contagem');
    const lim = document.getElementById('btn-limpar-filtros');
    if (lim) lim.hidden = !filtroAtivo();
    if (cont) cont.textContent = filtroAtivo() ? vistos.length + ' de ' + S.lista.length + ' negócios' : S.lista.length + ' negócio' + (S.lista.length === 1 ? '' : 's');
    if (!S.lista.length) caixa.replaceChildren(h('div', { class: 'vazio' }, 'Nenhum negócio ainda. O escritório envia os negócios da sua carteira; ou crie um em Funil → Prospecção.'));
    else if (!vistos.length) caixa.replaceChildren(h('div', { class: 'vazio' }, 'Nenhum negócio com esses filtros.'));
    else pintarPaginado(caixa, vistos, (n) => (S.filtro.ultimas ? itemComAcao(n) : itemLista(n)));
  }
  function renderLista() {
    const raiz = $('#view-lista');
    const muns = L.municipiosDisponiveis(S.lista), etapas = L.etapasDisponiveis(S.lista);
    const busca = h('input', { type: 'text', id: 'busca', value: S.filtro.busca, placeholder: 'Buscar cliente, fazenda, município ou telefone', autocomplete: 'off', 'aria-label': 'Buscar negócio',
      oninput: (e) => { S.filtro.busca = e.target.value; renderItensLista(); } });
    const selMun = h('select', { id: 'f-municipio', 'aria-label': 'Filtrar por município', onchange: (e) => { S.filtro.municipio = e.target.value; renderLista(); } },
      h('option', { value: '' }, 'Todos os municípios'), muns.map((m) => h('option', { value: m }, m)));
    selMun.value = S.filtro.municipio;
    const selEt = h('select', { id: 'f-etapa', 'aria-label': 'Filtrar por etapa', onchange: (e) => { S.filtro.etapa = e.target.value; renderLista(); } },
      h('option', { value: '' }, 'Todas as etapas'), etapas.map((x) => h('option', { value: x.v }, x.t)));
    selEt.value = S.filtro.etapa;
    const chkU = h('input', { type: 'checkbox', id: 'f-ultimas', checked: S.filtro.ultimas ? true : null, onchange: (e) => { S.filtro.ultimas = e.target.checked; renderLista(); } });
    const chkV = h('input', { type: 'checkbox', id: 'f-vencidas', checked: S.filtro.vencidas ? true : null, onchange: (e) => { S.filtro.vencidas = e.target.checked; renderLista(); } });
    const temAmb = !!S.filtro.ambNovas || L.negociosComMsgAmb(S.lista, ambVisto()).length > 0;
    const chkA = temAmb ? h('input', { type: 'checkbox', id: 'f-amb', checked: S.filtro.ambNovas ? true : null, onchange: (e) => { S.filtro.ambNovas = e.target.checked; renderLista(); } }) : null;
    montar(raiz,
      h('div', { class: 'card filtros' }, busca,
        h('div', { class: 'filtros-linha' }, selMun, selEt),
        h('label', { class: 'check pequeno' }, chkV, h('span', null, 'Só ações vencidas ou de hoje')),
        h('label', { class: 'check pequeno' }, chkU, h('span', null, 'Últimas ações (abertas: vencidas, hoje, próximas, sem data)')),
        chkA ? h('label', { class: 'check pequeno' }, chkA, h('span', null, 'Só com novidade do Ambiental (mensagem ou arquivo)')) : null,
        h('button', { class: 'link', type: 'button', id: 'btn-limpar-filtros', hidden: !filtroAtivo(), onclick: () => { S.filtro = { busca: '', municipio: '', etapa: '', vencidas: false, ultimas: false }; renderLista(); } }, 'Limpar filtros')),
      h('div', { class: 'ajuda', id: 'lista-contagem' }),
      h('div', { id: 'lista-itens', class: 'lista-itens' }));
    renderItensLista();
  }

  /* ---------- tela: Ficha do negócio (somente leitura + ações do funil) ---------- */
  function abrirFicha(id, de) { S.fichaId = id; S.fichaDe = de === 'funil' || de === 'etapa' || de === 'lista' ? de : (S.fichaDe || 'lista'); mostrarTela('ficha'); }
  const linhaFicha = (rot, valor, extra) => (valor ? h('div', { class: 'lin' }, h('span', { class: 'k' }, rot), h('span', { class: 'v' }, valor, extra || null)) : null);
  const numOuNull = (x) => (typeof x === 'number' && isFinite(x) ? x : null);

  function cardProjeto(p) {
    if (!p) return null;
    const rs = L.valorPorHa(p);
    const fatos = [];
    if (numOuNull(p.area_ha) !== null) fatos.push(L.fmtNum(p.area_ha, 2) + ' ha');
    if (numOuNull(p.lances) !== null) fatos.push(p.lances + ' lances');
    if (numOuNull(p.n_pivos) !== null) fatos.push(p.n_pivos + (p.n_pivos === 1 ? ' pivô' : ' pivôs'));
    if (numOuNull(p.n_recalques)) fatos.push(p.n_recalques + (p.n_recalques === 1 ? ' recalque' : ' recalques'));
    if (numOuNull(p.n_equipamentos)) fatos.push(p.n_equipamentos + ' equipamento' + (p.n_equipamentos === 1 ? '' : 's'));
    const origem = p.importado ? 'Valor importado do CRM atual (sem a planilha de equipamentos).'
      : 'Projeto' + (p.versao ? ' v' + p.versao : '') + (p.data ? ' de ' + L.fmtDataBR(p.data) : '') + (p.tipo ? ' · ' + p.tipo : '');
    return h('div', { class: 'card', id: 'ficha-projeto' }, h('h2', null, 'Projeto vigente'),
      L.temValorProjeto(p) ? h('div', { class: 'proj-valores' },
        h('div', null, h('div', { class: 'proj-rot' }, 'Valor total'), h('div', { class: 'proj-num', id: 'proj-valor' }, L.fmtReais(p.valor_total))),
        h('div', null, h('div', { class: 'proj-rot' }, 'Custo por hectare'), h('div', { class: 'proj-num', id: 'proj-rsha' }, rs ? L.fmtReais(rs) + '/ha' : '—'))) : null,
      fatos.length ? h('div', { class: 'proj-fatos' }, fatos.join(' · ')) : null,
      h('div', { class: 'ajuda' }, origem));
  }

  /** Para onde o negócio pode ir: atualizar na etapa atual + as saídas do funil (etapa desconhecida: qualquer etapa aberta ou arquivar). */
  function acoesDoNegocio(n) {
    const e = L.etapaDe(n);
    const conhecida = L.ETAPA_NOMES.indexOf(e) >= 0;
    const destinos = conhecida ? L.destinosDoNegocio(n) : L.ETAPAS_ABERTAS.concat(['Arquivado']);
    return (conhecida ? [e] : []).concat(destinos).map((d) => ({ destino: d, texto: conhecida ? L.rotuloAcao(e, d) : 'Mover para ' + d, atualizar: d === e }));
  }
  const ORDEM_FICHA = ['etapa', 'substatus', 'captacao', 'previsao_contato', 'data_visita_prevista', 'responsavel', 'tipo_sistema', 'segmentacao', 'data_entrega_prevista', 'probabilidade',
    'previsao_compra', 'valor_apresentado', 'valor_fechado', 'concorrente', 'concorrente_nome', 'concorrente_valor', 'pagamento_tipo', 'pagamento_detalhe', 'motivo', 'origem', 'est_pivos', 'est_hectares'];
  const CONVERSA_FICHA = ['assunto', 'requisitos', 'energia_eletrica', 'implantacao', 'participantes', 'observacoes'];

  function renderFicha() {
    const raiz = $('#view-ficha');
    const n = negocioPorId(S.fichaId);
    const voltar = h('div', { class: 'barra-voltar' }, h('button', { class: 'btn pequeno', type: 'button', id: 'btn-ficha-voltar', onclick: () => { if (S.fichaDe === 'etapa' && S.etapaTela !== undefined) mostrarTela('etapa'); else mostrarTela(S.fichaDe === 'funil' ? 'funil' : 'lista'); } }, '← Voltar'));
    if (!n) { raiz.replaceChildren(voltar, h('div', { class: 'vazio' }, 'Negócio não encontrado neste aparelho.')); return; }
    const c = n.campos || {};
    const area = L.areaDoNegocio(n);
    const mapa = L.mapaLink(n.gps);
    const datas = n.srv ? [n.primeira, n.ultima] : [n.regs.length ? n.regs[0].criadoEm : '', n.regs.length ? n.regs[n.regs.length - 1].criadoEm : ''];
    const nVis = n.srv ? n.nVisitas : n.regs.length;
    const situacao = ORDEM_FICHA.map((k) => { const d = L.campoPorChave(k); return linhaFicha(d.rotulo, L.textoCampo(d, k === 'etapa' ? L.etapaDe(n) : c[k], area)); }).filter(Boolean);
    const conversa = CONVERSA_FICHA.map((k) => { const d = L.campoPorChave(k); return linhaFicha(d.rotulo, L.textoCampo(d, c[k])); }).filter(Boolean);
    const aviso = n.srv && n.regs.some((r) => r.tipoRegistro !== 'acao' && !srvVisitasPorId()[r.id]) ? 'Há visita sua ainda não refletida pelo escritório; os campos já mostram o que você registrou.' : '';
    const acoes = acoesDoNegocio(n);
    const temEntrega = L.itensEntrega(n).length > 0 || L.etapaDe(n) === 'Apresentação';

    montar(raiz, voltar,
      h('div', { class: 'card' }, h('h2', null, 'Negócio'),
        h('div', { class: 'ficha-nome', id: 'ficha-nome' }, L.rotuloNegocio(n)),
        n.telefone ? h('div', { class: 'ficha-tel' }, h('a', { href: 'tel:' + String(n.telefone).replace(/[^\d+]/g, ''), id: 'ficha-tel' }, '📞 ' + n.telefone)) : null,
        h('div', { class: 'ajuda' }, nVis + ' visita' + (nVis === 1 ? '' : 's') + (datas[0] ? ' · primeira ' + L.fmtDataBR(datas[0]) : '') + (datas[1] ? ' · última ' + L.fmtDataBR(datas[1]) : '')),
        !n.srv ? h('div', { class: 'ajuda' }, 'Criado neste aparelho — aguardando o escritório liberar.') : null,
        aviso ? h('div', { class: 'ajuda' }, aviso) : null,
        foraDaCarteira(n.id) ? h('div', { class: 'ajuda', id: 'ficha-fora' }, 'Este negócio não está mais na sua carteira no escritório (passou para outro vendedor ou foi excluído). Fica aqui só para consulta.') : null,
        h('div', { class: 'ficha-acoes', id: 'ficha-acoes' },
          acoes.map((a) => h('button', { class: 'btn' + (a.atualizar ? ' primario' : ''), type: 'button', 'data-destino': a.destino, id: a.atualizar ? 'btn-atualizar-negocio' : null, onclick: () => iniciarVisita(n.id, a.destino) }, a.texto)),
          mapa ? h('a', { class: 'btn', id: 'btn-mapa', href: mapa, target: '_blank', rel: 'noopener' }, '📍 Abrir no mapa') : null)),
      cardAvisos(L.avisosDoNegocio(avisosPend(), n), { id: 'ficha-avisos', titulo: 'Alterações do escritório neste negócio', comNegocio: false }),
      temEntrega ? cardEntrega(n, 'Arquivos recebidos de Projetos') : null,
      cardEnvioEng(n),
      cardProjeto(n.projeto),
      cardAcaoFicha(n),
      situacao.length ? h('div', { class: 'card', id: 'ficha-situacao' }, h('h2', null, 'Situação'), situacao) : null,
      conversa.length ? h('div', { class: 'card', id: 'ficha-conversa' }, h('h2', null, 'Última conversa'), conversa) : null,
      cardAmbientalFicha(n),
      cardNotasFicha(n, 'detalhes_cliente', 'Detalhes do cliente'),
      n.naoLiberadas.length ? h('div', { class: 'card', id: 'ficha-nao-liberadas' }, h('h2', null, 'Suas visitas ainda não liberadas'),
        n.naoLiberadas.map((r) => { const st = L.statusVisita(r, srvVisitasPorId()[r.id]); return h('div', { class: 'lin' }, h('span', { class: 'k' }, new Date(r.criadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })), h('span', { class: 'v' }, h('span', { class: 'estado ' + st.tom }, st.texto))); })) : null,
      n.historico.length ? h('div', { class: 'card', id: 'ficha-historico' }, h('h2', null, 'Histórico no escritório'),
        n.historico.map((x) => h('div', { class: 'hist' }, h('div', { class: 'hist-cab' }, h('strong', null, x.tipo), ' · ' + x.quando + (x.vendedor ? ' · ' + x.vendedor : '')), h('div', { class: 'hist-texto' }, x.texto)))) : null);
  }

  /* ---------- tela: formulário da etapa (novo negócio, avançar, atualizar, reativar, arquivar…) ---------- */
  function iniciarVisita(id, destino, opc) {
    const mudou = !!S.draft.negocioSel && (S.draft.negocioSel !== id || S.draft.destino !== destino);
    if (mudou && draftTemConteudo() && !confirm('Há uma visita em andamento. Descartar e começar esta?')) return;
    if (!S.draft.negocioSel || mudou) {
      liberarUrls();
      S.draft = novoDraft();
      S.draft.negocioSel = id;
      S.draft.destino = destino;
      const n = id === 'NOVO' ? null : negocioPorId(id);
      if (n && n.telefone) { S.draft.texto.telefone = n.telefone; S.draft.telefoneInicial = n.telefone; }
      agendarRascunho();
    }
    if (opc && opc.abrir) { (S.draft.abertos || (S.draft.abertos = {}))[opc.abrir] = true; agendarRascunho(); }
    if (['funil', 'etapa', 'lista', 'ficha'].indexOf(S.tela) >= 0) S.visitaDe = S.tela;
    mostrarTela('visita');
    iniciarGPS();
    if (opc && opc.abrir) setTimeout(() => { const el = document.getElementById('acum-' + opc.abrir); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' }); }, 0);
  }
  async function sairDaVisita() {
    if (S.rec) await pararGravacao();
    pararGPS();
    const de = S.visitaDe;
    if (de === 'ficha' && S.draft.negocioSel && S.draft.negocioSel !== 'NOVO' && negocioPorId(S.draft.negocioSel)) { S.fichaId = S.draft.negocioSel; mostrarTela('ficha'); }
    else if (de === 'etapa' && S.etapaTela !== undefined) mostrarTela('etapa');
    else if (de === 'lista') mostrarTela('lista');
    else mostrarTela('funil');
  }
  async function descartarVisita() {
    if (draftTemConteudo() && !confirm('Descartar o que já foi preenchido nesta visita?')) return;
    if (S.rec) await pararGravacao();
    liberarUrls(); pararGPS();
    S.draft = novoDraft();
    agendarRascunho();
    mostrarTela('funil');
  }
  function definirPresenca(v) {
    S.draft.presenca = v;
    agendarRascunho();
    renderVisita();
    if (v === 'distancia') pararGPS(); else iniciarGPS();
  }

  function cardTopoVisita() {
    return h('div', { class: 'barra-voltar' },
      h('button', { class: 'btn pequeno', type: 'button', id: 'btn-voltar', onclick: sairDaVisita }, '← Voltar'),
      h('button', { class: 'link', type: 'button', id: 'btn-descartar', onclick: descartarVisita }, 'Descartar visita'));
  }
  /** Onde o registro foi feito: na propriedade (GPS ou coordenada digitada) ou à distância (sem ponto). */
  function cardLocal() {
    const pres = S.draft.presenca || 'local';
    const chips = h('div', { class: 'chips' }, [['local', 'Na propriedade (GPS ou coordenada)'], ['distancia', 'À distância (sem ponto)']].map(([v, t]) =>
      h('button', { type: 'button', id: 'pres-' + v, class: 'chip' + (pres === v ? ' sel' : ''), onclick: () => definirPresenca(v) }, t)));
    return h('div', { class: 'card', id: 'card-local' }, h('h2', null, 'Local do registro'), chips,
      pres === 'local' ? h('div', { id: 'gps-corpo' }) : h('p', { class: 'ajuda' }, 'Sem ponto: a localização do negócio não muda.'));
  }
  function cardTituloVisita(n, novo, dest) {
    const atual = novo ? '' : L.etapaDe(n);
    const filhos = [h('h2', { id: 'visita-titulo' }, L.rotuloAcao(atual, dest, novo))];
    if (!novo && n) filhos.push(h('div', { class: 'ident-fixa', id: 'ident-fixa' }, L.rotuloNegocio(n)));
    if (!novo && atual && atual !== dest) filhos.push(h('div', { class: 'ajuda' }, atual + ' → ' + dest));
    if (dest === 'Projetos') filhos.push(h('p', { class: 'ajuda' }, 'A engenharia recebe o pedido assim que o escritório processar este registro. Quando o projeto ficar pronto, os arquivos chegam aqui no aparelho.'));
    return h('div', { class: 'card', 'data-etapa': dest }, filhos);
  }
  function cardIdent(n, novo) {
    const defs = L.CAMPOS.filter((c) => c.grupo === 'ident');
    if (novo) return h('div', { class: 'card', id: 'card-ident' }, h('h2', null, 'Identificação'),
      h('p', { class: 'ajuda' }, 'Digite o nome do cliente e da fazenda. O município pode ser digitado ou falado; se gravar, o escritório completa a identificação.'),
      defs.map((d) => renderCampo(d, {})));
    return h('div', { class: 'card', id: 'card-ident' }, h('p', { class: 'ajuda' }, 'Cliente, fazenda e município só o escritório altera. O telefone você pode corrigir.'), renderCampo(L.campoPorChave('telefone'), {}));
  }

  /* ---------- caixas recolhidas no fim do formulário: anotações que se acumulam no negócio (2.2.0) ---------- */
  const NOTAS_ACUMULA = {
    ambiental: 'Vai para a equipe do Ambiental (CRM – Ambiental) quando o escritório processar o envio — em até 10 minutos. Você vê aqui quem recebeu e as mensagens deles. Cada anotação se soma às anteriores (nada é apagado). Gravação de até 6 minutos.',
    detalhes_cliente: 'Só você, o administrador e o escritório veem (não vai para Projetos nem para o Ambiental). Cada anotação se soma às anteriores, com data e autor. Gravação de até 4 minutos.',
  };
  const linhaNota = (x) => h('div', { class: 'acum-item' + (x.pendente ? ' pendente' : '') },
    h('div', { class: 'acum-cab' }, (x.quando || '') + (x.por ? ' · ' + x.por : '') + (x.pendente ? ' · aguardando o escritório' : '')),
    h('div', { class: 'acum-txt' }, x.texto),
    x.rec ? h('div', { class: 'acum-rec' }, '✓ Recebido pelo Ambiental: ' + x.rec.por + (x.rec.quando ? ' em ' + x.rec.quando : '')) : null);
  /** Caixa recolhida: nunca vem preenchida; o que for gravado ou digitado vira uma NOVA anotação. As anteriores aparecem embaixo. */
  function cardAcumula(def, n) {
    const key = def.key;
    const abertos = S.draft.abertos || (S.draft.abertos = {});
    const temNovo = temOwn(S.draft.valores, key) || !!S.draft.audios[key] || !!(S.rec && S.rec.key === key)
      || (key === 'ambiental' && (S.draft.anexos.some((a) => a.tipo === 'ambiental') || (S.draft.ambPontos || []).length > 0));
    const anteriores = n ? L.notasDoNegocio(n, key) : [];
    const det = h('details', { class: 'card acumula', id: 'acum-' + key, 'data-acumula': key, open: abertos[key] || temNovo ? true : null },
      h('summary', null, '＋ ' + def.rotulo + (anteriores.length ? ' (' + anteriores.length + ')' : '')),
      h('p', { class: 'ajuda nota-acum' }, NOTAS_ACUMULA[key] || ''),
      campoVoz(Object.assign({}, def, { rotulo: 'Nova anotação' }), {}),
      key === 'ambiental' ? blocoAmbiental() : null,
      key === 'ambiental' && n && n.envios && n.envios.amb ? linhaEnvio(n.envios.amb, 'Último envio ao Ambiental', 'visita-envio-amb') : null,
      anteriores.length ? h('div', { class: 'acum-ant' }, h('div', { class: 'acum-tit' }, 'Anotações anteriores (a mais recente primeiro)'), anteriores.map(linhaNota)) : null);
    det.addEventListener('toggle', () => { if (!!abertos[key] !== det.open) { abertos[key] = det.open; agendarRascunho(); } });
    return det;
  }

  function renderVisita() {
    const raiz = $('#view-visita');
    if (!S.draft.negocioSel || !S.draft.destino) { raiz.replaceChildren(h('div', { class: 'vazio' }, 'Escolha uma etapa no Funil.')); return; }
    const dest = S.draft.destino, f = L.formDaEtapa(dest);
    const novo = S.draft.negocioSel === 'NOVO';
    const n = novo ? null : negocioPorId(S.draft.negocioSel);
    if (!novo && !n) { raiz.replaceChildren(cardTopoVisita(), h('div', { class: 'vazio' }, 'Negócio não encontrado neste aparelho.')); return; }
    const ef = valoresEfetivos(), atual = atualParaTela();
    const itensForm = L.camposDoForm(dest, ef);
    const entrando = novo || L.etapaDe(n) !== dest;
    const anexos = f.anexos ? blocoAnexos() : null;
    if (anexos && f.anexosObrig && entrando) anexos.querySelector('h2').append(' ', h('span', { class: 'obrig' }, 'obrigatório'));
    if (anexos && n && n.envios && n.envios.eng) anexos.insertBefore(linhaEnvio(n.envios.eng, 'Último envio à engenharia', 'visita-envio-eng'), anexos.children[1] || null);
    montar(raiz,
      cardTopoVisita(),
      cardTituloVisita(n, novo, dest),
      f.gps ? cardLocal() : null,
      cardIdent(n, novo),
      h('div', { class: 'card', id: 'card-campos' }, h('h2', null, dest), itensForm.filter((c) => !c.item.recolhido).map((c) => renderCampo(c.def, atual))),
      f.entregaveis && n ? cardEntrega(n, 'Arquivos recebidos de Projetos') : null,
      anexos,
      f.proposta ? blocoProposta(f.proposta === true) : null,
      ...itensForm.filter((c) => c.item.recolhido).map((c) => cardAcumula(c.def, n)));
    renderGps();
  }

  /* ---------- salvar ---------- */
  function mostrarErros(erros) {
    modal([h('h3', null, 'Falta preencher'), h('ul', { class: 'erros' }, erros.map((e) => h('li', null, e))),
      h('button', { class: 'btn primario', type: 'button', id: 'btn-erros-ok', onclick: fecharModal }, 'Entendi')]);
  }

  async function salvar() {
    if (S.rec) await pararGravacao();
    const dest = S.draft.destino;
    if (!S.draft.negocioSel || !dest) return;
    const f = L.formDaEtapa(dest);
    const ef = valoresEfetivos();
    const novo = S.draft.negocioSel === 'NOVO';
    const conhecido = novo ? null : negocioPorId(S.draft.negocioSel);
    if (!novo && !conhecido) { toast('Negócio não encontrado neste aparelho.', 'erro'); return; }
    const entrando = novo || L.etapaDe(conhecido) !== dest;
    const erros = L.validarRegistro({ negocioSel: S.draft.negocioSel, etapa: dest, entrando, texto: S.draft.texto, valores: ef, audios: S.draft.audios, anexos: S.draft.anexos });
    Object.keys(S.draft.digitado).forEach((k) => { const t = S.draft.digitado[k]; if (String(t).trim() && L.parseValor(t) === null) erros.push('Valor inválido em ' + L.campoPorChave(k).rotulo + '.'); });
    const comPonto = f.gps && S.draft.presenca !== 'distancia';
    if (comPonto && (S.draft.coordManual || '').trim() && !coordManual()) erros.push('Não entendi a coordenada digitada. Use: latitude, longitude (ex.: -21.512345, -52.345678).');
    if (erros.length) { mostrarErros(erros); return; }
    if (!S.vendedor) { pedirVendedor(); return; }
    if (comPonto && coordManual() && !L.coordNoBrasil(coordManual()) && !confirm('A coordenada digitada fica fora do Brasil. Salvar mesmo assim?')) return;
    const btn = $('#btn-salvar');
    btn.disabled = true;
    try {
      const agora = new Date();
      const vendedor = S.vendedor;
      const negocioId = novo ? L.gerarCodigoProvisorio(agora) : S.draft.negocioSel;
      const tel = L.limparTelefone(S.draft.texto.telefone);
      const ident = novo
        ? { cliente: S.draft.texto.cliente.trim(), fazenda: S.draft.texto.fazenda.trim(), municipio: S.draft.texto.municipio.trim(), telefone: tel }
        : { cliente: conhecido.cliente, fazenda: conhecido.fazenda, municipio: conhecido.municipio, telefone: tel && tel !== (S.draft.telefoneInicial || '') ? tel : '' };
      const defsForm = L.camposDoForm(dest, ef).map((c) => c.def);
      const defsAudio = defsForm.filter((d) => d.tipo === 'voz').concat(novo ? [L.campoPorChave('municipio')] : []);
      const id = L.gerarId();
      const arquivos = [];
      const audiosMeta = {};
      const porVoz = {};
      defsAudio.forEach((def) => {
        const a = S.draft.audios[def.key];
        if (!a) return;
        const nome = (def.grupo === 'ident' ? 'ident_' : '') + def.key + '.' + L.extPorMime(a.mime);
        arquivos.push({ chave: id + '/' + nome, registroId: id, nome, mime: a.mime, blob: a.blob, bytes: a.blob.size });
        audiosMeta[def.key] = { arquivo: nome, dur: Math.round(a.dur * 10) / 10, mime: a.mime };
        if (def.grupo === 'ident') porVoz[def.key] = true;
      });
      let pdfMeta = null;
      if (S.draft.pdf) {
        arquivos.push({ chave: id + '/projeto.pdf', registroId: id, nome: 'projeto.pdf', mime: 'application/pdf', blob: S.draft.pdf.blob, bytes: S.draft.pdf.size });
        pdfMeta = { arquivo: 'projeto.pdf', nomeOriginal: S.draft.pdf.name, bytes: S.draft.pdf.size };
      }
      const comAmb = defsForm.some((d) => d.key === 'ambiental');
      const anexosDraft = S.draft.anexos.filter((a) => a.tipo !== 'ambiental' || comAmb);
      const pontosAmb = comAmb ? (S.draft.ambPontos || []).slice(0, L.MAX_PONTOS_AMB) : [];
      const anexosMeta = [];
      anexosDraft.forEach((a, i) => {
        const nome = L.nomeAnexoPacote(i, a.tipo, a.nomeOriginal, a.mime);
        arquivos.push({ chave: id + '/' + nome, registroId: id, nome, mime: a.mime, blob: a.blob, bytes: a.blob.size });
        anexosMeta.push({ arquivo: nome, tipo: a.tipo, nomeOriginal: a.nomeOriginal, bytes: a.blob.size, mime: a.mime });
      });
      // só vão os campos tocados que aparecem no formulário da etapa; digitado e áudio podem coexistir (o escritório usa o texto do áudio e, se falhar, o digitado)
      const campos = {};
      defsForm.forEach((def) => { if (temOwn(S.draft.valores, def.key)) campos[def.key] = S.draft.valores[def.key]; });
      // 2.4.0: anotação para o Ambiental só com arquivos e/ou pontos leva um texto padrão (o escritório troca pelo resumo)
      if (comAmb && !String(campos.ambiental || '').trim() && !S.draft.audios.ambiental && (pontosAmb.length || anexosDraft.some((a) => a.tipo === 'ambiental'))) campos.ambiental = L.SEM_TEXTO_AMB;
      if (entrando) campos.etapa = dest; // dentro da mesma etapa a etapa não é tocada (a situação "Projeto Pronto" não volta a "Aguardando")
      const gps = gpsDoRegistro();
      const reg = {
        esquema: 1, id, versaoApp: L.APP_VERSAO,
        nomeRelatorio: L.nomeRelatorio({ vendedor, cliente: ident.cliente, fazenda: ident.fazenda, municipio: ident.municipio, data: agora }),
        vendedor, criadoEm: agora.toISOString(), negocioId, prospectNovo: novo,
        identificacao: { cliente: ident.cliente, fazenda: ident.fazenda, municipio: ident.municipio, telefone: ident.telefone, porVoz },
        gps, campos, audios: audiosMeta, pdf: pdfMeta,
        fluxo: { de: novo ? '' : L.etapaDe(conhecido), para: dest },
        status: 'pendente', enviados: {}, tentativas: 0, ultimoErro: '', bytes: arquivos.reduce((s, a) => s + a.bytes, 0),
      };
      if (anexosMeta.length) reg.anexos = anexosMeta;
      if (pontosAmb.length) reg.ambPontos = pontosAmb;
      if (f.gps && S.draft.presenca === 'distancia') reg.presenca = 'distancia';
      await DB.salvarRegistro(reg, arquivos);
      S.registros.push(reg);
      recomputar();
      liberarUrls();
      pararGPS();
      S.draft = novoDraft();
      await DB.put('rascunho', S.draft, 'atual');
      toast(!f.gps ? 'Registro salvo ✓ — pendente de envio' : reg.presenca === 'distancia' ? 'Registro salvo (à distância, sem ponto) ✓ — pendente de envio' : gps ? 'Registro salvo ✓ — pendente de envio' : 'Registro salvo SEM ponto GPS — pendente de envio');
      atualizarTopo();
      if (!novo) { S.fichaId = negocioId; if (S.visitaDe !== 'ficha') S.fichaDe = S.visitaDe; mostrarTela('ficha'); } else { S.etapaTela = 'Prospecção'; mostrarTela('etapa'); }
      enviarPendentes();
    } catch (e) {
      toast('Não consegui salvar: ' + (e && e.message ? e.message : e), 'erro');
    } finally {
      btn.disabled = false;
    }
  }

  /* ---------- envio (só quando houver sinal; reenvio seguro; primeiro os arquivos, o registro fecha o pacote) ---------- */
  function blobParaB64(blob) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] || '');
      r.onerror = () => rej(r.error);
      r.readAsDataURL(blob);
    });
  }
  async function postar(obj) {
    if (!S.endpoint) throw new Error('Endereço do recebedor não configurado (aba Config).');
    if (!S.token) throw new Error('Informe o código de acesso (aba Config).'); // sem código nada sai do aparelho
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 90000);
    try {
      const resp = await fetch(S.endpoint, { method: 'POST', body: JSON.stringify(Object.assign({}, obj, { token: S.token, vendedor: S.vendedor })), signal: ctrl.signal, redirect: 'follow' });
      const txt = await resp.text();
      let j;
      try { j = JSON.parse(txt); } catch (e) { throw new Error('Resposta inesperada do recebedor.'); }
      if (!j.ok) { const err = new Error(j.erro || 'Recusado pelo recebedor.'); err.dados = j; err.servidor = true; throw err; }
      return j;
    } finally { clearTimeout(t); }
  }
  const metaParaEnvio = (r) => ({ esquema: r.esquema, id: r.id, tipoRegistro: r.tipoRegistro, versaoApp: r.versaoApp, nomeRelatorio: r.nomeRelatorio, vendedor: r.vendedor, criadoEm: r.criadoEm,
    negocioId: r.negocioId, prospectNovo: r.prospectNovo, identificacao: r.identificacao, gps: r.gps, presenca: r.presenca, campos: r.campos, audios: r.audios, pdf: r.pdf, anexos: r.anexos, fluxo: r.fluxo,
    origem: r.origem, lancadoPor: r.lancadoPor, dataVisita: r.dataVisita, dataVisitaSemHora: r.dataVisitaSemHora, ambPontos: r.ambPontos, uso: r.uso });

  async function enviarRegistro(reg) {
    const arqs = await DB.arquivosDoRegistro(reg.id);
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      for (const a of arqs) {
        if (reg.enviados[a.nome]) continue;
        await postar({ acao: 'arquivo', registro_id: reg.id, pasta: reg.nomeRelatorio, nome: a.nome, mime: a.mime, b64: await blobParaB64(a.blob) });
        reg.enviados[a.nome] = true;
        await DB.put('registros', reg);
      }
      try {
        await postar({ acao: 'registro', registro_id: reg.id, pasta: reg.nomeRelatorio, registro: metaParaEnvio(reg), arquivos: arqs.map((a) => a.nome) });
        return;
      } catch (e) {
        if (e.dados && Array.isArray(e.dados.faltando) && e.dados.faltando.length && tentativa === 0) { e.dados.faltando.forEach((n) => { delete reg.enviados[n]; }); continue; }
        throw e;
      }
    }
  }

  /** Atualiza o que mostra o estado do envio (topo, Histórico e a lista "não liberadas" da ficha aberta). */
  function refrescarEnvio() {
    atualizarTopo(); renderHistorico();
    if (S.tela === 'ficha') renderFicha();
  }

  async function enviarPendentes(manual) {
    if (S.enviando || S.aguardandoLink) return;
    const fila = S.registros.filter((r) => r.status !== 'enviado').sort((a, b) => Date.parse(a.criadoEm) - Date.parse(b.criadoEm));
    if (!fila.length) { if (manual) toast('Nada pendente.'); return; }
    if (!S.endpoint || !S.token) { if (manual) toast('Configure o endereço do recebedor e o código de acesso na aba Config.', 'erro'); return; }
    S.enviando = true;
    let ok = 0, falhas = 0;
    for (const reg of fila) {
      reg.status = 'enviando';
      refrescarEnvio();
      try {
        await enviarRegistro(reg);
        reg.status = 'enviado'; reg.enviadoEm = new Date().toISOString(); reg.ultimoErro = ''; ok++;
      } catch (e) {
        reg.status = 'pendente'; reg.tentativas = (reg.tentativas || 0) + 1; reg.ultimoErro = String((e && e.message) || e); falhas++;
        await DB.put('registros', reg);
        if (!e.servidor) break; // sem rede: para e tenta de novo depois
        continue;
      }
      await DB.put('registros', reg);
    }
    S.enviando = false;
    refrescarEnvio();
    if (ok) toast(ok + ' registro(s) enviado(s) ✓');
    else if (falhas && manual) toast('Não enviou: ' + (fila[0].ultimoErro || 'sem conexão'), 'erro');
  }

  /* ---------- carteira: o aparelho sempre se atualiza com o escritório ---------- */
  const SYNC_INTERVALO_MS = 5 * 60000;
  function textoSync() {
    if (S.sync.rodando) return 'Atualizando com o escritório…' + (S.sync.progresso ? ' ' + S.sync.progresso : '');
    const m = S.srv.meta;
    const q = m && m.quando ? 'Atualizado em ' + new Date(m.quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Ainda não atualizado com o escritório';
    const nArq = S.srv.negocios.length;
    return q + (nArq ? ' · ' + nArq + ' negócio' + (nArq === 1 ? '' : 's') + ' guardado' + (nArq === 1 ? '' : 's') + ' no aparelho' : '') +
      (S.sync.erro ? ' · sem conexão com o escritório: ' + S.sync.erro : S.sync.aviso ? ' · ' + S.sync.aviso : '');
  }
  function renderSyncInfo() {
    ['sync-info', 'cfg-sync-info'].forEach((id) => { const el = document.getElementById(id); if (el) el.textContent = textoSync(); });
  }

  /* negócios que o escritório retirou (ou que o aparelho ainda guarda depois de uma retirada suspensa): ficam só para consulta até o vendedor retirar */
  let orfaosMapa = {};
  const definirOrfaos = (meta) => { orfaosMapa = {}; ((meta && meta.orfaos) || []).forEach((id) => { orfaosMapa[id] = true; }); };
  const foraDaCarteira = (id) => !!orfaosMapa[id];
  const orfaosNoAparelho = () => { const tem = {}; S.srv.negocios.forEach((n) => { tem[n.id] = true; }); return Object.keys(orfaosMapa).filter((id) => tem[id]); };
  const avisoDeRetirada = (meta) => (meta && meta.suspensos ? 'O escritório retirou ' + meta.suspensos + ' negócios de uma vez; mantive todos no aparelho (veja em Config).' : '');
  function textoArquivo() {
    const r = L.resumoArquivo(S.srv.negocios, orfaosNoAparelho());
    if (!r.total) return 'Nenhum negócio guardado no aparelho ainda.';
    return 'Guardado no aparelho: ' + r.total + ' negócio' + (r.total === 1 ? '' : 's') + ' (' + r.abertos + ' em andamento), com o histórico completo.' +
      (r.orfaos ? ' ' + r.orfaos + ' não está' + (r.orfaos === 1 ? '' : 'ão') + ' mais na carteira do escritório.' : '');
  }

  async function sincronizar(manual) {
    if (S.sync.rodando || S.aguardandoLink) return;
    if (!S.endpoint || !S.token || !S.vendedor) { if (manual) toast('Informe o endereço, o seu nome e o código de acesso em Config.', 'erro'); return; }
    if (!navigator.onLine) { if (manual) toast('Sem sinal. Mostrando o que está salvo no aparelho.', 'erro'); return; }
    S.sync.rodando = true; S.sync.erro = ''; S.sync.progresso = ''; renderSyncInfo();
    let atualizou = false;
    try {
      const m = S.srv.meta;
      const sig = m && m.modo === 'permanente' && m.sigIndice && L.mesmoVendedor(m.vendedor, S.vendedor) ? m.sigIndice : '';
      let j = null;
      try { j = await postar({ acao: 'indice', sig }); }
      catch (e) { if (e && e.servidor && /a[cç][aã]o desconhecida/i.test(String(e.message || ''))) j = null; else throw e; } // recebedor anterior à 1.6.0
      atualizou = j ? await sincronizarPorIndice(j, manual) : await sincronizarLegado(manual);
    } catch (e) {
      S.sync.erro = String((e && e.message) || e);
      if (manual) toast('Não atualizou: ' + S.sync.erro, 'erro');
    } finally {
      S.sync.rodando = false; S.sync.progresso = ''; S.sync.ultimaTentativa = Date.now();
      recomputar(); renderTudo();
    }
    if (atualizou) baixarPendentes(); // arquivos de Projetos dos negócios que o vendedor vai apresentar: baixam sozinhos
  }

  /** Recebedor 1.6.0: o escritório publica um índice (cada negócio com a sua versão); o aparelho baixa só as faixas em que algo mudou. */
  async function sincronizarPorIndice(j, manual) {
    if (Array.isArray(j.avisos)) { S.avisos = j.avisos; DB.put('meta', j.avisos, 'avisos').catch(() => {}); }
    const antes = S.srv.meta || {};
    if (j.igual) { // nada mudou no escritório desde a última vez
      const meta = Object.assign({}, antes, { quando: new Date().toISOString() });
      await DB.put('meta', meta, 'sync');
      S.srv = { negocios: S.srv.negocios, visitas: S.srv.visitas, meta };
      S.sync.aviso = avisoDeRetirada(meta);
      if (manual) toast('Carteira em dia ✓ (' + S.srv.negocios.length + ' negócio' + (S.srv.negocios.length === 1 ? '' : 's') + ')');
      return true;
    }
    const indice = j.indice;
    if (!indice) { S.sync.aviso = j.aviso || 'O escritório ainda não publicou a sua carteira.'; if (manual) toast(S.sync.aviso); return false; }
    if (!L.mesmoVendedor(indice.vendedor, S.vendedor)) { S.sync.aviso = 'A carteira publicada é de outro nome. Confira o seu nome em Config.'; if (manual) toast(S.sync.aviso, 'erro'); return false; }
    const plano = L.planoSincronizacao(S.srv.negocios, indice, antes);
    const lotes = L.lotesDeFaixas(plano.faixas, L.SYNC_FAIXAS_POR_PEDIDO);
    if (plano.visitasMudaram) { if (lotes.length) lotes[lotes.length - 1].push('v'); else lotes.push(['v']); }
    let baixados = 0, visitasOk = !plano.visitasMudaram;
    for (let i = 0; i < lotes.length; i++) {
      S.sync.progresso = '(' + (i + 1) + ' de ' + lotes.length + ')'; renderSyncInfo();
      const r = await postar({ acao: 'faixas', faixas: lotes[i] });
      const novos = L.negociosDasFaixas(r.faixas, indice, plano.mudados);
      const vis = r.faixas && r.faixas.v && Array.isArray(r.faixas.v.visitas) ? r.faixas.v.visitas : null;
      await DB.aplicarCarteira(novos, [], vis, null); // cada lote já fica salvo: se o sinal cair, a próxima vez continua de onde parou
      S.srv = { negocios: L.mesclarNegocios(S.srv.negocios, novos, []), visitas: vis || S.srv.visitas, meta: S.srv.meta };
      if (vis) visitasOk = true;
      baixados += novos.length;
    }
    const tem = {};
    S.srv.negocios.forEach((n) => { tem[n.id] = true; });
    const faltam = plano.mudados.filter((id) => !tem[id]);
    const meta = Object.assign({}, antes, {
      quando: new Date().toISOString(), geradoEm: indice.gerado_em || '', versaoProc: indice.versao_proc || '', vendedor: S.vendedor, modo: 'permanente',
      sigIndice: faltam.length || !visitasOk ? '' : String(indice.sig || ''), visV: visitasOk && indice.visitas ? String(indice.visitas.v || '') : (antes.visV || ''),
      orfaos: plano.orfaos, suspensos: plano.nSuspensos,
    });
    await DB.aplicarCarteira([], plano.retirar, null, meta); // só sai o que o escritório retirou (e nunca de uma vez, se parecer erro)
    S.srv = { negocios: L.mesclarNegocios(S.srv.negocios, [], plano.retirar), visitas: S.srv.visitas, meta };
    definirOrfaos(meta);
    S.sync.aviso = faltam.length ? faltam.length + ' negócio(s) ainda não chegaram; tento de novo na próxima atualização.' : avisoDeRetirada(meta);
    if (manual) {
      const n = S.srv.negocios.length;
      toast(faltam.length ? S.sync.aviso : 'Carteira atualizada ✓ (' + n + ' negócio' + (n === 1 ? '' : 's') + (baixados ? ', ' + baixados + ' novo' + (baixados === 1 ? '' : 's') + ' ou alterado' + (baixados === 1 ? '' : 's') : '') + ')');
    }
    await limparArquivosLiberados();
    await limparEntregasObsoletas();
    return true;
  }

  /** Recebedor anterior à 1.6.0: só entrega o arquivo antigo (negócios marcados no escritório). O aparelho acrescenta e atualiza, mas nunca apaga. */
  async function sincronizarLegado(manual) {
    const j = await postar({ acao: 'carteira' });
    if (Array.isArray(j.avisos)) { S.avisos = j.avisos; DB.put('meta', j.avisos, 'avisos').catch(() => {}); }
    if (!(j.carteira && L.mesmoVendedor(j.carteira.vendedor, S.vendedor))) {
      S.sync.aviso = j.aviso || 'Nada novo do escritório.';
      if (manual) toast(S.sync.aviso);
      return false;
    }
    const novos = (j.carteira.negocios || []).map(L.negocioDoServidor).filter(Boolean);
    const visitas = j.carteira.visitas || [];
    const meta = Object.assign({}, S.srv.meta || {}, { quando: new Date().toISOString(), geradoEm: j.carteira.gerado_em || '', versaoProc: j.carteira.versao_proc || '', vendedor: S.vendedor, modo: 'legado', sigIndice: '', visV: '', orfaos: [], suspensos: 0 });
    await DB.aplicarCarteira(novos, [], visitas, meta);
    S.srv = { negocios: L.mesclarNegocios(S.srv.negocios, novos, []), visitas, meta };
    definirOrfaos(meta);
    S.sync.aviso = 'O recebedor do escritório ainda é o antigo: o aparelho guarda o que já recebeu, mas só chegam os negócios marcados lá.';
    if (manual) toast('Carteira atualizada ✓ (' + S.srv.negocios.length + ' negócio' + (S.srv.negocios.length === 1 ? '' : 's') + ')');
    await limparArquivosLiberados();
    await limparEntregasObsoletas();
    return true;
  }

  /** O vendedor confirma a retirada do aparelho dos negócios que não estão mais na carteira do escritório. */
  async function retirarOrfaos() {
    const ids = orfaosNoAparelho();
    if (!ids.length) return;
    if (!confirm('Retirar ' + ids.length + ' negócio' + (ids.length === 1 ? '' : 's') + ' deste aparelho? Eles não estão mais na sua carteira no escritório. Nada é apagado no escritório.')) return;
    const meta = Object.assign({}, S.srv.meta || {}, { orfaos: [], suspensos: 0, sigIndice: '' }); // sigIndice vazio: a próxima atualização confere tudo de novo
    await DB.aplicarCarteira([], ids, null, meta);
    S.srv = { negocios: L.mesclarNegocios(S.srv.negocios, [], ids), visitas: S.srv.visitas, meta };
    definirOrfaos(meta);
    S.sync.aviso = '';
    await limparEntregasObsoletas();
    recomputar(); renderTudo();
    toast(ids.length + ' negócio' + (ids.length === 1 ? ' retirado' : 's retirados') + ' do aparelho ✓');
  }

  /** Pede ao navegador que não apague os dados do app quando faltar espaço. */
  async function pedirProtecao() {
    if (!(navigator.storage && navigator.storage.persist)) { toast('Este navegador não oferece proteção contra limpeza. Instale o app na tela inicial.', 'erro'); return; }
    let ok = false;
    try { ok = await navigator.storage.persist(); } catch (e) { ok = false; }
    if (ok) toast('Proteção ativada ✓ O navegador não apaga mais os dados do app.');
    else toast('O navegador não concedeu. Instale o app na tela inicial e use-o com frequência.', 'erro');
    if (S.tela === 'config') renderConfig();
  }
  const sincronizarSePassou = () => { if (Date.now() - S.sync.ultimaTentativa > SYNC_INTERVALO_MS) sincronizar(); };

  /** Áudio/PDF/anexos já Liberados (texto de volta, arquivos copiados no escritório) saem do aparelho; o registro e o texto ficam. */
  async function limparArquivosLiberados() {
    const mapa = srvVisitasPorId();
    let n = 0;
    for (const r of S.registros) {
      if (!L.podeLimparArquivos(r, mapa[r.id])) continue;
      try { await DB.limparArquivos(r.id); r.limpo = true; r.limpoEm = new Date().toISOString(); await DB.put('registros', r); n++; } catch (e) { /* tenta na próxima */ }
    }
    return n;
  }

  /* ---------- tela: Histórico (visitas feitas neste aparelho + as que o escritório tem em seu nome) ---------- */
  let urlsHist = [];
  function itensHistorico() {
    const mapa = srvVisitasPorId();
    const ids = {};
    S.registros.forEach((r) => { ids[r.id] = true; });
    const locais = S.registros.filter((r) => !(r.tipoRegistro === 'uso' && r.status === 'enviado')).map((r) => ({ r, sv: mapa[r.id], ms: Date.parse(r.criadoEm) || 0 }));
    const soSrv = S.srv.visitas.filter((v) => !ids[v.id]).map((v) => ({ r: null, sv: v, ms: L.parseQuando(v.quando) }));
    return locais.concat(soSrv).sort((a, b) => b.ms - a.ms);
  }
  function tituloVisitaSrv(sv) {
    const n = negocioPorId(sv.negocio) || negocioPorId(sv.negocio_app);
    return n ? L.rotuloNegocio(n) : L.rotuloNegocio({ cliente: sv.cliente, fazenda: sv.fazenda, municipio: sv.municipio });
  }
  function detalheVisita(it) {
    const r = it.r, sv = it.sv;
    const id = r ? r.id : sv.id;
    const campos = Object.assign({}, r ? r.campos : {}, sv ? sv.campos : {}); // o texto do escritório vale
    const n = negocioPorId(r ? r.negocioId : (sv.negocio || sv.negocio_app));
    const area = L.areaDoNegocio(n);
    const linhas = [];
    const ident = sv ? { cliente: sv.cliente, fazenda: sv.fazenda, municipio: sv.municipio } : (r ? r.identificacao : {}) || {};
    if (r && r.prospectNovo) ['cliente', 'fazenda', 'municipio'].forEach((k) => linhas.push(linhaFicha(L.campoPorChave(k).rotulo, ident[k])));
    L.CAMPOS.filter((c) => c.grupo !== 'ident' && c.tipo !== 'arquivo').forEach((d) => linhas.push(linhaFicha(d.rotulo, L.textoCampo(d, campos[d.key], area))));
    if (r && Array.isArray(r.anexos) && r.anexos.length) linhas.push(linhaFicha('Anexos', r.anexos.map((a) => a.nomeOriginal).join(', ')));
    const caixaAudio = h('div', { class: 'aud', id: 'aud-' + id });
    if (r && r.limpo) caixaAudio.append(h('div', { class: 'ajuda' }, 'Áudios, PDF e anexos já foram guardados no escritório e saíram do aparelho para liberar espaço; os textos continuam aqui.'));
    else if (r && Object.keys(r.audios || {}).length) {
      DB.arquivosDoRegistro(r.id).then((arqs) => {
        arqs.filter((a) => /^audio/.test(a.mime || '')).forEach((a) => {
          const chave = a.nome.replace(/^ident_/, '').replace(/\.[^.]+$/, '');
          const d = L.campoPorChave(chave);
          const u = URL.createObjectURL(a.blob); urlsHist.push(u);
          caixaAudio.append(h('div', { class: 'ajuda' }, '🎤 ' + (d ? d.rotulo : chave)), h('audio', { controls: true, src: u, preload: 'metadata' }));
        });
      }).catch(() => {});
    }
    return h('div', { class: 'detalhe' }, linhas.filter(Boolean), caixaAudio,
      r && !L.podeExcluirRegistro(r) ? h('div', { class: 'ajuda', id: 'aviso-sem-excluir' }, 'Esta visita já foi enviada ao escritório; só o escritório pode excluí-la.') : null);
  }
  function cardHist(it) {
    const r = it.r, sv = it.sv;
    const id = r ? r.id : sv.id;
    const st = L.statusVisita(r, sv);
    const aberto = S.histAberto === id;
    const acoes = [h('button', { class: 'btn pequeno', type: 'button', 'data-acao': 'detalhe', onclick: () => { S.histAberto = aberto ? '' : id; renderHistorico(); } }, aberto ? 'Fechar' : 'Ver detalhes')];
    if (r) {
      if (r.status !== 'enviado') acoes.push(h('button', { class: 'btn pequeno primario', type: 'button', onclick: () => enviarPendentes(true) }, 'Enviar agora'));
      // só se exclui o que o escritório ainda não recebeu
      if (L.podeExcluirRegistro(r)) {
        acoes.push(h('button', {
          class: 'btn pequeno perigo', type: 'button', 'data-acao': 'excluir',
          onclick: async () => {
            if (!L.podeExcluirRegistro(r)) { toast('Este registro já está sendo enviado ou foi enviado; não dá mais para excluir.', 'erro'); renderHistorico(); return; }
            if (!confirm('Este registro ainda NÃO foi enviado ao escritório. Excluir mesmo assim? Não dá para desfazer.')) return;
            await DB.excluirRegistro(r.id);
            S.registros = S.registros.filter((x) => x.id !== r.id);
            recomputar(); renderTudo();
          },
        }, 'Excluir'));
      }
    }
    const quando = r ? new Date(r.criadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : L.fmtQuando(sv.quando);
    const etapaTxt = r && r.fluxo && r.fluxo.para ? ' · ' + (r.fluxo.de && r.fluxo.de !== r.fluxo.para ? r.fluxo.de + ' → ' : '') + r.fluxo.para : '';
    const meta = !r ? quando + ' · ' + (sv.origem === 'Escritório' ? 'lançada pelo escritório' : 'registrada antes, recuperada do escritório')
      : r.origem === 'escritorio'
        ? 'Lançamento do escritório · visita de ' + new Date(r.dataVisita).toLocaleDateString('pt-BR') + (r.dataVisitaSemHora ? '' : ' ' + new Date(r.dataVisita).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })) + ' · ' + L.fmtBytes(r.bytes || 0)
        : r.tipoRegistro === 'acao' ? quando + ' · próxima ação marcada como concluída'
        : r.tipoRegistro === 'uso' ? quando + ' · ' + (r.uso && r.uso.acao === 'imprimir' ? 'impressão' : 'encaminhamento') + ' de "' + ((r.uso && r.uso.arquivo) || '') + '"'
        : quando + etapaTxt + ' · ' + L.fmtBytes(r.bytes || 0) + (r.gps ? (r.gps.manual ? ' · ponto digitado' : ' · GPS ±' + r.gps.acuraciaM + ' m') : r.presenca === 'distancia' ? ' · à distância' : '') + (r.limpo ? ' · arquivos já no escritório' : '');
    return h('div', { class: 'card reg', 'data-id': id },
      h('div', { class: 'reg-nome' }, r ? r.nomeRelatorio : tituloVisitaSrv(sv)),
      h('div', { class: 'reg-meta' }, meta),
      h('div', null, h('span', { class: 'estado ' + st.tom, 'data-status': st.codigo }, st.texto)),
      sv && sv.a_conferir ? h('div', { class: 'ajuda' }, 'O escritório está conferindo alguns dados desta visita.') : null,
      r && r.ultimoErro && r.status !== 'enviado' ? h('div', { class: 'ajuda' }, 'Último erro: ' + r.ultimoErro) : null,
      aberto ? detalheVisita(it) : null,
      h('div', { class: 'reg-acoes' }, acoes));
  }
  function renderHistorico() {
    const raiz = $('#view-historico');
    urlsHist.forEach((u) => URL.revokeObjectURL(u)); urlsHist = [];
    const itens = itensHistorico();
    if (!itens.length) { raiz.replaceChildren(h('div', { class: 'vazio' }, 'Nenhum registro ainda.')); return; }
    raiz.replaceChildren(...itens.map(cardHist));
  }

  /* ---------- tela: Config ---------- */
  async function trocarVendedor(v) {
    const mudou = !!(S.srv.meta && S.srv.meta.vendedor && !L.mesmoVendedor(S.srv.meta.vendedor, v));
    S.vendedor = v; gravarCfg(); atualizarTopo();
    if (mudou) { try { await DB.limparCarteira(); } catch (e) { /* segue */ } S.srv = { negocios: [], visitas: [], meta: null }; S.avisos = []; S.vistos = {}; S.entregas = {}; definirOrfaos(null); recomputar(); renderTudo(); }
    S.sync.ultimaTentativa = 0;
    sincronizar();
  }
  function renderConfig() {
    const raiz = $('#view-config');
    const campoVend = S.vendedores.length
      ? (() => { const s = h('select', { id: 'cfg-vendedor', onchange: (e) => { trocarVendedor(e.target.value); } },
          h('option', { value: '' }, 'Escolha…'), S.vendedores.map((v) => h('option', { value: v }, v))); s.value = S.vendedor; return s; })()
      : h('input', { type: 'text', id: 'cfg-vendedor', value: S.vendedor, placeholder: 'Seu nome', autocomplete: 'off', onchange: (e) => { trocarVendedor(e.target.value.trim()); } });
    const ep = h('input', { type: 'url', id: 'cfg-endpoint', value: S.endpoint, placeholder: 'https://script.google.com/macros/s/…/exec', autocomplete: 'off' });
    const tk = h('input', { type: 'password', id: 'cfg-token', value: S.token, placeholder: 'Código de acesso', autocomplete: 'off' });
    const infoArm = h('div', { class: 'ajuda', id: 'cfg-armazenamento' }, 'Calculando…');
    /** Guarda endereço e código da tela: só aceita Apps Script, confirma a troca de endereço e não leva o código antigo junto. */
    const guardarDaTela = () => {
      const p = L.planoTelaCfg(ep.value, tk.value, S);
      if (p.erro) { toast(p.erro, 'erro'); return null; }
      if (p.mudaEndereco) {
        const pend = qtdPendentes();
        const aviso = 'O endereço do recebedor vai mudar.' + (p.apagaCodigo ? ' O código de acesso atual será apagado.' : '') +
          (pend ? ' Há ' + pend + ' registro(s) não enviado(s), que passarão a ir para o novo endereço.' : '') + ' Continuar?';
        if (!confirm(aviso)) { ep.value = S.endpoint; tk.value = S.token; return null; }
      }
      S.endpoint = p.endpoint; S.token = p.token; tk.value = p.token; gravarCfg();
      return p;
    };
    const salvarCfgBtn = h('button', { class: 'btn primario', type: 'button', id: 'cfg-salvar', onclick: () => {
      const p = guardarDaTela();
      if (!p) return;
      if (p.apagaCodigo) { toast('Endereço trocado. Agora digite o código de acesso e salve.', 'erro'); return; }
      toast('Configuração salva ✓'); enviarPendentes(); S.sync.ultimaTentativa = 0; sincronizar(true);
    } }, 'Salvar configuração');
    const teste = h('div', { class: 'ajuda', id: 'cfg-teste' });
    const ents = Object.keys(S.entregas).map((k) => S.entregas[k]);
    const bytesEnt = ents.reduce((s, e) => s + (e.bytes || 0), 0);
    montar(raiz,
      h('div', { class: 'card' }, h('h2', null, 'Vendedor'), campoVend),
      h('div', { class: 'card' }, h('h2', null, 'Carteira do escritório'),
        h('div', { class: 'ajuda', id: 'cfg-sync-info' }, textoSync()),
        h('div', { class: 'reg-acoes' }, h('button', { class: 'btn', type: 'button', id: 'cfg-sync', onclick: () => { sincronizar(true); } }, '↻ Atualizar carteira agora')),
        h('div', { class: 'ajuda', id: 'cfg-arquivo' }, textoArquivo()),
        h('p', { class: 'ajuda' }, 'O aparelho guarda todos os negócios da sua carteira, com o histórico, e se atualiza sozinho com o escritório: só baixa o que mudou (edição, inclusão, exclusão ou troca de dono) e só apaga o que o escritório retirou. Sem sinal, tudo o que já veio continua disponível para consulta.')),
      orfaosNoAparelho().length ? h('div', { class: 'card alerta-acoes', id: 'cfg-orfaos' }, h('h2', null, 'Fora da carteira do escritório (' + orfaosNoAparelho().length + ')'),
        h('p', { class: 'ajuda' }, 'Estes negócios passaram para outro vendedor ou foram excluídos no escritório (ou o escritório retirou muitos de uma vez e o aparelho preferiu manter). Continuam aqui só para consulta, marcados em cada lista.'),
        h('div', { class: 'reg-acoes' }, h('button', { class: 'btn perigo', type: 'button', id: 'cfg-retirar-orfaos', onclick: retirarOrfaos }, 'Retirar do aparelho'))) : null,
      h('div', { class: 'card' }, h('h2', null, 'Arquivos de Projetos no aparelho'),
        h('div', { class: 'ajuda', id: 'cfg-entregas' }, ents.length ? ents.length + ' arquivo' + (ents.length > 1 ? 's' : '') + ' · ' + L.fmtBytes(bytesEnt) + '. Abrem sem internet.' : 'Nenhum arquivo baixado ainda.'),
        h('div', { class: 'reg-acoes' }, h('button', { class: 'btn', type: 'button', id: 'cfg-baixar', disabled: S.baixando ? true : null, onclick: () => baixarPendentes(null, true) }, S.baixando ? 'Baixando…' : '⬇ Baixar arquivos de Projetos agora')),
        h('p', { class: 'ajuda' }, 'Os arquivos dos negócios em Apresentação, Negociação ou com projeto pronto baixam sozinhos quando há internet. Arquivos de negócios que saíram da sua carteira são apagados do aparelho.')),
      h('div', { class: 'card' }, h('h2', null, 'Envio ao escritório'),
        h('div', { class: 'campo' }, h('div', { class: 'rotulo' }, 'Endereço do recebedor'), ep),
        h('div', { class: 'campo' }, h('div', { class: 'rotulo' }, 'Código de acesso'), tk, h('div', { class: 'ajuda' }, 'Pessoal: é o código que o escritório entregou para o seu nome.')),
        h('div', { class: 'reg-acoes' }, salvarCfgBtn,
          h('button', { class: 'btn', type: 'button', id: 'cfg-testar', onclick: async () => {
            if (!guardarDaTela()) return;
            teste.textContent = 'Testando…';
            try {
              const r = await fetch(S.endpoint + (S.endpoint.indexOf('?') >= 0 ? '&' : '?') + 'acao=ping', { redirect: 'follow' });
              const j = await r.json();
              teste.textContent = j && j.ok ? '✓ Recebedor respondeu (versão ' + j.versao + ').' : 'Respondeu, mas algo está errado.';
            } catch (e) { teste.textContent = '✗ Sem resposta. Sem sinal ou endereço incorreto.'; }
          } }, 'Testar conexão'),
          h('button', { class: 'btn', type: 'button', onclick: async () => {
            const link = location.origin + location.pathname + '#cfg=' + b64uEnc(JSON.stringify({ endpoint: S.endpoint, token: S.token, vendedor: S.vendedor, vendedores: S.vendedores }));
            try { await navigator.clipboard.writeText(link); toast('Link de configuração copiado.'); } catch (e) { prompt('Copie o link:', link); }
          } }, 'Copiar link de configuração')),
        teste,
        h('p', { class: 'ajuda' }, 'O link de configuração leva endereço, nome e código de acesso para outro aparelho seu. Não envie para outra pessoa.')),
      h('div', { class: 'card' }, h('h2', null, 'Aparelho'),
        infoArm,
        h('div', { class: 'reg-acoes' }, h('button', { class: 'btn', type: 'button', id: 'cfg-persistir', onclick: pedirProtecao }, 'Proteger os dados contra limpeza do navegador')),
        h('div', { class: 'ajuda', id: 'cfg-versao' }, 'Versão do app: ' + L.APP_VERSAO),
        S.instalar ? h('button', { class: 'btn', type: 'button', onclick: async () => { S.instalar.prompt(); S.instalar = null; renderConfig(); } }, 'Instalar app na tela inicial') : null,
        h('p', { class: 'ajuda' }, 'Áudios, PDFs e anexos saem do aparelho sozinhos depois que o escritório libera a visita e devolve o texto. Fotos são reduzidas ao anexar (até 1600 px) e vídeos não são aceitos.'))
    );
    if (navigator.storage && navigator.storage.estimate) {
      navigator.storage.estimate().then((e) => {
        const persistente = navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false);
        persistente.then((p) => { infoArm.textContent = 'Armazenamento: ' + L.fmtBytes(e.usage || 0) + ' usados · proteção contra limpeza: ' + (p ? 'ativa' : 'não concedida'); });
      }).catch(() => { infoArm.textContent = ''; });
    } else infoArm.textContent = '';
  }

  /* ---------- topo, abas, vendedor ---------- */
  function abaDaTela(t) {
    if (t === 'lista') return 'negocios';
    if (t === 'ficha') return S.fichaDe === 'lista' ? 'negocios' : 'funil';
    if (t === 'visita') return S.visitaDe === 'lista' || (S.visitaDe === 'ficha' && S.fichaDe === 'lista') ? 'negocios' : 'funil';
    if (t === 'historico' || t === 'config') return t;
    return 'funil';
  }
  function atualizarTopo() {
    const online = navigator.onLine;
    const pill = $('#pill-rede');
    pill.textContent = online ? 'online' : 'sem sinal';
    pill.className = 'pill' + (online ? '' : ' offline');
    $('#topo-vendedor').textContent = S.vendedor || 'defina o vendedor em Config';
    const pend = S.registros.filter((r) => r.status !== 'enviado').length;
    $('#topo-pendentes').textContent = S.enviando ? 'enviando…' : pend ? pend + ' pendente' + (pend > 1 ? 's' : '') : (S.registros.length ? 'tudo enviado ✓' : '');
    const abaFunil = document.querySelector('#abas button[data-aba=funil]');
    if (abaFunil) {
      const na = avisosPend().length;
      abaFunil.textContent = na ? 'Funil (' + na + ')' : 'Funil';
      abaFunil.title = na ? na + ' aviso' + (na > 1 ? 's' : '') + ' do escritório' : '';
    }
  }
  const TELAS = ['funil', 'etapa', 'lista', 'ficha', 'visita', 'historico', 'config'];
  function renderTela() {
    ({ funil: renderFunil, etapa: renderEtapa, lista: renderLista, ficha: renderFicha, visita: renderVisita, historico: renderHistorico, config: renderConfig }[S.tela] || renderFunil)();
  }
  /* ---------- atualização do app (2.2.0): o sw.js busca sempre na rede; a versão nova entra sozinha, sem atrapalhar o que está sendo feito ---------- */
  let swRecarregar = false;
  const ocupado = () => !!S.rec || S.tela === 'visita' || !!S.enviando;
  function recarregarSeLivre() {
    if (!swRecarregar || ocupado()) return;
    swRecarregar = false;
    location.reload();
  }
  function registrarSW() {
    if (!('serviceWorker' in navigator)) return;
    const tinhaControle = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!tinhaControle) return; // primeira instalação: a tela já é a versão nova
      swRecarregar = true;
      if (ocupado()) toast('Versão nova do app baixada — ela entra quando você sair do formulário.');
      recarregarSeLivre();
    });
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      const conferir = () => { if (navigator.onLine) reg.update().catch(() => {}); };
      conferir();
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') conferir(); });
      setInterval(conferir, 30 * 60000);
    }).catch(() => {});
  }

  function mostrarTela(t) {
    S.tela = t;
    TELAS.forEach((x) => { $('#view-' + x).hidden = x !== t; });
    const aba = abaDaTela(t);
    document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
    $('#barra-salvar').hidden = t !== 'visita';
    atualizarTopo();
    renderTela();
    window.scrollTo(0, 0);
    recarregarSeLivre();
  }
  // não refaz a tela da visita no meio de uma gravação ou digitação: ela só muda por ações do próprio vendedor
  function renderTudo() {
    atualizarTopo();
    if (S.tela === 'visita') return;
    const foco = document.activeElement;
    if (S.tela === 'lista' && foco && foco.id === 'busca') { renderItensLista(); renderSyncInfo(); return; } // não tira o teclado de quem está digitando
    renderTela();
  }

  function pedirVendedor() {
    const campo = S.vendedores.length
      ? (() => { const s = h('select', { id: 'modal-vendedor' }, h('option', { value: '' }, 'Escolha seu nome…'), S.vendedores.map((v) => h('option', { value: v }, v))); return s; })()
      : h('input', { type: 'text', id: 'modal-vendedor', placeholder: 'Seu nome completo', autocomplete: 'off' });
    modal([h('h3', null, 'Quem é você?'), h('p', { class: 'ajuda' }, 'O nome vai na frente de cada relatório que você enviar. Use o mesmo nome cadastrado no escritório.'), campo,
      h('button', { class: 'btn primario', type: 'button', id: 'modal-vendedor-ok', onclick: () => {
        const v = campo.value.trim();
        if (!v) { toast('Informe seu nome.', 'erro'); return; }
        fecharModal(); trocarVendedor(v); if (S.tela === 'config') renderConfig();
      } }, 'Continuar')]);
  }

  /* ---------- início ---------- */
  async function iniciar() {
    const c = lerCfg();
    S.vendedor = c.vendedor || ''; S.endpoint = c.endpoint || ''; S.token = c.token || ''; S.vendedores = c.vendedores || [];
    const link = lerLinkConfig();
    S.aguardandoLink = !!(link && !link.erro && link.muda); // nada sai nem entra até o vendedor responder
    document.body.append(h('datalist', { id: 'dl-municipios' }, L.MUNICIPIOS.map((m) => h('option', { value: m }))));
    try { S.registros = await DB.todosRegistros(); } catch (e) { S.registros = []; toast('Armazenamento local indisponível neste navegador.', 'erro'); }
    try {
      const r = await Promise.all([DB.todos('negocios'), DB.todos('visitas_srv'), DB.get('meta', 'sync'), DB.get('meta', 'avisos'), DB.get('meta', 'avisos_vistos'), DB.todos('entregaveis')]);
      S.srv = { negocios: r[0] || [], visitas: r[1] || [], meta: r[2] || null };
      definirOrfaos(r[2]);
      S.avisos = Array.isArray(r[3]) ? r[3] : [];
      S.vistos = {};
      (Array.isArray(r[4]) ? r[4] : []).forEach((k) => { S.vistos[k] = true; });
      S.entregas = {};
      (r[5] || []).forEach((e) => { S.entregas[e.chave] = e; });
    } catch (e) { S.srv = { negocios: [], visitas: [], meta: null }; S.avisos = []; S.vistos = {}; S.entregas = {}; }
    recomputar();
    try { S.draft = (await DB.get('rascunho', 'atual')) || novoDraft(); } catch (e) { S.draft = novoDraft(); }
    const base = novoDraft();
    S.draft = Object.assign(base, S.draft);
    S.draft.texto = Object.assign(novoDraft().texto, S.draft.texto);
    if (!S.draft.digitado) S.draft.digitado = {};
    if (!Array.isArray(S.draft.anexos)) S.draft.anexos = [];
    // rascunho da versão 1.x (sem etapa de destino) ou de negócio que não existe mais: começa do zero
    if (S.draft.negocioSel && (!S.draft.destino || (S.draft.negocioSel !== 'NOVO' && !negocioPorId(S.draft.negocioSel)))) S.draft = novoDraft();

    document.querySelectorAll('#abas button').forEach((b) => b.addEventListener('click', () => mostrarTela(b.dataset.aba === 'negocios' ? 'lista' : b.dataset.aba)));
    $('#btn-salvar').addEventListener('click', salvar);
    window.addEventListener('online', () => { atualizarTopo(); enviarPendentes(); S.sync.ultimaTentativa = 0; sincronizar(); });
    window.addEventListener('offline', atualizarTopo);
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.instalar = e; if (S.tela === 'config') renderConfig(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (S.tela === 'visita' && precisaGps() && !coordManual() && (!S.gps.best || Date.now() - S.gps.best.ts > 10 * 60000)) iniciarGPS();
      enviarPendentes();
      sincronizarSePassou();
    });
    setInterval(() => { if (navigator.onLine) { enviarPendentes(); sincronizarSePassou(); } }, 90000);

    registrarSW();
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

    await limparArquivosLiberados();
    mostrarTela('funil');
    if (link) {
      if (link.erro) toast(link.erro, 'erro');
      else if (!link.muda) aplicarPlanoLink(link);
      else if (await confirmarLink(link)) { toast('Configuração recebida ✓'); renderTudo(); }
    }
    if (!S.vendedor) pedirVendedor();
    enviarPendentes();
    sincronizar();
  }

  window.__CRM = { S, DB, L, sincronizar, recomputar, iniciarVisita, salvar, baixarPendentes, enviarPendentes, mostrarTela, retirarOrfaos, pedirProtecao }; // facilita testes e diagnóstico
  iniciar();
})();
