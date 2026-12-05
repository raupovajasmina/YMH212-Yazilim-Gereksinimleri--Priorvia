import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import { FRONT, API } from './page.mjs';
const css = fs.readFileSync(FRONT + '/priorvia.css', 'utf8');
const dom = new JSDOM(
  `<html><head><style>${css}</style></head><body><button id="inv" class="btn-primary requires-pm">x</button><button id="np" class="btn-primary requires-editor">y</button></body></html>`,
);
const { document: d, getComputedStyle: cs } = dom.window;
const show = () => ({
  pm: cs(d.getElementById('inv')).display !== 'none',
  editor: cs(d.getElementById('np')).display !== 'none',
});
const out = {};
out.none = show();
for (const r of ['pm', 'member', 'viewer']) {
  d.body.dataset.role = r;
  out[r] = show();
}
console.log(JSON.stringify(out));
const ok =
  !out.none.pm &&
  !out.none.editor &&
  out.pm.pm &&
  out.pm.editor &&
  !out.member.pm &&
  out.member.editor &&
  !out.viewer.pm &&
  !out.viewer.editor;
console.log(
  ok ? 'OK   role göre görünürlük (CSS)' : 'FAIL role göre görünürlük',
);
