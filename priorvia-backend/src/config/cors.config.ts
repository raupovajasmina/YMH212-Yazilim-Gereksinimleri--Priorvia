/**
 * Arayüzün açıldığı adres (CORS için izin verilen köken).
 * HTTP ve WebSocket katmanı aynı değeri kullanır; tanımlı değilse
 * '*' yerine yerel geliştirme adresine düşer.
 */
export function getFrontendUrl(): string {
  return process.env.FRONTEND_URL || 'http://localhost:3000';
}
