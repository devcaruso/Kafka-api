/* =====================================================
   API da loja KAFKA
   - GET  /api/produtos                  (público)  lista os produtos ativos (com disponibilidade por tamanho)
   - GET  /api/disponibilidade           (público)  só a disponibilidade por tamanho (para reconferir o carrinho)
   - POST /api/pedidos                   (público, com limite de requisições)  registra o pedido e reserva o estoque
   - GET  /api/admin/pedidos             (só admin) lista com filtros;  GET /api/admin/pedidos/:id  detalhe
   - POST /api/admin/pedidos/:id/pagar | /cancelar   (só admin)
   - GET  /api/admin/faturamento?de=&ate=   (só admin)  total, pedidos, ticket médio e formas de pagamento (só pedidos finalizados)
   - POST /api/login                     entra no painel
   - GET/POST/PUT/DELETE /api/admin/produtos   (só admin)
   - POST /api/admin/upload              (só admin) envia fotos
   - qualquer outro endereço             serve o site da pasta public/
   ===================================================== */
require('dotenv').config();

const express = require('express');
const cors    = require('cors');
const mysql   = require('mysql2/promise');
const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const multer  = require('multer');
const path    = require('path');
const fs      = require('fs');

const { validarProduto } = require('./validar');
const E = require('./estoque');
const fotosNuvem = require('./fotos');
const P = require('./pedidos');
const criarPedidosDb = require('./pedidosDb');

/* ---------- configuração (.env) ---------- */
const {
  DB_HOST = 'localhost',
  DB_PORT = '3306',
  DB_USER,
  DB_PASSWORD = '',
  DB_NAME = 'kafka',
  JWT_SECRET,
  PORT = '3000',
  CORS_ORIGINS = ''
} = process.env;

if (!DB_USER) {
  console.error('Faltou DB_USER no arquivo .env (copie o .env.example para .env e preencha).');
  process.exit(1);
}
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('Faltou JWT_SECRET (mínimo 32 caracteres) no arquivo .env. Veja as instruções no .env.example.');
  process.exit(1);
}

const PUBLIC  = path.join(__dirname, '..', 'public');    // o site (index, produto, checkout, admin...)
const UPLOADS = path.join(__dirname, '..', 'uploads');   // fotos enviadas pelo painel
fs.mkdirSync(UPLOADS, { recursive: true });

const pool = mysql.createPool({
  host: DB_HOST,
  port: Number(DB_PORT),
  user: DB_USER,
  password: DB_PASSWORD,
  database: DB_NAME,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: 10,
  decimalNumbers: true,
  timezone: 'Z',                // datas dos pedidos ficam em UTC no banco
  ssl: process.env.DB_SSL === 'true' ? {rejectUnauthorized: false } :
  undefined          // DECIMAL volta como número, não como texto
});

/* ---------- utilidades ---------- */
// MySQL devolve JSON já convertido; MariaDB devolve texto. Aceita os dois.
const lerJson = (v) => (typeof v === 'string' ? JSON.parse(v) : v);

const paraProduto = (r) => ({
  id:          r.id,
  nome:        r.nome,
  preco:       Number(r.preco),
  precoAntigo: r.preco_antigo === null ? null : Number(r.preco_antigo),
  descricao:   r.descricao,
  tamanhos:    lerJson(r.tamanhos),
  cores:       lerJson(r.cores),
  fotos:       lerJson(r.fotos),
  categoria:   r.categoria ?? null,
  ativo:       Boolean(r.ativo)
});

// roteia funções async para o tratador de erros
const rota = (fn) => (req, res, next) => fn(req, res, next).catch(next);

/* ---------- estoque por tamanho ---------- */
// devolve { idDoProduto: { M: { quantidade, reservado } } } para os produtos pedidos
async function carregarEstoque(ids) {
  const porProduto = {};
  if (!ids.length) return porProduto;
  const [linhas] = await pool.query(
    'SELECT produto_id, tamanho, quantidade, reservado FROM estoque WHERE produto_id IN (?)', [ids]);
  linhas.forEach((l) => {
    (porProduto[l.produto_id] = porProduto[l.produto_id] || []).push(l);
  });
  Object.keys(porProduto).forEach((id) => { porProduto[id] = E.mapaEstoque(porProduto[id]); });
  return porProduto;
}

