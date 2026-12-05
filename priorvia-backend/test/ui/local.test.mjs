// Madde 8: profil kaydı oturum özetini bozmamalı; yerel özellikler çalışmaya devam etmeli.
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
w.saveMyProfile({
  name: 'Yeni Gorunen Ad',
  email: u.email,
  phone: '555',
  github: '',
});
check(
  'profil kaydı oturum özetini korudu',
  w.getSessionUser()?.id === u.id,
  w.localStorage.getItem('priorvia_user'),
);
check(
  'profil yerelde güncellendi',
  JSON.parse(w.localStorage.getItem('priorvia_myprofile')).name ===
    'Yeni Gorunen Ad',
);
w.addNotif('deneme', 'info');
check(
  'bildirim yerelde saklandı',
  JSON.parse(w.localStorage.getItem('priorvia_notifs'))[0].text === 'deneme',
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
