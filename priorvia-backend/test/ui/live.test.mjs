// İki "tarayıcı" (iki jsdom penceresi) aynı projede: biri kart taşır, diğeri sayfa yenilemeden görür.
import { createRequire } from 'node:module';
import { loadPage, until, tick, API } from './page.mjs';
const require = createRequire(import.meta.url);
const { io } = require('socket.io-client');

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
const withIo = (override) => ({
  setup: (w) => {
    w.io = override || io;
  },
});
const open = async (u, teamId, override) => {
  const p = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], {
    storage: session(u, teamId),
    ...withIo(override),
  });
  return p;
};
const pages = [];

const pm = await register('Canli Yonetici');
const mem = await register('Canli Uye');
const vw = await register('Canli Izleyici');
const team = await api('POST', '/teams', pm, { name: 'Canli Ekip' });
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: mem.email,
  role: 'MEMBER',
});
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: vw.email,
  role: 'VIEWER',
});
const proj = await api('POST', '/projects', pm, {
  name: 'Ortak Proje',
  teamId: team.id,
  memberIds: [mem.id],
});
const task = await api('POST', '/tasks', pm, {
  title: 'Tasinacak kart',
  projectId: proj.id,
});

const A = await open(mem, team.id);
pages.push(A); // "tarayıcı 1": MEMBER
const B = await open(pm, team.id);
pages.push(B); // "tarayıcı 2": PM
for (const P of [A, B])
  await until(() => P.w.socket?.connected && P.w.tasks.length === 1, 6000);
check('iki pencere de bağlandı ve görevleri yükledi', true);
check(
  'bağlantı token ile kuruldu (auth.token)',
  A.w.socket.auth.token === mem.token,
);
await tick(200); // join:project yanıtları

// 1) A kartı sürükler → B sayfa yenilemeden görür
A.w.dragId = task.id;
A.w.onDrop({ preventDefault() {} }, 'inprogress');
await until(() => B.w.tasks[0].status === 'inprogress', 4000);
const bd = B.w.document;
check(
  'B: kart "Devam Ediyor" sütununa geçti (yenilemeden)',
  bd.querySelectorAll('#list-inprogress .db-task-card').length === 1 &&
    bd.querySelectorAll('#list-todo .db-task-card').length === 0,
);
await until(() => bd.getElementById('statInProgress').textContent === '1');
check('B: istatistik de güncellendi', true);

// 2) A görev oluşturur → B görür; A siler → B'den kalkar
const created = await api('POST', '/tasks', mem, {
  title: 'Yeni canli gorev',
  projectId: proj.id,
  priority: 'HIGH',
});
await until(() =>
  B.w.tasks.some((t) => t.id === created.id && t.priority === 'high'),
);
check(
  'B: task:created ile yeni kart eklendi',
  bd.querySelector(`.db-task-card[data-id="${created.id}"]`) !== null,
);
A.w.deleteTask(created.id);
await until(() => !B.w.tasks.some((t) => t.id === created.id));
check(
  'B: task:deleted ile kart kalktı',
  bd.querySelector(`.db-task-card[data-id="${created.id}"]`) === null,
);

// 3) VIEWER izler ama düzenleyemez
const V = await open(vw, team.id);
pages.push(V);
await until(() => V.w.socket?.connected && V.w.tasks.length === 1, 6000);
await tick(200);
V.w.dragId = task.id;
V.w.onDrop({ preventDefault() {} }, 'done');
await tick(300);
check(
  "VIEWER: sürükleme backend'e gitmedi",
  (await api('GET', `/tasks/project/${proj.id}`, pm))[0].status ===
    'IN_PROGRESS',
);
const res = await api('PATCH', `/tasks/${task.id}`, vw, { status: 'DONE' });
check('VIEWER: doğrudan PATCH → 403', res.statusCode === 403);
B.w.dragId = task.id;
B.w.onDrop({ preventDefault() {} }, 'done');
await until(() => V.w.tasks[0].status === 'done');
check("VIEWER: PM'in değişikliğini canlı görüyor", true);