// público: só disponibilidade (sem números exatos)
async function comDisponibilidade(linhas) {
  const estoque = await carregarEstoque(linhas.map((r) => r.id));
  return linhas.map((r) => {
    const p    = paraProduto(r);
    const disp = E.disponibilidadePublica(p.tamanhos, estoque[p.id] || {});
    return { ...p, disponibilidade: disp, esgotado: E.produtoEsgotado(disp) };
  });
}

// admin: números exatos dos tamanhos controlados
async function comEstoqueAdmin(linhas) {
  const estoque = await carregarEstoque(linhas.map((r) => r.id));
  return linhas.map((r) => {
    const p     = paraProduto(r);
    const mapa  = estoque[p.id] || {};
    const disp  = E.disponibilidadePublica(p.tamanhos, mapa);
    return { ...p, estoque: E.estoqueAdmin(p.tamanhos, mapa), esgotado: E.produtoEsgotado(disp) };
  });
}

async function emTransacao(fn) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const resultado = await fn(conn);
    await conn.commit();
    return resultado;
  } catch (e) {
    await conn.rollback().catch(() => {});
    throw e;
  } finally {
    conn.release();
  }
}

// grava o estoque de um produto: tira os tamanhos que não existem mais e aplica os números enviados
// (estoque[t] === null → sem controle; undefined → não mexe nos números)
async function gravarEstoque(conn, id, tamanhos, estoque) {
  if (tamanhos.length) await conn.query('DELETE FROM estoque WHERE produto_id = ? AND tamanho NOT IN (?)', [id, tamanhos]);
  else                 await conn.query('DELETE FROM estoque WHERE produto_id = ?', [id]);
  if (!estoque) return;

  for (const t of tamanhos) {
    if (estoque[t] === null) {
      await conn.query('DELETE FROM estoque WHERE produto_id = ? AND tamanho = ?', [id, t]);
    } else {
      await conn.query(
        `INSERT INTO estoque (produto_id, tamanho, quantidade) VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE quantidade = VALUES(quantidade)`,
        [id, t, estoque[t]]
      );
    }
  }
}

// apaga as fotos enviadas pelo painel que não são mais usadas (do disco, se antigas, ou do Cloudinary)
function apagarFotos(lista) {
  lista
    .filter((f) => typeof f === 'string' && f.startsWith('/uploads/'))
    .forEach((f) => fs.unlink(path.join(UPLOADS, path.basename(f)), () => {}));

  fotosNuvem.apagar(lista.filter((f) => typeof f === 'string')).catch((e) => console.error('apagar fotos:', e.message));
}

/* ---------- app ---------- */
const pedidosDb = criarPedidosDb(pool);
const { ErroPedido } = criarPedidosDb;

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback, uniquelocal');      // atrás do proxy do Render: req.ip passa a ser o do cliente (limites por IP)
const origensPermitidas = CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean);
app.use(cors({
  origin: (origem, cb) => cb(null, !origem || origensPermitidas.includes(origem))
}));
app.use(express.json({ limit: '100kb' }));

// fotos enviadas pelo painel
app.use('/uploads', express.static(UPLOADS, {
  index: false,
  maxAge: '7d',
  setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff')
}));

/* ---------- público: produtos ---------- */
app.get('/api/produtos', rota(async (req, res) => {
  const [linhas] = await pool.query('SELECT * FROM produtos WHERE ativo = 1 ORDER BY criado_em DESC, id');
  res.set('Cache-Control', 'no-store');
  res.json(await comDisponibilidade(linhas));
}));

// leve: só o que o carrinho precisa para reconferir o estoque
app.get('/api/disponibilidade', rota(async (req, res) => {
  const [linhas] = await pool.query('SELECT * FROM produtos WHERE ativo = 1');
  const lista = await comDisponibilidade(linhas);
  res.set('Cache-Control', 'no-store');
  res.json(lista.map((p) => ({ id: p.id, disponibilidade: p.disponibilidade, esgotado: p.esgotado })));
}));

