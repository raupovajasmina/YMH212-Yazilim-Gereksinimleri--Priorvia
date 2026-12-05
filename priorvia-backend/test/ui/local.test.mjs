// Profil: ad sunucuda (PATCH /users/me), telefon/GitHub yerelde; oturum özeti bozulmaz.
import { loadPage, until, tick, API } from './page.mjs';
const results = [];
const check = (name, ok, extra = '') =>
  results.push(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
const reg = await (
  await fetch(API + '/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Yerel Kisi',
      email: `yerel-${Date.now()}@example.com`,
      password: 'secret123',
    }),
  })
).json();
const u = { ...reg.user, token: reg.token };
const team = await (
  await fetch(API + '/teams', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${u.token}`,
    },
    body: JSON.stringify({ name: 'Yerel Ekip' }),
  })
).json();
const { w, errors } = await loadPage(
  'dashboard.html',
  ['api.js', 'dashboard.js'],
  {
    storage: {
      token: u.token,
      priorvia_user: JSON.stringify({ id: u.id, name: u.name, email: u.email }),
      priorvia_team_id: team.id,
    },
  },
);
const d = w.document;
await until(() => d.body.dataset.role === 'pm');
const ok = await w.saveMyProfile({
  name: 'Yeni Gorunen Ad',
  phone: '555',
  github: '',
});
check('profil kaydı başarılı', ok === true);
check(
  'ad sunucuya yazıldı; oturum özeti kimliği korudu ve adı güncelledi',
  w.getSessionUser()?.id === u.id &&
    w.getSessionUser()?.name === 'Yeni Gorunen Ad',
  w.localStorage.getItem('priorvia_user'),
);
const me = await (
  await fetch(API + '/users/me', {
    headers: { Authorization: `Bearer ${u.token}` },
  })
).json();
check('GET /users/me yeni adı döndürüyor', me.name === 'Yeni Gorunen Ad');
const local = JSON.parse(w.localStorage.getItem('priorvia_myprofile'));
check(
  'yerelde yalnızca ek bilgiler (telefon) kalır, ad/e-posta yok',
  local.phone === '555' && !('name' in local) && !('email' in local),
  JSON.stringify(local),
);
// yeniden yükleme sonrası rol ve kimlik hâlâ doğru
const r = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
  storage: Object.fromEntries(Object.entries({ ...w.localStorage })),
});
await until(() => r.w.document.body.dataset.role === 'pm');
check('yeniden açılışta rol doğru (PM)', true);
check(
  'sayfa hatası yok',
  errors.length === 0 && r.errors.length === 0,
  [...errors, ...r.errors].join(' | '),
);
console.log(results.join('\n'));
process.exit(results.some((x) => x.startsWith('FAIL')) ? 1 : 0);
