# Priorvia Backend

Priorvia, öğrenci ekipleri için bir görev yönetim platformudur. Bu klasör, platformun
REST API'sini ve gerçek zamanlı (WebSocket) bildirimlerini sağlayan backend'dir.

**Teknolojiler:** NestJS 11 · Prisma 5 · SQLite · Socket.IO · JWT (Passport) · bcrypt

## Gereksinimler

- Node.js 20 veya üzeri ve npm
- (İsteğe bağlı) Arayüzü sunmak için VS Code Live Server ya da benzeri bir statik sunucu

## Kurulum

Komutlar `priorvia-backend/` klasöründe çalıştırılır.

```bash
# 1. Bağımlılıkları kurun
npm install

# 2. Ortam değişkenlerini hazırlayın ve JWT_SECRET'i doldurun
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # çıktıyı JWT_SECRET'e yapıştırın

# 3. Veritabanını oluşturun / migration'ları uygulayın (Prisma Client da üretilir)
npx prisma migrate dev
```

`prisma/dev.db` git'te tutulmaz; her geliştirici 3. adımla kendi yerel veritabanını oluşturur.

### Ortam değişkenleri

| Değişken       | Zorunlu | Örnek                   | Açıklama                                                                    |
| -------------- | ------- | ----------------------- | --------------------------------------------------------------------------- |
| `JWT_SECRET`   | Evet    | 96 karakterlik rastgele | JWT imzalama anahtarı. Tanımlı değilse uygulama açılmaz.                    |
| `PORT`         | Hayır   | `4000`                  | Backend portu (varsayılan 4000).                                            |
| `FRONTEND_URL` | Hayır   | `http://127.0.0.1:5500` | Arayüzün açıldığı adres; HTTP ve WebSocket CORS'u yalnızca buna izin verir. |
| `DATABASE_URL` | Evet    | `"file:./dev.db"`       | SQLite dosyası; göreli yol `prisma/` klasörüne göredir.                     |

`.env` dosyası asla commit edilmemelidir (`.gitignore`'da tanımlıdır).

## Çalıştırma

```bash
npm run start:dev    # geliştirme (dosya değişince yeniden başlar)
npm run start        # tek seferlik çalıştırma
npm run build && npm run start:prod   # derlenmiş sürüm (dist/)
```

API adresi: `http://localhost:4000/api`. Çalıştığını doğrulamak için:

```bash
curl http://localhost:4000/api/health    # {"status":"ok"}
```

Arayüz için `YMH212-Yazilim-Gereksinimleri--Priorvia/homePage.html` dosyasını Live Server ile
açın. Açılan adres `.env`'deki `FRONTEND_URL` ile aynı olmalıdır (`localhost` ve `127.0.0.1`
farklı köken sayılır). Arayüzdeki `dashboard.js` API adresi olarak `http://localhost:4000/api`
kullanır.

## Test ve kod kalitesi

```bash
npm test             # birim testleri
npm run test:e2e     # uçtan uca testler
npm run format       # prettier ile biçimlendirme
npm run lint         # eslint (--fix ile çalışır, dosyaları düzeltir)
npx eslint "{src,test}/**/*.ts"   # yalnızca kontrol, dosya değiştirmez
```

## Proje yapısı

```
src/
├── main.ts                 # Uygulama girişi: .env yükleme, ValidationPipe, CORS, /api öneki
├── app.module.ts           # Kök modül
├── app.controller.ts       # GET /api/health
├── config/                 # Ortam değişkeni okuyan yardımcılar (JWT, CORS)
├── common/
│   └── domain.constants.ts # Görev durumu, öncelik ve ekip rolü sabitleri
├── prisma/                 # PrismaService (veri erişimi)
├── auth/                   # Kayıt, giriş, JWT stratejisi ve guard
├── teams/                  # Ekip oluşturma, üye davet etme / çıkarma
├── projects/               # Proje CRUD
├── tasks/                  # Görev CRUD + gerçek zamanlı olay yayını
├── stats/                  # Proje/ekip istatistikleri ve aktivite akışı
└── events/                 # Socket.IO gateway
prisma/
├── schema.prisma           # Veri modeli
└── migrations/             # Veritabanı migration'ları
```

## Alan sabitleri

`src/common/domain.constants.ts` dosyasında tek kaynak olarak tanımlıdır; DTO'lar
bu değerler dışındaki girdileri `400 Bad Request` ile reddeder.

- **Görev durumu:** `TODO`, `IN_PROGRESS`, `DONE`
- **Öncelik:** `HIGH`, `MEDIUM`, `LOW`
- **Ekip rolü:** `PM` (Proje Yöneticisi), `MEMBER` (Ekip Üyesi), `VIEWER` (Görüntüleyici). Ekibi kuran kullanıcı `PM` olur.

## API uç noktaları

`/health`, `/auth/register` ve `/auth/login` dışındaki tüm uç noktalar
`Authorization: Bearer <token>` başlığı ister. Token'lar 1 saat geçerlidir; şifreler bcrypt ile saklanır.

| Yöntem | Yol                                  | Açıklama                                         |
| ------ | ------------------------------------ | ------------------------------------------------ |
| GET    | `/api/health`                        | Sağlık kontrolü                                  |
| POST   | `/api/auth/register`                 | Kayıt (`name`, `email`, `password`)              |
| POST   | `/api/auth/login`                    | Giriş (`email`, `password`)                      |
| POST   | `/api/teams`                         | Ekip oluştur (`name`)                            |
| GET    | `/api/teams/my`                      | Kullanıcının ekipleri                            |
| POST   | `/api/teams/:id/invite`              | Üye davet et (`email`)                           |
| DELETE | `/api/teams/:teamId/members/:userId` | Üyeyi ekipten çıkar                              |
| POST   | `/api/projects`                      | Proje oluştur (`name`, `teamId`, `description?`) |
| GET    | `/api/projects/team/:teamId`         | Ekibin projeleri                                 |
| GET    | `/api/projects/:id`                  | Proje ve görevleri                               |
| DELETE | `/api/projects/:id`                  | Projeyi sil                                      |
| POST   | `/api/tasks`                         | Görev oluştur                                    |
| GET    | `/api/tasks/project/:projectId`      | Projenin görevleri                               |
| PATCH  | `/api/tasks/:id`                     | Görevi güncelle                                  |
| DELETE | `/api/tasks/:id`                     | Görevi sil                                       |
| GET    | `/api/stats/project/:projectId`      | Proje istatistikleri                             |
| GET    | `/api/stats/team/:teamId`            | Ekip istatistikleri                              |
| GET    | `/api/stats/team/:teamId/activity`   | Ekip aktivite akışı (`?limit=20`)                |

**WebSocket:** İstemci `join:project` olayıyla `projectId` gönderip proje odasına katılır;
`task:created`, `task:updated` ve `task:deleted` olaylarını alır.