/* ---------- público: fazer pedido ---------- */
// limite simples por IP (na memória): no máximo MAX pedidos a cada JANELA
function limitar({ max, janelaMs, mensagem }) {
  const marcas = new Map();                                   // ip → [horários]
  setInterval(() => {
    const corte = Date.now() - janelaMs;
    marcas.forEach((lista, ip) => { if (!lista.some((t) => t > corte)) marcas.delete(ip); });
  }, janelaMs).unref();

  return (req, res, next) => {
    const agora = Date.now();
    const lista = (marcas.get(req.ip) || []).filter((t) => t > agora - janelaMs);
    if (lista.length >= max) return res.status(429).json({ erro: mensagem });
    lista.push(agora);
    marcas.set(req.ip, lista);
    next();
  };
}

const limitarPedidos = limitar({
  max: 15, janelaMs: 10 * 60 * 1000,
  mensagem: 'Muitos pedidos em pouco tempo. Tente de novo em alguns minutos.'
});

// responde erros "esperados" dos pedidos (estoque, status...) com o código certo
const comErroPedido = (fn) => rota(async (req, res) => {
  try {
    await fn(req, res);
  } catch (e) {
    if (e instanceof ErroPedido) return res.status(e.status).json({ erro: e.message, ...e.extra });
    throw e;
  }
});

app.post('/api/pedidos', limitarPedidos, comErroPedido(async (req, res) => {
  const { erros, dados } = P.validarPedidoNovo(req.body);
  if (erros.length) return res.status(400).json({ erro: 'Confira os dados do pedido', detalhes: erros });

  await pedidosDb.expirarReservas().catch((e) => console.error('expirar reservas:', e.message));   // devolve ao estoque o que venceu
  const { repetido, pedido } = await pedidosDb.criar(dados);
  res.status(repetido ? 200 : 201).json(pedido);
}));

/* ---------- login ---------- */
const tentativas = new Map();                         // ip → { n, ate }
const HASH_FALSO = bcrypt.hashSync('nao-existe', 10); // para não revelar se o e-mail existe

function limitarLogin(req, res, next) {
  const t = tentativas.get(req.ip);
  if (t && t.ate <= Date.now()) tentativas.delete(req.ip);
  if (t && t.n >= 5 && t.ate > Date.now()) {
    return res.status(429).json({ erro: 'Muitas tentativas. Tente de novo em alguns minutos.' });
  }
  next();
}

app.post('/api/login', limitarLogin, rota(async (req, res) => {
  const email = String(req.body.email ?? '').trim().toLowerCase();
  const senha = String(req.body.senha ?? '');

  const [linhas] = await pool.query('SELECT id, email, senha_hash FROM admins WHERE email = ?', [email]);
  const admin = linhas[0];
  const ok = await bcrypt.compare(senha, admin ? admin.senha_hash : HASH_FALSO);

  if (!admin || !ok) {
    const t = tentativas.get(req.ip) || { n: 0, ate: 0 };
    tentativas.set(req.ip, { n: t.n + 1, ate: Date.now() + 15 * 60 * 1000 });
    return res.status(401).json({ erro: 'E-mail ou senha incorretos' });
  }

  tentativas.delete(req.ip);
  const token = jwt.sign({ sub: admin.id, email: admin.email }, JWT_SECRET, { expiresIn: '8h' });
  res.json({ token, email: admin.email });
}));

function exigirAdmin(req, res, next) {
  const [tipo, token] = (req.headers.authorization || '').split(' ');
  if (tipo !== 'Bearer' || !token) return res.status(401).json({ erro: 'Faça login' });
  try {
    req.admin = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ erro: 'Sessão expirada. Entre de novo.' });
  }
}

/* ---------- admin: produtos ---------- */
const COLUNAS_ESCRITA = (d) => [
  d.nome, d.preco, d.precoAntigo, d.descricao,
  JSON.stringify(d.tamanhos), JSON.stringify(d.cores), JSON.stringify(d.fotos),
  d.ativo ? 1 : 0, d.categoria
];

app.get('/api/admin/produtos', exigirAdmin, rota(async (req, res) => {
  const [linhas] = await pool.query('SELECT * FROM produtos ORDER BY criado_em DESC, id');
  res.json(await comEstoqueAdmin(linhas));
}));

