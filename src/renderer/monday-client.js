/**
 * monday-client.js — Cliente GraphQL para Monday.com
 * Comunicação direta, sem SDK, sem dependência.
 */

// ============ BOARD PROFILE: adapt the ids, columns, sprints and people below to your own Monday board ============
const BOARD_ID = 1000000001;

const BOARDS = {
    preparacao: { id: 1000000001, name: 'É1 Preparação' },
    ux: { id: 1000000002, name: 'UX' },
    apis: { id: 1000000003, name: 'APIs Transversal' },
    setup: { id: 1000000004, name: 'Setup & Registros' },
    infra: { id: 1000000005, name: 'Infra Transversal' }
};

const COLUMNS = {
    name: 'name',
    status: 'color_mm0wc5rk',
    dias: 'numeric_mm0wavnh',
    responsavel: 'dropdown_mm0wx0s7',
    atribuido: 'dropdown_mm0wstt2',
    dependencia: 'text_mm0ww6wv',
    ref_doc: 'long_text_mm0w4m3c',
    ref_spec: 'text_mm0wqsp7',
    cronograma: 'timerange_mm0wd62c',
    // Cascade columns (Phase 3)
    predecessores: 'text_mm12735t',
    conclusaoReal: 'date_mm12m217',
    diasReais: 'numeric_mm12w7qn',
    diasAtraso: 'numeric_mm12dsww',
    // Sprint (Phase 4)
    sprint: 'dropdown_mm13r8gd',
    // Pack UX
    pack: 'dropdown_mm19s5ev'
};

const SPRINT_MAP = {
    1: 'S01 02-06/Mar',
    2: 'S02 09-13/Mar',
    3: 'S03 16-20/Mar',
    4: 'S04 23-27/Mar',
    5: 'S05 30Mar-03/Abr',
    6: 'S06 06-10/Abr',
    7: 'S07 13-17/Abr',
    8: 'S08 20-24/Abr',
    9: 'S09 27Abr-01/Mai',
    10: 'S10 04-08/Mai',
    11: 'Backlog'
};

const BACKLOG_SPRINT_ID = 11;

const STATUS_MAP = {
    0: { label: 'Working on it', hex: '#fdab3d' },
    1: { label: 'Done', hex: '#00c875' },
    2: { label: 'Stuck', hex: '#df2f4a' },
    7: { label: 'Aguardando', hex: '#579bfc' }
};

const ATRIBUIDO_MAP = {
    1: 'Dev 1',
    2: 'Dev 2',
    3: 'Dev 3',
    4: 'Dev 4 (Jr. Backend)',
    5: 'Frontend Sr (a definir)',
    6: 'Jr. FrontEnd (a definir)',
    7: 'Diretoria'
};

const RESPONSAVEL_MAP = {
    1: 'DevOps',
    2: 'Backend',
    3: 'FrontEnd',
    4: 'AI/ML',
    5: 'Diretoria'
};

const PACK_MAP = {
    1: 'Pack 1',
    2: 'Pack 2',
    3: 'Pack 3',
    5: 'N/A'
};

const GROUPS = {
    'group_mm0w2sn2': 'DevOps — Ajustes Dev (Dev 1)',
    'group_mm0w3fsf': 'DevOps — Produção (Dev 1)',
    'group_mm0w8xd': 'Backend — Sem Dep DevOps (Dev 3)',
    'group_mm0ws9e5': 'Backend — Bloco B Cadastros (Dev 3)',
    'group_mm0wd07r': 'Backend — Com Dep DevOps (Dev 3)',
    'group_mm0wdaaz': 'AI/ML — Pipeline + Moderação (Dev 2)',
    'group_mm0w89xp': 'Pendências Externas (Diretoria + Decisões)'
};

// ============ QUERY ============
const BOARD_QUERY = `
query GetBoard($boardId: [ID!]!) {
    boards(ids: $boardId) {
        items_page(limit: 500) {
            items {
                id
                name
                group { id title }
                column_values {
                    id
                    text
                    value
                }
                url
            }
        }
    }
}`;

const TEST_QUERY = `query { me { name } }`;

