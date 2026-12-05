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
  priorvia_activity: '[{"text":"eski yerel","color":"green","time":1}]',
});
const txt = (d, id) => d.getElementById(id).textContent;

const pm = await register('Pano Yonetici');
const team = await api('POST', '/teams', pm, { name: 'Pano Ekibi' });
const pA = await api('POST', '/projects', pm, {
  name: 'Alfa',
  teamId: team.id,
});
const pB = await api('POST', '/projects', pm, {
  name: 'Beta',
  teamId: team.id,
});
for (const [projectId, status] of [
  [pA.id, 'TODO'],
  [pA.id, 'DONE'],
  [pA.id, 'IN_PROGRESS'],
  [pB.id, 'DONE'],
]) {
  await api('POST', '/tasks', pm, {
    title: `${status} gorevi`,
    projectId,
    status,
  });
}

const { w, errors } = await loadPage(
  'dashboard.html',
  ['api.js', 'dashboard.js'],
  { storage: session(pm, team.id) },
);
const d = w.document;
await until(() => txt(d, 'statTotal') === '4');
check(
  'tüm projeler: ekip istatistiği (4/1/2/%50)',
  txt(d, 'statInProgress') === '1' &&
    txt(d, 'statDone') === '2' &&
    txt(d, 'statRate') === '%50',
);

const sel = d.getElementById('dashProjectFilter');
sel.value = pA.id;
sel.dispatchEvent(new w.Event('change'));
await until(() => txt(d, 'statTotal') === '3');
check(
  'proje seçili: proje istatistiği (3/1/1/%33)',
  txt(d, 'statInProgress') === '1' &&
    txt(d, 'statDone') === '1' &&
    txt(d, 'statRate') === '%33',
);

// Aktivite: backend akışı, eski yerel kayıt yok
await until(
  () => d.querySelectorAll('#activityList .db-activity-item').length > 0,
);
const actText = txt(d, 'activityList');
check(
  'aktivite: backend kayıtları ve kullanıcı adı',
  actText.includes('"DONE gorevi" görevi oluşturuldu') &&
    actText.includes('Pano Yonetici'),
);
check(
  'aktivite: eski yerel kayıt gösterilmiyor',
  !actText.includes('eski yerel'),
);
check(
  'aktivite: en fazla 8 kayıt',
  d.querySelectorAll('#activityList .db-activity-item').length <= 8,
);

// Sürükle-bırak sonrası istatistik ve aktivite yenilenir
const todo = w.tasks.find((t) => t.title === 'TODO gorevi');
w.dragId = todo.id;
w.onDrop({ preventDefault() {} }, 'done');
await until(
  () =>
    txt(d, 'statDone') === '2' &&
    txt(d, 'activityList').includes(
      '"TODO gorevi" görevi "Tamamlandı" durumuna taşındı',
    ),
);
check(
  'taşıma sonrası istatistik (%67) ve aktivite yenilendi',
  txt(d, 'statRate') === '%67',
);

// İstek sayısı: art arda render'lar tek istatistik isteğine iner
let statCalls = 0;
const origFetch = w.fetch;
w.fetch = (u, o) => {
  if (String(u).includes('/stats/')) statCalls++;
  return origFetch(u, o);
};
w.render();
w.render();
w.render();
await tick(400);
w.fetch = origFetch;
check(
  'art arda render → tek istatistik isteği',
  statCalls === 1,
  String(statCalls),
);
check('sayfa hatası yok', errors.length === 0, errors.join(' | '));

console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
