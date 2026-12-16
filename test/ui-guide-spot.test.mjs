// test/ui-guide-spot.test.mjs
// ui/public/guide-spot.mjs — the spotlight guide in jsdom: attach + elevation,
// the balloon's copy, every exit (target click, Esc, Skip, vanished target,
// never-found target) and a clean teardown.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createGuideSpot } from '../ui/public/guide-spot.mjs';
import { readFileSync } from 'node:fs';
import { checkRows } from './helpers/rows.mjs';

const open = [];
after(() => { for (const w of open) { try { w.close(); } catch { /* closed */ } } });

function page() {
  const dom = new JSDOM(`<!doctype html><body>
    <div class="ask-dock"><button id="pill" class="ask-pill">Ask</button></div>
    <main><button id="go" style="border-radius:999px">Start run</button><button id="other">Other</button></main>
  </body>`, { url: 'http://localhost/', pretendToBeVisual: true });
  const { window } = dom;
  const doc = window.document;
  // jsdom lays nothing out: give the controls a box so `visible()` sees them.
  const box = (el, r) => { el.getBoundingClientRect = () => ({ ...r, right: r.left + r.width, bottom: r.top + r.height }); };
  box(doc.getElementById('go'), { left: 300, top: 400, width: 120, height: 44 });
  box(doc.getElementById('pill'), { left: 500, top: 700, width: 90, height: 40 });
  box(doc.getElementById('other'), { left: 0, top: 0, width: 50, height: 20 });
  window.innerWidth = 1200; window.innerHeight = 800;
  open.push(window);
  return { window, doc };
}
const click = (window, node) => node.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true }));
const frames = (window, n = 3) => new Promise((r) => { const step = (k) => (k ? window.requestAnimationFrame(() => step(k - 1)) : r()); step(n); });

test('attaches to the target: layer with scrim + ring + balloon, target elevated, copy and Skip present', async () => {
  const { window, doc } = page();
  const spot = createGuideSpot({ doc, win: window, target: '#go', text: 'Start it here.', onDismiss() {}, onTargetClick() {} });
  await frames(window);
  const layer = doc.body.querySelector('.guide-layer.spotlight');
  assert.ok(layer && layer === spot.layer);
  assert.ok(layer.querySelector('.guide-scrim'), 'spotlight mode dims the page');
  const go = doc.getElementById('go');
  assert.ok(go.classList.contains('guide-target'), 'the real control is elevated above the scrim');
  assert.equal(doc.getElementById('other').classList.contains('guide-target'), false, 'only the one');
  const ring = layer.querySelector('.guide-ring');
  assert.equal(ring.hidden, false);
  assert.equal(ring.style.left, '294px', '6px outside the control');
  assert.equal(ring.style.top, '394px');
  assert.equal(ring.style.width, '132px');
  assert.equal(ring.style.height, '56px');
  const balloon = layer.querySelector('.guide-balloon');
  assert.equal(balloon.hidden, false);
  assert.equal(balloon.querySelector('.guide-text').textContent, 'Start it here.');
  assert.equal(balloon.querySelector('button.guide-skip').textContent, 'Skip');
  assert.equal(balloon.classList.contains('above'), false, 'room below: the balloon hangs under the control');
  assert.equal(balloon.style.top, `${444 + 14}px`);
  spot.destroy();
  assert.equal(doc.body.querySelector('.guide-layer'), null, 'destroy removes the layer');
  assert.equal(go.classList.contains('guide-target'), false, 'and the elevation');
});

test('the target\'s real click hands over (after the control\'s own handler) and dismisses nothing by itself', async () => {
  const { window, doc } = page();
  const order = [];
  doc.getElementById('go').addEventListener('click', () => order.push('app'));
  let dismissed = 0;
  const spot = createGuideSpot({ doc, win: window, target: '#go', text: 't', onDismiss: () => dismissed++, onTargetClick: () => order.push('guide') });
  await frames(window);
  click(window, doc.getElementById('go'));
  assert.deepEqual(order, ['app', 'guide'], 'the app\'s handler runs first, then the guide re-reads the page');
  assert.equal(dismissed, 0);
  spot.destroy();
});