const ACTIVITY_LOG_QUERY = `
query GetActivityLog($boardId: [ID!]!, $from: ISO8601DateTime, $to: ISO8601DateTime) {
    boards(ids: $boardId) {
        activity_logs(limit: 200, from: $from, to: $to) {
            id
            event
            data
            created_at
        }
    }
}`;

// ============ API CLIENT ============

/**
 * Executa query GraphQL no Monday
 * @param {string} token - API token
 * @param {string} query - GraphQL query
 * @param {object} variables - Variables
 * @param {number} retries - Retry count
 * @returns {Promise<object>}
 */
async function mondayQuery(token, query, variables = {}, retries = 3) {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            const response = await window.api.mondayFetch(token, query, variables);

            if (response.errors) {
                const errMsg = response.errors.map(e => e.message).join('; ');
                // Rate limit — NÃO fazer retry (piora o cooldown)
                if (errMsg.includes('rate') || errMsg.includes('complexity') || errMsg.includes('429')) {
                    throw new Error(`Monday API 429: ${errMsg}`);
                }
                throw new Error(`Monday API Error: ${errMsg}`);
            }

            return response.data;
        } catch (err) {
            // 429 = rate limit: nunca fazer retry
            if (err.message && err.message.includes('429')) throw err;
            if (attempt >= retries) throw err;
            const wait = Math.pow(2, attempt) * 1000;
            console.warn(`Monday fetch falhou (tentativa ${attempt}), retry em ${wait/1000}s...`, err.message);
            await new Promise(r => setTimeout(r, wait));
        }
    }
}

/**
 * Testa se o token é válido
 * @param {string} token
 * @returns {Promise<{valid: boolean, name: string|null, error: string|null}>}
 */
async function testToken(token) {
    try {
        const data = await mondayQuery(token, TEST_QUERY);
        return { valid: true, name: data.me.name, error: null };
    } catch (err) {
        return { valid: false, name: null, error: err.message };
    }
}

/**
 * Lê o board e retorna snapshot normalizado
 * @param {string} token
 * @returns {Promise<object>} { cards: [...], timestamp, metrics }
 */
async function fetchBoard(token) {
    const data = await mondayQuery(token, BOARD_QUERY, { boardId: [String(BOARD_ID)] });

    if (!data.boards || !data.boards[0]) {
        throw new Error('Board não encontrado');
    }

    // Defensive: guard against undefined items_page or items (fix #19)
    const itemsPage = data.boards[0].items_page;
    if (!itemsPage || !itemsPage.items) {
        throw new Error('Board retornou sem items_page.items — resposta inesperada da API');
    }
    const items = itemsPage.items;
    const cards = items.map((item, idx) => parseItem(item, idx));

    // Métricas
    const totalDias = cards.reduce((sum, c) => sum + (c.dias || 0), 0);
    const doneDias = cards.filter(c => c.status === 'Done').reduce((sum, c) => sum + (c.dias || 0), 0);
    const statusCounts = {};
    cards.forEach(c => {
        const s = c.status || 'Sem status';
        statusCounts[s] = (statusCounts[s] || 0) + 1;
    });

    return {
        boardId: BOARD_ID,
        timestamp: new Date().toISOString(),
        totalCards: cards.length,
        metrics: {
            totalDias: totalDias,
            doneDias: doneDias,
            restante: +(totalDias - doneDias).toFixed(1),
            byStatus: statusCounts
        },
        cards: cards
    };
}

/**
 * Puxa TODOS os 5 boards do Monday — snapshot bruto, sem transformação.
 * Retorna os items exatamente como a API entrega.
 * @param {string} token
 * @returns {Promise<object>} { timestamp, boards: { boardId: { key, name, items[] } } }
 */
