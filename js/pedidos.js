/* =====================================================
   Regras dos pedidos (sem banco: dá para testar com "node")
   - validação do pedido que chega do checkout
   - número do pedido (KF-0001, KF-0002...)
   - limites de datas dos filtros do admin
   ===================================================== */
const { LIMITE_COMPRA } = require('./estoque');

const STATUS      = ['aguardando', 'finalizado', 'cancelado'];
const PAGAMENTOS  = ['pix', 'cartao', 'dinheiro'];
const UFS         = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

const HORAS_RESERVA = 48;          // depois disso, o pedido sem pagamento é cancelado e a peça volta para a loja
const FUSO_LOJA     = '-03:00';    // horário de Brasília (sem horário de verão): usado nos filtros por dia
const MAX_LINHAS    = 30;          // linhas diferentes (produto + tamanho) por pedido

const REGEX_ID      = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REGEX_TAMANHO = /^[A-Za-z0-9]{1,6}$/;
const REGEX_EMAIL   = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const REGEX_CHAVE   = /^[A-Za-z0-9-]{16,40}$/;

/* ---------- número do pedido ---------- */
const numeroDoPedido = (id) => 'KF-' + String(id).padStart(4, '0');

// "KF-0012", "kf12" ou "12" → 12 ; qualquer outra coisa → null
function idDoNumero(texto) {
  const m = /^(?:kf-?)?(\d{1,9})$/i.exec(String(texto ?? '').trim());
  return m ? Number(m[1]) : null;
}

/* ---------- textos ---------- */
// tira quebras de linha/controle e espaços repetidos
const limpar = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

// mesmas regras do checkout: devolve DDD + número (só dígitos) ou null
function normalizarTelefone(texto) {
  let d = soDigitos(texto);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length < 10 || d.length > 11) return null;
  if (Number(d.slice(0, 2)) < 11) return null;
  if (d.length === 11 && d[2] !== '9') return null;
  return d;
}

/* ---------- pedido novo (vem do navegador: NÃO confiamos em preços nem totais) ---------- */
function validarPedidoNovo(corpo) {
  const b = corpo && typeof corpo === 'object' ? corpo : {};
  const erros = [];

  const c = b.cliente && typeof b.cliente === 'object' ? b.cliente : {};
  const e = b.entrega && typeof b.entrega === 'object' ? b.entrega : {};

  const nome      = limpar(c.nome);
  const sobrenome = limpar(c.sobrenome);
  if (nome.length < 2 || nome.length > 60)           erros.push('Nome: use entre 2 e 60 caracteres');
  if (sobrenome.length < 2 || sobrenome.length > 60) erros.push('Sobrenome: use entre 2 e 60 caracteres');

  const telefone = normalizarTelefone(c.telefone);
  if (!telefone) erros.push('Telefone inválido');

  const ct = c.contato && typeof c.contato === 'object' ? c.contato : {};
  let contato = null;
  if (ct.tipo === 'email') {
    const v = limpar(ct.valor).toLowerCase();
    if (REGEX_EMAIL.test(v) && v.length <= 190) contato = { tipo: 'email', valor: v };
  } else if (ct.tipo === 'telefone') {
    const v = normalizarTelefone(ct.valor);
    if (v) contato = { tipo: 'telefone', valor: v };
  }
  if (!contato) erros.push('E-mail ou telefone de contato inválido');

  const pais        = limpar(e.pais);
  const cep         = soDigitos(e.cep);
  const endereco    = limpar(e.endereco);
  const complemento = limpar(e.complemento);
  const cidade      = limpar(e.cidade);
  const estado      = limpar(e.estado).toUpperCase();
  if (!pais || pais.length > 40)                       erros.push('País inválido');
  if (cep.length !== 8)                                erros.push('CEP inválido');
  if (endereco.length < 5 || endereco.length > 160)    erros.push('Endereço: use entre 5 e 160 caracteres');
  if (complemento.length > 100)                        erros.push('Complemento: no máximo 100 caracteres');
  if (cidade.length < 2 || cidade.length > 80)         erros.push('Cidade inválida');
  if (!UFS.includes(estado))                           erros.push('Estado inválido');

  const pagamento = String(b.pagamento ?? '');
  if (!PAGAMENTOS.includes(pagamento)) erros.push('Forma de pagamento inválida');

  // itens: só id, tamanho e quantidade. Nome e preço vêm do banco.
  const brutos = Array.isArray(b.itens) ? b.itens : [];
  if (!brutos.length)               erros.push('O pedido não tem itens');
  if (brutos.length > MAX_LINHAS)   erros.push('Itens demais no pedido');

  const soma = new Map();
  brutos.slice(0, MAX_LINHAS).forEach((i) => {
    const id      = String(i && i.id ? i.id : '');
    const tamanho = String(i && i.tamanho ? i.tamanho : '');
    const qtd     = i ? i.quantidade : undefined;
    if (!REGEX_ID.test(id) || id.length > 80 || !REGEX_TAMANHO.test(tamanho) || !Number.isInteger(qtd) || qtd < 1) {
      erros.push('Item inválido no pedido');
      return;
    }
    const chave = id + '\u0000' + tamanho;
    const existente = soma.get(chave);
    if (existente) existente.quantidade += qtd;
    else soma.set(chave, { id, tamanho, quantidade: qtd });
  });
  const itens = [...soma.values()];
  if (itens.some((i) => i.quantidade > LIMITE_COMPRA)) erros.push(`No máximo ${LIMITE_COMPRA} peças do mesmo tamanho por compra`);

  // chave anti-duplicidade (opcional): o mesmo pedido reenviado não vira dois
  let chave = null;
  if (b.chave !== undefined && b.chave !== null && b.chave !== '') {
    if (REGEX_CHAVE.test(String(b.chave))) chave = String(b.chave);
    else erros.push('Chave do pedido inválida');
  }

  return {
    erros: [...new Set(erros)],
    dados: {
      cliente: { nome, sobrenome, telefone, contato },
      entrega: { pais, cep, endereco, complemento, cidade, estado },
      pagamento, itens, chave
    }
  };
}

