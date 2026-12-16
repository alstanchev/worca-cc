#!/usr/bin/env node
// tools/verify-refinery-walkthrough-cdp.mjs — headless-Chrome proof of the Refinery walkthrough. It starts its own server
// (a fresh HOME and WORCA_HOME, its own port, one seeded Refinery card; never port 4317 or ~/.worca-cc), turns the refinery
// flag on and presses the whole path with real mouse clicks at the lit button's place: 1440x900 light and dark, 1280x720
// and 1000x800. At every step it measures the lit button, the balloon and the dim and takes a picture. Then it leaves by
// every exit, at a page step and at a chat step, and compares the server's board file with the one it started from.
// NOT part of `npm test`: it needs Chrome. Run: node tools/verify-refinery-walkthrough-cdp.mjs   (CHROME_BIN, SHOTS_DIR optional)
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { seedFeatures } from '../src/core/refinery/seed.mjs';

const CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium-browser', '/usr/bin/chromium'];
const CHROME = process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p)) || CHROME_PATHS[0];
const SANDBOX = process.env.CHROME_NO_SANDBOX === '1' || process.getuid?.() === 0 ? ['--no-sandbox', '--disable-dev-shm-usage'] : [];
if (!existsSync(CHROME)) { console.error(`no Chrome at ${CHROME} - set CHROME_BIN`); process.exit(1); }
const T0 = Date.now();
const log = (m) => process.stderr.write(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${m}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let chrome = null; let server = null; let scratch = null; let profile = null; let failed = 0;
async function shutdown(code) {
  try { chrome?.kill('SIGKILL'); } catch { /* gone */ }
  try { server?.kill('SIGTERM'); } catch { /* gone */ }
  if (profile) { try { await rm(profile, { recursive: true, force: true }); } catch { /* leave it */ } }
  if (scratch && !process.env.SHOTS_DIR) { try { await rm(scratch, { recursive: true, force: true }); } catch { /* leave it */ } }
  process.exit(code);
}
for (const sig of ['SIGINT', 'SIGTERM', 'uncaughtException', 'unhandledRejection']) process.on(sig, (e) => { if (e?.stack) console.error(e.stack); shutdown(1); });
const check = (ok, what, detail = '') => { if (ok) log(`ok   ${what}`); else { failed += 1; log(`FAIL ${what}${detail ? ` — ${detail}` : ''}`); } };
const freePort = () => new Promise((res, rej) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); s.on('error', rej); });
const md5 = (buf) => createHash('md5').update(buf).digest('hex');

// The path: what is lit, and what the balloon says.
const PATH = [
  ['New need', 'Start here. This is a practice board: nothing is saved.'],
  ['Add and interview', 'You say what is needed. Chat asks the rest.'],
  ['Answer', 'Chat asks and suggests an answer.'],
  ['Apply', 'Chat writes the requirement. You decide.'],
  ['Agree stakeholder requirements', 'Every check passes, so the PO can agree.'],
  ['Developer', 'Now the developer takes over.'],
  ['Pick up', 'Pick up the feature.'],
  ['Derive in Chat', 'Let Chat derive what has to be built.'],
  ['Apply', 'One system and one software requirement.'],
  ['Agree software requirements', 'Each one traces back to the need.'],
  ['Draft in Chat', 'Let Chat plan the work.'],
  ['Apply', 'One task covers it.'],
  ['Save', 'Choose where it is built.'],
  ['Create tasks', 'The plan is complete.'],
  ['Go to T-1-1', 'Open the task.'],
  ['Start work', 'Hand it to Worca.'],
  ['Start', 'Worca gets the requirement with the task.'],
  ['Work is done', 'The task is built.'],
  ['Go to SYR-1-1', 'Now check what was built.'],
  ['Passed', 'Write down what you saw.'],
  ['Go to SWR-1-1', 'And the next one.'],
  ['Passed', 'This one works too.'],
  ['Verification done', 'Both are verified.'],
  ['PO', 'Back to the PO.'],
  ['Go to STR-1-1', 'Is it what you asked for?'],
  ['Accept', 'Yes, it is.'],
  ['Accept feature', 'Accept the feature.'],
];
/** The fields a step shows filled in: the balloon must not lie over them. */
const FILLED = {
  2: ['.rf-newneed [name=title]', '.rf-newneed [name=need]'],
  3: ['.rf-wt-chat .chat-q-input'],
  4: ['.rf-wt-chat .ask-rfcard-changes'],
  9: ['.rf-wt-chat .ask-rfcard-changes'],
  12: ['.rf-wt-chat .ask-rfcard-changes'],
  13: ['#refinery-walkthrough form.rf-project select', '#refinery-walkthrough form.rf-project [name=startBranch]'],
  20: ['#refinery-walkthrough .rf-item [name=evidence]'],
  22: ['#refinery-walkthrough .rf-item [name=evidence]'],
  26: ['#refinery-walkthrough .rf-item [name=evidence]'],
};