async function fetchAllBoards(token) {
    var snapshot = {
        timestamp: new Date().toISOString(),
        boards: {}
    };

    var boardKeys = Object.keys(BOARDS);
    for (var i = 0; i < boardKeys.length; i++) {
        var key = boardKeys[i];
        var board = BOARDS[key];
        try {
            var data = await mondayQuery(token, BOARD_QUERY, { boardId: [String(board.id)] });
            if (data.boards && data.boards[0]) {
                var itemsPage = data.boards[0].items_page;
                snapshot.boards[board.id] = {
                    key: key,
                    name: board.name,
                    items: (itemsPage && itemsPage.items) ? itemsPage.items : []
                };
            } else {
                snapshot.boards[board.id] = { key: key, name: board.name, items: [] };
            }
        } catch (err) {
            console.error('fetchAllBoards: falha no board ' + board.name + ':', err.message);
            snapshot.boards[board.id] = { key: key, name: board.name, items: [], error: err.message };
            // 429 = rate limit: parar imediatamente, não tentar próximos boards
            if (err.message && err.message.includes('429')) {
                console.error('fetchAllBoards: 429 detectado, abortando boards restantes.');
                // Preencher boards restantes com erro sem fazer chamada
                for (var j = i + 1; j < boardKeys.length; j++) {
                    var rk = boardKeys[j];
                    var rb = BOARDS[rk];
                    snapshot.boards[rb.id] = { key: rk, name: rb.name, items: [], error: 'Abortado (429 em board anterior)' };
                }
                break;
            }
        }
    }

    return snapshot;
}

/**
 * Busca Activity Log do board filtrando mudanças de status.
 * Retorna array de eventos de status ordenados por timestamp.
 * @param {string} token - API token
 * @param {object} options - { fromDate?: string (ISO), toDate?: string (ISO), itemIds?: string[] }
 * @returns {Promise<Array<{itemId: string, itemName: string, timestamp: string, oldStatus: string|null, newStatus: string|null, isDone: boolean}>>}
 */
async function fetchActivityLog(token, options = {}) {
    const variables = { boardId: [String(BOARD_ID)] };
    if (options.fromDate) variables.from = options.fromDate;
    if (options.toDate) variables.to = options.toDate;

    const data = await mondayQuery(token, ACTIVITY_LOG_QUERY, variables);

    if (!data.boards || !data.boards[0]) {
        throw new Error('Board não encontrado para activity log');
    }

    const logs = data.boards[0].activity_logs || [];
    const statusEvents = [];

    for (const log of logs) {
        if (log.event !== 'update_column_value') continue;

        let parsed;
        try {
            parsed = typeof log.data === 'string' ? JSON.parse(log.data) : log.data;
        } catch {
            continue;
        }

        // Filtrar apenas mudanças na coluna Status
        if (parsed.column_id !== COLUMNS.status) continue;

        // Filtrar por itemIds se fornecido
        const itemId = String(parsed.pulse_id);
        if (options.itemIds && !options.itemIds.includes(itemId)) continue;

        const oldLabel = parsed.previous_value?.label?.text || null;
        const newLabel = parsed.value?.label?.text || null;
        const isDone = parsed.value?.label?.is_done === true;

        statusEvents.push({
            itemId: itemId,
            itemName: parsed.pulse_name || '',
            timestamp: log.created_at,
            oldStatus: oldLabel,
            newStatus: newLabel,
            isDone: isDone
        });
    }

    // Ordenar por timestamp descendente (mais recente primeiro)
    statusEvents.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    return statusEvents;
}

/**
 * Para um conjunto de cards, encontra a data em que cada um virou Done.
 * Retorna map: { cardId: "YYYY-MM-DD" ou null }
 * @param {string} token
 * @param {string[]} cardIds
 * @param {string} [fromDate] - ISO date para limitar busca
 * @returns {Promise<Object<string, string|null>>}
 */
async function findDoneDates(token, cardIds, fromDate) {
    const events = await fetchActivityLog(token, {
        fromDate: fromDate,
        itemIds: cardIds
    });

    const doneDates = {};
    cardIds.forEach(id => { doneDates[id] = null; });

    // Para cada card, pegar o evento mais recente onde virou Done
    for (const evt of events) {
        if (evt.isDone && !doneDates[evt.itemId]) {
            // Extrair data do timestamp ISO
            doneDates[evt.itemId] = evt.timestamp.split('T')[0];
        }
    }

    return doneDates;
}

// ============ PARSER ============

/**
 * Transforma um item Monday em estrutura flat normalizada
 */
