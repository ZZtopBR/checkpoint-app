/**
 * decision-manager.js — Gerencia decisões inline de sprint
 * 
 * Decisões são salvas localmente e executadas no Monday ao Finalizar Sprint.
 * Sem side-effects no Monday — apenas persistência local.
 *
 * @version 1.0.0
 * @date 2026-03-03
 */

(function() {
    'use strict';

    var DB_FILE = 'DB/sprint_decisions.json';

    // In-memory cache
    var _decisions = null;

    // ============ PERSISTENCE ============

    /**
     * Carrega decisões do disco. Cache em memória.
     * @returns {object} { cardId: { action, params, originalValue, timestamp, sprintKey } }
     */
    function loadDecisions() {
        if (_decisions !== null) return _decisions;
        try {
            if (window.api.fileExists(DB_FILE)) {
                _decisions = JSON.parse(window.api.readFile(DB_FILE));
            } else {
                _decisions = {};
            }
        } catch (e) {
            console.error('decision-manager: erro ao ler', DB_FILE, e);
            _decisions = {};
        }
        return _decisions;
    }

    /**
     * Salva decisões no disco.
     */
    function saveDecisions() {
        try {
            window.api.writeFile(DB_FILE, JSON.stringify(_decisions || {}, null, 2));
        } catch (e) {
            console.error('decision-manager: erro ao salvar', DB_FILE, e);
        }
    }

    // ============ CRUD ============

    /**
     * Adiciona ou substitui uma decisão para um card.
     * @param {string} cardId
     * @param {string} action - 'move_sprint' | 'change_atribuido' | 'to_backlog'
     * @param {object} params - { targetSprint, targetSprintId } | { targetPerson, targetPersonId } | { destino }
     * @param {*} originalValue - valor atual do campo sendo alterado (para undo)
     * @param {string} sprintKey - sprint de origem (ex: "S01 02-06/Mar")
     */
    function addDecision(cardId, action, params, originalValue, sprintKey) {
        loadDecisions();
        _decisions[cardId] = {
            action: action,
            params: params,
            originalValue: originalValue,
            sprintKey: sprintKey,
            comment: '',
            timestamp: new Date().toISOString()
        };
        saveDecisions();
    }

    /**
     * Define ou atualiza o comentário (POR QUÊ) de uma decisão.
     * IMPL-D.1: PM registra motivo da decisão inline.
     * @param {string} cardId
     * @param {string} comment
     */
    function setComment(cardId, comment) {
        loadDecisions();
        if (_decisions[cardId]) {
            _decisions[cardId].comment = comment || '';
            saveDecisions();
        }
    }

    /**
     * Remove a decisão de um card (undo).
     * @param {string} cardId
     */
    function removeDecision(cardId) {
        loadDecisions();
        if (_decisions[cardId]) {
            delete _decisions[cardId];
            saveDecisions();
        }
    }

    /**
     * Retorna a decisão para um card, ou null.
     * @param {string} cardId
     * @returns {object|null}
     */
    function getDecision(cardId) {
        loadDecisions();
        return _decisions[cardId] || null;
    }

    /**
     * Retorna todas as decisões de um sprint.
     * @param {string} sprintKey
     * @returns {object[]} array de { cardId, action, params, ... }
     */
    function getDecisionsForSprint(sprintKey) {
        loadDecisions();
        var result = [];
        Object.keys(_decisions).forEach(function(cardId) {
            if (_decisions[cardId].sprintKey === sprintKey) {
                result.push(Object.assign({ cardId: cardId }, _decisions[cardId]));
            }
        });
        return result;
    }

    /**
     * Conta decisões pendentes de um sprint.
     * @param {string} sprintKey
     * @returns {number}
     */
    function countForSprint(sprintKey) {
        loadDecisions();
        var count = 0;
        Object.keys(_decisions).forEach(function(cardId) {
            if (_decisions[cardId].sprintKey === sprintKey) count++;
        });
        return count;
    }

    /**
     * Limpa todas as decisões de um sprint (usado após Finalizar Sprint).
     * @param {string} sprintKey
     */
    function clearSprint(sprintKey) {
        loadDecisions();
        Object.keys(_decisions).forEach(function(cardId) {
            if (_decisions[cardId].sprintKey === sprintKey) {
                delete _decisions[cardId];
            }
        });
        saveDecisions();
    }

    /**
     * Limpa tudo.
     */
    function clearAll() {
        _decisions = {};
        saveDecisions();
    }

    /**
     * Força reload do disco (útil após sync externo).
     */
    function reload() {
        _decisions = null;
        return loadDecisions();
    }

    // ============ MUTATION BUILDERS (para 4.7 Finalizar Sprint) ============

    /**
     * Constrói mutations GraphQL para todas as decisões de um sprint.
     * Retorna array de { cardId, cardName, mutation, variables }.
     * @param {string} sprintKey
     * @param {object} cardMap - { cardId: cardObj } para resolver nomes
     * @returns {object[]}
     */
    function buildMutations(sprintKey, cardMap) {
        var decisions = getDecisionsForSprint(sprintKey);
        var mutations = [];
        var COLUMNS = window.mondayClient.COLUMNS;
        var BOARD_ID = window.mondayClient.BOARD_ID;

        decisions.forEach(function(dec) {
            var card = cardMap ? cardMap[dec.cardId] : null;
            var cardName = card ? card.nome : dec.cardId;

            if (dec.action === 'move_sprint') {
                // Muda sprint dropdown para target
                var sprintId = dec.params.targetSprintId;
                if (sprintId) {
                    mutations.push({
                        cardId: dec.cardId,
                        cardName: cardName,
                        action: dec.action,
                        description: 'Mover para ' + dec.params.targetSprint,
                        mutation: 'mutation ($boardId: ID!, $itemId: ID!, $colId: String!, $value: JSON!) { change_column_value(board_id: $boardId, item_id: $itemId, column_id: $colId, value: $value) { id } }',
                        variables: {
                            boardId: String(BOARD_ID),
                            itemId: String(dec.cardId),
                            colId: COLUMNS.sprint,
                            value: JSON.stringify({ ids: [sprintId] })
                        }
                    });
                }
            } else if (dec.action === 'change_atribuido') {
                var personId = dec.params.targetPersonId;
                if (personId) {
                    mutations.push({
                        cardId: dec.cardId,
                        cardName: cardName,
                        action: dec.action,
                        description: 'Atribuir a ' + dec.params.targetPerson,
                        mutation: 'mutation ($boardId: ID!, $itemId: ID!, $colId: String!, $value: JSON!) { change_column_value(board_id: $boardId, item_id: $itemId, column_id: $colId, value: $value) { id } }',
                        variables: {
                            boardId: String(BOARD_ID),
                            itemId: String(dec.cardId),
                            colId: COLUMNS.atribuido,
                            value: JSON.stringify({ ids: [personId] })
                        }
                    });
                }
            } else if (dec.action === 'to_backlog') {
                // Set sprint to Backlog (ID 11)
                var backlogId = window.mondayClient.BACKLOG_SPRINT_ID || 11;
                mutations.push({
                    cardId: dec.cardId,
                    cardName: cardName,
                    action: dec.action,
                    description: 'Mover para Backlog (era ' + (dec.originalValue || '?') + ')',
                    mutation: 'mutation ($boardId: ID!, $itemId: ID!, $colId: String!, $value: JSON!) { change_column_value(board_id: $boardId, item_id: $itemId, column_id: $colId, value: $value) { id } }',
                    variables: {
                        boardId: String(BOARD_ID),
                        itemId: String(dec.cardId),
                        colId: COLUMNS.sprint,
                        value: JSON.stringify({ ids: [backlogId] })
                    }
                });
            }
        });

        return mutations;
    }

    // ============ HELPER: Next Sprint ============

    /**
     * Retorna as opções de sprint disponíveis para "mover".
     * Sprints posteriores ao sprint atual, excluindo o sprint atual.
     * @param {string} currentSprint - label do sprint atual (ex: "S01 02-06/Mar")
     * @returns {object[]} array de { id, label } — id = dropdown ID no Monday, label = display
     */
    function getAvailableSprints(currentSprint) {
        var SPRINT_MAP = window.mondayClient.SPRINT_MAP;
        var BACKLOG_ID = window.mondayClient.BACKLOG_SPRINT_ID;
        var options = [];
        var found = false;

        // Sprint IDs 1..10 ordenados (excluir Backlog do loop principal)
        var ids = Object.keys(SPRINT_MAP).map(Number).sort(function(a, b) { return a - b; })
            .filter(function(id) { return id !== BACKLOG_ID; });

        ids.forEach(function(id) {
            var label = SPRINT_MAP[id];
            if (label === currentSprint) {
                found = true;
                return; // pular o sprint atual
            }
            if (found) {
                // Apenas sprints FUTUROS (não anteriores)
                options.push({ id: id, label: label });
            }
        });

        // Backlog sempre disponível no final
        if (currentSprint !== 'Backlog') {
            options.push({ id: BACKLOG_ID, label: 'Backlog' });
        }

        return options;
    }

    /**
     * Retorna a label do próximo sprint (atalho para mover +1).
     * @param {string} currentSprint
     * @returns {{ id: number, label: string } | null}
     */
    function getNextSprint(currentSprint) {
        var options = getAvailableSprints(currentSprint);
        return options.length > 0 ? options[0] : null;
    }

    // ============ EXPORT ============
    window.decisionManager = {
        loadDecisions: loadDecisions,
        saveDecisions: saveDecisions,
        addDecision: addDecision,
        setComment: setComment,
        removeDecision: removeDecision,
        getDecision: getDecision,
        getDecisionsForSprint: getDecisionsForSprint,
        countForSprint: countForSprint,
        clearSprint: clearSprint,
        clearAll: clearAll,
        reload: reload,
        buildMutations: buildMutations,
        getAvailableSprints: getAvailableSprints,
        getNextSprint: getNextSprint
    };

})();
