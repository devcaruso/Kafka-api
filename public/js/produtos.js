/* =====================================================
   PRODUTOS
   Agora vêm do banco de dados, pela API (veja js/config.js).
   Para cadastrar, editar ou excluir produtos use o admin.html.

   Nas páginas, espere os produtos chegarem antes de usar:
       produtosPronto.then(() => { ... usa PRODUTOS ... });
   ===================================================== */
let PRODUTOS = [];

// fotos enviadas pelo painel ficam na API; as da pasta img/ ficam no próprio site
const urlFoto = (f) => (typeof f === 'string' && f.startsWith('/uploads/') ? API_URL + f : f);

/* ---------- cache da última lista (a loja abre na hora, a busca nova acontece por trás) ----------
   O cache só serve para MOSTRAR rápido. Quem precisa do dado certo (carrinho, checkout, página do
   produto) espera "produtosPronto", que sempre é a resposta nova da API. Preço e estoque são
   conferidos de novo pelo servidor na hora do pedido. */
const CHAVE_CACHE_PRODUTOS = 'kafka:produtos';
const VALIDADE_CACHE_PRODUTOS = 7 * 24 * 60 * 60 * 1000;      // 7 dias

const montarProdutos = (lista) => lista.map((p) => ({ ...p, fotos: (p.fotos || []).map(urlFoto) }));

function lerCacheProdutos() {
  try {
    const salvo = JSON.parse(localStorage.getItem(CHAVE_CACHE_PRODUTOS));
    if (!salvo || !Array.isArray(salvo.lista) || !salvo.lista.length) return null;
    if (Date.now() - salvo.t > VALIDADE_CACHE_PRODUTOS) return null;
    if (!salvo.lista.every((p) => p && typeof p.id === 'string' && typeof p.nome === 'string' && Number.isFinite(Number(p.preco)))) return null;
    return salvo.lista;
  } catch {
    return null;
  }
}

function guardarCacheProdutos(lista) {
  try {
    if (lista.length) localStorage.setItem(CHAVE_CACHE_PRODUTOS, JSON.stringify({ t: Date.now(), lista }));
    else localStorage.removeItem(CHAVE_CACHE_PRODUTOS);               // loja sem produtos: não guarda lista vazia
  } catch { /* sem espaço ou modo privado: segue sem cache */ }
}

// já deixa a lista guardada disponível (só a grade da loja usa isso para desenhar de imediato)
const cacheInicial = lerCacheProdutos();
if (cacheInicial) PRODUTOS = montarProdutos(cacheInicial);

async function carregarProdutos() {
  const resposta = await fetch(`${API_URL}/api/produtos`, { cache: 'no-store' });
  if (!resposta.ok) throw new Error('A API respondeu ' + resposta.status);

  const lista = await resposta.json();
  PRODUTOS = montarProdutos(lista);
  guardarCacheProdutos(lista);
  return PRODUTOS;
}

const produtosPronto = carregarProdutos();
produtosPronto.catch((e) => console.error('Não foi possível carregar os produtos:', e.message));

/* =====================================================
   ESTOQUE (só disponibilidade — os números exatos ficam no admin)
   Cada produto chega com:
     disponibilidade: { M: { ok: true, max: 10 }, G: { ok: false, max: 0 } }
     esgotado: true quando nenhum tamanho tem estoque
   "max" = o quanto dá para comprar de uma vez desse tamanho (até 10).
   ===================================================== */
const LIMITE_COMPRA = 10;

// quantas peças deste tamanho a pessoa ainda pode pôr no carrinho (0 = esgotado)
const limiteTamanho = (produto, tamanho) => {
  const d = produto && produto.disponibilidade && produto.disponibilidade[tamanho];
  return d ? d.max : LIMITE_COMPRA;
};

// pergunta de novo ao servidor (usado ao abrir o carrinho e o checkout); se falhar, mantém o que já tinha
async function atualizarDisponibilidade() {
  try {
    const resposta = await fetch(`${API_URL}/api/disponibilidade`, { cache: 'no-store' });
    if (!resposta.ok) return false;
    (await resposta.json()).forEach((d) => {
      const p = buscarProduto(d.id);
      if (p) { p.disponibilidade = d.disponibilidade; p.esgotado = d.esgotado; }
    });
    return true;
  } catch {
    return false;
  }
}

/* Textos das abas "Envio" e "Devoluções e trocas" (valem para todos os produtos) */
const INFO_LOJA = {
  envio:
    "Enviamos para todo o Brasil. O prazo de postagem é de até 3 dias úteis após a confirmação do pagamento.\n" +
    "Frete grátis em compras acima de R$ 480.",
  devolucoes:
    "Você tem até 7 dias após o recebimento para devolver ou trocar a peça, desde que ela esteja sem uso e com a etiqueta."
};

/* =====================================================
   FUNÇÕES AUXILIARES
   (usadas pela grade, pela página de produto e pelo carrinho)
   ===================================================== */

// procura um produto pelo id
const buscarProduto = (id) => PRODUTOS.find((p) => p.id === id);

// 1299 → "R$ 1.299,00 BRL"
const formatarPreco = (valor) =>
  'R$ ' + Number(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' BRL';

// evita que um texto vire HTML quando é colocado dentro de um template
const escapar = (texto) =>
  String(texto).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));