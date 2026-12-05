// Arşiv ve PM onayı: MEMBER onay ister, PM reddeder/onaylar; iki pencere canlı güncellenir.
import { createRequire } from 'node:module';
import { loadPage, until, tick, API, reporter } from './page.mjs';
const require = createRequire(import.meta.url);
const { io } = require('socket.io-client');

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
const open = (u, teamId, extra = {}) =>
  loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
    storage: {
      token: u.token,
      priorvia_user: JSON.stringify({ id: u.id, name: u.name, email: u.email }),
      priorvia_team_id: teamId,
      ...extra,
    },
    setup: (w) => {
      w.io = io;
    },
  });
const card = (d, id) => d.querySelector(`.db-task-card[data-id="${id}"]`);
const txt = (d, id) => d.getElementById(id).textContent;

const pm = await register('Arsiv Yonetici');
const mem = await register('Arsiv Uye');
const team = await api('POST', '/teams', pm, { name: 'Arsiv Ekibi' });
await api('POST', `/teams/${team.id}/invite`, pm, { email: mem.email });
const proj = await api('POST', '/projects', pm, {
  name: 'Arsiv Projesi',
  teamId: team.id,
  memberIds: [mem.id],
});
const task = await api('POST', '/tasks', pm, {
  title: 'Biten is',
  projectId: proj.id,
  status: 'DONE',
  assigneeId: mem.id,
});
await api('POST', '/tasks', pm, { title: 'Acik is', projectId: proj.id });

// Eski sürümün yerel arşiv kaydı artık görevi gizlememeli
const M = await open(mem, team.id, {
  priorvia_archive: JSON.stringify([{ id: task.id, title: 'eski kopya' }]),
});
const P = await open(pm, team.id);
const md = M.w.document;
const pd = P.w.document;
for (const X of [M, P])
  await until(() => X.w.socket?.connected && X.w.tasks.length === 2, 6000);
await tick(200); // join:project yanıtları
check(
  'eski yerel arşiv kaydı görevi panodan gizlemiyor',
  card(md, task.id) !== null,
);

// 1) MEMBER: "Arşiv onayı iste" görünür, PM düğmesi yok
const memBtns = [...card(md, task.id).querySelectorAll('.db-card-btn')].map(
  (b) => b.title,
);
check(
  'MEMBER kartında yalnızca "Arşiv onayı iste" var',
  memBtns.includes('Arşiv onayı iste') &&
    !memBtns.some((t) => t.includes('(PM)')),
  memBtns.join(','),
);
await M.w.requestArchiveApproval(task.id);
await until(() => M.w.tasks.find((t) => t.id === task.id).approvalRequested);
check(
  'MEMBER: istek sonrası "PM Onayı Bekliyor" rozeti, onay iste düğmesi gizli',
  card(md, task.id).querySelector('.db-pending-badge') !== null &&
    ![...card(md, task.id).querySelectorAll('.db-card-btn')].some(
      (b) => b.title === 'Arşiv onayı iste',
    ),
);

// 2) PM canlı görür: rozet + onayla/reddet; bildirim gelir
await until(() => card(pd, task.id)?.querySelector('.db-pending-badge'));
const pmBtns = [...card(pd, task.id).querySelectorAll('.db-card-btn')].map(
  (b) => b.title,
);
check(
  'PM kartında canlı rozet ve Onayla/Reddet',
  pmBtns.includes('Onayla ve Arşivle (PM)') &&
    pmBtns.includes('Arşiv isteğini reddet (PM)'),
  pmBtns.join(','),
);
await until(() => P.w.notifications.some((n) => n.type === 'archive'));
check(
  'PM: arşiv onayı bildirimi geldi',
  P.w.notifications[0].text ===
    'Arsiv Uye, "Biten is" görevi için arşiv onayı istiyor.',
  P.w.notifications[0].text,
);
const myTasks = md.getElementById('myTasksList');
check(
  'Görevlerim (MEMBER): durum "PM Onayı Bekliyor"',
  myTasks.querySelector('.db-mt-pending')?.textContent === 'PM Onayı Bekliyor',
  myTasks.textContent.slice(0, 120),
);

// 3) PM reddeder → istek kalkar, MEMBER bilgilenir
await P.w.rejectArchive(task.id);
await until(() => !M.w.tasks.find((t) => t.id === task.id).approvalRequested);
check(
  'ret: iki pencerede de rozet kalktı',
  !card(md, task.id).querySelector('.db-pending-badge') &&
    !card(pd, task.id).querySelector('.db-pending-badge'),
);
await until(() => M.w.notifications.some((n) => n.text.includes('reddetti')));
check('ret: MEMBER bildirim aldı', true);

// 4) Yeniden istek → PM onaylar → panodan çıkar, arşive girer (iki pencerede)
await M.w.requestArchiveApproval(task.id);
await until(() => P.w.tasks.find((t) => t.id === task.id)?.approvalRequested);
await P.w.archiveTask(task.id);
await until(() => !M.w.tasks.some((t) => t.id === task.id));
check(
  'onay: kart iki panodan da kalktı',
  card(md, task.id) === null && card(pd, task.id) === null,
);
check(
  'onay: arşiv listesinde (MEMBER ve PM)',
  M.w.archived.some((t) => t.id === task.id) &&
    md.querySelector(`#archiveList [data-task-id="${task.id}"]`) !== null &&
    pd.querySelector(`#archiveList [data-task-id="${task.id}"]`) !== null,
);
check(
  'arşiv: geri yükle/sil düğmeleri yalnızca PM (requires-pm)',
  md.querySelector(
    `#archiveList [data-task-id="${task.id}"] .db-archive-actions.requires-pm`,
  ) !== null,
);
await until(() => M.w.notifications.some((n) => n.text.includes('onayladı')));
check('onay: MEMBER bildirim aldı', true);
await until(() => txt(pd, 'statTotal') === '1');
check(
  'istatistik: arşivlenen görev sayılmıyor (toplam 1, tamamlanan 0)',
  txt(pd, 'statDone') === '0',
);

// 5) Yeniden yükleme: arşiv sunucudan gelir
const M2 = await open(mem, team.id);
await until(() => M2.w.archived.length === 1 && M2.w.tasks.length === 1, 6000);
check(
  "yeniden açılış: arşiv backend'den yüklendi",
  M2.w.archived[0].id === task.id,
);
M2.w.socket?.disconnect();

// 6) PM geri yükler → iki panoya döner
await P.w.restoreArchivedTask(task.id);
await until(() => card(md, task.id) !== null);
check(
  'geri yükleme: kart MEMBER panosuna canlı döndü, arşiv boş',
  M.w.archived.length === 0 && P.w.archived.length === 0,
);

// 7) Yeniden arşivle ve kalıcı sil
await P.w.archiveTask(task.id);
await until(() => M.w.archived.length === 1);
await P.w.deleteArchivedTask(task.id);
await until(() => M.w.archived.length === 0);
check(
  'kalıcı silme: arşivden iki pencerede de kalktı',
  (await api('GET', `/tasks/archive/team/${team.id}`, pm)).length === 0,
);

check(
  'sayfa hatası yok',
  M.errors.length === 0 && P.errors.length === 0,
  [...M.errors, ...P.errors].join(' | '),
);
for (const X of [M, P]) X.w.socket?.disconnect();
finish();
