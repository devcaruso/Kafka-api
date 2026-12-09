/* =====================================================
   Cria (ou troca a senha de) um administrador do painel.
   Uso:  npm run criar-admin
   ===================================================== */
require('dotenv').config();

const readline = require('readline');
const mysql    = require('mysql2/promise');
const bcrypt   = require('bcryptjs');

const { DB_HOST = 'localhost', DB_PORT = '3306', DB_USER, DB_PASSWORD = '', DB_NAME = 'kafka' } = process.env;

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const perguntar = (texto) => new Promise((resolve) => rl.question(texto, resolve));

(async () => {
  if (!DB_USER) {
    console.error('Faltou DB_USER no arquivo .env');
    process.exit(1);
  }

  const email = (await perguntar('E-mail do admin: ')).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    console.error('E-mail inválido.');
    process.exit(1);
  }

  const senha = await perguntar('Senha (mínimo 8 caracteres): ');
  rl.close();
  if (senha.length < 8) {
    console.error('A senha precisa ter pelo menos 8 caracteres.');
    process.exit(1);
  }

  const hash = await bcrypt.hash(senha, 12);

 const conexao = await mysql.createConnection({
  host: DB_HOST, port: Number(DB_PORT), user: DB_USER, password: DB_PASSWORD, database: DB_NAME,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined
});

  await conexao.execute(
    'INSERT INTO admins (email, senha_hash) VALUES (?, ?) ON DUPLICATE KEY UPDATE senha_hash = VALUES(senha_hash)',
    [email, hash]
  );
  await conexao.end();

  console.log(`Pronto! Admin "${email}" criado (ou senha atualizada).`);
})().catch((e) => {
  console.error('Erro:', e.code || e.message);
  process.exit(1);
});