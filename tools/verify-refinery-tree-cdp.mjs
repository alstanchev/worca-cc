#!/usr/bin/env node
// tools/verify-refinery-tree-cdp.mjs — headless-Chrome proof of the Refinery tree pane (the full-height left pane drawn like
// the Runs list). It starts its own server (a fresh HOME and WORCA_HOME, the refinery flag, the sample board; never port 4317
// or ~/.worca-cc), then for light and dark, at 1440x900, 1024x768 and 700x800, in PO and Developer mode, on a deep feature
// (8, at 1440x300 so the tree scrolls) and a short one (12) it measures the edges, the two scrolls, the colours, the handle,
// the rail and the narrow stack. Screenshots go to the scratch folder, and their md5s must all differ. NOT part of `npm test`:
// it needs Chrome. Run: node tools/verify-refinery-tree-cdp.mjs   (CHROME_BIN, CDP_PORT, SHOTS_DIR optional)
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
if (!existsSync(CHROME)) { console.error(`no Chrome at ${CHROME} - set CHROME_BIN`); process.exit(1); }
const CDP_PORT = Number(process.env.CDP_PORT || 9347);
const T0 = Date.now();
const log = (m) => process.stderr.write(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let chrome = null; let server = null; let scratch = null; let profile = null; let failed = 0;
async function shutdown(code) {
  try { chrome?.kill('SIGKILL'); } catch {}
  try { server?.kill('SIGTERM'); } catch {}
  if (profile) { try { await rm(profile, { recursive: true, force: true }); } catch {} }
  if (scratch && !process.env.SHOTS_DIR) { try { await rm(scratch, { recursive: true, force: true }); } catch {} }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']) process.on(sig, (e) => { if (e?.stack) console.error(e.stack); shutdown(1); });
const check = (ok, what, detail = '') => { if (ok) log(`ok   ${what}`); else { failed += 1; log(`FAIL ${what}${detail ? ` — ${detail}` : ''}`); } };

const freePort = () => new Promise((res, rej) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); s.on('error', rej); });
scratch = process.env.SHOTS_DIR || await mkdtemp(path.join(tmpdir(), 'worca-rf-tree-'));
await mkdir(scratch, { recursive: true });
const home = path.join(scratch, 'home');
await mkdir(home, { recursive: true });
const PORT = await freePort();
server = spawn(process.execPath, [fileURLToPath(new URL('../ui/server.mjs', import.meta.url))], { stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, PORT: String(PORT), HOME: home, USERPROFILE: home, WORCA_HOME: path.join(home, '.worca-cc'), GIT_CONFIG_GLOBAL: '/dev/null',
    WORCA_FLAGS: 'refinery', WORCA_MOCK: '1', WORCA_TEST_ALLOW_HOME_FALLBACK: '1' } });
log(`server pid ${server.pid} on ${PORT}`);
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 100; i++) { try { if ((await fetch(`${base}/api/refinery`)).ok) break; } catch {} await sleep(200); }

profile = await mkdtemp(path.join(scratch, 'profile-'));
chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run',
  '--no-default-browser-check', '--use-mock-keychain', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'] });
let wsUrl = null;
for (let i = 0; i < 240 && !wsUrl; i++) {
  try { const page = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json()).find((t) => t.type === 'page' && t.webSocketDebuggerUrl); if (page) wsUrl = page.webSocketDebuggerUrl; else await sleep(200); } catch { await sleep(250); }
}
if (!wsUrl) { console.error('no devtools target'); await shutdown(1); }
const ws = new WebSocket(wsUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let msgId = 0; const pending = new Map(); const errors = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id != null) { const p = pending.get(m.id); pending.delete(m.id); if (p) (m.error ? p.rej(new Error(JSON.stringify(m.error))) : p.res(m.result)); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
};
const cdp = (method, params = {}, ms = 20000) => new Promise((res, rej) => {
  const id = ++msgId;
  const to = setTimeout(() => { pending.delete(id); rej(new Error(`CDP TIMEOUT ${method}`)); }, ms);
  pending.set(id, { res: (v) => { clearTimeout(to); res(v); }, rej: (er) => { clearTimeout(to); rej(er); } });
  ws.send(JSON.stringify({ id, method, params }));
});
async function ev(expr) {
  const r = await cdp('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(`EVAL: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}\n${expr}`);
  return r.result.value;
}
async function waitFor(expr, what, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await ev(expr)) return true; await sleep(120); }
  throw new Error(`timed out waiting for ${what}`);
}
await cdp('Runtime.enable'); await cdp('Page.enable');

