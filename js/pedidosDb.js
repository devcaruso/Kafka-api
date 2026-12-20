/* =====================================================
   Pedidos no banco (tabelas pedidos e pedido_itens)

   Estados:  aguardando  →  finalizado (pago)   |  cancelado
             finalizado  →  cancelado (estorno)

   Estoque (só dos tamanhos CONTROLADOS, veja estoque.js):
     criar      → reserva:      reservado += q   (UPDATE condicional: ninguém compra a última peça duas vezes)
     finalizar  → sai de vez:   quantidade -= q, reservado -= q
     cancelar   → libera:       reservado -= q   (quantidade não muda)
     estorno    → devolve:      quantidade += q
   Reserva sem pagamento vence em HORAS_RESERVA e o pedido é cancelado sozinho.

   Todas as datas ficam em UTC (UTC_TIMESTAMP) e são mostradas no horário do navegador.
   ===================================================== */
const { LIMITE_COMPRA } = require('./estoque');
const P = require('./pedidos');

const lerJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

// erro "esperado" (vira resposta 4xx em vez de erro 500)
class ErroPedido extends Error {
  constructor(status, mensagem, extra = {}) {
    super(mensagem);
    this.status = status;
    this.extra = extra;
  }
}

module.exports = function criarPedidosDb(pool) {

  /* ---------- tabelas (criadas sozinhas ao ligar o servidor) ---------- */
  async function garantirTabelas() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pedidos (
        id               INT           NOT NULL AUTO_INCREMENT,
        chave            VARCHAR(40)   NULL,
        status           VARCHAR(12)   NOT NULL DEFAULT 'aguardando',
        cliente_nome     VARCHAR(60)   NOT NULL,
        cliente_sobrenome VARCHAR(60)  NOT NULL,
        telefone         VARCHAR(11)   NOT NULL,
        contato_tipo     VARCHAR(10)   NOT NULL,
        contato_valor    VARCHAR(190)  NOT NULL,
        pais             VARCHAR(40)   NOT NULL,
        cep              VARCHAR(8)    NOT NULL,
        endereco         VARCHAR(160)  NOT NULL,
        complemento      VARCHAR(100)  NOT NULL DEFAULT '',
        cidade           VARCHAR(80)   NOT NULL,
        estado           VARCHAR(2)    NOT NULL,
        pagamento        VARCHAR(10)   NOT NULL,
        subtotal         DECIMAL(10,2) NOT NULL,
        frete            DECIMAL(10,2) NULL,
        total            DECIMAL(10,2) NOT NULL,
        criado_em        DATETIME      NOT NULL,
        expira_em        DATETIME      NULL,
        pago_em          DATETIME      NULL,
        cancelado_em     DATETIME      NULL,
        cancelado_motivo VARCHAR(10)   NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uq_pedidos_chave (chave),
        KEY idx_pedidos_status_expira (status, expira_em),
        KEY idx_pedidos_criado (criado_em)
      ) ENGINE=InnoDB`);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS pedido_itens (
        id          INT           NOT NULL AUTO_INCREMENT,
        pedido_id   INT           NOT NULL,
        produto_id  VARCHAR(80)   NOT NULL,
        tamanho     VARCHAR(6)    NOT NULL,
        nome        VARCHAR(160)  NOT NULL,
        foto        VARCHAR(255)  NULL,
        preco       DECIMAL(10,2) NOT NULL,
        quantidade  INT           NOT NULL,
        controlado  TINYINT(1)    NOT NULL DEFAULT 0,
        PRIMARY KEY (id),
        KEY idx_itens_pedido (pedido_id)
      ) ENGINE=InnoDB`);
  }

  /* ---------- transação (com 1 nova tentativa se o MySQL derrubar por deadlock) ---------- */
  async function emTransacao(fn) {
    for (let tentativa = 1; ; tentativa++) {
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        const resultado = await fn(conn);
        await conn.commit();
        return resultado;
      } catch (e) {
        await conn.rollback().catch(() => {});
        if ((e.code === 'ER_LOCK_DEADLOCK' || e.code === 'ER_LOCK_WAIT_TIMEOUT') && tentativa < 3) continue;
        throw e;
      } finally {
        conn.release();
      }
    }
  }

  /* ---------- leitura ---------- */
  const reais = (v) => Number(v);

  function formatarPedido(r, itens) {
    return {
      id:        r.id,
      numero:    P.numeroDoPedido(r.id),
      status:    r.status,
      cliente: {
        nome: r.cliente_nome, sobrenome: r.cliente_sobrenome, telefone: r.telefone,
        contato: { tipo: r.contato_tipo, valor: r.contato_valor }
      },
      entrega: {
        pais: r.pais, cep: r.cep, endereco: r.endereco, complemento: r.complemento,
        cidade: r.cidade, estado: r.estado
      },
      pagamento: r.pagamento,
      subtotal:  reais(r.subtotal),
      frete:     r.frete === null ? null : reais(r.frete),
      total:     reais(r.total),
      criadoEm:  r.criado_em,
      expiraEm:  r.expira_em,
      pagoEm:    r.pago_em,
      canceladoEm:     r.cancelado_em,
      canceladoMotivo: r.cancelado_motivo,
      itens: itens.map((i) => ({
        id: i.produto_id, tamanho: i.tamanho, quantidade: i.quantidade,
        nome: i.nome, foto: i.foto, preco: reais(i.preco)
      }))
    };
  }

  async function detalhe(id, conn = pool) {
    const [linhas] = await conn.query('SELECT * FROM pedidos WHERE id = ?', [id]);
    if (!linhas.length) return null;
    const [itens] = await conn.query('SELECT * FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [id]);
    return formatarPedido(linhas[0], itens);
  }

  // o que o cliente recebe ao fazer o pedido (sem os dados pessoais de volta)
  const paraCliente = (p) => ({
    numero: p.numero, data: p.criadoEm, expiraEm: p.expiraEm,
    subtotal: p.subtotal, frete: p.frete, total: p.total, itens: p.itens
  });

  /* ---------- estoque ---------- */
  const chaveItem = (i) => i.id + '\u0000' + i.tamanho;

  /* ---------- criar pedido (público) ---------- */
  async function criar(dados) {
    try {
      const { id, repetido } = await emTransacao((conn) => criarNaTransacao(conn, dados));
      return { repetido, pedido: paraCliente(await detalhe(id)) };
    } catch (e) {
      // o mesmo pedido enviado duas vezes ao mesmo tempo: devolve o que já foi criado
      if (e.code === 'ER_DUP_ENTRY' && dados.chave) {
        const [ex] = await pool.query('SELECT id FROM pedidos WHERE chave = ?', [dados.chave]);
        if (ex.length) return { repetido: true, pedido: paraCliente(await detalhe(ex[0].id)) };
      }
      throw e;
    }
  }

  async function criarNaTransacao(conn, d) {
    if (d.chave) {
      const [ex] = await conn.query('SELECT id FROM pedidos WHERE chave = ?', [d.chave]);
      if (ex.length) return { id: ex[0].id, repetido: true };           // reenvio do mesmo pedido
    }

    // 1) preço e nome vêm SEMPRE do banco; produto precisa estar ativo e ter o tamanho
    const ids = [...new Set(d.itens.map((i) => i.id))];
    const [prods] = await conn.query('SELECT id, nome, preco, tamanhos, fotos, ativo FROM produtos WHERE id IN (?)', [ids]);
    const porId = new Map(prods.map((p) => [p.id, p]));

    const problemas = [];
    d.itens.forEach((i) => {
      const p = porId.get(i.id);
      if (!p || !p.ativo || !lerJson(p.tamanhos).includes(i.tamanho)) {
        problemas.push({ id: i.id, tamanho: i.tamanho, nome: p ? p.nome : null, motivo: 'indisponivel', max: 0 });
      }
    });
    if (problemas.length) throw new ErroPedido(409, 'Alguns itens não estão mais disponíveis', { itens: problemas });

    // 2) reserva o estoque (em ordem fixa, para dois pedidos não se travarem)
    //    UPDATE condicional: só reserva se ainda sobra; se dois clientes pedem a última peça, só um passa
    const controlado = new Map();
    const ordenados = [...d.itens].sort((a, b) => (a.id + a.tamanho < b.id + b.tamanho ? -1 : 1));
    for (const i of ordenados) {
      const [r] = await conn.query(
        `UPDATE estoque SET reservado = reservado + ?
          WHERE produto_id = ? AND tamanho = ? AND quantidade - reservado >= ?`,
        [i.quantidade, i.id, i.tamanho, i.quantidade]
      );
      if (r.affectedRows === 1) { controlado.set(chaveItem(i), 1); continue; }

      const [linha] = await conn.query('SELECT quantidade, reservado FROM estoque WHERE produto_id = ? AND tamanho = ?', [i.id, i.tamanho]);
      if (!linha.length) { controlado.set(chaveItem(i), 0); continue; }    // tamanho sem controle: nunca esgota

      const sobra = Math.max(0, linha[0].quantidade - linha[0].reservado);
      problemas.push({ id: i.id, tamanho: i.tamanho, nome: porId.get(i.id).nome, motivo: 'estoque', max: Math.min(LIMITE_COMPRA, sobra) });
    }
    if (problemas.length) throw new ErroPedido(409, 'Alguns itens ficaram sem estoque', { itens: problemas });   // desfaz as reservas já feitas

    // 3) totais calculados aqui, em centavos
    const linhas = d.itens.map((i) => {
      const p = porId.get(i.id);
      return { i, p, centavos: Math.round(Number(p.preco) * 100) };
    });
    const totalCent = linhas.reduce((s, l) => s + l.centavos * l.i.quantidade, 0);
    const subtotal  = totalCent / 100;

    // 4) grava o pedido (o id só é gasto aqui, depois de o estoque ter passado: sem "buracos" na numeração)
    const c = d.cliente, e = d.entrega;
    const [res] = await conn.query(
      `INSERT INTO pedidos
         (chave, status, cliente_nome, cliente_sobrenome, telefone, contato_tipo, contato_valor,
          pais, cep, endereco, complemento, cidade, estado, pagamento, subtotal, frete, total,
          criado_em, expira_em)
       VALUES (?, 'aguardando', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?,
               UTC_TIMESTAMP(), DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? HOUR))`,
      [d.chave, c.nome, c.sobrenome, c.telefone, c.contato.tipo, c.contato.valor,
       e.pais, e.cep, e.endereco, e.complemento, e.cidade, e.estado, d.pagamento, subtotal, subtotal, P.HORAS_RESERVA]
    );
    const pedidoId = res.insertId;

    for (const l of linhas) {
      const fotos = lerJson(l.p.fotos);
      await conn.query(
        `INSERT INTO pedido_itens (pedido_id, produto_id, tamanho, nome, foto, preco, quantidade, controlado)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [pedidoId, l.i.id, l.i.tamanho, l.p.nome, fotos[0] || null, l.centavos / 100, l.i.quantidade, controlado.get(chaveItem(l.i)) || 0]
      );
    }
    return { id: pedidoId, repetido: false };
  }

  /* ---------- mudanças de status ---------- */
  async function itensControlados(conn, pedidoId) {
    const [itens] = await conn.query(
      'SELECT produto_id, tamanho, quantidade FROM pedido_itens WHERE pedido_id = ? AND controlado = 1 ORDER BY produto_id, tamanho', [pedidoId]);
    return itens;
  }

  async function liberar(conn, itens) {
    for (const i of itens) {
      await conn.query('UPDATE estoque SET reservado = GREATEST(reservado - ?, 0) WHERE produto_id = ? AND tamanho = ?', [i.quantidade, i.produto_id, i.tamanho]);
    }
  }

  // trava a linha do pedido e devolve o status atual
  async function travar(conn, id) {
    const [r] = await conn.query('SELECT status FROM pedidos WHERE id = ? FOR UPDATE', [id]);
    if (!r.length) throw new ErroPedido(404, 'Pedido não encontrado');
    return r[0].status;
  }

  const conflito = (atual) => new ErroPedido(409, 'O pedido mudou de status. Atualize a tela.', { status: atual });

  // "Marcar como pago": aguardando → finalizado. A peça sai do estoque de vez.
  async function pagar(id) {
    await emTransacao(async (conn) => {
      const atual = await travar(conn, id);
      if (atual !== 'aguardando') throw conflito(atual);

      await conn.query("UPDATE pedidos SET status = 'finalizado', pago_em = UTC_TIMESTAMP(), expira_em = NULL WHERE id = ?", [id]);
      for (const i of await itensControlados(conn, id)) {
        await conn.query(
          `UPDATE estoque SET quantidade = GREATEST(quantidade - ?, 0), reservado = GREATEST(reservado - ?, 0)
            WHERE produto_id = ? AND tamanho = ?`,
          [i.quantidade, i.quantidade, i.produto_id, i.tamanho]
        );
      }
    });
    return detalhe(id);
  }

  // cancelar: aguardando → cancelado (libera a reserva) | finalizado → cancelado (estorno: devolve ao estoque)
  async function cancelar(id, { estorno = false } = {}) {
    await emTransacao(async (conn) => {
      const atual = await travar(conn, id);

      if (atual === 'aguardando') {
        await conn.query("UPDATE pedidos SET status = 'cancelado', cancelado_em = UTC_TIMESTAMP(), cancelado_motivo = 'admin', expira_em = NULL WHERE id = ?", [id]);
        await liberar(conn, await itensControlados(conn, id));
        return;
      }

      if (atual === 'finalizado') {
        if (!estorno) throw new ErroPedido(400, 'Este pedido já foi pago. Para cancelar (estorno) confirme a operação.', { precisaConfirmar: true });
        await conn.query("UPDATE pedidos SET status = 'cancelado', cancelado_em = UTC_TIMESTAMP(), cancelado_motivo = 'estorno' WHERE id = ?", [id]);
        for (const i of await itensControlados(conn, id)) {
          await conn.query('UPDATE estoque SET quantidade = quantidade + ? WHERE produto_id = ? AND tamanho = ?', [i.quantidade, i.produto_id, i.tamanho]);
        }
        return;
      }

      throw conflito(atual);
    });
    return detalhe(id);
  }

  /* ---------- reservas vencidas ---------- */
  let rodando = false;
  async function expirarReservas() {
    if (rodando) return 0;
    rodando = true;
    try {
      const [vencidos] = await pool.query(
        "SELECT id FROM pedidos WHERE status = 'aguardando' AND expira_em <= UTC_TIMESTAMP() ORDER BY id LIMIT 100");
      let n = 0;
      for (const { id } of vencidos) {
        await emTransacao(async (conn) => {
          const [r] = await conn.query(
            `UPDATE pedidos SET status = 'cancelado', cancelado_em = UTC_TIMESTAMP(), cancelado_motivo = 'expirado', expira_em = NULL
              WHERE id = ? AND status = 'aguardando' AND expira_em <= UTC_TIMESTAMP()`, [id]);
          if (r.affectedRows !== 1) return;                         // alguém pagou/cancelou nesse meio tempo
          await liberar(conn, await itensControlados(conn, id));
          n++;
        });
      }
      return n;
    } finally {
      rodando = false;
    }
  }

  /* ---------- lista do admin ---------- */
  const escaparLike = (t) => t.replace(/[\\%_]/g, (c) => '\\' + c);

  async function listar({ status, de, ate, q, pagina = 1, limite = 30 }) {
    const onde = [];
    const args = [];

    if (status) { onde.push('p.status = ?'); args.push(status); }

    const intervalo = P.intervaloDeDatas(de, ate);
    if (intervalo.erro) throw new ErroPedido(400, intervalo.erro);
    if (intervalo.inicio) { onde.push('p.criado_em >= ?'); args.push(intervalo.inicio); }
    if (intervalo.fim)    { onde.push('p.criado_em < ?');  args.push(intervalo.fim); }

    const busca = String(q ?? '').trim();
    if (busca) {
      const numero = P.idDoNumero(busca);
      if (numero !== null) {
        onde.push('p.id = ?'); args.push(numero);
      } else {
        onde.push("CONCAT(p.cliente_nome, ' ', p.cliente_sobrenome) LIKE ?");
        args.push('%' + escaparLike(busca) + '%');
      }
    }

    const filtro = onde.length ? 'WHERE ' + onde.join(' AND ') : '';
    const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM pedidos p ${filtro}`, args);
    const [linhas] = await pool.query(
      `SELECT p.*, (SELECT COALESCE(SUM(i.quantidade), 0) FROM pedido_itens i WHERE i.pedido_id = p.id) AS qtd
         FROM pedidos p ${filtro} ORDER BY p.id DESC LIMIT ? OFFSET ?`,
      [...args, limite, (pagina - 1) * limite]
    );

    return {
      total: Number(total),
      pedidos: linhas.map((r) => ({
        id: r.id, numero: P.numeroDoPedido(r.id), status: r.status,
        nome: `${r.cliente_nome} ${r.cliente_sobrenome}`, pagamento: r.pagamento,
        total: reais(r.total), itens: Number(r.qtd), criadoEm: r.criado_em, expiraEm: r.expira_em,
        canceladoMotivo: r.cancelado_motivo
      }))
    };
  }

  /* ---------- faturamento ----------
     Só conta pedido FINALIZADO (pago), pela data do pagamento. Pedido cancelado/estornado sai da conta. */
  async function resumo(inicio, fim) {
    const onde = ["status = 'finalizado'"];
    const args = [];
    if (inicio) { onde.push('pago_em >= ?'); args.push(inicio); }
    if (fim)    { onde.push('pago_em < ?');  args.push(fim); }

    const [linhas] = await pool.query(
      `SELECT pagamento, COUNT(*) AS n, SUM(total) AS t FROM pedidos WHERE ${onde.join(' AND ')} GROUP BY pagamento`, args);

    const porForma = Object.fromEntries(linhas.map((l) => [l.pagamento, { n: Number(l.n), centavos: Math.round(Number(l.t) * 100) }]));
    const porPagamento = P.PAGAMENTOS.map((forma) => {
      const x = porForma[forma] || { n: 0, centavos: 0 };
      return { pagamento: forma, pedidos: x.n, total: x.centavos / 100 };
    });

    const pedidos  = porPagamento.reduce((s, x) => s + x.pedidos, 0);
    const centavos = Object.values(porForma).reduce((s, x) => s + x.centavos, 0);
    return {
      total: centavos / 100,
      pedidos,
      ticketMedio: pedidos ? Math.round(centavos / pedidos) / 100 : 0,
      porPagamento
    };
  }

  // "hoje" e "mês" são sempre os atuais; "periodo" segue o filtro (de/ate, em dias; sem filtro = tudo)
  async function faturamento({ de, ate }) {
    const intervalo = P.intervaloDeDatas(de, ate);
    if (intervalo.erro) throw new ErroPedido(400, intervalo.erro);

    const hoje   = P.hojeNaLoja();
    const iHoje  = P.inicioDoDia(hoje);
    const iMes   = P.inicioDoDia(hoje.slice(0, 8) + '01');
    const fMes   = P.inicioDoDia(P.inicioDoProximoMes(hoje));

    const [rHoje, rMes, rPeriodo] = await Promise.all([
      resumo(iHoje, new Date(iHoje.getTime() + 24 * 3600 * 1000)),
      resumo(iMes, fMes),
      resumo(intervalo.inicio, intervalo.fim)
    ]);
    return { hoje: rHoje, mes: rMes, periodo: { de: de || null, ate: ate || null, ...rPeriodo } };
  }

  return { garantirTabelas, criar, detalhe, pagar, cancelar, expirarReservas, listar, faturamento, ErroPedido };
};
module.exports.ErroPedido = ErroPedido;