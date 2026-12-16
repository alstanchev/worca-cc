// src/core/ask/refinery-tools.mjs
// The chat's Refinery tools (docs/refinery.md "With Chat"), a tool family tools.mjs adds to its own (deps.toolFamilies):
// three readers, one card and one question.
//   list_refinery_features      every card of the board with its counts
//   get_refinery_feature        one card: failing checks, the open gate, trace gaps, what each mode may edit
//   check_refinery_requirement  the checks on a drafted text, as if it were added
//   propose_refinery_changes    a card the user applies; a proposal that fails a check is refused back to the model
//   ask_refinery_question       one question to the person, shown as Chat's question card
// Pure: everything comes in through deps (refinery-deps.mjs binds the real ones). Nothing here writes, passes a gate
// or reopens; a proposed remove_requirement is written only when the person applies it.

const FIELDS = ['statement', 'type', 'priority', 'source', 'rationale', 'risk', 'difficulty', 'acceptance', 'method', 'criterion'];

/**
 * @param {{deps: object, SCHEMA: object, str: (v:any) => string, AskToolError: typeof Error}} h  tools.mjs's helpers
 * @returns {{defs: object[], handlers: Record<string, Function>}}
 */
export function refineryToolFamily({ deps, SCHEMA, str, AskToolError }) {
  const rf = deps.refinery && typeof deps.refinery === 'object' ? deps.refinery : null;
  if (!rf) return { defs: [], handlers: {} };
  const on = () => { if (!rf.enabled()) throw new AskToolError('Refinery is off.'); };
  const numberOf = (input) => {
    const n = input.feature ?? rf.openCard;
    if (!Number.isSafeInteger(n) || n < 1) throw new AskToolError('Name the card: no Refinery card is open.');
    return n;
  };
  const cardOf = (input) => {
    const n = numberOf(input);
    const f = rf.listFeatures().find((x) => x.n === n);
    if (!f) throw new AskToolError(`No such Refinery card: #${n}.`);
    return f;
  };
  const levelOf = (key) => rf.levels.find((l) => l.key === key) || null;
  const gateOf = (f) => {
    const entry = Object.entries(rf.gates).find(([, g]) => g.from.includes(f.stage));
    if (!entry) return null;
    const [key, g] = entry;
    return { key, label: g.label, mode: g.mode, open: rf.checkGate(key, f).filter((c) => !c.ok) };
  };

  const FEATURE = { type: 'integer', minimum: 1, description: 'the card number (default: the card open on the Refinery page)' };
  const IDS = { type: 'array', items: { type: 'string' }, description: 'requirement ids, or refs of earlier adds in the same proposal' };
  const CHANGE = { type: 'object', description: 'one change: {op:"add_requirement", ref?, level, statement, type?, priority?, source?, rationale?, risk?, difficulty?, acceptance?, method?, criterion?, derivesFrom?} | {op:"edit_requirement", id, set:{…the same fields except level}} | {op:"add_task", ref?, title, description?, size? (S|M|L), satisfies} | {op:"edit_task", id, set:{title?, description?, size?, satisfies?}} | {op:"edit_need", set:{title?, need?}} | {op:"add_question", text (one line ≤ 300), about? (a requirement id or the ref of a requirement added in this proposal)} | {op:"answer_question", id (a question id), text (≤ 2000)} | {op:"remove_requirement", id} | {op:"record_result", id, outcome (passed|failed|gap on a system or software requirement in Verify; accepted|rejected on a stakeholder requirement in Validate), evidence (1–1000 chars; may be blank only for accepted), task? (the id of a task below the requirement whose run is the evidence)}' };
  const defs = !rf.enabled() ? [] : [
    { name: 'list_refinery_features',
      description: 'List the cards of the Refinery board: number, title, stage, whose turn, the requirement counts per level, tasks, how many need fixing, how many are suspect, and whether the card was reopened. Read-only.',
      inputSchema: SCHEMA.obj({}) },
    { name: 'get_refinery_feature',
      description: 'Read one Refinery card: the need, every requirement with its failing checks, the tasks, the gate offered now with its open checks, the trace gaps (stakeholder requirements nothing derives from, software requirements no task satisfies), what each mode may edit now, and why it was reopened. Read-only.',
      inputSchema: SCHEMA.obj({ feature: FEATURE }) },
    { name: 'check_refinery_requirement',
      description: 'Run the card\'s checks on a requirement text as if it were added to the card: the id it would get and one row per check. For explaining a failure and trying a rewrite. Writes nothing.',
      inputSchema: SCHEMA.obj({ feature: FEATURE, level: SCHEMA.s('business | stakeholder | system | software'),
        ...Object.fromEntries(FIELDS.map((k) => [k, SCHEMA.s(k)])), derivesFrom: IDS }, ['level', 'statement']) },
    { name: 'propose_refinery_changes',
      description: 'Propose changes to a Refinery card (1–20, applied in order, all or nothing). Every added or edited requirement and task must pass the card\'s checks, and its level must be open at the card\'s stage; otherwise the answer is an error listing every problem, one per line: fix those and propose again. It never changes the card itself: the user sees a card in the chat and presses Apply or Dismiss. Never claim anything was added or changed. The only removal it may propose is remove_requirement, for a requirement that derives from nothing, that nothing derives from, that no task satisfies and that was never agreed. In Verify and Validate it may propose record_result: a result the person applies; it never finishes the verification, sends the card back or accepts the feature.',
      inputSchema: SCHEMA.obj({ feature: FEATURE, summary: SCHEMA.s('one line shown on the card (≤ 200 chars)'),
        changes: { type: 'array', minItems: 1, maxItems: 20, items: CHANGE },
        replaces: SCHEMA.s('the id of the waiting refinery-change card this is the changed version of; that card steps back'),
        then: SCHEMA.s('"continue" in an interview: the next question follows the person\'s Apply or Dismiss') }, ['summary', 'changes']) },
    { name: 'ask_refinery_question',
      description: 'Ask the person ONE question about the Refinery card. The chat shows it as a card they answer with a click (answer "choice": 2–25 options, each {id, label, description?}, the last one "Something else") or a short text (answer "text", no options). Stop after calling it and wait for the answer. Give your own suggested answer with every question (see suggested and why). It writes nothing.',
      inputSchema: SCHEMA.obj({ feature: FEATURE, answer: SCHEMA.s('"choice" | "text"'), question: SCHEMA.s('one line (≤ 300 chars)'),
        options: { type: 'array', maxItems: 25, items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' }, description: { type: 'string' } }, required: ['id', 'label'] }, description: 'choice only: 2–25 options' },
        placeholder: SCHEMA.s('text only: hint shown in the answer box'),
        suggested: SCHEMA.s('choice: the id of the option you would pick; text: the answer you would write (≤ 2000 chars)'),
        why: SCHEMA.s('one line (≤ 200 chars): what the suggestion is based on') }, ['answer', 'question']) },
  ];

  const handlers = {
    async list_refinery_features() {
      on();
      return { features: rf.listFeatures().map((f) => {
        const stage = rf.stageOf(f.stage);
        return { feature: f.n, title: f.title, stage: stage?.label ?? f.stage, turn: stage?.turn ? (stage.turn === 'po' ? 'PO' : 'Developer') : null,
          ...rf.summarize(f), reopened: !!f.reopened };
      }) };
    },
    async get_refinery_feature(input = {}) {
      on();
      const f = cardOf(input);
      return {
        feature: { n: f.n, title: f.title, need: f.need, stage: f.stage, poOwner: f.poOwner, devOwner: f.devOwner, project: f.project || null },
        requirements: f.requirements.map((r) => ({ ...r, failing: r.status === 'dropped' ? [] : rf.checkRequirement(r, f.requirements).filter((c) => !c.ok && !c.byPerson), resultState: rf.resultLevel(r) ? rf.resultState(f, r) : null })),
        tasks: f.tasks.map(({ live, ...t }) => ({ ...t, state: rf.taskState(t), editable: rf.taskEditable('dev', f.stage, t) })),   // stored facts only
        gate: gateOf(f),
        gaps: rf.traceGaps(f),
        editable: { po: rf.editable('po', f.stage), dev: rf.editable('dev', f.stage), tasks: rf.tasksEditable('dev', f.stage) },
        reopened: f.reopened || null,
        questions: rf.questionsOf(f),
      };
    },
    async check_refinery_requirement(input = {}) {
      on();
      const f = cardOf(input);
      const level = levelOf(str(input.level));
      if (!level) throw new AskToolError(`level must be one of ${rf.levels.map((l) => l.key).join(', ')}`);
      const r = { id: `${level.prefix}-${f.n}-${(f.seq?.[level.key] || 0) + 1}`, level: level.key, owner: level.mode === 'po' ? 'PO' : 'Developer' };
      for (const k of FIELDS) r[k] = str(input[k]);
      r.type ||= 'Functional';
      r.priority ||= 'Medium';
      r.derivesFrom = Array.isArray(input.derivesFrom) ? input.derivesFrom.filter((x) => typeof x === 'string') : [];
      return { id: r.id, rows: rf.checkRequirement(r, f.requirements) };
    },
    async propose_refinery_changes(input = {}) {
      on();
      const f = cardOf(input);
      const { then, replaces, ...proposal } = input;   // `replaces` is the parent's (turn.mjs): it knows the chat's cards
      if (then !== undefined && then !== 'continue') throw new AskToolError('then must be "continue" or left out');
      if (replaces !== undefined && typeof replaces !== 'string') throw new AskToolError('replaces must be the id of a card or left out');
      const result = rf.validate(f, { ...proposal, feature: f.n });
      if (!result.ok) throw new AskToolError(result.errors.join('\n'));
      return { ok: true, card: { ...rf.preview(f, result), ...(then ? { then: 'continue' } : {}) } };
    },
    async ask_refinery_question(input = {}) {
      on();
      const f = cardOf(input);
      const r = rf.validateQuestion(input);
      if (!r.ok) throw new AskToolError(r.errors.join('\n'));
      const extras = rf.questionExtras(input, r.card);
      if (!extras.ok) throw new AskToolError(extras.errors.join('\n'));
      return { ok: true, card: { ...r.card, refinery: { n: f.n, ...extras.extras } } };
    },
  };
  return { defs, handlers };
}
