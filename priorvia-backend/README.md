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
farklı köken sayılır). Arayüz API adresi olarak `http://localhost:4000/api` kullanır (`api.js`);
canlı güncelleme için Socket.IO istemcisini de backend'den (`/socket.io/socket.io.js`) yükler.

## Test ve kod kalitesi

```bash
npm test             # birim testleri
npm run test:cov     # birim testleri + kapsam raporu
npm run test:e2e     # uçtan uca testler
npm run test:e2e:cov # uçtan uca testler + kapsam raporu (coverage/e2e)
npm run test:ui      # arayüz testleri (jsdom + gerçek API, ayrı test sunucusu)
npm run format       # prettier ile biçimlendirme
npm run lint         # eslint (--fix ile çalışır, dosyaları düzeltir)
npx eslint "{src,test}/**/*.ts"   # yalnızca kontrol, dosya değiştirmez
```

Testler geliştirme ortamına dokunmaz (`test/test-safety.ts`):

- **E2E** testleri `prisma/test-e2e.db` kullanır; bu dosya her çalıştırmada migration'larla
  sıfırdan oluşturulur. Sunucu sabit bir porta açılmaz: yalnızca `127.0.0.1` üzerinde rastgele
  boş bir porta açılır (`listenLocal`, `test/e2e-helpers.ts`).
- **Arayüz** testleri (`test/ui/*.test.mjs`) `npm run test:ui` ile çalışır: çalıştırıcı
  `prisma/test-ui.db`'yi sıfırlar, derlenmiş backend'i **4100** portunda (`UI_TEST_PORT`) başlatır,
  arayüz sayfalarını jsdom'da bu sunucuya karşı çalıştırır ve sonunda sunucuyu kapatır.
  Tek dosya için: `npm run test:ui -- tasks`.
- Veritabanı `dev.db`'yi (veya `.env`'deki veritabanını) gösteriyorsa ya da `prisma/test-*.db`
  değilse, test portu doluysa (ör. geliştirme sunucusu açıksa) veya 4000 seçilmişse testler hiç
  başlamaz ve nedenini yazar. Port kontrolü hem `127.0.0.1` hem `::` üzerinde yapılır. Arayüz test dosyaları doğrudan `node` ile çalıştırılamaz.

## Proje yapısı

