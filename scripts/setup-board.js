#!/usr/bin/env node
// Prepares a Monday board for Checkpoint App and writes src/renderer/board-profile.js.
//
//   node scripts/setup-board.js --board 1234567890            check only: reads the board, changes nothing
//   node scripts/setup-board.js --board 1234567890 --apply    creates the missing columns, writes the profile
//
// Options (used when a column has to be created):
//   --sprints 2026-03-02:10     first Monday and number of weekly sprints ("Backlog" is added at the end)
//   --people "Ana,Bruno,Carla"  labels of the Assignee dropdown
//   --areas "Backend,Frontend"  labels of the Area dropdown
//   --packs "Pack 1,Pack 2"     labels of the Pack dropdown
//   --year 2026                 year of the sprint calendar (default: year of --sprints, or the current year)
//   --out <file>                where to write the profile (default: src/renderer/board-profile.js)
//
// The Monday token comes from the MONDAY_TOKEN environment variable, or from config.json
// (the file the app writes when you save the token in Configurações). It is never printed.
// Node 18+ (uses the built-in fetch). No packages needed.

'use strict';

const fs = require('node:fs');
const path = require('node:path');

const API_URL = 'https://api.monday.com/v2';
const API_VERSION = '2025-10';
const ROOT = path.join(__dirname, '..');

// ---------------------------------------------------------------------------
// What the app needs. `key` is the name the app uses in the code.
// `aliases` are the column titles accepted as a match (accents and case ignored).
// ---------------------------------------------------------------------------
const STATUS_LABELS = [
  { label: 'Working on it', color: 'working_orange', hex: '#fdab3d' },
  { label: 'Done', color: 'done_green', hex: '#00c875', is_done: true },
  { label: 'Stuck', color: 'stuck_red', hex: '#df2f4a' },
  { label: 'Aguardando', color: 'bright_blue', hex: '#579bfc' }
];

const COLUMN_SPECS = [
  { key: 'status', title: 'Status', type: 'status', required: true,
    aliases: ['status'], why: 'card status; the app changes it on a decision' },
  { key: 'dias', title: 'Estimated days', type: 'numbers', required: true,
    aliases: ['estimated days', 'dias', 'days', 'estimate', 'estimativa'], why: 'effort in business days; the cascade uses it' },
  { key: 'atribuido', title: 'Assignee', type: 'dropdown', required: true,
    aliases: ['assignee', 'atribuido'], why: 'one cascade queue per person (a dropdown, not a People column)' },
  { key: 'predecessores', title: 'Predecessors', type: 'text', required: true,
    aliases: ['predecessors', 'predecessores'], why: 'ids of the cards this one waits for, comma separated; drives the cascade' },
  { key: 'cronograma', title: 'Schedule', type: 'timeline', required: true,
    aliases: ['schedule', 'cronograma', 'timeline'], why: 'start and end dates; the app writes the recalculated ones' },
  { key: 'sprint', title: 'Sprint', type: 'dropdown', required: true,
    aliases: ['sprint'], why: 'weekly sprint, label like "S03 16-20/Mar"; the last label is "Backlog"' },
  { key: 'conclusaoReal', title: 'Real completion', type: 'date', required: false,
    aliases: ['real completion', 'conclusao real', 'completed on'], why: 'date the card was really done; anchors the cascade' },
  { key: 'diasReais', title: 'Real days', type: 'numbers', required: false,
    aliases: ['real days', 'dias reais'], why: 'written by the app' },
  { key: 'diasAtraso', title: 'Days late', type: 'numbers', required: false,
    aliases: ['days late', 'dias de atraso', 'dias atraso'], why: 'written by the app' },
  { key: 'responsavel', title: 'Area', type: 'dropdown', required: false,
    aliases: ['area', 'responsavel', 'team area'], why: 'area of the card (Backend, Frontend...)' },
  { key: 'ref_spec', title: 'Spec reference', type: 'text', required: false,
    aliases: ['spec reference', 'ref spec', 'ref. spec', 'spec'], why: 'section of the spec the card implements' },
  { key: 'dependencia', title: 'Dependency note', type: 'text', required: false,
    aliases: ['dependency note', 'dependencia', 'dependency'], why: 'free text shown on the card' },
  { key: 'ref_doc', title: 'Doc reference', type: 'long_text', required: false,
    aliases: ['doc reference', 'ref doc', 'ref. doc'], why: 'free text shown on the card' },
  { key: 'pack', title: 'Pack', type: 'dropdown', required: false,
    aliases: ['pack'], why: 'delivery pack, for the pack progress in the overview' }
];

