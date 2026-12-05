// Hesap: Ayarlar'da ad, şifre değiştirme ve hesap silme backend'e bağlı.
import { loadPage, until, API, reporter } from './page.mjs';

const { check, finish } = reporter();
async function api(method, path, user, body) {
  const r = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}
async function register(name) {
  const { body } = await api('POST', '/auth/register', null, {
    name,
    email: `${name.replace(/\s+/g, '').toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`,
    password: 'secret123',
  });
  return { ...body.user, token: body.token };
}
const open = (u, teamId) =>
  loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
    storage: {
      token: u.token,
      priorvia_user: JSON.stringify({ id: u.id, name: u.name, email: u.email }),
      ...(teamId ? { priorvia_team_id: teamId } : {}),
    },
  });
const val = (d, id) => d.getElementById(id);
const txt = (d, id) => d.getElementById(id).textContent;

const pm = await register('Hesap Yonetici');
const mate = await register('Hesap Arkadas');
const team = (await api('POST', '/teams', pm, { name: 'Hesap Ekibi' })).body;
await api('POST', `/teams/${team.id}/invite`, pm, { email: mate.email });

// Ad başka yerde değişmiş: açılışta GET /users/me ile oturum özeti tazelenir
await api('PATCH', '/users/me', pm, { name: 'Sunucudaki Ad' });
const P = await open(pm, team.id);
const d = P.w.document;
await until(
  () =>
    P.w.getSessionUser().name === 'Sunucudaki Ad' &&
    d.body.dataset.role === 'pm',
);
check(
  'açılışta ad sunucudan tazelendi (kenar çubuğu)',
  txt(d, 'sidebarName') === 'Sunucudaki Ad',
);

// Ayarlar: e-posta salt okunur, rol aktif ekipteki rol
P.w.renderSettings();
check(
  'Ayarlar: e-posta salt okunur ve sunucudaki adres',
  val(d, 'sttEmail').readOnly && val(d, 'sttEmail').value === pm.email,
);
check(
  'Ayarlar: rol kilitli ve aktif ekipteki rol (PM)',
  val(d, 'sttRoleSelect').disabled && val(d, 'sttRoleSelect').value === 'pm',
);

// Ad kaydı → sunucu
val(d, 'sttName').value = 'Ayarlar Adi';
val(d, 'sttPhone').value = '0555';
await P.w.sttSaveProfile();
check(
  'Ayarlar: ad sunucuya kaydedildi',
  (await api('GET', '/users/me', pm)).body.name === 'Ayarlar Adi' &&
    txt(d, 'sidebarName') === 'Ayarlar Adi',
);
// boş ad gönderilmez
val(d, 'sttName').value = '   ';
await P.w.sttSaveProfile();
check(
  'boş ad: sunucuya gitmedi, uyarı gösterildi',
  P.w.__alerts.includes('Ad Soyad zorunludur.') &&
    (await api('GET', '/users/me', pm)).body.name === 'Ayarlar Adi',
);

// Şifre: yanlış mevcut şifre → hata mesajı, oturum açık kalır (401 değil)
val(d, 'sttOldPw').value = 'yanlis1';
val(d, 'sttNewPw').value = 'yenisifre';
val(d, 'sttNewPw2').value = 'yenisifre';
await P.w.sttChangePassword();
check(
  'şifre: yanlış mevcut şifre mesajı, oturum açık',
  txt(d, 'sttPwError') === 'Mevcut şifre hatalı.' &&
    P.w.getToken() === pm.token &&
    P.navigations.length === 0,
  txt(d, 'sttPwError'),
);
val(d, 'sttNewPw2').value = 'farkli99';
await P.w.sttChangePassword();
check(
  'şifre: tekrar eşleşmezse istemci uyarısı',
  txt(d, 'sttPwError') === 'Yeni şifreler eşleşmiyor.',
);
val(d, 'sttOldPw').value = 'secret123';
val(d, 'sttNewPw').value = 'yenisifre';
val(d, 'sttNewPw2').value = 'yenisifre';
await P.w.sttChangePassword();
const relogin = await api('POST', '/auth/login', null, {
  email: pm.email,
  password: 'yenisifre',
});
check(
  'şifre: değişti, alanlar temizlendi',
  relogin.status === 201 &&
    val(d, 'sttOldPw').value === '' &&
    txt(d, 'sttPwError') === '',
);

// Hesap silme: tek PM → 409 mesajı, hesap kalır
val(d, 'sttDeletePw').value = 'yenisifre';
await P.w.sttDeleteAccount();
check(
  'silme: tek PM uyarısı gösterildi, hesap duruyor',
  txt(d, 'sttDeleteError').includes('"Hesap Ekibi" ekibinin tek PM\'isiniz') &&
    (await api('GET', '/users/me', pm)).status === 200 &&
    P.navigations.length === 0,
  txt(d, 'sttDeleteError'),
);
// yanlış şifre → mesaj, alan temizlenir
val(d, 'sttDeletePw').value = 'yanlis';
await P.w.sttDeleteAccount();
check(
  'silme: yanlış şifre mesajı',
  txt(d, 'sttDeleteError') === 'Şifre hatalı; hesap silinmedi.' &&
    val(d, 'sttDeletePw').value === '',
);

// Arkadaş (MEMBER) hesabını siler → oturum kapanır, giriş sayfasına döner
const M = await open(mate, team.id);
const md = M.w.document;
await until(() => md.body.dataset.role === 'member');
M.w.localStorage.setItem('priorvia_myprofile', JSON.stringify({ phone: '1' }));
val(md, 'sttDeletePw').value = 'secret123';
await M.w.sttDeleteAccount();
check(
  'silme: oturum ve yerel profil silindi, giriş sayfasına yönlendi',
  M.w.getToken() === null &&
    M.w.localStorage.getItem('priorvia_myprofile') === null &&
    M.navigations.includes('homePage.html'),
);
check(
  'silme: hesap sunucuda yok (eski token 401)',
  (await api('GET', '/users/me', mate)).status === 401,
);
const members = (await api('GET', '/teams/my', pm)).body.find(
  (t) => t.id === team.id,
).members;
check(
  'silme: ekipte yalnızca PM kaldı',
  members.length === 1 && members[0].userId === pm.id,
);

// PM'in aktivite akışı: silinen kişinin adı geçmez
await P.w.loadActivity();
await until(() =>
  txt(d, 'activityList').includes('Silinmiş kullanıcı ekibe davet edildi'),
);
const actText = txt(d, 'activityList');
check(
  'aktivite: silinen kişinin adı "Silinmiş kullanıcı" ile değişti',
  !actText.includes('Hesap Arkadas') &&
    actText.includes('Silinmiş kullanıcı · '),
  actText.slice(0, 200),
);

check(
  'sayfa hatası yok',
  P.errors.length === 0 && M.errors.length === 0,
  [...P.errors, ...M.errors].join(' | '),
);
P.w.socket?.disconnect();
finish();
