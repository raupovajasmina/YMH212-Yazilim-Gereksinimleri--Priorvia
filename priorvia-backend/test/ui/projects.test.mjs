import { loadPage, until, API } from './page.mjs';
const results = [];
const check = (name, ok, extra = '') =>
  results.push(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);
async function api(method, path, user, body) {
  const r = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return r.json();
}
async function register(name) {
  const { user, token } = await api('POST', '/auth/register', null, {
    name,
    email: `${name.replace(/\s+/g, '').toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`,
    password: 'secret123',
  });
  return { ...user, token };
}
const session = (u) => ({
  token: u.token,
  priorvia_user: JSON.stringify({ id: u.id, name: u.name, email: u.email }),
});

const pm = await register('Proje Yonetici');
const mem = await register('Ekip Uyesi');
const vw = await register('Goruntuleyici');
const team = await api('POST', '/teams', pm, { name: 'Proje Ekibi' });
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: mem.email,
  role: 'MEMBER',
});
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: vw.email,
  role: 'VIEWER',
});

// MEMBER proje oluşturur
const { w, errors } = await loadPage(
  'dashboard.html',
  ['api.js', 'dashboard.js'],
  { storage: { ...session(mem), priorvia_team_id: team.id } },
);
const d = w.document;
await until(() => w.currentTeam && w.teamMembers.length === 3);
d.getElementById('newProjectBtn').click();
d.getElementById('pName').value = 'Mobil Uygulama';
d.getElementById('pDesc').value = 'React Native';
d.getElementById('pBudget').value = '2500';
d.getElementById('pDeadline').value = '2027-03-15';
d.getElementById('pColor').value = 'green';
const boxes = [...d.querySelectorAll('#memberCheckList input')];
check('üye kutuları ekipten', boxes.length === 3);
boxes.filter((b) => b.value !== vw.id).forEach((b) => (b.checked = true));
d.getElementById('projectDrawerSave').click();
await until(() => w.projects.length === 1);
const p = w.projects[0];
check(
  "proje backend'de oluşturuldu",
  p.name === 'Mobil Uygulama' &&
    p.color === 'green' &&
    p.budget === 2500 &&
    p.deadline === '2027-03-15' &&
    p.desc === 'React Native',
);
check('proje üyeleri', p.members.length === 2 && !p.members.includes(vw.id));
const listHtml = d.getElementById('projectsList').innerHTML;
check(
  'liste render edildi',
  listHtml.includes('Mobil Uygulama') &&
    listHtml.includes('$2,500') &&
    listHtml.includes('%0'),
);
check(
  'görev drawer proje listesi',
  [...d.getElementById('fProject').options].some((o) => o.value === p.id),
);

// Görev özeti → tamamlanma oranı
await api('POST', '/tasks', pm, {
  title: 'a',
  projectId: p.id,
  status: 'DONE',
});
await api('POST', '/tasks', pm, { title: 'b', projectId: p.id });
await w.loadProjects();
check(
  'tamamlanma oranı backend görevlerinden',
  d.getElementById('projectsList').innerHTML.includes('%50'),
);

// Proje üyeleri uç noktası (görev atama listesi)
const members = await w.fetchProjectMembers(p.id);
check(
  'fetchProjectMembers backend',
  members.length === 2 &&
    members.every((m) => ['pm', 'member'].includes(m.role)),
);

// Düzenleme
w.openProjectDrawer(p.id);
check(
  'düzenleme formu dolu',
  d.getElementById('pName').value === 'Mobil Uygulama' &&
    d.getElementById('pDeadline').value === '2027-03-15',
);
d.getElementById('pName').value = 'Mobil v2';
d.querySelectorAll('#memberCheckList input').forEach(
  (b) => (b.checked = b.value === vw.id),
);
d.getElementById('projectDrawerSave').click();
await until(() => w.projects[0]?.name === 'Mobil v2');
check(
  'düzenleme kaydedildi',
  JSON.stringify(w.projects[0].members) === JSON.stringify([vw.id]),
);

// MEMBER silemez (düğme requires-pm; zorlanırsa backend 403)
check(
  'sil düğmesi requires-pm',
  d
    .querySelector('#projectsList .db-card-btn.danger')
    .classList.contains('requires-pm'),
);
w.deleteProject(p.id);
await until(() => w.__alerts.length > 0);
check(
  'MEMBER silme → backend reddi',
  /yetkiniz yok/.test(w.__alerts[0]),
  w.__alerts[0],
);
check('sayfa hatası yok (MEMBER)', errors.length === 0, errors.join(' | '));

// VIEWER: düzenleme düğmeleri gizli, zorlanırsa 403
const v = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
  storage: { ...session(vw), priorvia_team_id: team.id },
});
await until(() => v.w.projects.length === 1);
check(
  'VIEWER: role=viewer ve düğmeler requires-editor',
  v.w.document.body.dataset.role === 'viewer' &&
    v.w.document
      .getElementById('newProjectBtn')
      .classList.contains('requires-editor') &&
    v.w.document
      .querySelector('#projectsList .db-card-btn[title="Düzenle"]')
      .classList.contains('requires-editor') &&
    // dışa aktarma her üyeye açık
    !v.w.document
      .querySelector(
        '#projectsList .db-card-btn[title="CSV olarak indir (Excel)"]',
      )
      .className.includes('requires-'),
);
v.w.document.getElementById('newProjectBtn').click();
v.w.document.getElementById('pName').value = 'izinsiz';
v.w.document.getElementById('projectDrawerSave').click();
await until(() => v.w.__alerts.length > 0);
check('VIEWER oluşturma → backend reddi', /yetkiniz yok/.test(v.w.__alerts[0]));

// PM siler
const pmPage = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
  storage: { ...session(pm), priorvia_team_id: team.id },
});
await until(() => pmPage.w.projects.length === 1);
pmPage.w.deleteProject(p.id);
await until(() => pmPage.w.projects.length === 0);
check(
  'PM projeyi sildi',
  (await api('GET', `/projects/team/${team.id}`, pm)).length === 0,
);
check(
  'sayfa hatası yok (VIEWER, PM)',
  v.errors.length === 0 && pmPage.errors.length === 0,
  [...v.errors, ...pmPage.errors].join(' | '),
);

console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
