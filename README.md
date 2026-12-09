# KAFKA — loja + API + painel (um projeto só)

```
Kafka-api/
├── js/
│   ├── server.js        servidor (API + serve o site)   ← Start Command: node js/server.js
│   ├── criarAdmin.js    cria o admin do painel          ← npm run criar-admin
│   └── validar.js       validação dos produtos
├── public/              ← TUDO que aparece no navegador
│   ├── index.html  produto.html  checkout.html  admin.html
│   ├── css/  (style.css, admin.css)
│   ├── js/   (config.js, produtos.js, carrinho.js, index.js, checkout.js, admin.js)
│   └── img/
├── uploads/             fotos enviadas pelo painel
├── schema.sql           tabelas do banco
├── package.json
└── .env                 (só no seu computador — NÃO vai para o GitHub)
```

## Rodar no computador
```
npm install
npm start            →  http://localhost:3000   (loja)   e   /admin.html  (painel)
```

## Render
- Build Command: `npm install`
- Start Command: `npm run start`
- Variáveis em *Environment*: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL`, `JWT_SECRET`
  (veja `.env.example`).

## Atenção: fotos enviadas pelo painel
O disco do Render é temporário: fotos novas enviadas em produção somem no próximo deploy ou reinício,
a menos que exista um disco persistente (serviço pago) ou um armazenamento externo de imagens.
As fotos que já estão na pasta `uploads/` do repositório continuam existindo.
