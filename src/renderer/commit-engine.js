/**
 * commit-engine.js — Write-back Monday / Dry-run
 * Checkpoint App v2.0 — Phase 8.7
 * 
 * Responsabilidades:
 * - Scan de cards com decisões (commitáveis)
 * - Mapear decisões → mutations Monday
 * - Modo dry-run: exibe preview sem executar
 * - Modo live: executa mutations (futuro toggle)
 * - Integração com audit.js
 */
(function() {
    'use strict';

    // ============ 8.7.1 — SCAN CARDS COMMITÁVEIS ============

    /**
     * Escaneia reunião e retorna cards que têm decisões para commitar.
     * Um card é "commitável" se tem veredicto, decisão textual, prazo ou responsável.
     * @param {object} reunion - A reunião do index.json
     * @returns {Array} Lista de { cardKey, cardData, decisoes, mutations[] }
     */
    function scanCommittable(reunion) {
        if (!reunion || !reunion.secoes || !reunion.decisoes) return [];

        var decisoes = reunion.decisoes;
        var results = [];

        // Mapear todos os cards da reunião
        reunion.secoes.forEach(function(secao, sIdx) {
            if (secao.cards) {
                secao.cards.forEach(function(card) {
                    var key = card.id || card.nome;
                    var dec = decisoes[key];
                    if (!dec) return;

                    // Verificar se tem algo para commitar
                    var hasContent = dec.veredicto || dec.decisao || dec.prazo || dec.responsavel;
                    if (!hasContent) return;

                    // Pular se já foi committed
                    if (dec._committed) return;

                    var mutations = buildMutations(card, dec, reunion);
                    if (mutations.length > 0) {
                        results.push({
                            cardKey: key,
                            cardId: card.id,
                            cardName: card.nome,
                            cardStatus: card.status,
                            decisoes: dec,
                            mutations: mutations,
                            url: card.url_monday
                        });
                    }
                });
            }

            // Checklist items com decisão
            if (secao.itens) {
                secao.itens.forEach(function(item, iIdx) {
                    var key = 'checklist-' + sIdx + '-' + iIdx;
                    var dec = decisoes[key];
                    if (!dec || !dec.veredicto) return;
                    if (dec._committed) return;

                    // Checklist items geram update genérico no board
                    results.push({
                        cardKey: key,
                        cardId: null, // Sem card ID (é item pendente)
                        cardName: item.substring(0, 60),
                        cardStatus: null,
                        decisoes: dec,
                        mutations: [{
                            type: 'board_update',
                            description: 'Registrar veredicto: ' + dec.veredicto,
                            text: '☑️ ' + item + '\nVeredicto: ' + dec.veredicto
                        }],
                        url: null
                    });
                });
            }
        });

        return results;
    }

    // ============ 8.7.2 — MAPEAR DECISÕES → MUTATIONS ============

    /**
     * Constrói lista de mutations para um card específico.
     * @param {object} card - Card do snapshot
     * @param {object} dec - Decisões da reunião
     * @param {object} reunion - Reunião completa
     * @returns {Array} Lista de mutations
     */
    function buildMutations(card, dec, reunion) {
        var mutations = [];

        // 8.7.4 — create_update (sempre: registra decisão como comentário no card)
        var updateText = buildUpdateText(card, dec, reunion);
        if (updateText) {
            mutations.push({
                type: 'create_update',
                description: 'Postar decisão como comentário',
                itemId: card.id,
                text: updateText,
                graphql: {
                    query: 'mutation($itemId: ID!, $body: String!) { create_update(item_id: $itemId, body: $body) { id } }',
                    variables: {
                        itemId: String(card.id),
                        body: updateText
                    }
                }
            });
        }

        // 8.7.6 — change timeline (se prazo definido)
        if (dec.prazo) {
            mutations.push({
                type: 'change_timeline',
                description: 'Atualizar prazo para ' + dec.prazo,
                itemId: card.id,
                value: dec.prazo,
                graphql: null // Será construído quando ativar Live mode
            });
        }

        return mutations;
    }

    /**
     * Constrói texto do update/comentário para um card.
     */
    function buildUpdateText(card, dec, reunion) {
        var parts = [];

        parts.push('<strong>📋 Checkpoint ' + (reunion.dataDisplay || reunion.data) + '</strong>');
        parts.push('');

        if (dec.veredicto) {
            var emoji = dec.veredicto === 'resolvido' ? '✅' : '⏳';
            parts.push(emoji + ' <strong>Veredicto:</strong> ' + dec.veredicto.charAt(0).toUpperCase() + dec.veredicto.slice(1));
        }

        if (dec.decisao) {
            parts.push('💬 <strong>Decisão:</strong> ' + dec.decisao);
        }

        if (dec.responsavel) {
            parts.push('👤 <strong>Responsável reunião:</strong> ' + dec.responsavel);
        }

        if (dec.prazo) {
            parts.push('📅 <strong>Prazo:</strong> ' + dec.prazo);
        }

        parts.push('');
        parts.push('<em>— Via Checkpoint App v2.0</em>');

        return parts.join('<br>');
    }

    // ============ 8.7.5 — CASCADE INTEGRATION ============

    /**
     * Prepara cálculo de cascata para a reunião atual.
     * Usa dados LOCAIS (last_sync + conclusãoReal) — zero chamadas API.
     * Fallback para API se dados locais não existirem.
     * @param {string} token - Monday API token (só usado no fallback)
     * @param {Array} committable - Resultado do scanCommittable
     * @param {object} options - { commitDate?: string, boardCards?: array }
     * @returns {Promise<object|null>} Resultado do CascadeEngine.calculateCascade ou null
     */
    async function prepareCascade(token, committable, options) {
        options = options || {};

        if (!window.CascadeEngine) {
            console.warn('CascadeEngine não carregado — cascata desabilitada.');
            return null;
        }

        try {
            // 1. Get board cards from LOCAL sync data (no API call needed)
            var boardCards;
            if (options.boardCards) {
                boardCards = options.boardCards;
            } else {
                // Try last_sync.json first (has fresh parsed data)
                var lastSync = window.syncEngine.loadLastSync();
                if (lastSync && lastSync.cards && lastSync.cards.length > 0) {
                    boardCards = lastSync.cards;
                    console.log('Cascade: usando ' + boardCards.length + ' cards do last_sync local');
                } else {
                    // Fallback: fetch from Monday
                    console.log('Cascade: last_sync vazio, buscando do Monday...');
                    var boardData = await window.mondayClient.fetchBoard(token);
                    boardCards = boardData.cards;
                }
            }

            // 2. Extract agenda card IDs from committable items
            var agendaCardIds = committable
                .filter(function(c) { return c.cardId; })
                .map(function(c) { return String(c.cardId); });

            if (agendaCardIds.length === 0) {
                return null; // No cards to cascade
            }

            // 3. Build done dates from LOCAL conclusaoReal (no Activity Log needed)
            //    The automation fills conclusaoReal when status→Done,
            //    so we already have this data from the sync.
            var doneDates = {};
            agendaCardIds.forEach(function(id) { doneDates[id] = null; });
            boardCards.forEach(function(card) {
                var cardId = String(card.id);
                if (agendaCardIds.includes(cardId) && card.conclusaoReal) {
                    doneDates[cardId] = card.conclusaoReal;
                }
            });

            // 4. Determine commit date
            var commitDate = options.commitDate || window.BusinessDays.today();

            // 5. Calculate cascade (pure computation, no I/O)
            var cascadeResult = window.CascadeEngine.calculateCascade(
                boardCards,
                agendaCardIds,
                doneDates,
                commitDate
            );

            return cascadeResult;

        } catch (err) {
            console.error('Erro ao preparar cascata:', err);
            return { error: err.message, agendaResults: [], downstreamChanges: [], metrics: {}, warnings: [err.message] };
        }
    }

    /**
     * Executa mutations de cascata no Monday.com.
     * @param {string} token - Monday API token
     * @param {object} cascadeResult - Resultado do calculateCascade
     * @returns {Promise<{success: number, failed: number, errors: string[]}>}
     */
    async function executeCascade(token, cascadeResult) {
        if (!cascadeResult || !window.CascadeEngine) {
            return { success: 0, failed: 0, errors: ['CascadeEngine não disponível'] };
        }

        var mutations = window.CascadeEngine.buildMutations(cascadeResult);
        if (mutations.length === 0) {
            return { success: 0, failed: 0, errors: [] };
        }

        return await window.CascadeEngine.executeMutations(token, mutations);
    }

    // ============ 8.7.7 — BUILD PREVIEW ============

    /**
     * Gera HTML de preview para o modal de commit.
     * @param {Array} committable - Resultado do scanCommittable
     * @param {object|null} cascadeResult - Resultado do prepareCascade (opcional)
     * @returns {string} HTML
     */
    function buildPreviewHtml(committable, cascadeResult) {
        if (committable.length === 0) {
            return '<div style="text-align:center;padding:32px;color:var(--text-muted)">Nenhum card com decisões para commitar.</div>';
        }

        var html = '<div style="margin-bottom:12px;font-size:12px;color:var(--text-secondary)">' +
            committable.length + ' card(s) com decisões · ' +
            committable.reduce(function(sum, c) { return sum + c.mutations.length; }, 0) + ' mutation(s)' +
        '</div>';

        committable.forEach(function(item, idx) {
            var veredicto = item.decisoes.veredicto;
            var badge = veredicto === 'resolvido' ? '<span style="color:var(--accent-green)">✅</span>' :
                        veredicto === 'pendente' ? '<span style="color:var(--accent-amber)">⏳</span>' : '';

            html += '<div class="commit-card" id="commit-item-' + idx + '">';
            html += '<div class="commit-card-header">';
            html += badge + ' <strong>' + item.cardName + '</strong>';
            if (item.url) html += ' <a href="' + item.url + '" target="_blank" style="font-size:11px;color:var(--accent-blue)">↗</a>';
            html += '</div>';

            // Mutations preview
            html += '<div class="commit-mutations">';
            item.mutations.forEach(function(mut) {
                var icon = '📝';
                if (mut.type === 'create_update') icon = '💬';
                else if (mut.type === 'change_timeline') icon = '📅';
                else if (mut.type === 'board_update') icon = '📋';

                html += '<div class="commit-mutation">' +
                    '<span class="commit-mut-icon">' + icon + '</span>' +
                    '<span class="commit-mut-type">' + mut.type + '</span>' +
                    '<span class="commit-mut-desc">' + mut.description + '</span>' +
                '</div>';
            });
            html += '</div>';

            // Status (para resultado após execução)
            html += '<div class="commit-status" id="commit-status-' + idx + '"></div>';
            html += '</div>';
        });

        // === CASCADE SECTION ===
        if (cascadeResult && !cascadeResult.error) {
            html += '<div class="cascade-section" style="margin-top:20px;border-top:1px solid var(--border);padding-top:16px">';
            html += '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">';
            html += '<h4 style="margin:0;font-size:13px;color:var(--text-secondary)">🔗 Cascata de Dependências</h4>';
            html += '<label style="font-size:11px;color:var(--text-muted);cursor:pointer">';
            html += '<input type="checkbox" id="cascadeToggle" checked style="margin-right:4px">Aplicar cascata';
            html += '</label>';
            html += '</div>';

            html += '<div id="cascadePreviewContent">';
            html += window.CascadeEngine.buildPreview(cascadeResult);
            html += '</div>';

            // Summary line
            var nDown = cascadeResult.downstreamChanges ? cascadeResult.downstreamChanges.length : 0;
            var nMetrics = cascadeResult.metrics ? Object.keys(cascadeResult.metrics).length : 0;
            var nMut = window.CascadeEngine.buildMutations(cascadeResult).length;
            html += '<div style="font-size:11px;color:var(--text-muted);margin-top:8px">';
            html += '📊 ' + nDown + ' timeline(s) · ' + nMetrics + ' métrica(s) · ' + nMut + ' mutation(s) total';
            html += '</div>';

            html += '</div>'; // cascade-section
        } else if (cascadeResult && cascadeResult.error) {
            html += '<div style="margin-top:16px;padding:12px;background:var(--bg-danger,#2a1515);border-radius:8px;font-size:12px;color:var(--text-danger,#ff6b6b)">';
            html += '⚠️ Erro na cascata: ' + cascadeResult.error;
            html += '</div>';
        }

        return html;
    }

    // ============ 8.7.8 — MARK COMMITTED ============

    /**
     * Marca cards como committed no index.json.
     * @param {object} reunion - Reunião
     * @param {Array} committable - Cards commitados
     */
    function markCommitted(reunion, committable) {
        committable.forEach(function(item) {
            var dec = reunion.decisoes[item.cardKey];
            if (dec) {
                dec._committed = true;
                dec._committedAt = new Date().toISOString();
            }
        });
    }

    // ============ PUBLIC API ============
    window.commitEngine = {
        scanCommittable: scanCommittable,
        buildMutations: buildMutations,
        buildPreviewHtml: buildPreviewHtml,
        markCommitted: markCommitted,
        // Cascade integration (Phase 6)
        prepareCascade: prepareCascade,
        executeCascade: executeCascade
    };

})();