/* ---------- filtros do admin ---------- */
const REGEX_DIA = /^\d{4}-\d{2}-\d{2}$/;

// "2026-12-19" → começo desse dia no horário da loja (como Date, em UTC) ; null se inválido
function inicioDoDia(texto) {
  if (!REGEX_DIA.test(String(texto))) return null;
  const d = new Date(`${texto}T00:00:00${FUSO_LOJA}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// intervalo [inicio, fim) que cobre do dia "de" até o dia "ate" inclusive; qualquer ponta pode faltar
function intervaloDeDatas(de, ate) {
  const inicio = de ? inicioDoDia(de) : null;
  const fimDia = ate ? inicioDoDia(ate) : null;
  if ((de && !inicio) || (ate && !fimDia)) return { erro: 'Data inválida (use AAAA-MM-DD)' };
  const fim = fimDia ? new Date(fimDia.getTime() + 24 * 60 * 60 * 1000) : null;
  if (inicio && fim && inicio >= fim) return { erro: 'A data inicial é depois da final' };
  return { inicio, fim };
}

// dia de hoje no horário da loja, como "AAAA-MM-DD"
function hojeNaLoja(agora = new Date()) {
  const sinal = FUSO_LOJA[0] === '-' ? -1 : 1;
  const [h, m] = FUSO_LOJA.slice(1).split(':').map(Number);
  return new Date(agora.getTime() + sinal * (h * 60 + m) * 60000).toISOString().slice(0, 10);
}

// primeiro dia do mês seguinte ao dia dado ("2026-12-19" → "2027-01-01")
function inicioDoProximoMes(dia) {
  const [a, m] = dia.split('-').map(Number);
  return new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10);
}

module.exports = {
  hojeNaLoja, inicioDoProximoMes,
  STATUS, PAGAMENTOS, UFS, HORAS_RESERVA, FUSO_LOJA,
  numeroDoPedido, idDoNumero, normalizarTelefone, validarPedidoNovo, inicioDoDia, intervaloDeDatas
};