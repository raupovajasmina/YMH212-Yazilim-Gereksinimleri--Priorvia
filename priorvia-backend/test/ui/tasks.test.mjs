import { loadPage, until, tick, API } from './page.mjs';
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
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function register(name) {
  const { user, token } = await api('POST', '/auth/register', null, {
    name,
    email: `${name.replace(/\s+/g, '').toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`,
    password: 'secret123',
  });
  return { ...user, token };
}
const session = (u, teamId) => ({
  token: u.token,
  priorvia_user: JSON.stringify({ id: u.id, name: u.name, email: u.email }),
  priorvia_team_id: teamId,
});
const visible = (w, el) => el && w.getComputedStyle(el).display !== 'none';

const pm = await register('Proje Yonetici');
const mem = await register('Ekip Uyesi');
const vw = await register('Goruntuleyici');
const team = await api('POST', '/teams', pm, { name: 'Gorev Ekibi' });
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: mem.email,
  role: 'MEMBER',
});
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: vw.email,
  role: 'VIEWER',
});
const projA = await api('POST', '/projects', pm, {
  name: 'Proje A',
  teamId: team.id,
  memberIds: [mem.id],
});
const projB = await api('POST', '/projects', pm, {
  name: 'Proje B',
  teamId: team.id,
});
await api('POST', '/tasks', pm, {
  title: 'Hazir gorev',
  projectId: projB.id,
  priority: 'LOW',
  status: 'IN_PROGRESS',
});

// 1) Listeleme: tüm projelerin görevleri yüklenir, eşlemeler doğru
const { w, errors } = await loadPage(
  'dashboard.html',
  ['api.js', 'dashboard.js'],
  {
    storage: {
      ...session(mem, team.id),
      priorvia_tasks: '[{"id":"eski","title":"Yerel","status":"todo"}]',
    },
  },
);
const d = w.document;
await until(() => w.tasks.length === 1);
check(
  'liste: backend görevi yüklendi, eski yerel görev yok',
  w.tasks[0].title === 'Hazir gorev',
);
check(
  'liste: durum/öncelik eşlemesi',
  w.tasks[0].status === 'inprogress' && w.tasks[0].priority === 'low',
);
check(
  'liste: kart doğru sütunda',
  d.querySelectorAll('#list-inprogress .db-task-card').length === 1 &&
    d.getElementById('cnt-inprogress').textContent === '1',
);

// 2) Oluşturma: proje zorunlu (form projeler yüklenince gönderilebilir)
w.openDrawer('todo');
await until(
  () =>
    !d.getElementById('drawerSave').disabled &&
    d.querySelector(`#fProject option[value="${projA.id}"]`),
);
d.getElementById('fTitle').value = 'Yeni rapor';
d.getElementById('drawerSave').click();
check(
  'oluşturma: proje seçilmeden gönderilmez',
  d.getElementById('fProjectErr').classList.contains('show'),
);
d.getElementById('fProject').value = projA.id;
d.getElementById('fProject').dispatchEvent(new w.Event('change'));
await until(() => d.getElementById('fAssignee').options.length === 3); // boş + PM + MEMBER
check(
  'oluşturma: atanan listesi yalnızca proje üyeleri',
  ![...d.getElementById('fAssignee').options].some((o) =>
    o.value.startsWith(vw.id),
  ),
);
d.getElementById('fAssignee').value = [
  ...d.getElementById('fAssignee').options,
].find((o) => o.value.startsWith(mem.id)).value;
d.getElementById('fPriority').value = 'high';
d.getElementById('fDate').value = '2027-02-10';
d.getElementById('fDesc').value = 'Ilk taslak';
d.getElementById('drawerSave').click();
await until(() => w.tasks.length === 2).catch((e) => {
  console.log(
    'taskError:',
    d.getElementById('taskError').textContent,
    errors,
    JSON.stringify(w.tasks.map((t) => t.title)),
    d.getElementById('taskDrawer').classList.contains('open'),
    d.getElementById('fProject').value,
    d.getElementById('fAssignee').value,
    d.getElementById('drawerSave').disabled,
    w.__alerts,
  );
  throw e;
});
let created = (await api('GET', `/tasks/project/${projA.id}`, pm)).find(
  (t) => t.title === 'Yeni rapor',
);
check(
  'oluşturma: backend kaydı (HIGH, TODO, tarih, atanan)',
  created &&
    created.priority === 'HIGH' &&
    created.status === 'TODO' &&
    created.dueDate.startsWith('2027-02-10') &&
    created.assigneeId === mem.id &&
    created.description === 'Ilk taslak',
);
check(
  'oluşturma: çekmece kapandı',
  !d.getElementById('taskDrawer').classList.contains('open'),
);
check(
  'Görevlerim: atanan görev görünüyor',
  d.getElementById('myTaskCount').textContent === '1',
);
check(
  'proje kartı oranı görevlerden',
  w.projects.find((p) => p.id === projA.id).taskSummary.length === 1,
);

// 2b) Açık formdaki proje seçimi, proje listesi yenilenince (ör. canlı olay) korunur
w.openDrawer('todo');
d.getElementById('fProject').value = projB.id;
w.refreshProjectViews();
check(
  'form açıkken liste yenilenince seçim korundu',
  d.getElementById('fProject').value === projB.id,
);
w.closeDrawer();