const shots = new Map();
async function shot(name) {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, 60000);
  const buf = Buffer.from(data, 'base64');
  await writeFile(path.join(scratch, `${name}.png`), buf);
  const md5 = createHash('md5').update(buf).digest('hex');
  const same = [...shots].find(([, h]) => h === md5);
  check(!same, `screenshot ${name} differs from the others`, same ? `same as ${same[0]}` : '');
  shots.set(name, md5);
}
const view = (w, h, scheme) => Promise.all([
  cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
  cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })]);
const $ = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
const box = (sel) => ev(`(() => { const e = ${$(sel)}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom, r: r.right }; })()`);
const css = (sel, prop) => ev(`getComputedStyle(${$(sel)})[${JSON.stringify(prop)}]`);
const near = (a, b, tol = 0.5) => Math.abs(a - b) <= tol;
async function open(n, mode) {
  await ev(`location.hash = '#refinery/${n}'; 0`);
  await waitFor(`!!${$('.rf-page')}`, `feature ${n}`);
  const label = mode === 'dev' ? 'Developer' : 'PO';
  const current = await ev(`!![...document.querySelectorAll('.rf-page .seg[aria-label="Mode"] button')].find((b) => b.getAttribute('aria-pressed') === 'true' && /${mode === 'dev' ? 'Developer' : 'PO'}/.test(b.textContent))`);
  if (!current) await ev(`[...document.querySelectorAll('.rf-page .seg[aria-label="Mode"] button')].find((b) => /${mode === 'dev' ? 'Developer' : 'PO'}/.test(b.textContent)).click(); 0`);
  await sleep(150);
  return label;
}
async function wheel(x, y, dy) { await cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy }); await sleep(120); }
async function press(key, code) { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code }); }

// ---- the page
await view(1440, 900, 'light');
await cdp('Page.navigate', { url: base });
await waitFor('document.readyState === "complete"', 'load');
await sleep(500);
// The welcome dialog, and the setup wizard it can lead to: press their visible Skip buttons until none shows.
const skipVisible = `[...document.querySelectorAll('button.ob-skip, button')].find((b) => b.offsetParent && /^Skip( all)?$/.test(b.textContent.trim()))`;
for (let i = 0; i < 40; i++) {
  if (await ev(`!!${skipVisible}`)) { await ev(`${skipVisible}.click(); 0`); await sleep(400); } else if (i > 12) break; else await sleep(150);
}
await ev(`localStorage.removeItem('worca.refinery.treeWidth'); localStorage.removeItem('worca.refinery.tree'); 0`);

