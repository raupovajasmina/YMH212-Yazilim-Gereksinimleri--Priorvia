import { loadPage, until, tick, API } from './page.mjs';

const results = [];
const check = (name, ok, extra = '') =>
  results.push(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

async function register(name) {
  const email = `${name.replace(/\s+/g, '').toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const r = await fetch(`${API}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password: 'secret123' }),
  });
  if (r.status !== 201) throw new Error('kayit: ' + (await r.text()));
  const { user, token } = await r.json();
  return { ...user, token };
}
const session = (u) => ({
  token: u.token,
  priorvia_user: JSON.stringify({ id: u.id, name: u.name, email: u.email }),
});
const click = (w, id) => w.document.getElementById(id).click();

const pm = await register('Pm Kisi');
const mem = await register('Uye Kisi');
const viewerUser = await register('Izleyici Kisi');

// 1) Ekibi olmayan PM: ilk ekip formu açılır, ekip oluşturulur
const { w, errors } = await loadPage(
  'dashboard.html',
  ['api.js', 'dashboard.js'],
  { storage: session(pm) },
);
const d = w.document;
await until(() => d.getElementById('teamDrawer').classList.contains('open'));
check(
  'ekip yokken "ilk ekibinizi oluşturun" açıldı',
  d.getElementById('teamDrawerTitle').textContent.includes('İlk'),
);
check(
  'ekip yokken role yok (düzenleme düğmeleri gizli)',
  !('role' in d.body.dataset),
);
click(w, 'teamSave');
await until(() => d.getElementById('teamError').textContent !== '');
check(
  'boş ekip adı hatası',
  d.getElementById('teamError').textContent === 'Ekip adı zorunludur.',
);
d.getElementById('teamNameInput').value = 'Arayuz Ekibi';
click(w, 'teamSave');
await until(
  () =>
    d.getElementById('teamSelect').options.length === 1 &&
    d.getElementById('teamSelect').value !== '',
);
check(
  'ekip oluşturuldu ve seçildi',
  d.getElementById('teamSelect').selectedOptions[0].textContent ===
    'Arayuz Ekibi',
);
check(
  'kurucu PM',
  d.body.dataset.role === 'pm' &&
    d.getElementById('sidebarRole').textContent === 'Proje Yöneticisi',
);
const teamId = d.getElementById('teamSelect').value;
check(
  'ekip tercihi saklandı',
  w.localStorage.getItem('priorvia_team_id') === teamId,
);

// 2) Davet: kayıtsız e-posta → anlaşılır hata; kayıtlı + rol → eklenir
click(w, 'inviteBtn');
check(
  'davet formunda ad/telefon/GitHub yok',
  !d.getElementById('inviteName') &&
    !d.getElementById('invitePhone') &&
    !d.getElementById('inviteGithub'),
);
d.getElementById('inviteEmail').value = 'yok-' + Date.now() + '@example.com';
click(w, 'inviteSave');
await until(() => d.getElementById('inviteError').textContent !== '');
check(
  'kayıtsız kişi daveti hatası',
  /kayıtlı bir kullanıcı yok/.test(d.getElementById('inviteError').textContent),
);
d.getElementById('inviteEmail').value = viewerUser.email;
d.getElementById('inviteRole').value = 'viewer';
click(w, 'inviteSave');
await until(() => w.teamMembers.length === 2);
check(
  'davet edilen VIEWER olarak eklendi',
  w.teamMembers.find((m) => m.id === viewerUser.id)?.role === 'viewer',
);
w.document.getElementById('inviteEmail').value = mem.email;
d.getElementById('inviteRole').value = 'member';
click(w, 'inviteSave');
await until(() => w.teamMembers.length === 3);

// 3) Ekip tablosu: PM rol seçicileri görür
w.renderTeam();
const selects = d.querySelectorAll('#teamMemberList select.db-role-select');
check('PM için rol seçicileri', selects.length === 3);
check(
  'katılım tarihi gösteriliyor',
  !d.getElementById('teamMemberList').textContent.includes('Invalid Date'),
);

// 4) Rol değiştirme
w.changeMemberRole(viewerUser.id, 'member');
await until(
  () => w.teamMembers.find((m) => m.id === viewerUser.id)?.role === 'member',
);
const apiTeams = await (
  await fetch(`${API}/teams/my`, {
    headers: { Authorization: `Bearer ${pm.token}` },
  })
).json();
check(
  "rol backend'de değişti",
  apiTeams[0].members.find((m) => m.userId === viewerUser.id).role === 'MEMBER',
);

// 5) Son PM kendi rolünü düşüremez → backend mesajı
w.changeMemberRole(pm.id, 'member');
await until(() => w.__alerts.length > 0);
check(
  'son PM rol düşürme reddedildi',
  /son Proje Yöneticisi/.test(w.__alerts[0]),
  w.__alerts[0],
);

// 6) Üye çıkarma
w.removeMember(viewerUser.id);
await until(() => w.teamMembers.length === 2);
check(
  'üye ekipten çıkarıldı',
  !w.teamMembers.some((m) => m.id === viewerUser.id),
);
check('sayfa hatası yok (PM)', errors.length === 0, errors.join(' | '));

// 7) MEMBER olarak giriş: rozetler, PM düğmeleri gizli
const m2 = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
  storage: session(mem),
});
await until(() => m2.w.document.body.dataset.role === 'member');
m2.w.renderTeam();
const md = m2.w.document;
check(
  'MEMBER: rol seçici yok, rozet var',
  md.querySelectorAll('#teamMemberList select').length === 0 &&
    md.querySelectorAll('#teamMemberList .db-role-badge').length === 2,
);
check(
  'MEMBER: davet/çıkar düğmeleri requires-pm',
  md.getElementById('inviteBtn').classList.contains('requires-pm') &&
    [...md.querySelectorAll('.db-remove-btn')].every((b) =>
      b.classList.contains('requires-pm'),
    ),
);
check(
  'MEMBER: kenar çubuğu rolü',
  md.getElementById('sidebarRole').textContent === 'Ekip Üyesi',
);
check(
  'sayfa hatası yok (MEMBER)',
  m2.errors.length === 0,
  m2.errors.join(' | '),
);

// 8) İkinci ekip ve ekip değiştirme
w.document.getElementById('newTeamBtn').click();
d.getElementById('teamNameInput').value = 'Ikinci Ekip';
click(w, 'teamSave');
await until(
  () =>
    d.getElementById('teamSelect').options.length === 2 &&
    w.currentTeam.name === 'Ikinci Ekip',
);
const sel = d.getElementById('teamSelect');
sel.value = teamId;
sel.dispatchEvent(new w.Event('change'));
check(
  'ekip değiştirildi',
  w.currentTeam.id === teamId && w.teamMembers.length === 2,
);

console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