// 3b) Proje olayları (team:<id> odası): yeni proje listeye eklenir ve odasına katılınır
const newProj = await api('POST', '/projects', pm, {
  name: 'Sonradan Proje',
  teamId: team.id,
  memberIds: [mem.id],
});
await until(() => A.w.projects.some((p) => p.id === newProj.id));
check(
  'A: project:created ile yeni proje listede (yenilemeden)',
  A.w.document
    .getElementById('fProject')
    .querySelector(`option[value="${newProj.id}"]`) !== null,
);
await tick(300);
const lateTask = await api('POST', '/tasks', pm, {
  title: 'Yeni projede gorev',
  projectId: newProj.id,
});
await until(() => A.w.tasks.some((t) => t.id === lateTask.id));
check('A: yeni projenin görevi canlı geldi (join:project gönderildi)', true);
await api('PATCH', `/projects/${newProj.id}`, pm, { name: 'Adi Degisti' });
await until(
  () => A.w.projects.find((p) => p.id === newProj.id)?.name === 'Adi Degisti',
);
check('A: project:updated ile ad güncellendi', true);
await api('DELETE', `/projects/${newProj.id}`, pm);
await until(() => !A.w.projects.some((p) => p.id === newProj.id));
check(
  'A: project:deleted ile proje ve görevleri kalktı',
  !A.w.tasks.some((t) => t.projectId === newProj.id),
);
const late = await register('Gec Gelen');
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: late.email,
  role: 'MEMBER',
});
await until(() => B.w.teamMembers.some((m) => m.id === late.id));
check('B: member:added ile ekip listesi güncellendi', true);
await api('DELETE', `/teams/${team.id}/members/${late.id}`, pm);
await until(() => !A.w.teamMembers.some((m) => m.id === late.id));
check('A: member:removed ile ekip listesi güncellendi', true);

// 4) join:error → kullanıcıya mesaj
const other = await register('Baska');
const otherTeam = await api('POST', '/teams', other, { name: 'Baska Ekip' });
const otherProj = await api('POST', '/projects', other, {
  name: 'Gizli',
  teamId: otherTeam.id,
});
A.w.socket.emit('join:project', otherProj.id);
const banner = A.w.document.getElementById('liveBanner');
await until(() => !banner.hidden);
check(
  'join:error mesajı gösterildi',
  /katılınamadı: Bu projeye erişim yetkiniz yok/.test(banner.textContent),
  banner.textContent,
);
// Başka ekibin olayları panoya düşmez
await api('POST', '/tasks', other, {
  title: 'Gizli gorev',
  projectId: otherProj.id,
});
await tick(300);
check(
  'başka ekibin görevi gelmedi',
  !A.w.tasks.some((t) => t.title === 'Gizli gorev'),
);

// 5) connect_error → kullanıcıya mesaj
const badIo = (url, opts) => io(url, { ...opts, auth: { token: 'gecersiz' } });
const E = await open(mem, team.id, badIo);
pages.push(E);
const eb = E.w.document.getElementById('liveBanner');
await until(() => !eb.hidden, 5000);
check(
  'connect_error mesajı gösterildi',
  /bağlantısı kurulamadı: Yetkisiz/.test(eb.textContent),
  eb.textContent,
);
check(
  "connect_error'da pano yine de yüklendi",
  (await until(() => E.w.tasks.length === 1)) === true,
);

// 6) Rol değişince (membership:changed) arayüz yeni rolü alır
await api('PATCH', `/teams/${team.id}/members/${mem.id}`, pm, {
  role: 'VIEWER',
});
await until(() => A.w.document.body.dataset.role === 'viewer');
check('membership:changed → A artık VIEWER', true);

for (const P of [A, B, V, E])
  check('sayfa hatası yok', P.errors.length === 0, P.errors.join(' | '));

for (const P of pages) P.w.socket?.disconnect();
console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