test('Skip and Esc dismiss exactly once; Next (only with onNext) advances without dismissing', async () => {
  await checkRows([
    { name: 'Skip and Esc each dismiss exactly once; a second exit is a no-op', run: async () => {
      for (const exit of ['skip', 'esc']) {
        const { window, doc } = page();
        let dismissed = 0;
        createGuideSpot({ doc, win: window, target: '#go', text: 't', onDismiss: () => dismissed++, onTargetClick() {} });
        await frames(window);
        if (exit === 'skip') click(window, doc.querySelector('.guide-skip'));
        if (exit === 'esc') doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
        assert.equal(dismissed, 1, exit);
        assert.equal(doc.querySelector('.guide-layer'), null, `${exit}: layer gone`);
        doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
        assert.equal(dismissed, 1, `${exit}: Esc after teardown is inert`);
      }
    } },
    { name: 'Next: present only with onNext, calls it without dismissing; the elevation forces position only on a static control', run: async () => {
      const { window, doc } = page();
      let nexts = 0; let dismissed = 0;
      const spot = createGuideSpot({ doc, win: window, target: '#go', text: 't', nextLabel: 'Got it', onNext: () => nexts++, onDismiss: () => dismissed++, onTargetClick() {} });
      await frames(window);
      const next = doc.querySelector('.guide-balloon .guide-actions .guide-next');
      assert.ok(next, 'a Next button beside Skip');
      assert.equal(next.textContent, 'Got it');
      assert.ok(doc.querySelector('.guide-balloon .guide-actions .guide-skip'), 'Skip still there');
      click(window, next);
      assert.equal(nexts, 1);
      assert.equal(dismissed, 0, 'Next is the caller\'s: nothing is dismissed here');
      assert.ok(doc.querySelector('.guide-layer'), 'the layer stays until the caller replaces it');
      // jsdom computes no position for #go: it counts as static and gets the relative box.
      const go = doc.getElementById('go');
      assert.ok(go.classList.contains('guide-target-static'), 'a static control is positioned for the elevation');
      spot.destroy();
      assert.equal(go.classList.contains('guide-target-static'), false, 'and released');

      const plain = createGuideSpot({ doc, win: window, target: '#go', text: 't', onDismiss() {}, onTargetClick() {} });
      await frames(window);
      assert.equal(doc.querySelector('.guide-next'), null, 'no Next without onNext');
      plain.destroy();

      const pill = doc.getElementById('pill');
      pill.style.position = 'absolute';
      const abs = createGuideSpot({ doc, win: window, target: '#pill', lift: ['.ask-dock'], text: 't', onDismiss() {}, onTargetClick() {} });
      await frames(window);
      assert.ok(pill.classList.contains('guide-target'));
      assert.equal(pill.classList.contains('guide-target-static'), false, 'an absolutely positioned control keeps its own position');
      abs.destroy();
    } },
  ]);
});

test('target resolution: the first fallback selector that shows wins; hidden counts as absent; never-shows gives up quietly; vanishing mid-guide dismisses', async () => {
  await checkRows([
    { name: 'a target that never shows up gives up quietly (onDismiss, nothing spotlighted)', run: async () => {
      const { window, doc } = page();
      let dismissed = 0;
      createGuideSpot({ doc, win: window, target: '#nope', text: 't', tries: 3, onDismiss: () => dismissed++, onTargetClick() {} });
      await frames(window, 6);
      assert.equal(dismissed, 1);
      assert.equal(doc.querySelector('.guide-layer'), null);
    } },
    { name: 'a hidden target counts as absent until it shows; a target that vanishes mid-guide dismisses', run: async () => {
      const { window, doc } = page();
      const go = doc.getElementById('go');
      go.hidden = true;
      let dismissed = 0;
      createGuideSpot({ doc, win: window, target: '#go', text: 't', tries: 5, onDismiss: () => dismissed++, onTargetClick() {} });
      await frames(window, 2);
      assert.equal(go.classList.contains('guide-target'), false, 'waiting');
      go.hidden = false;
      await frames(window, 3);
      assert.equal(go.classList.contains('guide-target'), true, 'attached once visible');
      // A repainted list: the control is replaced by an equivalent one a frame later.
      const twin = go.cloneNode(true);
      twin.getBoundingClientRect = go.getBoundingClientRect;
      go.replaceWith(twin);
      await frames(window, 4);
      assert.equal(dismissed, 0, 'a replacement matching the selector is re-acquired');
      assert.equal(twin.classList.contains('guide-target'), true, 'the ring moved to the replacement');
      assert.equal(go.classList.contains('guide-target'), false, 'and left the old node');
      twin.remove();
      await frames(window, 10);
      assert.equal(dismissed, 1, 'a control that stays gone ends the guide');
      assert.equal(doc.querySelector('.guide-layer'), null);
    } },
    { name: 'fallback targets: the first selector that shows wins, with its own text', run: async () => {
      const { window, doc } = page();
      const spot = createGuideSpot({
        doc, win: window, target: ['#missing', '#go'], text: ['first', 'second'], onDismiss() {}, onTargetClick() {},
      });
      await frames(window);
      assert.equal(doc.getElementById('go').classList.contains('guide-target'), true);
      assert.equal(doc.querySelector('.guide-text').textContent, 'second');
      assert.equal(spot.layer.dataset.target, '#go');
      spot.destroy();
    } },
    { name: 'a target whose state class flips off in place (it stays in the page) is re-acquired: the ring moves to the selector that matches now', run: async () => {
      const { window, doc } = page();
      const other = doc.getElementById('other');
      other.classList.add('is-on');
      const spot = createGuideSpot({
        doc, win: window, target: ['#go.is-ready', '#other.is-on'], text: ['ready', 'on'], onDismiss() {}, onTargetClick() {},
      });
      await frames(window);
      assert.equal(spot.layer.dataset.target, '#other.is-on', 'precondition: the fallback');
      doc.getElementById('go').classList.add('is-ready');
      other.classList.remove('is-on');
      await frames(window, 4);
      assert.equal(spot.layer.dataset.target, '#go.is-ready');
      assert.equal(doc.querySelector('.guide-text').textContent, 'ready');
      assert.equal(other.classList.contains('guide-target'), false, 'the ring left the control that no longer matches');
      spot.destroy();
    } },
  ]);
});

