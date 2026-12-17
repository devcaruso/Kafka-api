
/* =====================================================
   Endereço da API.
   O site agora é servido pelo próprio servidor (pasta public/),
   então este endereço é o mesmo do site.
   ===================================================== */
const API_URL = 'https://kafka-api-10xl.onrender.com';

/* =====================================================
   CATEGORIAS DA LOJA — o único lugar para editar a lista.
   Ela alimenta o menu lateral, o filtro da loja e o seletor do painel admin.
     id   → minúsculas, sem acento nem espaço (vai no endereço: ?categoria=camisas)
     nome → como aparece para o cliente
   Para criar uma categoria nova, copie uma linha. "Todos" não precisa estar aqui.
   ===================================================== */
const CATEGORIAS = [
  { id: 'camisas', nome: 'Camisas' },
  { id: 'chapeus', nome: 'Chapéus' },
  { id: 'calcas',  nome: 'Calças'  },
  { id: 'shorts',  nome: 'Shorts'  }
];

const nomeCategoria = (id) => (CATEGORIAS.find((c) => c.id === id) || {}).nome || '';