for (const scheme of ['light', 'dark']) for (const mode of ['po', 'dev']) {
  const tag = `${scheme}-${mode}`;
  // wide, deep feature
  await view(1440, 300, scheme);
  await open(8, mode);
  await waitFor(`!!${$('.rf-page.is-panes')}`, 'the panes layout');
  const host = await box('#refinery-host'); const tree = await box('.rf-page.is-panes > .rf-tree');
  check(near(tree.y, host.y) && near(tree.b, host.b) && near(tree.x, host.x), `${tag}: the tree is the host's full height, flush left`, JSON.stringify({ host, tree }));
  check(await css('.rf-page.is-panes > .rf-tree', 'borderTopLeftRadius') === '0px' && await css('.rf-page.is-panes > .rf-tree', 'borderRightWidth') === '1px'
    && await css('.rf-page.is-panes > .rf-tree', 'borderTopWidth') === '0px' && await css('.rf-page.is-panes > .rf-tree', 'borderLeftWidth') === '0px', `${tag}: no radius, a right line only`);
  if (mode === 'dev') {
    const sc = await ev(`({ body: ${$('.rf-tree-body')}.scrollHeight - ${$('.rf-tree-body')}.clientHeight, doc: document.scrollingElement.scrollTop, host: ${$('#refinery-host')}.scrollTop })`);
    check(sc.body > 0, `${tag}: the tree body scrolls on the deep feature`, JSON.stringify(sc));
    await wheel(350, 200, 150);
    const a = await ev(`({ t: ${$('.rf-tree-body')}.scrollTop, m: ${$('.rf-main')}.scrollTop, d: document.scrollingElement.scrollTop, h: ${$('#refinery-host')}.scrollTop })`);
    check(a.t > 0 && a.m === 0 && a.d === 0 && a.h === 0, `${tag}: wheel on the tree moves only the tree`, JSON.stringify(a));
    await wheel(900, 200, 150);
    const b = await ev(`({ t: ${$('.rf-tree-body')}.scrollTop, m: ${$('.rf-main')}.scrollTop, d: document.scrollingElement.scrollTop, h: ${$('#refinery-host')}.scrollTop })`);
    check(b.t === a.t && b.d === 0 && b.h === 0, `${tag}: wheel on the main pane leaves the tree and the page`, JSON.stringify(b));
    const before = await ev(`${$('.rf-tree-body')}.scrollTop`);
    await ev(`[...document.querySelectorAll('.rf-tree [data-row]')].find((x) => x.dataset.row === 'SWR-8-2').click(); 0`);
    await sleep(100);
    await ev(`${$('.rf-fold')}.click(); 0`);
    await sleep(100);
    const after = await ev(`${$('.rf-tree-body')}.scrollTop`);
    const room = await ev(`${$('.rf-tree-body')}.scrollHeight - ${$('.rf-tree-body')}.clientHeight`);
    check(after === Math.min(before, room), `${tag}: a click and a fold keep the tree's scroll (to what is left of it)`, `${before} -> ${after}, room ${room}`);
    await ev(`${$('.rf-fold')}.click(); 0`);
    const cut = await ev(`[...document.querySelectorAll('.rf-tree .rf-state')].filter((x) => { const r = document.createRange(); r.selectNodeContents(x); const words = r.getBoundingClientRect().width; return words === 0 || words > x.getBoundingClientRect().width + 0.05; }).map((x) => x.textContent)`);
    check(cut.length === 0, `${tag}: every state is readable at the default width`, cut.join(', '));
    // the 280px rule on the deepest row
    await ev(`${$('#refinery-host .runs-resize')}.focus(); 0`);
    await press('Home', 36);
    for (let i = 0; i < 6; i++) await press('ArrowLeft', 37);
    await sleep(150);
    const narrow = await ev(`(() => { const rows = [...document.querySelectorAll('.rf-tree .rf-node:not(.rf-foldline)')]; const deep = rows.sort((p, q) => q.dataset.path.split('/').length - p.dataset.path.split('/').length)[0];
      const t = document.querySelector('.rf-tree').getBoundingClientRect(); const m = deep.querySelector('.rf-mark').getBoundingClientRect(); const id = deep.querySelector('.rf-id').getBoundingClientRect(); const st = deep.querySelector('.rf-stmt').getBoundingClientRect();
      return { path: deep.dataset.path, tw: t.width, markIn: m.left >= t.left && m.right <= t.right, idIn: id.right <= t.right, stmt: st.width }; })()`);
    check(near(narrow.tw, 281, 1.5) && narrow.markIn && narrow.idIn && narrow.stmt >= 24, `${tag}: at the minimum width the deepest row keeps mark, id and ≥24px of statement`, JSON.stringify(narrow));
    const last = await ev(`(() => { const k = [...document.querySelectorAll('.rf-kids')].pop(); const b = k.lastElementChild; return getComputedStyle(b, '::after').content; })()`);
    check(last === 'none', `${tag}: the last branch ends the trunk`, last);
    await press('Home', 36);
  }
  // selected row colour against a Runs list selected row
  await ev(`[...document.querySelectorAll('.rf-tree [data-row]')][0].click(); 0`);
  await sleep(100);
  const sel = await css('.rf-node.is-current', 'backgroundColor');
  await ev(`location.hash = '#running'; 0`);
  await sleep(500);
  const runsSel = await ev(`(() => { const t = document.createElement('div'); t.style.background = 'var(--row-list-selected)'; document.body.append(t); const c = getComputedStyle(t).backgroundColor; t.remove(); return c; })()`);
  check(sel === runsSel, `${tag}: a selected row is the Runs list's selected fill`, `${sel} vs ${runsSel}`);
  await ev(`location.hash = '#refinery/8'; 0`);
  await waitFor(`!!${$('.rf-page.is-panes')}`, 'back on the page');
  await shot(`${tag}-1440x300-f8`);

  await view(1440, 900, scheme);
  await open(12, mode);
  await sleep(200);
  const h2 = await box('#refinery-host'); const t2 = await box('.rf-page.is-panes > .rf-tree');
  check(near(t2.y, h2.y) && near(t2.b, h2.b), `${tag}: the short tree still fills the height`, JSON.stringify({ h2, t2 }));
  await shot(`${tag}-1440x900-f12`);

  await view(1024, 768, scheme);
  await open(10, mode);
  await sleep(200);
  const h3 = await box('#refinery-host'); const t3 = await box('.rf-page.is-panes > .rf-tree');
  check(!!t3 && near(t3.b, h3.b), `${tag}: 1024 wide still two panes, full height`);
  await shot(`${tag}-1024x768-f10`);

  // narrow stack
  await view(700, 800, scheme);
  await open(10, mode);
  await sleep(300);
  const st = await ev(`({ handle: !!${$('#refinery-host .runs-resize')}, panes: !!${$('.is-panes')}, split: !!${$('.rf-split')}, order: ${$('.rf-topline')}.compareDocumentPosition(${$('.rf-split')}) & 4, back: !!${$('.rf-totree')} })`);
  check(!st.handle && !st.panes && st.split && st.order && st.back, `${tag}: at 700px the page stacks, no handle, "Back to the tree"`, JSON.stringify(st));
  await shot(`${tag}-700x800-f10`);
}

