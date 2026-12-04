// src/shared/refinery/run-text.mjs — Refinery (proof of concept): what a run started from a task is told, built from
// the task, the software requirements it satisfies and the stakeholder requirements behind those. Pure and
// browser-safe.

import { taskState } from './model.mjs';

const TITLE_MAX = 120;
const list = (v) => (Array.isArray(v) ? v : []);
const trimmed = (v) => String(v ?? '').trim();

function software(r) {
  const method = trimmed(r.method);
  const criterion = trimmed(r.criterion);
  const how = [method ? `Verified by ${method}` : 'Verified', criterion].filter(Boolean).join(': ');
  return [`- ${r.id} (${r.type}, priority ${r.priority}): ${trimmed(r.statement)}`, ...(method || criterion ? [`  ${how}`] : [])];
}

function stakeholder(r) {
  return [`- ${r.id}: ${trimmed(r.statement)}`, ...(trimmed(r.acceptance) ? [`  Accepted when: ${trimmed(r.acceptance)}`] : [])];
}

/** The stakeholder requirements behind `reqs`, directly or through a system requirement, once, in the card's order. */
function parentsOf(live, reqs) {
  const byId = new Map(live.map((r) => [r.id, r]));
  const parents = (r) => list(r.derivesFrom).map((id) => byId.get(id)).filter(Boolean);
  const direct = reqs.flatMap(parents);
  const wanted = new Set([...direct, ...direct.filter((r) => r.level === 'system').flatMap(parents)]);
  return live.filter((r) => r.level === 'stakeholder' && wanted.has(r));
}

/** @returns {{title: string, prompt: string} | null} null when the task is not on the card. */
export function runText(feature, taskId, { note = '', who = '' } = {}) {
  const tasks = list(feature.tasks);
  const at = tasks.findIndex((t) => t.id === taskId);
  if (at < 0) return null;
  const task = tasks[at];
  const live = list(feature.requirements).filter((r) => r.status !== 'dropped');
  const satisfied = list(task.satisfies).map((id) => live.find((r) => r.id === id && r.level === 'software')).filter(Boolean);
  const line = (t) => `- ${t.id}: ${t.title}`;
  const built = tasks.slice(0, at).filter((t) => taskState(t) === 'done').map(line);
  const others = tasks.filter((t) => t !== task && taskState(t) !== 'done').map(line);
  const why = parentsOf(live, satisfied).flatMap(stakeholder);
  const said = trimmed(note);
  const section = (heading, lines) => (lines.length ? [`## ${heading}`, ...lines, ''] : []);
  const prompt = [
    `# ${task.id}: ${task.title}`, '',
    `Part of feature #${feature.n} "${feature.title}". Do this task only.`, '',
    ...section('The task', [trimmed(task.description) || task.title]),
    ...section('Software requirements this task satisfies', satisfied.flatMap(software)),
    ...section('Why: the stakeholder requirements behind them', why.length ? ['For context. Do not build more of them than the task asks.', ...why] : []),
    ...section('Already built in this feature', built),
    ...section('Not part of this task', others.length ? ['Later tasks cover these. Leave them alone.', ...others] : []),
    ...section(`Note from ${trimmed(who) || 'the developer'}`, said ? [said] : []),
    ...section('When you are finished', ['For each software requirement above, say in the final report how it is met and how to check it,', "using the requirement's id."]),
  ].join('\n');
  return { title: `#${feature.n} ${task.id} ${task.title}`.slice(0, TITLE_MAX), prompt };
}
