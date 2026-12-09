-- =====================================================
-- Banco da loja KAFKA
-- Como rodar (no terminal, dentro da pasta kafka-api):
--   mysql -u root -p < schema.sql
-- =====================================================

CREATE DATABASE IF NOT EXISTS kafka
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE kafka;

-- ---------- Produtos ----------
-- tamanhos, cores e fotos ficam em colunas JSON:
--   tamanhos: ["XS","S","M"]
--   cores:    [{"nome":"Preto","hex":"#1c1b20"}]
--   fotos:    ["/uploads/abc123.jpg", "img/foto-antiga.png"]
CREATE TABLE IF NOT EXISTS produtos (
  id            VARCHAR(80)    NOT NULL,
  nome          VARCHAR(160)   NOT NULL,
  preco         DECIMAL(10,2)  NOT NULL,
  preco_antigo  DECIMAL(10,2)  NULL,
  descricao     TEXT           NOT NULL,
  tamanhos      JSON           NOT NULL,
  cores         JSON           NOT NULL,
  fotos         JSON           NOT NULL,
  ativo         TINYINT(1)     NOT NULL DEFAULT 1,
  criado_em     TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP,
  atualizado_em TIMESTAMP      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id)
) ENGINE=InnoDB;

-- ---------- Administradores do painel ----------
-- (a senha é guardada criptografada; crie o admin com: npm run criar-admin)
CREATE TABLE IF NOT EXISTS admins (
  id         INT           NOT NULL AUTO_INCREMENT,
  email      VARCHAR(190)  NOT NULL,
  senha_hash VARCHAR(100)  NOT NULL,
  criado_em  TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_admins_email (email)
) ENGINE=InnoDB;

-- ---------- Os produtos que hoje estão no produtos.js ----------
INSERT IGNORE INTO produtos (id, nome, preco, preco_antigo, descricao, tamanhos, cores, fotos, ativo) VALUES
('camiseta-oversized-preta', 'Camiseta oversized preta', 189.90, NULL,
 'Confeccionada em 100% algodão e com modelagem oversized, nossa camiseta possui gola alta reforçada, ombros caídos e mangas largas.\nO modelo veste tamanho M e tem 1,75 m de altura.\n100% algodão\nFabricado no Brasil',
 '["XS","S","M","L","XL","XXL"]',
 '[{"nome":"Preto","hex":"#1c1b20"}]',
 '["img/camiseta-frente.png","img/camiseta-costas.png"]', 1),

('camiseta-boxy-preta', 'Camiseta boxy preta', 159.90, 219.90,
 'Corte boxy, mais curto e quadrado, em malha pesada de 240 g/m².\nO modelo veste tamanho M e tem 1,78 m de altura.\n100% algodão\nFabricado no Brasil',
 '["S","M","L","XL"]',
 '[{"nome":"Preto","hex":"#1c1b20"}]',
 '["img/camiseta-costas.png","img/camiseta-frente.png"]', 1),

('moletom-canguru-preto', 'Moletom canguru preto', 399.90, NULL,
 'Moletom canguru em felpa pesada, com capuz duplo, bolso frontal e punhos canelados.\nO modelo veste tamanho L e tem 1,80 m de altura.\n80% algodão, 20% poliéster\nFabricado no Brasil',
 '["M","L","XL","XXL"]',
 '[{"nome":"Preto","hex":"#1c1b20"},{"nome":"Cinza","hex":"#8a8a8a"}]',
 '["img/camiseta-frente.png"]', 1),

('jaqueta-puffer-marrom', 'Jaqueta puffer reversível marrom', 1299.00, 1599.00,
 'Confeccionada em 100% nylon e com modelagem regular, possui fechamento em zíper, barras caneladas e dois bolsos com zíper na parte frontal.\nReversível, para um visual liso.\n100% nylon\nFabricado na China',
 '["XS","S","M","L","XL","XXL"]',
 '[{"nome":"Marrom","hex":"#5a3a2e"}]',
 '["img/camiseta-costas.png","img/camiseta-frente.png"]', 1);