```
src/
├── main.ts                 # Uygulama girişi: .env yükleme ve sunucuyu başlatma
├── app.setup.ts            # Ortak yapılandırma: ValidationPipe, CORS, /api öneki
├── app.module.ts           # Kök modül
├── app.controller.ts       # GET /api/health
├── config/                 # Ortam değişkeni okuyan yardımcılar (JWT, CORS)
├── common/
│   ├── domain.constants.ts # Görev durumu, öncelik ve ekip rolü sabitleri
│   └── public-user.select.ts # Yanıtlarda dışarı verilen kullanıcı alanları (id, name, email)
├── prisma/                 # PrismaService (veri erişimi)
├── auth/                   # Kayıt, giriş, JWT stratejisi, guard, @CurrentUser()
├── membership/             # Ekip üyeliği ve rol tabanlı yetkilendirme (MembershipService)
├── teams/                  # Ekip oluşturma, üye davet etme / çıkarma / rol değiştirme
├── projects/               # Proje CRUD, proje üyeleri, dışa aktarma (CSV/JSON)
├── tasks/                  # Görev CRUD, arşiv ve PM onayı + gerçek zamanlı olay yayını
├── stats/                  # Proje/ekip istatistikleri ve aktivite akışı
├── notifications/          # Kişisel bildirimler ve teslim tarihi hatırlatıcısı (@nestjs/schedule)
├── users/                  # Kendi hesabım: profil, şifre, hesap silme (/users/me)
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
- **Bildirim türü:** `TASK_ASSIGNED`, `TASK_DUE_SOON`, `APPROVAL_REQUESTED`, `APPROVAL_APPROVED`, `APPROVAL_REJECTED`

## Veri modeli

```mermaid
erDiagram
  User ||--o{ TeamMember : "üyelik"
  Team ||--o{ TeamMember : "üyeler (rol: PM/MEMBER/VIEWER)"
  Team ||--o{ Project : "projeler"
  Project ||--o{ ProjectMember : "proje üyeleri"
  User ||--o{ ProjectMember : ""
  Project ||--o{ Task : "görevler"
  User |o--o{ Task : "atanan (assignee)"
  User |o--o{ Task : "oluşturan (creator)"
  Team ||--o{ ActivityLog : "aktivite akışı"
  User |o--o{ ActivityLog : "yapan"
  User |o--o{ ActivityLog : "ilgili kişi (subject)"
  User ||--o{ Notification : "bildirimler"
  Task |o--o{ Notification : "ilgili görev"
  User |o--o{ Notification : "doğuran kişi (actor)"
  User |o--o{ Task : "arşiv onayı isteyen"
```

| Model           | Açıklama                                                                                                                                                                                         |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `User`          | Kullanıcı; şifre bcrypt hash'i olarak saklanır.                                                                                                                                                  |
| `Team`          | Ekip. Yetkilendirmenin temel birimi.                                                                                                                                                             |
| `TeamMember`    | Kullanıcının ekipteki rolü (`PM`, `MEMBER`, `VIEWER`) ve katılım tarihi (`joinedAt`).                                                                                                            |
| `Project`       | Ekibe ait proje: ad, açıklama, renk, bitiş tarihi, bütçe.                                                                                                                                        |
| `ProjectMember` | Projede çalışan kişiler (ekibin alt kümesi). Görev atama bunlarla sınırlıdır; erişimi belirlemez.                                                                                                |
| `Task`          | Görev: durum (`TODO`/`IN_PROGRESS`/`DONE`), öncelik (`HIGH`/`MEDIUM`/`LOW`), bitiş tarihi, atanan kişi; arşiv tarihi (`archivedAt`) ve bekleyen arşiv onayı (`approvalRequested`, isteyen kişi). |
| `ActivityLog`   | Ekip aktivite akışı kayıtları: yapan (`userId`) ve metninde adı geçen kişi (`subjectUserId`, ör. davet edilen).                                                                                  |
| `Notification`  | Kullanıcıya özel bildirim (görev atandı, teslim tarihi yaklaşıyor, arşiv onayı istendi/onaylandı/reddedildi); okundu bilgisi, tekrar anahtarı ve bildirimi doğuran kişi (`actorId`).             |

## API uç noktaları

`/health`, `/auth/register` ve `/auth/login` dışındaki tüm uç noktalar
`Authorization: Bearer <token>` başlığı ister. Token'lar 1 saat geçerlidir; şifreler bcrypt ile
saklanır ve hiçbir yanıtta şifre alanı yer almaz (kullanıcılar yalnızca `id`, `name`, `email` ile döner).

**Yetki** sütunu, ilgili ekipte gereken rolü gösterir. Ekip üyesi olmayan kullanıcı `403 Forbidden`,
olmayan kayıt `404 Not Found` alır.

| Yöntem | Yol                                  | Açıklama                                                                                         | Yetki        |
| ------ | ------------------------------------ | ------------------------------------------------------------------------------------------------ | ------------ |
| GET    | `/api/health`                        | Sağlık kontrolü                                                                                  | Herkes       |
| POST   | `/api/auth/register`                 | Kayıt (`name`, `email`, `password`)                                                              | Herkes       |
| POST   | `/api/auth/login`                    | Giriş (`email`, `password`)                                                                      | Herkes       |
| POST   | `/api/teams`                         | Ekip oluştur (`name`); kuran PM olur                                                             | Giriş yapmış |
| GET    | `/api/teams/my`                      | Kullanıcının ekipleri                                                                            | Giriş yapmış |
| POST   | `/api/teams/:id/invite`              | Üye davet et (`email`, `role?`; varsayılan MEMBER)                                               | PM           |
| PATCH  | `/api/teams/:id/members/:userId`     | Rol değiştir (`role`: PM/MEMBER/VIEWER)                                                          | PM           |
| DELETE | `/api/teams/:teamId/members/:userId` | Üyeyi ekipten çıkar                                                                              | PM           |
| POST   | `/api/projects`                      | Proje oluştur (`name`, `teamId`, `description?`, `color?`, `deadline?`, `budget?`, `memberIds?`) | PM, MEMBER   |
| GET    | `/api/projects/team/:teamId`         | Ekibin projeleri                                                                                 | Üye          |
| GET    | `/api/projects/:id`                  | Proje ve görevleri                                                                               | Üye          |
| PATCH  | `/api/projects/:id`                  | Projeyi güncelle (`name`, `description`, `color`, `deadline`, `budget`, `memberIds`)             | PM, MEMBER   |
| GET    | `/api/projects/:id/members`          | Proje üyeleri ve ekip rolleri                                                                    | Üye          |
| GET    | `/api/projects/:id/export`           | Projeyi görevleriyle (arşivdekiler dahil) indir: `?format=csv` (varsayılan) veya `json`          | Üye          |
| DELETE | `/api/projects/:id`                  | Projeyi sil                                                                                      | PM           |
| POST   | `/api/tasks`                         | Görev oluştur                                                                                    | PM, MEMBER   |
| GET    | `/api/tasks/project/:projectId`      | Projenin arşivlenmemiş görevleri                                                                 | Üye          |
| PATCH  | `/api/tasks/:id`                     | Görevi güncelle                                                                                  | PM, MEMBER   |
| DELETE | `/api/tasks/:id`                     | Görevi sil (arşivdeki görevi kalıcı olarak silmek yalnızca PM)                                   | PM, MEMBER   |
| POST   | `/api/tasks/:id/approval-request`    | Tamamlanan görev için arşiv onayı iste                                                           | PM, MEMBER   |
| POST   | `/api/tasks/:id/approve`             | Onayla: tamamlanan görevi arşive al (bekleyen istek olmadan da)                                  | PM           |
| POST   | `/api/tasks/:id/reject`              | Bekleyen arşiv isteğini reddet                                                                   | PM           |
| POST   | `/api/tasks/:id/restore`             | Görevi arşivden geri yükle                                                                       | PM           |
| GET    | `/api/tasks/archive/team/:teamId`    | Ekibin arşivlenmiş görevleri (proje bilgisiyle, yeniden eskiye)                                  | Üye          |
| GET    | `/api/stats/project/:projectId`      | Proje istatistikleri                                                                             | Üye          |
| GET    | `/api/stats/team/:teamId`            | Ekip istatistikleri (toplam, durumlara göre sayılar, tamamlanma oranı, proje ve üye sayısı)      | Üye          |
| GET    | `/api/stats/team/:teamId/activity`   | Ekip aktivite akışı (`?limit=1–100`, varsayılan 20)                                              | Üye          |
| GET    | `/api/notifications`                 | Kendi bildirimlerim, yeniden eskiye en çok 100 (`?unread=true`: yalnızca okunmamış)              | Giriş yapmış |
| PATCH  | `/api/notifications/:id/read`        | Bildirimi okundu işaretle                                                                        | Sahibi       |
| PATCH  | `/api/notifications/read-all`        | Tüm bildirimleri okundu yap (`{ count }`)                                                        | Giriş yapmış |
| DELETE | `/api/notifications/:id`             | Bildirimi sil                                                                                    | Sahibi       |
| GET    | `/api/users/me`                      | Kendi profilim (`id`, `name`, `email`, `createdAt`)                                              | Giriş yapmış |
| PATCH  | `/api/users/me`                      | Adımı değiştir (`{ name }`)                                                                      | Giriş yapmış |
| PATCH  | `/api/users/me/password`             | Şifre değiştir (`{ currentPassword, newPassword }`)                                              | Giriş yapmış |
| DELETE | `/api/users/me`                      | Hesabımı kalıcı olarak sil (`{ password }`)                                                      | Giriş yapmış |

Ek kurallar:

- Ekibin son PM'i çıkarılamaz ve rolü düşürülemez (`409 Conflict`).
- Proje üyeleri (`memberIds`) ekibin üyelerinden seçilir; projeyi oluşturan kişi otomatik olarak üye olur.
  Erişim ekip bazlıdır: ekibin her üyesi ekibin tüm projelerini görür.
- Görev (`assigneeId`) yalnızca o projenin üyelerinden birine atanabilir; aksi hâlde `400 Bad Request`.
  Projeden veya ekipten çıkarılan kişinin görev atamaları boşaltılır.
- `PATCH /projects/:id`: gönderilmeyen alan değişmez; `null` gönderilen `description` ve `deadline`
  silinir, `color` `blue`'ya, `budget` `0`'a döner. `name` silinemez.
- `PATCH /tasks/:id`: gönderilmeyen alan değişmez; `null` gönderilen `description`, `dueDate` ve
  `assigneeId` silinir. `title`, `status` ve `priority` silinemez (`400`).
- Bildirimler: görev birine atanınca (kendine atama hariç) ve teslim zamanına (`dueDate`) 24 saatten
  az kalınca (tamamlanmamış, atanmış görevler; `@nestjs/schedule` ile 10 dakikada bir kontrol) oluşur.
  Aynı hatırlatma ikinci kez oluşmaz (görev + atanan kişi + teslim tarihi anahtarı). Başkasının
  bildirimi için `404` döner.
- Hesap (`/users/me`): şifre hataları `400` döner (`401` değil; ön yüz 401'de oturumu kapatır). Yeni
  şifre en az 6 karakter ve eskisinden farklı olmalı. Ad değişince ekip arkadaşlarına `member:updated`
  gider. Hesap silme şifre onayı ister; kullanıcı, başka üyeleri olan bir ekibin tek PM'iyse `409`
  (önce PM rolünü devretmeli). Tek üyesi olduğu ekipler projeleriyle silinir; diğer ekiplerde atandığı
  görevler atanmamış olur, oluşturduğu görevler ve aktivite kayıtları kalır (kullanıcı alanı boşalır).
  Ekiplere `member:removed`, etkilenen görevler için `task:updated` gider; açık socket bağlantıları
  kapatılır ve eski token `401` alır.
- KVKK: hesap silinince aktivite kayıtlarında kişinin adı `Silinmiş kullanıcı` olur — kişiye bağlı
  kayıtlarda (`subjectUserId`: davet, rol değişikliği, ekipten çıkarma) ad kalıptaki yerinden
  değiştirilir (kişi adını sonradan değiştirmiş olsa da). Bu alandan önce yazılmış eski kayıtlar aynı
  kalıplarla tam eşleşmeyle bulunur; aynı adda başka bir kullanıcı varsa yalnızca kişinin üyesi olup
  o adda başka üyesi olmayan ekiplerdeki kayıtlar değiştirilir. Kişinin yaptığı işlemlerde yapan
  alanı boşalır (arayüz `Silinmiş kullanıcı` gösterir). Görev/proje başlıkları gibi kullanıcıların
  yazdığı metinlere dokunulmaz.
- KVKK, bildirimler: başka kullanıcıların bildirimlerinde de kişinin adı `Silinmiş kullanıcı` olur
  (ör. `Silinmiş kullanıcı size "Rapor" görevini atadı.`). Kişiye bağlı bildirimler (`actorId`) ve
  bu alandan önceki eski bildirimler aynı kurallarla işlenir; eski bildirimlerde aynı adda başka bir
  kullanıcı varsa yalnızca kişiyle ekip paylaşan ve o adlı diğer kişiyle hiç ekip paylaşmayan
  alıcılarınkiler değiştirilir. Kişi adı geçen metin kalıpları `ACTIVITY_TEXT` ve
  `NOTIFICATION_TEXT`'te (`src/common/domain.constants.ts`), anonimleştirme `src/users/anonymize.ts`'tedir.
- Dışa aktarma: CSV, Excel'in Türkçe karakterleri doğru açması için UTF-8 BOM ile başlar; alan
  ayırıcı `;` (Türkçe Excel'de virgül ondalık ayırıcıdır), satır sonu CRLF. `=`, `+`, `-`, `@` ile
  başlayan hücrelerin başına `'` eklenir (CSV/formül enjeksiyonu). Dosya adı
  `Content-Disposition` ile gelir (ör. `odev-plani-2026-12-05.csv`); CORS bu başlığı açar.
- Arşiv ve onay: yalnızca `DONE` görev için onay istenebilir veya görev arşivlenebilir (`400`); aynı
  görev için ikinci istek, bekleyen istek yokken reddetme, arşivdeki görevi yeniden arşivleme ve
  arşivde olmayanı geri yükleme `409` döner. İstek ekibin PM'lerine, karar isteyen kişiye bildirilir.
  `DONE` dışına taşınan görevin bekleyen isteği düşer. Arşivdeki görev düzenlenemez (`400`; önce geri
  yüklenmeli). Arşivlenen görevler Kanban listesinde, istatistiklerde, proje özetlerinde ve teslim
  tarihi hatırlatmalarında sayılmaz. Her değişiklik `task:updated` (`archivedAt` dahil) ile yayınlanır.
- `VIEWER` okuyabilir ama görev ve proje oluşturamaz, görev güncelleyemez veya silemez.

## WebSocket

Bağlanırken JWT, handshake içinde gönderilmelidir; eksik veya geçersiz token'la bağlantı
reddedilir ve istemci `connect_error` alır. Bağlantı, kullanıcının üye olduğu her ekibin
`team:<id>` odasına otomatik katılır: proje ve ekip üyeliği olayları bu odaya, görev olayları
ise `join:project` ile katılınan `project:<id>` odasına yayınlanır. Ekibe davet edilen kullanıcının
açık bağlantıları ekip odasına alınır, ekipten çıkarılanınki odadan çıkarılır.

```js
const socket = io('http://localhost:4000', { auth: { token } });
socket.emit('join:project', projectId);
socket.on('joined', ({ projectId }) => {}); // odaya katıldı
socket.on('join:error', ({ projectId, message }) => {}); // projenin ekibine üye değil
socket.on('task:created', (task) => {}); // ayrıca task:updated (arşivleme/onay dahil, archivedAt ile), task:deleted
socket.on('project:created', (project) => {}); // ayrıca project:updated, project:deleted ({ id, teamId })
socket.on('member:added', ({ teamId, member }) => {}); // ayrıca member:removed ({ teamId, userId }), member:updated ({ teamId, userId, role })
socket.on('membership:added', ({ teamId }) => {}); // bir ekibe davet edildiniz
socket.on('notification:new', (notification) => {}); // yalnızca size: kişisel "user:<id>" odası
socket.on('membership:changed', ({ teamId, role }) => {}); // rol değişti: ekibin odalarından çıkarıldınız, yeniden katılın
socket.on('membership:removed', ({ teamId }) => {}); // ekipten çıkarıldınız
socket.on('auth:expired', () => {}); // token süresi doldu; sunucu bağlantıyı kapatır
// Hesap silinince sunucu kullanıcının tüm bağlantılarını kapatır.
```
