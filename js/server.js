/* =====================================================
   API da loja KAFKA
   - GET  /api/produtos                  (público)  lista os produtos ativos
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
const crypto  = require('crypto');

const { validarProduto } = require('./validar');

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

// apaga do disco as fotos enviadas pelo painel que não são mais usadas
function apagarFotos(lista) {
  lista
    .filter((f) => typeof f === 'string' && f.startsWith('/uploads/'))
    .forEach((f) => fs.unlink(path.join(UPLOADS, path.basename(f)), () => {}));
}

/* ---------- app ---------- */
const app = express();
app.disable('x-powered-by');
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
  res.json(linhas.map(paraProduto));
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
  res.json(linhas.map(paraProduto));
}));

app.post('/api/admin/produtos', exigirAdmin, rota(async (req, res) => {
  const { erros, dados } = validarProduto(req.body, { criando: true });
  if (erros.length) return res.status(400).json({ erro: 'Confira os dados', detalhes: erros });

  try {
    await pool.execute(
      `INSERT INTO produtos (nome, preco, preco_antigo, descricao, tamanhos, cores, fotos, ativo, categoria, id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [...COLUNAS_ESCRITA(dados), dados.id]
    );
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') return res.status(409).json({ erro: 'Já existe um produto com esse id' });
    throw e;
  }

  const [linhas] = await pool.query('SELECT * FROM produtos WHERE id = ?', [dados.id]);
  res.status(201).json(paraProduto(linhas[0]));
}));

app.put('/api/admin/produtos/:id', exigirAdmin, rota(async (req, res) => {
  const [antes] = await pool.query('SELECT fotos FROM produtos WHERE id = ?', [req.params.id]);
  if (!antes.length) return res.status(404).json({ erro: 'Produto não encontrado' });

  const { erros, dados } = validarProduto(req.body, { criando: false });
  if (erros.length) return res.status(400).json({ erro: 'Confira os dados', detalhes: erros });

  await pool.execute(
    `UPDATE produtos
        SET nome = ?, preco = ?, preco_antigo = ?, descricao = ?, tamanhos = ?, cores = ?, fotos = ?, ativo = ?, categoria = ?
      WHERE id = ?`,
    [...COLUNAS_ESCRITA(dados), req.params.id]
  );

  apagarFotos(lerJson(antes[0].fotos).filter((f) => !dados.fotos.includes(f)));   // fotos removidas na edição

  const [linhas] = await pool.query('SELECT * FROM produtos WHERE id = ?', [req.params.id]);
  res.json(paraProduto(linhas[0]));
}));

app.delete('/api/admin/produtos/:id', exigirAdmin, rota(async (req, res) => {
  const [antes] = await pool.query('SELECT fotos FROM produtos WHERE id = ?', [req.params.id]);
  if (!antes.length) return res.status(404).json({ erro: 'Produto não encontrado' });

  await pool.execute('DELETE FROM produtos WHERE id = ?', [req.params.id]);
  apagarFotos(lerJson(antes[0].fotos));
  res.json({ ok: true });
}));

/* ---------- admin: envio de fotos ---------- */
const EXTENSOES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' };

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + EXTENSOES[file.mimetype])
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 8 },
  fileFilter: (req, file, cb) => (EXTENSOES[file.mimetype] ? cb(null, true) : cb(new Error('FORMATO')))
});

app.post('/api/admin/upload', exigirAdmin, upload.array('fotos', 8), (req, res) => {
  res.json({ urls: req.files.map((f) => '/uploads/' + f.filename) });
});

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

pool.query('SELECT 1')
  .then(garantirColunaCategoria)
  .then(() => {
    app.listen(Number(PORT), () => {
      console.log(`API da KAFKA rodando em http://localhost:${PORT}`);
    });
  })
  .catch((e) => {
    console.error('Não consegui conectar no MySQL:', e.code || e.message);
    if (e.code === 'ER_ACCESS_DENIED_ERROR') console.error('→ usuário ou senha do MySQL errados (veja DB_USER e DB_PASSWORD no .env).');
    if (e.code === 'ER_BAD_DB_ERROR')        console.error('→ o banco não existe. Rode: mysql -u root -p < schema.sql');
    if (e.code === 'ECONNREFUSED')           console.error('→ o MySQL não está rodando (ou DB_HOST/DB_PORT estão errados).');
    process.exit(1);
  });