scratch = process.env.SHOTS_DIR || await mkdtemp(path.join(tmpdir(), 'worca-rf-walkthrough-'));
await mkdir(scratch, { recursive: true });
const home = await mkdtemp(path.join(scratch, 'home-'));
const worcaHome = path.join(home, '.worca-cc');
const boardFile = path.join(worcaHome, '.worca-cc', 'refinery.json');
await mkdir(path.dirname(boardFile), { recursive: true });
const seeded = seedFeatures().slice(0, 1);
await writeFile(boardFile, JSON.stringify({ version: 1, next: Math.max(...seeded.map((f) => f.n)) + 1, features: seeded }));
const boardBefore = md5(await readFile(boardFile));

const PORT = await freePort();
const env = { ...process.env, PORT: String(PORT), HOME: home, USERPROFILE: home, WORCA_HOME: worcaHome, GIT_CONFIG_GLOBAL: '/dev/null', WORCA_MOCK: '1', WORCA_TEST_ALLOW_HOME_FALLBACK: '1' };
delete env.WORCA_FLAGS;   // a flag named there is locked, and one of the exits is turning the flag off
server = spawn(process.execPath, [fileURLToPath(new URL('../ui/server.mjs', import.meta.url))], { stdio: ['ignore', 'ignore', 'ignore'], env });
log(`server pid ${server.pid} on ${PORT}`);
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 150; i++) { try { if ((await fetch(`${base}/api/flags`)).ok) break; } catch { /* not up yet */ } await sleep(200); }
const flag = async (on) => {
  const res = await fetch(`${base}/api/flags`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refinery: on }) });
  if (!res.ok) throw new Error(`PATCH /api/flags ${on}: ${res.status} ${await res.text()}`);
};
await flag(true);
const apiBefore = JSON.stringify(await (await fetch(`${base}/api/refinery`)).json());

