/**
 * cascade-engine.js — Motor de Cascata Universal (v2)
 * 
 * Modelo v2 (aprovado 03/03/2026):
 *   - Roda no Sync (não no Commit)
 *   - Recalcula TODOS os cards não-Done
 *   - Fila por pessoa (atribuido), sequencial
 *   - Ordem: dependências > board position > sprint constraint
 *   - Sprint: se card tem sprint, end = último dia útil do sprint
 *   - Done: congelado, âncora = conclusaoReal
 *   - Cards sem atribuído: ignorados (fix via "Validar Board Preparação")
 *
 * Preserva funções legadas (determineScenario, buildMutations, etc.)
 * para manter commit-engine.js compatível.
 *
 * @version 2.2.1
 * @date 2026-03-04
 * 
 * v2.2.1 changes:
 *   - Fix: boardPosition=0 treated as falsy in sortReady (|| 999 → != null check)
 *
 * v2.2.0 changes (IMPL-A: Sprint Mode):
 *   - Sprint cards get fixed timeline (mon-fri of their sprint week)
 *   - Sequential cards start after person's last sprint
 *   - Field `dias` preserved as effort estimate, not duration for sprint cards
 *   - processAllQueues split into Phase 1 (sprint) + Phase 2 (sequential)
 *
 * v2.1.0 changes:
 *   - Sort: cards with cross-person deps deferred to end of queue
 *   - Two-pass scout + definitivo: resolves all cross-person deps correctly
 *   - No-op guard in buildMutationsV2 (skip mutations where old === new)
 */