// ---- cutout: the dim is a hole around the lit control, clicks and keys outside it are stopped ----
const cut = (o) => createGuideSpot({ mode: 'cutout', exitLabel: 'Leave', text: 't', onDismiss() {}, onTargetClick() {}, ...o });
const key = (window, node, k, init = {}) => {
  const e = new window.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  node.dispatchEvent(e);
  return e;
};

test('cutout: four panels frame the control plus 6px, and nothing is raised', async () => {
  const { window, doc } = page();
  const go = doc.getElementById('go');
  const spot = cut({ doc, win: window, target: () => go, text: 'Here.' });
  await frames(window);
  assert.ok(spot.layer.classList.contains('cutout'));
  assert.equal(spot.layer.querySelector('.guide-scrim'), null);
  const panels = [...spot.layer.querySelectorAll('.guide-cut')].map((p) => [p.style.left, p.style.top, p.style.width, p.style.height]);
  assert.deepEqual(panels, [
    ['0px', '0px', '1200px', '394px'], ['426px', '394px', '774px', '56px'], ['0px', '450px', '1200px', '350px'], ['0px', '394px', '294px', '56px'],
  ]);
  assert.equal(go.classList.contains('guide-target'), false);
  assert.equal(go.classList.contains('guide-target-static'), false);
  assert.equal(spot.layer.querySelector('.guide-ring').style.left, '294px');
  assert.equal(spot.layer.querySelector('.guide-text').textContent, 'Here.');
  spot.destroy();
  assert.equal(doc.querySelector('.guide-layer'), null);
});

test('cutout: a press beside the control never reaches the page and pulses once; on the control it reaches the page, then the caller', async () => {
  const { window, doc } = page();
  const go = doc.getElementById('go');
  const other = doc.getElementById('other');
  const order = [];
  go.addEventListener('click', () => order.push('app'));
  other.addEventListener('click', () => order.push('other'));
  doc.addEventListener('mousedown', () => order.push('doc-mousedown'));
  const spot = cut({ doc, win: window, target: () => go, onTargetClick: () => order.push('guide') });
  await frames(window);
  const ring = spot.layer.querySelector('.guide-ring');
  other.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  const e = new window.MouseEvent('click', { bubbles: true, cancelable: true });
  other.dispatchEvent(e);
  assert.deepEqual(order, []);
  assert.equal(e.defaultPrevented, true);
  assert.ok(ring.classList.contains('nudge'));
  click(window, go);
  assert.deepEqual(order, ['app', 'guide']);
  spot.destroy();
  click(window, other);
  assert.deepEqual(order, ['app', 'guide', 'other'], 'the blocking ends with the guide');
});