const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

// ---------------------------------------------------------------------------
// Pure helpers (tested in tests/setup-board.test.js)
// ---------------------------------------------------------------------------

function normalize(text) {
  return String(text || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Column labels from any shape monday has used: typed `settings` or the old `settings_str`. */
function readLabels(column) {
  let s = column.settings;
  if (s == null && column.settings_str) s = column.settings_str;
  if (typeof s === 'string') {
    try { s = JSON.parse(s); } catch { s = null; }
  }
  if (!s || s.labels == null) return [];
  const out = [];
  if (Array.isArray(s.labels)) {
    for (const l of s.labels) {
      if (l == null || l.is_deactivated) continue;
      const id = l.id != null ? l.id : l.index;
      const label = l.label != null ? l.label : l.name;
      if (id == null || label == null || label === '') continue;
      out.push({ id: Number(id), label: String(label) });
    }
  } else if (typeof s.labels === 'object') {
    // old status format: { "0": "Working on it", "1": "Done", ... }
    for (const [id, label] of Object.entries(s.labels)) {
      if (label == null || label === '') continue;
      out.push({ id: Number(id), label: String(label) });
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

/** Finds, for each spec, the board column with a matching title and type. */
function matchColumns(columns, specs = COLUMN_SPECS) {
  const result = [];
  const taken = new Set();
  for (const spec of specs) {
    const names = spec.aliases.map(normalize);
    const sameTitle = columns.filter(c => !taken.has(c.id) && names.includes(normalize(c.title)));
    const ok = sameTitle.find(c => c.type === spec.type);
    if (ok) {
      taken.add(ok.id);
      result.push({ spec, column: ok, state: 'found' });
    } else if (sameTitle.length > 0) {
      result.push({ spec, column: sameTitle[0], state: 'wrong-type' });
    } else {
      result.push({ spec, column: null, state: 'missing' });
    }
  }
  return result;
}

/** Weekly sprint labels in the app's format: "S01 02-06/Mar", "S05 30Mar-03/Abr". */
function sprintLabels(firstMonday, count) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(firstMonday || '');
  if (!m) throw new Error('--sprints needs a date like 2026-03-02:10');
  const start = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (start.getUTCDay() !== 1) throw new Error(firstMonday + ' is not a Monday');
  if (!(count >= 1 && count <= 52)) throw new Error('number of sprints must be 1 to 52');
  const labels = [];
  for (let i = 0; i < count; i++) {
    const mon = new Date(start.getTime() + i * 7 * 86400000);
    const fri = new Date(mon.getTime() + 4 * 86400000);
    if (fri.getUTCFullYear() !== start.getUTCFullYear()) {
      throw new Error('sprints cannot cross into the next year (the app keeps one year per board profile)');
    }
    const dd = d => String(d.getUTCDate()).padStart(2, '0');
    const mm = d => MONTHS_PT[d.getUTCMonth()];
    const n = 'S' + String(i + 1).padStart(2, '0');
    labels.push(mon.getUTCMonth() === fri.getUTCMonth()
      ? `${n} ${dd(mon)}-${dd(fri)}/${mm(fri)}`
      : `${n} ${dd(mon)}${mm(mon)}-${dd(fri)}/${mm(fri)}`);
  }
  labels.push('Backlog');
  return labels;
}

function splitList(text) {
  return String(text || '').split(',').map(s => s.trim()).filter(Boolean);
}

/** Builds the profile object from a board read back from monday (after any creation). */
function buildProfile(board, { year } = {}) {
  const matches = matchColumns(board.columns);
  const problems = [];
  const warnings = [];
  const columns = { name: 'name' };
  const byKey = {};
  for (const m of matches) {
    if (m.state === 'found') {
      columns[m.spec.key] = m.column.id;
      byKey[m.spec.key] = m.column;
    } else if (m.spec.required) {
      problems.push(`${m.spec.title}: ${m.state === 'missing' ? 'missing' : 'a column with this title exists but is not of type ' + m.spec.type}`);
    } else {
      warnings.push(`${m.spec.title} (optional): ${m.state === 'missing' ? 'missing' : 'wrong type'}; the related feature stays empty`);
    }
  }

  const toMap = labels => Object.fromEntries(labels.map(l => [String(l.id), l.label]));

  // status
  const statusMap = {};
  if (byKey.status) {
    const labels = readLabels(byKey.status);
    for (const l of labels) {
      const known = STATUS_LABELS.find(s => normalize(s.label) === normalize(l.label));
      statusMap[String(l.id)] = { label: known ? known.label : l.label, hex: known ? known.hex : '#c4c4c4' };
    }
    const have = new Set(Object.values(statusMap).map(s => normalize(s.label)));
    const lacking = STATUS_LABELS.filter(s => !have.has(normalize(s.label))).map(s => s.label);
    if (lacking.length) problems.push(`Status column has no label for: ${lacking.join(', ')} (add them in monday, same spelling)`);
  }

  // sprint
  const sprintMap = {};
  let backlogSprintId = null;
  if (byKey.sprint) {
    const labels = readLabels(byKey.sprint);
    const backlog = labels.find(l => normalize(l.label) === 'backlog');
    const sprints = labels.filter(l => l !== backlog);
    for (const l of labels) sprintMap[String(l.id)] = l.label;
    if (!backlog) problems.push('Sprint column has no "Backlog" label');
    else backlogSprintId = backlog.id;
    const bad = sprints.filter(l => !/^S\d+\s+\d{1,2}([A-Za-z]{3})?-\d{1,2}\/[A-Za-z]{3}$/.test(l.label));
    if (bad.length) problems.push(`Sprint labels not in the "S03 16-20/Mar" format: ${bad.map(l => l.label).join(', ')}`);
    if (backlog && sprints.some(l => l.id > backlog.id)) problems.push('"Backlog" must be the last label of the Sprint column (highest id)');
    for (let i = 1; i < sprints.length; i++) {
      if (sprints[i].id !== sprints[i - 1].id + 1) {
        warnings.push('Sprint label ids are not consecutive; closing a sprint moves unfinished cards to id + 1');
        break;
      }
    }
    if (!year) {
      year = new Date().getFullYear();
      warnings.push(`Sprint year not given; using ${year} (pass --year to change)`);
    }
  }

  const atribuidoMap = byKey.atribuido ? toMap(readLabels(byKey.atribuido)) : {};
  if (byKey.atribuido && Object.keys(atribuidoMap).length === 0) problems.push('Assignee column has no labels (add one per person)');

  const profile = {
    boardId: Number(board.id),
    boards: { main: { id: Number(board.id), name: board.name } },
    columns,
    sprintYear: year || new Date().getFullYear(),
    sprintMap,
    backlogSprintId,
    statusMap,
    atribuidoMap,
    responsavelMap: byKey.responsavel ? toMap(readLabels(byKey.responsavel)) : {},
    packMap: byKey.pack ? toMap(readLabels(byKey.pack)) : {},
    groups: Object.fromEntries((board.groups || []).map(g => [g.id, g.title])),
    team: Object.values(atribuidoMap).map((name, i) => ({ id: 'p' + (i + 1), nome: name, cargo: '' }))
  };
  return { profile, matches, problems, warnings };
}

function renderProfileJs(profile) {
  return [
    '// BOARD PROFILE: which Monday board the app reads and where each piece of data lives.',
    '// Generated by scripts/setup-board.js on ' + new Date().toISOString().slice(0, 10) + '. Run it again after changing the board.',
    '// See AGENTS.md and docs/SETUP.md.',
    '',
    'window.BOARD_PROFILE = ' + JSON.stringify(profile, null, 2) + ';',
    ''
  ].join('\n');
}

/** The GraphQL mutation that creates one column (labels only for status and dropdown). */
function createMutation(boardId, spec, labels) {
  const q = s => JSON.stringify(String(s));
  if (spec.type === 'status') {
    const items = STATUS_LABELS.map((l, i) =>
      `{ label: ${q(l.label)}, color: ${l.color}, index: ${i}${l.is_done ? ', is_done: true' : ''} }`).join(' ');
    return `mutation { create_status_column(board_id: ${boardId}, title: ${q(spec.title)}, defaults: { labels: [ ${items} ] }) { id } }`;
  }
  if (spec.type === 'dropdown') {
    const items = (labels || []).map(l => `{ label: ${q(l)} }`).join(' ');
    return `mutation { create_dropdown_column(board_id: ${boardId}, title: ${q(spec.title)}, defaults: { labels: [ ${items} ] }) { id } }`;
  }
  return `mutation { create_column(board_id: ${boardId}, title: ${q(spec.title)}, column_type: ${spec.type}) { id } }`;
}

// ---------------------------------------------------------------------------
// monday API
// ---------------------------------------------------------------------------

function readToken() {
  if (process.env.MONDAY_TOKEN) return process.env.MONDAY_TOKEN.trim();
  const dataDir = process.env.CHECKPOINT_DATA_PATH || ROOT;
  const cfg = path.join(dataDir, 'config.json');
  if (fs.existsSync(cfg)) {
    try {
      const c = JSON.parse(fs.readFileSync(cfg, 'utf8'));
      if (c.token) return String(c.token).trim();
    } catch { /* fall through */ }
  }
  return null;
}

async function gql(token, query, variables, fetchImpl = fetch) {
  const res = await fetchImpl(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: token, 'API-Version': API_VERSION },
    body: JSON.stringify({ query, variables })
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.errors || body.error_message) {
    const msg = (body.errors && body.errors.map(e => e.message).join('; ')) || body.error_message || ('HTTP ' + res.status);
    throw new Error('monday API: ' + msg);
  }
  return body.data;
}

const BOARD_QUERY = `query ($ids: [ID!]) { boards(ids: $ids) { id name groups { id title } columns { id title type settings } } }`;

async function readBoard(token, boardId, fetchImpl) {
  const data = await gql(token, BOARD_QUERY, { ids: [String(boardId)] }, fetchImpl);
  const board = data && data.boards && data.boards[0];
  if (!board) throw new Error('board ' + boardId + ' not found, or the token cannot see it');
  return board;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const a = { apply: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => argv[++i];
    if (k === '--apply') a.apply = true;
    else if (k === '--board') a.board = next();
    else if (k === '--sprints') a.sprints = next();
    else if (k === '--people') a.people = next();
    else if (k === '--areas') a.areas = next();
    else if (k === '--packs') a.packs = next();
    else if (k === '--year') a.year = Number(next());
    else if (k === '--out') a.out = next();
    else if (k === '-h' || k === '--help') a.help = true;
    else throw new Error('unknown option ' + k);
  }
  return a;
}

function labelsFor(spec, args) {
  if (spec.key === 'sprint') {
    if (!args.sprints) throw new Error('the Sprint column is missing: pass --sprints <first Monday>:<count>, e.g. --sprints 2026-03-02:10');
    const [d, n] = args.sprints.split(':');
    return sprintLabels(d, Number(n));
  }
  if (spec.key === 'atribuido') {
    const people = splitList(args.people);
    if (!people.length) throw new Error('the Assignee column is missing: pass --people "Name 1,Name 2,..."');
    return people;
  }
  if (spec.key === 'responsavel') return splitList(args.areas).length ? splitList(args.areas) : ['Backend', 'Frontend', 'DevOps'];
  if (spec.key === 'pack') return splitList(args.packs).length ? splitList(args.packs) : ['Pack 1'];
  return null;
}

async function run(argv, { fetchImpl, log = console.log } = {}) {
  const args = parseArgs(argv);
  if (args.help || !args.board) {
    log(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 18).map(l => l.replace(/^\/\/ ?/, '')).join('\n'));
    return args.help ? 0 : 1;
  }
  const token = readToken();
  if (!token) {
    log('No monday token. Set MONDAY_TOKEN in this terminal (type it yourself), or save it in the app first (Configurações).');
    return 1;
  }

  let board = await readBoard(token, args.board, fetchImpl);
  log(`Board: ${board.name} (${board.id}), ${board.columns.length} columns`);

  const matches = matchColumns(board.columns);
  log('');
  for (const m of matches) {
    const tag = m.state === 'found' ? 'ok     ' : m.state === 'missing' ? 'MISSING' : 'TYPE?  ';
    const need = m.spec.required ? 'required' : 'optional';
    log(`  ${tag} ${m.spec.title.padEnd(16)} ${m.spec.type.padEnd(9)} ${need.padEnd(8)} ${m.column ? '-> "' + m.column.title + '" (' + m.column.id + ')' : ''}`);
  }
  // a column with the right title but another type is left alone; a new one of the right type is created
  const missing = matches.filter(m => m.state !== 'found');
  log('');
  matches.filter(m => m.state === 'wrong-type').forEach(m =>
    log(`  note: "${m.column.title}" is a ${m.column.type} column; the app needs ${m.spec.type}, so a new "${m.spec.title}" column will be created and yours stays as it is`));

  if (!args.apply) {
    if (missing.length) {
      log(`${missing.length} column(s) to create. Nothing was changed. To create them and write the profile, run again with --apply` +
        (missing.some(m => m.spec.key === 'sprint') ? ' --sprints <first Monday>:<count>' : '') +
        (missing.some(m => m.spec.key === 'atribuido') ? ' --people "Name 1,Name 2"' : ''));
    } else {
      log('All columns found. Run again with --apply to write the board profile.');
    }
    const { problems, warnings } = buildProfile(board, { year: args.year });
    problems.forEach(p => log('  problem: ' + p));
    warnings.forEach(w => log('  note: ' + w));
    return missing.some(m => m.spec.required) || problems.length ? 2 : 0;
  }

  // --apply: create what is missing (each column once), then read the board back
  for (const m of missing) {
    const labels = labelsFor(m.spec, args);
    await gql(token, createMutation(board.id, m.spec, labels), undefined, fetchImpl);
    log(`  created "${m.spec.title}" (${m.spec.type})${labels ? ' with ' + labels.length + ' labels' : ''}`);
  }
  if (missing.length) board = await readBoard(token, args.board, fetchImpl);

  const year = args.year || (args.sprints ? Number(args.sprints.slice(0, 4)) : undefined);
  const { profile, problems, warnings } = buildProfile(board, { year });
  warnings.forEach(w => log('  note: ' + w));
  if (problems.length) {
    log('The board is not ready yet:');
    problems.forEach(p => log('  - ' + p));
    log('Fix these in monday and run again. The profile was not written.');
    return 2;
  }
  const out = path.resolve(args.out || path.join(ROOT, 'src', 'renderer', 'board-profile.js'));
  fs.writeFileSync(out, renderProfileJs(profile), 'utf8');
  log(`Board profile written to ${path.relative(process.cwd(), out) || out}`);
  log('Next: npm start, save the token in Configurações (if not done), then Sync.');
  return 0;
}

module.exports = {
  COLUMN_SPECS, STATUS_LABELS, normalize, readLabels, matchColumns, sprintLabels,
  buildProfile, renderProfileJs, createMutation, parseArgs, run
};

if (require.main === module) {
  run(process.argv.slice(2)).then(code => process.exit(code), err => {
    console.error(err.message);
    process.exit(1);
  });
}
