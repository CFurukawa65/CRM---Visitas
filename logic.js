/* logic.js — regras puras do app CRM Copasul do vendedor (sem DOM). 2.4.0 — caixa do Ambiental com arquivos e pontos de GPS; arquivos do Ambiental;
 * Encaminhar/Imprimir registrados; último envio à engenharia e ao Ambiental; processo arquivado.
 * 2.3.0 — CRM – Ambiental: situação, quem recebeu e mensagens do Ambiental na ficha.
 * 2.2.0 — funil de 8 etapas; anexos para a engenharia (PDF, Office, DWG…),
 * anotações que se acumulam (Ambiental e Detalhes do cliente) e "Últimas ações" com o botão Concluída.
 * Roda no navegador (window.Logic) e no node (module.exports), para poder ser testado.
 * Espelha o Processador 4.0.0: nomes das etapas, regra da situação em Projetos e lista de campos (um teste confere). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Logic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const APP_VERSAO = '2.4.0';
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

  /* ---------- funil: as 8 etapas (nomes oficiais, iguais aos do Processador) ---------- */
  const ETAPAS = [
    { v: 'Prospecção', t: 'Prospecção', n: 1 },
    { v: 'Oportunidade Mapeada', t: 'Oportunidade Mapeada', n: 2 },
    { v: 'Projetos', t: 'Projetos', n: 3 },
    { v: 'Apresentação', t: 'Apresentação', n: 4 },
    { v: 'Negociação', t: 'Negociação', n: 5 },
    { v: 'Fechamento', t: 'Fechamento', n: 6 },
    { v: 'Perdidos', t: 'Perdidos', n: 7 },
    { v: 'Arquivado', t: 'Arquivado', n: 8 },
  ];
  const ETAPA_NOMES = ETAPAS.map((e) => e.v);
  const ETAPA_PROJETOS = 'Projetos';
  const SUB_AGUARDANDO = 'Aguardando Projetos';
  const SUB_PRONTO = 'Projeto Pronto';
  const ORIGEM_PROJETOS = 'projetos';

  /** Para onde um negócio pode ir a partir de cada etapa (spec 3.2 + saídas flexíveis: arquivar de qualquer etapa aberta, perder de Apresentação/Negociação). */
  const SAIDAS = {
    'Prospecção': ['Oportunidade Mapeada', 'Arquivado'],
    'Oportunidade Mapeada': ['Projetos', 'Arquivado'],
    'Projetos': ['Apresentação', 'Arquivado'],
    'Apresentação': ['Negociação', 'Perdidos', 'Arquivado'],
    'Negociação': ['Fechamento', 'Perdidos', 'Arquivado'],
    'Fechamento': [],
    'Perdidos': [],
    'Arquivado': ['Oportunidade Mapeada', 'Projetos', 'Apresentação'],
  };
  const TITULO_ORIGEM = {
    'Oportunidade Mapeada|Prospecção': 'Avançar de Prospecção',
    'Projetos|Oportunidade Mapeada': 'Enviar de Oportunidade Mapeada',
    'Apresentação|Projetos': 'Vindos de Projetos',
    'Negociação|Apresentação': 'Avançar de Apresentação',
    'Fechamento|Negociação': 'Fechar de Negociação',
    'Perdidos|Negociação': 'Mover de Negociação',
    'Perdidos|Apresentação': 'Mover de Apresentação',
  };

  const semAcento = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  /** Qualquer nome de etapa (inclusive os do CRM antigo) → nome oficial. Igual a canonEtapa_ do Processador. Desconhecida volta como veio. */
  function canonEtapa(v) {
    const bruto = String(v == null ? '' : v).trim();
    const t = semAcento(bruto);
    if (!t) return '';
    for (let i = 0; i < ETAPA_NOMES.length; i++) if (semAcento(ETAPA_NOMES[i]) === t) return ETAPA_NOMES[i];
    if (/descart|arquiv/.test(t)) return 'Arquivado';
    if (/ganho|fechad|fechamento/.test(t)) return 'Fechamento';
    if (/perd/.test(t)) return 'Perdidos';
    if (/negoci/.test(t)) return 'Negociação';
    if (/apresent/.test(t)) return 'Apresentação';
    if (/projeto/.test(t)) return 'Projetos';
    if (/oportunid|mapead/.test(t)) return 'Oportunidade Mapeada';
    if (/prospec/.test(t)) return 'Prospecção';
    return bruto;
  }

  /* ---------- listas fechadas ---------- */
  const MOTIVOS_GANHO = ['Parcelamento RP', 'Preferência pela Marca', 'Qualidade de Projeto', 'Preço', 'Condições de Pagamento', 'Prazo de Entrega'];
  const MOTIVOS_PERDA = ['Preço', 'Condição de pagamento', 'Problema de relacionamento', 'Preferência por Marca', 'Falta de Atendimento'];
  const ORIGENS = ['Carteira de vendas', 'Indicação de parceiros', 'Canais Digitais', 'Eventos', 'Campanha Fábrica', 'Marketing'];
  const CAPTACOES = ['Indicação Cliente', 'Indicação Parceiro', 'Pesquisa Outorga', 'Pesquisa Área', 'Trajeto'];
  const SEGMENTOS = ['Grãos', 'Pecuária', 'Cana'];
  const TIPOS_SISTEMA = ['Pivô central', 'Carretel', 'Aspersão', 'Gotejamento', 'Dejetos', 'Outro'];
  const SLOTS_ENTREGA = [
    { k: 'croqui', t: 'Croqui (KML/PDF)' },
    { k: 'projeto', t: 'Projeto / Fichas técnicas' },
    { k: 'apresentacao', t: 'Apresentação formal' },
    { k: 'proposta_outorga', t: 'Proposta de outorga' },
    { k: 'proposta_licenciamento', t: 'Proposta de licenciamento' },
  ];
  /** Municípios da região (mesma lista do Processador; ajuda na digitação e na transcrição). */
  const MUNICIPIOS = [
    'Bandeirantes', 'Jaraguari', 'Rochedo', 'Campo Grande', 'Sidrolândia', 'Maracaju', 'Antônio João', 'Ponta Porã',
    'Amambai', 'Tacuru', 'Ribas do Rio Pardo', 'Santa Rita do Pardo', 'Bataguassu', 'Anaurilândia', 'Batayporã',
    'Taquarussu', 'Nova Andradina', 'Ivinhema', 'Jateí', 'Novo Horizonte do Sul', 'Naviraí', 'Angélica',
    'Nova Alvorada do Sul', 'Rio Brilhante', 'Dourados', 'Laguna Carapã', 'Fátima do Sul', 'Deodápolis',
    'Vicentina', 'Caarapó', 'Juti', 'Itaquiraí', 'Iguatemi', 'Eldorado', 'Mundo Novo',
  ];

  const asOpcoes = (arr) => arr.map((x) => ({ v: x, t: x }));

  /* ---------- definição dos campos ----------
   * tipo: texto_voz | texto | telefone | voz (voz OU digitado) | opcoes | estrelas | mes | data | sim_nao | multi | valor | arquivo
   * acumula: cada anotação vira uma entrada (data e autor) no negócio — nunca substitui a anterior.
 * max: duração máxima da gravação (s). numero: grava como número. grupo: ident (só negócio novo) | campo | sistema (o app só mostra) | legado.
   * key/tipo/rotulo dos campos (fora ident e arquivo) são iguais aos do Processador — um teste confere. */
  const CAMPOS = [
    // identificação (negócio novo): cliente e fazenda só digitados; município digitado OU por voz; telefone sempre digitado e opcional
    { key: 'cliente', grupo: 'ident', tipo: 'texto', rotulo: 'Nome do cliente', exemplo: 'Ex.: Valdemir Rossini', obrigatorio: true },
    { key: 'fazenda', grupo: 'ident', tipo: 'texto', rotulo: 'Fazenda', exemplo: 'Ex.: Fazenda Samambaia' },
    { key: 'municipio', grupo: 'ident', tipo: 'texto_voz', rotulo: 'Município', exemplo: 'Ex.: Batayporã', max: 30 },
    { key: 'telefone', grupo: 'ident', tipo: 'telefone', rotulo: 'Telefone', exemplo: 'Ex.: (67) 99999-0000' },
    // narrativos (voz ou digitação)
    { key: 'assunto', grupo: 'campo', tipo: 'voz', rotulo: 'O que foi tratado na visita', exemplo: 'Ex.: Apresentei o projeto de 6 pivôs; o cliente quer ajustar o valor', max: 360 },
    { key: 'observacoes', grupo: 'campo', tipo: 'voz', rotulo: 'Observações gerais (fale à vontade)', exemplo: 'Ex.: Cliente comparando com outra marca; decide depois da colheita', max: 360 },
    { key: 'proxima_acao', grupo: 'campo', tipo: 'voz', rotulo: 'Próxima ação', exemplo: 'Ex.: Voltar na sexta com o valor ajustado', max: 360 },
    { key: 'requisitos', grupo: 'campo', tipo: 'voz', rotulo: 'Requisitos do projeto', exemplo: 'Ex.: 2 pivôs de 80 ha, captação no córrego a 1,2 km, energia trifásica no local', max: 360 },
    { key: 'energia_eletrica', grupo: 'campo', tipo: 'voz', rotulo: 'Energia elétrica', exemplo: 'Ex.: Rede trifásica a 800 m; cliente pediu a ligação à concessionária', max: 360 },
    { key: 'implantacao', grupo: 'campo', tipo: 'voz', rotulo: 'Implantação do projeto', exemplo: 'Ex.: Obra civil por conta do cliente; montagem em março', max: 360 },
    { key: 'participantes', grupo: 'campo', tipo: 'voz', rotulo: 'Participantes da reunião', exemplo: 'Ex.: Valdemir, o filho Marcos e o gerente da fazenda', max: 360 },
    { key: 'concorrente_nome', grupo: 'campo', tipo: 'voz', rotulo: 'Qual concorrente?', exemplo: 'Ex.: Bauer', max: 60, mostrarSe: { key: 'concorrente', igual: 'sim' } },
    { key: 'pagamento_detalhe', grupo: 'campo', tipo: 'voz', rotulo: 'Detalhe do pagamento', exemplo: 'Ex.: Financiamento BB, entrada de 20%', max: 360 },
    // anotações que se acumulam (em todas as etapas, recolhidas no fim do formulário)
    { key: 'ambiental', grupo: 'campo', tipo: 'voz', acumula: true, rotulo: 'Informação para o Ambiental', exemplo: 'Ex.: Outorga do poço vence em março; o cliente tem dúvida sobre a reserva legal', max: 360 },
    { key: 'detalhes_cliente', grupo: 'campo', tipo: 'voz', acumula: true, rotulo: 'Detalhes do cliente', exemplo: 'Ex.: Prefere reunião cedo; quem decide a parte técnica é o filho', max: 240 },
    // seleções, datas, valores
    { key: 'captacao', grupo: 'campo', tipo: 'opcoes', rotulo: 'Captação', opcoes: asOpcoes(CAPTACOES) },
    { key: 'previsao_contato', grupo: 'campo', tipo: 'data', rotulo: 'Previsão de contato' },
    { key: 'data_visita_prevista', grupo: 'campo', tipo: 'data', rotulo: 'Data para visita' },
    { key: 'responsavel', grupo: 'campo', tipo: 'texto', rotulo: 'Nome do responsável', exemplo: 'Ex.: Marcos (filho do proprietário)' },
    { key: 'tipo_sistema', grupo: 'campo', tipo: 'opcoes', rotulo: 'Tipo de sistema do projeto', opcoes: asOpcoes(TIPOS_SISTEMA) },
    { key: 'segmentacao', grupo: 'campo', tipo: 'multi', rotulo: 'Segmentação do cliente', opcoes: asOpcoes(SEGMENTOS) },
    { key: 'data_entrega_prevista', grupo: 'campo', tipo: 'data', rotulo: 'Entrega prevista do projeto' },
    { key: 'probabilidade', grupo: 'campo', tipo: 'estrelas', rotulo: 'Probabilidade de compra' },
    { key: 'previsao_compra', grupo: 'campo', tipo: 'mes', rotulo: 'Previsão de compra' },
    { key: 'valor_apresentado', grupo: 'campo', tipo: 'valor', numero: true, rotulo: 'Valor apresentado (R$)' },
    { key: 'valor_fechado', grupo: 'campo', tipo: 'valor', numero: true, rotulo: 'Valor fechado (R$)' },
    { key: 'concorrente', grupo: 'campo', tipo: 'sim_nao', rotulo: 'Tem concorrente?' },
    { key: 'concorrente_valor', grupo: 'campo', tipo: 'valor', numero: true, rotulo: 'Valor do concorrente (R$)' },
    { key: 'pagamento_tipo', grupo: 'campo', tipo: 'opcoes', rotulo: 'Pagamento', opcoes: [{ v: 'Próprio', t: 'Recurso próprio' }, { v: 'Financiado', t: 'Financiamento' }] },
    { key: 'motivo', grupo: 'campo', tipo: 'opcoes', rotulo: 'Motivo' },
    { key: 'proxima_acao_data', grupo: 'campo', tipo: 'data', rotulo: 'Data da próxima ação' },
    { key: 'origem', grupo: 'campo', tipo: 'opcoes', rotulo: 'Origem do contato', opcoes: asOpcoes(ORIGENS) },
    // o app só mostra (quem decide é o funil / Projetos)
    { key: 'etapa', grupo: 'sistema', tipo: 'opcoes', rotulo: 'Etapa do funil', opcoes: ETAPAS },
    { key: 'substatus', grupo: 'sistema', tipo: 'opcoes', rotulo: 'Situação em Projetos', opcoes: asOpcoes([SUB_AGUARDANDO, SUB_PRONTO]) },
    { key: 'acao_status', grupo: 'sistema', tipo: 'opcoes', rotulo: 'Situação da próxima ação', opcoes: asOpcoes(['Concluída']) },
    { key: 'acao_ref', grupo: 'sistema', tipo: 'texto', rotulo: 'Ação concluída (referência)' },
    // arquivo (não entra na conferência com o Processador)
    { key: 'pdf', grupo: 'campo', tipo: 'arquivo', rotulo: 'PDF do projeto (planilha do orçamento)' },
    // legado: estimativas da 1.x; continuam legíveis na ficha e no histórico
    { key: 'est_pivos', grupo: 'legado', tipo: 'voz', numero: true, rotulo: 'Nº de pivôs (estimativa)', exemplo: 'Diga só o número. Ex.: seis', max: 15 },
    { key: 'est_hectares', grupo: 'legado', tipo: 'voz', numero: true, rotulo: 'Hectares (estimativa)', exemplo: 'Diga só o número. Ex.: quatrocentos e cinquenta', max: 15 },
  ];

  const campoPorChave = (k) => CAMPOS.find((c) => c.key === k);
  const camposAudio = () => CAMPOS.filter((c) => c.tipo === 'voz' || c.tipo === 'texto_voz').map((c) => c.key);

  /* ---------- formulário de cada etapa ----------
   * itens: ordem na tela. obrig: exige preenchimento. rotulo: texto próprio da etapa. sempre: aparece mesmo com mostrarSe.
   * gps: bloco de local (GPS ou coordenada manual). anexos: KML/KMZ, fotos e arquivos (PDF, Office, DWG, DXF, CSV, TXT) para a engenharia. entregaveis: arquivos recebidos de Projetos.
   * proposta: PDF/planilha da proposta ('opcional' ou true = bloco em destaque). anexosObrig: exige ≥1 anexo para a engenharia ao entrar na etapa.
   * recolhido: caixa recolhida no fim do formulário (anotações que se acumulam). */
  const FORMS = {
    'Prospecção': { gps: true, itens: [
      { k: 'captacao' }, { k: 'previsao_contato' }, { k: 'observacoes', rotulo: 'Observações' },
    ] },
    'Oportunidade Mapeada': { gps: true, itens: [
      { k: 'responsavel' }, { k: 'tipo_sistema' }, { k: 'segmentacao' },
      { k: 'assunto', rotulo: 'Informações coletadas' }, { k: 'proxima_acao' }, { k: 'proxima_acao_data' },
    ] },
    'Projetos': { gps: true, anexos: true, anexosObrig: true, itens: [
      { k: 'tipo_sistema', obrig: true }, { k: 'data_entrega_prevista' },
      { k: 'requisitos', obrig: true, rotulo: 'Requisitos do projeto (detalhes essenciais de campo)' }, { k: 'observacoes', rotulo: 'Observações' },
    ] },
    'Apresentação': { entregaveis: true, itens: [
      { k: 'energia_eletrica' }, { k: 'pagamento_tipo', rotulo: 'Forma de pagamento' }, { k: 'pagamento_detalhe' }, { k: 'implantacao' },
      { k: 'previsao_compra' }, { k: 'proxima_acao_data', rotulo: 'Data da próxima reunião' },
      { k: 'assunto', rotulo: 'Resumo da apresentação' }, { k: 'proxima_acao' },
    ] },
    'Negociação': { proposta: 'opcional', itens: [
      { k: 'valor_apresentado', obrig: true }, { k: 'probabilidade', rotulo: 'Temperatura do negócio (1 a 5 estrelas)' },
      { k: 'pagamento_tipo', rotulo: 'Modalidade' }, { k: 'pagamento_detalhe', rotulo: 'Condição de pagamento / linha de crédito e banco' },
      { k: 'concorrente' }, { k: 'concorrente_nome' }, { k: 'participantes' },
      { k: 'assunto', rotulo: 'Resumo da negociação' }, { k: 'previsao_compra' }, { k: 'proxima_acao_data', rotulo: 'Data da próxima reunião' }, { k: 'proxima_acao' },
    ] },
    'Fechamento': { proposta: true, itens: [
      { k: 'valor_fechado', obrig: true }, { k: 'motivo', rotulo: 'Motivo do ganho' }, { k: 'implantacao', rotulo: 'Implantação' },
      { k: 'assunto', obrig: true, rotulo: 'Condições de fechamento (prazos, parceiros e responsáveis)' },
    ] },
    'Perdidos': { itens: [
      { k: 'motivo', obrig: true, rotulo: 'Motivo da perda' }, { k: 'concorrente_nome', sempre: true, rotulo: 'Qual concorrente?' }, { k: 'concorrente_valor' },
      { k: 'assunto', rotulo: 'Detalhes adicionais (opcional)' },
    ] },
    'Arquivado': { itens: [
      { k: 'assunto', obrig: true, rotulo: 'Motivo do arquivamento' }, { k: 'proxima_acao_data', rotulo: 'Previsão de retorno' },
    ] },
  };

  // 10/dez: em TODAS as etapas, por último e recolhidas — Ambiental e Detalhes do cliente (o que for anotado se acumula no negócio)
  Object.keys(FORMS).forEach((e) => { FORMS[e].itens = FORMS[e].itens.concat([{ k: 'ambiental', recolhido: true }, { k: 'detalhes_cliente', recolhido: true }]); });

  const formDaEtapa = (etapa) => FORMS[etapa] || { itens: [] };

  /** Motivos válidos para a etapa de destino (lista de valores) ou null quando a etapa não tem lista. */
  function motivosDaEtapa(etapa) {
    return etapa === 'Fechamento' ? MOTIVOS_GANHO : etapa === 'Perdidos' ? MOTIVOS_PERDA : null;
  }

  function opcoesDoCampo(def, etapa) {
    if (def.key === 'motivo') return asOpcoes(motivosDaEtapa(etapa) || []);
    return def.opcoes || [];
  }

  function campoVisivel(def, valores) {
    const m = def.mostrarSe;
    if (!m) return true;
    const v = valores ? valores[m.key] : undefined;
    if (m.igual !== undefined) return v === m.igual;
    if (m.em) return m.em.indexOf(v) >= 0;
    return true;
  }

  /** Campos do formulário da etapa, na ordem da tela, já com o texto e a obrigatoriedade daquela etapa: [{ def, item }]. */
  function camposDoForm(etapa, valores) {
    const f = formDaEtapa(etapa);
    const out = [];
    f.itens.forEach((it) => {
      const base = campoPorChave(it.k);
      if (!base) return;
      const def = Object.assign({}, base, it.rotulo ? { rotulo: it.rotulo } : {}, { obrigatorio: !!it.obrig });
      if (!it.sempre && !campoVisivel(def, valores)) return;
      out.push({ def, item: it });
    });
    return out;
  }

  /* ---------- regra da situação em Projetos e mescla de campos (espelha camposEfetivos_ do Processador) ---------- */
  /** Aplica os campos tocados de UMA visita ao estado do negócio: null apaga; a etapa vira o nome oficial;
   *  ao tocar em Projetos a situação vira "Aguardando Projetos" (se a visita não disser outra); em outra etapa a situação some;
   *  pacote do Portal de Projetos (origem 'projetos') marca "Projeto Pronto". */
  function aplicarCampos(estado, campos, origem) {
    campos = campos || {};
    Object.keys(campos).forEach((k) => { if (campos[k] === null) delete estado[k]; else estado[k] = campos[k]; });
    const e = campos.etapa;
    if (typeof e === 'string' && e) {
      estado.etapa = canonEtapa(e);
      if (estado.etapa === ETAPA_PROJETOS) { if (campos.substatus === undefined) estado.substatus = SUB_AGUARDANDO; }
      else delete estado.substatus;
    }
    if (origem === ORIGEM_PROJETOS) estado.substatus = SUB_PRONTO;
    return estado;
  }

  const etapaDe = (n) => canonEtapa(((n && n.campos) || {}).etapa);
  const substatusDe = (n) => {
    const c = (n && n.campos) || {};
    if (etapaDe(n) !== ETAPA_PROJETOS) return '';
    return c.substatus || SUB_AGUARDANDO;
  };
  const itensEntrega = (n) => (n && n.entrega && Array.isArray(n.entrega.itens) ? n.entrega.itens.filter((i) => i && i.id) : []);
  /** Projeto pronto = a engenharia entregou (situação "Projeto Pronto" ou há arquivos entregues). */
  const projetoPronto = (n) => substatusDe(n) === SUB_PRONTO || (etapaDe(n) === ETAPA_PROJETOS && itensEntrega(n).length > 0);

  /* ---------- números, valores e coordenadas digitados ---------- */
  /** "R$ 6.162.000,00" / "6162000" / "6.162.000" / "1500,50" / "1.5" → número; vazio ou inválido → null. */
  function parseValor(s) {
    if (typeof s === 'number') return isFinite(s) && s >= 0 ? s : null;
    let t = String(s == null ? '' : s).replace(/R\$|\s/gi, '');
    if (!t || !/^\d[\d.,]*$/.test(t)) return null;
    if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
    const n = Number(t);
    return isFinite(n) ? Math.round(n * 100) / 100 : null;
  }

  /** "-21.5, -52.3" / "-21,5 -52,3" / "-21,5; -52,3" → { lat, lng }; senão null. Latitude ±90, longitude ±180. */
  function parseCoord(s) {
    const t = String(s == null ? '' : s).replace(/[−–—]/g, '-');
    const nums = t.match(/-?\d+(?:[.,]\d+)?/g);
    if (!nums || nums.length !== 2) return null;
    const lat = Number(nums[0].replace(',', '.')), lng = Number(nums[1].replace(',', '.'));
    if (!isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
    return { lat, lng };
  }
  /** Coordenada fora do Brasil quase sempre é erro de digitação (sinal trocado, latitude/longitude invertidas). */
  const coordNoBrasil = (c) => !!c && c.lat >= -34 && c.lat <= 6 && c.lng >= -74 && c.lng <= -34;

  /** R$/ha de um valor sobre a área do projeto; null sem área. */
  function valorHa(valor, area) {
    return typeof valor === 'number' && isFinite(valor) && valor > 0 && typeof area === 'number' && isFinite(area) && area > 0 ? Math.round(valor / area * 100) / 100 : null;
  }
  /** Área (ha) do projeto vigente do negócio, ou null. */
  const areaDoNegocio = (n) => (n && n.projeto && typeof n.projeto.area_ha === 'number' && n.projeto.area_ha > 0 ? n.projeto.area_ha : null);

  /* ---------- anexos de campo ---------- */
  const FOTO_MAX_LADO = 1600, FOTO_QUALIDADE = 0.8;
  const MAX_KML_BYTES = 8 * 1048576, MAX_PROPOSTA_BYTES = 8 * 1048576, MAX_ARQUIVO_BYTES = 12 * 1048576;
  const ehVideo = (nome, mime) => /^video\//i.test(String(mime || '')) || /\.(mp4|mov|avi|mkv|3gp|m4v|wmv|mpg|mpeg|flv)$/i.test(String(nome || ''));
  /** 'kml' | 'foto' | 'proposta' | 'video' | '' (tipo não aceito neste app). */
  function tipoAnexo(nome, mime) {
    const n = String(nome || '').toLowerCase(), m = String(mime || '').toLowerCase();
    if (ehVideo(n, m)) return 'video';
    if (/\.(kml|kmz)$/.test(n) || /vnd\.google-earth/.test(m)) return 'kml';
    if (/^image\//.test(m) || /\.(jpe?g|png|webp|heic|heif)$/.test(n)) return 'foto';
    if (/\.(xlsx|xls|csv)$/.test(n) || /spreadsheet|ms-excel|csv/.test(m)) return 'proposta';
    return '';
  }
  /** Mensagem de erro (texto) ou '' se o arquivo pode ser anexado como esse tipo. */
  function erroAnexo(tipo, nome, bytes) {
    if (tipo === 'video') return 'Vídeo não é aceito. Anexe fotos da área.';
    if (!tipo) return 'Tipo de arquivo não aceito aqui (use KML/KMZ ou foto).';
    if (tipo === 'kml' && bytes > MAX_KML_BYTES) return 'O KML/KMZ passa de 8 MB.';
    if (tipo === 'proposta' && bytes > MAX_PROPOSTA_BYTES) return 'A planilha passa de 8 MB.';
    if (bytes > MAX_ARQUIVO_BYTES) return 'O arquivo passa de 12 MB.';
    return '';
  }
  /** Novo tamanho da foto: lado maior até 1600 px, sem ampliar. */
  function dimensoesFoto(w, h, max) {
    max = max || FOTO_MAX_LADO;
    const lado = Math.max(w, h);
    if (!(lado > max)) return { w, h };
    const f = max / lado;
    return { w: Math.max(1, Math.round(w * f)), h: Math.max(1, Math.round(h * f)) };
  }
  /** Nome do arquivo no pacote: anexo_01.kml, anexo_02.jpg… (só caracteres aceitos pelo recebedor). */
  function nomeAnexoPacote(i, tipo, nomeOriginal, mime) {
    const o = String(nomeOriginal || '').toLowerCase();
    if (tipo === 'ambiental') { const e = String(mime || '').toLowerCase() === 'image/jpeg' ? 'jpg' : extDe(o); return 'anexo_' + (i < 9 ? '0' : '') + (i + 1) + '.' + (e === 'jpeg' ? 'jpg' : e); }
    let ext = tipo === 'engenharia' ? extDe(o) : tipo === 'foto' ? 'jpg' : tipo === 'kml' ? (/\.kmz$/.test(o) ? 'kmz' : 'kml') : /\.csv$/.test(o) ? 'csv' : /\.xls$/.test(o) && !/\.xlsx$/.test(o) ? 'xls' : 'xlsx';
    return 'anexo_' + (i < 9 ? '0' : '') + (i + 1) + '.' + ext;
  }

  /* ---------- "📎 Anexar arquivos" para a engenharia (2.2.0) — as mesmas regras do recebedor e do app do escritório ---------- */
  const EXT_ENGENHARIA = ['pdf', 'docx', 'xlsx', 'pptx', 'dwg', 'dxf', 'csv', 'txt'];
  const MIME_ENGENHARIA = {
    pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    dwg: 'application/acad', dxf: 'image/vnd.dxf', csv: 'text/csv', txt: 'text/plain',
  };
  const extDe = (nome) => (/\.([a-z0-9]{1,8})$/.exec(String(nome || '').toLowerCase()) || ['', ''])[1];
  const TIPOS_ACEITOS = 'PDF, Word (.docx), Excel (.xlsx), PowerPoint (.pptx), DWG, DXF, CSV, TXT, KML/KMZ e fotos';
  /**
   * Arquivo escolhido em "Anexar arquivos": { tipo: 'kml' | 'foto' | 'engenharia', ext, mime } ou { erro }.
   * Recusa o que pode comprometer a segurança: vídeo, compactados, Office antigo ou com macro, páginas da web/SVG, programas e scripts.
   */
  function classificarArquivo(nome, mime, bytes) {
    const ext = extDe(nome), m = String(mime || '').toLowerCase();
    if (ehVideo(nome, mime)) return { erro: 'vídeo não é aceito. Anexe fotos da área.' };
    if (/^(zip|zipx|rar|7z|tar|gz|tgz|bz2|xz|cab|iso|arj|lz|lzh)$/.test(ext) || /zip|rar|7z|compressed/.test(m)) return { erro: 'arquivo compactado (zip, rar, 7z…) não é aceito. Envie os arquivos soltos.' };
    if (/^(doc|dot|xls|xlt|ppt|pot|pps|rtf)$/.test(ext)) return { erro: 'formato antigo do Office não é aceito por segurança. Salve como .docx, .xlsx ou .pptx (ou em PDF).' };
    if (/^(docm|dotm|xlsm|xltm|xlsb|xlam|pptm|potm|ppsm|ppam|sldm)$/.test(ext)) return { erro: 'arquivo do Office com macro não é aceito. Salve sem macros (.docx, .xlsx ou .pptx).' };
    if (/^(html?|xhtml|mht|mhtml|hta|svg|svgz|xml|xsl)$/.test(ext) || /html|svg/.test(m)) return { erro: 'página da web ou SVG não é aceito por segurança. Envie em PDF.' };
    if (/^(exe|msi|msp|bat|cmd|com|scr|pif|cpl|dll|sys|jar|apk|aab|app|dmg|pkg|deb|rpm|sh|bash|zsh|ps1|psm1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|py|pl|rb|php|lnk|url|reg|inf|gadget|msc|appx|msix|iqy|slk|scf)$/.test(ext)) return { erro: 'programa ou script não é aceito por segurança.' };
    if (ext === 'kml' || ext === 'kmz') return bytes > MAX_KML_BYTES ? { erro: 'o KML/KMZ passa de 8 MB.' } : { tipo: 'kml', ext, mime: m || 'application/octet-stream' };
    if (/^(jpe?g|png|webp|heic|heif|gif|bmp)$/.test(ext) || (!ext && /^image\//.test(m))) return { tipo: 'foto', ext, mime: 'image/jpeg' };
    if (EXT_ENGENHARIA.indexOf(ext) < 0) return { erro: 'tipo de arquivo não aceito. Aceitos: ' + TIPOS_ACEITOS + '.' };
    if (bytes > MAX_ARQUIVO_BYTES) return { erro: 'o arquivo passa de 12 MB.' };
    return { tipo: 'engenharia', ext, mime: MIME_ENGENHARIA[ext] };
  }
  /** Nomes dos itens de um ZIP (Office .docx/.xlsx/.pptx, KMZ): pelo diretório central; sem ele, pelos cabeçalhos locais. */
  function nomesNoZip(b) {
    const u16 = (i) => b[i] | (b[i + 1] << 8);
    const u32 = (i) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
    const texto = (i, n) => { let s = ''; for (let k = 0; k < n && i + k < b.length; k++) s += String.fromCharCode(b[i + k]); return s; };
    const out = [];
    for (let i = b.length - 22; i >= 0 && i >= b.length - 65557; i--) {
      if (u32(i) !== 0x06054b50) continue;
      let p = u32(i + 16);
      const total = u16(i + 10);
      for (let k = 0; k < total && p + 46 <= b.length && u32(p) === 0x02014b50; k++) {
        const ln = u16(p + 28);
        out.push(texto(p + 46, ln));
        p += 46 + ln + u16(p + 30) + u16(p + 32);
      }
      break;
    }
    if (out.length) return out;
    for (let p = 0; p + 30 <= b.length && out.length < 5000;) {
      if (u32(p) !== 0x04034b50) { p++; continue; }
      const ln = u16(p + 26);
      out.push(texto(p + 30, ln));
      p += 30 + ln;
    }
    return out;
  }
  /**
   * Confere o começo do arquivo com a extensão (como o recebedor) e recusa Office com macro, objeto embutido ou ActiveX.
   * bytes: Uint8Array do arquivo. Devolve '' (ok) ou o motivo da recusa.
   */
  function erroConteudo(ext, bytes) {
    const b = bytes || new Uint8Array(0);
    const ascii = (ini, fim) => { let s = ''; for (let i = ini; i < Math.min(fim, b.length); i++) s += String.fromCharCode(b[i]); return s; };
    const zip = b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
    const ole = b.length > 8 && b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
    const semNulo = () => { for (let i = 0; i < Math.min(b.length, 8192); i++) if (b[i] === 0) return false; return true; };
    const naoConfere = 'o conteúdo não confere com a extensão .' + ext + ' — não foi anexado.';
    if (!b.length) return 'o arquivo está vazio.';
    if (ext === 'pdf') return ascii(0, 1024).indexOf('%PDF') >= 0 ? '' : naoConfere;
    if (ext === 'docx' || ext === 'xlsx' || ext === 'pptx') {
      if (!zip) return naoConfere;
      const nomes = nomesNoZip(b);
      const pasta = { docx: 'word/', xlsx: 'xl/', pptx: 'ppt/' }[ext];
      if (!nomes.some((x) => x.indexOf(pasta) === 0)) return naoConfere;
      if (nomes.some((x) => /vbaproject|vbadata|\/embeddings\/|activex|macrosheets|oleobject/i.test(x))) return 'arquivo do Office com macro, objeto embutido ou ActiveX não é aceito por segurança. Salve uma cópia sem esses itens (ou em PDF).';
      return '';
    }
    if (ext === 'kmz') return zip ? '' : naoConfere;
    if (ext === 'kml') { const t = ascii(0, 8192); return semNulo() && /<kml[\s>]/i.test(t) && !/<!entity/i.test(t) ? '' : naoConfere; }
    if (ext === 'dwg') return /^AC\d{4}/.test(ascii(0, 6)) ? '' : naoConfere;
    if (ext === 'dxf') return /^\s*0\s+SECTION/.test(ascii(0, 200)) || ascii(0, 18) === 'AutoCAD Binary DXF' ? '' : naoConfere;
    if (ext === 'txt') return semNulo() && !/<\s*(script|html|\?php)/i.test(ascii(0, 4096)) ? '' : naoConfere;
    if (ext === 'csv') { const t = ascii(0, 2); return semNulo() && t.charAt(0) !== '<' && !zip && !ole && t !== 'MZ' ? '' : naoConfere; }
    return '';
  }

  /* ---------- nomes ---------- */
  function sanitizeNome(s) {
    return String(s == null ? '' : s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const dois = (n) => (n < 10 ? '0' : '') + n;
  const fmtDataCurta = (d) => dois(d.getDate()) + MESES[d.getMonth()] + String(d.getFullYear()).slice(-2); // 24nov26
  const fmtHora = (d) => dois(d.getHours()) + dois(d.getMinutes()); // 1545

  /** "Vendedor - Cliente - Fazenda - Município - 24nov26 1545" */
  function nomeRelatorio(o) {
    const partes = [o.cliente, o.fazenda, o.municipio].map(sanitizeNome).filter(Boolean);
    const id = partes.length ? partes.join(' - ') : '(sem identificação)';
    const vend = sanitizeNome(o.vendedor) || '(sem vendedor)';
    const quando = fmtDataCurta(o.data) + ' ' + fmtHora(o.data);
    let nome = vend + ' - ' + id + ' - ' + quando;
    if (nome.length > 150) nome = vend + ' - ' + id.slice(0, 150 - vend.length - quando.length - 6) + ' - ' + quando;
    return nome;
  }

  function gerarCodigoProvisorio(data, rand) {
    const r = (rand || Math.random)();
    const sufixo = Math.floor(r * Math.pow(36, 5)).toString(36).toUpperCase().padStart(5, '0');
    return 'PRV-' + data.getFullYear() + dois(data.getMonth() + 1) + dois(data.getDate()) + '-' + sufixo;
  }
  function gerarId() {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
    const h = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
    return h() + h() + '-' + h() + '-' + h() + '-' + h() + '-' + h() + h() + h();
  }
  function extPorMime(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.indexOf('webm') >= 0) return 'webm';
    if (m.indexOf('ogg') >= 0) return 'ogg';
    if (m.indexOf('mp4') >= 0 || m.indexOf('aac') >= 0) return 'm4a';
    if (m.indexOf('mpeg') >= 0) return 'mp3';
    if (m.indexOf('wav') >= 0) return 'wav';
    return 'bin';
  }
  /** Telefone digitado: deixa só números e os símbolos usuais. */
  function limparTelefone(s) {
    return String(s == null ? '' : s).replace(/[^\d()+\-\s.]/g, '').replace(/\s+/g, ' ').trim();
  }

  /* ---------- data real da visita (registros antigos lançados pelo escritório no app, até a 1.2.0) ---------- */
  function dataHoraVisita(dataStr, horaStr) {
    const md = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dataStr || ''));
    if (!md) return null;
    const mh = /^(\d{2}):(\d{2})$/.exec(String(horaStr || ''));
    const semHora = !mh;
    const d = new Date(+md[1], +md[2] - 1, +md[3], mh ? +mh[1] : 12, mh ? +mh[2] : 0, 0, 0);
    if (isNaN(d.getTime()) || d.getFullYear() !== +md[1] || d.getMonth() !== +md[2] - 1 || d.getDate() !== +md[3]) return null;
    return { iso: d.toISOString(), semHora: semHora, data: d };
  }
  const quandoDoRegistro = (r) => r.dataVisita || r.criadoEm;

  /** Junta os campos TOCADOS de várias visitas do mesmo negócio, da mais antiga para a mais nova (mesmas regras do escritório). */
  function mesclarCampos(registros) {
    const ordenados = registros.slice().sort((a, b) => {
      const ta = Date.parse(quandoDoRegistro(a)), tb = Date.parse(quandoDoRegistro(b));
      return ta !== tb ? ta - tb : String(a.id).localeCompare(String(b.id));
    });
    const estado = {};
    ordenados.forEach((r) => aplicarCampos(estado, r.campos, r.origem));
    return estado;
  }

  /** Negócios conhecidos neste aparelho (pela ordem da última visita). */
  function listaNegocios(registros) {
    const mapa = {};
    registros.slice().sort((a, b) => Date.parse(a.criadoEm) - Date.parse(b.criadoEm)).forEach((r) => {
      const n = mapa[r.negocioId] || (mapa[r.negocioId] = { id: r.negocioId, cliente: '', fazenda: '', municipio: '', ultimaVisita: r.criadoEm, provisorio: String(r.negocioId).indexOf('PRV-') === 0 });
      const ident = r.identificacao || {};
      if (ident.cliente) n.cliente = ident.cliente;
      if (ident.fazenda) n.fazenda = ident.fazenda;
      if (ident.municipio) n.municipio = ident.municipio;
      n.ultimaVisita = r.criadoEm;
    });
    return Object.keys(mapa).map((k) => mapa[k]).sort((a, b) => Date.parse(b.ultimaVisita) - Date.parse(a.ultimaVisita));
  }
  function rotuloNegocio(n) {
    const partes = [n.cliente, n.fazenda].filter(Boolean).join(' — ');
    const base = partes || '(identificar no escritório)';
    return base + (n.municipio ? ' (' + n.municipio + ')' : '');
  }

  /* ---------- validação ----------
   * d = { negocioSel ('NOVO' ou id), etapa (destino), entrando (a visita muda o negócio de etapa), texto { cliente… },
   *       valores (efetivos: o que o negócio já tem + o que foi tocado agora), audios { chave: gravação }, anexos [{tipo}] }
   * Obrigatórios por etapa: ver FORMS (item.obrig). Em Projetos, ao entrar na etapa: ao menos um anexo para a engenharia (KML/KMZ, foto ou arquivo).
   * Campo de voz vale com áudio gravado OU texto (digitado agora ou já existente). */
  function validarRegistro(d) {
    const erros = [];
    const v = d.valores || {};
    const audios = d.audios || {};
    if (!d.negocioSel) { erros.push('Escolha o negócio.'); return erros; }
    if (d.negocioSel === 'NOVO' && !(d.texto && d.texto.cliente && d.texto.cliente.trim())) erros.push('Digite o nome do cliente.');
    const preenchido = (x) => (typeof x === 'string' ? x.trim() !== '' : Array.isArray(x) ? x.length > 0 : x !== undefined && x !== null && x !== '');
    camposDoForm(d.etapa, v).forEach((c) => {
      const def = c.def;
      if (!c.item.obrig) return;
      const ok = def.tipo === 'valor' ? typeof v[def.key] === 'number' && v[def.key] > 0
        : def.tipo === 'voz' ? !!audios[def.key] || preenchido(v[def.key])
          : preenchido(v[def.key]);
      if (!ok) erros.push(def.tipo === 'voz' ? 'Grave ou digite: ' + def.rotulo + '.' : def.tipo === 'valor' ? 'Informe o ' + def.rotulo.toLowerCase().replace(/\s*\(r\$\)/, '') + ' (maior que zero).' : 'Preencha: ' + def.rotulo + '.');
    });
    Object.keys(v).forEach((k) => {
      const def = campoPorChave(k);
      if (def && def.tipo === 'valor' && v[k] !== undefined && v[k] !== null && !(typeof v[k] === 'number' && isFinite(v[k]) && v[k] >= 0)) erros.push('Valor inválido em ' + def.rotulo + '.');
    });
    const f = formDaEtapa(d.etapa);
    if (f.anexosObrig && d.entrando !== false && !((d.anexos || []).some((a) => a.tipo === 'kml' || a.tipo === 'foto' || a.tipo === 'engenharia'))) erros.push('Anexe ao menos um arquivo para a engenharia (KML/KMZ, foto da área, PDF, planilha, DWG…).');
    return erros;
  }

  /* ---------- utilidades de exibição ---------- */
  function fmtDur(seg) { const s = Math.max(0, Math.round(seg || 0)); return Math.floor(s / 60) + ':' + dois(s % 60); }
  function fmtBytes(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  const mesmoVendedor = (a, b) => semAcento(String(a || '').replace(/\s+/g, ' ').trim()) === semAcento(String(b || '').replace(/\s+/g, ' ').trim()) && semAcento(a) !== '';
  const hojeIso = (d) => { d = d || new Date(); return d.getFullYear() + '-' + dois(d.getMonth() + 1) + '-' + dois(d.getDate()); };
  const ehNumero = (x) => typeof x === 'number' && isFinite(x);

  /** 'vencida' (antes de hoje), 'hoje' ou '' (futura / sem data). */
  function acaoVencida(data, hoje) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(data || ''))) return '';
    const h = hoje || hojeIso();
    return data < h ? 'vencida' : data === h ? 'hoje' : '';
  }

  /* ---------- anotações que se acumulam e situação da próxima ação (2.2.0) ---------- */
  const ACUMULA = ['ambiental', 'detalhes_cliente'];
  const ACAO_CONCLUIDA = 'Concluída';
  /** Registro leve, sem visita: "acao" (ação concluída) e "uso" (arquivo encaminhado/impresso, 2.4.0). */
  const ehAcaoReg = (r) => !!r && (r.tipoRegistro === 'acao' || r.tipoRegistro === 'uso');
  /** Referência da próxima ação (texto + data): a MESMA conta do Processador (eaRefAcao_). O escritório só aceita "Concluída" para a ação que ele conhece. */
  function refAcao(texto, data) {
    const t = semAcento(texto).replace(/\s+/g, ' ').trim();
    let hh = 5381;
    for (let i = 0; i < t.length; i++) hh = ((hh << 5) + hh + t.charCodeAt(i)) | 0;
    const d = String(data == null ? '' : data).trim();
    return (hh >>> 0).toString(36) + '|' + (/^\d{4}-\d{2}-\d{2}$/.test(d) ? d : '');
  }
  /**
   * A próxima ação do negócio ou null (sem texto e sem data):
   * { texto, data, ref, estado: 'vencida' | 'hoje' | 'proxima' | 'semdata', concluida: null | { em, por, pendente } }.
   * Concluída = o escritório registrou "Concluída" para ESTA ação (mesma referência) ou o vendedor marcou aqui e ainda não voltou.
   */
  function acaoDoNegocio(n, hoje) {
    const c = (n && n.campos) || {};
    const bruto = c.proxima_acao == null ? '' : String(c.proxima_acao);
    const texto = bruto.trim();
    const data = /^\d{4}-\d{2}-\d{2}$/.test(String(c.proxima_acao_data || '')) ? c.proxima_acao_data : '';
    if (!texto && !data) return null;
    const ref = refAcao(bruto, c.proxima_acao_data);
    const srv = n.acao, loc = n.acaoLocal;
    const concluida = srv && srv.status === ACAO_CONCLUIDA && srv.ref === ref ? { em: String(srv.em || ''), por: String(srv.por || ''), pendente: false }
      : loc && loc.ref === ref ? { em: loc.em || '', por: loc.por || '', pendente: true } : null;
    return { texto, data, ref, estado: data ? acaoVencida(data, hoje) || 'proxima' : 'semdata', concluida };
  }
  const acaoAberta = (n, hoje) => { const a = acaoDoNegocio(n, hoje); return a && !a.concluida ? a : null; };
  /** Campos de uma visita sem as anotações que se acumulam e sem a situação da ação (essas não "substituem" valor nenhum). */
  function semAcumula(campos) {
    const o = Object.assign({}, campos || {});
    ACUMULA.concat(['acao_status', 'acao_ref']).forEach((k) => { delete o[k]; });
    return o;
  }
  const notasDoServidor = (l) => (Array.isArray(l) ? l : []).filter((x) => x && typeof x === 'object').slice(0, 200)
    .map((x) => {
      const o = { quando: String(x.quando || ''), por: String(x.por || ''), texto: String(x.texto || ''), pendente: false };
      if (x.rec && typeof x.rec === 'object' && x.rec.por) o.rec = { por: String(x.rec.por), quando: String(x.rec.quando || '') };
      return o;
    });

  /* ---------- CRM – Ambiental (2.3.0) ---------- */
  const SITUACOES_AMB = ['Novo', 'Recebido', 'Em andamento', 'Aguardando vendedor', 'Concluído', 'Processo arquivado'];
  /** O que o escritório mandou sobre o Ambiental: { situacao, por, desde, novas, resposta, mensagens: [{ id, em, quando, de, texto }] } ou null. */
  function ambDoServidor(a) {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return null;
    const situacao = SITUACOES_AMB.indexOf(a.situacao) >= 0 ? a.situacao : '';
    const mensagens = (Array.isArray(a.mensagens) ? a.mensagens : []).filter((m) => m && typeof m === 'object' && m.texto).slice(0, 40)
      .map((m) => ({ id: String(m.id || ''), em: String(m.em || ''), quando: String(m.quando || ''), de: String(m.de || ''), texto: String(m.texto) }));
    const arquivos = arquivosAmbDoServidor(a.arquivos);
    const arq = a.arquivado && typeof a.arquivado === 'object' && a.arquivado.motivo
      ? { por: textoCurto(a.arquivado.por, 80), quando: String(a.arquivado.quando || ''), motivo: String(a.arquivado.motivo).slice(0, 1000) } : null;
    if (!situacao && !mensagens.length && !arquivos.length && !arq) return null;
    return { situacao, por: String(a.por || ''), desde: String(a.desde || ''), novas: Number(a.novas) > 0 ? Math.floor(Number(a.novas)) : 0, resposta: a.resposta === true, mensagens, arquivos, arquivado: arq };
  }
  /** Mensagens do Ambiental que o vendedor ainda não viu (visto: { idNegocio: 'yyyy-MM-dd HH:mm:ss' da última vista }). */
  function mensagensAmbNovas(n, visto) {
    const ult = (visto && n && visto[n.id]) || '';
    return n && n.amb ? n.amb.mensagens.filter((m) => m.em > ult) : [];
  }
  const negociosComMsgAmb = (lista, visto) => lista.filter((n) => novidadesAmb(n, visto).length > 0);
  /** Momento da mensagem mais recente do negócio (para marcar como vista ao abrir a ficha). */
  const ultimaMsgAmb = (n) => (n && n.amb ? n.amb.mensagens.concat(n.amb.arquivos || []).reduce((m, x) => (x.em > m ? x.em : m), '') : '');
  const acaoDoServidor = (a) => (a && typeof a === 'object' && a.status === ACAO_CONCLUIDA
    ? { status: ACAO_CONCLUIDA, em: String(a.em || ''), por: String(a.por || ''), ref: String(a.ref || '') } : null);
  function quandoLocal(iso) {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : dois(d.getDate()) + '/' + dois(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + dois(d.getHours()) + ':' + dois(d.getMinutes());
  }
  /** Anotação de uma visita deste aparelho que o escritório ainda não juntou ao negócio (texto digitado ou só o áudio). */
  function notaPendente(r, k) {
    const t = r.campos && typeof r.campos[k] === 'string' ? r.campos[k].trim() : '';
    const audio = !!(r.audios && r.audios[k]);
    if (!t && !audio) return null;
    return { quando: quandoLocal(quandoDoRegistro(r)), por: r.vendedor || '', texto: t || '(áudio gravado — o texto aparece depois da transcrição no escritório)', pendente: true, audio };
  }
  /** Todas as anotações do negócio, a mais recente primeiro: as deste aparelho ainda não juntadas + as do escritório. */
  const notasDoNegocio = (n, k) => ((n && n.pendentes && n.pendentes[k]) || []).slice().reverse().concat((n && n.notas && n.notas[k]) || []);
  function parseQuando(s) {
    const t = Date.parse(String(s || '').trim().replace(' ', 'T'));
    return isNaN(t) ? 0 : t;
  }
  const fmtDataBR = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] : String(s || ''); };
  const fmtQuando = (s) => { const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(s || '')); return m ? m[3] + '/' + m[2] + '/' + m[1] + (m[4] && String(s).length <= 16 ? ' ' + m[4] + ':' + m[5] : '') : String(s || ''); };
  const fmtNum = (n, casas) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas || 0, maximumFractionDigits: casas === undefined ? 2 : casas });
  const fmtReais = (n) => 'R$ ' + fmtNum(n, 2);
  /** "R$ 6.162.000,00 · R$ 15.521,16/ha" — o valor do pivô sempre junto do custo por hectare ("R$/ha: sem área" quando o projeto não tem hectares). */
  function valorComHa(valor, area) {
    if (!ehNumero(valor) || valor <= 0) return '';
    const ha = valorHa(valor, area);
    return fmtReais(valor) + ' · ' + (ha ? fmtReais(ha) + '/ha' : 'R$/ha: sem área do projeto');
  }

  /** R$/ha do projeto: o impresso no PDF; senão valor ÷ área. null se não der para calcular. */
  function valorPorHa(p) {
    if (!p) return null;
    if (ehNumero(p.rs_ha) && p.rs_ha > 0) return p.rs_ha;
    if (ehNumero(p.valor_total) && p.valor_total > 0 && ehNumero(p.area_ha) && p.area_ha > 0) return Math.round(p.valor_total / p.area_ha * 100) / 100;
    return null;
  }
  const temValorProjeto = (p) => !!p && ehNumero(p.valor_total) && p.valor_total > 0;
  const mapaLink = (gps) => (gps && ehNumero(Number(gps.lat)) && ehNumero(Number(gps.lng)) ? 'https://www.google.com/maps?q=' + Number(gps.lat).toFixed(6) + ',' + Number(gps.lng).toFixed(6) : '');

  function rotuloEtapa(v) { const c = canonEtapa(v); const e = ETAPAS.find((x) => x.v === c); return e ? e.t : String(v || ''); }
  const rotuloSlot = (k) => { const s = SLOTS_ENTREGA.find((x) => x.k === k); return s ? s.t : String(k || ''); };

  /** Texto de um valor de campo para mostrar na ficha/histórico (somente leitura). */
  function textoCampo(def, v, area) {
    if (v === undefined || v === null || v === '') return '';
    if (def.tipo === 'estrelas') return '★ ' + v;
    if (def.tipo === 'sim_nao') return /^s/i.test(String(v)) ? 'Sim' : 'Não';
    if (def.tipo === 'mes') { const m = /^(\d{4})-(\d{2})/.exec(String(v)); return m ? m[2] + '/' + m[1] : String(v); }
    if (def.tipo === 'data') return fmtDataBR(v);
    if (def.tipo === 'multi') return Array.isArray(v) ? v.join(', ') : String(v);
    if (def.tipo === 'valor') return ehNumero(v) ? (area !== undefined ? valorComHa(v, area) : fmtReais(v)) : String(v);
    if (def.key === 'etapa') return rotuloEtapa(v);
    if (def.tipo === 'opcoes') { const o = (def.opcoes || []).find((x) => x.v === v); return o ? o.t : String(v); }
    return String(v);
  }

  /** Situação da visita para o vendedor: o que está no escritório manda; sem isso, o estado do envio. */
  function statusVisita(reg, sv) {
    // "ação concluída" não volta na lista de visitas do vendedor: enviada = entregue ao escritório
    if (!sv && ehAcaoReg(reg) && reg.status === 'enviado') return { codigo: 'acao_enviada', texto: 'Enviada ✓', tom: 'ok' };
    if (sv) {
      if (sv.status === 'Liberada') return { codigo: 'liberada', texto: 'Liberada ✓', tom: 'ok' };
      if (sv.status === 'Rejeitada') return { codigo: 'rejeitada', texto: 'Rejeitada', tom: 'erro' };
      return { codigo: 'pendente', texto: 'Pendente no escritório', tom: 'atencao' };
    }
    if (reg && reg.status === 'enviado') return { codigo: 'processando', texto: 'Enviada — aguardando o escritório', tom: 'atencao' };
    if (reg && reg.status === 'enviando') return { codigo: 'enviando', texto: 'Enviando…', tom: 'atencao' };
    return { codigo: 'aguardando_envio', texto: 'Aguardando envio', tom: 'atencao' };
  }
  const podeExcluirRegistro = (reg) => !!reg && reg.status === 'pendente';

  /** Áudio/PDF/anexos só saem do aparelho depois de: enviado + Liberada + o texto de CADA áudio já voltou (+ PDF copiado; anexos sem pendência de conferência). */
  function podeLimparArquivos(reg, sv) {
    if (!reg || !sv || reg.limpo) return false;
    if (reg.status !== 'enviado' || sv.status !== 'Liberada') return false;
    const chaves = Object.keys(reg.audios || {});
    const nAnexos = Array.isArray(reg.anexos) ? reg.anexos.length : 0;
    if (!chaves.length && !reg.pdf && !nAnexos) return false;
    const temTexto = (v) => (typeof v === 'string' ? v.trim() !== '' : v !== undefined && v !== null && v !== '');
    const textosOk = chaves.every((k) => { const def = campoPorChave(k); return def && def.grupo === 'ident' ? temTexto(sv[k]) : temTexto((sv.campos || {})[k]); });
    if (!textosOk) return false;
    if (reg.pdf && !sv.pdf_ok) return false;
    if (nAnexos && sv.a_conferir) return false;
    return true;
  }

  /**
   * Negócios do aparelho = os que o escritório mandou (carteira) + os criados/atualizados aqui que o escritório ainda não devolveu.
   * Visita com id provisório (PRV-…) já ligada a outro negócio no escritório entra no negócio oficial.
   * "campos" = o que o escritório tem + o que foi registrado aqui e ainda não voltou da planilha (mesmas regras de etapa/situação do escritório).
   */
  function unirNegocios(registros, srvNegocios, srvVisitas) {
    const sv = {}, alias = {}, srvPorId = {}, itens = {};
    (srvVisitas || []).forEach((v) => { sv[v.id] = v; if (v.negocio_app && v.negocio && v.negocio_app !== v.negocio) alias[v.negocio_app] = v.negocio; });
    (srvNegocios || []).forEach((n) => { srvPorId[n.id] = n; });
    (srvNegocios || []).forEach((n) => {
      itens[n.id] = { id: n.id, cliente: n.cliente || '', fazenda: n.fazenda || '', municipio: n.municipio || '', telefone: n.telefone || '', gps: n.gps || null,
        campos: Object.assign({}, n.campos || {}), projeto: n.projeto || null, entrega: n.entrega || null, solicitadoEm: n.solicitado_em || '',
        historico: n.historico || [], nVisitas: n.n_visitas || 0, primeira: n.primeira || '', ultima: n.ultima || '',
        srv: true, provisorio: false, regs: [], ultimaMs: parseQuando(n.ultima),
        notas: { ambiental: notasDoServidor(n.ambiental), detalhes_cliente: notasDoServidor(n.detalhes_cliente) }, acao: acaoDoServidor(n.acao), amb: ambDoServidor(n.amb), envios: enviosDoServidor(n.envios),
        acaoLocal: null, pendentes: { ambiental: [], detalhes_cliente: [] } };
    });
    registros.slice().sort((a, b) => Date.parse(a.criadoEm) - Date.parse(b.criadoEm)).forEach((r) => {
      const id = alias[r.negocioId] && srvPorId[alias[r.negocioId]] ? alias[r.negocioId] : r.negocioId;
      const it = itens[id] || (itens[id] = { id, cliente: '', fazenda: '', municipio: '', telefone: '', gps: null, campos: {}, projeto: null, entrega: null, solicitadoEm: '', historico: [], nVisitas: 0, primeira: '', ultima: '',
        srv: false, provisorio: String(id).indexOf('PRV-') === 0, regs: [], ultimaMs: 0,
        notas: { ambiental: [], detalhes_cliente: [] }, acao: null, amb: null, acaoLocal: null, pendentes: { ambiental: [], detalhes_cliente: [] } });
      it.regs.push(r);
      if (!it.srv) {
        const ident = r.identificacao || {};
        ['cliente', 'fazenda', 'municipio', 'telefone'].forEach((k) => { if (ident[k]) it[k] = ident[k]; });
        if (r.gps && !it.gps) it.gps = { lat: r.gps.lat, lng: r.gps.lng, prec: r.gps.acuraciaM === undefined ? null : r.gps.acuraciaM };
      }
      if (!ehAcaoReg(r)) it.ultimaMs = Math.max(it.ultimaMs, Date.parse(r.criadoEm) || 0);
    });
    Object.keys(itens).forEach((id) => {
      const it = itens[id];
      const aplicar = it.srv ? it.regs.filter((r) => !sv[r.id]) : it.regs; // o que a planilha já refletiu não se aplica de novo
      aplicar.slice().sort((a, b) => Date.parse(quandoDoRegistro(a)) - Date.parse(quandoDoRegistro(b))).forEach((r) => {
        if (ehAcaoReg(r)) return;
        aplicarCampos(it.campos, semAcumula(r.campos), r.origem);
        const tel = r.identificacao && r.identificacao.telefone;
        if (tel) it.telefone = tel;
      });
      if (it.campos.etapa) it.campos.etapa = canonEtapa(it.campos.etapa);
      // o que o escritório ainda não juntou: anotações pendentes e a ação marcada como concluída aqui
      it.regs.forEach((r) => {
        if (sv[r.id] && sv[r.id].status === 'Liberada') return;
        if (ehAcaoReg(r)) {
          const c = r.campos || {};
          if (c.acao_status === ACAO_CONCLUIDA && typeof c.acao_ref === 'string') it.acaoLocal = { ref: c.acao_ref, em: quandoLocal(r.criadoEm), por: r.vendedor || '' };
          return;
        }
        ACUMULA.forEach((k) => { const p = notaPendente(r, k); if (p) it.pendentes[k].push(p); });
      });
      it.naoLiberadas = it.regs.filter((r) => !ehAcaoReg(r) && (!sv[r.id] || sv[r.id].status !== 'Liberada'));
    });
    return Object.keys(itens).map((k) => itens[k]).sort((a, b) => b.ultimaMs - a.ultimaMs);
  }

  /** Busca (cliente, fazenda, município, telefone) + filtros de município, etapa, "ação vencida ou de hoje" e "Últimas ações"
   *  (só negócios com ação aberta, na ordem vencidas → hoje → próximas → sem data). */
  function filtrarNegocios(lista, f, hoje) {
    f = f || {};
    const termos = semAcento(f.busca || '').split(/\s+/).filter(Boolean);
    const vistos = lista.filter((n) => {
      if (f.municipio && semAcento(n.municipio) !== semAcento(f.municipio)) return false;
      if (f.etapa && etapaDe(n) !== canonEtapa(f.etapa)) return false;
      if (f.vencidas && !(acaoVencida((n.campos || {}).proxima_acao_data, hoje) && acaoAberta(n, hoje))) return false;
      if (f.ambNovas && !novidadesAmb(n, f.ambVisto).length) return false;
      if (termos.length) {
        const palha = semAcento([n.cliente, n.fazenda, n.municipio, n.telefone, String(n.telefone || '').replace(/\D/g, '')].join(' '));
        if (!termos.every((t) => palha.indexOf(t) >= 0)) return false;
      }
      return true;
    });
    if (!f.ultimas) return vistos;
    const dentro = new Set(vistos);
    return ultimasAcoes(lista, hoje).map((x) => x.n).filter((n) => dentro.has(n));
  }
  const municipiosDisponiveis = (lista) => {
    const m = {};
    lista.forEach((n) => { if (n.municipio) m[semAcento(n.municipio)] = n.municipio; });
    return Object.keys(m).sort().map((k) => m[k]);
  };
  /** Etapas que existem na lista, na ordem do funil; etapas desconhecidas entram no fim. */
  const etapasDisponiveis = (lista) => {
    const usadas = {};
    lista.forEach((n) => { const e = etapaDe(n); if (e) usadas[e] = true; });
    const conhecidas = ETAPAS.filter((e) => usadas[e.v]).map((e) => ({ v: e.v, t: e.t }));
    const extras = Object.keys(usadas).filter((v) => !ETAPA_NOMES.includes(v)).sort().map((v) => ({ v, t: v }));
    return conhecidas.concat(extras);
  };
  /** Ações ABERTAS com data vencida ou de hoje: as vencidas primeiro, da mais antiga para a mais nova. Só negócios em andamento (não Fechamento/Perdidos/Arquivado). */
  const ETAPAS_ABERTAS = ['Prospecção', 'Oportunidade Mapeada', 'Projetos', 'Apresentação', 'Negociação'];
  const acoesVencidas = (lista, hoje) => lista
    .filter((n) => { const e = etapaDe(n); return !e || ETAPAS_ABERTAS.includes(e) || !ETAPA_NOMES.includes(e); })
    .map((n) => ({ n, estado: acaoVencida((n.campos || {}).proxima_acao_data, hoje) }))
    .filter((x) => x.estado && acaoAberta(x.n, hoje))
    .sort((a, b) => String(a.n.campos.proxima_acao_data).localeCompare(String(b.n.campos.proxima_acao_data)));

  /** "Últimas ações": a ação ABERTA de cada negócio (fora Perdidos e Arquivado; Fechamento entra) — vencidas → hoje → próximas → sem data. */
  const ORDEM_ESTADO_ACAO = { vencida: 0, hoje: 1, proxima: 2, semdata: 3 };
  function ultimasAcoes(lista, hoje) {
    return lista
      .filter((n) => { const e = etapaDe(n); return e !== 'Perdidos' && e !== 'Arquivado'; })
      .map((n) => ({ n, acao: acaoAberta(n, hoje) }))
      .filter((x) => x.acao)
      .sort((a, b) => ORDEM_ESTADO_ACAO[a.acao.estado] - ORDEM_ESTADO_ACAO[b.acao.estado]
        || String(a.acao.data).localeCompare(String(b.acao.data))
        || (b.n.ultimaMs || 0) - (a.n.ultimaMs || 0));
  }

  /* ---------- funil: contagens, listas de cada etapa e ações possíveis ---------- */
  /** { 'Prospecção': 3, …, '': negócios sem etapa ou com etapa que o app não conhece } */
  function contagemPorEtapa(lista) {
    const c = { '': 0 };
    ETAPA_NOMES.forEach((e) => { c[e] = 0; });
    lista.forEach((n) => { const e = etapaDe(n); if (ETAPA_NOMES.includes(e)) c[e]++; else c['']++; });
    return c;
  }
  const negociosDaEtapa = (lista, etapa) => lista.filter((n) => etapaDe(n) === etapa);
  const negociosSemEtapa = (lista) => lista.filter((n) => !ETAPA_NOMES.includes(etapaDe(n)));
  /** Em Projetos: quem espera a engenharia e quem já tem o projeto pronto. */
  function subListasProjetos(lista) {
    const todos = negociosDaEtapa(lista, ETAPA_PROJETOS);
    return { aguardando: todos.filter((n) => !projetoPronto(n)), pronto: todos.filter(projetoPronto) };
  }
  /** Listas "de onde vem" a etapa de destino: [{ titulo, de, itens, ocultos }]. Apresentação só aceita Projeto Pronto (os outros ficam em "ocultos"). */
  function origensDaEtapa(lista, destino) {
    const out = [];
    if (destino === 'Arquivado') {
      const itens = lista.filter((n) => SAIDAS[etapaDe(n)] && SAIDAS[etapaDe(n)].includes('Arquivado'));
      out.push({ titulo: 'Arquivar negócio', de: 'várias', itens, ocultos: 0 });
      return out;
    }
    ETAPA_NOMES.forEach((de) => {
      if (de === 'Arquivado' || !SAIDAS[de].includes(destino)) return;
      let itens = negociosDaEtapa(lista, de), ocultos = 0;
      if (de === ETAPA_PROJETOS && destino === 'Apresentação') { const t = itens.length; itens = itens.filter(projetoPronto); ocultos = t - itens.length; }
      out.push({ titulo: TITULO_ORIGEM[destino + '|' + de] || 'De ' + de, de, itens, ocultos });
    });
    const arq = negociosDaEtapa(lista, 'Arquivado').filter(() => SAIDAS.Arquivado.includes(destino));
    if (SAIDAS.Arquivado.includes(destino)) out.push({ titulo: 'Reativar de Arquivados', de: 'Arquivado', itens: arq, ocultos: 0 });
    return out;
  }
  /** Destinos possíveis a partir da etapa do negócio (para os botões da ficha). Projetos só avança para Apresentação com o projeto pronto. */
  function destinosDoNegocio(n) {
    const e = etapaDe(n);
    return (SAIDAS[e] || []).filter((d) => !(e === ETAPA_PROJETOS && d === 'Apresentação' && !projetoPronto(n)));
  }
  /** "Atualizar em X" / "Avançar para X" / "Reativar em X"… */
  function rotuloAcao(atual, destino, novo) {
    if (novo) return 'Novo negócio em Prospecção';
    if (atual === destino) return 'Atualizar em ' + destino;
    if (atual === 'Arquivado') return 'Reativar em ' + destino;
    if (destino === 'Arquivado') return 'Arquivar';
    if (destino === 'Perdidos') return 'Marcar como perdido';
    if (destino === 'Fechamento') return 'Fechar o negócio';
    return 'Avançar para ' + destino;
  }

  /** Arquivos que o negócio tem para baixar e ainda não estão no aparelho (ou mudaram de versão). guardados = { 'idNegocio/slot': { id } }. */
  function entregaPendente(n, guardados) {
    guardados = guardados || {};
    return itensEntrega(n).filter((i) => { const g = guardados[n.id + '/' + i.slot]; return !g || g.id !== i.id; });
  }
  const chaveEntrega = (negocioId, slot) => negocioId + '/' + slot;
  /** Projeto pronto, em Apresentação ou em Negociação: o vendedor vai precisar dos arquivos sem sinal → baixa sozinho. */
  const baixaAutomatica = (n) => ['Apresentação', 'Negociação'].includes(etapaDe(n)) || projetoPronto(n);

  /* ---------- avisos de alteração (escritório/administrador) com "Ciente" ---------- */
  const ROTULO_ACAO_AVISO = {
    'editou visita': 'editou uma visita', 'lançou visita': 'lançou uma visita em seu nome', 'anexou PDF': 'anexou o PDF do projeto',
    'rejeitou visita': 'rejeitou uma visita', 'excluiu visita': 'excluiu uma visita', 'corrigiu identificação': 'corrigiu a identificação do negócio',
  };
  function avisosPendentes(avisos, vistos) {
    vistos = vistos || {};
    return (Array.isArray(avisos) ? avisos : []).filter((a) => a && a.id && !vistos[a.id]).sort((a, b) => (Date.parse(b.quando) || 0) - (Date.parse(a.quando) || 0));
  }
  function avisosDoNegocio(avisos, n) {
    if (!n) return [];
    const ids = {};
    ids[n.id] = true;
    (n.regs || []).forEach((r) => { if (r.negocioId) ids[r.negocioId] = true; });
    return avisos.filter((a) => ids[a.negocio] || (Array.isArray(a.ids) && a.ids.some((i) => ids[i])));
  }
  function quandoAviso(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return dois(d.getDate()) + '/' + dois(d.getMonth() + 1) + '/' + d.getFullYear() + ' ' + dois(d.getHours()) + ':' + dois(d.getMinutes());
  }
  function textoAviso(a) {
    const quem = a && a.por === 'Administrador' ? 'O administrador' : 'O escritório';
    const acao = ROTULO_ACAO_AVISO[a && a.acao] || String((a && a.acao) || 'alterou o negócio');
    return { titulo: quem + ' ' + acao, quando: quandoAviso(a && a.quando), detalhe: String((a && a.resumo) || '') };
  }

  /* ---------- segurança (2.0.1): endereço do recebedor, link de configuração e arquivos recebidos ---------- */
  const RE_RECEBEDOR = /^https:\/\/script\.google\.com\/(?:macros|a\/macros\/[\w.-]+|a\/[\w.-]+\/macros)\/s\/([\w-]+)\/exec$/;
  const urlRecebedorValida = (u) => typeof u === 'string' && RE_RECEBEDOR.test(u);

  /** Versão curta do endereço, para o vendedor comparar: começo e fim da identificação. */
  function enderecoCurto(u) {
    const m = RE_RECEBEDOR.exec(String(u || ''));
    if (!m) return String(u || '').slice(0, 80);
    const id = m[1];
    return '…/s/' + (id.length > 16 ? id.slice(0, 8) + '…' + id.slice(-6) : id) + '/exec';
  }

  /**
   * O que um link "#cfg=" mudaria. Não altera nada.
   * Devolve { erro } ou { novo:{endpoint,token,vendedor,vendedores}, muda, mudaEndereco, apagaCodigo }.
   */
  function planoLinkCfg(o, atual) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return { erro: 'Link de configuração ilegível. Nada foi alterado.' };
    const texto = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const ep = texto(o.endpoint, 400);
    if (o.endpoint && !urlRecebedorValida(ep)) return { erro: 'O link aponta para um endereço que não é do Google Apps Script. Nada foi alterado.' };
    const antes = { endpoint: atual.endpoint || '', token: atual.token || '', vendedor: atual.vendedor || '' };
    const novo = {
      endpoint: ep || antes.endpoint,
      token: '',
      vendedor: texto(o.vendedor, 80) || antes.vendedor,
      vendedores: Array.isArray(o.vendedores) ? o.vendedores.filter((v) => typeof v === 'string' && v.trim()).slice(0, 100) : (atual.vendedores || []),
    };
    const mudaEndereco = novo.endpoint !== antes.endpoint;
    const doLink = texto(o.token, 200);
    novo.token = doLink || (mudaEndereco ? '' : antes.token); // o código antigo nunca segue para um endereço novo
    return {
      novo, mudaEndereco,
      apagaCodigo: mudaEndereco && !!antes.token && !doLink,
      muda: mudaEndereco || novo.token !== antes.token || novo.vendedor !== antes.vendedor,
    };
  }

  /** Endereço e código digitados em Config → { erro } ou { endpoint, token, mudaEndereco, apagaCodigo }. */
  function planoTelaCfg(endpoint, token, atual) {
    const ep = String(endpoint || '').trim(), tk = String(token || '').trim();
    const antes = atual.endpoint || '';
    if (ep === antes) return { endpoint: ep, token: tk, mudaEndereco: false, apagaCodigo: false };
    if (ep && !urlRecebedorValida(ep)) return { erro: 'Endereço não aceito: use o do Google Apps Script, começando com https://script.google.com/ e terminando em /exec.' };
    const apaga = !!antes && !!atual.token && tk === atual.token; // é o código antigo que ficou no campo
    return { endpoint: ep, token: apaga ? '' : tk, mudaEndereco: !!antes, apagaCodigo: apaga };
  }

  const mimeBase = (mime) => String(mime || '').split(';')[0].trim().toLowerCase();
  /** Só PDF e fotos abrem na tela; o resto é apenas baixado. */
  const abreNoNavegador = (mime) => /^(application\/pdf|image\/(jpeg|jpg|png|webp))$/.test(mimeBase(mime));
  /** Tipos que o navegador pode executar como página: são baixados como arquivo comum. */
  const executaNoNavegador = (mime) => /^(text\/html|text\/xml|application\/xml|application\/xhtml\+xml|image\/svg\+xml)$/.test(mimeBase(mime));

  /* ---------- 2.4.0 (B2): Ambiental arquivado, arquivos do Ambiental, envios, pontos de GPS, Encaminhar/Imprimir ---------- */
  const AMB_ARQUIVADO = 'Processo arquivado';
  /** Texto que vai quando a anotação para o Ambiental só tem arquivos e/ou pontos (o escritório troca pelo resumo). */
  const SEM_TEXTO_AMB = 'Anexos para o Ambiental.';
  const MAX_PONTOS_AMB = 20;
  const textoCurto = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  /** Arquivos que o Ambiental mandou: só os de id válido (o recebedor confere de novo antes de entregar). */
  function arquivosAmbDoServidor(lista) {
    return (Array.isArray(lista) ? lista : []).filter((a) => a && typeof a === 'object' && ehTextoId(a.id) && /^[A-Za-z0-9_-]{10,100}$/.test(a.id) && a.nome).slice(0, 60)
      .map((a) => ({ id: String(a.id), nome: textoCurto(a.nome, 160), bytes: Number(a.bytes) > 0 ? Number(a.bytes) : 0, mime: textoCurto(a.mime, 120), em: String(a.em || ''), quando: String(a.quando || ''), de: textoCurto(a.de, 80) }));
  }
  /** Último envio de arquivos à engenharia / ao Ambiental: { eng, amb } com { quando, por, pendente, itens: [{ nome, recusado }], pontos }. */
  function enviosDoServidor(e) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
    const um = (x) => (x && typeof x === 'object' ? {
      quando: String(x.quando || ''), por: textoCurto(x.por, 80), pendente: x.pendente === true, pontos: Number(x.pontos) > 0 ? Math.floor(Number(x.pontos)) : 0,
      itens: (Array.isArray(x.itens) ? x.itens : []).filter((i) => i && i.nome).slice(0, 30).map((i) => ({ nome: textoCurto(i.nome, 160), recusado: i.recusado === true })),
    } : null);
    const o = { eng: um(e.eng), amb: um(e.amb) };
    return o.eng || o.amb ? o : null;
  }
  /** "11/12/2026 10:05 · Planta.dwg, Área.kml · Memorial.docx (recusado)" */
  function textoEnvio(x) {
    if (!x) return '';
    const nomes = x.itens.map((i) => i.nome + (i.recusado ? ' (recusado por segurança)' : ''));
    if (x.pontos) nomes.push(x.pontos + (x.pontos === 1 ? ' ponto de GPS' : ' pontos de GPS'));
    return [x.quando, nomes.join(', ')].filter(Boolean).join(' · ');
  }
  /** Novidades do Ambiental ainda não vistas: mensagens e arquivos (a mais recente primeiro). */
  function novidadesAmb(n, visto) {
    const ult = (visto && n && visto[n.id]) || '';
    if (!n || !n.amb) return [];
    return mensagensAmbNovas(n, visto).concat((n.amb.arquivos || []).filter((a) => a.em > ult).map((a) => ({ id: a.id, em: a.em, quando: a.quando, de: a.de, texto: 'Arquivo: ' + a.nome, arquivo: true })))
      .sort((a, b) => (a.em < b.em ? 1 : a.em > b.em ? -1 : 0));
  }
  /** Chave do arquivo do Ambiental guardado no aparelho (um por arquivo, permanente enquanto o Ambiental não retirar). */
  const chaveAmb = (negocioId, idArq) => negocioId + '/amb_' + idArq;
  const ambPendente = (n, guardados) => (n && n.amb && n.amb.arquivos ? n.amb.arquivos.filter((a) => { const g = guardados[chaveAmb(n.id, a.id)]; return !g || g.id !== a.id; }) : []);
  /** Imprimir: só PDF e imagem. */
  const podeImprimir = (mime) => abreNoNavegador(mime);
  /** Celular/tablet (toque) × computador: muda só o jeito de imprimir. */
  const ehCelular = (ua, toque) => /Android|iPhone|iPad|iPod|Mobile/i.test(String(ua || '')) || toque === true;
  /** Ponto de GPS para o Ambiental: { rotulo, lat, lng, prec, em } ou null. */
  function pontoAmb(lat, lng, prec, rotulo, em) {
    if (typeof lat !== 'number' || typeof lng !== 'number' || !isFinite(lat) || !isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return null;
    return { rotulo: textoCurto(rotulo, 40), lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, prec: typeof prec === 'number' && isFinite(prec) && prec >= 0 ? Math.round(prec) : null, em: String(em || '') };
  }
  /** Graus, minutos e segundos (igual ao CRM – Ambiental): -21.512345 → 21°30'44,4"S. */
  function gms(v, pos, neg) {
    const a = Math.abs(v);
    let g = Math.floor(a), m = Math.floor((a - g) * 60), s = Math.round(((a - g) * 60 - m) * 600) / 10;
    if (s >= 60) { s = 0; m += 1; }
    if (m >= 60) { m = 0; g += 1; }
    return g + '°' + ('0' + m).slice(-2) + "'" + (s < 10 ? '0' : '') + s.toFixed(1).replace('.', ',') + '"' + (v < 0 ? neg : pos);
  }
  /** Anexo da caixa do Ambiental: as mesmas regras do "Anexar arquivos" da engenharia; o destino é o Ambiental. */
  function classificarAmbiental(nome, mime, bytes) {
    const c = classificarArquivo(nome, mime, bytes);
    return c.erro ? c : Object.assign({}, c, { foto: c.tipo === 'foto', tipo: 'ambiental' });
  }
  /** Registro leve "uso": Encaminhar ou Imprimir um arquivo (vai para o histórico do negócio). */
  function registroUso(o) {
    return {
      esquema: 1, id: o.id, versaoApp: APP_VERSAO, tipoRegistro: 'uso',
      nomeRelatorio: (o.acao === 'imprimir' ? 'Arquivo impresso - ' : 'Arquivo encaminhado - ') + textoCurto(o.nomeNegocio, 120),
      vendedor: o.vendedor, criadoEm: o.criadoEm, negocioId: o.negocioId, prospectNovo: false,
      identificacao: { cliente: o.cliente || '', fazenda: o.fazenda || '', municipio: o.municipio || '', telefone: '', porVoz: {} },
      gps: null, campos: {}, audios: {}, pdf: null, uso: { acao: o.acao, origem: o.origem, arquivo: textoCurto(o.arquivo, 160) },
      status: 'pendente', enviados: {}, tentativas: 0, ultimoErro: '', bytes: 0,
    };
  }
  /** Não repete o mesmo uso (mesmo arquivo, mesma ação) dentro de 10 minutos. */
  function usoRepetido(registros, negocioId, acao, arquivo, agoraMs) {
    return (registros || []).some((r) => r && r.tipoRegistro === 'uso' && r.negocioId === negocioId && r.uso && r.uso.acao === acao && r.uso.arquivo === textoCurto(arquivo, 160)
      && agoraMs - (Date.parse(r.criadoEm) || 0) < 10 * 60000);
  }

  /* ---------- carteira permanente (2.1.0): o aparelho guarda todos os negócios do vendedor e só baixa o que mudou ---------- */
  const SYNC_FAIXAS_POR_PEDIDO = 6;       // faixas de negócios que vêm em cada pedido ao recebedor
  const SYNC_RETIRADA_MIN = 5;            // a partir de tantas retiradas de uma vez...
  const SYNC_RETIRADA_FRACAO = 0.5;       // ...e mais da metade do que há no aparelho, a retirada fica suspensa (parece erro, não decisão)
  const LISTA_PAGINA = 60;                // negócios mostrados por vez nas listas longas

  const ehTextoId = (x) => typeof x === 'string' && x !== '' && x.length <= 120;

  /** Negócio como veio do escritório, com o mínimo que o app exige para não quebrar a tela. Sem id válido = descartado (null). */
  function negocioDoServidor(n) {
    if (!n || typeof n !== 'object' || Array.isArray(n) || !ehTextoId(n.id)) return null;
    const o = Object.assign({}, n);
    if (!o.campos || typeof o.campos !== 'object' || Array.isArray(o.campos)) o.campos = {};
    if (!Array.isArray(o.historico)) o.historico = [];
    ['cliente', 'fazenda', 'municipio', 'telefone'].forEach((k) => { if (typeof o[k] !== 'string') o[k] = o[k] == null ? '' : String(o[k]); });
    if (typeof o._v !== 'string') o._v = '';
    return o;
  }

  /**
   * O que fazer com o índice que o escritório publicou.
   *  locais: negócios guardados no aparelho ({ id, _v }).   indice: { itens: [{ id, v, b }], retirados: [{ id }], visitas: { v } }.   meta: o último registro de sincronização.
   * Devolve: faixas a baixar, ids novos ou mudados, ids a retirar, se a retirada foi suspensa, os ids que ficam no aparelho mas não estão mais na lista do escritório
   * (orfaos: retirada suspensa, ou retirados há mais tempo do que o escritório guarda a lista) e se as visitas mudaram.
   * Nada sai do aparelho se não estiver na lista de retirados.
   */
  function planoSincronizacao(locais, indice, meta) {
    const itens = Array.isArray(indice && indice.itens) ? indice.itens.filter((x) => x && ehTextoId(x.id)) : [];
    const noIndice = {};
    itens.forEach((x) => { noIndice[x.id] = x; });
    const localPorId = {};
    (locais || []).forEach((n) => { if (n && n.id) localPorId[n.id] = n; });
    const mudados = itens.filter((x) => !localPorId[x.id] || (localPorId[x.id]._v || '') !== String(x.v || '')).map((x) => x.id);
    const faixas = [];
    itens.forEach((x) => { if (mudados.indexOf(x.id) >= 0 && typeof x.b === 'number' && faixas.indexOf(x.b) < 0) faixas.push(x.b); });
    faixas.sort((a, b) => a - b);
    const retirados = {};
    (Array.isArray(indice && indice.retirados) ? indice.retirados : []).forEach((x) => { if (x && ehTextoId(x.id)) retirados[x.id] = true; });
    let retirar = Object.keys(localPorId).filter((id) => retirados[id] && !noIndice[id]);
    const total = Object.keys(localPorId).length;
    const suspensa = retirar.length >= SYNC_RETIRADA_MIN && retirar.length > total * SYNC_RETIRADA_FRACAO;
    const nSuspensos = suspensa ? retirar.length : 0;
    if (suspensa) retirar = [];
    const orfaos = Object.keys(localPorId).filter((id) => !noIndice[id] && retirar.indexOf(id) < 0);
    const visV = indice && indice.visitas && indice.visitas.v ? String(indice.visitas.v) : '';
    return { faixas, mudados, retirar, suspensa, nSuspensos, orfaos, visitasMudaram: !!visV && (!meta || meta.visV !== visV) };
  }

  /** Divide as faixas em pedidos de no máximo "tam". */
  function lotesDeFaixas(faixas, tam) {
    const t = tam > 0 ? tam : SYNC_FAIXAS_POR_PEDIDO, out = [];
    for (let i = 0; i < faixas.length; i += t) out.push(faixas.slice(i, i + t));
    return out;
  }

  /** Negócios que vieram nas faixas: só os que o índice lista (e só os que pedimos), já conferidos. */
  function negociosDasFaixas(resposta, indice, aceitar) {
    const noIndice = {};
    ((indice && indice.itens) || []).forEach((x) => { if (x && x.id) noIndice[x.id] = true; });
    const quero = aceitar ? {} : null;
    if (quero) aceitar.forEach((id) => { quero[id] = true; });
    const out = [];
    Object.keys(resposta || {}).forEach((k) => {
      const f = resposta[k];
      if (!f || !Array.isArray(f.negocios)) return;
      f.negocios.forEach((n) => { const ok = negocioDoServidor(n); if (ok && noIndice[ok.id] && (!quero || quero[ok.id])) out.push(ok); });
    });
    return out;
  }

  /** Lista de negócios do aparelho depois de aplicar o que veio (novos/mudados entram no lugar, retirados saem). */
  function mesclarNegocios(atual, novos, retirarIds) {
    const por = {};
    (atual || []).forEach((n) => { por[n.id] = n; });
    (novos || []).forEach((n) => { por[n.id] = n; });
    (retirarIds || []).forEach((id) => { delete por[id]; });
    return Object.keys(por).map((k) => por[k]);
  }

  /** Quantos negócios o aparelho guarda, quantos em andamento e quantos "fora da carteira". */
  function resumoArquivo(negocios, orfaos) {
    const lista = negocios || [];
    const abertos = lista.filter((n) => ETAPAS_ABERTAS.indexOf(etapaDe(n)) >= 0).length;
    return { total: lista.length, abertos, orfaos: (orfaos || []).length };
  }

  /** Mais itens para uma lista longa: limite atual + uma página. */
  const proximoLimite = (limite, total) => Math.min(total, (limite > 0 ? limite : LISTA_PAGINA) + LISTA_PAGINA);

  return {
    negocioDoServidor, planoSincronizacao, lotesDeFaixas, negociosDasFaixas, mesclarNegocios, resumoArquivo, proximoLimite, SYNC_FAIXAS_POR_PEDIDO, LISTA_PAGINA,
    urlRecebedorValida, enderecoCurto, planoLinkCfg, planoTelaCfg, abreNoNavegador, executaNoNavegador,
    APP_VERSAO, ETAPAS, ETAPA_NOMES, ETAPA_PROJETOS, SUB_AGUARDANDO, SUB_PRONTO, ORIGEM_PROJETOS, SAIDAS, ETAPAS_ABERTAS,
    CAMPOS, FORMS, MOTIVOS_GANHO, MOTIVOS_PERDA, ORIGENS, CAPTACOES, SEGMENTOS, TIPOS_SISTEMA, SLOTS_ENTREGA, MUNICIPIOS,
    FOTO_MAX_LADO, FOTO_QUALIDADE, MAX_KML_BYTES, MAX_PROPOSTA_BYTES, MAX_ARQUIVO_BYTES,
    canonEtapa, campoPorChave, camposAudio, formDaEtapa, camposDoForm, motivosDaEtapa, opcoesDoCampo, campoVisivel,
    aplicarCampos, etapaDe, substatusDe, itensEntrega, projetoPronto,
    parseValor, parseCoord, coordNoBrasil, valorHa, areaDoNegocio, valorComHa,
    ehVideo, tipoAnexo, erroAnexo, dimensoesFoto, nomeAnexoPacote,
    sanitizeNome, fmtDataCurta, fmtHora, nomeRelatorio, gerarCodigoProvisorio, gerarId, extPorMime, limparTelefone, dataHoraVisita, quandoDoRegistro,
    mesclarCampos, listaNegocios, rotuloNegocio, validarRegistro, fmtDur, fmtBytes,
    semAcento, mesmoVendedor, hojeIso, acaoVencida, parseQuando, fmtDataBR, fmtQuando, fmtNum, fmtReais, valorPorHa, temValorProjeto, mapaLink, rotuloEtapa, rotuloSlot, textoCampo,
    statusVisita, podeExcluirRegistro, podeLimparArquivos, unirNegocios, filtrarNegocios, municipiosDisponiveis, etapasDisponiveis, acoesVencidas,
    contagemPorEtapa, negociosDaEtapa, negociosSemEtapa, subListasProjetos, origensDaEtapa, destinosDoNegocio, rotuloAcao,
    entregaPendente, chaveEntrega, baixaAutomatica,
    avisosPendentes, avisosDoNegocio, quandoAviso, textoAviso,
    EXT_ENGENHARIA, classificarArquivo, erroConteudo, nomesNoZip,
    ACUMULA, ACAO_CONCLUIDA, refAcao, acaoDoNegocio, acaoAberta, ultimasAcoes, notasDoNegocio, semAcumula,
    SITUACOES_AMB, ambDoServidor, mensagensAmbNovas, negociosComMsgAmb, ultimaMsgAmb,
    AMB_ARQUIVADO, SEM_TEXTO_AMB, MAX_PONTOS_AMB, arquivosAmbDoServidor, enviosDoServidor, textoEnvio, novidadesAmb, chaveAmb, ambPendente,
    podeImprimir, ehCelular, pontoAmb, gms, classificarAmbiental, registroUso, usoRepetido,
  };
});
