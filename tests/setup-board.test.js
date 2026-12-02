// Tests for scripts/setup-board.js with a fake monday API (no network, no token).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const sb = require('../scripts/setup-board.js');

test('sprint labels follow the app format, Backlog last', () => {
  const labels = sb.sprintLabels('2026-03-02', 6);
  assert.deepEqual(labels, [
    'S01 02-06/Mar', 'S02 09-13/Mar', 'S03 16-20/Mar', 'S04 23-27/Mar',
    'S05 30Mar-03/Abr', 'S06 06-10/Abr', 'Backlog'
  ]);
  assert.throws(() => sb.sprintLabels('2026-03-03', 2), /not a Monday/);
  assert.throws(() => sb.sprintLabels('2026-12-21', 3), /next year/);
});

test('labels are read from the typed settings and from the old settings_str', () => {
  assert.deepEqual(sb.readLabels({ settings: { labels: [{ id: 2, label: 'B' }, { id: 1, label: 'A' }, { id: 3, label: 'C', is_deactivated: true }] } }),
    [{ id: 1, label: 'A' }, { id: 2, label: 'B' }]);
  assert.deepEqual(sb.readLabels({ settings_str: '{"labels":{"0":"Working on it","1":"Done"}}' }),
    [{ id: 0, label: 'Working on it' }, { id: 1, label: 'Done' }]);
  assert.deepEqual(sb.readLabels({ settings_str: '{"labels":[{"id":1,"name":"Ana"}]}' }), [{ id: 1, label: 'Ana' }]);
});

test('columns match by title (accents and case ignored) and by type', () => {
  const cols = [
    { id: 'c1', title: 'Atribuído', type: 'dropdown' },
    { id: 'c2', title: 'Sprint', type: 'people' },
    { id: 'c3', title: 'Cronograma', type: 'timeline' }
  ];
  const m = Object.fromEntries(sb.matchColumns(cols).map(x => [x.spec.key, x]));
  assert.equal(m.atribuido.state, 'found');
  assert.equal(m.cronograma.column.id, 'c3');
  assert.equal(m.sprint.state, 'wrong-type');
  assert.equal(m.status.state, 'missing');
});

// --- fake monday ---------------------------------------------------------

function fakeMonday(initialColumns) {
  const board = { id: '555', name: 'Demo board', groups: [{ id: 'g1', title: 'Backend' }], columns: initialColumns.slice() };
  const calls = [];
  let n = 0;
  async function fetchImpl(url, init) {
    const { query } = JSON.parse(init.body);
    calls.push(query);
    assert.ok(init.headers.Authorization, 'token sent');
    let data;
    if (query.startsWith('query')) {
      data = { boards: [JSON.parse(JSON.stringify(board))] };
    } else {
      const title = /title: "([^"]+)"/.exec(query)[1];
      const id = 'new_' + (++n);
      if (query.includes('create_status_column')) {
        const labels = [...query.matchAll(/label: "([^"]+)"/g)].map((x, i) => ({ id: [0, 1, 2, 7][i], label: x[1] }));
        board.columns.push({ id, title, type: 'status', settings: { labels } });
      } else if (query.includes('create_dropdown_column')) {
        const labels = [...query.matchAll(/label: "([^"]+)"/g)].map((x, i) => ({ id: i + 1, label: x[1] }));
        board.columns.push({ id, title, type: 'dropdown', settings: { labels } });
      } else {
        const type = /column_type: (\w+)/.exec(query)[1];
        board.columns.push({ id, title, type, settings: {} });
      }
      data = { id };
    }
    return { ok: true, status: 200, json: async () => ({ data }) };
  }
  return { board, calls, fetchImpl };
}

function withToken(fn) {
  return async () => {
    const old = process.env.MONDAY_TOKEN;
    process.env.MONDAY_TOKEN = 'fake-token';
    try { await fn(); } finally { if (old === undefined) delete process.env.MONDAY_TOKEN; else process.env.MONDAY_TOKEN = old; }
  };
}

test('check mode changes nothing', withToken(async () => {
  const fake = fakeMonday([{ id: 'status', title: 'Status', type: 'status', settings: { labels: [] } }]);
  const out = [];
  const code = await sb.run(['--board', '555'], { fetchImpl: fake.fetchImpl, log: s => out.push(s) });
  assert.equal(code, 2);
  assert.ok(fake.calls.every(q => q.startsWith('query')), 'only reads');
  assert.ok(out.join('\n').includes('MISSING'));
  assert.ok(!out.join('\n').includes('fake-token'), 'token never printed');
}));

test('apply on an empty board creates every column and writes a profile the app can load', withToken(async () => {
  const fake = fakeMonday([]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cp-')), 'board-profile.js');
  const out = [];
  const code = await sb.run(
    ['--board', '555', '--apply', '--sprints', '2026-03-02:4', '--people', 'Ana,Bruno', '--out', file],
    { fetchImpl: fake.fetchImpl, log: s => out.push(s) });
  assert.equal(code, 0, out.join('\n'));
  assert.equal(fake.board.columns.length, sb.COLUMN_SPECS.length);

  // load the generated profile and the real monday-client, as the app does
  const sandbox = { console: { log() {}, warn() {}, error() {} } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'monday-client.js'), 'utf8'), sandbox);
  const mc = sandbox.mondayClient;
  assert.equal(mc.BOARD_ID, 555);
  assert.equal(mc.SPRINT_MAP['1'], 'S01 02-06/Mar');
  assert.equal(mc.SPRINT_MAP[String(mc.BACKLOG_SPRINT_ID)], 'Backlog');
  assert.equal(mc.STATUS_MAP['1'].label, 'Done');
  assert.deepEqual(Object.values(mc.ATRIBUIDO_MAP), ['Ana', 'Bruno']);
  for (const spec of sb.COLUMN_SPECS) assert.ok(mc.COLUMNS[spec.key], 'column id for ' + spec.key);
  assert.equal(sandbox.BOARD_PROFILE.sprintYear, 2026);
}));

test('apply refuses to write a profile when the status labels are not the app ones', withToken(async () => {
  const fake = fakeMonday([{ id: 'st', title: 'Status', type: 'status', settings: { labels: [{ id: 1, label: 'Done' }, { id: 0, label: 'To do' }] } }]);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cp-')), 'board-profile.js');
  const out = [];
  const code = await sb.run(
    ['--board', '555', '--apply', '--sprints', '2026-03-02:2', '--people', 'Ana', '--out', file],
    { fetchImpl: fake.fetchImpl, log: s => out.push(s) });
  assert.equal(code, 2);
  assert.ok(!fs.existsSync(file));
  assert.match(out.join('\n'), /Working on it, Stuck, Aguardando/);
}));

test('the profile shipped in the repo loads in the app', () => {
  const sandbox = { console: { log() {}, warn() {}, error() {} } };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  const dir = path.join(__dirname, '..', 'src', 'renderer');
  vm.runInContext(fs.readFileSync(path.join(dir, 'board-profile.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(dir, 'monday-client.js'), 'utf8'), sandbox);
  assert.equal(sandbox.mondayClient.BACKLOG_SPRINT_ID, 11);
  assert.equal(sandbox.mondayClient.COLUMNS.sprint.startsWith('dropdown'), true);
});
