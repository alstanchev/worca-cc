// test/helpers/refinery-board.mjs — the Refinery board as a first use finds it: the sample cards and nothing else.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { worcaHome } from '../../src/core/projects.mjs';
import { seedFeatures } from '../../src/core/refinery/seed.mjs';

/** Replace the board file with the sample. Only under a test home (useTempHome). */
export function resetSample() {
  const features = seedFeatures();
  mkdirSync(worcaHome(), { recursive: true });
  writeFileSync(join(worcaHome(), 'refinery.json'), JSON.stringify({ version: 1, next: Math.max(...features.map((f) => f.n)) + 1, features }));
}
