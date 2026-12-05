// Dışa aktarma: proje satırındaki ve Ayarlar'daki düğmeler backend'den dosya indirir.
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

const pm = await register('Aktarim Yonetici');
const vw = await register('Aktarim Izleyici');
const team = await api('POST', '/teams', pm, { name: 'Aktarim Ekibi' });
await api('POST', `/teams/${team.id}/invite`, pm, {
  email: vw.email,
  role: 'VIEWER',
});
const proj = await api('POST', '/projects', pm, {
  name: 'Çalışma Takvimi',
  teamId: team.id,
});
await api('POST', '/tasks', pm, {
  title: 'Şube görüşmesi',
  projectId: proj.id,
});

// İndirilen dosyaları yakala (jsdom'da indirme yok)
const downloads = [];
const { w, errors } = await loadPage(
  'dashboard.html',
  ['api.js', 'dashboard.js'],
  {
    storage: {
      token: vw.token,
      priorvia_user: JSON.stringify({
        id: vw.id,
        name: vw.name,
        email: vw.email,
      }),
      priorvia_team_id: team.id,
    },
    setup: (win) => {
      const blobs = new Map();
      win.URL.createObjectURL = (blob) => {
        const url = `blob:test/${blobs.size}`;
        blobs.set(url, blob);
        return url;
      };
      win.URL.revokeObjectURL = () => {};
      win.HTMLAnchorElement.prototype.click = function () {
        downloads.push({ name: this.download, blob: blobs.get(this.href) });
      };
    },
  },
);
const d = w.document;
await until(() => w.projects.length === 1 && d.body.dataset.role === 'viewer');

const btn = d.querySelector(
  '.db-proj-actions [title="CSV olarak indir (Excel)"]',
);
check(
  'proje satırında CSV indirme düğmesi (VIEWER da görür)',
  btn !== null &&
    !btn.className.includes('requires-') &&
    btn.getAttribute('onclick') === `exportProject('${proj.id}', 'csv')`,
);
// jsdom satır içi onclick çalıştırmaz: düğmenin çağırdığı fonksiyonu çağır
await w.exportProject(proj.id, 'csv');
await until(() => downloads.length === 1);
const date = new Date().toISOString().slice(0, 10);
check(
  'dosya adı sunucudan (Content-Disposition)',
  downloads[0].name === `calisma-takvimi-${date}.csv`,
  downloads[0].name,
);
const bytes = new Uint8Array(await downloads[0].blob.arrayBuffer());
const text = new TextDecoder().decode(bytes);
check(
  'CSV: BOM ve Türkçe içerik',
  bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf &&
    text.includes('Şube görüşmesi;;Yapılacak;Orta;'),
);

// Ayarlar > Veri: proje seçimi ve JSON
w.renderSettings();
const sel = d.getElementById('sttExportProject');
check(
  'Ayarlar: proje listesi dolu',
  sel.value === proj.id && sel.options.length === 1,
);
await w.sttExportJSON();
check(
  'Ayarlar: JSON indirildi',
  downloads.length === 2 &&
    downloads[1].name === `calisma-takvimi-${date}.json`,
);
const json = JSON.parse(await downloads[1].blob.text());
check(
  'JSON: proje ve görev',
  json.project.name === 'Çalışma Takvimi' && json.tasks.length === 1,
);

// Hata: proje silinmişse sunucu mesajı gösterilir, indirme olmaz
await api('DELETE', `/projects/${proj.id}`, pm);
await w.exportProject(proj.id, 'csv');
check(
  'hata: indirme yok, mesaj gösterildi',
  downloads.length === 2 &&
    /bulunamad/i.test(d.getElementById('saveBar')?.textContent || ''),
  d.getElementById('saveBar')?.textContent,
);
check('sayfa hatası yok', errors.length === 0, errors.join(' | '));
w.socket?.disconnect();
finish();
