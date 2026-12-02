// Tests for the pure engines of the renderer: business days, sprint dates, dependency graph
// and the cascade engine. They are plain browser scripts (they attach to `window`),
// so each one is loaded into a small sandbox that has a `window` object.
// Run with: npm test   (Node 18+, no extra packages)

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');

function loadEngines() {
  const quiet = { log() {}, warn() {}, error: console.error };
  const sandbox = { console: quiet };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  // The engines never schedule work in the past, so "today" matters. The built-in
  // self-tests were written on Monday 2026-03-02: freeze the sandbox clock there.
  vm.runInContext(`
    const RealDate = Date;
    const FROZEN = new RealDate(2026, 2, 2, 9, 0, 0).getTime();
    Date = class extends RealDate {
      constructor(...a) { if (a.length === 0) super(FROZEN); else super(...a); }
      static now() { return FROZEN; }
    };
  `, sandbox);
  for (const file of ['business-days.js', 'sprint-utils.js', 'dependency-graph.js', 'cascade-engine.js']) {
    const code = fs.readFileSync(path.join(RENDERER, file), 'utf8');
    vm.runInContext(code, sandbox, { filename: file });
  }
  return sandbox;
}

const w = loadEngines();
const BD = w.BusinessDays;
const DG = w.DependencyGraph;
const CE = w.CascadeEngine;

test('business days: built-in self-test passes', () => {
  const r = BD.selfTest();
  assert.equal(r.failed, 0, JSON.stringify(r.results.filter(x => x.status === 'FAIL')));
});

test('business days: weekends are skipped', () => {
  // Friday 2026-03-06 + 2 business days ends on Monday 2026-03-09
  assert.equal(BD.addBusinessDays('2026-03-06', 2), '2026-03-09');
  assert.equal(BD.businessDaysBetween('2026-03-07', '2026-03-08'), 0);
  assert.equal(BD.nextBusinessDay('2026-03-07'), '2026-03-09');
});

test('dependency graph: built-in self-test passes', () => {
  const r = DG.selfTest();
  assert.equal(r.failed, 0, JSON.stringify(r.results.filter(x => x.status === 'FAIL')));
});

test('cascade engine: built-in self-test passes', () => {
  const r = CE.selfTest();
  assert.equal(r.fail, 0);
  assert.ok(r.pass > 0);
});

test('cascade engine: one person, two cards in a row', () => {
  const cards = [
    { id: 'A', nome: 'Card A', status: 'Aguardando', dias: 5, atribuido: 'Dev 1', boardPosition: 0, cronogramaRaw: null, predecessores: null, sprint: null, conclusaoReal: null },
    { id: 'B', nome: 'Card B', status: 'Aguardando', dias: 3, atribuido: 'Dev 1', boardPosition: 1, cronogramaRaw: null, predecessores: null, sprint: null, conclusaoReal: null }
  ];
  const result = CE.universalRecalc(cards);
  const a = result.anchorMap.A;
  const b = result.anchorMap.B;
  assert.ok(a && b, 'both cards get dates');
  // B starts after A ends, so its end date is later
  assert.ok(b > a, `B (${b}) should end after A (${a})`);
});
