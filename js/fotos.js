/* =====================================================
   Fotos dos produtos no Cloudinary (o disco do Render é temporário)

   - Precisa da variável CLOUDINARY_URL (cloudinary://chave:segredo@nome-da-conta) no Render.
   - O link guardado no banco já vem otimizado: formato e qualidade automáticos, no máximo 1400 px de largura.
   - Só aceitamos links da NOSSA conta e da pasta "kafka".
   ===================================================== */
const PASTA     = 'kafka';
const OTIMIZAR  = 'f_auto,q_auto,w_1400,c_limit';

// nome da conta, lido da própria variável (não precisa carregar o SDK)
function nomeDaConta() {
  const m = /^cloudinary:\/\/[^@\s]+@([A-Za-z0-9_-]+)/.exec(process.env.CLOUDINARY_URL || '');
  return m ? m[1] : null;
}

const configurado = () => Boolean(nomeDaConta());

// SDK carregado só quando precisa (o .env já foi lido a essa altura)
let cliente = null;
function sdk() {
  if (!cliente) cliente = require('cloudinary').v2;
  return cliente;
}
function usarClienteDeTeste(falso) { cliente = falso; }   // só para os testes automáticos

/* ---------- links ---------- */
// https://res.cloudinary.com/<conta>/image/upload/[transformações/][v123/]kafka/<nome>.<ext>
function regexFoto() {
  const conta = nomeDaConta();
  if (!conta) return null;
  return new RegExp(`^https://res\\.cloudinary\\.com/${conta}/image/upload/(?:[A-Za-z0-9_,.:-]+/)?(?:v\\d+/)?${PASTA}/[A-Za-z0-9_-]+\\.(?:jpg|jpeg|png|webp|gif|avif)$`);
}

const ehFotoDoCloudinary = (url) => {
  const r = regexFoto();
  return Boolean(r && typeof url === 'string' && url.length <= 300 && r.test(url));
};

// insere a otimização depois de /image/upload/
const otimizar = (url) => url.replace('/image/upload/', `/image/upload/${OTIMIZAR}/`);

// "…/upload/f_auto,q_auto/v123/kafka/abc.jpg" → "kafka/abc"
function idPublico(url) {
  const m = new RegExp(`/image/upload/(?:[^/]+/)*?(?:v\\d+/)?(${PASTA}/[A-Za-z0-9_-]+)\\.[A-Za-z0-9]+$`).exec(url);
  return m ? m[1] : null;
}

/* ---------- enviar / apagar ---------- */
function enviarUma(arquivo) {
  return new Promise((resolve, reject) => {
    const fluxo = sdk().uploader.upload_stream(
      { folder: PASTA, resource_type: 'image', allowed_formats: ['jpg', 'png', 'webp'], unique_filename: true, overwrite: false },
      (erro, resultado) => (erro || !resultado ? reject(erro || new Error('Sem resposta do Cloudinary')) : resolve(resultado))
    );
    fluxo.end(arquivo.buffer);
  });
}

// envia várias fotos; se uma falhar, apaga as que já tinham subido e repassa o erro
async function enviar(arquivos) {
  const resultados = await Promise.allSettled(arquivos.map(enviarUma));
  const subiram = resultados.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const falha = resultados.find((r) => r.status === 'rejected');

  if (falha) {
    await Promise.all(subiram.map((r) => sdk().uploader.destroy(r.public_id).catch(() => {})));
    throw falha.reason;
  }
  return subiram.map((r) => otimizar(r.secure_url));
}

// apaga do Cloudinary as fotos que não são mais usadas (ignora links que não são nossos)
async function apagar(urls) {
  if (!configurado()) return;
  const ids = urls.filter(ehFotoDoCloudinary).map(idPublico).filter(Boolean);
  await Promise.all(ids.map((id) =>
    sdk().uploader.destroy(id, { invalidate: true }).catch((e) => console.error('Cloudinary: não apagou', id, e.message || e))));
}

module.exports = { configurado, nomeDaConta, ehFotoDoCloudinary, otimizar, idPublico, enviar, apagar, usarClienteDeTeste };