/* =====================================================
   Validação dos dados de produto (usada pela API)
   Não depende de nada: dá para testar com "node"
   ===================================================== */

const { validarEstoque } = require('./estoque');
const fotosNuvem = require('./fotos');

const REGEX_ID      = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REGEX_FOTO    = /^(?:\/uploads\/[A-Za-z0-9._-]+|img\/[A-Za-z0-9._\/-]+)$/;   // enviada pelo painel OU da pasta img/ do site
const REGEX_TAMANHO = /^[A-Za-z0-9]{1,6}$/;
const REGEX_HEX     = /^#[0-9a-fA-F]{6}$/;
const REGEX_CATEGORIA = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;   // ex.: camisas, calcas (a lista fica em public/js/config.js)

// "Camiseta Preta Básica!" → "camiseta-preta-basica"
function gerarSlug(texto) {
  return String(texto || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

// aceita 189.9, "189,90", "189.90"; devolve null se vazio e NaN se inválido
function numero(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).trim().replace(',', '.'));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

function validarProduto(corpo, { criando }) {
  const b = corpo && typeof corpo === 'object' ? corpo : {};
  const erros = [];

  const nome = String(b.nome ?? '').trim();
  if (nome.length < 2 || nome.length > 160) erros.push('Nome: use entre 2 e 160 caracteres');

  let id = null;
  if (criando) {
    id = String(b.id ?? '').trim() || gerarSlug(nome);
    if (!REGEX_ID.test(id) || id.length > 80) erros.push('Id: use só letras minúsculas, números e hífens (ex.: camiseta-preta)');
  }

  const preco = numero(b.preco);
  if (preco === null || Number.isNaN(preco) || preco < 0 || preco > 1000000) erros.push('Preço inválido');

  let precoAntigo = numero(b.precoAntigo);
  if (Number.isNaN(precoAntigo) || (precoAntigo !== null && (precoAntigo < 0 || precoAntigo > 1000000))) {
    erros.push('Preço antigo inválido');
    precoAntigo = null;
  }
  if (precoAntigo === 0) precoAntigo = null;

  const descricao = String(b.descricao ?? '').trim();
  if (descricao.length > 5000) erros.push('Descrição: no máximo 5000 caracteres');

  let tamanhos = Array.isArray(b.tamanhos) ? [...new Set(b.tamanhos.map((t) => String(t).trim()))] : [];
  if (!tamanhos.length || tamanhos.length > 12 || !tamanhos.every((t) => REGEX_TAMANHO.test(t))) {
    erros.push('Escolha pelo menos um tamanho');
    tamanhos = [];
  }

  let cores = Array.isArray(b.cores) ? b.cores : [];
  if (cores.length > 10 || !cores.every((c) => c && typeof c.nome === 'string' && c.nome.trim().length >= 1 && c.nome.trim().length <= 30 && REGEX_HEX.test(String(c.hex)))) {
    erros.push('Cores: informe o nome (até 30 letras) e escolha a cor');
    cores = [];
  } else {
    cores = cores.map((c) => ({ nome: c.nome.trim(), hex: c.hex.toLowerCase() }));
  }

  let fotos = Array.isArray(b.fotos) ? b.fotos.map((f) => String(f)) : [];
  if (!fotos.length || fotos.length > 10 || !fotos.every((f) => (REGEX_FOTO.test(f) || fotosNuvem.ehFotoDoCloudinary(f)) && !f.includes('..'))) {
    erros.push('Envie de 1 a 10 fotos');
    fotos = [];
  }

  // categoria é opcional: vazio = "sem categoria"
  let categoria = String(b.categoria ?? '').trim();
  if (!categoria) categoria = null;
  else if (categoria.length > 40 || !REGEX_CATEGORIA.test(categoria)) {
    erros.push('Categoria inválida');
    categoria = null;
  }

  // estoque por tamanho (opcional): { M: 5, G: "" } — vazio = sem controle
  const resEstoque = validarEstoque(b.estoque, tamanhos);
  erros.push(...resEstoque.erros);

  const ativo = b.ativo === undefined ? true : b.ativo === true || b.ativo === 1;

  return { erros, dados: { id, nome, preco, precoAntigo, descricao, tamanhos, cores, fotos, categoria, ativo, estoque: resEstoque.estoque } };
}

module.exports = { validarProduto, gerarSlug };