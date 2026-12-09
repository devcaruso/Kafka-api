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

async function carregarProdutos() {
  const resposta = await fetch(`${API_URL}/api/produtos`);
  if (!resposta.ok) throw new Error('A API respondeu ' + resposta.status);

  const lista = await resposta.json();
  PRODUTOS = lista.map((p) => ({ ...p, fotos: p.fotos.map(urlFoto) }));
  return PRODUTOS;
}

const produtosPronto = carregarProdutos();
produtosPronto.catch((e) => console.error('Não foi possível carregar os produtos:', e.message));

/* Textos das abas "Envio" e "Devoluções e trocas" (valem para todos os produtos) */
const INFO_LOJA = {
  envio:
    "Enviamos para todo o Brasil. O prazo de postagem é de até 3 dias úteis após a confirmação do pagamento.\n" +
    "Frete grátis em compras acima de R$ 500.",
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