const CDP_PORT = await freePort();
profile = await mkdtemp(path.join(scratch, 'profile-'));
chrome = spawn(CHROME, ['--headless=new', ...SANDBOX, `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run',
  '--no-default-browser-check', '--use-mock-keychain', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore'] });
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
  while (Date.now() < end) { if (await ev(expr)) return true; await sleep(100); }
  const state = await ev(`JSON.stringify({ hash: location.hash, line: document.querySelector('.guide-text')?.textContent, focus: document.activeElement?.outerHTML?.slice(0, 300) })`);
  throw new Error(`timed out waiting for ${what}: ${state}`);
}
await cdp('Runtime.enable'); await cdp('Page.enable');
const view = (w, h, scheme) => Promise.all([
  cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }),
  cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] })]);

/** A PNG as `{ w, h, lum(x, y) }` (8-bit RGB or RGBA, not interlaced: what Chrome's screenshots are). */
function decodePng(buf) {
  let at = 8; let w = 0; let h = 0; let bpp = 0; const idat = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at); const type = buf.toString('ascii', at + 4, at + 8); const d = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = d[9] === 6 ? 4 : 3; }
    if (type === 'IDAT') idat.push(d);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)); const stride = w * bpp; const px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)]; const src = y * (stride + 1) + 1; const dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[dst + x - bpp] : 0; const b = y ? px[dst - stride + x] : 0; const c = y && x >= bpp ? px[dst - stride + x - bpp] : 0;
      let add = 0;
      if (filter === 1) add = a; else if (filter === 2) add = b; else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[dst + x] = (raw[src + x] + add) & 255;
    }
  }
  return { w, h, lum: (x, y) => { const i = y * stride + x * bpp; return 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]; } };
}
/** The brightest `size`-px block's mean luminance, over the blocks `keep` accepts. */
function brightest(img, size, keep) {
  let best = { v: -1, x: 0, y: 0 };
  for (let y = 0; y + size <= img.h; y += size) for (let x = 0; x + size <= img.w; x += size) {
    if (!keep({ left: x, top: y, right: x + size, bottom: y + size })) continue;
    let sum = 0;
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) sum += img.lum(x + i, y + j);
    const v = sum / (size * size);
    if (v > best.v) best = { v, x, y };
  }
  return best;
}
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const inside = (a, b) => a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
const grow = (r, by) => ({ left: r.left - by, top: r.top - by, right: r.right + by, bottom: r.bottom + by });

async function click(x, y) {
  await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}
async function key(k, code, text) {
  await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: k, windowsVirtualKeyCode: code, ...(text ? { text } : {}) });
  await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: k, windowsVirtualKeyCode: code });
}
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; })()`);
const litIs = (i) => `document.querySelector('.guide-text')?.textContent === ${JSON.stringify(PATH[i][1])} && document.querySelector('.guide-ring:not([hidden])') && document.activeElement?.textContent.trim() === ${JSON.stringify(PATH[i][0])}`;
async function at(i) {
  await waitFor(`!!(${litIs(i)})`, `step ${i + 1} (${PATH[i][0]})`);
  await sleep(450);   // the Chat card's entrance and the ring's placement
}
async function pressLit() {
  const r = await rectOf('document.activeElement');
  await click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
}
async function start() {
  await ev(`location.hash = '#refinery'; 0`);
  await waitFor(`!!document.querySelector('#refinery-host .rf-wt-open')`, 'the Walkthrough button');
  await sleep(300);
  const r = await rectOf(`document.querySelector('#refinery-host .rf-wt-open')`);
  await click((r.left + r.right) / 2, (r.top + r.bottom) / 2);
  await at(0);
}
/** What the walkthrough shows, for "nothing changed". */
const picture = () => ev(`JSON.stringify([location.hash, document.querySelector('#refinery-walkthrough')?.innerHTML, [...document.querySelectorAll('#refinery-walkthrough input, #refinery-walkthrough textarea, #refinery-walkthrough select')].map((x) => x.value)])`);

const shots = new Map();
async function shot(name) {
  const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, 60000);
  const buf = Buffer.from(data, 'base64');
  await writeFile(path.join(scratch, `${name}.png`), buf);
  const h = md5(buf);
  const same = [...shots].find(([, x]) => x === h);
  check(!same, `screenshot ${name} differs from the others`, same ? `same as ${same[0]}` : '');
  shots.set(name, h);
  return decodePng(buf);
}

async function measure(tag, i, vw, vh) {
  const n = i + 1; const name = `${tag}-${String(n).padStart(2, '0')}`;
  const lit = await rectOf('document.activeElement');
  const balloon = await rectOf(`document.querySelector('.guide-balloon:not([hidden])')`);
  check(!!lit && inside(lit, { left: 0, top: 0, right: vw, bottom: vh }), `${name}: "${PATH[i][0]}" is all in view`, JSON.stringify(lit));
  check(!!balloon && inside(balloon, { left: 0, top: 0, right: vw, bottom: vh }), `${name}: the balloon is all in view`, JSON.stringify(balloon));
  check(!!balloon && !overlap(balloon, lit), `${name}: the balloon does not cover the button`, JSON.stringify({ balloon, lit }));
  for (const sel of FILLED[n] || []) {
    const field = await rectOf(`document.querySelector(${JSON.stringify(sel)})`);
    check(!!field && !!balloon && !overlap(balloon, field), `${name}: the balloon does not cover ${sel}`, JSON.stringify({ balloon, field }));
  }
  const onTop = await ev(`(() => { const e = document.activeElement; const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e === t || e.contains(t); })()`);
  check(onTop, `${name}: nothing lies over the button`);
  check(await ev(`!document.querySelector('#refinery-walkthrough .rf-msg')?.textContent`), `${name}: no error line`);
  const img = await shot(name);
  const hole = grow(lit, 6);
  const litBest = brightest(img, 4, (b) => inside(b, hole));
  const ring = grow(lit, 24);   // the ring and its halo
  const restBest = brightest(img, 12, (b) => !overlap(b, ring) && !overlap(b, grow(balloon, 16)));
  check(litBest.v > restBest.v, `${name}: nothing outside the light is as bright`, `lit ${litBest.v.toFixed(0)}, outside ${restBest.v.toFixed(0)} at ${restBest.x},${restBest.y}`);
}

