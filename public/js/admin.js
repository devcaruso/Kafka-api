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

  /* ---------- início ---------- */
  const secaoInicial = secaoDoHash();       // ex.: abriu direto em admin.html#pedidos

  if (token) abrirLista().then(() => { if (token) irParaSecao(secaoInicial); });
  else mostrarTela('login');
})();