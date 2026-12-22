/* ================================================
   Menu lateral (vale para todas as páginas)
   ================================================ */
(() => {
  const menu       = document.getElementById('menu');
  const botaoAbrir = document.querySelector('[data-abrir-menu]');
  const overlay    = document.querySelector('.menu-overlay');
  if (!menu || !botaoAbrir) return;

  function abrir() {
    menu.classList.add('is-aberto');
    menu.setAttribute('aria-hidden', 'false');
    overlay.hidden = false;
    document.body.classList.add('menu-aberto');
    botaoAbrir.setAttribute('aria-expanded', 'true');
    menu.querySelector('.menu__fechar').focus();
  }

  function fechar(devolverFoco = true) {
    menu.classList.remove('is-aberto');
    menu.setAttribute('aria-hidden', 'true');
    overlay.hidden = true;
    document.body.classList.remove('menu-aberto');
    botaoAbrir.setAttribute('aria-expanded', 'false');
    if (devolverFoco) botaoAbrir.focus();
  }

  botaoAbrir.addEventListener('click', abrir);

  document.querySelectorAll('[data-fechar-menu]').forEach((el) =>
    el.addEventListener('click', () => fechar())
  );

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu.classList.contains('is-aberto')) fechar();
  });

  // o carrinho abriu → o menu se fecha
  document.addEventListener('carrinho:abriu', () => {
    if (menu.classList.contains('is-aberto')) fechar(false);
  });
})();

/* ================================================
   Grade de produtos gerada a partir do array PRODUTOS
   (só roda na página que tem <div id="grade-produtos">)
   ================================================ */
function cardHTML(p) {
  const link   = `produto.html?id=${encodeURIComponent(p.id)}`;
  const fotos  = p.fotos || [];
  const nCores = (p.cores || []).length;
  const esgotado = Boolean(p.esgotado);

  return `
    <li class="card${esgotado ? ' card--esgotado' : ''}">
      <div class="card__midia">
        ${esgotado ? '<span class="card__selo">Esgotado</span>' : ''}
        <a href="${link}" class="card__img-link" aria-label="Ver ${escapar(p.nome)}">
          <div class="card__img card__img--principal" style="background-image: url('${escapar(fotos[0] || '')}')"></div>
          ${fotos[1] ? `<div class="card__img card__img--hover" style="background-image: url('${escapar(fotos[1])}')"></div>` : ''}
        </a>
        ${esgotado
          ? `<button type="button" class="card__botao" disabled aria-label="${escapar(p.nome)} esgotado">Esgotado</button>`
          : `<button type="button" class="card__botao" data-abrir-rapida data-id="${escapar(p.id)}"
                aria-label="Adicionar ${escapar(p.nome)} ao carrinho">Adicionar ao carrinho</button>`}
      </div>
      <div class="card__info">
        <h3 class="card__nome"><a href="${link}">${escapar(p.nome)}</a></h3>
        <span class="card__preco">${formatarPreco(p.preco)}</span>
        ${nCores ? `<span class="card__cores">${nCores} ${nCores === 1 ? 'Cor' : 'Cores'}</span>` : ''}
      </div>
    </li>`;
}

/* ================================================
   Lista de categorias do menu lateral
   (gerada a partir de CATEGORIAS, em config.js — vale para index e produto)
   ================================================ */
function montarMenu() {
  const lista = document.querySelector('.menu__nav ul');
  if (!lista) return;

  const naLoja = Boolean(document.getElementById('grade-produtos'));
  const atual  = new URLSearchParams(location.search).get('categoria');

  const itens = [
    ...CATEGORIAS.map((c) => ({ id: c.id, nome: c.nome, href: `index.html?categoria=${encodeURIComponent(c.id)}#catalogo` })),
    { id: null, nome: 'Todos', href: 'index.html#catalogo' }
  ];

  lista.innerHTML = itens.map((i) => {
    const ativo = naLoja && (i.id === null ? !atual : i.id === atual);
    return `<li><a href="${i.href}"${ativo ? ' class="is-ativo" aria-current="page"' : ''}>${escapar(i.nome)}</a></li>`;
  }).join('');
}

montarMenu();

const tituloCategoria = (categoria) => (categoria ? `
    <div class="catalogo__topo">
      <h2 class="catalogo__titulo">${escapar(nomeCategoria(categoria) || categoria)}</h2>
      <a href="index.html#catalogo" class="catalogo__todos">Ver todos</a>
    </div>` : '');

// "esqueleto" da grade: cards cinza pulsando enquanto a primeira busca não termina
const esqueletoHTML = (categoria) => tituloCategoria(categoria) + `
  <span class="visualmente-oculto">Carregando produtos...</span>
  <ul class="grade grade--carregando" aria-hidden="true">${
    '<li class="card card--esqueleto"><div class="card__midia"></div><div class="esqueleto__info"><span></span><span></span></div></li>'.repeat(8)
  }</ul>`;

function renderizarGrade() {
  const alvo = document.getElementById('grade-produtos');
  if (!alvo) return;

  const categoria = new URLSearchParams(location.search).get('categoria');           // ?categoria=camisas
  const lista     = categoria ? PRODUTOS.filter((p) => p.categoria === categoria) : PRODUTOS;

  const titulo = tituloCategoria(categoria);

  const vazio = categoria ? 'Nenhum produto nesta categoria' : 'Nenhum produto cadastrado';

  alvo.innerHTML = titulo + (lista.length
    ? `<ul class="grade">${lista.map(cardHTML).join('')}</ul>`
    : `<p class="grade-vazia">${vazio}</p>`);
}