// handle, remembered width, rail (light, wide)
await view(1440, 900, 'light');
await open(10, 'dev');
const runsKeyBefore = await ev(`localStorage.getItem('worca-cc.runs.listWidth')`);
const h0 = await box('.rf-page.is-panes > .rf-tree');
const hb = await box('.rf-tree > .runs-resize');
const x0 = hb.x + hb.w / 2; const y0 = hb.y + 100;
await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1 });
await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + 60, y: y0, button: 'left' });
check(await ev(`${$('#refinery-host')}.classList.contains('is-resizing')`), 'dragging marks the host');
await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x0 + 60, y: y0, button: 'left', clickCount: 1 });
await sleep(150);
const h1 = await box('.rf-page.is-panes > .rf-tree');
check(near(h1.w, h0.w + 60, 1.5), 'a drag of +60px widens the tree by 60px', `${h0.w} -> ${h1.w}`);
await cdp('Page.reload'); await waitFor(`!!${$('.rf-page.is-panes')}`, 'reload');
await sleep(300);
const h2w = await box('.rf-page.is-panes > .rf-tree');
check(near(h2w.w, h1.w, 1.5), 'the width is kept after a reload', `${h1.w} -> ${h2w.w}`);
await ev(`${$('#refinery-host .runs-resize')}.focus(); 0`);
await press('Home', 36);
await sleep(150);
const h3w = await box('.rf-page.is-panes > .rf-tree');
check(near(h3w.w, 340, 1), 'Home resets to 340px', String(h3w.w));
check(await ev(`localStorage.getItem('worca-cc.runs.listWidth')`) === runsKeyBefore, "the Runs list's own width key is untouched");
await ev(`${$('.rf-tree-toggle')}.click(); 0`);
await sleep(200);
const rail = await box('.rf-page.is-panes > .rf-tree'); const hh = await box('#refinery-host');
check(near(rail.w, 45, 1.5) && near(rail.b, hh.b) && near(rail.y, hh.y), 'the collapsed rail is 44px (+ its line) and full height', JSON.stringify(rail));
await shot('rail-1440x900-f10');
await ev(`${$('.rf-tree-toggle')}.click(); 0`);

check(errors.length === 0, 'no page exceptions', errors.slice(0, 3).join(' | '));
log(`screenshots in ${scratch}`);
log(failed ? `${failed} check(s) failed` : 'all checks passed');
await shutdown(failed ? 1 : 0);
