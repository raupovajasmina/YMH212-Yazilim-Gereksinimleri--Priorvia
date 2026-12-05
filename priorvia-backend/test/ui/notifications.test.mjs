// Bildirimler: backend'den yüklenir, socket ile canlı gelir; okundu/sil backend'de.
import { createRequire } from 'node:module';
import { loadPage, until, tick, API, reporter } from './page.mjs';
const require = createRequire(import.meta.url);
const { io } = require('socket.io-client');
const { check, finish } = reporter();

async function api(method, path, user, body) {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer ${user.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function register(name) {
  const { user, token } = await api('POST', '/auth/register', null, { name, email: `${name.replace(/\s+/g, '').toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`, password: 'secret123' });
  return { ...user, token };
}
const session = (u, teamId) => ({ token: u.token, priorvia_user: JSON.stringify({ id: u.id, name: u.name, email: u.email }), priorvia_team_id: teamId, priorvia_notifs: '[{"id":"eski","text":"yerel eski bildirim","read":false,"time":1}]' });
const txt = (d, id) => d.getElementById(id).textContent;

const pm = await register('Bildirim Yonetici');
const mem = await register('Bildirim Uye');
const team = await api('POST', '/teams', pm, { name: 'Bildirim Ekibi' });
await api('POST', `/teams/${team.id}/invite`, pm, { email: mem.email });
const proj = await api('POST', '/projects', pm, { name: 'Bildirim Projesi', teamId: team.id, memberIds: [mem.id] });
await api('POST', '/tasks', pm, { title: 'Ilk atama', projectId: proj.id, assigneeId: mem.id });

const { w, errors } = await loadPage('dashboard.html', ['api.js', 'dashboard.js'], { storage: session(mem, team.id), setup: (x) => { x.io = io; } });
const d = w.document;
await until(() => w.notifications.length === 1);
check('yüklendi: backend bildirimi, eski yerel bildirim yok', w.notifications[0].text === 'Bildirim Yonetici size "Ilk atama" görevini atadı.' && !w.notifications.some((n) => n.id === 'eski'));
check('rozet: 1 okunmamış', txt(d, 'notifBadge') === '1' && txt(d, 'notifDropCount') === '1');

// Canlı: PM yeni görev atar → sayfa yenilenmeden gelir
await until(() => w.socket?.connected);
await api('POST', '/tasks', pm, { title: 'Canli atama', projectId: proj.id, assigneeId: mem.id });
await until(() => w.notifications.length === 2);
check('canlı: notification:new ile geldi ve rozet 2', w.notifications[0].text.includes('"Canli atama"') && txt(d, 'notifBadge') === '2');
check('açılır listede gösteriliyor', txt(d, 'notifList').includes('Canli atama'));

// Okundu işaretle
const firstId = w.notifications[0].id;
w.markNotifRead(firstId);
await until(() => txt(d, 'notifBadge') === '1');
check('okundu: backend\'de işaretlendi', (await api('GET', '/notifications', mem)).find((n) => n.id === firstId).read === true);

// Tümünü okundu say
w.clearNotifs();
await until(() => txt(d, 'notifBadge') === '0');
check('tümünü okundu: backend\'de okunmamış kalmadı', (await api('GET', '/notifications?unread=true', mem)).length === 0);

// Sil
w.renderNotificationsFull();
w.deleteSingleNotif(firstId);
await until(() => w.notifications.length === 1);
check('silme: backend\'den silindi', !(await api('GET', '/notifications', mem)).some((n) => n.id === firstId));

// Seçilenleri sil
w.renderNotificationsFull();
d.querySelectorAll('.db-notif-cb').forEach((cb) => (cb.checked = true));
w.deleteSelectedNotifs();
await until(() => w.notifications.length === 0);
check('seçilenleri silme: hepsi silindi', (await api('GET', '/notifications', mem)).length === 0);
check('sayfa hatası yok', errors.length === 0, errors.join(' | '));
w.socket?.disconnect();
finish();