/* Desenha a grade:
   1) se há uma lista guardada da última visita, mostra NA HORA;
   2) senão, mostra o esqueleto;
   3) quando a lista nova chega da API, atualiza (só redesenha se algo mudou). */
(() => {
  const alvo = document.getElementById('grade-produtos');
  if (!alvo) return;

  let naTela = null;                      // assinatura do que está desenhado
  const desenhar = () => {
    const assinatura = JSON.stringify(PRODUTOS);
    if (assinatura === naTela) return;
    naTela = assinatura;
    renderizarGrade();
  };

  if (PRODUTOS.length) {
    desenhar();
  } else {
    alvo.innerHTML = esqueletoHTML(new URLSearchParams(location.search).get('categoria'));
    alvo.setAttribute('aria-busy', 'true');
  }

  // veio de um link com #catalogo (menu): rola até a grade já no primeiro desenho
  if (location.hash === '#catalogo') document.getElementById('catalogo').scrollIntoView();

  produtosPronto
    .then(desenhar)
    .catch(() => {
      // com a lista guardada na tela, mantém ela; sem nada para mostrar, avisa
      if (!PRODUTOS.length) alvo.innerHTML = '<p class="grade-vazia">Não foi possível carregar os produtos. Tente novamente em instantes.</p>';
    })
    .finally(() => alvo.removeAttribute('aria-busy'));
})();

/* ================================================
   Painel "Adicionar ao carrinho" (escolher o tamanho)
   ================================================ */
(() => {
  const painel  = document.getElementById('rapida');
  const overlay = document.querySelector('.rapida-overlay');
  if (!painel) return;

  const titulo = painel.querySelector('.rapida__titulo');
  const preco  = painel.querySelector('.rapida__preco');
  const imagem = painel.querySelector('.rapida__img');
  const lista  = painel.querySelector('.rapida__lista');
  const aviso  = painel.querySelector('.rapida__aviso');
  const acao   = painel.querySelector('.rapida__acao');

  let produto     = null;   // produto aberto no painel
  let tamanho     = null;   // tamanho escolhido
  let ultimoBotao = null;   // devolve o foco ao fechar

  function montarTamanhos() {
    lista.innerHTML = '';
    produto.tamanhos.forEach((t) => {
      const li = document.createElement('li');
      const b  = document.createElement('button');
      b.type = 'button';
      b.className = 'rapida__tamanho';
      b.textContent = t;
      b.dataset.tamanho = t;
      b.setAttribute('aria-pressed', 'false');
      if (limiteTamanho(produto, t) <= 0) {           // sem estoque: riscado e desativado
        b.disabled = true;
        b.classList.add('is-esgotado');
        b.title = 'Esgotado';
      }
      li.append(b);
      lista.append(li);
    });
  }

  function escolherTamanho(botao) {
    tamanho = botao.dataset.tamanho;
    lista.querySelectorAll('.rapida__tamanho').forEach((t) => {
      const ativo = t === botao;
      t.classList.toggle('is-ativo', ativo);
      t.setAttribute('aria-pressed', String(ativo));
    });
    aviso.hidden = true;
  }

  function abrir(botao) {
    produto = buscarProduto(botao.dataset.id);
    if (!produto) return;

    ultimoBotao = botao;
    tamanho = null;
    aviso.hidden = true;
    aviso.textContent = 'Selecione um tamanho';

    titulo.textContent = produto.nome;
    preco.textContent  = formatarPreco(produto.preco);
    imagem.style.backgroundImage = produto.fotos[0] ? `url(${JSON.stringify(produto.fotos[0])})` : 'none';
    imagem.setAttribute('aria-label', produto.nome);
    montarTamanhos();

    overlay.hidden = false;
    painel.classList.add('is-aberta');
    painel.setAttribute('aria-hidden', 'false');
    painel.querySelector('.rapida__fechar').focus();
  }

  function fechar(devolverFoco = true) {
    painel.classList.remove('is-aberta');
    painel.setAttribute('aria-hidden', 'true');
    overlay.hidden = true;
    if (devolverFoco && ultimoBotao) ultimoBotao.focus();
  }

  // delegação: funciona para os cards criados pelo JavaScript
  document.addEventListener('click', (e) => {
    const abrirBtn = e.target.closest('[data-abrir-rapida]');
    if (abrirBtn) abrir(abrirBtn);
  });

  document.querySelectorAll('[data-fechar-rapida]').forEach((b) =>
    b.addEventListener('click', () => fechar())
  );

  lista.addEventListener('click', (e) => {
    const botao = e.target.closest('.rapida__tamanho');
    if (botao) escolherTamanho(botao);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && painel.classList.contains('is-aberta')) fechar();
  });

  document.addEventListener('carrinho:abriu', () => {
    if (painel.classList.contains('is-aberta')) fechar(false);
  });

  acao.addEventListener('click', () => {
    if (!tamanho) {                       // sem tamanho: não adiciona
      aviso.textContent = 'Selecione um tamanho';
      aviso.hidden = false;
      return;
    }

    const coube = Carrinho.adicionar({
      id:      produto.id,
      tamanho: tamanho,
      nome:    produto.nome,
      foto:    produto.fotos[0] || '',
      preco:   produto.preco
    });

    if (!coube) {                         // já tem o máximo disponível deste tamanho
      aviso.textContent = 'Você já tem o máximo disponível deste tamanho';
      aviso.hidden = false;
      return;
    }

    fechar(false);
    Carrinho.abrir();                     // mostra o carrinho já com o item
  });
})();