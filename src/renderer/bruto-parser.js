/**
 * bruto-parser.js — Parseia snapshots brutos em cards legíveis
 * Camada de leitura: bruto_last.json → cards parseados
 * Sem side effects, sem escrita, sem UI.
 */

(function() {
    'use strict';

    // ============ 1.1 — LOAD BRUTO ============

    /**
     * Lê o snapshot bruto mais recente (bruto_last.json)
     * @returns {object|null} snapshot cru com boards{}, ou null se não existe
     */
    function loadBruto() {
        try {
            if (window.api.fileExists('DB/bruto_last.json')) {
                return JSON.parse(window.api.readFile('DB/bruto_last.json'));
            }
        } catch (e) {
            console.error('bruto-parser: erro ao ler bruto_last.json:', e);
        }
        return null;
    }

    // ============ 1.2 — PARSE RAW ITEM ============

    /**
     * Traduz um item cru da API Monday em card legível.
     * Usa os MAPS do monday-client.js para decodificar dropdowns e status.
     * @param {object} item — item cru { id, name, group, column_values[], url }
     * @returns {object} card legível
     */
    function parseRawItem(item) {
        var COLUMNS = window.mondayClient.COLUMNS;
        var STATUS_MAP = window.mondayClient.STATUS_MAP;
        var ATRIBUIDO_MAP = window.mondayClient.ATRIBUIDO_MAP;
        var SPRINT_MAP = window.mondayClient.SPRINT_MAP;
        var PACK_MAP = window.mondayClient.PACK_MAP || {};

        // Index column_values por id para acesso rápido
        var colMap = {};
        if (item.column_values) {
            item.column_values.forEach(function(cv) {
                colMap[cv.id] = cv;
            });
        }

        // Helpers
        function getText(colId) {
            var cv = colMap[colId];
            return (cv && cv.text) ? cv.text : null;
        }

        function getNumber(colId) {
            var cv = colMap[colId];
            if (!cv || !cv.text) return null;
            var n = parseFloat(cv.text);
            return isNaN(n) ? null : n;
        }

        function parseStatus(colId) {
            var cv = colMap[colId];
            if (!cv || !cv.value) return null;
            try {
                var val = JSON.parse(cv.value);
                if (val && val.index !== undefined && STATUS_MAP[val.index]) {
                    return STATUS_MAP[val.index].label;
                }
            } catch (e) {}
            return cv.text || null;
        }

        function parseDropdown(colId, labelMap) {
            var cv = colMap[colId];
            if (!cv || !cv.value) return null;
            try {
                var val = JSON.parse(cv.value);
                if (val && val.ids && val.ids.length > 0) {
                    var id = val.ids[0];
                    return labelMap[id] || cv.text || null;
                }
            } catch (e) {}
            return cv.text || null;
        }

        function parseTimeline(colId) {
            var cv = colMap[colId];
            if (!cv || !cv.value) return { display: null, raw: null };
            try {
                var val = JSON.parse(cv.value);
                if (val && val.from && val.to) {
                    var from = val.from;
                    var to = val.to;
                    var display = from.substring(8,10) + '/' + from.substring(5,7) + ' → ' +
                                  to.substring(8,10) + '/' + to.substring(5,7);
                    return { display: display, raw: { from: from, to: to } };
                }
            } catch (e) {}
            return { display: cv.text || null, raw: null };
        }

        function parseDate(colId) {
            var cv = colMap[colId];
            if (!cv || !cv.text) return null;
            return cv.text;
        }

        // Parse
        var timeline = parseTimeline(COLUMNS.cronograma);

        return {
            id: item.id,
            nome: item.name,
            grupo: (item.group && item.group.title) ? item.group.title : null,
            grupoId: (item.group && item.group.id) ? item.group.id : null,
            status: parseStatus(COLUMNS.status),
            dias: getNumber(COLUMNS.dias),
            atribuido: parseDropdown(COLUMNS.atribuido, ATRIBUIDO_MAP),
            sprint: parseDropdown(COLUMNS.sprint, SPRINT_MAP),
            cronograma: timeline.display,
            cronogramaRaw: timeline.raw,
            predecessores: getText(COLUMNS.predecessores),
            conclusaoReal: parseDate(COLUMNS.conclusaoReal),
            diasReais: getNumber(COLUMNS.diasReais),
            diasAtraso: getNumber(COLUMNS.diasAtraso),
            ref_spec: getText(COLUMNS.ref_spec),
            dependencia: getText(COLUMNS.dependencia),
            responsavel: parseDropdown(COLUMNS.responsavel, window.mondayClient.RESPONSAVEL_MAP),
            pack: parseDropdown(COLUMNS.pack, PACK_MAP),
            url_monday: item.url || null
        };
    }

    // ============ 1.3 — GET PREPARAÇÃO CARDS ============

    /**
     * Carrega bruto, extrai board Preparação, parseia todos os items.
     * @returns {object[]} array de cards legíveis, ou [] se bruto não existe
     */
    function getPreparacaoCards() {
        var bruto = loadBruto();
        if (!bruto || !bruto.boards) return [];

        var PREP_ID = String(window.mondayClient.BOARD_ID);
        var board = bruto.boards[PREP_ID];
        if (!board || !board.items) return [];

        return board.items.map(parseRawItem);
    }

    /**
     * Retorna timestamp do último bruto carregado
     * @returns {string|null}
     */
    function getBrutoTimestamp() {
        var bruto = loadBruto();
        return bruto ? bruto.timestamp : null;
    }

    // ============ 2.0 — VISÃO POR SPRINT ============

    /**
     * Agrupa cards por sprint. Calcula métricas por sprint.
     * @param {object[]} cards — array de cards parseados (saída de getPreparacaoCards)
     * @returns {object} { sprints: { "S01 02-06/Mar": { cards[], metrics }, ... }, sem_sprint: { cards[], metrics }, resumo: {} }
     */
    function groupBySprint(cards) {
        var sprints = {};
        var semSprint = [];

        cards.forEach(function(card) {
            if (card.sprint) {
                if (!sprints[card.sprint]) sprints[card.sprint] = [];
                sprints[card.sprint].push(card);
            } else {
                semSprint.push(card);
            }
        });

        // Calcular métricas por grupo
        function calcMetrics(cardList) {
            var m = { total: cardList.length, done: 0, working: 0, stuck: 0, aguardando: 0, diasEstimados: 0, diasDone: 0 };
            cardList.forEach(function(c) {
                var dias = c.dias || 0;
                m.diasEstimados += dias;
                if (c.status === 'Done') { m.done++; m.diasDone += dias; }
                else if (c.status === 'Working on it') m.working++;
                else if (c.status === 'Stuck') m.stuck++;
                else m.aguardando++;
            });
            m.diasEstimados = +m.diasEstimados.toFixed(1);
            m.diasDone = +m.diasDone.toFixed(1);
            return m;
        }

        var result = { sprints: {}, sem_sprint: null, resumo: {} };

        // Ordenar sprints pela chave (S01, S02...)
        var sortedKeys = Object.keys(sprints).sort();
        sortedKeys.forEach(function(key) {
            result.sprints[key] = {
                cards: sprints[key],
                metrics: calcMetrics(sprints[key])
            };
        });

        if (semSprint.length > 0) {
            result.sem_sprint = {
                cards: semSprint,
                metrics: calcMetrics(semSprint)
            };
        }

        // Resumo geral
        result.resumo = calcMetrics(cards);
        result.resumo.totalSprints = sortedKeys.length;

        return result;
    }

    /**
     * Atalho: carrega Preparação e agrupa por sprint
     * @returns {object} saída de groupBySprint
     */
    function getPreparacaoBySprint() {
        var cards = getPreparacaoCards();
        return groupBySprint(cards);
    }

    // ============ EXPORT ============
    window.brutoParser = {
        loadBruto: loadBruto,
        parseRawItem: parseRawItem,
        getPreparacaoCards: getPreparacaoCards,
        getBrutoTimestamp: getBrutoTimestamp,
        groupBySprint: groupBySprint,
        getPreparacaoBySprint: getPreparacaoBySprint
    };

})();