test('cutout: the control has the focus, Tab cycles it and the exit, other keys are stopped', async () => {
  const { window, doc } = page();
  const go = doc.getElementById('go');
  const seen = [];
  doc.addEventListener('keydown', (e) => seen.push(e.key));
  const spot = cut({ doc, win: window, target: () => go });
  await frames(window);
  assert.equal(doc.activeElement, go);
  const skip = spot.layer.querySelector('.guide-skip');
  assert.equal(key(window, go, 'Tab').defaultPrevented, true);
  assert.equal(doc.activeElement, skip);
  assert.equal(key(window, skip, 'Tab', { shiftKey: true }).defaultPrevented, true);
  assert.equal(doc.activeElement, go);
  for (const [k, init] of [['x', {}], ['/', {}], ['ArrowDown', {}]]) assert.equal(key(window, go, k, init).defaultPrevented, true, k);
  for (const [k, init] of [['r', { metaKey: true }], ['k', { ctrlKey: true }], ['ArrowLeft', { altKey: true }], ['F5', {}]]) assert.equal(key(window, go, k, init).defaultPrevented, false, `${k} stays the browser's`);
  assert.deepEqual(seen, [], 'the app hears none of them');
  assert.equal(key(window, go, 'Enter').defaultPrevented, false);
  assert.equal(key(window, doc.getElementById('other'), 'Enter').defaultPrevented, true);
  doc.getElementById('other').focus();
  assert.equal(doc.activeElement, go, 'focus outside comes back to the control');
  spot.destroy();
  assert.equal(key(window, go, 'x').defaultPrevented, false);
});

test('cutout: the exit link carries the label, Esc dismisses once and is prevented, there is no Next', async () => {
  const { window, doc } = page();
  const go = doc.getElementById('go');
  let dismissed = 0;
  let prevented = null;
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') prevented = e.defaultPrevented; });
  const spot = cut({ doc, win: window, target: () => go, onDismiss: () => dismissed++ });
  await frames(window);
  const skip = spot.layer.querySelector('button.guide-skip');
  assert.equal(skip.textContent, 'Leave');
  assert.equal(spot.layer.querySelector('.guide-next'), null);
  key(window, go, 'Tab');
  assert.equal(doc.activeElement, skip);
  await frames(window, 3);
  assert.equal(doc.activeElement, skip, 'the exit keeps the focus');
  assert.equal(key(window, skip, 'Enter').defaultPrevented, false);
  const esc = key(window, go, 'Escape');
  assert.equal(esc.defaultPrevented, true);
  assert.equal(prevented, null, 'the app never sees the key');
  assert.equal(dismissed, 1);
  assert.equal(doc.querySelector('.guide-layer'), null);
});

test('cutout: the exit click reaches the exit and dismisses once', async () => {
  const { window, doc } = page();
  let dismissed = 0;
  const spot = cut({ doc, win: window, target: () => doc.getElementById('go'), onDismiss: () => dismissed++ });
  await frames(window);
  click(window, spot.layer.querySelector('.guide-skip'));
  assert.equal(dismissed, 1);
});

test('cutout: a control that is not there is waited for, at the start and after it went away', async () => {
  const { window, doc } = page();
  const go = doc.getElementById('go');
  let lit = null;
  let dismissed = 0;
  const spot = cut({ doc, win: window, target: () => lit, text: 'Wait.', tries: 3, onDismiss: () => dismissed++ });
  await frames(window, 80);
  assert.equal(dismissed, 0);
  const full = () => [...spot.layer.querySelectorAll('.guide-cut')].map((p) => [p.style.width, p.style.height]);
  assert.deepEqual(full(), [['1200px', '800px'], ['0px', '0px'], ['0px', '0px'], ['0px', '0px']], 'fully dimmed');
  assert.equal(spot.layer.querySelector('.guide-ring').hidden, true);
  assert.equal(spot.layer.querySelector('.guide-balloon').hidden, false);
  lit = go;
  await frames(window, 3);
  assert.equal(spot.layer.querySelector('.guide-ring').hidden, false);
  assert.equal(doc.activeElement, go);
  go.remove();
  lit = null;
  await frames(window, 80);
  assert.equal(dismissed, 0);
  assert.deepEqual(full(), [['1200px', '800px'], ['0px', '0px'], ['0px', '0px'], ['0px', '0px']]);
  doc.querySelector('main').appendChild(go);
  lit = go;
  await frames(window, 3);
  assert.equal(spot.layer.querySelector('.guide-ring').hidden, false);
  spot.destroy();
});

