import { loadPage, until, tick, API } from './page.mjs';

const email = `ui-${Date.now()}@example.com`;
const results = [];
const check = (name, ok, extra = '') =>
  results.push(`${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`);

async function submit(w, formId) {
  w.document
    .getElementById(formId)
    .dispatchEvent(new w.Event('submit', { cancelable: true }));
}

// 1) Kayıt
{
  const { w, navigations, errors } = await loadPage(
    'homePage.html',
    ['api.js', 'homePage.js'],
    {
      storage: { priorvia_users: '[{"email":"x","password":"duz"}]' },
    },
  );
  check(
    'eski priorvia_users temizlendi',
    w.localStorage.getItem('priorvia_users') === null,
  );
  w.document.getElementById('signup-name').value = 'Arayuz Test';
  w.document.getElementById('signup-email').value = email;
  w.document.getElementById('signup-password').value = 'secret123';
  w.document.getElementById('terms-check').checked = true;
  const btn = w.document.querySelector('#signup-form button[type="submit"]');
  const label = btn.textContent;
  await submit(w, 'signup-form');
  await until(() => navigations.length > 0);
  const tok = w.localStorage.getItem('token');
  check(
    'kayıt: gerçek JWT saklandı',
    /^ey[\w-]+\.[\w-]+\.[\w-]+$/.test(tok || ''),
  );
  const u = JSON.parse(w.localStorage.getItem('priorvia_user'));
  check(
    'kayıt: oturum kullanıcısı {id,name,email}',
    !!u.id && u.email === email && u.name === 'Arayuz Test',
  );
  check(
    'kayıt: dashboard.html yönlendirmesi',
    navigations[0] === 'dashboard.html',
  );
  check(
    'kayıt: buton metni korunmuş',
    btn.textContent === 'Oluşturuluyor...' && label.includes('Hesap'),
  );
  check('kayıt: hata yok', errors.length === 0, errors.join('; '));
}

// 2) Aynı e-postayla kayıt → backend 409 mesajı
{
  const { w } = await loadPage('homePage.html', ['api.js', 'homePage.js']);
  w.document.getElementById('signup-name').value = 'Arayuz Test';
  w.document.getElementById('signup-email').value = email;
  w.document.getElementById('signup-password').value = 'secret123';
  w.document.getElementById('terms-check').checked = true;
  const btn = w.document.querySelector('#signup-form button[type="submit"]');
  const label = btn.textContent;
  await submit(w, 'signup-form');
  const err = w.document.getElementById('signup-email-err');
  await until(() => err.textContent !== '');
  check(
    'tekrar kayıt: backend mesajı gösterildi',
    err.textContent === 'Bu e-posta zaten kayıtlı.',
    err.textContent,
  );
  check(
    'tekrar kayıt: buton eski hâline döndü',
    btn.textContent === label && !btn.disabled,
  );
  check('tekrar kayıt: token yok', w.localStorage.getItem('token') === null);
}

// 3) Yanlış şifre → 401, yönlendirme yok
{
  const { w, navigations } = await loadPage('homePage.html', [
    'api.js',
    'homePage.js',
  ]);
  w.document.getElementById('signin-email').value = email;
  w.document.getElementById('signin-password').value = 'yanlis-sifre';
  await submit(w, 'signin-form');
  const err = w.document.getElementById('signin-pw-err');
  await until(() => err.textContent !== '');
  await tick(100);
  check(
    'yanlış şifre: hata gösterildi',
    err.textContent === 'E-posta veya şifre hatalı.',
    err.textContent,
  );
  check(
    'yanlış şifre: yönlendirme yok',
    navigations.length === 0,
    JSON.stringify(navigations),
  );
}

// 4) Doğru giriş
{
  const { w, navigations } = await loadPage('homePage.html', [
    'api.js',
    'homePage.js',
  ]);
  w.document.getElementById('signin-email').value = email;
  w.document.getElementById('signin-password').value = 'secret123';
  await submit(w, 'signin-form');
  await until(() => navigations.length > 0);
  check(
    'giriş: token ve yönlendirme',
    !!w.localStorage.getItem('token') && navigations[0] === 'dashboard.html',
  );
}

// 5) Token varsa ana sayfa doğrudan dashboard'a gider
{
  const { navigations } = await loadPage(
    'homePage.html',
    ['api.js', 'homePage.js'],
    { storage: { token: 'x' } },
  );
  check(
    'token varken ana sayfa → dashboard',
    navigations[0] === 'dashboard.html',
  );
}

// 6) Geçersiz token ile API çağrısı → 401 → oturum silinir, giriş sayfasına dönülür
{
  const { w, navigations } = await loadPage('dashboard.html', ['api.js'], {
    storage: {
      token: 'gecersiz',
      priorvia_user: '{"id":"1","name":"a","email":"b"}',
    },
  });
  let status;
  await w.apiRequest('GET', '/teams/my').catch((e) => (status = e.status));
  check('401: ApiError.status', status === 401);
  check(
    '401: oturum silindi',
    w.localStorage.getItem('token') === null &&
      w.localStorage.getItem('priorvia_user') === null,
  );
  check(
    '401: homePage.html yönlendirmesi',
    navigations.includes('homePage.html'),
  );
}

// 7) Sunucuya ulaşılamazsa anlaşılır mesaj
{
  const { w } = await loadPage('homePage.html', ['api.js']);
  w.API_BASE = 'http://127.0.0.1:1/api';
  let e;
  await w.apiRequest('GET', '/health').catch((x) => (e = x));
  check(
    'ulaşılamaz sunucu: status 0 ve mesaj',
    e.status === 0 && /ulaşılamadı/.test(e.message),
    e.message,
  );
}

console.log(results.join('\n'));
process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
