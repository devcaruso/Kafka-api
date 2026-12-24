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

  // escolheu uma categoria (a grade troca sem recarregar a página) → o menu se fecha
  document.addEventListener('categoria:mudou', () => {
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
    return `<li><a href="${i.href}" data-filtro="${escapar(i.id || '')}"${ativo ? ' class="is-ativo" aria-current="page"' : ''}>${escapar(i.nome)}</a></li>`;
  }).join('');
}

montarMenu();

const tituloCategoria = (categoria) => (categoria ? `
    <div class="catalogo__topo">
      <h2 class="catalogo__titulo">${escapar(nomeCategoria(categoria) || categoria)}</h2>
      <a href="index.html#catalogo" class="catalogo__todos" data-filtro="">Ver todos</a>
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

  const categoriaAtual = () => new URLSearchParams(location.search).get('categoria');

  let naTela   = null;                    // assinatura do que está desenhado (categoria + produtos)
  let carregou = false;                   // a API já respondeu (com sucesso ou não)
  let falhou   = false;

  const desenhar = () => {
    const assinatura = categoriaAtual() + '|' + JSON.stringify(PRODUTOS);
    if (assinatura === naTela) return;
    naTela = assinatura;
    renderizarGrade();
  };

  // o que mostrar agora: grade (da API ou do cache), esqueleto (carregando) ou erro
  const atualizar = () => {
    if (PRODUTOS.length || (carregou && !falhou)) { desenhar(); return; }
    naTela = null;
    if (falhou) {
      alvo.innerHTML = '<p class="grade-vazia">Não foi possível carregar os produtos. Tente novamente em instantes.</p>';
    } else {
      alvo.innerHTML = esqueletoHTML(categoriaAtual());
      alvo.setAttribute('aria-busy', 'true');
    }
  };

  atualizar();

  // veio de um link com #catalogo (menu): rola até a grade já no primeiro desenho
  if (location.hash === '#catalogo') document.getElementById('catalogo').scrollIntoView();

  produtosPronto
    .then(
      () => { carregou = true; atualizar(); },
      () => { carregou = true; falhou = true; atualizar(); }              // com a lista guardada na tela, ela fica
    )
    .finally(() => alvo.removeAttribute('aria-busy'));

  /* Trocar de categoria SEM recarregar a página: os produtos já estão aqui, só filtra.
     (Ctrl/⌘+clique, botão do meio etc. continuam abrindo o link normalmente.) */
  document.addEventListener('click', (e) => {
    const link = e.target.closest && e.target.closest('a[data-filtro]');
    if (!link || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();

    const url = new URL(location.href);
    if (link.dataset.filtro) url.searchParams.set('categoria', link.dataset.filtro);
    else                     url.searchParams.delete('categoria');
    url.hash = 'catalogo';

    if (url.search !== location.search)      history.pushState(null, '', url);       // o "voltar" do navegador volta para a categoria anterior
    else if (url.hash !== location.hash)     history.replaceState(null, '', url);

    document.dispatchEvent(new CustomEvent('categoria:mudou'));
    montarMenu();
    atualizar();
    document.getElementById('catalogo').scrollIntoView();
  });

  window.addEventListener('popstate', () => { montarMenu(); atualizar(); });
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

(() => {
  const header = document.querySelector('.header');
  if (!header) return;

  let ultimoY = window.scrollY;
  let temporizador = null;
  let aguardandoQuadro = false;

  function mostrar() {
    header.classList.remove('is-oculto');
  }

  function esconder() {
    if (!document.body.classList.contains('menu-aberto')) {
      header.classList.add('is-oculto');
    }
  }

  function aoRolar() {
    aguardandoQuadro = false;

    const y = Math.max(window.scrollY, 0);
    const diferenca = y - ultimoY;

    header.classList.toggle('is-rolado', y > 80);

    if (y <= 80 || diferenca < -6) {
      mostrar();              // topo da página ou rolando para cima
    } else if (diferenca > 6 && y > 140) {
      esconder();             // rolando para baixo
    }

    ultimoY = y;

    // parou de rolar por 350 ms → o header volta
    clearTimeout(temporizador);
    temporizador = setTimeout(mostrar, 350);
  }

  window.addEventListener('scroll', () => {
    if (!aguardandoQuadro) {
      aguardandoQuadro = true;
      requestAnimationFrame(aoRolar);
    }
  }, { passive: true });

  // se o foco do teclado entrar no header, ele precisa estar visível
  header.addEventListener('focusin', mostrar);
})();