test('cutout: retarget keeps the layer, swaps the line and the focus; an empty line hides the balloon for good', async () => {
  const { window, doc } = page();
  const go = doc.getElementById('go');
  const other = doc.getElementById('other');
  const clicks = [];
  const spot = cut({ doc, win: window, target: () => go, text: 'one', onTargetClick: () => clicks.push(doc.activeElement?.id) });
  await frames(window);
  const layer = spot.layer;
  spot.retarget({ target: () => other, text: 'two', side: 'above' });
  await frames(window, 3);
  assert.equal(doc.querySelectorAll('.guide-layer').length, 1);
  assert.equal(doc.querySelector('.guide-layer'), layer);
  assert.equal(layer.querySelector('.guide-text').textContent, 'two');
  assert.equal(doc.activeElement, other);
  click(window, go);
  assert.deepEqual(clicks, [], 'the old control is no longer lit');
  click(window, other);
  assert.equal(clicks.length, 1);
  spot.retarget({ target: () => go, text: '' });
  await frames(window, 3);
  const balloon = layer.querySelector('.guide-balloon');
  assert.equal(balloon.hidden, true);
  go.getBoundingClientRect = () => ({ left: 100, top: 100, width: 80, height: 30, right: 180, bottom: 130 });
  await frames(window, 3);
  assert.equal(balloon.hidden, true);
  assert.equal(layer.querySelector('.guide-ring').style.left, '94px');
  spot.destroy();
});

test('cutout: a control replaced by a repaint is picked up again and focused', async () => {
  const { window, doc } = page();
  let dismissed = 0;
  const spot = cut({ doc, win: window, target: () => doc.getElementById('go'), onDismiss: () => dismissed++ });
  await frames(window);
  const old = doc.getElementById('go');
  const twin = old.cloneNode(true);
  twin.getBoundingClientRect = old.getBoundingClientRect;
  old.replaceWith(twin);
  await frames(window, 4);
  assert.equal(dismissed, 0);
  assert.equal(doc.activeElement, twin);
  spot.destroy();
});

test('cutout: the balloon can sit to the left of the control', async () => {
  const { window, doc } = page();
  const go = doc.getElementById('go');
  const spot = cut({ doc, win: window, target: () => go, side: 'left' });
  const balloon = spot.layer.querySelector('.guide-balloon');
  balloon.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 60, right: 200, bottom: 60 });
  go.getBoundingClientRect = () => ({ left: 800, top: 400, width: 120, height: 44, right: 920, bottom: 444 });
  await frames(window);
  assert.ok(balloon.classList.contains('left'));
  assert.equal(balloon.style.left, `${794 - 14 - 200}px`);
  assert.equal(balloon.style.top, `${422 - 30}px`);
  spot.retarget({ target: () => go, text: 'x', side: 'above' });
  await frames(window, 3);
  assert.ok(balloon.classList.contains('above'));
  assert.ok(!balloon.classList.contains('left'));
  assert.equal(balloon.style.top, `${394 - 14 - 60}px`);
  spot.destroy();
});

test('cutout: a control at the lower edge is brought to the middle, one with room under it is not', async () => {
  for (const [bottom, want] of [[790, ['nearest', 'center']], [600, ['nearest']]]) {
    const { window, doc } = page();
    const go = doc.getElementById('go');
    go.getBoundingClientRect = () => ({ left: 300, top: bottom - 40, right: 420, bottom, width: 120, height: 40 });
    const blocks = [];
    go.scrollIntoView = (o) => blocks.push(o.block);
    const spot = cut({ doc, win: window, target: () => go });
    await frames(window);
    assert.deepEqual(blocks, want, String(bottom));
    spot.destroy();
  }
});

test('cutout: in a very low window the line and the exit stay inside it, beside the control', async () => {
  const { window, doc } = page();
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 200 });
  const go = doc.getElementById('go');
  go.getBoundingClientRect = () => ({ left: 300, top: 60, right: 420, bottom: 90, width: 120, height: 30 });
  const spot = cut({ doc, win: window, target: () => go, text: 'Here.' });
  const balloon = spot.layer.querySelector('.guide-balloon');
  balloon.getBoundingClientRect = () => ({ left: 0, top: 0, width: 240, height: 120 });
  spot.retarget({ target: () => go, text: 'Here.' });
  await frames(window);
  const top = parseFloat(balloon.style.top); const left = parseFloat(balloon.style.left);
  assert.ok(top >= 8 && top + 120 <= 192, `top ${top}`);
  assert.ok(left + 240 <= 294 || left >= 426, `left ${left}`);
  spot.destroy();
});

test('cutout: the app\'s toasts, which paint above the dim, wait until the guide is gone', () => {
  const read = (p) => readFileSync(new URL(`../ui/public/${p}`, import.meta.url), 'utf8');
  assert.match(read('design-system/action-feedback.css'), /\.toasts\{position:fixed;/);
  assert.match(read('getting-started/spotlight-guide.css'), /body:has\(\.guide-layer\.cutout\) \.toasts\{visibility:hidden;\}/);
});
