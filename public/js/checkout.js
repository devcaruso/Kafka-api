/* =====================================================
   CHECKOUT
   - entrar com e-mail ou telefone (sem senha, salvo neste aparelho)
   - validação do formulário
   - escolha da forma de pagamento (Pix, Cartão ou Dinheiro)
   - ao finalizar: monta o pedido, zera o carrinho e mostra a confirmação
   ===================================================== */
(() => {
  const $  = (seletor, raiz = document) => raiz.querySelector(seletor);
  const $$ = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];

  /* ==========================================================
     CONFIGURE AQUI os dados da loja
     - whatsapp: número com 55 + DDD + número, só dígitos (ex.: 5593999999999)
     - pixChave: a chave Pix que aparece para o cliente
     ========================================================== */
  const LOJA = {
    whatsapp: '5593991441257',
    pixChave: '93991441257'
  };

  const CHAVE_SESSAO = 'kafka:sessao';   // quem está "logado" neste aparelho
  const CHAVE_CONTAS = 'kafka:contas';   // dados de entrega salvos de cada pessoa
  const CHAVE_PEDIDO = 'kafka:ultimoPedido';   // último pedido (para o cliente ainda poder pagar se atualizar a página)
  const VALIDADE_PEDIDO = 24 * 60 * 60 * 1000;   // 24 horas
  const PAGAMENTOS   = { pix: 'Pix', cartao: 'Cartão', dinheiro: 'Dinheiro' };
  const CAMPOS       = ['nome', 'sobrenome', 'cep', 'endereco', 'complemento', 'cidade', 'estado', 'telefone'];

  const form = $('#form-checkout');
  let pedidoFeito = false;
  let enviando    = false;

  // chave anti-duplicidade: o mesmo pedido reenviado (ex.: sinal ruim) não vira dois pedidos
  const novaChave = () => (window.crypto && crypto.randomUUID
    ? crypto.randomUUID()
    : Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join(''));
  let chavePedido = novaChave();
  let chaveDoCarrinho = '';

  /* ---------- localStorage ---------- */
  function ler(chave, padrao) {
    try {
      const valor = JSON.parse(localStorage.getItem(chave));
      return valor === null || valor === undefined ? padrao : valor;
    } catch {
      return padrao;
    }
  }

  function gravar(chave, valor) {
    try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* storage cheio ou bloqueado */ }
  }

  /* ---------- e-mail ou telefone ---------- */
  const soDigitos = (t) => String(t).replace(/\D/g, '');

  // devolve só os dígitos (DDD + número) ou null se não for um telefone brasileiro válido
  function normalizarTelefone(texto) {
    let d = soDigitos(texto);
    if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);   // tira o +55
    if (d.length < 10 || d.length > 11) return null;
    if (Number(d.slice(0, 2)) < 11) return null;                                       // DDD inválido
    if (d.length === 11 && d[2] !== '9') return null;                                  // celular começa com 9
    return d;
  }

  const formatarTelefone = (d) => d.length === 11
    ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
    : `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;

  // aceita e-mail OU telefone; devolve { id, tipo, valor, exibicao } ou null
  function identificar(texto) {
    const t = String(texto).trim();
    if (!t) return null;

    if (t.includes('@')) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) return null;
      const email = t.toLowerCase();
      return { id: 'email:' + email, tipo: 'email', valor: email, exibicao: email };
    }

    const tel = normalizarTelefone(t);
    return tel ? { id: 'tel:' + tel, tipo: 'telefone', valor: tel, exibicao: formatarTelefone(tel) } : null;
  }

  /* ---------- máscaras ---------- */
  function mascaraCep(e) {
    const d = soDigitos(e.target.value).slice(0, 8);
    e.target.value = d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d;
  }

  function mascaraTelefone(e) {
    const d = soDigitos(e.target.value).slice(0, 11);
    if (d.length > 10)     e.target.value = `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    else if (d.length > 6) e.target.value = `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    else if (d.length > 2) e.target.value = `(${d.slice(0, 2)}) ${d.slice(2)}`;
    else                   e.target.value = d;
  }

  $('#cep').addEventListener('input', mascaraCep);
  $('#telefone').addEventListener('input', mascaraTelefone);

  /* ---------- erros nos campos ---------- */
  function mostrarErro(nome, mensagem) {
    const pagamento = nome === 'pagamento';
    const caixa = pagamento ? $('[data-campo="pagamento"]') : $(`[data-campo="${nome}"]`);
    const texto = pagamento ? $('[data-erro-de="pagamento"]') : $('.campo__erro', caixa);
    if (!caixa || !texto) return;

    texto.textContent = mensagem || '';
    texto.hidden = !mensagem;
    caixa.classList.toggle('tem-erro', Boolean(mensagem));
  }

  function limparErros() {
    ['contato', ...CAMPOS, 'pagamento'].forEach((n) => mostrarErro(n, ''));
  }

  /* ---------- validação ---------- */
  const regras = {
    contato:   (v) => identificar(v) ? '' : 'Digite um e-mail ou telefone válido',
    nome:      (v) => v.trim().length >= 2 ? '' : 'Digite o nome',
    sobrenome: (v) => v.trim().length >= 2 ? '' : 'Digite o sobrenome',
    cep:       (v) => /^\d{5}-?\d{3}$/.test(v.trim()) ? '' : 'Digite um CEP válido',
    endereco:  (v) => v.trim().length >= 5 ? '' : 'Digite o endereço (rua e número)',
    cidade:    (v) => v.trim().length >= 2 ? '' : 'Digite a cidade',
    estado:    (v) => v ? '' : 'Selecione o estado',
    telefone:  (v) => normalizarTelefone(v) ? '' : 'Digite um telefone válido com DDD'
  };

  function valor(nome) {
    return form.elements[nome].value;
  }

  function validar() {
    const erros = {};
    Object.keys(regras).forEach((nome) => {
      const msg = regras[nome](valor(nome));
      if (msg) erros[nome] = msg;
    });
    if (!form.elements.pagamento.value) erros.pagamento = 'Selecione a forma de pagamento';
    return erros;
  }

  // valida cada campo ao sair dele e limpa o erro quando a pessoa volta a digitar
  Object.keys(regras).forEach((nome) => {
    const campo = form.elements[nome];
    campo.addEventListener('blur',   () => { if (campo.value || $(`[data-campo="${nome}"]`).classList.contains('tem-erro')) mostrarErro(nome, regras[nome](campo.value)); });
    campo.addEventListener('input',  () => mostrarErro(nome, ''));
    campo.addEventListener('change', () => mostrarErro(nome, ''));
  });
  $$('input[name="pagamento"]').forEach((r) => r.addEventListener('change', () => mostrarErro('pagamento', '')));

  /* ---------- sessão (entrar / sair) ---------- */
  function lerSessao() {
    const s = ler(CHAVE_SESSAO, null);
    return s && typeof s.id === 'string' && typeof s.tipo === 'string' && typeof s.valor === 'string' && typeof s.exibicao === 'string' ? s : null;
  }

  let sessao = lerSessao();

  function preencher(perfil) {
    CAMPOS.forEach((nome) => {
      if (perfil && typeof perfil[nome] === 'string') form.elements[nome].value = perfil[nome];
    });
  }

  function atualizarSessaoUI() {
    const contato = form.elements.contato;
    if (sessao) {
      contato.value    = sessao.exibicao;
      contato.readOnly = true;
      mostrarErro('contato', '');
    } else {
      contato.readOnly = false;
    }
    $('#btn-entrar').hidden = Boolean(sessao);
    $('#btn-sair').hidden   = !sessao;
    $('#salvar-wrap').hidden = !sessao;
  }

  function entrar(identidade) {
    sessao = identidade;
    gravar(CHAVE_SESSAO, identidade);

    preencher(ler(CHAVE_CONTAS, {})[identidade.id]);
    if (identidade.tipo === 'telefone' && !form.elements.telefone.value) {
      form.elements.telefone.value = identidade.exibicao;
    }
    atualizarSessaoUI();
  }

  function sair() {
    sessao = null;
    try { localStorage.removeItem(CHAVE_SESSAO); } catch { /* ignora */ }
    form.reset();          // limpa os dados da pessoa anterior (computador compartilhado)
    limparErros();
    atualizarSessaoUI();
  }

  function salvarPerfil() {
    if (!sessao || !$('#salvar').checked) return;
    const contas = ler(CHAVE_CONTAS, {});
    contas[sessao.id] = Object.fromEntries(CAMPOS.map((nome) => [nome, valor(nome).trim()]));
    gravar(CHAVE_CONTAS, contas);
  }

  /* ---------- janela "Entrar" ---------- */
  const janela     = $('#login');
  const formLogin  = $('#form-login');
  const campoLogin = $('#login-contato');
  const erroLogin  = $('#login-erro');

  function abrirLogin() {
    formLogin.reset();
    erroLogin.hidden = true;
    $('[data-campo="login-contato"]').classList.remove('tem-erro');
    janela.showModal();
    campoLogin.focus();
  }

  $('#btn-entrar').addEventListener('click', abrirLogin);
  $('#btn-sair').addEventListener('click', sair);
  $('#login-fechar').addEventListener('click', () => janela.close());
  janela.addEventListener('click', (e) => { if (e.target === janela) janela.close(); });   // clicou fora
  campoLogin.addEventListener('input', () => {
    erroLogin.hidden = true;
    $('[data-campo="login-contato"]').classList.remove('tem-erro');
  });

  formLogin.addEventListener('submit', (e) => {
    e.preventDefault();
    const identidade = identificar(campoLogin.value);

    if (!identidade) {
      erroLogin.textContent = 'Digite um e-mail ou telefone válido';
      erroLogin.hidden = false;
      $('[data-campo="login-contato"]').classList.add('tem-erro');
      return;
    }

    entrar(identidade);
    janela.close();
  });

  /* ---------- resumo do pedido ---------- */
  const textoItens = (n) => `${n} ${n === 1 ? 'item' : 'itens'}`;

  function htmlItens(itens) {
    return itens.map((i) => `
      <li class="resumo__item">
        <div class="resumo__foto" data-foto="${escapar(i.foto)}"><span class="resumo__qtd">${i.quantidade}</span></div>
        <div class="resumo__dados">
          <p class="resumo__nome">${escapar(i.nome)}</p>
          <p class="resumo__tam">${escapar(i.tamanho)}</p>
        </div>
        <span class="resumo__preco">${formatarPreco(i.preco * i.quantidade)}</span>
      </li>`).join('');
  }

  function aplicarFotos(lista) {
    $$('[data-foto]', lista).forEach((el) => {
      el.style.backgroundImage = el.dataset.foto ? `url(${JSON.stringify(el.dataset.foto)})` : 'none';
    });
  }

  function renderResumo() {
    const itens = Carrinho.itens();
    const lista = $('#resumo-itens');
    const total = formatarPreco(Carrinho.total());

    lista.innerHTML = htmlItens(itens);
    aplicarFotos(lista);

    $('#resumo-rotulo').textContent   = `Subtotal · ${textoItens(Carrinho.quantidade())}`;
    $('#resumo-subtotal').textContent = total;
    $('#resumo-total').textContent    = total;
    $('#resumo-total-topo').textContent = total;
  }

  function mostrarEstado() {
    const temItens = Carrinho.itens().length > 0;
    const recente  = temItens ? null : lerUltimoPedido();

    $('#checkout').hidden       = !temItens;
    $('#checkout-vazio').hidden = temItens || Boolean(recente);
    $('#confirmacao').hidden    = !recente;

    if (temItens) renderResumo();
    if (recente) preencherConfirmacao(recente);
  }

  // no celular o resumo começa fechado; no computador fica sempre aberto
  const telaGrande = window.matchMedia('(min-width: 901px)');
  const detalhes   = $('#resumo-detalhes');
  const ajustarResumo = () => { if (telaGrande.matches) detalhes.open = true; };
  detalhes.open = telaGrande.matches;
  telaGrande.addEventListener('change', ajustarResumo);

  $('#editar-carrinho').addEventListener('click', () => Carrinho.abrir());

  // o carrinho mudou (pela gaveta ou por outra aba) → atualiza o resumo
  document.addEventListener('carrinho:mudou', mostrarEstado);

  /* ---------- finalizar pedido ---------- */
  function montarPedido() {
    const contato = sessao || identificar(valor('contato'));
    const itens   = Carrinho.itens();
    const subtotal = Carrinho.total();

    return {
      numero:    null,                               // o número (KF-0001...) vem do servidor
      data:      new Date().toISOString(),
      cliente: {
        contato:   { tipo: contato.tipo, valor: contato.valor, exibicao: contato.exibicao },
        nome:      valor('nome').trim(),
        sobrenome: valor('sobrenome').trim(),
        telefone:  normalizarTelefone(valor('telefone'))
      },
      entrega: {
        pais:        valor('pais'),
        cep:         soDigitos(valor('cep')),
        endereco:    valor('endereco').trim(),
        complemento: valor('complemento').trim(),
        cidade:      valor('cidade').trim(),
        estado:      valor('estado')
      },
      pagamento: form.elements.pagamento.value,      // 'pix' | 'cartao' | 'dinheiro'
      itens:     itens,                              // { id, tamanho, quantidade, nome, foto, preco }
      subtotal:  subtotal,
      frete:     null,                               // "a combinar"
      total:     subtotal
    };
  }

  // envia o pedido ao servidor. Ele NÃO confia nos preços daqui: recalcula tudo pelo banco,
  // confere estoque e devolve o número do pedido, os itens e o total certos.
  async function enviarPedido(pedido) {
    const corpo = {
      chave:     chavePedido,
      cliente:   { nome: pedido.cliente.nome, sobrenome: pedido.cliente.sobrenome, telefone: pedido.cliente.telefone,
                   contato: { tipo: pedido.cliente.contato.tipo, valor: pedido.cliente.contato.valor } },
      entrega:   pedido.entrega,
      pagamento: pedido.pagamento,
      itens:     pedido.itens.map((i) => ({ id: i.id, tamanho: i.tamanho, quantidade: i.quantidade }))
    };

    let resposta;
    try {
      resposta = await fetch(`${API_URL}/api/pedidos`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo)
      });
    } catch {
      const e = new Error('Não foi possível enviar o pedido. Verifique a conexão e toque em Finalizar de novo.');
      e.rede = true;
      throw e;
    }

    const dados = await resposta.json().catch(() => ({}));
    if (!resposta.ok) {
      const e = new Error(dados.erro || 'Não foi possível finalizar o pedido. Tente de novo em instantes.');
      e.status = resposta.status; e.itens = dados.itens; e.detalhes = dados.detalhes;
      throw e;
    }
    return dados;
  }

  /* ---------- erro e avisos de estoque ---------- */
  function mostrarErroEnvio(texto) {
    const caixa = $('#finalizar-erro');
    caixa.textContent = texto || '';
    caixa.hidden = !texto;
    if (texto) caixa.scrollIntoView({ block: 'center' });
  }

  // faixa no topo do formulário com o que mudou no carrinho por causa do estoque
  function mostrarAvisosEstoque(recados) {
    let caixa = $('.checkout__aviso');
    if (!recados.length) { if (caixa) caixa.remove(); return; }
    if (!caixa) {
      caixa = document.createElement('div');
      caixa.className = 'checkout__aviso';
      caixa.setAttribute('role', 'alert');
      form.prepend(caixa);
    }
    caixa.replaceChildren(...recados.map((r) => { const p = document.createElement('p'); p.textContent = r; return p; }));
  }

  /* ---------- último pedido (guardado por 24 h neste aparelho) ---------- */
  function lerUltimoPedido() {
    const p = ler(CHAVE_PEDIDO, null);
    const ok = p && typeof p.numero === 'string' && Array.isArray(p.itens) && p.itens.length
      && p.cliente && p.cliente.contato && typeof p.cliente.contato.exibicao === 'string'
      && p.entrega && PAGAMENTOS[p.pagamento] && Number.isFinite(p.total)
      && Date.now() - Date.parse(p.data) < VALIDADE_PEDIDO;
    return ok ? p : null;
  }

  /* ---------- mensagem do WhatsApp ---------- */
  const formatarCep = (cep) => `${cep.slice(0, 5)}-${cep.slice(5)}`;

  function mensagemWhatsApp(p) {
    const c = p.cliente;
    const e = p.entrega;
    const linhas = [];

    linhas.push(`*Pedido ${p.numero}*`, '');

    linhas.push('*Cliente*');
    linhas.push(`Nome: ${c.nome} ${c.sobrenome}`);
    if (c.contato.tipo === 'email') linhas.push(`E-mail: ${c.contato.exibicao}`);
    linhas.push(`Telefone: ${formatarTelefone(c.telefone)}`);
    linhas.push('');

    linhas.push('*Endereço de entrega*');
    linhas.push(e.endereco + (e.complemento ? `, ${e.complemento}` : ''));
    linhas.push(`${e.cidade} - ${e.estado}`);
    linhas.push(`CEP ${formatarCep(e.cep)}`);
    linhas.push('');

    linhas.push('*Itens do pedido*');
    p.itens.forEach((i) => {
      linhas.push(`${i.quantidade}x ${i.nome} (${i.tamanho}) - ${formatarPreco(i.preco * i.quantidade)}`);
    });
    linhas.push('');

    linhas.push(`Subtotal: ${formatarPreco(p.subtotal)}`);
    linhas.push('Frete: a combinar');
    linhas.push(`*Total: ${formatarPreco(p.total)}*`);
    linhas.push('');

    if (p.pagamento === 'pix') {
      linhas.push('*Pagamento:* Pix');
      linhas.push(`Chave Pix: ${LOJA.pixChave || 'a combinar'}`);
    } else {
      linhas.push(`*Pagamento:* ${PAGAMENTOS[p.pagamento]} - a combinar`);
    }

    return linhas.join('\n');
  }

  /* ---------- tela "Pedido realizado" ---------- */
  function preencherConfirmacao(pedido) {
    const e = pedido.entrega;
    const c = pedido.cliente;

    $('#conf-numero').textContent    = pedido.numero;
    $('#conf-pagamento').textContent = PAGAMENTOS[pedido.pagamento];
    $('#conf-total').textContent     = formatarPreco(pedido.total);

    const reserva = $('#conf-reserva');
    const expira  = pedido.expiraEm ? new Date(pedido.expiraEm) : null;
    reserva.hidden = !(expira && !Number.isNaN(expira.getTime()));
    if (!reserva.hidden) {
      reserva.textContent = 'As peças ficam reservadas até ' +
        expira.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).replace(', ', ' às ') + '.';
    }

    const lista = $('#conf-itens');
    lista.innerHTML = htmlItens(pedido.itens);
    aplicarFotos(lista);

    $('#conf-entrega').textContent =
      `${c.nome} ${c.sobrenome} — ${e.endereco}${e.complemento ? ', ' + e.complemento : ''}, ${e.cidade} - ${e.estado}, CEP ${formatarCep(e.cep)}`;
    $('#conf-contato').textContent = c.contato.exibicao;

    // pagamento: Pix mostra a chave; Cartão e Dinheiro ficam "a combinar"
    const pix = pedido.pagamento === 'pix';
    $('#conf-pix').hidden = !pix;
    if (pix) {
      $('#conf-pagto').textContent = 'Pix';
      $('#conf-chave').textContent = LOJA.pixChave ? `Chave Pix: ${LOJA.pixChave}` : 'Chave Pix: a combinar';
      $('#conf-copiar').hidden = !LOJA.pixChave;
    } else {
      $('#conf-pagto').textContent = `${PAGAMENTOS[pedido.pagamento]} — a combinar`;
    }

    // botão "Pagar agora" → WhatsApp da loja com o pedido completo
    const numeroOk = /^\d{12,13}$/.test(LOJA.whatsapp);
    const botao    = $('#btn-pagar');
    botao.href = numeroOk
      ? `https://wa.me/${LOJA.whatsapp}?text=${encodeURIComponent(mensagemWhatsApp(pedido))}`
      : '#';
    botao.dataset.configurado = numeroOk ? 'sim' : 'nao';
    $('#pagar-erro').hidden = true;

    document.title = `Pedido ${pedido.numero} — KAFKA`;
  }

  $('#btn-pagar').addEventListener('click', (e) => {
    if (e.currentTarget.dataset.configurado === 'sim') return;      // segue para o WhatsApp
    e.preventDefault();
    const erro = $('#pagar-erro');
    erro.textContent = 'WhatsApp da loja não configurado (veja LOJA.whatsapp no início do js/checkout.js).';
    erro.hidden = false;
  });

  $('#conf-copiar').addEventListener('click', async (e) => {
    const botao = e.currentTarget;
    try {
      await navigator.clipboard.writeText(LOJA.pixChave);
      botao.textContent = 'Copiado';
      setTimeout(() => { botao.textContent = 'Copiar chave'; }, 1500);
    } catch {
      // sem permissão para copiar: seleciona o texto para a pessoa copiar na mão
      const alvo = $('#conf-chave');
      const faixa = document.createRange();
      faixa.selectNodeContents(alvo);
      const selecao = window.getSelection();
      selecao.removeAllRanges();
      selecao.addRange(faixa);
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (enviando || pedidoFeito || !Carrinho.quantidade()) return;

    const erros = validar();
    limparErros();
    Object.entries(erros).forEach(([nome, msg]) => mostrarErro(nome, msg));

    const primeiro = Object.keys(erros)[0];
    if (primeiro) {
      const alvo = primeiro === 'pagamento' ? $('input[name="pagamento"]') : form.elements[primeiro];
      alvo.focus();
      return;
    }

    const pedido = montarPedido();

    // carrinho mudou desde a última tentativa → é outro pedido, então outra chave
    const assinatura = JSON.stringify(pedido.itens.map((i) => [i.id, i.tamanho, i.quantidade]));
    if (assinatura !== chaveDoCarrinho) { chavePedido = novaChave(); chaveDoCarrinho = assinatura; }

    const botao = $('#btn-finalizar');
    const textoBotao = botao.textContent;
    enviando = true;
    botao.disabled = true;
    botao.textContent = 'Enviando...';
    mostrarErroEnvio('');

    try {
      const r = await enviarPedido(pedido);

      // vale o que o servidor calculou (número, itens, preços e total)
      pedido.numero   = r.numero;
      pedido.data     = r.data;
      pedido.expiraEm = r.expiraEm;
      pedido.itens    = r.itens.map((i) => ({ ...i, foto: urlFoto(i.foto || '') }));
      pedido.subtotal = r.subtotal;
      pedido.frete    = r.frete;
      pedido.total    = r.total;

      pedidoFeito = true;
      salvarPerfil();
      gravar(CHAVE_PEDIDO, pedido);    // para o cliente ainda conseguir pagar se atualizar a página
      Carrinho.limpar();               // zera o carrinho da pessoa (e o localStorage) → mostra a confirmação
      window.scrollTo(0, 0);
    } catch (err) {
      if (err.status === 409 && err.itens) {
        // faltou estoque (ou o produto saiu da loja): tira/ajusta no carrinho e avisa
        const recados = [];
        err.itens.filter((i) => i.motivo === 'indisponivel').forEach((i) => {
          const item = Carrinho.itens().find((x) => x.id === i.id && x.tamanho === i.tamanho);
          if (item) recados.push(`${item.nome} (${i.tamanho}) não está mais disponível e saiu do carrinho`);
          Carrinho.remover(i.id, i.tamanho);
        });
        const ajustes = await Carrinho.conferir();
        mostrarAvisosEstoque([...new Set([...recados, ...ajustes])]);
        mostrarErroEnvio('Alguns itens ficaram sem estoque. Atualizamos o seu carrinho: confira e toque em Finalizar de novo.');
      } else if (err.status === 400 && err.detalhes) {
        mostrarErroEnvio('Confira os dados: ' + err.detalhes.join('; ') + '.');
      } else {
        mostrarErroEnvio(err.message);
      }
    } finally {
      enviando = false;
      if (!pedidoFeito) { botao.disabled = false; botao.textContent = textoBotao; }
    }
  });

  /* ---------- início ---------- */
  if (sessao) {
    preencher(ler(CHAVE_CONTAS, {})[sessao.id]);
    if (sessao.tipo === 'telefone' && !form.elements.telefone.value) form.elements.telefone.value = sessao.exibicao;
  }
  atualizarSessaoUI();
  mostrarEstado();

  // reconfere o estoque ao abrir o checkout: ajusta quantidades e avisa o que mudou
  Carrinho.conferir().then(mostrarAvisosEstoque);
})();