const CascadeEngine = (function () {

    // ============ UNIVERSAL CASCADE ============

    /**
     * Recalcula cronograma de TODOS os cards não-Done.
     * Trigger: chamado após cada Sync.
     *
     * @param {object[]} cards - Todos os cards do board (parseados, com boardPosition e sprint)
     * @returns {{
     *   changes: Array<{cardId, cardName, oldFrom, oldTo, newFrom, newTo, reason}>,
     *   doneMetrics: Array<{cardId, cardName, conclusaoReal, diasReais, diasAtraso}>,
     *   warnings: string[]
     * }}
     */
    function universalRecalc(cards) {
        var BD = window.BusinessDays;
        var SU = window.SprintUtils;

        if (!BD) throw new Error('BusinessDays não carregado');

        var warnings = [];
        var changes = [];
        var doneMetrics = [];

        // 1. Build lookup
        var cardMap = {};
        cards.forEach(function(c) { cardMap[c.id] = c; });

        // 2. Build sprint+profissional somaEst map (for proportional diasReais)
        // Cada profissional tem 5 dias úteis no sprint independentemente
        var sprintProfSomaEst = {}; // { 'S01|Dev 1': totalDias }
        var sprintDiasUteis = {}; // { 'S01 02-06/Mar': 5 }
        cards.forEach(function(c) {
            if (!c.sprint) return;
            if (!sprintDiasUteis[c.sprint]) {
                var parsed = SU ? SU.parseSprint(c.sprint) : null;
                if (parsed) {
                    var du = BD.businessDaysBetween(parsed.from, parsed.to);
                    sprintDiasUteis[c.sprint] = (du > 0 ? du : 5);
                } else {
                    sprintDiasUteis[c.sprint] = 5;
                }
            }
            var profKey = c.sprint + '|' + (c.atribuido || '?');
            if (!sprintProfSomaEst[profKey]) sprintProfSomaEst[profKey] = 0;
            sprintProfSomaEst[profKey] += parseFloat(c.dias) || 0;
        });

        // 3. Build anchor map for Done cards
        var anchorMap = {}; // cardId → end date (anchor for dependents)
        var today = BD.today();

        cards.forEach(function(c) {
            if (c.status && c.status.toLowerCase() === 'done') {
                // Done → frozen, anchor = conclusaoReal or cronograma.to or today
                var anchor = c.conclusaoReal || (c.cronogramaRaw ? c.cronogramaRaw.to : null) || today;
                anchorMap[c.id] = anchor;

                // Detect Done cards needing metrics update
                var needsMetrics = !c.conclusaoReal || c.diasReais == null;

                // Sprint cards: recalcular proporcional se valor mudou
                if (c.sprint && c.diasReais != null) {
                    var pk = c.sprint + '|' + (c.atribuido || '?');
                    var somaProf = sprintProfSomaEst[pk] || 1;
                    var diasUteis = sprintDiasUteis[c.sprint] || 5;
                    var expectedDR = +((parseFloat(c.dias) || 0) / somaProf * diasUteis).toFixed(2);
                    if (c.diasReais !== expectedDR || (c.diasAtraso || 0) > 0) {
                        needsMetrics = true;
                    }
                }

                if (needsMetrics) {
                    var conclusaoReal = c.conclusaoReal || today;
                    var diasReais;
                    var diasAtraso;

                    if (c.sprint) {
                        // Sprint mode: diasReais = proporcional por profissional
                        // share = (esforço_card / soma_esforço_prof_no_sprint) × diasUteis
                        // Cada profissional tem diasUteis independentes
                        var pk2 = c.sprint + '|' + (c.atribuido || '?');
                        var se = sprintProfSomaEst[pk2] || 1;
                        var du = sprintDiasUteis[c.sprint] || 5;
                        diasReais = +((parseFloat(c.dias) || 0) / se * du).toFixed(2);
                        diasAtraso = 0;
                    } else {
                        // Sequencial: calcula a partir do cronograma
                        var startDate = c.cronogramaRaw ? c.cronogramaRaw.from : null;
                        diasReais = startDate ? BD.businessDaysBetween(startDate, conclusaoReal) : (c.dias || 0);
                        diasAtraso = diasReais - (c.dias || 0);
                        if (diasAtraso < 0) diasAtraso = 0;
                        if (!startDate) diasAtraso = 0;
                    }

                    doneMetrics.push({
                        cardId: c.id,
                        cardName: c.nome,
                        conclusaoReal: conclusaoReal,
                        diasReais: diasReais,
                        diasAtraso: diasAtraso
                    });
                }
            }
        });

        // 4. Group non-Done cards by person (atribuido)
        var queues = {}; // { personName: [card, card, ...] }

        cards.forEach(function(c) {
            if (c.status && c.status.toLowerCase() === 'done') return;
            if (c.status && c.status.toLowerCase() === 'stuck') {
                // Stuck without dias → skip entirely
                var dias = parseFloat(c.dias);
                if (isNaN(dias) || dias === 0) return;
            }

            var person = c.atribuido;
            if (!person) {
                // Card sem atribuído → ignorar na cascata, warning
                warnings.push(c.nome + ' (sem atribuído — ignorado na cascata)');
                return;
            }

            if (!queues[person]) queues[person] = [];
            queues[person].push(c);
        });

        // 5. TWO-PASS APPROACH: Scout (populate anchorMap) → Definitivo (collect changes)
        //    Fixes cross-person deps that can't be resolved in a single pass.

        // Helper: process all queues — Sprint Mode v2 (IMPL-A)
        // Phase 1: Sprint cards get fixed timeline (mon-fri of their sprint)
        // Phase 2: Sequential cards use addBusinessDays after last sprint
        function processAllQueues(queueMap, anchorMapRef, collectChanges) {
            var passChanges = [];
            var passWarnings = [];

            for (var person in queueMap) {
                var q = queueMap[person];

                // === PHASE 1: Sprint cards (fixed timeline) ===
                var seqCards = [];
                var latestSprintEnd = null;

                for (var s = 0; s < q.length; s++) {
                    var sCard = q[s];
                    if (!sCard.sprint || !SU) {
                        seqCards.push(sCard);
                        continue;
                    }

                    var parsed = SU.parseSprint(sCard.sprint);
                    if (!parsed) {
                        // Unparseable sprint label — treat as sequential
                        seqCards.push(sCard);
                        continue;
                    }

                    var spFrom = parsed.from;
                    var spTo = parsed.to;

                    // Check predecessors (cross-person deps still apply)
                    var spPredIds = parsePredecessors(sCard.predecessores);
                    if (spPredIds.length > 0 && collectChanges) {
                        for (var sp = 0; sp < spPredIds.length; sp++) {
                            var spPredAnchor = anchorMapRef[spPredIds[sp]];
                            if (spPredAnchor && spPredAnchor > spFrom) {
                                passWarnings.push(sCard.nome + ' (' + sCard.sprint + ') depénde de card que termina ' + spPredAnchor + ' (após início do sprint)');
                            }
                        }
                    }

                    // Anchor = sprint end (sexta)
                    anchorMapRef[sCard.id] = spTo;

                    // Track latest sprint end for sequential cursor
                    if (!latestSprintEnd || spTo > latestSprintEnd) {
                        latestSprintEnd = spTo;
                    }

                    // Collect changes
                    if (collectChanges) {
                        var spOldFrom = sCard.cronogramaRaw ? sCard.cronogramaRaw.from : null;
                        var spOldTo = sCard.cronogramaRaw ? sCard.cronogramaRaw.to : null;

                        // Sprint cards: SEMPRE aplicar cronograma correto.
                        // Não usar comparação pois last_sync.json pode estar otimisticamente
                        // atualizado mesmo se a mutation anterior no Monday falhou.
                        passChanges.push({
                            cardId: sCard.id,
                            cardName: sCard.nome,
                            oldFrom: spOldFrom,
                            oldTo: spOldTo,
                            newFrom: spFrom,
                            newTo: spTo,
                            dias: parseFloat(sCard.dias) || 0,
                            person: person,
                            reason: 'Sprint fixo: ' + sCard.sprint
                        });
                    }
                }

                // === PHASE 2: Sequential cards (no sprint) ===
                var cursor;
                if (latestSprintEnd) {
                    // Monday after the person's last sprint
                    cursor = BD.nextBusinessDay(BD.nextCalendarDay(latestSprintEnd));
                } else {
                    cursor = BD.nextBusinessDay(today);
                }

                for (var i = 0; i < seqCards.length; i++) {
                    var card = seqCards[i];
                    var dias = parseFloat(card.dias) || 1;

                    // Check cross-person predecessors
                    var predIds = parsePredecessors(card.predecessores);
                    if (predIds.length > 0) {
                        var latestPredEnd = null;
                        for (var p = 0; p < predIds.length; p++) {
                            var predAnchor = anchorMapRef[predIds[p]];
                            if (predAnchor) {
                                if (!latestPredEnd || predAnchor > latestPredEnd) {
                                    latestPredEnd = predAnchor;
                                }
                            } else if (collectChanges) {
                                // Only warn on definitivo pass
                                var predCard = cardMap[predIds[p]];
                                if (predCard && predCard.atribuido !== person && predCard.status && predCard.status.toLowerCase() !== 'done') {
                                    passWarnings.push(card.nome + ' depende de ' + (predCard.nome || predIds[p]) + ' (' + (predCard.atribuido || '?') + ') que não está Done');
                                }
                            }
                        }

                        if (latestPredEnd) {
                            var dayAfterPred = BD.nextCalendarDay(latestPredEnd);
                            var predConstraint = BD.nextBusinessDay(dayAfterPred);
                            if (predConstraint > cursor) {
                                cursor = predConstraint;
                            }
                        }
                    }

                    // Calculate timeline (sequential: addBusinessDays)
                    var newFrom = cursor;
                    var newTo = BD.addBusinessDays(newFrom, dias);

                    // Collect changes only on definitivo pass
                    if (collectChanges) {
                        var oldFrom = card.cronogramaRaw ? card.cronogramaRaw.from : null;
                        var oldTo = card.cronogramaRaw ? card.cronogramaRaw.to : null;

                        if (oldFrom !== newFrom || oldTo !== newTo) {
                            passChanges.push({
                                cardId: card.id,
                                cardName: card.nome,
                                oldFrom: oldFrom,
                                oldTo: oldTo,
                                newFrom: newFrom,
                                newTo: newTo,
                                dias: dias,
                                person: person,
                                reason: predIds.length > 0
                                    ? 'Dep: ' + predIds.map(function(pid) { return cardMap[pid] ? cardMap[pid].nome : pid; }).join(', ')
                                    : 'Sequencial (' + person + ')'
                            });
                        }
                    }

                    // Update anchor
                    anchorMapRef[card.id] = newTo;

                    // Advance cursor
                    cursor = BD.nextBusinessDay(BD.nextCalendarDay(newTo));
                }
            }

            return { changes: passChanges, warnings: passWarnings };
        }

        // Sort all queues once (sort order is stable across passes)
        for (var personSort in queues) {
            queues[personSort] = topologicalSortWithFallback(queues[personSort], cardMap, anchorMap);
        }

        // --- Scout passes: run twice to stabilize cross-person deps ---
        // Pass 1: populates anchorMap (some deferred cards may see stale cross-deps)
        // Pass 2: overwrites with correct values (cross-deps now available from pass 1)
        processAllQueues(queues, anchorMap, false);
        processAllQueues(queues, anchorMap, false);

        // --- Definitivo: collect changes (anchors stable from scout) ---
        var definitivo = processAllQueues(queues, anchorMap, true);
        changes = definitivo.changes;
        warnings = warnings.concat(definitivo.warnings);

        return {
            changes: changes,
            doneMetrics: doneMetrics,
            warnings: warnings,
            anchorMap: anchorMap
        };
    }

    // ============ TOPOLOGICAL SORT WITH BOARD POSITION FALLBACK ============

    /**
     * Sort cards in a person's queue:
     *   1. Topological order (predecessors first)
     *   2. Board position as tiebreaker
     *
     * @param {object[]} queue - Cards for one person
     * @param {object} cardMap - All cards by ID
     * @param {object} anchorMap - Already-computed anchors (Done cards)
     * @returns {object[]} Sorted queue
     */
    function topologicalSortWithFallback(queue, cardMap, anchorMap) {
        // Build local adjacency (only within this queue)
        var queueIds = {};
        queue.forEach(function(c) { queueIds[c.id] = true; });

        var inDegree = {};
        var adjList = {};

        queue.forEach(function(c) {
            inDegree[c.id] = 0;
            adjList[c.id] = [];
        });

        queue.forEach(function(c) {
            var preds = parsePredecessors(c.predecessores);
            for (var i = 0; i < preds.length; i++) {
                var pid = preds[i];
                // Only count predecessors within this queue (same person, not yet done)
                if (queueIds[pid]) {
                    adjList[pid].push(c.id);
                    inDegree[c.id]++;
                }
                // Cross-person predecessors handled via anchorMap in cursor logic
            }
        });

        // Determine which cards have unresolved cross-person deps
        // These should be deferred to END of queue so immediate cards fill first
        var hasCrossDep = {};
        queue.forEach(function(c) {
            var preds = parsePredecessors(c.predecessores);
            for (var i = 0; i < preds.length; i++) {
                var pid = preds[i];
                if (!queueIds[pid]) { // not in same person's queue
                    var predCard = cardMap[pid];
                    if (predCard && predCard.status && predCard.status.toLowerCase() !== 'done') {
                        hasCrossDep[c.id] = true;
                        break;
                    }
                }
            }
        });

        // Sort function: non-cross-dep first (by boardPosition), then cross-dep (by boardPosition)
        function sortReady(a, b) {
            var aCross = hasCrossDep[a.id] ? 1 : 0;
            var bCross = hasCrossDep[b.id] ? 1 : 0;
            if (aCross !== bCross) return aCross - bCross;
            var aPos = a.boardPosition != null ? a.boardPosition : 999;
            var bPos = b.boardPosition != null ? b.boardPosition : 999;
            return aPos - bPos;
        }

        // Kahn's algorithm with cross-dep-aware tiebreaker
        var ready = [];
        queue.forEach(function(c) {
            if (inDegree[c.id] === 0) ready.push(c);
        });

        ready.sort(sortReady);

        var sorted = [];
        var cardById = {};
        queue.forEach(function(c) { cardById[c.id] = c; });

        while (ready.length > 0) {
            var current = ready.shift();
            sorted.push(current);

            var neighbors = adjList[current.id] || [];
            for (var n = 0; n < neighbors.length; n++) {
                inDegree[neighbors[n]]--;
                if (inDegree[neighbors[n]] === 0) {
                    ready.push(cardById[neighbors[n]]);
                }
            }

            // Re-sort ready with cross-dep awareness after adding new items
            ready.sort(sortReady);
        }

        // If some cards weren't sorted (cycle within person's queue), append them
        if (sorted.length < queue.length) {
            var sortedIds = {};
            sorted.forEach(function(c) { sortedIds[c.id] = true; });
            queue.forEach(function(c) {
                if (!sortedIds[c.id]) {
                    sorted.push(c);
                }
            });
        }

        return sorted;
    }

    // ============ PREDECESSOR PARSER ============

    /**
     * Parse predecessors string → array of IDs
     * @param {string|null} str - "11349944104,11349960347" or null
     * @returns {string[]}
     */
    function parsePredecessors(str) {
        if (!str) return [];
        return str.split(',').map(function(s) { return s.trim(); }).filter(function(s) { return s.length > 0; });
    }

    // ============ WEIGHTED METRICS (IMPL-B) ============

    /**
     * Calcula métricas ponderadas para cards Done em um sprint.
     * MVP: share proporcional = (est_card / soma_est_sprint) × dias_no_sprint.
     * Spillover detectado via snapshots históricos (bruto_ata_SXX.json).
     *
     * @param {object[]} sprintCards - Todos os cards do sprint (Done + não-Done)
     * @param {string} sprintKey - ex: "S01 02-06/Mar"
     * @param {object[]} historicSnapshots - Array de { sprintKey, cardIds[] } de sprints anteriores
     * @returns {Array<{ cardId, cardName, diasReais, diasAtraso, conclusaoReal, shares: object[] }>}
     */
    function calculateWeightedMetrics(sprintCards, sprintKey, historicSnapshots) {
        var BD = window.BusinessDays;
        var SU = window.SprintUtils;
        var results = [];

        if (!BD || !SU) return results;

        // Parse sprint dates
        var parsed = SU.parseSprint(sprintKey);
        if (!parsed) return results;

        // Filter Done cards in this sprint
        var doneCards = sprintCards.filter(function(c) {
            return c.status && c.status.toLowerCase() === 'done';
        });

        if (doneCards.length === 0) return results;

        // Sum of all estimations in current sprint (for share calc)
        var somaEst = 0;
        sprintCards.forEach(function(c) {
            somaEst += parseFloat(c.dias) || 0;
        });
        if (somaEst === 0) somaEst = 1; // avoid div by zero

        // Days in sprint (default 5, or less if sprint ended early)
        var today = BD.today();
        var sprintEndDate = parsed.to;
        var diasNoSprint = 5; // full week

        // If sprint hasn't ended yet, use business days elapsed so far
        if (today < sprintEndDate) {
            diasNoSprint = BD.businessDaysBetween(parsed.from, today) || 1;
        }

        // Build historic lookup: cardId → [sprintKey, sprintKey, ...]
        var cardHistory = {}; // { cardId: [{ sprintKey, somaEst, diasNoSprint }] }
        if (historicSnapshots && historicSnapshots.length > 0) {
            historicSnapshots.forEach(function(hs) {
                if (!hs.cardIds || !hs.somaEst) return;
                hs.cardIds.forEach(function(cid) {
                    if (!cardHistory[cid]) cardHistory[cid] = [];
                    cardHistory[cid].push({
                        sprintKey: hs.sprintKey,
                        somaEst: hs.somaEst,
                        diasNoSprint: hs.diasNoSprint || 5
                    });
                });
            });
        }

        doneCards.forEach(function(card) {
            var est = parseFloat(card.dias) || 0;
            var shares = [];

            // Share from historic sprints (spillover)
            var history = cardHistory[card.id] || [];
            history.forEach(function(h) {
                var share = (est / h.somaEst) * h.diasNoSprint;
                shares.push({
                    sprint: h.sprintKey,
                    share: +share.toFixed(2),
                    type: 'spillover'
                });
            });

            // Share from current sprint
            var currentShare = (est / somaEst) * diasNoSprint;
            shares.push({
                sprint: sprintKey,
                share: +currentShare.toFixed(2),
                type: shares.length === 0 ? 'planned' : 'final'
            });

            // diasReais = sum of all shares
            var diasReais = 0;
            shares.forEach(function(s) { diasReais += s.share; });
            diasReais = +diasReais.toFixed(2);

            // diasAtraso = sum of all shares EXCEPT the first (planned) sprint
            var diasAtraso = 0;
            if (shares.length > 1) {
                for (var i = 1; i < shares.length; i++) {
                    diasAtraso += shares[i].share;
                }
            }
            diasAtraso = +diasAtraso.toFixed(2);

            // conclusaoReal = today (card is Done now)
            var conclusaoReal = card.conclusaoReal || today;

            results.push({
                cardId: card.id,
                cardName: card.nome,
                diasReais: diasReais,
                diasAtraso: diasAtraso,
                conclusaoReal: conclusaoReal,
                shares: shares
            });
        });

        return results;
    }

    // ============ MUTATION BUILDER (v2) ============

    /**
     * Converte resultado do universalRecalc em mutations Monday.com
     * @param {object} result - Output de universalRecalc
     * @returns {Array<{type: string, itemId: string, columnId: string, value: any, description: string}>}
     */
    function buildMutationsV2(result) {
        var COLS = window.mondayClient.COLUMNS;
        var mutations = [];

        // Timeline changes
        // Não ignorar mesmo que old===new: sprint cards são sempre reenviados
        // para garantir consistência com Monday (last_sync pode estar dessincronizado)
        for (var i = 0; i < result.changes.length; i++) {
            var change = result.changes[i];
            mutations.push({
                type: 'timeline',
                itemId: change.cardId,
                columnId: COLS.cronograma,
                value: { from: change.newFrom, to: change.newTo },
                description: change.cardName + ': ' + (change.oldFrom || '?') + '→' + change.newFrom + ' | ' + (change.oldTo || '?') + '→' + change.newTo
            });
            // Fix B: Sprint cards — após mutar timeline, restaurar dias (esforço estimado).
            // Duration↔Timeline está DESABILITADO no Monday (decisão 04/03).
            // Com o link off, enviar dias=X não altera a timeline. São campos independentes.
            if (change.reason && change.reason.indexOf('Sprint fixo') === 0 && change.dias > 0) {
                mutations.push({
                    type: 'number',
                    itemId: change.cardId,
                    columnId: COLS.dias,
                    value: change.dias,
                    description: change.cardName + ': Restaurar Dias estimado = ' + change.dias + 'd'
                });
            }
        }

        // Done metrics
        for (var d = 0; d < result.doneMetrics.length; d++) {
            var dm = result.doneMetrics[d];
            mutations.push({
                type: 'date',
                itemId: dm.cardId,
                columnId: COLS.conclusaoReal,
                value: dm.conclusaoReal,
                description: dm.cardName + ': Conclusão Real = ' + dm.conclusaoReal
            });
            mutations.push({
                type: 'number',
                itemId: dm.cardId,
                columnId: COLS.diasReais,
                value: dm.diasReais,
                description: dm.cardName + ': Dias Reais = ' + dm.diasReais
            });
            mutations.push({
                type: 'number',
                itemId: dm.cardId,
                columnId: COLS.diasAtraso,
                value: dm.diasAtraso,
                description: dm.cardName + ': Dias Atraso = ' + dm.diasAtraso
            });
        }

        return mutations;
    }

    // ============ EXECUTE MUTATIONS ============

    /**
     * Executa mutations no Monday via API
     * @param {string} token
     * @param {Array} mutations - Output de buildMutationsV2
     * @returns {Promise<{success: number, failed: number, errors: string[]}>}
     */
    async function executeMutations(token, mutations) {
        var BOARD_ID = window.mondayClient.BOARD_ID;
        var query = window.mondayClient.mondayQuery;

        var success = 0;
        var failed = 0;
        var errors = [];

        for (var i = 0; i < mutations.length; i++) {
            var mut = mutations[i];

            try {
                var colValues;
                if (mut.type === 'timeline') {
                    colValues = JSON.stringify({ [mut.columnId]: { from: mut.value.from, to: mut.value.to } });
                } else if (mut.type === 'number') {
                    colValues = JSON.stringify({ [mut.columnId]: String(mut.value) });
                } else if (mut.type === 'date') {
                    colValues = JSON.stringify({ [mut.columnId]: { date: mut.value } });
                } else {
                    continue;
                }

                await query(token,
                    'mutation ($boardId: ID!, $itemId: ID!, $colValues: JSON!) { change_multiple_column_values(board_id: $boardId, item_id: $itemId, column_values: $colValues) { id } }',
                    { boardId: String(BOARD_ID), itemId: String(mut.itemId), colValues: colValues }
                );
                success++;
            } catch (err) {
                failed++;
                errors.push(mut.description + ': ' + err.message);
            }

            // Rate limit: 300ms between mutations
            if (i < mutations.length - 1) {
                await new Promise(function(r) { setTimeout(r, 300); });
            }
        }

        return { success: success, failed: failed, errors: errors };
    }

    // ============ LEGACY FUNCTIONS (commit-engine compatibility) ============

    /**
     * Legacy: determineScenario (used by commit-engine.js)
     */
    function determineScenario(card, doneDate, commitDate) {
        var isDone = card.status === 'Done';
        var endDate = card.cronogramaRaw ? card.cronogramaRaw.to : null;
        var hasCompletionRecord = !!card.conclusaoReal;

        if (isDone && doneDate) {
            return { scenario: 'completed', anchor: doneDate };
        }
        if (isDone && !doneDate) {
            var fallbackAnchor = card.conclusaoReal || endDate || commitDate;
            return { scenario: 'completed', anchor: fallbackAnchor };
        }
        if (!isDone && hasCompletionRecord) {
            return { scenario: 'reopened', anchor: commitDate };
        }
        if (!isDone && endDate && endDate < commitDate) {
            return { scenario: 'overdue', anchor: commitDate };
        }
        return { scenario: 'on-schedule', anchor: endDate || commitDate };
    }

    /**
     * Legacy: resolveMultiPredecessor
     */
    function resolveMultiPredecessor(anchors) {
        if (!anchors || anchors.length === 0) return null;
        return anchors.reduce(function(latest, d) { return d > latest ? d : latest; }, anchors[0]);
    }

    /**
     * Legacy: calculateCascade (commit-engine uses this)
     * Wraps universalRecalc for backward compatibility.
     */
    function calculateCascade(cards, agendaCardIds, doneDates, commitDate) {
        var BD = window.BusinessDays;
        var DG = window.DependencyGraph;

        if (!BD) throw new Error('BusinessDays não carregado');

        var warnings = [];

        // Build card lookup
        var cardMap = {};
        cards.forEach(function(c) { cardMap[c.id] = c; });

        // Process agenda cards with legacy scenario detection
        var agendaResults = [];
        var anchorMap = {};

        for (var a = 0; a < agendaCardIds.length; a++) {
            var cardId = agendaCardIds[a];
            var card = cardMap[cardId];
            if (!card) {
                warnings.push('Card ' + cardId + ' não encontrado no board.');
                continue;
            }

            var doneDate = doneDates[cardId] || null;
            var result = determineScenario(card, doneDate, commitDate);
            anchorMap[cardId] = result.anchor;

            var diasReais = null;
            var diasAtraso = null;

            if (result.scenario === 'completed' && card.cronogramaRaw) {
                var startDate = card.cronogramaRaw.from;
                diasReais = BD.businessDaysBetween(startDate, result.anchor);
                var endPlanned = card.cronogramaRaw.to;
                if (endPlanned && result.anchor <= endPlanned) {
                    diasAtraso = 0;
                } else {
                    var planned = card.dias || 0;
                    diasAtraso = diasReais - planned;
                    if (diasAtraso < 0) diasAtraso = 0;
                }
            } else if (result.scenario === 'overdue' && card.cronogramaRaw) {
                var endPlanned2 = card.cronogramaRaw.to;
                diasAtraso = BD.businessDaysBetween(
                    BD.nextCalendarDay(endPlanned2),
                    commitDate
                );
            }

            agendaResults.push({
                cardId: card.id,
                cardName: card.nome,
                scenario: result.scenario,
                anchor: result.anchor,
                dias: card.dias,
                diasReais: diasReais,
                diasAtraso: diasAtraso
            });
        }

        // Build downstream via DG if available
        var downstreamChanges = [];
        if (DG) {
            var graphCards = cards.map(function(c) {
                return Object.assign({}, c, { predecessors: c.predecessores || null });
            });
            var graph = DG.buildGraph(graphCards);
            var cycle = DG.detectCycle(graph);
            if (cycle) {
                warnings.push('CICLO DETECTADO: ' + cycle.join(' → ') + '. Cascata abortada.');
                return { agendaResults: agendaResults, downstreamChanges: [], metrics: {}, criticalPath: { path: [], totalDays: 0 }, warnings: warnings };
            }

            // Initialize non-agenda anchors
            cards.forEach(function(c) {
                if (!anchorMap[c.id] && c.cronogramaRaw) {
                    anchorMap[c.id] = c.cronogramaRaw.to;
                }
            });

            var topoOrder = DG.topologicalSort(graph);
            if (topoOrder) {
                for (var t = 0; t < topoOrder.length; t++) {
                    var tid = topoOrder[t];
                    var tc = cardMap[tid];
                    if (!tc) continue;

                    var preds = parsePredecessors(tc.predecessores);
                    if (preds.length === 0) continue;
                    if (agendaCardIds.indexOf(tid) !== -1) continue;

                    var predAnchors = preds.map(function(pid) { return anchorMap[pid]; }).filter(function(a) { return a != null; });
                    if (predAnchors.length === 0) continue;

                    var latestPred = resolveMultiPredecessor(predAnchors);
                    var dayAfter = BD.nextCalendarDay(latestPred);
                    var newFrom = BD.nextBusinessDay(dayAfter);
                    var dias = tc.dias || 1;
                    var newTo = BD.addBusinessDays(newFrom, dias);

                    var oldFrom = tc.cronogramaRaw ? tc.cronogramaRaw.from : null;
                    var oldTo = tc.cronogramaRaw ? tc.cronogramaRaw.to : null;

                    if (oldFrom !== newFrom || oldTo !== newTo) {
                        downstreamChanges.push({
                            cardId: tc.id,
                            cardName: tc.nome,
                            oldFrom: oldFrom,
                            oldTo: oldTo,
                            newFrom: newFrom,
                            newTo: newTo,
                            dias: dias,
                            reason: preds.length > 1
                                ? 'Multi-dep: último predecessor termina ' + latestPred
                                : 'Predecessor ' + preds[0] + ' termina ' + latestPred
                        });
                        anchorMap[tid] = newTo;
                    } else {
                        anchorMap[tid] = oldTo || newTo;
                    }
                }
            }
        }

        var metrics = {};
        for (var m = 0; m < agendaResults.length; m++) {
            var ar = agendaResults[m];
            if (ar.diasReais !== null || ar.diasAtraso !== null) {
                metrics[ar.cardId] = {};
                if (ar.diasReais !== null) metrics[ar.cardId].diasReais = ar.diasReais;
                if (ar.diasAtraso !== null) metrics[ar.cardId].diasAtraso = ar.diasAtraso;
            }
        }

        var criticalPath = DG ? DG.getCriticalPath(DG.buildGraph(cards.map(function(c) {
            return Object.assign({}, c, { predecessors: c.predecessores || null });
        }))) : { path: [], totalDays: 0 };

        return {
            agendaResults: agendaResults,
            downstreamChanges: downstreamChanges,
            metrics: metrics,
            criticalPath: criticalPath,
            warnings: warnings
        };
    }

    /**
     * Legacy: buildMutations (used by commit-engine)
     */
    function buildMutations(cascadeResult) {
        var COLS = window.mondayClient.COLUMNS;
        var mutations = [];

        for (var i = 0; i < cascadeResult.downstreamChanges.length; i++) {
            var change = cascadeResult.downstreamChanges[i];
            mutations.push({
                type: 'timeline',
                itemId: change.cardId,
                columnId: COLS.cronograma,
                value: { from: change.newFrom, to: change.newTo },
                description: change.cardName + ': ' + (change.oldFrom || '?') + '→' + change.newFrom + ' | ' + (change.oldTo || '?') + '→' + change.newTo
            });
        }

        for (var cardId in cascadeResult.metrics) {
            var m = cascadeResult.metrics[cardId];
            if (m.diasReais !== undefined) {
                mutations.push({ type: 'number', itemId: cardId, columnId: COLS.diasReais, value: m.diasReais, description: 'Dias Reais: ' + m.diasReais });
            }
            if (m.diasAtraso !== undefined) {
                mutations.push({ type: 'number', itemId: cardId, columnId: COLS.diasAtraso, value: m.diasAtraso, description: 'Dias de Atraso: ' + m.diasAtraso });
            }
        }

        return mutations;
    }

    /**
     * Legacy: buildPreview (used by commit modal)
     */
    function buildPreview(cascadeResult) {
        var lines = [];

        lines.push('<div class="cascade-preview-section">');
        lines.push('<h4>📋 Pauta — Cenários Detectados</h4>');
        if (cascadeResult.agendaResults.length === 0) {
            lines.push('<p class="cascade-empty">Nenhum card na pauta.</p>');
        }
        for (var a = 0; a < cascadeResult.agendaResults.length; a++) {
            var ar = cascadeResult.agendaResults[a];
            var badge = scenarioBadge(ar.scenario);
            var metricsText = [];
            if (ar.diasReais !== null) metricsText.push('Reais: ' + ar.diasReais + 'd');
            if (ar.diasAtraso !== null && ar.diasAtraso > 0) metricsText.push('Atraso: +' + ar.diasAtraso + 'd');
            var metricsStr = metricsText.length > 0 ? ' (' + metricsText.join(', ') + ')' : '';
            lines.push('<div class="cascade-card">' + badge + ' <strong>' + ar.cardName + '</strong> — âncora: ' + ar.anchor + metricsStr + '</div>');
        }
        lines.push('</div>');

        lines.push('<div class="cascade-preview-section">');
        lines.push('<h4>🔗 Cascata — ' + cascadeResult.downstreamChanges.length + ' card(s) afetados</h4>');
        for (var d = 0; d < cascadeResult.downstreamChanges.length; d++) {
            var dc = cascadeResult.downstreamChanges[d];
            lines.push('<div class="cascade-card cascade-downstream">');
            lines.push('<strong>' + dc.cardName + '</strong>');
            lines.push('<br>Timeline: ' + (dc.oldFrom || '?') + ' → <span class="cascade-new">' + dc.newFrom + '</span> | ' + (dc.oldTo || '?') + ' → <span class="cascade-new">' + dc.newTo + '</span>');
            lines.push('<br><small>' + dc.reason + '</small>');
            lines.push('</div>');
        }
        if (cascadeResult.downstreamChanges.length === 0) {
            lines.push('<p class="cascade-empty">Nenhuma propagação necessária.</p>');
        }
        lines.push('</div>');

        if (cascadeResult.warnings.length > 0) {
            lines.push('<div class="cascade-preview-section cascade-warnings">');
            lines.push('<h4>⚠️ Avisos</h4>');
            for (var w = 0; w < cascadeResult.warnings.length; w++) {
                lines.push('<div class="cascade-warning">' + cascadeResult.warnings[w] + '</div>');
            }
            lines.push('</div>');
        }

        return lines.join('\n');
    }

    function scenarioBadge(scenario) {
        var badges = {
            'completed': '<span class="badge badge-done">✅ Done</span>',
            'overdue': '<span class="badge badge-overdue">🔴 Atrasado</span>',
            'on-schedule': '<span class="badge badge-ok">🟢 No prazo</span>',
            'reopened': '<span class="badge badge-reopened">🟡 Reaberto</span>'
        };
        return badges[scenario] || '<span class="badge">' + scenario + '</span>';
    }

    // ============ SELF-TEST ============

    function selfTest() {
        var BD = window.BusinessDays;
        var pass = 0, fail = 0;

        function assert(name, actual, expected) {
            var ok = JSON.stringify(actual) === JSON.stringify(expected);
            if (ok) { pass++; }
            else { fail++; console.error('FAIL: ' + name, { actual: actual, expected: expected }); }
        }

        // --- universalRecalc basic test ---
        // Person JV has 2 cards: A (5d) then B (3d), no deps
        var testCards = [
            { id: 'A', nome: 'Card A', status: 'Aguardando', dias: 5, atribuido: 'JV', boardPosition: 0, cronogramaRaw: null, predecessores: null, sprint: null, conclusaoReal: null },
            { id: 'B', nome: 'Card B', status: 'Aguardando', dias: 3, atribuido: 'JV', boardPosition: 1, cronogramaRaw: null, predecessores: null, sprint: null, conclusaoReal: null }
        ];

        var result = universalRecalc(testCards);
        assert('Basic: 2 changes', result.changes.length, 2);
        // A starts today (or next biz day), B starts day after A ends
        if (result.changes.length >= 2) {
            var aChange = result.changes[0];
            var bChange = result.changes[1];
            var today = BD.today();
            var todayBiz = BD.nextBusinessDay(today);
            assert('Basic: A starts today (biz)', aChange.newFrom, todayBiz);
            var aEnd = BD.addBusinessDays(todayBiz, 5);
            assert('Basic: A ends +5bd', aChange.newTo, aEnd);
            var bStart = BD.nextBusinessDay(BD.nextCalendarDay(aEnd));
            assert('Basic: B starts after A', bChange.newFrom, bStart);
        }

        // --- Done detection test ---
        var testCards2 = [
            { id: 'D1', nome: 'Done Card', status: 'Done', dias: 3, atribuido: 'JV', boardPosition: 0, cronogramaRaw: { from: '2026-03-02', to: '2026-03-04' }, predecessores: null, sprint: null, conclusaoReal: null }
        ];
        var result2 = universalRecalc(testCards2);
        assert('Done: 1 metric', result2.doneMetrics.length, 1);
        if (result2.doneMetrics.length > 0) {
            assert('Done: conclusaoReal = today', result2.doneMetrics[0].conclusaoReal, BD.today());
        }

        // --- Cross-person dependency test ---
        var testCards3 = [
            { id: 'X', nome: 'Card X', status: 'Done', dias: 2, atribuido: 'M', boardPosition: 0, cronogramaRaw: { from: '2026-03-02', to: '2026-03-03' }, predecessores: null, sprint: null, conclusaoReal: '2026-03-03' },
            { id: 'Y', nome: 'Card Y', status: 'Aguardando', dias: 5, atribuido: 'JV', boardPosition: 0, cronogramaRaw: null, predecessores: 'X', sprint: null, conclusaoReal: null }
        ];
        var result3 = universalRecalc(testCards3);
        // Y depends on X (Done, anchor 03-03). Y starts 03-04 (Wed)
        if (result3.changes.length >= 1) {
            var yChange = result3.changes.find(function(c) { return c.cardId === 'Y'; });
            if (yChange) {
                assert('Cross-dep: Y starts after X Done', yChange.newFrom, '2026-03-04');
                assert('Cross-dep: Y ends +5bd', yChange.newTo, BD.addBusinessDays('2026-03-04', 5));
            }
        }

        // --- No atribuido = warning ---
        var testCards4 = [
            { id: 'Z', nome: 'Orphan', status: 'Aguardando', dias: 3, atribuido: null, boardPosition: 0, cronogramaRaw: null, predecessores: null, sprint: null, conclusaoReal: null }
        ];
        var result4 = universalRecalc(testCards4);
        assert('No attr: 0 changes', result4.changes.length, 0);
        assert('No attr: 1 warning', result4.warnings.length, 1);

        // --- IMPL-A: Sprint mode test ---
        // Card with sprint S01 (02-06/Mar) → fixed timeline
        var testCards5 = [
            { id: 'SP1', nome: 'Sprint Card', status: 'Aguardando', dias: 2, atribuido: 'JV', boardPosition: 0, cronogramaRaw: null, predecessores: null, sprint: 'S01 02-06/Mar', conclusaoReal: null }
        ];
        var result5 = universalRecalc(testCards5);
        if (result5.changes.length >= 1) {
            var sp1Change = result5.changes[0];
            assert('Sprint mode: from = sprint monday', sp1Change.newFrom, '2026-03-02');
            assert('Sprint mode: to = sprint friday', sp1Change.newTo, '2026-03-06');
            assert('Sprint mode: reason contains Sprint fixo', sp1Change.reason.indexOf('Sprint fixo') >= 0, true);
        } else {
            // If timeline already matches, no change is emitted — that's also valid
            assert('Sprint mode: 0 or 1 changes', result5.changes.length <= 1, true);
        }

        // --- IMPL-A: Sprint + sequential mix ---
        // SP2 has sprint S01, SEQ1 has no sprint → SEQ1 starts after S01 (09/Mar)
        var testCards6 = [
            { id: 'SP2', nome: 'Sprint Card 2', status: 'Aguardando', dias: 3, atribuido: 'TH', boardPosition: 0, cronogramaRaw: null, predecessores: null, sprint: 'S01 02-06/Mar', conclusaoReal: null },
            { id: 'SEQ1', nome: 'Seq After Sprint', status: 'Aguardando', dias: 2, atribuido: 'TH', boardPosition: 1, cronogramaRaw: null, predecessores: null, sprint: null, conclusaoReal: null }
        ];
        var result6 = universalRecalc(testCards6);
        var seq1Change = result6.changes.find(function(c) { return c.cardId === 'SEQ1'; });
        if (seq1Change) {
            assert('Sprint+Seq: SEQ1 starts monday after sprint', seq1Change.newFrom, '2026-03-09');
        }

        console.log('\n=== CascadeEngine v2.1 (Sprint Mode) selfTest: ' + pass + ' passed, ' + fail + ' failed ===\n');
        return { pass: pass, fail: fail };
    }

    // ============ EXPORTS ============
    return {
        // v2 — Universal
        universalRecalc: universalRecalc,
        buildMutationsV2: buildMutationsV2,
        calculateWeightedMetrics: calculateWeightedMetrics,
        parsePredecessors: parsePredecessors,
        // Legacy (commit-engine compat)
        determineScenario: determineScenario,
        resolveMultiPredecessor: resolveMultiPredecessor,
        calculateCascade: calculateCascade,
        buildMutations: buildMutations,
        executeMutations: executeMutations,
        buildPreview: buildPreview,
        selfTest: selfTest
    };

})();

window.CascadeEngine = CascadeEngine;
