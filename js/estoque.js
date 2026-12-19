/* =====================================================
   Regras de estoque por tamanho (sem banco: dá para testar com "node")

   - Tamanho SEM linha na tabela "estoque"  = sem controle (nunca esgota)
   - Tamanho COM linha                       = controlado
        disponível = quantidade − reservado   (nunca abaixo de zero)
   - A API pública só mostra { ok, max }: se tem e quanto pode comprar de uma vez.
     Os números exatos (quantidade, reservado) só vão para o admin.
   ===================================================== */

const LIMITE_COMPRA = 10;        // máximo de peças do mesmo tamanho por compra
const MAX_ESTOQUE   = 100000;

// linhas da tabela (de UM produto) → { M: { quantidade, reservado }, ... }
function mapaEstoque(linhas) {
  const mapa = {};
  (linhas || []).forEach((l) => {
    mapa[l.tamanho] = { quantidade: Number(l.quantidade), reservado: Number(l.reservado) };
  });
  return mapa;
}

const disponivel = (e) => Math.max(0, e.quantidade - e.reservado);

// o que o cliente pode ver: { M: { ok: true, max: 10 }, G: { ok: false, max: 0 } }
function disponibilidadePublica(tamanhos, mapa) {
  const saida = {};
  tamanhos.forEach((t) => {
    const e = mapa[t];
    if (!e) { saida[t] = { ok: true, max: LIMITE_COMPRA }; return; }       // sem controle
    const d = disponivel(e);
    saida[t] = { ok: d > 0, max: Math.min(LIMITE_COMPRA, d) };
  });
  return saida;
}

// o produto todo está esgotado? (todos os tamanhos sem estoque)
const produtoEsgotado = (disp) => {
  const v = Object.values(disp);
  return v.length > 0 && v.every((x) => !x.ok);
};

// o que o admin vê: só os tamanhos controlados, com os números exatos
function estoqueAdmin(tamanhos, mapa) {
  const saida = {};
  tamanhos.forEach((t) => {
    if (mapa[t]) saida[t] = { quantidade: mapa[t].quantidade, reservado: mapa[t].reservado };
  });
  return saida;
}

// valida o que o admin enviou: { M: "5", G: "" }  →  { M: 5, G: null }  (null = sem controle)
// "bruto" ausente (undefined) = não mexe no estoque
function validarEstoque(bruto, tamanhos) {
  if (bruto === undefined) return { erros: [], estoque: undefined };
  if (bruto === null || typeof bruto !== 'object' || Array.isArray(bruto)) {
    return { erros: ['Estoque inválido'], estoque: undefined };
  }

  const erros = [];
  const estoque = {};
  tamanhos.forEach((t) => {
    const v = bruto[t];
    if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) { estoque[t] = null; return; }

    const n = typeof v === 'number' ? v : (/^\d{1,6}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN);
    if (!Number.isInteger(n) || n < 0 || n > MAX_ESTOQUE) {
      erros.push(`Estoque do tamanho ${t}: use um número inteiro (0 ou mais) ou deixe vazio`);
      estoque[t] = null;
    } else {
      estoque[t] = n;
    }
  });
  return { erros, estoque };
}

module.exports = {
  LIMITE_COMPRA, MAX_ESTOQUE,
  mapaEstoque, disponibilidadePublica, produtoEsgotado, estoqueAdmin, validarEstoque
};