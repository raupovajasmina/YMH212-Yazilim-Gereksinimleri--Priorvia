/** JWT erişim belirtecinin geçerlilik süresi. */
export const JWT_EXPIRES_IN = '1h';

/**
 * JWT imzalama anahtarını ortam değişkeninden okur.
 * Tanımlı değilse uygulamanın güvensiz bir varsayılanla açılmasını
 * engellemek için anlaşılır bir hata fırlatır.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim() === '') {
    throw new Error(
      'JWT_SECRET ortam değişkeni tanımlı değil. priorvia-backend/.env dosyasına ' +
        'uzun ve rastgele bir JWT_SECRET değeri ekleyin (bkz. .env.example).',
    );
  }
  return secret;
}