app.post('/api/admin/produtos', exigirAdmin, rota(async (req, res) => {
  const { erros, dados } = validarProduto(req.body, { criando: true });
  if (erros.length) return res.status(400).json({ erro: 'Confira os dados', detalhes: erros });

  try {
    await emTransacao(async (conn) => {
      await conn.execute(
        `INSERT INTO produtos (nome, preco, preco_antigo, descricao, tamanhos, cores, fotos, ativo, categoria, id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [...COLUNAS_ESCRITA(dados), dados.id]
      );
      await gravarEstoque(conn, dados.id, dados.tamanhos, dados.estoque);
    });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Já existe um produto com esse id' });
    throw e;
  }

  const [linhas] = await pool.query('SELECT * FROM produtos WHERE id = ?', [dados.id]);
  res.status(201).json((await comEstoqueAdmin(linhas))[0]);
}));

app.put('/api/admin/produtos/:id', exigirAdmin, rota(async (req, res) => {
  const [antes] = await pool.query('SELECT fotos FROM produtos WHERE id = ?', [req.params.id]);
  if (!antes.length) return res.status(404).json({ erro: 'Produto não encontrado' });

  const { erros, dados } = validarProduto(req.body, { criando: false });
  if (erros.length) return res.status(400).json({ erro: 'Confira os dados', detalhes: erros });

  await emTransacao(async (conn) => {
    await conn.execute(
      `UPDATE produtos
          SET nome = ?, preco = ?, preco_antigo = ?, descricao = ?, tamanhos = ?, cores = ?, fotos = ?, ativo = ?, categoria = ?
        WHERE id = ?`,
      [...COLUNAS_ESCRITA(dados), req.params.id]
    );
    await gravarEstoque(conn, req.params.id, dados.tamanhos, dados.estoque);
  });

  apagarFotos(lerJson(antes[0].fotos).filter((f) => !dados.fotos.includes(f)));   // fotos removidas na edição

  const [linhas] = await pool.query('SELECT * FROM produtos WHERE id = ?', [req.params.id]);
  res.json((await comEstoqueAdmin(linhas))[0]);
}));

app.delete('/api/admin/produtos/:id', exigirAdmin, rota(async (req, res) => {
  const [antes] = await pool.query('SELECT fotos FROM produtos WHERE id = ?', [req.params.id]);
  if (!antes.length) return res.status(404).json({ erro: 'Produto não encontrado' });

  await emTransacao(async (conn) => {
    await conn.execute('DELETE FROM produtos WHERE id = ?', [req.params.id]);
    await conn.execute('DELETE FROM estoque WHERE produto_id = ?', [req.params.id]);
  });
  apagarFotos(lerJson(antes[0].fotos));
  res.json({ ok: true });
}));

/* ---------- admin: pedidos ---------- */
app.get('/api/admin/pedidos', exigirAdmin, comErroPedido(async (req, res) => {
  const { status, de, ate, q } = req.query;
  if (status && !P.STATUS.includes(String(status))) return res.status(400).json({ erro: 'Status inválido' });

  await pedidosDb.expirarReservas().catch((e) => console.error('expirar reservas:', e.message));
  const pagina = Math.max(1, parseInt(req.query.pagina, 10) || 1);
  res.json(await pedidosDb.listar({
    status: status ? String(status) : '',
    de: de ? String(de) : '', ate: ate ? String(ate) : '', q: q ? String(q).slice(0, 80) : '',
    pagina, limite: 30
  }));
}));

const idPedido = (req) => (/^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0);

app.get('/api/admin/pedidos/:id', exigirAdmin, comErroPedido(async (req, res) => {
  await pedidosDb.expirarReservas().catch((e) => console.error('expirar reservas:', e.message));
  const pedido = await pedidosDb.detalhe(idPedido(req));
  if (!pedido) return res.status(404).json({ erro: 'Pedido não encontrado' });
  res.json(pedido);
}));

app.post('/api/admin/pedidos/:id/pagar', exigirAdmin, comErroPedido(async (req, res) => {
  res.json(await pedidosDb.pagar(idPedido(req)));
}));

app.post('/api/admin/pedidos/:id/cancelar', exigirAdmin, comErroPedido(async (req, res) => {
  res.json(await pedidosDb.cancelar(idPedido(req), { estorno: req.body && req.body.confirmarEstorno === true }));
}));

app.get('/api/admin/faturamento', exigirAdmin, comErroPedido(async (req, res) => {
  const { de, ate } = req.query;
  res.json(await pedidosDb.faturamento({ de: de ? String(de) : '', ate: ate ? String(ate) : '' }));
}));

/* ---------- admin: envio de fotos ---------- */
const EXTENSOES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

// as fotos passam pela memória e vão direto para o Cloudinary (o disco do Render some a cada reinício)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 8 },
  fileFilter: (req, file, cb) => (EXTENSOES[file.mimetype] ? cb(null, true) : cb(new Error('FORMATO')))
});

app.post('/api/admin/upload', exigirAdmin, (req, res, next) => {
  if (!fotosNuvem.configurado()) {
    return res.status(503).json({ erro: 'Envio de fotos não configurado: falta a variável CLOUDINARY_URL no servidor.' });
  }
  next();
}, upload.array('fotos', 8), rota(async (req, res) => {
  if (!req.files || !req.files.length) return res.status(400).json({ erro: 'Nenhuma foto enviada' });
  try {
    res.json({ urls: await fotosNuvem.enviar(req.files) });
  } catch (e) {
    console.error('Cloudinary:', e.message || e);
    res.status(502).json({ erro: 'Não foi possível enviar as fotos agora. Tente de novo.' });
  }
}));

/* ---------- site (pasta public/) ---------- */
// Só o conteúdo de public/ fica aberto na internet. O código (js/), o package.json e o .env não.
app.use(express.static(PUBLIC));

/* ---------- erros ---------- */
app.use('/api', (req, res) => res.status(404).json({ erro: 'Rota não encontrada' }));

app.use((err, req, res, next) => {                                   // eslint-disable-line no-unused-vars
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Cada foto pode ter no máximo 5 MB' : 'Erro no envio das fotos';
    return res.status(400).json({ erro: msg });
  }
  if (err.message === 'FORMATO')              return res.status(400).json({ erro: 'Envie fotos em JPG, PNG ou WebP' });
  if (err.type === 'entity.parse.failed')     return res.status(400).json({ erro: 'JSON inválido' });

  console.error(err);
  res.status(500).json({ erro: 'Erro interno no servidor' });
});

/* ---------- inicia ---------- */
// Bancos criados antes das categorias não têm a coluna: cria sozinha (e ignora se já existir)
async function garantirColunaCategoria() {
  try {
    await pool.query('ALTER TABLE produtos ADD COLUMN categoria VARCHAR(40) NULL');
    console.log('Coluna "categoria" criada na tabela produtos.');
  } catch (e) {
    if (e.code !== 'ER_DUP_FIELDNAME') throw e;
  }
}

// Estoque por tamanho: cria a tabela sozinha. Tamanho sem linha = sem controle (nunca esgota).
async function garantirTabelaEstoque() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS estoque (
      produto_id    VARCHAR(80)  NOT NULL,
      tamanho       VARCHAR(6)   NOT NULL,
      quantidade    INT          NOT NULL DEFAULT 0,
      reservado     INT          NOT NULL DEFAULT 0,
      atualizado_em TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (produto_id, tamanho)
    ) ENGINE=InnoDB`);
}

pool.query('SELECT 1')
  .then(garantirColunaCategoria)
  .then(garantirTabelaEstoque)
  .then(() => pedidosDb.garantirTabelas())
  .then(() => pedidosDb.expirarReservas())
  .then(() => {
    app.listen(Number(PORT), () => {
      console.log(`API da KAFKA rodando em http://localhost:${PORT}`);
    });

    // a cada minuto: pedidos sem pagamento com a reserva vencida (48 h) são cancelados e a peça volta para a loja
    setInterval(() => {
      pedidosDb.expirarReservas().catch((e) => console.error('expirar reservas:', e.message));
    }, 60 * 1000).unref();
  })
  .catch((e) => {
    console.error('Não consegui conectar no MySQL:', e.code || e.message);
    if (e.code === 'ER_ACCESS_DENIED_ERROR') console.error('→ usuário ou senha do MySQL errados (veja DB_USER e DB_PASSWORD no .env).');
    if (e.code === 'ER_BAD_DB_ERROR')        console.error('→ o banco não existe. Rode: mysql -u root -p < schema.sql');
    if (e.code === 'ECONNREFUSED')           console.error('→ o MySQL não está rodando (ou DB_HOST/DB_PORT estão errados).');
    process.exit(1);
  });