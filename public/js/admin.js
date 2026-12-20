/* =====================================================
   PAINEL ADMIN
   Fala com a API (veja js/config.js). Precisa estar logado.
   ===================================================== */
(() => {
  const $ = (seletor) => document.querySelector(seletor);

  const TAMANHOS = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
  const CHAVE_TOKEN = 'kafka:admin-token';        // fica só nesta aba (some ao fechar)

  let token       = sessionStorage.getItem(CHAVE_TOKEN);
  let produtos    = [];
  let editandoId  = null;      // null = produto novo
  let idManual    = false;     // true quando a pessoa digitou o id na mão
  let fotos       = [];        // caminhos das fotos do produto aberto
  let cores       = [];        // [{ nome, hex }]

  /* ---------- utilidades ---------- */
  const fotoUrl = (f) => (f.startsWith('/uploads/') ? API_URL + f : f);

  const preco = (v) => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  // "Camiseta Preta Básica!" → "camiseta-preta-basica"  (igual ao da API)
  function gerarSlug(texto) {
    return String(texto || '')
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80)
      .replace(/-+$/, '');
  }

  function el(tag, props = {}, ...filhos) {
    const e = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === 'classe') e.className = v;
      else if (k === 'estilo') Object.assign(e.style, v);
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k.includes('-')) e.setAttribute(k, v);          // aria-label etc.
      else e[k] = v;
    });
    filhos.flat().forEach((f) => e.append(f));
    return e;
  }

  /* ---------- seções do menu lateral (Produtos, Pedidos, Faturamento) ---------- */
  const SECOES = {
    produtos:    'Produtos',
    pedidos:     'Pedidos',
    faturamento: 'Faturamento'
  };

  let secao         = 'produtos';   // seção aberta no menu
  let telaProdutos  = 'lista';      // dentro de Produtos: 'lista' ou 'form'
  let formSujo      = false;        // o formulário tem alterações ainda não salvas?

  const secaoDoHash = () => {
    const h = location.hash.slice(1);
    return SECOES[h] ? h : 'produtos';
  };

  // mostra só o que deve aparecer agora e marca o item ativo do menu
  function atualizarSecoes() {
    const emLogin = !$('#tela-login').hidden;
    $('#tela-lista').hidden       = emLogin || secao !== 'produtos' || telaProdutos !== 'lista';
    $('#tela-form').hidden        = emLogin || secao !== 'produtos' || telaProdutos !== 'form';
    $('#sec-pedidos').hidden      = emLogin || secao !== 'pedidos';
    $('#sec-faturamento').hidden  = emLogin || secao !== 'faturamento';

    document.querySelectorAll('.lateral__link[data-secao]').forEach((a) => {
      if (a.dataset.secao === secao) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    $('#titulo-secao').textContent = SECOES[secao];
  }

  function irParaSecao(nome) {
    if (secao === 'produtos' && nome !== 'produtos' && telaProdutos === 'form') {
      telaProdutos = 'lista';          // saiu do formulário: ao voltar, aparece a lista
      formSujo = false;
    }
    secao = nome;
    if (location.hash !== '#' + nome) history.replaceState(null, '', '#' + nome);
    atualizarSecoes();
    if (nome === 'pedidos' && token) abrirPedidos();
    if (nome === 'faturamento' && token) abrirFaturamento();
    fecharLateral();
    window.scrollTo(0, 0);
  }

  function mostrarTela(nome) {            // 'login' | 'lista' | 'form'
    const emLogin = nome === 'login';
    $('#app').classList.toggle('app--login', emLogin);
    $('#tela-login').hidden = !emLogin;

    if (emLogin) {
      atualizarSecoes();
      window.scrollTo(0, 0);
      return;
    }

    telaProdutos = nome;
    if (nome === 'lista') formSujo = false;
    $('#admin-email').textContent = emailDoToken();
    irParaSecao('produtos');
  }

  // o e-mail vem dentro do token (só para mostrar; quem confere é a API)
  function emailDoToken() {
    try {
      const corpo = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(corpo)).email || '';
    } catch {
      return '';
    }
  }

  /* ---------- chamadas à API ---------- */
  async function api(caminho, { metodo = 'GET', corpo, formData, publico = false } = {}) {
    const cabecalhos = {};
    if (token && !publico) cabecalhos.Authorization = 'Bearer ' + token;

    let body;
    if (formData) {
      body = formData;
    } else if (corpo !== undefined) {
      cabecalhos['Content-Type'] = 'application/json';
      body = JSON.stringify(corpo);
    }

    let resposta;
    try {
      resposta = await fetch(API_URL + caminho, { method: metodo, headers: cabecalhos, body });
    } catch {
      throw new Error('Não consegui falar com a API. Ela está ligada? (rode "npm start" na pasta kafka-api)');
    }

    const dados = await resposta.json().catch(() => ({}));

    if (resposta.status === 401 && !publico) {
      sair();
      throw new Error(dados.erro || 'Sessão expirada. Entre de novo.');
    }
    if (!resposta.ok) {
      const erro = new Error(dados.erro || 'Erro ' + resposta.status);
      erro.detalhes = dados.detalhes;
      throw erro;
    }
    return dados;
  }

  /* ---------- entrar / sair ---------- */
  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const erro = $('#login-erro');
    erro.hidden = true;

    try {
      const dados = await api('/api/login', {
        metodo: 'POST',
        publico: true,
        corpo: { email: $('#login-email').value, senha: $('#login-senha').value }
      });
      token = dados.token;
      sessionStorage.setItem(CHAVE_TOKEN, token);
      $('#login-senha').value = '';
      await abrirLista();
    } catch (err) {
      erro.textContent = err.message;
      erro.hidden = false;
    }
  });

  function sair() {
    token = null;
    sessionStorage.removeItem(CHAVE_TOKEN);
    mostrarTela('login');
  }

  $('#btn-sair').addEventListener('click', sair);

  /* ---------- lista de produtos ---------- */
  async function abrirLista() {
    const aviso = $('#lista-aviso');
    aviso.hidden = true;
    mostrarTela('lista');

    try {
      produtos = await api('/api/admin/produtos');
    } catch (err) {
      if (!token) return;              // já voltou para o login
      aviso.textContent = err.message;
      aviso.hidden = false;
      produtos = [];
    }
    renderLista();
  }

  function renderLista() {
    $('#lista-total').textContent = produtos.length ? `(${produtos.length})` : '';
    const lista = $('#lista');
    lista.replaceChildren();

    if (!produtos.length && $('#lista-aviso').hidden) {
      $('#lista-aviso').textContent = 'Nenhum produto cadastrado ainda. Toque em "Novo produto".';
      $('#lista-aviso').hidden = false;
    }

    produtos.forEach((p) => {
      const categoriaTxt = p.categoria ? (nomeCategoria(p.categoria) || p.categoria) : 'Sem categoria';
      const info = el('p', { classe: 'item__info' }, `${preco(p.preco)} · ${categoriaTxt} · ${p.tamanhos.join(', ')}`);
      const nome = el('p', { classe: 'item__nome' }, p.nome);
      if (!p.ativo) nome.append(el('span', { classe: 'etiqueta' }, 'Oculto'));
      if (p.esgotado) nome.append(el('span', { classe: 'etiqueta' }, 'Esgotado'));

      lista.append(el('li', { classe: 'item' },
        el('div', { classe: 'item__foto', estilo: { backgroundImage: p.fotos[0] ? `url(${JSON.stringify(fotoUrl(p.fotos[0]))})` : 'none' } }),
        el('div', {}, nome, info),
        el('div', { classe: 'item__acoes' },
          el('button', { type: 'button', classe: 'link', onclick: () => abrirForm(p) }, 'Editar'),
          el('button', { type: 'button', classe: 'link link--perigo', onclick: () => excluir(p) }, 'Excluir')
        )
      ));
    });
  }

  // seletor de categoria (as opções vêm de CATEGORIAS, em config.js)
  const campoCategoria = el('div', { classe: 'campo' },
    el('label', { htmlFor: 'f-categoria' }, 'Categoria'),
    el('select', { id: 'f-categoria' },
      el('option', { value: '' }, 'Sem categoria'),
      CATEGORIAS.map((c) => el('option', { value: c.id }, c.nome))
    )
  );
  $('#f-tamanhos').closest('fieldset').before(campoCategoria);

  $('#btn-novo').addEventListener('click', () => abrirForm(null));

  async function excluir(p) {
    if (!confirm(`Excluir "${p.nome}"? Isso não pode ser desfeito.`)) return;
    try {
      await api(`/api/admin/produtos/${encodeURIComponent(p.id)}`, { metodo: 'DELETE' });
      await abrirLista();
    } catch (err) {
      $('#lista-aviso').textContent = err.message;
      $('#lista-aviso').hidden = false;
    }
  }

  /* ---------- formulário ---------- */
  function mostrarErros(mensagens) {
    const caixa = $('#form-erros');
    caixa.replaceChildren(...mensagens.map((m) => el('li', {}, m)));
    caixa.hidden = mensagens.length === 0;
    if (mensagens.length) caixa.scrollIntoView({ block: 'center' });
  }

  function abrirForm(p) {
    editandoId = p ? p.id : null;
    idManual   = Boolean(p);
    mostrarErros([]);

    $('#form-titulo').textContent = p ? 'Editar produto' : 'Novo produto';
    $('#f-nome').value           = p ? p.nome : '';
    $('#f-id').value             = p ? p.id : '';
    $('#f-id').readOnly          = Boolean(p);
    $('#f-id-ajuda').hidden      = Boolean(p);
    $('#f-preco').value          = p ? Number(p.preco).toFixed(2).replace('.', ',') : '';
    $('#f-preco-antigo').value   = p && p.precoAntigo ? Number(p.precoAntigo).toFixed(2).replace('.', ',') : '';
    $('#f-descricao').value      = p ? p.descricao : '';
    $('#f-ativo').checked        = p ? p.ativo : true;
    const sel = $('#f-categoria');
    [...sel.querySelectorAll('option[data-extra]')].forEach((o) => o.remove());
    if (p && p.categoria && !CATEGORIAS.some((c) => c.id === p.categoria)) {
      sel.append(el('option', { value: p.categoria, 'data-extra': '1' }, p.categoria));   // categoria antiga que não está mais na lista
    }
    sel.value = p && p.categoria ? p.categoria : '';
    $('#btn-excluir').hidden     = !p;
    $('#btn-salvar').disabled    = false;

    // tamanhos
    const selecionados = p ? p.tamanhos : [];
    const extras = selecionados.filter((t) => !TAMANHOS.includes(t));      // tamanhos fora da lista (ex.: "38")
    const estoque = p && p.estoque ? p.estoque : {};          // { M: { quantidade, reservado } } (só os controlados)
    $('#f-tamanhos').replaceChildren(...[...TAMANHOS, ...extras].map((t) => {
      const marcado = selecionados.includes(t);
      const e       = estoque[t];
      const qtd = el('input', {
        type: 'number', min: '0', step: '1', inputMode: 'numeric', classe: 'tamanho-qtd',
        placeholder: 'Sem controle', value: e ? String(e.quantidade) : '', disabled: !marcado,
        'aria-label': `Quantidade em estoque do tamanho ${t}`
      });
      const caixa = el('input', { type: 'checkbox', value: t, checked: marcado });
      caixa.addEventListener('change', () => { qtd.disabled = !caixa.checked; });
      qtd.dataset.tamanho = t;

      return el('div', { classe: 'tamanho-linha' },
        el('label', { classe: 'tamanho' }, caixa, t),
        qtd,
        e && e.reservado > 0 ? el('span', { classe: 'tamanho-reservado' }, `${e.reservado} reservada${e.reservado > 1 ? 's' : ''}`) : ''
      );
    }));

    fotos = p ? [...p.fotos] : [];
    cores = p ? p.cores.map((c) => ({ ...c })) : [];
    renderFotos();
    renderCores();
    formSujo = false;
    mostrarTela('form');
  }

  $('#f-nome').addEventListener('input', () => {
    if (!idManual) $('#f-id').value = gerarSlug($('#f-nome').value);
  });
  $('#f-id').addEventListener('input', () => { idManual = $('#f-id').value !== ''; });

  /* cores */
  function renderCores() {
    $('#f-cores').replaceChildren(...cores.map((c, i) => el('div', { classe: 'cor' },
      el('input', { type: 'color', value: c.hex, 'aria-label': 'Escolher a cor', oninput: (e) => { cores[i].hex = e.target.value; } }),
      el('input', { type: 'text', value: c.nome, maxLength: 30, placeholder: 'Nome da cor (ex.: Preto)', oninput: (e) => { cores[i].nome = e.target.value; } }),
      el('button', { type: 'button', classe: 'cor__remover', 'aria-label': 'Remover cor', onclick: () => { cores.splice(i, 1); renderCores(); } }, '×')
    )));
  }

  $('#btn-add-cor').addEventListener('click', () => {
    cores.push({ nome: '', hex: '#111111' });
    renderCores();
  });

  /* fotos */
  function renderFotos() {
    $('#f-fotos').replaceChildren(...fotos.map((f, i) => el('div', { classe: 'foto' },
      i === 0 ? el('div', { classe: 'foto__rotulo' }, 'Principal') : '',
      el('div', { classe: 'foto__img', estilo: { backgroundImage: `url(${JSON.stringify(fotoUrl(f))})` } }),
      el('div', { classe: 'foto__barra' },
        el('button', { type: 'button', disabled: i === 0, 'aria-label': 'Mover para antes', onclick: () => mover(i, -1) }, '◀'),
        el('button', { type: 'button', 'aria-label': 'Remover foto', onclick: () => { fotos.splice(i, 1); renderFotos(); } }, '×'),
        el('button', { type: 'button', disabled: i === fotos.length - 1, 'aria-label': 'Mover para depois', onclick: () => mover(i, 1) }, '▶')
      )
    )));
  }

  function mover(i, direcao) {
    const j = i + direcao;
    [fotos[i], fotos[j]] = [fotos[j], fotos[i]];
    renderFotos();
  }

  $('#f-arquivos').addEventListener('change', async (e) => {
    const arquivos = [...e.target.files];
    e.target.value = '';
    if (!arquivos.length) return;

    const ajuda = $('#f-fotos-ajuda');
    const original = ajuda.textContent;
    ajuda.textContent = 'Enviando...';
    $('#btn-salvar').disabled = true;
    mostrarErros([]);

    try {
      const dados = new FormData();
      arquivos.forEach((a) => dados.append('fotos', a));
      const { urls } = await api('/api/admin/upload', { metodo: 'POST', formData: dados });
      fotos.push(...urls);
      renderFotos();
    } catch (err) {
      mostrarErros([err.message]);
    } finally {
      ajuda.textContent = original;
      $('#btn-salvar').disabled = false;
    }
  });

  /* salvar */
  $('#form-produto').addEventListener('submit', async (e) => {
    e.preventDefault();
    mostrarErros([]);

    const corpo = {
      id:          $('#f-id').value.trim() || gerarSlug($('#f-nome').value),
      nome:        $('#f-nome').value,
      preco:       $('#f-preco').value,
      precoAntigo: $('#f-preco-antigo').value,
      descricao:   $('#f-descricao').value,
      tamanhos:    [...document.querySelectorAll('#f-tamanhos input:checked')].map((i) => i.value),
      estoque:     Object.fromEntries([...document.querySelectorAll('#f-tamanhos .tamanho-linha')]
                     .filter((l) => l.querySelector('input[type=checkbox]').checked)
                     .map((l) => [l.querySelector('input[type=checkbox]').value, l.querySelector('.tamanho-qtd').value])),
      cores:       cores.filter((c) => c.nome.trim()),     // linha de cor sem nome é ignorada
      fotos,
      categoria:   $('#f-categoria').value,
      ativo:       $('#f-ativo').checked
    };

    $('#btn-salvar').disabled = true;
    try {
      if (editandoId) await api(`/api/admin/produtos/${encodeURIComponent(editandoId)}`, { metodo: 'PUT', corpo });
      else            await api('/api/admin/produtos', { metodo: 'POST', corpo });
      await abrirLista();
    } catch (err) {
      mostrarErros(err.detalhes && err.detalhes.length ? err.detalhes : [err.message]);
      $('#btn-salvar').disabled = false;
    }
  });

  $('#btn-cancelar').addEventListener('click', abrirLista);

  $('#btn-excluir').addEventListener('click', () => {
    const p = produtos.find((x) => x.id === editandoId);
    if (p) excluir(p);
  });

  /* ---------- menu lateral: recolher (computador) e gaveta (celular) ---------- */
  const CHAVE_LATERAL = 'kafka:admin-lateral-recolhida';

  function recolherLateral(recolher) {
    $('#app').classList.toggle('app--recolhida', recolher);
    const botao = $('#btn-recolher');
    botao.setAttribute('aria-expanded', String(!recolher));
    botao.setAttribute('aria-label', recolher ? 'Expandir menu' : 'Recolher menu');
  }

  try { recolherLateral(localStorage.getItem(CHAVE_LATERAL) === '1'); } catch { /* sem storage */ }

  $('#btn-recolher').addEventListener('click', () => {
    const recolher = !$('#app').classList.contains('app--recolhida');
    recolherLateral(recolher);
    try { localStorage.setItem(CHAVE_LATERAL, recolher ? '1' : '0'); } catch { /* ignora */ }
  });

  function abrirLateral() {
    $('#app').classList.add('app--lateral-aberta');
    $('#lateral-fundo').hidden = false;
    $('#btn-menu').setAttribute('aria-expanded', 'true');
  }

  function fecharLateral() {
    $('#app').classList.remove('app--lateral-aberta');
    $('#lateral-fundo').hidden = true;
    $('#btn-menu').setAttribute('aria-expanded', 'false');
  }

  $('#btn-menu').addEventListener('click', abrirLateral);
  $('#lateral-fundo').addEventListener('click', fecharLateral);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') fecharLateral(); });

  // clique num item do menu
  document.querySelectorAll('.lateral__link[data-secao]').forEach((link) => {
    link.addEventListener('click', (e) => {
      const formAberto = secao === 'produtos' && telaProdutos === 'form';

      if (formAberto && formSujo && !confirm('Descartar as alterações deste produto?')) {
        e.preventDefault();                                   // ficou no formulário
        return;
      }
      if (formAberto && link.dataset.secao === 'produtos') {  // "Produtos" com o formulário aberto = voltar à lista
        e.preventDefault();
        abrirLista();
        return;
      }
      fecharLateral();
    });
  });

  // botão voltar/avançar do navegador e links com #pedidos, #faturamento...
  window.addEventListener('hashchange', () => {
    if (token && secaoDoHash() !== secao) irParaSecao(secaoDoHash());
  });

  /* ---------- avisa quando o formulário foi alterado ---------- */
  ['input', 'change'].forEach((tipo) => $('#form-produto').addEventListener(tipo, () => { formSujo = true; }));
  ['#f-fotos', '#f-cores', '#btn-add-cor'].forEach((seletor) => $(seletor).addEventListener('click', () => { formSujo = true; }));

  /* =====================================================
     PEDIDOS
     ===================================================== */
  const STATUS_TXT = { aguardando: 'Aguardando pagamento', finalizado: 'Finalizado', cancelado: 'Cancelado' };
  const MOTIVO_TXT = { admin: 'cancelado por você', expirado: 'a reserva expirou', estorno: 'estornado' };
  const PAGTO_TXT  = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro' };

  const dataHora = (v) => (v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const dataCurta = (v) => (v ? new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const telefoneBR = (d) => (d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`);
  const cepBR = (c) => `${c.slice(0, 5)}-${c.slice(5)}`;

  const etiquetaStatus = (status) => el('span', { classe: 'etiqueta etiqueta--' + status }, STATUS_TXT[status] || status);

  let pedidos      = [];
  let pedTotal     = 0;
  let pedPagina    = 1;
  let pedSeq       = 0;        // descarta respostas antigas (busca digitada rápido)
  let pedAbertoId  = null;

  function filtrosPedidos() {
    return { q: $('#ped-busca').value.trim(), status: $('#ped-status').value, de: $('#ped-de').value, ate: $('#ped-ate').value };
  }

  function mostrarAvisoPedidos(texto) {
    const a = $('#ped-aviso');
    a.textContent = texto || '';
    a.hidden = !texto;
  }

  async function carregarPedidos({ mais = false } = {}) {
    const minha = ++pedSeq;
    if (!mais) pedPagina = 1; else pedPagina += 1;

    const qs = new URLSearchParams();
    Object.entries(filtrosPedidos()).forEach(([k, v]) => { if (v) qs.set(k, v); });
    qs.set('pagina', pedPagina);

    try {
      const dados = await api('/api/admin/pedidos?' + qs.toString());
      if (minha !== pedSeq) return;
      pedidos  = mais ? pedidos.concat(dados.pedidos) : dados.pedidos;
      pedTotal = dados.total;
      mostrarAvisoPedidos('');
    } catch (err) {
      if (!token || minha !== pedSeq) return;
      if (mais) pedPagina -= 1;
      else { pedidos = []; pedTotal = 0; }
      mostrarAvisoPedidos(err.message);
    }
    renderPedidos();
  }

  function renderPedidos() {
    $('#ped-total').textContent = pedTotal ? `(${pedTotal})` : '';
    const lista = $('#ped-lista');

    if (!pedidos.length) {
      const filtrando = Object.values(filtrosPedidos()).some(Boolean);
      lista.replaceChildren(el('li', { classe: 'aviso' }, filtrando ? 'Nenhum pedido com esses filtros.' : 'Ainda não há pedidos.'));
    } else {
      lista.replaceChildren(...pedidos.map((p) => el('li', {},
        el('button', { type: 'button', classe: 'pedido', onclick: () => abrirPedido(p.id) },
          el('span', { classe: 'pedido__topo' },
            el('strong', {}, p.numero),
            etiquetaStatus(p.status),
            p.status === 'cancelado' && p.canceladoMotivo === 'expirado' ? el('span', { classe: 'pedido__nota' }, 'expirou') : ''
          ),
          el('span', { classe: 'pedido__nome' }, p.nome),
          el('span', { classe: 'pedido__info' }, `${p.itens} ${p.itens === 1 ? 'peça' : 'peças'} · ${PAGTO_TXT[p.pagamento] || p.pagamento} · ${dataCurta(p.criadoEm)}`),
          el('span', { classe: 'pedido__total' }, preco(p.total))
        )
      )));
    }
    $('#ped-mais').hidden = pedidos.length >= pedTotal;
  }

  function mostrarTelaPedidos(detalhe) {
    $('#ped-tela-lista').hidden   = detalhe;
    $('#ped-tela-detalhe').hidden = !detalhe;
    if (!detalhe) pedAbertoId = null;
    window.scrollTo(0, 0);
  }

  function abrirPedidos() {
    mostrarTelaPedidos(false);
    carregarPedidos();
  }

  /* ---------- detalhe ---------- */
  const linhaInfo = (rotulo, valor) => el('div', { classe: 'info__linha' }, el('dt', {}, rotulo), el('dd', {}, valor));

  async function abrirPedido(id) {
    pedAbertoId = id;
    mostrarTelaPedidos(true);
    $('#ped-detalhe').replaceChildren(el('p', { classe: 'aviso' }, 'Carregando...'));
    try {
      renderDetalhe(await api(`/api/admin/pedidos/${id}`));
    } catch (err) {
      if (!token) return;
      $('#ped-detalhe').replaceChildren(el('p', { classe: 'erro' }, err.message));
    }
  }

  function mensagemCliente(p) {
    const c = p.cliente;
    const linhas = [`Olá, ${c.nome}! Aqui é da KAFKA, sobre o seu pedido ${p.numero} (${preco(p.total)}).`];
    if (p.status === 'aguardando') linhas.push('Estamos aguardando o pagamento para finalizar o pedido.');
    return linhas.join(' ');
  }

  function renderDetalhe(p) {
    const c = p.cliente, e = p.entrega;

    let situacao = '';
    if (p.status === 'aguardando') situacao = `Reservado até ${dataHora(p.expiraEm)}. Depois disso o pedido é cancelado sozinho e a peça volta para a loja.`;
    if (p.status === 'finalizado') situacao = `Pago em ${dataHora(p.pagoEm)}.`;
    if (p.status === 'cancelado')  situacao = `Cancelado em ${dataHora(p.canceladoEm)} (${MOTIVO_TXT[p.canceladoMotivo] || 'cancelado'}).`;

    const itens = el('ul', { classe: 'ped-itens' }, p.itens.map((i) => el('li', { classe: 'ped-item' },
      el('span', { classe: 'ped-item__foto', estilo: i.foto ? { backgroundImage: `url(${JSON.stringify(fotoUrl(i.foto))})` } : {} }),
      el('span', { classe: 'ped-item__dados' },
        el('strong', {}, i.nome),
        el('small', {}, `Tamanho ${i.tamanho} · ${i.quantidade} × ${preco(i.preco)}`)
      ),
      el('span', { classe: 'ped-item__total' }, preco(i.preco * i.quantidade))
    )));

    const erro = el('p', { classe: 'erro', role: 'alert', hidden: true });
    const botoes = el('div', { classe: 'botoes botoes--pedido' });

    const rodar = (acao, corpo, texto) => () => {
      if (!confirm(texto)) return;
      executarAcao(p, acao, corpo, erro, botoes);
    };

    if (p.status === 'aguardando') {
      botoes.append(
        el('button', { type: 'button', classe: 'botao', onclick: rodar('pagar', {}, `Marcar ${p.numero} como pago?\n\nA peça sai do estoque e o pedido passa a contar no faturamento.`) }, 'Marcar como pago'),
        el('button', { type: 'button', classe: 'botao botao--claro', onclick: rodar('cancelar', {}, `Cancelar ${p.numero}?\n\nA reserva é liberada e as peças voltam a ficar disponíveis na loja.`) }, 'Cancelar pedido')
      );
    }
    if (p.status === 'finalizado') {
      botoes.append(
        el('button', { type: 'button', classe: 'link link--perigo', onclick: rodar('cancelar', { confirmarEstorno: true },
          `ESTORNAR ${p.numero}?\n\nO pedido já está pago. Ao cancelar, as peças voltam ao estoque e o pedido sai do faturamento.\n\nEsta ação não pode ser desfeita.`) }, 'Cancelar pedido pago (estorno)')
      );
    }
    botoes.append(el('a', {
      classe: 'botao botao--claro', target: '_blank', rel: 'noopener noreferrer',
      href: `https://wa.me/55${c.telefone}?text=${encodeURIComponent(mensagemCliente(p))}`
    }, 'Chamar no WhatsApp'));

    $('#ped-detalhe').replaceChildren(
      el('div', { classe: 'ped-cab' },
        el('h1', { classe: 'titulo' }, `Pedido ${p.numero}`),
        etiquetaStatus(p.status)
      ),
      el('p', { classe: 'ped-situacao' }, `Feito em ${dataHora(p.criadoEm)}. ${situacao}`),

      el('h2', { classe: 'ped-sub' }, 'Cliente'),
      el('dl', { classe: 'info' },
        linhaInfo('Nome', `${c.nome} ${c.sobrenome}`),
        linhaInfo('Telefone', telefoneBR(c.telefone)),
        linhaInfo(c.contato.tipo === 'email' ? 'E-mail' : 'Contato', c.contato.tipo === 'email' ? c.contato.valor : telefoneBR(c.contato.valor))
      ),

      el('h2', { classe: 'ped-sub' }, 'Entrega'),
      el('p', { classe: 'ped-texto' },
        e.endereco + (e.complemento ? `, ${e.complemento}` : ''), el('br'),
        `${e.cidade} - ${e.estado} · CEP ${cepBR(e.cep)}`, el('br'), e.pais
      ),

      el('h2', { classe: 'ped-sub' }, 'Itens'),
      itens,
      el('dl', { classe: 'info info--totais' },
        linhaInfo('Subtotal', preco(p.subtotal)),
        linhaInfo('Frete', p.frete === null ? 'A combinar' : preco(p.frete)),
        linhaInfo('Pagamento', PAGTO_TXT[p.pagamento] || p.pagamento),
        el('div', { classe: 'info__linha info__linha--total' }, el('dt', {}, 'Total'), el('dd', {}, preco(p.total)))
      ),

      erro,
      botoes
    );
  }

  async function executarAcao(p, acao, corpo, erro, botoes) {
    erro.hidden = true;
    botoes.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const novo = await api(`/api/admin/pedidos/${p.id}/${acao}`, { metodo: 'POST', corpo });
      renderDetalhe(novo);
      carregarPedidos();                                  // a lista de trás já fica atualizada
    } catch (err) {
      if (!token) return;
      erro.textContent = err.message;
      erro.hidden = false;
      botoes.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      if (err.message.includes('mudou de status')) abrirPedido(p.id);   // outra pessoa/rotina mexeu: recarrega
    }
  }

  /* ---------- filtros e botões da lista ---------- */
  let tempoBusca = null;
  $('#ped-busca').addEventListener('input', () => { clearTimeout(tempoBusca); tempoBusca = setTimeout(() => carregarPedidos(), 300); });
  ['#ped-status', '#ped-de', '#ped-ate'].forEach((s) => $(s).addEventListener('change', () => carregarPedidos()));
  $('#ped-limpar').addEventListener('click', () => {
    $('#ped-busca').value = ''; $('#ped-status').value = ''; $('#ped-de').value = ''; $('#ped-ate').value = '';
    carregarPedidos();
  });
  $('#ped-atualizar').addEventListener('click', () => carregarPedidos());
  $('#ped-mais').addEventListener('click', () => carregarPedidos({ mais: true }));
  $('#ped-voltar').addEventListener('click', () => { mostrarTelaPedidos(false); carregarPedidos(); });

  /* =====================================================
     FATURAMENTO (só pedidos finalizados)
     ===================================================== */
  const dia = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const qtdPedidos = (n) => `${n} ${n === 1 ? 'pedido' : 'pedidos'}`;
  let fatSeq = 0;

  function periodoDoMes() {
    const hoje = new Date();
    $('#fat-de').value  = dia(new Date(hoje.getFullYear(), hoje.getMonth(), 1));
    $('#fat-ate').value = dia(hoje);
  }

  async function carregarFaturamento() {
    const minha = ++fatSeq;
    const qs = new URLSearchParams();
    if ($('#fat-de').value)  qs.set('de',  $('#fat-de').value);
    if ($('#fat-ate').value) qs.set('ate', $('#fat-ate').value);

    try {
      const f = await api('/api/admin/faturamento?' + qs.toString());
      if (minha !== fatSeq) return;
      $('#fat-aviso').hidden = true;

      $('#fat-hoje').textContent   = preco(f.hoje.total);
      $('#fat-hoje-n').textContent = qtdPedidos(f.hoje.pedidos);
      $('#fat-mes').textContent    = preco(f.mes.total);
      $('#fat-mes-n').textContent  = qtdPedidos(f.mes.pedidos);

      const p = f.periodo;
      $('#fat-total').textContent   = preco(p.total);
      $('#fat-pedidos').textContent = String(p.pedidos);
      $('#fat-ticket').textContent  = p.pedidos ? preco(p.ticketMedio) : '—';

      $('#fat-formas').replaceChildren(...p.porPagamento.map((x) => {
        const parte = p.total > 0 ? Math.round((x.total / p.total) * 100) : 0;
        return el('li', { classe: 'forma' },
          el('div', { classe: 'forma__topo' },
            el('strong', {}, PAGTO_TXT[x.pagamento] || x.pagamento),
            el('span', {}, `${qtdPedidos(x.pedidos)} · ${preco(x.total)} · ${parte}%`)
          ),
          el('div', { classe: 'forma__barra' }, el('i', { estilo: { width: parte + '%' } }))
        );
      }));
    } catch (err) {
      if (!token || minha !== fatSeq) return;
      $('#fat-aviso').textContent = err.message;
      $('#fat-aviso').hidden = false;
    }
  }

  function abrirFaturamento() {
    if (!$('#fat-de').value && !$('#fat-ate').value && !$('#fat-de').dataset.tocado) periodoDoMes();
    carregarFaturamento();
  }

  ['#fat-de', '#fat-ate'].forEach((s) => $(s).addEventListener('change', () => { $('#fat-de').dataset.tocado = '1'; carregarFaturamento(); }));
  $('#fat-btn-mes').addEventListener('click', () => { periodoDoMes(); carregarFaturamento(); });
  $('#fat-btn-tudo').addEventListener('click', () => { $('#fat-de').value = ''; $('#fat-ate').value = ''; $('#fat-de').dataset.tocado = '1'; carregarFaturamento(); });
  $('#fat-atualizar').addEventListener('click', () => carregarFaturamento());

  /* ---------- início ---------- */
  const secaoInicial = secaoDoHash();       // ex.: abriu direto em admin.html#pedidos

  if (token) abrirLista().then(() => { if (token) irParaSecao(secaoInicial); });
  else mostrarTela('login');
})();