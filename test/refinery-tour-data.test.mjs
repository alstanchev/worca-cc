// The walkthrough's data: tour-data.mjs is what tools/build-refinery-tour.mjs makes by playing the story through the real
// store, and it holds exactly the frames and cards the script uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { buildTour, tourSource } from '../tools/build-refinery-tour.mjs';
import { TOUR_DATA } from '../ui/public/refinery/tour-data.mjs';
import { STEPS, THREADS } from '../ui/public/refinery/tour-script.mjs';
import { checkRequirement, failing } from '../src/shared/refinery/checks.mjs';

const file = fileURLToPath(new URL('../ui/public/refinery/tour-data.mjs', import.meta.url));
const n = TOUR_DATA.n;

test('the committed file equals a new build', async () => {
  assert.equal(tourSource(await buildTour()), readFileSync(file, 'utf8'),
    'ui/public/refinery/tour-data.mjs is out of date. Rebuild it: node tools/build-refinery-tour.mjs');
});

test('two builds are equal', async () => {
  assert.deepEqual(await buildTour(), await buildTour());
});

test('every frame and card a step names exists, and none is unused', () => {
  const frames = new Set(STEPS.map((s) => s.frame).filter(Boolean));
  assert.deepEqual(Object.keys(TOUR_DATA.frames).sort(), [...frames].sort());
  const cards = new Set();
  for (const step of STEPS) {
    if (!step.chat) continue;
    const thread = THREADS[step.chat.thread];
    const upTo = thread.findIndex((b) => b.id === step.chat.upTo);
    assert.ok(upTo >= 0, `${step.chat.thread} has no block ${step.chat.upTo}`);
    for (const b of thread.slice(0, upTo + 1)) if (b.who === 'card') cards.add(b.card);
  }
  assert.deepEqual(Object.keys(TOUR_DATA.cards).sort(), [...cards].sort());
});

test('the first wording of the fourth stakeholder requirement fails exactly Unambiguous and Complete', () => {
  const f = TOUR_DATA.frames.vague;
  const r = f.requirements.find((x) => x.id === `STR-${n}-4`);
  assert.equal(r.statement, 'The reset email shall arrive quickly.');
  assert.deepEqual(failing(checkRequirement(r, f.requirements)).map((c) => c.label).sort(), ['Complete', 'Unambiguous']);
});

test('no other requirement fails a check in any frame', () => {
  for (const [key, f] of Object.entries(TOUR_DATA.frames)) {
    for (const r of f.requirements) {
      if (key === 'vague' && r.id === `STR-${n}-4`) continue;
      assert.deepEqual(failing(checkRequirement(r, f.requirements)), [], `${key}: ${r.id}`);
    }
  }
});

test('buildTour leaves the env and the clock as it found them', async () => {
  const home = process.env.WORCA_HOME;
  const homes = () => readdirSync(tmpdir()).filter((x) => x.startsWith('worca-refinery-tour-')).length;
  const before = homes();
  const t0 = Date.now();
  await buildTour();
  assert.equal(process.env.WORCA_HOME, home);
  assert.ok(Math.abs(Date.now() - t0) < 120_000, 'the clock is the real one again');
  assert.equal(homes(), before, 'the temporary home is gone');
  assert.ok(existsSync(file));
});
