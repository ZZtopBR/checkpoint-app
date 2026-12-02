/**
 * sync-engine.js — Lógica de sync Monday → Checkpoint
 * Detecta deltas, classifica em seções, gera/atualiza pauta.
 * Puramente mecânico — sem inferência contextual.
 */

(function() {
    'use strict';

    // ============ 5.8 — DATA DA PRÓXIMA REUNIÃO ============
    /**
     * Retorna a próxima segunda-feira a partir de hoje (ou hoje se já for segunda)
     * @returns {{ key: string, display: string }} ex: { key: '2026-03-02', display: '02/03/2026' }
     */
    function nextMondayDate() {
        var d = new Date();
        d.setHours(0, 0, 0, 0);
        var day = d.getDay(); // 0=dom, 1=seg...
        var daysUntilMonday = (day === 0) ? 1 : (day === 1) ? 0 : (8 - day);
        d.setDate(d.getDate() + daysUntilMonday);

        var yyyy = d.getFullYear();
        var mm = String(d.getMonth() + 1).padStart(2, '0');
        var dd = String(d.getDate()).padStart(2, '0');
        return {
            key: yyyy + '-' + mm + '-' + dd,
            display: dd + '/' + mm + '/' + yyyy
        };
    }

    // ============ 5.1 — SNAPSHOT DO BOARD ============
    /**
     * Busca board e retorna snapshot normalizado
     * @param {string} token
     * @returns {Promise<object>} snapshot com cards[], metrics, timestamp
     */
    async function fetchSnapshot(token) {
        return await window.mondayClient.fetchBoard(token);
    }

    /**
     * Carrega último snapshot salvo (ou null se não existe)
     */
    function loadLastSync() {
        try {
            if (window.api.fileExists('DB/last_sync.json')) {
                return JSON.parse(window.api.readFile('DB/last_sync.json'));
            }
        } catch (e) {
            console.warn('Erro ao ler last_sync.json:', e);
        }
        return null;
    }

    /**
     * Salva snapshot como last_sync.json
     */
    function saveLastSync(snapshot) {
        window.api.writeFile('DB/last_sync.json', JSON.stringify(snapshot, null, 2));
    }

    // ============ 5.2 — DIFF ENGINE ============
    /**
     * Compara snapshot atual vs anterior, detecta todos os deltas
     * @param {object} current - snapshot atual
     * @param {object|null} previous - snapshot anterior (null = primeiro sync)
     * @returns {object} { statusChanges[], diasChanges[], newCards[], removedCards[], fieldsEmpty[] }
     */
    function detectDeltas(current, previous) {
        var deltas = {
            statusChanges: [],
            diasChanges: [],
            newCards: [],
            removedCards: [],
            fieldsEmpty: []
        };

        // Defensive: guard against missing cards array (fix #19)
        if (!current || !current.cards || !Array.isArray(current.cards)) {
            console.error('detectDeltas: current.cards is missing or not an array');
            return deltas;
        }

        // Index do snapshot anterior por ID
        var prevMap = {};
        if (previous && previous.cards) {
            previous.cards.forEach(function(c) { prevMap[c.id] = c; });
        }

        // Index do snapshot atual por ID
        var currMap = {};
        current.cards.forEach(function(c) { currMap[c.id] = c; });

        // Percorrer cards atuais
        current.cards.forEach(function(card) {
            var prev = prevMap[card.id];

            if (!prev) {
                // Card novo (ou primeiro sync)
                if (previous) { // só marca como novo se havia snapshot anterior
                    deltas.newCards.push(card);
                }
            } else {
                // Mudança de status
                if (card.status !== prev.status) {
                    deltas.statusChanges.push({
                        card: card,
                        from: prev.status,
                        to: card.status
                    });
                }

                // Mudança de dias
                var prevDias = prev.dias || 0;
                var currDias = card.dias || 0;
                if (currDias !== prevDias) {
                    deltas.diasChanges.push({
                        card: card,
                        from: prevDias,
                        to: currDias,
                        delta: +(currDias - prevDias).toFixed(1)
                    });
                }
            }

            // Campos vazios (sempre verificar)
            var missing = [];
            if (!card.status) missing.push('status');
            if (!card.dias && card.dias !== 0) missing.push('dias');
            if (!card.atribuido) missing.push('atribuído');
            if (missing.length > 0) {
                deltas.fieldsEmpty.push({ card: card, missing: missing });
            }
        });

        // Cards removidos
        if (previous && previous.cards) {
            previous.cards.forEach(function(prev) {
                if (!currMap[prev.id]) {
                    deltas.removedCards.push(prev);
                }
            });
        }

        return deltas;
    }

    // ============ 5.3 — CLASSIFICADOR DE DELTAS ============
    /**
     * Distribui deltas nas seções da pauta
     * @param {object} deltas - resultado do detectDeltas
     * @param {object} snapshot - snapshot atual (para stucks acumulados)
     * @param {boolean} isFirstSync - se não havia snapshot anterior
     * @returns {object[]} secoes[] prontas para o index.json
     */
    function classifyIntoSections(deltas, snapshot, isFirstSync) {
        var secoes = [];

        // === Seção 1: Status Atualizados ===
        if (deltas.statusChanges.length > 0) {
            secoes.push({
                titulo: '1. Status Atualizados',
                descricao: 'Cards que mudaram de status desde o último sync.',
                cards: deltas.statusChanges.map(function(sc) {
                    return cardToSecao(sc.card, '⚡ ' + (sc.from || 'Sem status') + ' → ' + (sc.to || 'Sem status'));
                })
            });
        }

        // === Seção 2: Stucks Acumulados ===
        var stucks = snapshot.cards.filter(function(c) {
            return c.status === 'Stuck';
        });
        // Excluir os que já apareceram em status changes (acabaram de virar Stuck)
        var justBecameStuck = {};
        deltas.statusChanges.forEach(function(sc) {
            if (sc.to === 'Stuck') justBecameStuck[sc.card.id] = true;
        });
        var accumulatedStucks = stucks.filter(function(c) { return !justBecameStuck[c.id]; });

        if (accumulatedStucks.length > 0) {
            secoes.push({
                titulo: '2. Stucks Acumulados',
                descricao: 'Cards em Stuck que permanecem travados.',
                cards: accumulatedStucks.map(function(c) {
                    return cardToSecao(c, '🔴 Permanece em Stuck');
                })
            });
        }

        // === Seção 3: Prazos — Alertas de Dias ===
        var diasUp = deltas.diasChanges.filter(function(dc) { return dc.delta > 0; });
        if (diasUp.length > 0) {
            var totalExtra = diasUp.reduce(function(sum, dc) { return sum + dc.delta; }, 0).toFixed(1);
            secoes.push({
                titulo: '3. Prazos — Alerta +' + totalExtra + 'd',
                descricao: 'Cards cujas estimativas de dias aumentaram.',
                cards: diasUp.map(function(dc) {
                    return cardToSecao(dc.card, '📈 ' + dc.from + 'd → ' + dc.to + 'd (+' + dc.delta + 'd)');
                })
            });
        }

        // === Seção 4: Campos Incompletos ===
        if (deltas.fieldsEmpty.length > 0) {
            secoes.push({
                titulo: '4. Campos Incompletos',
                descricao: 'Cards com campos obrigatórios não preenchidos.',
                cards: deltas.fieldsEmpty.map(function(fe) {
                    return cardToSecao(fe.card, '⚠️ Faltam: ' + fe.missing.join(', '));
                })
            });
        }

        // === Seção 5: Cards Novos ===
        if (deltas.newCards.length > 0) {
            secoes.push({
                titulo: '5. Cards Novos',
                descricao: 'Cards adicionados ao board desde o último sync.',
                cards: deltas.newCards.map(function(c) {
                    return cardToSecao(c, '🆕 Novo no board');
                })
            });
        }

        // === Seção 6: Itens Pendentes ===
        var pendingItems = generatePendingItems(deltas, snapshot);
        if (pendingItems.length > 0) {
            secoes.push({
                titulo: '6. Itens Pendentes',
                descricao: 'Pontos para discussão na reunião.',
                itens: pendingItems
            });
        }

        // === Primeiro sync: incluir panorama geral ===
        if (isFirstSync) {
            // Panorama por grupo
            var byGroup = {};
            snapshot.cards.forEach(function(c) {
                if (!byGroup[c.grupo]) byGroup[c.grupo] = [];
                byGroup[c.grupo].push(c);
            });

            var panoramaCards = [];
            Object.keys(byGroup).forEach(function(grupo) {
                var cards = byGroup[grupo];
                var done = cards.filter(function(c) { return c.status === 'Done'; }).length;
                var working = cards.filter(function(c) { return c.status === 'Working on it'; }).length;
                var stuck = cards.filter(function(c) { return c.status === 'Stuck'; }).length;
                panoramaCards.push(grupo + ': ' + cards.length + ' cards (' + done + ' Done, ' + working + ' Working, ' + stuck + ' Stuck)');
            });

            secoes.unshift({
                titulo: '0. Panorama Geral (Primeiro Sync)',
                descricao: 'Visão geral do board no momento do primeiro sync.',
                itens: panoramaCards
            });
        }

        return secoes;
    }

    /**
     * Transforma card do snapshot em card de seção (formato index.json)
     */
    function cardToSecao(card, observacao) {
        return {
            id: card.id,
            nome: card.nome,
            status: card.status || null,
            dias: card.dias,
            responsavel_monday: card.atribuido || card.responsavel || null,
            cronograma: card.cronograma || null,
            cronogramaRaw: card.cronogramaRaw || null,
            dependencia: card.dependencia || null,
            ref_spec: card.ref_spec || null,
            observacao: observacao || null,
            url_monday: card.url_monday,
            // Cascade fields (Phase 3)
            predecessores: card.predecessores || null,
            conclusaoReal: card.conclusaoReal || null,
            diasReais: card.diasReais != null ? card.diasReais : null,
            diasAtraso: card.diasAtraso != null ? card.diasAtraso : null,
            sprint: card.sprint || null
        };
    }

    // ============ 5.5 — GERADOR DE ITENS PENDENTES ============
    /**
     * Gera lista automática de itens para discussão
     */
    function generatePendingItems(deltas, snapshot) {
        var items = [];

        // Done recentes → verificar desbloqueios
        deltas.statusChanges.forEach(function(sc) {
            if (sc.to === 'Done') {
                // Procurar cards que dependem deste
                var doneCard = sc.card;
                snapshot.cards.forEach(function(other) {
                    if (other.dependencia && other.dependencia.toLowerCase().indexOf(doneCard.nome.toLowerCase().substring(0, 20)) !== -1) {
                        items.push('✅ ' + doneCard.nome + ' Done → verificar se desbloqueia "' + other.nome + '"');
                    }
                });
                // Se não achou dependência explícita, nota genérica
                if (!items.some(function(i) { return i.indexOf(doneCard.nome) !== -1; })) {
                    items.push('✅ ' + doneCard.nome + ' concluído — verificar próximos passos');
                }
            }
        });

        // Stuck → perguntar motivo
        deltas.statusChanges.forEach(function(sc) {
            if (sc.to === 'Stuck') {
                items.push('🔴 ' + sc.card.nome + ' ficou Stuck — investigar bloqueio');
            }
        });

        // Dias subiram muito (>= 3d de aumento)
        deltas.diasChanges.forEach(function(dc) {
            if (dc.delta >= 3) {
                items.push('📈 ' + dc.card.nome + ' subiu ' + dc.delta + 'd — verificar se escopo mudou');
            }
        });

        // Cards sem atribuição
        var unassigned = snapshot.cards.filter(function(c) {
            return !c.atribuido && c.status && c.status !== 'Done';
        });
        if (unassigned.length > 0) {
            items.push('👤 ' + unassigned.length + ' card(s) sem atribuição — definir responsáveis');
        }

        return items;
    }

    // ============ 5.10 — CÁLCULO DE MÉTRICAS ============
    /**
     * Calcula métricas completas a partir do snapshot
     */
    function calculateMetrics(snapshot) {
        var m = {
            totalCards: snapshot.cards.length,
            totalDias: 0,
            doneDias: 0,
            restante: 0,
            byStatus: {},
            byGroup: {}
        };

        snapshot.cards.forEach(function(c) {
            var dias = c.dias || 0;
            m.totalDias += dias;

            var status = c.status || 'Sem status';
            if (status === 'Done') m.doneDias += dias;
            m.byStatus[status] = (m.byStatus[status] || 0) + 1;

            var grupo = c.grupo || 'Sem grupo';
            if (!m.byGroup[grupo]) m.byGroup[grupo] = { total: 0, done: 0, dias: 0 };
            m.byGroup[grupo].total++;
            if (status === 'Done') m.byGroup[grupo].done++;
            m.byGroup[grupo].dias += dias;
        });

        m.totalDias = +m.totalDias.toFixed(1);
        m.doneDias = +m.doneDias.toFixed(1);
        m.restante = +(m.totalDias - m.doneDias).toFixed(1);

        return m;
    }

    // ============ 5.6/5.7 — GERAR OU ATUALIZAR REUNIÃO ============
    /**
     * Executa sync completo: snapshot → diff → seções → index.json
     * @param {string} token - Monday API token
     * @param {object} DATA - referência ao index.json carregado
     * @returns {Promise<object>} resultado do sync
     */
    async function runSync(token, DATA) {
        // 0. Sync bruto — 4 boards, snapshot cru
        var brutoResult = await runBrutoSync(token);
        console.log('Bruto: ' + brutoResult.totalItems + ' items, baseline=' + brutoResult.isBaseline);

        // 1. Fetch current snapshot (Preparação parseado — para apresentação)
        var snapshot = await fetchSnapshot(token);

        // 2. Load previous snapshot
        var previous = loadLastSync();
        var isFirstSync = !previous;

        // 3. Detect deltas
        var deltas = detectDeltas(snapshot, previous);

        // 4. Classify into sections
        var secoes = classifyIntoSections(deltas, snapshot, isFirstSync);

        // 5. Calculate metrics
        var metrics = calculateMetrics(snapshot);

        // 6. Determine reunion date
        var reunionDate = nextMondayDate();

        // 7. Check if reunion exists
        if (!DATA.reunioes) DATA.reunioes = {};
        var existingReunion = DATA.reunioes[reunionDate.key];

        if (existingReunion && existingReunion.status === 'aberta') {
            // 5.6 — Merge ADITIVO: preservar seções existentes, só acrescentar/atualizar
            existingReunion.sync = snapshot.timestamp.split('T')[0];
            existingReunion.metrics = metrics;

            // Index de todos os card IDs já presentes nas seções existentes
            var existingCardIds = {};
            existingReunion.secoes.forEach(function(s) {
                if (s.cards) {
                    s.cards.forEach(function(c) { existingCardIds[c.id] = true; });
                }
            });

            // Index do snapshot atual por ID (para atualizar dados de cards existentes)
            var snapMap = {};
            snapshot.cards.forEach(function(c) { snapMap[c.id] = c; });

            // 1. Atualizar dados de cards que já estão nas seções (status, dias, etc.)
            //    MAS preservar campos curados: observacao, ref_spec, dependencia
            existingReunion.secoes.forEach(function(s) {
                if (s.cards) {
                    s.cards.forEach(function(card) {
                        var fresh = snapMap[card.id];
                        if (fresh) {
                            card.status = fresh.status || card.status;
                            card.dias = (fresh.dias !== null && fresh.dias !== undefined) ? fresh.dias : card.dias;
                            card.responsavel_monday = fresh.atribuido || fresh.responsavel || card.responsavel_monday;
                            card.cronograma = fresh.cronograma || card.cronograma;
                            card.cronogramaRaw = fresh.cronogramaRaw || card.cronogramaRaw;
                            // Cascade fields: always update from Monday (source of truth)
                            card.predecessores = fresh.predecessores || card.predecessores;
                            card.conclusaoReal = fresh.conclusaoReal || card.conclusaoReal;
                            card.diasReais = fresh.diasReais != null ? fresh.diasReais : card.diasReais;
                            card.diasAtraso = fresh.diasAtraso != null ? fresh.diasAtraso : card.diasAtraso;
                            // observacao, ref_spec, dependencia → NÃO sobrescrever (curados)
                        }
                    });
                }
            });

            // 2. Coletar novos cards dos deltas que NÃO estão em nenhuma seção
            var newStatusCards = [];
            deltas.statusChanges.forEach(function(sc) {
                if (!existingCardIds[sc.card.id]) {
                    newStatusCards.push(cardToSecao(sc.card, '⚡ ' + (sc.from || 'Sem status') + ' → ' + (sc.to || 'Sem status')));
                    existingCardIds[sc.card.id] = true;
                }
            });

            var newDiasCards = [];
            deltas.diasChanges.filter(function(dc) { return dc.delta > 0; }).forEach(function(dc) {
                if (!existingCardIds[dc.card.id]) {
                    newDiasCards.push(cardToSecao(dc.card, '📈 ' + dc.from + 'd → ' + dc.to + 'd (+' + dc.delta + 'd)'));
                    existingCardIds[dc.card.id] = true;
                }
            });

            var newStucks = [];
            snapshot.cards.filter(function(c) { return c.status === 'Stuck'; }).forEach(function(c) {
                if (!existingCardIds[c.id]) {
                    newStucks.push(cardToSecao(c, '🔴 Permanece em Stuck'));
                    existingCardIds[c.id] = true;
                }
            });

            var newEmpty = [];
            deltas.fieldsEmpty.forEach(function(fe) {
                if (!existingCardIds[fe.card.id]) {
                    newEmpty.push(cardToSecao(fe.card, '⚠️ Faltam: ' + fe.missing.join(', ')));
                    existingCardIds[fe.card.id] = true;
                }
            });

            var newCards = [];
            deltas.newCards.forEach(function(c) {
                if (!existingCardIds[c.id]) {
                    newCards.push(cardToSecao(c, '🆕 Novo no board'));
                    existingCardIds[c.id] = true;
                }
            });

            // 3. Acrescentar novos cards às seções existentes (ou criar seção se não existe)
            function findOrCreateSection(titulo, descricao, type) {
                var found = null;
                existingReunion.secoes.forEach(function(s) {
                    if (s.titulo.indexOf(titulo.substring(0, 5)) === 0) found = s;
                });
                if (!found) {
                    found = { titulo: titulo, descricao: descricao };
                    found[type] = [];
                    existingReunion.secoes.push(found);
                }
                return found;
            }

            if (newStatusCards.length > 0) {
                var s1 = findOrCreateSection('1. Status', 'Cards que mudaram de status.', 'cards');
                if (!s1.cards) s1.cards = [];
                newStatusCards.forEach(function(c) { s1.cards.push(c); });
            }

            if (newStucks.length > 0) {
                var s2 = findOrCreateSection('2. Stucks', 'Cards travados.', 'cards');
                if (!s2.cards) s2.cards = [];
                newStucks.forEach(function(c) { s2.cards.push(c); });
            }

            if (newDiasCards.length > 0) {
                var s3 = findOrCreateSection('3. Prazos', 'Cards cujas estimativas aumentaram.', 'cards');
                if (!s3.cards) s3.cards = [];
                newDiasCards.forEach(function(c) { s3.cards.push(c); });
            }

            if (newEmpty.length > 0) {
                var s4 = findOrCreateSection('4. Campos', 'Cards com campos incompletos.', 'cards');
                if (!s4.cards) s4.cards = [];
                newEmpty.forEach(function(c) { s4.cards.push(c); });
            }

            if (newCards.length > 0) {
                var s5new = findOrCreateSection('5. Cards Novos', 'Cards adicionados ao board.', 'cards');
                if (!s5new.cards) s5new.cards = [];
                newCards.forEach(function(c) { s5new.cards.push(c); });
            }

            // 4. Decisões: preservar existentes, adicionar novas para cards novos
            if (!existingReunion.decisoes) existingReunion.decisoes = {};
            existingReunion.secoes.forEach(function(s, sIdx) {
                if (s.cards) {
                    s.cards.forEach(function(c) {
                        var key = c.id || c.nome;
                        if (!existingReunion.decisoes[key]) {
                            existingReunion.decisoes[key] = { veredicto: '', decisao: '', responsavel: '', prazo: '' };
                        }
                    });
                }
                if (s.itens) {
                    s.itens.forEach(function(item, idx) {
                        var key = 'checklist-' + sIdx + '-' + idx;
                        if (!existingReunion.decisoes[key]) {
                            existingReunion.decisoes[key] = { veredicto: '' };
                        }
                    });
                }
            });
        } else {
            // 5.7 — Criar nova reunião
            var decisoes = {};
            secoes.forEach(function(s, sIdx) {
                if (s.cards) {
                    s.cards.forEach(function(c) {
                        var key = c.id || c.nome;
                        decisoes[key] = { veredicto: '', decisao: '', responsavel: '', prazo: '' };
                    });
                }
                if (s.itens) {
                    s.itens.forEach(function(item, idx) {
                        var key = 'checklist-' + sIdx + '-' + idx;
                        decisoes[key] = { veredicto: '' };
                    });
                }
            });

            DATA.reunioes[reunionDate.key] = {
                data: reunionDate.key,
                dataDisplay: reunionDate.display,
                titulo: 'Reunião ' + reunionDate.display,
                status: 'aberta',
                pauta: reunionDate.key.substring(8, 10) + '-' + reunionDate.key.substring(5, 7) + ' - Pauta.md',
                sync: snapshot.timestamp.split('T')[0],
                metrics: metrics,
                secoes: secoes,
                decisoes: decisoes
            };
        }

        // 8. Save last_sync.json
        saveLastSync(snapshot);

        // 9. Generate pauta .md
        var pautaMd = generatePautaMd(DATA.reunioes[reunionDate.key], metrics);
        var pautaFilename = reunionDate.key.substring(8, 10) + '-' + reunionDate.key.substring(5, 7) + ' - Pauta.md';
        window.api.writeFile('Pautas Geradas/' + pautaFilename, pautaMd);

        // 10. Build diff summary for UI — usar estado real da reunião
        var finalReunion = DATA.reunioes[reunionDate.key];
        var finalSections = finalReunion.secoes || [];
        var finalCardsInPauta = finalSections.reduce(function(sum, s) { return sum + (s.cards ? s.cards.length : 0); }, 0);
        var finalItensInPauta = finalSections.reduce(function(sum, s) { return sum + (s.itens ? s.itens.length : 0); }, 0);

        var newCardsAdded = (newStatusCards ? newStatusCards.length : 0)
            + (newDiasCards ? newDiasCards.length : 0)
            + (newStucks ? newStucks.length : 0)
            + (newEmpty ? newEmpty.length : 0)
            + (newCards ? newCards.length : 0);

        var summary = buildSyncSummary(deltas, metrics, isFirstSync, reunionDate, finalCardsInPauta, finalItensInPauta, finalSections.length, newCardsAdded);

        // 11. Audit log
        try {
            if (window.audit) {
                var auditResume = isFirstSync
                    ? 'Primeiro sync: ' + finalCardsInPauta + ' cards, ' + finalSections.length + ' seções'
                    : 'Sync: ' + deltas.statusChanges.length + ' status, ' + deltas.diasChanges.length + ' dias, ' + deltas.newCards.length + ' novos';
                window.audit.logSync(reunionDate.key, auditResume);
            }
        } catch (e) {
            console.warn('Sync audit log failed:', e);
        }

        return {
            success: true,
            reunionKey: reunionDate.key,
            summary: summary,
            metrics: metrics,
            deltas: deltas,
            isFirstSync: isFirstSync,
            sectionsCount: finalSections.length,
            cardsInPauta: finalCardsInPauta
        };
    }

    // ============ 5.11 — GERADOR DE PAUTA .MD ============
    function generatePautaMd(reunion, metrics) {
        var md = '# 📋 Pauta — ' + reunion.titulo + '\n\n';
        md += '**Board:** É1 — Preparação\n';
        md += '**Sync:** ' + reunion.sync + '\n';
        md += '**Status:** ' + (metrics.totalCards) + ' cards | ';
        md += (metrics.byStatus['Done'] || 0) + ' Done | ';
        md += metrics.restante + 'd restantes de ' + metrics.totalDias + 'd total\n\n';
        md += '---\n\n';

        if (reunion.secoes) {
            reunion.secoes.forEach(function(secao) {
                md += '## ' + secao.titulo + '\n\n';
                if (secao.descricao) md += '_' + secao.descricao + '_\n\n';

                if (secao.cards) {
                    secao.cards.forEach(function(card) {
                        md += '### ' + card.nome + '\n';
                        md += '- **Status:** ' + (card.status || '—') + '\n';
                        md += '- **Dias:** ' + (card.dias !== null && card.dias !== undefined ? card.dias + 'd' : '—') + '\n';
                        if (card.responsavel_monday) md += '- **Responsável:** ' + card.responsavel_monday + '\n';
                        if (card.cronograma) md += '- **Cronograma:** ' + card.cronograma + '\n';
                        if (card.dependencia) md += '- **Dependência:** ' + card.dependencia + '\n';
                        if (card.ref_spec) md += '- **Ref. Spec:** ' + card.ref_spec + '\n';
                        if (card.observacao) md += '- **Nota:** ' + card.observacao + '\n';
                        md += '- 🔗 [Monday](' + card.url_monday + ')\n\n';
                    });
                }

                if (secao.itens) {
                    secao.itens.forEach(function(item) {
                        md += '- [ ] ' + item + '\n';
                    });
                    md += '\n';
                }

                md += '---\n\n';
            });
        }

        // Métricas por grupo
        md += '## 📊 Métricas por Grupo\n\n';
        md += '| Grupo | Cards | Done | Dias |\n';
        md += '|-------|:-----:|:----:|:----:|\n';
        Object.keys(metrics.byGroup).forEach(function(g) {
            var bg = metrics.byGroup[g];
            md += '| ' + g + ' | ' + bg.total + ' | ' + bg.done + ' | ' + bg.dias.toFixed(1) + 'd |\n';
        });
        md += '\n---\n\n*Pauta gerada automaticamente pelo Checkpoint App.*\n';

        return md;
    }

    // ============ DIFF SUMMARY (para UI) ============
    function buildSyncSummary(deltas, metrics, isFirstSync, reunionDate, totalCards, totalItens, totalSections, newCardsAdded) {
        var lines = [];

        if (isFirstSync) {
            lines.push({ type: 'info', text: '🆕 Primeiro sync — snapshot base criado' });
        }

        // Delta: status changes
        deltas.statusChanges.forEach(function(sc) {
            var icon = sc.to === 'Done' ? '✅' : sc.to === 'Stuck' ? '🔴' : '⚡';
            lines.push({
                type: sc.to === 'Done' ? 'success' : sc.to === 'Stuck' ? 'error' : 'change',
                text: icon + ' ' + sc.card.nome + ': ' + (sc.from || '—') + ' → ' + sc.to
            });
        });

        // Delta: dias changes
        deltas.diasChanges.forEach(function(dc) {
            var icon = dc.delta > 0 ? '📈' : '📉';
            lines.push({
                type: dc.delta > 0 ? 'warning' : 'success',
                text: icon + ' ' + dc.card.nome + ': ' + dc.from + 'd → ' + dc.to + 'd (' + (dc.delta > 0 ? '+' : '') + dc.delta + 'd)'
            });
        });

        // Delta: new cards in board
        deltas.newCards.forEach(function(c) {
            lines.push({ type: 'info', text: '🆕 Novo: ' + c.nome });
        });

        // Merge info
        if (!isFirstSync && newCardsAdded > 0) {
            lines.push({ type: 'success', text: '➕ ' + newCardsAdded + ' card(s) adicionado(s) à pauta' });
        } else if (!isFirstSync && newCardsAdded === 0 && deltas.statusChanges.length === 0 && deltas.diasChanges.length === 0) {
            lines.push({ type: 'info', text: '✔️ Sem alterações novas — pauta mantida' });
        }

        // Board metrics
        lines.push({
            type: 'metrics',
            text: '📊 Board: ' + metrics.totalCards + ' cards | ' + metrics.doneDias + 'd done | ' + metrics.restante + 'd restantes'
        });

        // Pauta state (real)
        lines.push({
            type: 'info',
            text: '📋 Pauta: ' + totalSections + ' seções | ' + totalCards + ' cards | ' + totalItens + ' itens'
        });

        // Reunion
        lines.push({
            type: 'info',
            text: '📅 Reunião → ' + reunionDate.display
        });

        return lines;
    }

    // ============ 5.12 — SNAPSHOT BRUTO (4 BOARDS) ============

    /**
     * Salva snapshot bruto com timestamp.
     * Se não existe baseline, o primeiro snapshot vira baseline.
     */
    function saveBrutoSnapshot(snapshot) {
        // Timestamp para nome do arquivo
        var ts = snapshot.timestamp.replace(/:/g, '-').replace(/\..*/,'');
        var filename = 'bruto_' + ts + '.json';
        window.api.writeFile('DB/snapshots/' + filename, JSON.stringify(snapshot, null, 2));

        // Se não existe baseline, este é o primeiro = baseline
        if (!window.api.fileExists('DB/bruto_baseline.json')) {
            window.api.writeFile('DB/bruto_baseline.json', JSON.stringify(snapshot, null, 2));
            console.log('Bruto: primeiro sync = baseline criada');
        }

        // Sempre salva como last bruto
        window.api.writeFile('DB/bruto_last.json', JSON.stringify(snapshot, null, 2));

        return filename;
    }

    /**
     * Carrega baseline bruta
     */
    function loadBrutoBaseline() {
        try {
            if (window.api.fileExists('DB/bruto_baseline.json')) {
                return JSON.parse(window.api.readFile('DB/bruto_baseline.json'));
            }
        } catch (e) {
            console.warn('Erro ao ler bruto_baseline.json:', e);
        }
        return null;
    }

    /**
     * Reseta baseline: copia bruto_last → bruto_baseline.
     * Salva cópia histórica como bruto_ata_SXX.json.
     * Chamado ao finalizar sprint (4.7).
     *
     * @param {string} sprintKey - ex: "S01"
     * @returns {{ success: boolean, historicFile?: string, error?: string }}
     */
    function resetBaseline(sprintKey) {
        try {
            if (!window.api.fileExists('DB/bruto_last.json')) {
                return { success: false, error: 'bruto_last.json não encontrado' };
            }
            var lastContent = window.api.readFile('DB/bruto_last.json');

            // 1. Cópia histórica (preserva estado do sprint finalizado)
            var historicFile = 'bruto_ata_' + sprintKey + '.json';
            window.api.writeFile('DB/snapshots/' + historicFile, lastContent);

            // 2. Sobrescrever baseline (próximo diff parte do zero)
            window.api.writeFile('DB/bruto_baseline.json', lastContent);

            console.log('Baseline resetada para ' + sprintKey + '. Histórico: ' + historicFile);
            return { success: true, historicFile: historicFile };
        } catch (e) {
            console.error('Erro ao resetar baseline:', e);
            return { success: false, error: e.message };
        }
    }

    /**
     * Diff bruto: compara snapshot atual vs baseline.
     * Retorna mudancas por board (cards novos, removidos, campos alterados).
     */
    function diffBruto(current, baseline) {
        var changes = { timestamp: current.timestamp, boards: {} };

        Object.keys(current.boards).forEach(function(boardId) {
            var currBoard = current.boards[boardId];
            var baseBoard = (baseline.boards && baseline.boards[boardId]) || { items: [] };

            var baseMap = {};
            baseBoard.items.forEach(function(item) { baseMap[item.id] = item; });

            var currMap = {};
            currBoard.items.forEach(function(item) { currMap[item.id] = item; });

            var added = [];
            var removed = [];
            var modified = [];

            // Cards novos ou modificados
            currBoard.items.forEach(function(item) {
                if (!baseMap[item.id]) {
                    added.push({ id: item.id, name: item.name });
                } else {
                    // Comparar column_values
                    var baseCols = {};
                    baseMap[item.id].column_values.forEach(function(cv) { baseCols[cv.id] = cv.text; });
                    var diffs = [];
                    item.column_values.forEach(function(cv) {
                        if (baseCols[cv.id] !== cv.text) {
                            diffs.push({ col: cv.id, from: baseCols[cv.id] || null, to: cv.text || null });
                        }
                    });
                    if (diffs.length > 0) {
                        modified.push({ id: item.id, name: item.name, changes: diffs });
                    }
                }
            });

            // Cards removidos
            baseBoard.items.forEach(function(item) {
                if (!currMap[item.id]) {
                    removed.push({ id: item.id, name: item.name });
                }
            });

            if (added.length > 0 || removed.length > 0 || modified.length > 0) {
                changes.boards[boardId] = {
                    name: currBoard.name,
                    added: added,
                    removed: removed,
                    modified: modified
                };
            }
        });

        return changes;
    }

    /**
     * Salva log de mudanças
     */
    function saveBrutoLog(diff) {
        var ts = diff.timestamp.replace(/:/g, '-').replace(/\..*/,'');
        var filename = 'bruto_diff_' + ts + '.json';
        window.api.writeFile('DB/snapshots/' + filename, JSON.stringify(diff, null, 2));
        return filename;
    }

    /**
     * Executa sync bruto: puxa 4 boards, salva, compara com baseline, loga.
     * @param {string} token
     * @returns {Promise<object>} { snapshotFile, diffFile, isBaseline, totalItems }
     */
    async function runBrutoSync(token) {
        // 1. Puxa os 4 boards bruto
        var snapshot = await window.mondayClient.fetchAllBoards(token);

        // 2. Conta items
        var totalItems = 0;
        Object.keys(snapshot.boards).forEach(function(bid) {
            totalItems += snapshot.boards[bid].items.length;
        });

        // Guard: não sobrescrever bruto_last se TODOS os boards falharam (ex: 429)
        if (totalItems === 0) {
            var allErrors = true;
            Object.keys(snapshot.boards).forEach(function(bid) {
                if (!snapshot.boards[bid].error) allErrors = false;
            });
            if (allErrors) {
                console.error('Bruto sync: todos os boards falharam. bruto_last.json preservado.');
                throw new Error('Monday API indisponível (todos os boards falharam). Tente novamente em alguns minutos.');
            }
        }

        // 3. Carrega baseline ANTES de salvar (senão saveBrutoSnapshot cria ela)
        var baseline = loadBrutoBaseline();
        var isBaseline = !baseline;

        // 4. Salva snapshot (cria baseline se primeiro)
        var snapshotFile = saveBrutoSnapshot(snapshot);

        // 5. Compara com baseline (só se não é o primeiro sync)
        var diffFile = null;
        if (baseline) {
            var diff = diffBruto(snapshot, baseline);
            var hasChanges = Object.keys(diff.boards).length > 0;
            if (hasChanges) {
                diffFile = saveBrutoLog(diff);
            }
        }

        console.log('Bruto sync: ' + totalItems + ' items em ' + Object.keys(snapshot.boards).length + ' boards. Diff: ' + (diffFile || 'sem mudanças'));

        return {
            snapshotFile: snapshotFile,
            diffFile: diffFile,
            isBaseline: !baseline,
            totalItems: totalItems
        };
    }

    // ============ EXPORT ============
    window.syncEngine = {
        runSync: runSync,
        runBrutoSync: runBrutoSync,
        fetchSnapshot: fetchSnapshot,
        detectDeltas: detectDeltas,
        classifyIntoSections: classifyIntoSections,
        calculateMetrics: calculateMetrics,
        nextMondayDate: nextMondayDate,
        loadLastSync: loadLastSync,
        saveLastSync: saveLastSync,
        loadBrutoBaseline: loadBrutoBaseline,
        saveBrutoSnapshot: saveBrutoSnapshot,
        diffBruto: diffBruto,
        generatePautaMd: generatePautaMd,
        resetBaseline: resetBaseline
    };

})();