function parseItem(item, boardIndex) {
    const vals = {};
    item.column_values.forEach(cv => { vals[cv.id] = cv; });

    return {
        id: item.id,
        nome: item.name,
        grupo_id: item.group.id,
        grupo: GROUPS[item.group.id] || item.group.title,
        status: parseStatus(vals[COLUMNS.status]),
        dias: parseDias(vals[COLUMNS.dias]),
        responsavel: parseDropdown(vals[COLUMNS.responsavel], RESPONSAVEL_MAP),
        atribuido: parseDropdown(vals[COLUMNS.atribuido], ATRIBUIDO_MAP),
        dependencia: parseText(vals[COLUMNS.dependencia]),
        ref_doc: parseLongText(vals[COLUMNS.ref_doc]),
        ref_spec: parseText(vals[COLUMNS.ref_spec]),
        cronograma: parseCronograma(vals[COLUMNS.cronograma]),
        cronogramaRaw: parseCronogramaRaw(vals[COLUMNS.cronograma]),
        predecessores: parseText(vals[COLUMNS.predecessores]),
        conclusaoReal: parseDate(vals[COLUMNS.conclusaoReal]),
        diasReais: parseDias(vals[COLUMNS.diasReais]),
        diasAtraso: parseDias(vals[COLUMNS.diasAtraso]),
        sprint: parseDropdown(vals[COLUMNS.sprint], SPRINT_MAP),
        boardPosition: typeof boardIndex === 'number' ? boardIndex : 999,
        url_monday: item.url || `https://monday.com/boards/${BOARD_ID}/pulses/${item.id}`
    };
}

function parseStatus(cv) {
    if (!cv || !cv.value) return null;
    try {
        const parsed = JSON.parse(cv.value);
        const idx = parsed.index;
        return STATUS_MAP[idx] ? STATUS_MAP[idx].label : cv.text || null;
    } catch {
        return cv.text || null;
    }
}

function parseDias(cv) {
    if (!cv || !cv.value) return null;
    try {
        const val = JSON.parse(cv.value);
        return typeof val === 'number' ? val : (val ? parseFloat(val) : null);
    } catch {
        return cv.text ? parseFloat(cv.text) : null;
    }
}

function parseDropdown(cv, labelMap) {
    if (!cv || !cv.value) return null;
    try {
        const parsed = JSON.parse(cv.value);
        if (parsed.ids && parsed.ids.length > 0) {
            return parsed.ids.map(id => labelMap[id] || `ID:${id}`).join(', ');
        }
    } catch {}
    return cv.text || null;
}

function parseText(cv) {
    if (!cv) return null;
    return cv.text || null;
}

function parseLongText(cv) {
    if (!cv) return null;
    if (cv.text) return cv.text;
    if (cv.value) {
        try {
            const parsed = JSON.parse(cv.value);
            return parsed.text || null;
        } catch {}
    }
    return null;
}

function parseCronograma(cv) {
    if (!cv || !cv.value) return null;
    try {
        const parsed = JSON.parse(cv.value);
        if (parsed.from && parsed.to) {
            const from = formatDate(parsed.from);
            const to = formatDate(parsed.to);
            return `${from} – ${to}`;
        }
    } catch {}
    return cv.text || null;
}

/**
 * Parse cronograma column → raw {from, to} for cascade engine.
 * Returns null if empty, or { from: "YYYY-MM-DD", to: "YYYY-MM-DD" }
 */
function parseCronogramaRaw(cv) {
    if (!cv || !cv.value) return null;
    try {
        const parsed = JSON.parse(cv.value);
        if (parsed.from && parsed.to) {
            return { from: parsed.from, to: parsed.to };
        }
    } catch {}
    return null;
}

/**
 * Parse date column → "YYYY-MM-DD" string or null
 */
function parseDate(cv) {
    if (!cv || !cv.value) return null;
    try {
        const parsed = JSON.parse(cv.value);
        if (parsed.date) return parsed.date;
    } catch {}
    return cv.text || null;
}

function formatDate(isoStr) {
    if (!isoStr) return '—';
    const parts = isoStr.split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}`;
    return isoStr;
}

// ============ EXPORTS (via window) ============
window.mondayClient = {
    testToken,
    fetchBoard,
    fetchAllBoards,
    fetchActivityLog,
    findDoneDates,
    mondayQuery,
    BOARD_ID,
    BOARDS,
    COLUMNS,
    STATUS_MAP,
    ATRIBUIDO_MAP,
    RESPONSAVEL_MAP,
    GROUPS,
    SPRINT_MAP,
    BACKLOG_SPRINT_ID,
    PACK_MAP
};
