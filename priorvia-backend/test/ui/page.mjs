// Arayüz sayfalarını jsdom'da, run-ui-tests.ts'in başlattığı test sunucusuna karşı çalıştırır.
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** Arayüz dosyalarının klasörü (depo kökündeki arayüz projesi). */
export const FRONT = path.resolve(
  HERE,
  '../../../YMH212-Yazilim-Gereksinimleri--Priorvia',
);

/**
 * Test sunucusunun API adresi. Yalnızca çalıştırıcı (npm run test:ui) verir;
 * böylece testler yanlışlıkla geliştirme sunucusuna (4000) bağlanamaz.
 */
export const API = process.env.PRIORVIA_UI_API;
if (!API || /:4000\//.test(API)) {
  console.error(
    'Arayüz testleri doğrudan çalıştırılamaz: "npm run test:ui" ile başlatın.\n' +
      'Çalıştırıcı ayrı port ve ayrı veritabanıyla bir test sunucusu açar (PRIORVIA_UI_API).',
  );
  process.exit(2);
}
const API_ORIGIN = API.replace(/\/api\/?$/, '');

export async function loadPage(
  htmlFile,
  scripts,
  { storage = {}, url, setup } = {},
) {
  const navigations = [];
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => {
    if (/navigation/i.test(e.message)) return;
    errors.push(e.message);
  });
  vc.on('error', (...a) => errors.push(a.join(' ')));
  const html = fs
    .readFileSync(path.join(FRONT, htmlFile), 'utf8')
    .replace(/<script[^>]*src=[^>]*><\/script>/g, '');
  const dom = new JSDOM(html, {
    url: url || `http://127.0.0.1:5500/${htmlFile}`,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const w = dom.window;
  for (const [k, v] of Object.entries(storage)) w.localStorage.setItem(k, v);
  w.fetch = (u, o) => fetch(u, o);
  w.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  w.alert = (m) => w.__alerts.push(m);
  w.__alerts = [];
  w.confirm = () => true;
  w.HTMLCanvasElement.prototype.getContext = () => null;
  // jsdom gezinmeyi desteklemiyor: window.location.href = X; atamalarını kaydet
  Object.defineProperty(w, '__nav', { value: navigations });
  if (setup) setup(w);
  for (const s of scripts) {
    const src = fs
      .readFileSync(path.join(FRONT, s), 'utf8')
      .replace(
        /window\.location\.href\s*=\s*([^;]+);/g,
        'window.__nav.push($1);',
      )
      // api.js'teki geliştirme adresi yerine test sunucusu
      .replace(/http:\/\/localhost:4000/g, API_ORIGIN);
    w.eval(src);
  }
  w.document.dispatchEvent(new w.Event('DOMContentLoaded'));
  return { w, dom, navigations, errors };
}

export const tick = (ms = 50) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 4000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await tick(25);
  }
  throw new Error('Kosul zamaninda saglanmadi: ' + fn.toString());
}

/** Sonuç listesi: check(ad, koşul) ve sonunda finish(). */
export function reporter() {
  const results = [];
  return {
    check: (name, ok, extra = '') =>
      results.push(
        `${ok ? 'OK  ' : 'FAIL'} ${name}${extra ? ' — ' + extra : ''}`,
      ),
    finish() {
      console.log(results.join('\n'));
      process.exit(results.some((r) => r.startsWith('FAIL')) ? 1 : 0);
    },
  };
}