async function shutOut(name) {
  const before = await picture();
  const lit = await rectOf('document.activeElement');
  await click(8, 300);                                  // Worca's sidebar
  await click(Math.min(lit.right + 60, 900), 8);        // Worca's header
  await click(lit.left - 40 > 0 ? lit.left - 40 : lit.right + 40, lit.bottom + 120);   // the page
  await key('Tab', 9); await key('Tab', 9);
  await key('x', 88, 'x'); await key('/', 191, '/');
  await sleep(300);
  check(await picture() === before, `${name}: a click beside the button, Tab and typing change nothing`);
  check(await ev(`!!(document.activeElement?.closest('#refinery-walkthrough'))`), `${name}: the focus is still on the lit button after two Tabs`);
}

await view(1440, 900, 'light');
await cdp('Page.navigate', { url: base });
await waitFor('document.readyState === "complete"', 'load');
await sleep(500);
// The welcome dialog, and the setup wizard it can lead to: press their visible Skip buttons until none shows.
const skipVisible = `[...document.querySelectorAll('button.ob-skip, button')].find((b) => b.offsetParent && /^Skip( all)?$/.test(b.textContent.trim()))`;
for (let i = 0; i < 40; i++) {
  if (await ev(`!!${skipVisible}`)) { await ev(`${skipVisible}.click(); 0`); await sleep(400); } else if (i > 12) break; else await sleep(150);
}

const RUNS = [['light-1440x900', 1440, 900, 'light'], ['dark-1440x900', 1440, 900, 'dark'], ['light-1280x720', 1280, 720, 'light'], ['light-1000x800', 1000, 800, 'light']];
const only = process.env.ONLY || '';
for (const [tag, vw, vh, scheme] of RUNS) {
  if (only && !only.split(',').includes(tag)) continue;
  log(`---- ${tag}`);
  await view(vw, vh, scheme);
  await start();
  for (let i = 0; i < PATH.length; i++) {
    await at(i);
    await measure(tag, i, vw, vh);
    if (i === 3 || i === 4) await shutOut(`${tag}-${String(i + 1).padStart(2, '0')}`);
    await pressLit();
    if (i === 16) {
      await waitFor(`document.querySelector('.guide-text')?.textContent === 'Worca is building it.'`, 'the run line');
      check(await ev(`document.querySelector('.guide-ring').hidden`), `${tag}: nothing is lit while the run plays`);
      await sleep(300);
      await shot(`${tag}-17b-running`);
    }
  }
  await waitFor(`document.activeElement?.textContent === 'Open my board'`, 'the end card');
  await sleep(450);
  check(await ev(`document.querySelector('.rf-wt-end')?.textContent.includes('Done. One need, built and accepted.')`), `${tag}: the end card says it is done`);
  check(await ev(`document.querySelector('.guide-balloon').hidden`), `${tag}: no balloon at the end`);
  await shot(`${tag}-28-end`);
  await pressLit();
  await waitFor(`location.hash === '#refinery' && !document.querySelector('#refinery-walkthrough') && !document.querySelector('.guide-layer')`, 'the board again');
  check(true, `${tag}: Open my board ends it on the person's own board`);
}