// 2c) Projeler yüklenmeden form gönderilemez (proje isteği bilerek geciktirilir)
{
  let release;
  const gate = new Promise((r) => (release = r));
  let posts = 0;
  const slow = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
    storage: session(mem, team.id),
    setup: (sw) => {
      sw.fetch = async (u, o) => {
        if (String(u).includes('/projects/team/')) await gate;
        if (o?.method === 'POST' && String(u).endsWith('/tasks')) posts++;
        return fetch(u, o);
      };
    },
  });
  const sd = slow.w.document;
  await until(() => sd.body.dataset.role === 'member');
  slow.w.openDrawer('todo');
  check(
    'yüklenirken: Kaydet kapalı',
    sd.getElementById('drawerSave').disabled === true,
  );
  check(
    'yüklenirken: "Projeler yükleniyor..." gösteriliyor',
    sd.getElementById('fProject').options[0].textContent ===
      'Projeler yükleniyor...',
  );
  sd.getElementById('fTitle').value = 'Erken gonderim';
  slow.w.saveTask();
  await tick(200);
  check('yüklenirken: kayıt isteği gönderilmedi', posts === 0);
  release();
  await until(() => !sd.getElementById('drawerSave').disabled);
  check(
    'yüklenince: Kaydet açıldı ve projeler listede',
    sd.querySelector(`#fProject option[value="${projA.id}"]`) !== null &&
      sd.getElementById('fProject').options[0].textContent ===
        '— Proje Seçin —',
  );
  check(
    'sayfa hatası yok (yavaş yükleme)',
    slow.errors.length === 0,
    slow.errors.join(' | '),
  );
}

// 3) Düzenleme: boşaltılan alanlar silinir, proje değiştirilemez
w.openEditDrawer(created.id);
check('düzenleme: proje seçimi kilitli', d.getElementById('fProject').disabled);
await until(
  () =>
    !d.getElementById('fAssignee').disabled &&
    d.getElementById('fAssignee').value.startsWith(mem.id),
);
d.getElementById('fAssignee').value = '';
d.getElementById('fDate').value = '';
d.getElementById('fDesc').value = '';
d.getElementById('fTitle').value = 'Rapor v2';
d.getElementById('drawerSave').click();
await until(() => w.tasks.some((t) => t.title === 'Rapor v2'));
created = (await api('GET', `/tasks/project/${projA.id}`, pm)).find(
  (t) => t.id === created.id,
);
check(
  'düzenleme: başlık güncellendi; tarih/atanan/açıklama silindi',
  created.title === 'Rapor v2' &&
    created.dueDate === null &&
    created.assigneeId === null &&
    created.description === null,
);

// 4) Sürükle-bırak → PATCH {status}
const dropEvt = { preventDefault() {} };
w.dragId = created.id;
w.onDrop(dropEvt, 'done');
check(
  'sürükle-bırak: kart hemen taşındı',
  w.tasks.find((t) => t.id === created.id).status === 'done',
);
await tick(300);
created = (await api('GET', `/tasks/project/${projA.id}`, pm)).find(
  (t) => t.id === created.id,
);
check('sürükle-bırak: backend DONE', created.status === 'DONE');

// 5) Hata: backend reddederse kart geri döner
await api('DELETE', `/tasks/${created.id}`, pm); // başka biri sildi
w.dragId = created.id;
w.onDrop(dropEvt, 'todo');
await until(() => w.tasks.find((t) => t.id === created.id).status === 'done');
check('sürükle-bırak: hata → eski sütuna döndü', true);

// 6) Silme
const toDelete = w.tasks.find((t) => t.title === 'Hazir gorev');
w.deleteTask(toDelete.id);
await until(() => !w.tasks.some((t) => t.id === toDelete.id));
check(
  "silme: backend'den silindi",
  (await api('GET', `/tasks/project/${projB.id}`, pm)).length === 0,
);
check('sayfa hatası yok (MEMBER)', errors.length === 0, errors.join(' | '));

// 7) VIEWER: düğmeler gizli, kart sürüklenemez, fonksiyonlar çalışmaz
const t2 = await api('POST', '/tasks', pm, {
  title: 'Izlenen',
  projectId: projA.id,
});
const v = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
  storage: session(vw, team.id),
});
const vd = v.w.document;
await until(() => v.w.tasks.some((t) => t.id === t2.id));
const card = vd.querySelector(`.db-task-card[data-id="${t2.id}"]`);
check('VIEWER: kart sürüklenemez', card.draggable === false);
// CSS (body[data-role="viewer"] .requires-editor → gizli) test-css.mjs'te ayrıca doğrulanıyor
check('VIEWER: data-role=viewer', vd.body.dataset.role === 'viewer');
check(
  'VIEWER: düzenle/sil requires-editor',
  [
    ...card.querySelectorAll(
      '.db-card-btn[title="Düzenle"], .db-card-btn[title="Sil"]',
    ),
  ].every((b) => b.classList.contains('requires-editor')),
);
check(
  'VIEWER: yeni görev düğmeleri requires-editor',
  [vd.getElementById('newTaskBtn'), ...vd.querySelectorAll('.db-k-add')].every(
    (b) => b.classList.contains('requires-editor'),
  ) && vd.querySelectorAll('.db-k-add').length === 3,
);
v.w.openDrawer('todo');
check(
  'VIEWER: çekmece açılmaz',
  !vd.getElementById('taskDrawer').classList.contains('open'),
);
v.w.dragId = t2.id;
v.w.onDrop(dropEvt, 'done');
await tick(200);
check(
  'VIEWER: bırakma istek göndermez',
  (await api('GET', `/tasks/project/${projA.id}`, pm)).find(
    (t) => t.id === t2.id,
  ).status === 'TODO',
);
check('sayfa hatası yok (VIEWER)', v.errors.length === 0, v.errors.join(' | '));

// 8) Ekip değişince görevler yeni ekibe göre yüklenir
const team2 = await api('POST', '/teams', mem, { name: 'Diger Ekip' });
await w.loadTeams(team2.id);
await until(() => w.currentTeam.id === team2.id);
await tick(200);
check('ekip değişimi: görev listesi boş', w.tasks.length === 0);

console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