if (!process.env.SKIP_EXITS) {
  log('---- exits');
  await view(1440, 900, 'light');
  await ev(`localStorage.setItem('worca.refinery.mode', 'dev'); localStorage.setItem('worca.refinery.layout', 'list'); location.hash = '#refinery'; 0`);
  await cdp('Page.reload');
  await sleep(1500);   // an evaluate sent while the old page goes away is refused
  await waitFor(`document.readyState === 'complete' && !!document.querySelector('#refinery-host .rf-wt-open')`, 'the board');
  await sleep(500);
  if (!await ev(`document.body.classList.contains('ask-side-open')`)) {
    await ev(`document.getElementById('topnav-ask').click(); 0`);
    await waitFor(`document.body.classList.contains('ask-side-open')`, 'the side chat');
  }
  const choices = () => ev(`JSON.stringify(Object.keys(localStorage).filter((k) => k.startsWith('worca.refinery.')).sort().map((k) => [k, localStorage.getItem(k)]))`);
  const exits = {
    Leave: async () => { const r = await rectOf(`document.querySelector('.guide-skip')`); await click((r.left + r.right) / 2, (r.top + r.bottom) / 2); },
    Esc: () => key('Escape', 27),
    Back: async () => {
      const h = await cdp('Page.getNavigationHistory');
      await cdp('Page.navigateToHistoryEntry', { entryId: h.entries[h.currentIndex - 1].id });
    },
    'another page': () => ev(`location.hash = '#running'; 0`),
    'the flag off': () => flag(false),
  };
  for (const [how, leave] of Object.entries(exits)) for (const step of [5, 4]) {
    const name = `${how} at step ${step}`;
    await ev(`location.hash = '#refinery'; 0`);
    await waitFor(`!!document.querySelector('#refinery-host .rf-wt-open')`, 'the Walkthrough button');
    const before = await choices();
    check(await ev(`document.body.classList.contains('ask-side-open')`), `${name}: the side chat is open before`);
    await start();
    check(await ev(`!document.body.classList.contains('ask-side-open') && document.getElementById('topnav-ask').hidden`), `${name}: the side chat is hidden while it runs`);
    for (let i = 0; i < step - 1; i++) { await at(i); await pressLit(); }
    await at(step - 1);
    await leave();
    await waitFor(`!document.querySelector('#refinery-walkthrough') && !document.querySelector('.guide-layer')`, `${name}: it is gone`);
    check(true, `${name}: nothing stays dimmed`);
    if (how === 'the flag off') {
      await waitFor(`document.querySelector('section.view[data-view="chat"]') && !document.querySelector('section.view[data-view="chat"]').classList.contains('hidden')`, 'the Chat page');
      check(true, `${name}: it lands on Chat`);
      await flag(true);
      await sleep(600);
      await ev(`location.hash = '#refinery'; 0`);
    } else if (how === 'another page') {
      check(await ev(`!location.hash.startsWith('#refinery') && !document.body.classList.contains('view-refinery')`), `${name}: it is on the other page`, await ev('location.hash'));
      await ev(`location.hash = '#refinery'; 0`);
    } else {
      await waitFor(`location.hash === '#refinery'`, `${name}: the board's address`);
    }
    await waitFor(`!document.getElementById('refinery-host').hidden && document.getElementById('refinery-host').textContent.includes(${JSON.stringify(seeded[0].title)})`, `${name}: the real board`);
    check(true, `${name}: the real board is shown`);
    check(await choices() === before, `${name}: mode, layout and typing are as before`, `${before} -> ${await choices()}`);
    await waitFor(`document.body.classList.contains('ask-side-open')`, `${name}: the side chat is back`);
    check(true, `${name}: the side chat is back`);
  }
}

check(md5(await readFile(boardFile)) === boardBefore, "the server's board file is the same before and after");
check(JSON.stringify(await (await fetch(`${base}/api/refinery`)).json()) === apiBefore, 'GET /api/refinery answers what it answered before');
check(errors.length === 0, 'no page exceptions', errors.slice(0, 3).join(' | '));
await rm(home, { recursive: true, force: true }).catch(() => {});
log(`screenshots in ${scratch}`);
log(failed ? `${failed} check(s) failed` : 'all checks passed');
await shutdown(failed ? 1 : 0);
