(function() {
    'use strict';

    // ============ STATE ============
    let DATA = null;
    let currentDataKey = null;
    let allExpanded = false;
    let saveTimeout = null;

    // ============ BOOT ============
    (function boot() {
        // App autocontido — dados na própria pasta
        ensureFolderStructure();
        loadData();

        // 8.6.5 — Sync via tray icon
        if (window.api.onTraySync) {
            window.api.onTraySync(function() {
                startSync();
            });
        }
    })();

    // R2: Parser de nome de ata (novo formato + legado)
    function formatAtaLabel(f) {
        var name = f.replace(/^Sprint_/, '').replace(/\.md$/, '');
        var idx = name.indexOf('_');
        if (idx < 0) return name;
        var sprintId = name.substring(0, idx);
        var rest = name.substring(idx + 1);
        // Novo formato: "02-06Mar2026" → "02-06/Mar 2026"
        if (rest.match(/[A-Za-z]+\d{4}$/)) {
            rest = rest.replace(/([A-Za-z]+)(\d{4})$/, '/$1 $2');
        } else {
            // Legado: "04-03-2026" → "04/03/2026"
            rest = rest.replace(/-/g, '/');
        }
        return sprintId + ' \u2014 ' + rest;
    }

    function ensureFolderStructure() {
        try {
            window.api.mkdir('DB');
            window.api.mkdir('DB/snapshots');
            window.api.mkdir('Pautas Geradas');
            window.api.mkdir('Atas Finalizadas');
        } catch(e) {
            console.warn('Erro ao criar pastas:', e);
        }
    }

    // ============ DATA LAYER (fs nativo via preload) ============
    function loadData() {
        try {
            if (window.api.fileExists('DB/index.json')) {
                const text = window.api.readFile('DB/index.json');
                DATA = JSON.parse(text);
            } else {
                DATA = {
                    version: '1.0',
                    team: [
                        { id: 'luciano', nome: 'Luciano Vasconcellos', cargo: 'PM' },
                        { id: 'dev1', nome: 'Dev 1', cargo: 'DevOps' },
                        { id: 'dev3', nome: 'Dev 3', cargo: 'Backend Sr' },
                        { id: 'dev4', nome: 'Dev 4', cargo: 'Backend Pleno' },
                        { id: 'dev2', nome: 'Dev 2', cargo: 'AI/ML' },
                        { id: 'frontend_sr', nome: '(a definir)', cargo: 'Frontend Sr' },
                        { id: 'frontend_pleno', nome: '(a definir)', cargo: 'Frontend Pleno' },
                        { id: 'diretoria', nome: 'Diretoria', cargo: 'Diretoria' }
                    ],
                    reunioes: {}
                };
                saveData();
            }
            updateConnectionStatus(true);
            renderSidebar();
            selectMostRecent();
            updateCriticalPathCounter();
        } catch(e) {
            console.error('Erro ao carregar dados:', e);
            updateConnectionStatus(false);
        }
    }

    function saveData() {
        try {
            window.api.writeFile('DB/index.json', JSON.stringify(DATA, null, 2));
        } catch(e) {
            console.error('Erro ao salvar index.json:', e);
        }
    }

    function updateConnectionStatus(connected) {
        const el = document.getElementById('connStatus');
        if (connected) {
            el.className = 'connection-status';
            el.textContent = '📁 Conectado';
        } else {
            el.className = 'connection-status disconnected';
            el.textContent = '❌ Erro';
        }
    }

    // ============ HELPERS ============
    function getReunioesKeys() {
        if (!DATA || !DATA.reunioes) return [];
        return Object.keys(DATA.reunioes).sort();
    }

    function getReuniao(key) {
        return DATA && DATA.reunioes ? DATA.reunioes[key] : null;
    }

    function getDecisoes(key) {
        var r = getReuniao(key);
        return (r && r.decisoes) ? r.decisoes : {};
    }

    function selectMostRecent() {
        if (window.brutoParser) {
            var data = window.brutoParser.getPreparacaoBySprint();
            if (data) {
                // Fix A: excluir Backlog, identificar sprint da semana atual pelo date range
                var allKeys = Object.keys(data.sprints);
                var sKeys = allKeys.filter(function(k) { return k.toLowerCase().indexOf('backlog') === -1; });

                // Excluir sprints já finalizados (com ata)
                var finIds = {};
                try {
                    var af = window.api.listDir('Atas Finalizadas') || [];
                    af.forEach(function(f) {
                        var m = f.match(/^Sprint_(S\d+)/i);
                        if (m) finIds[m[1].toUpperCase()] = true;
                    });
                } catch(e) {}
                sKeys = sKeys.filter(function(k) {
                    var sid = k.match(/^(S\d+)/i);
                    return !(sid && finIds[sid[1].toUpperCase()]);
                });

                var today = window.BusinessDays ? window.BusinessDays.today() : new Date().toISOString().slice(0,10);
                var SU = window.SprintUtils;

                // 1) Sprint que contém hoje
                if (SU) {
                    for (var i = 0; i < sKeys.length; i++) {
                        var parsed = SU.parseSprint(sKeys[i]);
                        if (parsed && parsed.from <= today && today <= parsed.to) {
                            selectSprint(sKeys[i]);
                            return;
                        }
                    }
                }

                // 2) Fallback: sprint incompleto mais recente (primeiro com cards não-Done)
                for (var j = 0; j < sKeys.length; j++) {
                    var sp = data.sprints[sKeys[j]];
                    if (sp.metrics.done < sp.metrics.total) {
                        selectSprint(sKeys[j]);
                        return;
                    }
                }

                // 3) Fallback final: último sprint disponível (excluindo Backlog)
                if (sKeys.length > 0) {
                    selectSprint(sKeys[sKeys.length - 1]);
                    return;
                }
            }
        }

        var keys = getReunioesKeys();
        if (keys.length === 0) {
            document.getElementById('emptyState').style.display = 'flex';
            return;
        }
        var target = keys[keys.length - 1];
        for (var j = keys.length - 1; j >= 0; j--) {
            if (DATA.reunioes[keys[j]].status === 'aberta') { target = keys[j]; break; }
        }
        selectReuniao(target);
    }

    function countCards(reuniao) {
        var count = 0;
        if (reuniao.secoes) reuniao.secoes.forEach(function(s) { if (s.cards) count += s.cards.length; });
        return count;
    }

    function formatDateBr(isoStr) {
        if (!isoStr) return '—';
        var parts = isoStr.split('-');
        if (parts.length === 3) return parts[2] + '/' + parts[1];
        return isoStr;
    }

    function formatPredecessores(predStr) {
        if (!predStr) return '—';
        var r = getReuniao(currentDataKey);
        if (!r || !r.secoes) return predStr;
        var cardMap = {};
        r.secoes.forEach(function(s) {
            if (s.cards) s.cards.forEach(function(c) {
                cardMap[c.id] = c.nome;
            });
        });
        return predStr.split(',').map(function(id) {
            var trimmed = id.trim();
            return cardMap[trimmed] || trimmed;
        }).join(', ');
    }

    function getStatusClass(status) {
        if (!status) return 'sem-status';
        var s = status.toLowerCase();
        if (s === 'done') return 'done';
        if (s === 'working on it') return 'working';
        if (s === 'stuck') return 'stuck';
        if (s === 'aguardando') return 'aguardando';
        return 'sem-status';
    }

    function canFinalize(dataKey) {
        var hoje = new Date();
        hoje.setHours(0, 0, 0, 0);
        var parts = dataKey.split('-').map(Number);
        var dataReuniao = new Date(parts[0], parts[1] - 1, parts[2]);
        return hoje >= dataReuniao;
    }

    function formatFinalizeDateTip(dataKey) {
        var parts = dataKey.split('-');
        return 'Disponível a partir de ' + parts[2] + '/' + parts[1];
    }

    // ============ SIDEBAR ============
    // ============ SPRINT STATE ============
    var currentSprintKey = null;
    var currentView = 'sprint'; // 'sprint' ou 'ata'

    function renderSidebar() {

        // === BLOCO 2: Sprints Finalizados ===
        var ataContainer = document.getElementById('ataList');
        if (ataContainer) {
            var ataFiles = [];
            try {
                ataFiles = window.api.listDir('Atas Finalizadas') || [];
                ataFiles = ataFiles.filter(function(f) { return f.startsWith('Sprint_') && f.endsWith('.md'); }).reverse();
            } catch(e) {}

            // Atualizar label com contador
            var labelEl = document.querySelector('#sidebarAtasList .sidebar-label span:first-child');
            if (labelEl) labelEl.textContent = '📝 Sprints Finalizados' + (ataFiles.length > 0 ? ' (' + ataFiles.length + ')' : '');

            if (ataFiles.length === 0) {
                ataContainer.innerHTML = '<div class="sidebar-empty">Nenhum sprint finalizado</div>';
                // Fechar se vazio (só se usuário ainda não interagiu)
                if (_finalizadosAberto === null) {
                    ataContainer.classList.add('sidebar-collapsed');
                    var icon0 = document.getElementById('finalizadosToggleIcon');
                    if (icon0) icon0.textContent = '▶';
                }
            } else {
                var ataHtml = '';
                ataFiles.forEach(function(f) {
                    // R2: Parse nome da ata (novo formato + legado)
                    var label = formatAtaLabel(f);
                    ataHtml += '<div class="sidebar-ata-item" onclick="window._app.openAtaFinalizada(\'' + f + '\')">'
                        + '📄 ' + label + '</div>';
                });
                ataContainer.innerHTML = ataHtml;
                // Abrir automaticamente APENAS na 1ª vez (usuário ainda não interagiu)
                if (_finalizadosAberto === null) {
                    _finalizadosAberto = true;
                    ataContainer.classList.remove('sidebar-collapsed');
                    var icon1 = document.getElementById('finalizadosToggleIcon');
                    if (icon1) icon1.textContent = '▼';
                } else {
                    // Manter estado atual do usuário
                    ataContainer.classList.toggle('sidebar-collapsed', !_finalizadosAberto);
                    var icon2 = document.getElementById('finalizadosToggleIcon');
                    if (icon2) icon2.textContent = _finalizadosAberto ? '▼' : '▶';
                }
            }
        }

        // === BLOCO 3: Sprints em andamento (múltiplos) ===
        var sprintsEl = document.getElementById('sprintsAndamentoList');
        if (sprintsEl && window.brutoParser) {
            var data2 = window.brutoParser.getPreparacaoBySprint();
            if (data2) {
                // Excluir Backlog, ordenar
                var allKeys = Object.keys(data2.sprints);
                var sKeys = allKeys.filter(function(k) { return k.toLowerCase().indexOf('backlog') === -1; });

                // Excluir sprints já finalizados (com ata em Atas Finalizadas/)
                var finSprintIds = {};
                try {
                    var ataCheck = window.api.listDir('Atas Finalizadas') || [];
                    ataCheck.forEach(function(f) {
                        var m = f.match(/^Sprint_(S\d+)/i);
                        if (m) finSprintIds[m[1].toUpperCase()] = true;
                    });
                } catch(e) {}
                sKeys = sKeys.filter(function(k) {
                    var sid = k.match(/^(S\d+)/i);
                    return !(sid && finSprintIds[sid[1].toUpperCase()]);
                });

                // Identificar sprint finalizavel: mais antigo (independente de Done)
                var finalizavelKey = sKeys.length > 0 ? sKeys[0] : null;

                if (sKeys.length === 0) {
                    sprintsEl.innerHTML = '<span class="sidebar-empty">Nenhum sprint ativo</span>';
                } else {
                    var html3 = '';
                    sKeys.forEach(function(key) {
                        var sm = data2.sprints[key].metrics;
                        var pct = sm.total > 0 ? Math.round((sm.done / sm.total) * 100) : 0;
                        var isAtivo = (key === currentSprintKey);
                        var isFin = (key === finalizavelKey);
                        html3 += '<div class="sidebar-sprint-item' + (isAtivo ? ' sidebar-sprint-ativo' : '') + '"'
                            + ' onclick="window._app.selectSprint(\'' + key + '\')">'
                            + '<div class="sidebar-sprint-row">'
                            + '<span class="sidebar-sprint-key">' + key + '</span>'
                            + (isFin ? '<span class="badge-finalizavel" title="Finalizavel">Fin.</span>' : '')
                            + '</div>'
                            + '<div class="sidebar-sprint-meta">' + sm.done + '/' + sm.total + ' Done (' + pct + '%)</div>'
                            + '<div class="sprint-progress-bar"><div class="sprint-progress-fill" style="width:' + pct + '%"></div></div>'
                            + '</div>';
                    });
                    sprintsEl.innerHTML = html3;
                }
            } else {
                sprintsEl.innerHTML = '<span class="sidebar-empty">Sync necessário</span>';
            }
        }

        // === BLOCO 4: Backlog counter ===
        var backlogEl = document.getElementById('backlogCounter');
        if (backlogEl && window.brutoParser) {
            var allCards = window.brutoParser.getPreparacaoCards();
            var backlogCards = allCards.filter(function(c) {
                return c.sprint === 'Backlog';
            });
            var backlogDias = backlogCards.reduce(function(sum, c) { return sum + (parseFloat(c.dias) || 0); }, 0);
            backlogEl.textContent = backlogCards.length + ' cards · ' + backlogDias + 'd';
        }
    }

    // Toggle dropdown Sprints Finalizados
    var _finalizadosAberto = null; // null = não inicializado; true/false = usuário já interagiu
    window.toggleFinalizados = function() {
        _finalizadosAberto = !_finalizadosAberto;
        var el = document.getElementById('ataList');
        var icon = document.getElementById('finalizadosToggleIcon');
        if (el) el.classList.toggle('sidebar-collapsed', !_finalizadosAberto);
        if (icon) icon.textContent = _finalizadosAberto ? '▼' : '▶';
    };

    // Abrir ata finalizada no painel (modo leitura)
    window.openAtaFinalizada = function(filename) {
        try {
            var content = window.api.readFile('Atas Finalizadas/' + filename);
            var mainEl = document.getElementById('ataContent');
            document.getElementById('emptyState').style.display = 'none';
            // Render como pre (markdown raw) por enquanto
            mainEl.innerHTML = '<div style="padding:24px">'
                + '<div style="font-size:12px;color:var(--text-muted);margin-bottom:16px">📄 ' + filename + ' — somente leitura</div>'
                + '<pre style="white-space:pre-wrap;font-size:12px;color:var(--text-secondary);font-family:var(--font-mono)">' + content.replace(/</g,'&lt;') + '</pre>'
                + '</div>';
            // Atualizar header indicator
            document.getElementById('ataDateDisplay').textContent = formatAtaLabel(filename);
            var badge = document.getElementById('ataStatusBadge');
            badge.className = 'badge badge-finalizada';
            badge.textContent = 'Finalizado';
            // Esconder botoes de açao
            ['btnFinalizar','btnExportPdf','btnCommit'].forEach(function(id) {
                var b = document.getElementById(id);
                if (b) b.style.display = 'none';
            });
        } catch(e) {
            console.error('Erro ao abrir ata:', e);
        }
    };

    // Selecionar Backlog como view
    window.selectBacklog = function() {
        currentSprintKey = 'BACKLOG';
        currentView = 'sprint';
        document.getElementById('emptyState').style.display = 'none';
        document.getElementById('ataDateDisplay').textContent = 'Backlog';
        var badge = document.getElementById('ataStatusBadge');
        badge.className = 'badge badge-aberta';
        badge.textContent = 'Backlog';
        ['btnFinalizar','btnExportPdf','btnCommit'].forEach(function(id) {
            var b = document.getElementById(id);
            if (b) b.style.display = 'none';
        });
        renderBacklogPanel();
    };

    // Render painel Backlog
    function renderBacklogPanel() {
        if (!window.brutoParser) return;
        var allCards = window.brutoParser.getPreparacaoCards();
        var backlogCards = allCards.filter(function(c) { return c.sprint === 'Backlog'; });

        var content = document.getElementById('ataContent');
        if (!content) return;

        if (backlogCards.length === 0) {
            content.innerHTML = '<div style="padding:32px;text-align:center;color:var(--text-muted)">🎉 Backlog vazio!</div>';
            return;
        }

        // Mostrar TODOS os sprints do SPRINT_MAP (não só os que já têm cards)
        var SPRINT_MAP = window.mondayClient ? window.mondayClient.SPRINT_MAP : {};
        var sprintOptions = Object.keys(SPRINT_MAP)
            .map(Number).sort(function(a,b){ return a-b; })
            .map(function(id){ return SPRINT_MAP[id]; })
            .filter(function(label){ return label.toLowerCase().indexOf('backlog') === -1; });

        var html = '<div class="sprint-panel">';
        html += '<h2>📦 Backlog <span style="font-size:14px;font-weight:400;color:var(--text-muted)">(' + backlogCards.length + ' cards)</span></h2>';
        html += '<table class="sprint-table"><thead><tr>'
            + '<th>Card</th><th>Status</th><th>Dias</th><th>Atribuído</th><th>Ação</th>'
            + '</tr></thead><tbody>';

        backlogCards.forEach(function(c) {
            var statusClass = 'status-aguardando';
            if (c.status === 'Done') statusClass = 'status-done';
            else if (c.status === 'Working on it') statusClass = 'status-working';
            else if (c.status === 'Stuck') statusClass = 'status-stuck';

            html += '<tr>'
                + '<td class="card-nome">' + (c.nome || c.id) + '</td>'
                + '<td><span class="status-pill ' + statusClass + '">' + (c.status || '—') + '</span></td>'
                + '<td>' + (c.dias || '—') + 'd</td>'
                + '<td>' + (c.atribuido || '—') + '</td>'
                + '<td>';

            if (sprintOptions.length > 0) {
                html += '<select class="backlog-sprint-select" id="bls-' + c.id + '">';
                html += '<option value="">Mover para...</option>';
                sprintOptions.forEach(function(sk) { html += '<option value="' + sk + '">' + sk + '</option>'; });
                html += '</select>';
                html += '<button class="btn btn-sm btn-primary" onclick="window._app.moveBacklogToSprint(\'' + c.id + '\')" id="btn-blsp-' + c.id + '">✓</button>';
            }

            html += '</td></tr>';
        });

        html += '</tbody></table></div>';
        content.innerHTML = html;
    }

    // Mover card do Backlog para sprint — aplica mutation imediata no Monday
    window.moveBacklogToSprint = async function(cardId) {
        var sel = document.getElementById('bls-' + cardId);
        if (!sel || !sel.value) { alert('Selecione um sprint de destino.'); return; }
        var targetLabel = sel.value;

        // Resolver ID numérico do sprint a partir do SPRINT_MAP
        var SPRINT_MAP = window.mondayClient.SPRINT_MAP;
        var targetId = null;
        Object.keys(SPRINT_MAP).forEach(function(k) {
            if (SPRINT_MAP[k] === targetLabel) targetId = parseInt(k);
        });
        if (!targetId) { alert('Sprint não encontrado: ' + targetLabel); return; }

        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;
        if (!token) { alert('Token Monday não configurado.'); return; }

        // Desabilitar botão durante execução
        var btn = document.getElementById('btn-blsp-' + cardId);
        if (btn) { btn.disabled = true; btn.textContent = '...'; }

        try {
            // Mutation: atualizar coluna sprint no Monday
            await window.mondayClient.mondayQuery(token,
                'mutation ($itemId: ID!, $boardId: ID!, $colId: String!, $val: JSON!) { change_column_value(item_id: $itemId, board_id: $boardId, column_id: $colId, value: $val) { id } }',
                {
                    itemId: String(cardId),
                    boardId: String(window.mondayClient.BOARD_ID),
                    colId: window.mondayClient.COLUMNS.sprint,
                    val: JSON.stringify({ ids: [targetId] })
                }
            );

            // Re-sync bruto para refletir mudança (cascade roda no próximo Sync manual)
            await window.syncEngine.runBrutoSync(token);
            renderBacklogPanel();
            renderSidebar();
            updateCriticalPathCounter();

        } catch(e) {
            console.error('Erro moveBacklogToSprint:', e);
            alert('Erro ao mover card: ' + e.message);
            if (btn) { btn.disabled = false; btn.textContent = '✓'; }
        }
    };

    // ============ SELECT SPRINT ============
    function selectSprint(key) {
        currentSprintKey = key;
        currentView = 'sprint';
        document.getElementById('emptyState').style.display = 'none';
        renderSidebar(); // atualiza contorno ativo na sidebar

        document.getElementById('ataDateDisplay').textContent = key;
        var badge = document.getElementById('ataStatusBadge');
        badge.className = 'badge badge-aberta';
        badge.textContent = 'Ativo';

        // Regra 2.5: botão Finalizar só habilitado para sprint mais antigo (independente de Done)
        var btnFin = document.getElementById('btnFinalizar');
        if (btnFin) {
            var finalizavelKey2 = null;
            if (window.brutoParser) {
                var bpData = window.brutoParser.getPreparacaoBySprint();
                if (bpData) {
                    var bpKeys = Object.keys(bpData.sprints).filter(function(k) {
                        return k.toLowerCase().indexOf('backlog') === -1;
                    });
                    // Fix: excluir sprints já finalizados (com ata em Atas Finalizadas/)
                    var finSprintIds2 = {};
                    try {
                        var ataCheck2 = window.api.listDir('Atas Finalizadas') || [];
                        ataCheck2.forEach(function(f) {
                            var m = f.match(/^Sprint_(S\d+)/i);
                            if (m) finSprintIds2[m[1].toUpperCase()] = true;
                        });
                    } catch(e) {}
                    bpKeys = bpKeys.filter(function(k) {
                        var sid = k.match(/^(S\d+)/i);
                        return !(sid && finSprintIds2[sid[1].toUpperCase()]);
                    });
                    finalizavelKey2 = bpKeys.length > 0 ? bpKeys[0] : null;
                }
            }
            var podeFinalizarEste = (key === finalizavelKey2);
            btnFin.style.display = 'inline-flex';
            btnFin.disabled = !podeFinalizarEste;
            btnFin.title = podeFinalizarEste ? '' : 'Apenas o sprint mais antigo pode ser finalizado (' + (finalizavelKey2 || 'nenhum') + ')';
            btnFin.style.opacity = podeFinalizarEste ? '1' : '0.4';
        }
        var btnPdf = document.getElementById('btnExportPdf');
        if (btnPdf) btnPdf.style.display = 'none';
        var btnCommit = document.getElementById('btnCommit');
        if (btnCommit) btnCommit.style.display = 'none';

        renderSprintPanel(key);
    }

    function renderSprintPanel(sprintKey) {
        var content = document.getElementById('ataContent');
        if (!content || !window.brutoParser) return;

        var data = window.brutoParser.getPreparacaoBySprint();
        if (!data || !data.sprints[sprintKey]) {
            console.warn('renderSprintPanel: sprint não encontrado:', sprintKey, '— redirecionando para sprint mais recente');
            selectMostRecent();
            return;
        }

        var sprint = data.sprints[sprintKey];
        var cards = sprint.cards;
        var m = sprint.metrics;

        var decCount = window.decisionManager ? window.decisionManager.countForSprint(sprintKey) : 0;

        var grupos = {};
        cards.forEach(function(c) {
            var g = c.grupo || 'Sem grupo';
            if (!grupos[g]) grupos[g] = [];
            grupos[g].push(c);
        });

        var html = '';

        html += '<div class="sprint-panel-header">';
        html += '<h2>' + sprintKey + '</h2>';
        html += '<div class="sprint-panel-metrics">';
        html += '<span class="metric-chip done">' + m.done + ' Done</span>';
        html += '<span class="metric-chip working">' + m.working + ' Working</span>';
        html += '<span class="metric-chip stuck">' + m.stuck + ' Stuck</span>';
        html += '<span class="metric-chip aguardando">' + m.aguardando + ' Aguardando</span>';
        html += '<span class="metric-chip total">' + m.diasEstimados + 'd estimados</span>';
        if (decCount > 0) {
            html += '<span class="metric-chip decisions">' + decCount + ' decisão(ões)</span>';
        }
        html += '</div></div>';

        Object.keys(grupos).forEach(function(grupoNome) {
            var grupoCards = grupos[grupoNome];
            html += '<div class="sprint-group">';
            html += '<div class="sprint-group-header">' + grupoNome + ' <span class="sprint-group-count">(' + grupoCards.length + ')</span></div>';
            html += '<table class="sprint-table">';
            html += '<thead><tr>';
            html += '<th>Card</th><th>Status</th><th>Dias</th><th>Atribuído</th><th>Cronograma</th><th class="th-acoes">Ações</th>';
            html += '</tr></thead><tbody>';

            grupoCards.forEach(function(c) {
                var statusClass = getStatusClass(c.status);
                var isDone = c.status === 'Done';
                var dec = window.decisionManager ? window.decisionManager.getDecision(c.id) : null;
                var rowClass = 'sprint-card-row ' + statusClass;
                if (dec) rowClass += ' has-decision';

                html += '<tr class="' + rowClass + '" id="card-row-' + c.id + '">';
                html += '<td class="sprint-card-nome">';
                if (c.url_monday) html += '<a href="' + c.url_monday + '" target="_blank" title="Abrir no Monday">';
                html += c.nome;
                if (c.url_monday) html += '</a>';
                if (dec) {
                    html += ' ' + renderDecisionBadge(dec, c.id);
                }
                html += '</td>';
                html += '<td><span class="status-pill ' + statusClass + '">' + (c.status || '—') + '</span></td>';
                html += '<td class="sprint-card-dias">' + (c.dias != null ? c.dias : '—') + '</td>';
                html += '<td class="sprint-card-pessoa">' + (c.atribuido || '—') + '</td>';
                html += '<td class="sprint-card-crono">' + (c.cronograma || '—') + '</td>';
                html += '<td class="sprint-card-acoes">';
                if (!dec) {
                    html += renderActionButtons(c.id, sprintKey, c.status);
                } else {
                    html += '<button class="action-btn action-undo" onclick="window._app.undoDecision(\'' + c.id + '\', \'' + sprintKey + '\')" title="Desfazer decisão">↩</button>';
                }
                html += '</td>';
                html += '</tr>';

                // IMPL-D.1: Linha de comentário para cards com decisão
                if (dec) {
                    var commentVal = (dec.comment || '').replace(/"/g, '&quot;');
                    html += '<tr class="decision-comment-row">';
                    html += '<td colspan="6" style="padding:2px 8px 6px 24px">';
                    html += '<input type="text" class="decision-comment-input" ' +
                        'id="comment-' + c.id + '" ' +
                        'value="' + commentVal + '" ' +
                        'placeholder="Por quê? (motivo da decisão)" ' +
                        'oninput="window._app.setDecisionComment(\'' + c.id + '\', this.value)">';
                    html += '</td></tr>';
                }

                html += '<tr class="inline-selector-row" id="selector-row-' + c.id + '" style="display:none">';
                html += '<td colspan="6" class="inline-selector-cell" id="selector-cell-' + c.id + '"></td>';
                html += '</tr>';
            });

            html += '</tbody></table></div>';
        });

        content.innerHTML = html;
    }

    // ============ DECISION BADGES & BUTTONS ============

    function renderDecisionBadge(dec, cardId) {
        var text = '';
        var cls = 'decision-badge';
        if (dec.action === 'move_sprint') {
            text = '→ ' + (dec.params.targetSprint || '?');
            cls += ' badge-move';
        } else if (dec.action === 'change_atribuido') {
            text = '👤 ' + (dec.params.targetPerson || '?');
            cls += ' badge-atribuido';
        } else if (dec.action === 'to_backlog') {
            text = '→ Backlog (era ' + (dec.originalValue || '?') + ')';
            cls += ' badge-backlog';
        }
        return '<span class="' + cls + '">' + text + '</span>';
    }

    function renderActionButtons(cardId, sprintKey, currentStatus) {
        return '<div class="action-btns">' +
            '<button class="action-btn action-move" onclick="window._app.showMoveSprintSelector(\'' + cardId + '\', \'' + sprintKey + '\')" title="Mover para sprint">→</button>' +
            '<button class="action-btn action-person" onclick="window._app.showChangeAtribuidoSelector(\'' + cardId + '\', \'' + sprintKey + '\')" title="Trocar atribuído">👤</button>' +
            '<button class="action-btn action-clear" onclick="window._app.confirmClearSprint(\'' + cardId + '\', \'' + sprintKey + '\')" title="Limpar sprint (sem sprint e sem backlog)">🧹</button>' +
            '<button class="action-btn action-status" onclick="window._app.showChangeStatusSelector(\'' + cardId + '\', \'' + sprintKey + '\', \'' + (currentStatus || '').replace(/'/g, '') + '\')" title="Mudar status">🔄</button>' +
        '</div>';
    }

    // ============ INLINE SELECTORS ============

    function showMoveSprintSelector(cardId, sprintKey) {
        var selectorRow = document.getElementById('selector-row-' + cardId);
        var selectorCell = document.getElementById('selector-cell-' + cardId);
        if (!selectorRow || !selectorCell) return;

        if (selectorRow.style.display !== 'none' && selectorCell.dataset.action === 'move') {
            selectorRow.style.display = 'none';
            return;
        }

        var options = window.decisionManager.getAvailableSprints(sprintKey);

        var html = '<div class="inline-selector">';
        html += '<span class="selector-label">Mover para:</span> ';
        html += '<select class="selector-select" id="sel-sprint-' + cardId + '">';
        options.forEach(function(opt) {
            html += '<option value="' + opt.id + '">' + opt.label + '</option>';
        });
        html += '</select> ';
        html += '<button id="btn-msprint-' + cardId + '" class="btn btn-sm btn-primary" onclick="window._app.confirmMoveSprint(\''+ cardId +'\', \''+ sprintKey +'\')">\u2713</button> ';
        html += '<button class="btn btn-sm" onclick="document.getElementById(\'selector-row-'+ cardId +'\').style.display=\'none\'">\u2715</button>';
        html += '</div>';

        selectorCell.innerHTML = html;
        selectorCell.dataset.action = 'move';
        selectorRow.style.display = '';
    }

    async function confirmMoveSprint(cardId, sprintKey) {
        var select = document.getElementById('sel-sprint-' + cardId);
        if (!select || !select.value) return;
        var targetId = parseInt(select.value);

        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;
        if (!token) { alert('Token Monday n\u00e3o configurado.'); return; }

        var btn = document.getElementById('btn-msprint-' + cardId);
        if (btn) { btn.disabled = true; btn.textContent = '...'; }

        var row = document.getElementById('selector-row-' + cardId);
        if (row) row.style.display = 'none';

        try {
            await window.mondayClient.mondayQuery(token,
                'mutation ($itemId: ID!, $boardId: ID!, $colId: String!, $val: JSON!) { change_column_value(item_id: $itemId, board_id: $boardId, column_id: $colId, value: $val) { id } }',
                {
                    itemId: String(cardId),
                    boardId: String(window.mondayClient.BOARD_ID),
                    colId: window.mondayClient.COLUMNS.sprint,
                    val: JSON.stringify({ ids: [targetId] })
                }
            );

            if (window.decisionManager) window.decisionManager.removeDecision(cardId);

            var cardRow = document.getElementById('card-row-' + cardId);
            if (cardRow) {
                cardRow.style.opacity = '0.3';
                cardRow.style.transition = 'opacity 0.3s';
                setTimeout(function() { if (cardRow.parentNode) cardRow.parentNode.removeChild(cardRow); }, 350);
            }

            setTimeout(async function() {
                try {
                    await window.syncEngine.runBrutoSync(token);
                    renderSprintPanel(sprintKey || currentSprintKey);
                    renderSidebar();
                    updateCriticalPathCounter();
                } catch(e2) { console.warn('brutoSync pós-move:', e2); }
            }, 1500);

        } catch(e) {
            console.error('Erro confirmMoveSprint:', e);
            alert('Erro ao mover card: ' + e.message);
            if (btn) { btn.disabled = false; btn.textContent = '\u2713'; }
        }
    }


    function showChangeAtribuidoSelector(cardId, sprintKey) {
        var selectorRow = document.getElementById('selector-row-' + cardId);
        var selectorCell = document.getElementById('selector-cell-' + cardId);
        if (!selectorRow || !selectorCell) return;

        if (selectorRow.style.display !== 'none' && selectorCell.dataset.action === 'person') {
            selectorRow.style.display = 'none';
            return;
        }

        var ATRIBUIDO_MAP = window.mondayClient.ATRIBUIDO_MAP;
        var html = '<div class="inline-selector">';
        html += '<span class="selector-label">Atribuir a:</span> ';
        html += '<select class="selector-select" id="sel-person-' + cardId + '">';
        Object.keys(ATRIBUIDO_MAP).forEach(function(id) {
            html += '<option value="' + id + '">' + ATRIBUIDO_MAP[id] + '</option>';
        });
        html += '</select> ';
        html += '<button class="btn btn-sm btn-primary" onclick="window._app.confirmChangeAtribuido(\'' + cardId + '\', \'' + sprintKey + '\')">✓</button> ';
        html += '<button class="btn btn-sm" onclick="document.getElementById(\'selector-row-' + cardId + '\').style.display=\'none\'">✕</button>';
        html += '</div>';

        selectorCell.innerHTML = html;
        selectorCell.dataset.action = 'person';
        selectorRow.style.display = '';
    }

    async function confirmChangeAtribuido(cardId, sprintKey) {
        var select = document.getElementById('sel-person-' + cardId);
        if (!select) return;
        var targetId = parseInt(select.value);
        var targetName = select.options[select.selectedIndex].text;

        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;
        if (!token) { alert('Token Monday não configurado.'); return; }

        var selectorRow = document.getElementById('selector-row-' + cardId);
        if (selectorRow) selectorRow.style.display = 'none';

        try {
            await window.mondayClient.mondayQuery(token,
                'mutation ($itemId: ID!, $boardId: ID!, $colId: String!, $val: JSON!) { change_column_value(item_id: $itemId, board_id: $boardId, column_id: $colId, value: $val) { id } }',
                {
                    itemId: String(cardId),
                    boardId: String(window.mondayClient.BOARD_ID),
                    colId: window.mondayClient.COLUMNS.atribuido,
                    val: JSON.stringify({ ids: [targetId] })
                }
            );

            if (window.decisionManager) window.decisionManager.removeDecision(cardId);

            setTimeout(async function() {
                try {
                    await window.syncEngine.runBrutoSync(token);
                    renderSprintPanel(sprintKey || currentSprintKey);
                    renderSidebar();
                    updateCriticalPathCounter();
                } catch(e2) { console.warn('brutoSync pós-change-atribuido:', e2); }
            }, 1500);

        } catch(e) {
            console.error('Erro confirmChangeAtribuido:', e);
            alert('Erro ao trocar atribuído: ' + e.message);
        }
    }

    // ============ INLINE STATUS CHANGE (4ª ação) ============

    function showChangeStatusSelector(cardId, sprintKey, currentStatus) {
        var selectorRow = document.getElementById('selector-row-' + cardId);
        var selectorCell = document.getElementById('selector-cell-' + cardId);
        if (!selectorRow || !selectorCell) return;

        if (selectorRow.style.display !== 'none' && selectorCell.dataset.action === 'status') {
            selectorRow.style.display = 'none';
            return;
        }

        var STATUS_MAP = window.mondayClient.STATUS_MAP;
        var html = '<div class="inline-selector">';
        html += '<span class="selector-label">Status:</span> ';
        html += '<select class="selector-select" id="sel-status-' + cardId + '">';
        Object.keys(STATUS_MAP).forEach(function(idx) {
            var st = STATUS_MAP[idx];
            if (st.label === currentStatus) return; // filtrar status atual
            html += '<option value="' + idx + '">' + st.label + '</option>';
        });
        html += '</select> ';
        html += '<button class="btn btn-sm btn-primary" onclick="window._app.confirmChangeStatus(\'' + cardId + '\', \'' + sprintKey + '\')">✓</button> ';
        html += '<button class="btn btn-sm" onclick="document.getElementById(\'selector-row-' + cardId + '\').style.display=\'none\'">✕</button>';
        html += '</div>';

        selectorCell.innerHTML = html;
        selectorCell.dataset.action = 'status';
        selectorRow.style.display = '';
    }

    async function confirmChangeStatus(cardId, sprintKey) {
        var select = document.getElementById('sel-status-' + cardId);
        if (!select) return;
        var targetIndex = parseInt(select.value);
        var targetLabel = select.options[select.selectedIndex].text;

        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;
        if (!token) { alert('Token Monday não configurado.'); return; }

        var selectorRow = document.getElementById('selector-row-' + cardId);
        if (selectorRow) selectorRow.style.display = 'none';

        try {
            await window.mondayClient.mondayQuery(token,
                'mutation ($itemId: ID!, $boardId: ID!, $colId: String!, $val: JSON!) { change_column_value(item_id: $itemId, board_id: $boardId, column_id: $colId, value: $val) { id } }',
                {
                    itemId: String(cardId),
                    boardId: String(window.mondayClient.BOARD_ID),
                    colId: window.mondayClient.COLUMNS.status,
                    val: JSON.stringify({ index: targetIndex })
                }
            );

            // Atualizar pill visual inline sem esperar sync
            var cardRow = document.getElementById('card-row-' + cardId);
            if (cardRow) {
                var pill = cardRow.querySelector('.status-pill');
                if (pill) {
                    pill.textContent = targetLabel;
                    pill.className = 'status-pill ' + getStatusClass(targetLabel);
                }
            }

            // Limpar decisão se existia
            if (window.decisionManager) window.decisionManager.removeDecision(cardId);

            // brutoSync em background
            setTimeout(async function() {
                try {
                    await window.syncEngine.runBrutoSync(token);
                    renderSprintPanel(sprintKey || currentSprintKey);
                    renderSidebar();
                    updateCriticalPathCounter();
                } catch(e2) { console.warn('brutoSync pós-change-status:', e2); }
            }, 1500);

        } catch(e) {
            console.error('Erro confirmChangeStatus:', e);
            alert('Erro ao mudar status: ' + e.message);
        }
    }

    function confirmToBacklog(cardId, sprintKey) {
        var selectorRow = document.getElementById('selector-row-' + cardId);
        var selectorCell = document.getElementById('selector-cell-' + cardId);
        if (!selectorRow || !selectorCell) return;

        if (selectorRow.style.display !== 'none' && selectorCell.dataset.action === 'backlog') {
            selectorRow.style.display = 'none';
            return;
        }

        var html = '<div class="inline-selector backlog-confirm">';
        html += '<span class="selector-label">⚠️ Remover sprint (→ Backlog)?</span> ';
        html += '<button class="btn btn-sm btn-danger" onclick="window._app.executeToBacklog(\'' + cardId + '\', \'' + sprintKey + '\')">Confirmar</button> ';
        html += '<button class="btn btn-sm" onclick="document.getElementById(\'selector-row-' + cardId + '\').style.display=\'none\'">Cancelar</button>';
        html += '</div>';

        selectorCell.innerHTML = html;
        selectorCell.dataset.action = 'backlog';
        selectorRow.style.display = '';
    }

    async function executeToBacklog(cardId, sprintKey) {
        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;
        if (!token) { alert('Token Monday não configurado.'); return; }

        var BACKLOG_SPRINT_ID = window.mondayClient.BACKLOG_SPRINT_ID;

        // Fechar seletor imediatamente
        var row = document.getElementById('selector-row-' + cardId);
        if (row) row.style.display = 'none';

        try {
            await window.mondayClient.mondayQuery(token,
                'mutation ($itemId: ID!, $boardId: ID!, $colId: String!, $val: JSON!) { change_column_value(item_id: $itemId, board_id: $boardId, column_id: $colId, value: $val) { id } }',
                {
                    itemId: String(cardId),
                    boardId: String(window.mondayClient.BOARD_ID),
                    colId: window.mondayClient.COLUMNS.sprint,
                    val: JSON.stringify({ ids: [BACKLOG_SPRINT_ID] })
                }
            );

            // Limpar decisão persistida (se havia do fluxo antigo)
            if (window.decisionManager) window.decisionManager.removeDecision(cardId);

            // Remover card do painel imediatamente (sem esperar brutoSync)
            var cardRow = document.getElementById('card-row-' + cardId);
            if (cardRow) {
                cardRow.style.opacity = '0.3';
                cardRow.style.transition = 'opacity 0.3s';
                setTimeout(function() { if (cardRow.parentNode) cardRow.parentNode.removeChild(cardRow); }, 350);
            }

            // brutoSync em background com delay para propagação do Monday
            setTimeout(async function() {
                try {
                    await window.syncEngine.runBrutoSync(token);
                    renderSprintPanel(sprintKey || currentSprintKey);
                    renderSidebar();
                    updateCriticalPathCounter();
                } catch(e2) { console.warn('brutoSync pós-backlog:', e2); }
            }, 1500);

        } catch(e) {
            console.error('Erro executeToBacklog:', e);
            alert('Erro ao mover para Backlog: ' + e.message);
        }
    }

    async function confirmClearSprint(cardId, sprintKey) {
        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;
        if (!token) { alert('Token Monday não configurado.'); return; }

        var row = document.getElementById('selector-row-' + cardId);
        if (row) row.style.display = 'none';

        try {
            // Limpar sprint: ids: [] = sem sprint
            await window.mondayClient.mondayQuery(token,
                'mutation ($itemId: ID!, $boardId: ID!, $colId: String!, $val: JSON!) { change_column_value(item_id: $itemId, board_id: $boardId, column_id: $colId, value: $val) { id } }',
                {
                    itemId: String(cardId),
                    boardId: String(window.mondayClient.BOARD_ID),
                    colId: window.mondayClient.COLUMNS.sprint,
                    val: JSON.stringify({ ids: [] })
                }
            );

            if (window.decisionManager) window.decisionManager.removeDecision(cardId);

            // Fade + remover do painel
            var cardRow = document.getElementById('card-row-' + cardId);
            if (cardRow) {
                cardRow.style.opacity = '0.3';
                cardRow.style.transition = 'opacity 0.3s';
                setTimeout(function() { if (cardRow.parentNode) cardRow.parentNode.removeChild(cardRow); }, 350);
            }

            setTimeout(async function() {
                try {
                    await window.syncEngine.runBrutoSync(token);
                    renderSprintPanel(sprintKey || currentSprintKey);
                    renderSidebar();
                    updateCriticalPathCounter();
                } catch(e2) { console.warn('brutoSync pós-clear:', e2); }
            }, 1500);

        } catch(e) {
            console.error('Erro confirmClearSprint:', e);
            alert('Erro ao limpar sprint: ' + e.message);
        }
    }

    function undoDecision(cardId, sprintKey) {
        if (!window.decisionManager) return;
        window.decisionManager.removeDecision(cardId);
        var key = sprintKey || currentSprintKey;
        if (key && key !== currentSprintKey) {
            currentSprintKey = key;
        }
        renderSprintPanel(key);
        renderSidebar();
    }

    // ============ IMPL-D.1: Comentário por Decisão ============
    var _commentTimeout = null;
    function setDecisionComment(cardId, value) {
        if (!window.decisionManager) return;
        // Debounce: salva 500ms após parar de digitar
        clearTimeout(_commentTimeout);
        _commentTimeout = setTimeout(function() {
            window.decisionManager.setComment(cardId, value);
        }, 500);
    }

    // ============ SELECT REUNIÃO (legacy) ============
    function selectReuniao(key) {
        currentDataKey = key;
        document.getElementById('emptyState').style.display = 'none';
        renderSidebar();
        renderReuniao();
        updateHeader();
        updateStats();
    }

    function updateHeader() {
        var r = getReuniao(currentDataKey);
        if (!r) return;
        document.getElementById('ataDateDisplay').textContent = r.dataDisplay || currentDataKey;
        var badge = document.getElementById('ataStatusBadge');
        badge.className = 'badge badge-' + (r.status === 'finalizada' ? 'finalizada' : 'aberta');
        badge.textContent = r.status === 'finalizada' ? 'Finalizada' : 'Aberta';

        var btnFin = document.getElementById('btnFinalizar');
        var btnPdf = document.getElementById('btnExportPdf');
        var btnCommit = document.getElementById('btnCommit');
        if (r.status === 'aberta') {
            btnFin.style.display = 'inline-flex';
            var can = canFinalize(currentDataKey);
            btnFin.disabled = !can;
            btnFin.title = can ? '' : formatFinalizeDateTip(currentDataKey);
            if (btnPdf) btnPdf.style.display = 'none';
            if (btnCommit && window.commitEngine) {
                var committable = window.commitEngine.scanCommittable(r);
                btnCommit.style.display = committable.length > 0 ? 'inline-flex' : 'none';
            }
        } else {
            btnFin.style.display = 'none';
            if (btnPdf) btnPdf.style.display = 'inline-flex';
            if (btnCommit && window.commitEngine) {
                var committableFin = window.commitEngine.scanCommittable(r);
                btnCommit.style.display = committableFin.length > 0 ? 'inline-flex' : 'none';
            } else if (btnCommit) {
                btnCommit.style.display = 'none';
            }
        }
    }

    function updateStats() {
        var r = getReuniao(currentDataKey);
        if (!r) return;
        var decisoes = getDecisoes(currentDataKey);
        var total = 0, resolvidos = 0, pendentes = 0, semMarcacao = 0;

        if (r.secoes) r.secoes.forEach(function(s, sIdx) {
            if (s.cards) s.cards.forEach(function(c) {
                total++;
                var key = c.id || c.nome;
                var v = decisoes[key] && decisoes[key].veredicto;
                if (v === 'resolvido') resolvidos++;
                else if (v === 'pendente') pendentes++;
                else semMarcacao++;
            });
            if (s.itens) s.itens.forEach(function(item, iIdx) {
                total++;
                var key = 'checklist-' + sIdx + '-' + iIdx;
                var v = decisoes[key] && decisoes[key].veredicto;
                if (v === 'resolvido') resolvidos++;
                else if (v === 'pendente') pendentes++;
                else semMarcacao++;
            });
        });

        var statsEl = document.getElementById('sidebarStats') || document.getElementById('sprintAtivoStats');
        if (!statsEl) return;
        statsEl.innerHTML =
            '<h4>' + (r.dataDisplay || currentDataKey) + '</h4>' +
            '<div class="stat-row"><span class="stat-label">Total itens</span><span class="stat-value">' + total + '</span></div>' +
            '<div class="stat-row"><span class="stat-label">✅ Resolvidos</span><span class="stat-value" style="color:var(--accent-green)">' + resolvidos + '</span></div>' +
            '<div class="stat-row"><span class="stat-label">⏳ Pendentes</span><span class="stat-value" style="color:var(--accent-amber)">' + pendentes + '</span></div>' +
            '<div class="stat-row"><span class="stat-label">— Sem marcação</span><span class="stat-value" style="color:var(--text-muted)">' + semMarcacao + '</span></div>';
    }

    // ============ RENDER REUNIÃO ============
    function renderReuniao() {
        var r = getReuniao(currentDataKey);
        if (!r) return;

        var container = document.getElementById('ataContent');
        var decisoes = getDecisoes(currentDataKey);
        var isReadonly = r.status === 'finalizada';

        var html =
        '<div class="ata-header">' +
            '<h1>📋 ' + (r.titulo || 'Reunião ' + (r.dataDisplay || currentDataKey)) + '</h1>' +
            '<div class="ata-header-meta">' +
                '<span>📅 ' + (r.dataDisplay || currentDataKey) + '</span>' +
                '<span>📊 Board: É1 — Preparação</span>' +
                (r.sync ? '<span>🔄 Sync: ' + r.sync + '</span>' : '') +
                '<span class="badge badge-' + (isReadonly ? 'finalizada' : 'aberta') + '">' + (isReadonly ? 'Finalizada' : 'Em edição') + '</span>' +
            '</div>' +
        '</div>';

        html += renderAuditBar();

        if (r.secoes) {
            r.secoes.forEach(function(secao, sIdx) {
                var cardCount = secao.cards ? secao.cards.length : 0;
                html +=
                '<div class="ata-section">' +
                    '<div class="ata-section-header" onclick="window._app.toggleSection(' + sIdx + ')">' +
                        '<svg class="ata-section-chevron open" id="sec-chev-' + sIdx + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg>' +
                        '<h2>' + secao.titulo + '</h2>' +
                        (cardCount > 0 ? '<span class="card-count">' + cardCount + ' cards</span>' : '') +
                    '</div>' +
                    (secao.descricao ? '<div class="section-description">' + secao.descricao + '</div>' : '') +
                    '<div class="ata-section-body open" id="sec-body-' + sIdx + '">';

                if (secao.cards) {
                    secao.cards.forEach(function(card, cIdx) {
                        var cKey = card.id || card.nome;
                        var cDec = decisoes[cKey] || {};
                        var statusClass = getStatusClass(card.status);
                        html += renderCard(card, cKey, cDec, sIdx, cIdx, isReadonly, statusClass);
                    });
                }

                if (secao.itens) {
                    html += '<div style="padding:4px 0">';
                    secao.itens.forEach(function(item, iIdx) {
                        var itemKey = 'checklist-' + sIdx + '-' + iIdx;
                        var itemDec = decisoes[itemKey] || {};
                        var itemVeredicto = itemDec.veredicto || '';
                        var itemClass = itemVeredicto === 'resolvido' ? 'resolved' : itemVeredicto === 'pendente' ? 'pending' : '';
                        html += '<div class="checklist-item ' + itemClass + '" id="cl-' + sIdx + '-' + iIdx + '">' +
                            '<span class="checklist-text">' + item + '</span>' +
                            '<div class="checklist-toggles">' +
                                '<button class="checklist-toggle ' + (itemVeredicto === 'resolvido' ? 'active-resolvido' : '') + '" ' +
                                    (isReadonly ? 'disabled' : '') +
                                    ' onclick="window._app.setVerdict(\'' + itemKey + '\', \'resolvido\', this)" title="Resolvido">✅</button>' +
                                '<button class="checklist-toggle ' + (itemVeredicto === 'pendente' ? 'active-pendente' : '') + '" ' +
                                    (isReadonly ? 'disabled' : '') +
                                    ' onclick="window._app.setVerdict(\'' + itemKey + '\', \'pendente\', this)" title="Pendente">⏳</button>' +
                            '</div>' +
                        '</div>';
                    });
                    html += '</div>';
                }

                html += '</div></div>';
            });
        }

        container.innerHTML = html;
    }

    function renderCard(card, key, dec, sIdx, cIdx, readonly, statusClass) {
        var id = 'card-' + sIdx + '-' + cIdx;
        var dias = card.dias !== null && card.dias !== undefined && card.dias !== '' ? card.dias + 'd' : '—';
        var decisao = dec.decisao || '';
        var prazo = dec.prazo || '';
        var responsavel = dec.responsavel || '';
        var veredicto = dec.veredicto || '';
        var verdictIcon = veredicto === 'resolvido' ? '<span class="verdict-icon">✅</span>' : veredicto === 'pendente' ? '<span class="verdict-icon">⏳</span>' : '';

        var effectiveResp = responsavel;
        if (!effectiveResp && card.responsavel_monday) {
            for (var t = 0; t < DATA.team.length; t++) {
                if (card.responsavel_monday.indexOf(DATA.team[t].nome) !== -1) {
                    effectiveResp = DATA.team[t].id;
                    break;
                }
            }
        }

        var teamOptions = DATA.team.map(function(t) {
            return '<option value="' + t.id + '"' + (effectiveResp === t.id ? ' selected' : '') + '>' + t.nome + ' — ' + t.cargo + '</option>';
        }).join('');

        return '<div class="card ' + (readonly ? 'readonly' : '') + '" id="' + id + '" data-key="' + key + '">' +
            '<div class="card-header" onclick="window._app.toggleCard(\'' + id + '\')">' +
                '<span class="status-dot-card ' + statusClass + '"></span>' +
                '<span class="card-title">' + card.nome + '</span>' +
                (card.url_monday ? '<a href="' + card.url_monday + '" target="_blank" class="card-monday-link" title="Abrir no Monday" onclick="event.stopPropagation()">↗</a>' : '') +
                verdictIcon +
                '<span class="card-dias">' + dias + '</span>' +
                '<svg class="card-chevron" id="' + id + '-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 18 6-6-6-6"/></svg>' +
            '</div>' +
            '<div class="card-body" id="' + id + '-body">' +
                '<div class="monday-fields">' +
                    '<div class="monday-field"><span class="monday-field-label">Status</span><span class="monday-field-value"><span class="status-badge-inline ' + statusClass + '">' + (card.status || '—') + '</span></span></div>' +
                    '<div class="monday-field"><span class="monday-field-label">Dias</span><span class="monday-field-value">' + dias + '</span></div>' +
                    '<div class="monday-field"><span class="monday-field-label">Responsável Monday</span><span class="monday-field-value">' + (card.responsavel_monday || '—') + '</span></div>' +
                    '<div class="monday-field"><span class="monday-field-label">Cronograma</span><span class="monday-field-value">' + (card.cronograma || '—') + '</span></div>' +
                    (card.predecessores ? '<div class="monday-field full"><span class="monday-field-label">🔗 Predecessores</span><span class="monday-field-value cascade-field">' + formatPredecessores(card.predecessores) + '</span></div>' : '') +
                    (card.conclusaoReal ? '<div class="monday-field"><span class="monday-field-label">✅ Conclusão Real</span><span class="monday-field-value cascade-field">' + formatDateBr(card.conclusaoReal) + '</span></div>' : '') +
                    (card.diasReais !== null && card.diasReais !== undefined ? '<div class="monday-field"><span class="monday-field-label">📊 Dias Reais</span><span class="monday-field-value cascade-field">' + card.diasReais + 'd</span></div>' : '') +
                    (card.diasAtraso !== null && card.diasAtraso !== undefined && card.diasAtraso > 0 ? '<div class="monday-field"><span class="monday-field-label">🚨 Dias de Atraso</span><span class="monday-field-value cascade-field atraso">' + '+' + card.diasAtraso + 'd</span></div>' : '') +
                    (card.dependencia ? '<div class="monday-field full"><span class="monday-field-label">Dependência</span><span class="monday-field-value">' + card.dependencia + '</span></div>' : '') +
                    (card.ref_spec ? '<div class="monday-field full"><span class="monday-field-label">Ref. Spec</span><span class="monday-field-value">' + card.ref_spec + '</span></div>' : '') +
                    (card.observacao ? '<div class="monday-field full"><span class="monday-field-label">Observação</span><span class="monday-field-value">' + card.observacao + '</span></div>' : '') +
                '</div>' +
                '<div class="edit-fields">' +
                    '<div class="edit-group">' +
                        '<span class="edit-label">💬 Decisão / Comentário</span>' +
                        '<textarea class="edit-textarea" id="' + id + '-decisao" data-key="' + key + '" data-field="decisao" placeholder="Registrar decisão da equipe..." ' + (readonly ? 'disabled' : '') + ' oninput="window._app.debouncedSave(\'' + key + '\', this)">' + decisao + '</textarea>' +
                    '</div>' +
                    '<div class="edit-row">' +
                        '<div class="edit-group small">' +
                            '<span class="edit-label">📅 Prazo</span>' +
                            '<input type="date" class="edit-input" value="' + (card.cronogramaRaw && card.cronogramaRaw.to ? card.cronogramaRaw.to : '') + '" disabled style="opacity:0.8">' +
                        '</div>' +
                        '<div class="edit-group small">' +
                            '<span class="edit-label">✅ Conclusão Real</span>' +
                            '<input type="date" class="edit-input" value="' + (card.conclusaoReal || '') + '" disabled style="opacity:0.8">' +
                        '</div>' +
                        '<div class="edit-group small">'+
                            '<span class="edit-label">👤 Responsável</span>' +
                            '<select class="edit-select" id="' + id + '-resp" data-key="' + key + '" data-field="responsavel" ' + (readonly ? 'disabled' : '') + ' onchange="window._app.autoSave(\'' + key + '\', this)">' +
                                '<option value="">— Selecionar —</option>' +
                                teamOptions +
                            '</select>' +
                        '</div>' +
                        '<div style="display:flex;align-items:flex-end;padding-bottom:2px">' +
                            (!readonly ? '<div class="save-indicator" id="' + id + '-saved"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M20 6 9 17l-5-5"/></svg> Salvo</div>' : '') +
                        '</div>' +
                    '</div>' +
                    '<div class="verdict-row">' +
                        '<button class="verdict-btn ' + (veredicto === 'resolvido' ? 'active-resolvido' : '') + '" ' + (readonly ? 'disabled' : '') + ' onclick="window._app.setVerdict(\'' + key + '\', \'resolvido\', this)">✅ Resolvido</button>' +
                        '<button class="verdict-btn ' + (veredicto === 'pendente' ? 'active-pendente' : '') + '" ' + (readonly ? 'disabled' : '') + ' onclick="window._app.setVerdict(\'' + key + '\', \'pendente\', this)">⏳ Pendente</button>' +
                    '</div>' +
                '</div>' +
            '</div>' +
        '</div>';
    }

    // ============ TOGGLE ============
    function toggleSection(idx) {
        var body = document.getElementById('sec-body-' + idx);
        var chev = document.getElementById('sec-chev-' + idx);
        body.classList.toggle('open');
        chev.classList.toggle('open');
    }

    function toggleCard(id) {
        var body = document.getElementById(id + '-body');
        var chev = document.getElementById(id + '-chev');
        body.classList.toggle('open');
        chev.classList.toggle('open');
    }

    window.toggleAllSections = function() {
        allExpanded = !allExpanded;
        document.querySelectorAll('.ata-section-body').forEach(function(b) { b.classList.toggle('open', allExpanded); });
        document.querySelectorAll('.ata-section-chevron').forEach(function(c) { c.classList.toggle('open', allExpanded); });
        document.querySelectorAll('.card-body').forEach(function(b) { b.classList.toggle('open', allExpanded); });
        document.querySelectorAll('.card-chevron').forEach(function(c) { c.classList.toggle('open', allExpanded); });
        document.getElementById('btnExpandAll').textContent = allExpanded ? 'Colapsar tudo' : 'Expandir tudo';
    };

    // ============ AUTO-SAVE (fs nativo via preload) ============
    function autoSave(cardKey, el) {
        var r = getReuniao(currentDataKey);
        if (!r || r.status === 'finalizada') return;

        if (!r.decisoes) r.decisoes = {};
        if (!r.decisoes[cardKey]) r.decisoes[cardKey] = {};
        r.decisoes[cardKey][el.dataset.field] = el.value;
        saveData();

        var card = el.closest('.card');
        if (card) {
            var indicator = card.querySelector('.save-indicator');
            if (indicator) {
                indicator.classList.add('visible');
                setTimeout(function() { indicator.classList.remove('visible'); }, 1500);
            }
        }
        updateStats();
    }

    function debouncedSave(cardKey, el) {
        if (saveTimeout) clearTimeout(saveTimeout);
        saveTimeout = setTimeout(function() { autoSave(cardKey, el); }, 500);
    }

    // ============ VERDICT TOGGLE ============
    function setVerdict(key, value, btnEl) {
        var r = getReuniao(currentDataKey);
        if (!r || r.status === 'finalizada') return;

        if (!r.decisoes) r.decisoes = {};
        if (!r.decisoes[key]) r.decisoes[key] = {};

        var isToggleOff = r.decisoes[key].veredicto === value;
        if (isToggleOff) {
            delete r.decisoes[key].veredicto;
        } else {
            r.decisoes[key].veredicto = value;
        }
        saveData();

        var newVeredicto = r.decisoes[key].veredicto || '';

        var row = btnEl.parentElement;
        if (row) {
            row.querySelectorAll('.verdict-btn, .checklist-toggle').forEach(function(btn) {
                btn.classList.remove('active-resolvido', 'active-pendente');
            });
            if (newVeredicto === 'resolvido') {
                row.querySelector('[onclick*="resolvido"]').classList.add('active-resolvido');
            } else if (newVeredicto === 'pendente') {
                row.querySelector('[onclick*="pendente"]').classList.add('active-pendente');
            }
        }

        var card = btnEl.closest('.card');
        if (card) {
            var icon = card.querySelector('.verdict-icon');
            if (newVeredicto) {
                var emoji = newVeredicto === 'resolvido' ? '✅' : '⏳';
                if (icon) {
                    icon.textContent = emoji;
                } else {
                    icon = document.createElement('span');
                    icon.className = 'verdict-icon';
                    icon.textContent = emoji;
                    var mondayLink = card.querySelector('.card-monday-link');
                    var titleEl = card.querySelector('.card-title');
                    if (mondayLink) mondayLink.after(icon);
                    else if (titleEl) titleEl.after(icon);
                }
            } else if (icon) {
                icon.remove();
            }
        }

        var checklistItem = btnEl.closest('.checklist-item');
        if (checklistItem) {
            checklistItem.classList.remove('resolved', 'pending');
            if (newVeredicto === 'resolvido') checklistItem.classList.add('resolved');
            else if (newVeredicto === 'pendente') checklistItem.classList.add('pending');
        }

        updateStats();
        updateHeader();
    }

    // ============ FINALIZAR ============
    function countUnmarked() {
        var r = getReuniao(currentDataKey);
        if (!r) return 0;
        var decisoes = getDecisoes(currentDataKey);
        var count = 0;
        if (r.secoes) r.secoes.forEach(function(s, sIdx) {
            if (s.cards) s.cards.forEach(function(c) {
                var key = c.id || c.nome;
                if (!decisoes[key] || !decisoes[key].veredicto) count++;
            });
            if (s.itens) s.itens.forEach(function(item, iIdx) {
                var key = 'checklist-' + sIdx + '-' + iIdx;
                if (!decisoes[key] || !decisoes[key].veredicto) count++;
            });
        });
        return count;
    }

    // ============ FINALIZAR — ROUTER (4.7 Etapa 1) ============
    window.showFinalizeModal = function() {
        // Router: sprint view → finalizeSprint, ata view → legacy
        if (currentView === 'sprint' && currentSprintKey) {
            startFinalizeSprint();
            return;
        }
        // Legacy ata flow
        var r = getReuniao(currentDataKey);
        if (!r || !canFinalize(currentDataKey)) return;
        var unmarked = countUnmarked();
        var filename = generateMdFilename(currentDataKey);
        var warn = unmarked > 0
            ? '<br><br>⚠️ <strong>' + unmarked + ' ite' + (unmarked > 1 ? 'ns' : 'm') + ' sem marcação</strong> (✅/⏳). Deseja finalizar mesmo assim?'
            : '';
        document.getElementById('finalizeModalText').innerHTML =
            'Ao finalizar, todos os campos serão travados e o arquivo <strong>' + filename + '</strong> será gerado em <strong>Atas Finalizadas/</strong>.' + warn;
        document.getElementById('finalizeModal').classList.add('visible');
    };

    // ============ FINALIZAR SPRINT — GATE DE SYNC (4.7 Etapa 2) ============
    var _finalizingSprint = false;

    async function startFinalizeSprint() {
        if (_finalizingSprint || !currentSprintKey) return;

        var config = window.api.configExists() ? window.api.getConfig() : null;
        if (!config || !config.token) {
            showSettings();
            return;
        }

        _finalizingSprint = true;
        var btnFin = document.getElementById('btnFinalizar');
        if (btnFin) {
            btnFin.disabled = true;
            btnFin.textContent = '🔄 Sincronizando...';
        }

        try {
            // Run sync to get latest state from Monday
            var result = await window.syncEngine.runSync(config.token, DATA);
            window.api.writeFile('DB/index.json', JSON.stringify(DATA, null, 2));

            // Run cascade too (consistent with normal sync)
            if (window.CascadeEngine && config.token) {
                await runCascadeAfterSync(config.token);
            }

            // Check for deltas
            var hasDeltas = false;
            if (result && result.deltas) {
                hasDeltas = (result.deltas.statusChanges && result.deltas.statusChanges.length > 0) ||
                            (result.deltas.diasChanges && result.deltas.diasChanges.length > 0) ||
                            (result.deltas.newCards && result.deltas.newCards.length > 0);
            }

            if (hasDeltas) {
                // Re-render with fresh data
                renderSidebar();
                renderSprintPanel(currentSprintKey);
                updateCriticalPathCounter();

                // Toast: mudanças detectadas
                showToast('⚠️ Mudanças detectadas no Monday. Revise o painel e tente novamente.', 'warning');
                return;
            }

            // No deltas → show confirmation modal (Etapa 3)
            showSprintFinalizeConfirmation();

        } catch (err) {
            console.error('Finalize sync error:', err);
            showToast('❌ Erro no sync: ' + err.message, 'error');
        } finally {
            _finalizingSprint = false;
            if (btnFin) {
                btnFin.disabled = false;
                btnFin.textContent = '✅ Finalizar Sprint';
            }
        }
    }

    // ============ TOAST HELPER ============
    function showToast(message, type) {
        var existing = document.getElementById('appToast');
        if (existing) existing.remove();

        var toast = document.createElement('div');
        toast.id = 'appToast';
        toast.style.cssText = 'position:fixed;bottom:24px;right:24px;padding:12px 20px;border-radius:8px;font-size:13px;z-index:10000;max-width:400px;' +
            'box-shadow:0 4px 12px rgba(0,0,0,0.3);transition:opacity 0.3s;';
        if (type === 'warning') {
            toast.style.background = '#2a2000';
            toast.style.color = '#ffcb00';
            toast.style.border = '1px solid #ffcb0040';
        } else if (type === 'error') {
            toast.style.background = '#2a0000';
            toast.style.color = '#ff6b6b';
            toast.style.border = '1px solid #ff6b6b40';
        } else {
            toast.style.background = '#002a00';
            toast.style.color = '#00c875';
            toast.style.border = '1px solid #00c87540';
        }
        toast.textContent = message;
        document.body.appendChild(toast);

        setTimeout(function() {
            toast.style.opacity = '0';
            setTimeout(function() { toast.remove(); }, 300);
        }, 4000);
    }

    // ============ FINALIZAR SPRINT — MODAL CONFIRMAÇÃO (4.7 Etapa 3) ============
    // ============ SPILLOVER: Resolve próximo sprint ============
    function getNextSprintForFinalize(sprintKey) {
        var SPRINT_MAP = window.mondayClient.SPRINT_MAP;
        var BACKLOG_ID = window.mondayClient.BACKLOG_SPRINT_ID;
        var currentId = null;

        Object.keys(SPRINT_MAP).forEach(function(id) {
            if (SPRINT_MAP[id] === sprintKey) currentId = parseInt(id);
        });

        if (currentId === null || currentId === BACKLOG_ID) return null;

        var nextId = currentId + 1;
        if (nextId >= BACKLOG_ID || !SPRINT_MAP[nextId]) {
            return { id: BACKLOG_ID, label: 'Backlog' };
        }
        return { id: nextId, label: SPRINT_MAP[nextId] };
    }

    function showSprintFinalizeConfirmation() {
        document.getElementById('finalizeModalTitle').textContent = 'Finalizar Sprint?';
        var decCount = window.decisionManager ? window.decisionManager.countForSprint(currentSprintKey) : 0;
        var decisions = window.decisionManager ? window.decisionManager.getDecisionsForSprint(currentSprintKey) : [];

        var html = '<strong>Finalizar Sprint ' + currentSprintKey + '?</strong><br><br>';

        if (decCount > 0) {
            html += '📋 <strong>' + decCount + '</strong> decisão(ões) pendente(s):<br>';
            html += '<div style="margin:8px 0;padding:8px;background:var(--bg-elevated,#1a1a2e);border-radius:6px;font-size:12px;max-height:150px;overflow-y:auto">';
            decisions.forEach(function(d) {
                var cardName = d.cardId; // Will be resolved below
                var cards = window.brutoParser ? window.brutoParser.getPreparacaoCards() : [];
                var card = cards.find(function(c) { return c.id === d.cardId; });
                if (card) cardName = card.nome;

                var actionDesc = '';
                if (d.action === 'move_sprint') actionDesc = '→ ' + (d.params.targetSprint || '?');
                else if (d.action === 'change_atribuido') actionDesc = '👤 ' + (d.params.targetPerson || '?');
                else if (d.action === 'to_backlog') actionDesc = '→ Backlog';

                var commentPreview = d.comment ? ' — <em>' + d.comment + '</em>' : '';
                html += '<div style="padding:2px 0">• ' + cardName + ' ' + actionDesc + commentPreview + '</div>';
            });
            html += '</div>';
        } else {
            html += '<div style="margin:8px 0;color:var(--text-muted);font-size:12px">Nenhuma decisão inline registrada.</div>';
        }

        // Preview spillover: cards não-Done que serão movidos
        var nextSprintTarget = getNextSprintForFinalize(currentSprintKey);
        var sprintDataPreview = null;
        if (window.brutoParser) {
            var bySprintPreview = window.brutoParser.getPreparacaoBySprint();
            if (bySprintPreview && bySprintPreview.sprints[currentSprintKey]) {
                sprintDataPreview = bySprintPreview.sprints[currentSprintKey];
            }
        }
        var notDonePreview = sprintDataPreview ? sprintDataPreview.cards.filter(function(c) { return c.status !== 'Done'; }) : [];

        if (notDonePreview.length > 0 && nextSprintTarget) {
            html += '<div style="margin:12px 0;padding:8px;background:rgba(253,171,61,0.1);border:1px solid rgba(253,171,61,0.3);border-radius:6px;font-size:12px">';
            html += '⚠️ <strong>' + notDonePreview.length + '</strong> card(s) não-Done serão movidos para <strong>' + nextSprintTarget.label + '</strong>:<br>';
            html += '<div style="margin-top:4px;max-height:100px;overflow-y:auto">';
            notDonePreview.forEach(function(c) {
                var statusClass = c.status === 'Stuck' ? 'color:#df2f4a' : c.status === 'Working on it' ? 'color:#fdab3d' : 'color:#579bfc';
                html += '<div style="padding:1px 0">• ' + c.nome + ' <span style="' + statusClass + ';font-size:11px">(' + (c.status || '?') + ')</span></div>';
            });
            html += '</div></div>';
        }

        html += '<div style="margin-top:12px;font-size:12px;color:var(--text-secondary)">';
        html += 'Ao finalizar:<br>';
        html += '✓ Decisões serão aplicadas no Monday<br>';
        html += '✓ Comentários de rastreabilidade serão postados<br>';
        html += '✓ Ata do sprint será salva em Atas Finalizadas/<br>';
        html += '✓ Baseline será resetada para o próximo sprint';
        if (notDonePreview.length > 0 && nextSprintTarget) {
            html += '<br>✓ Cards não-Done serão movidos para ' + nextSprintTarget.label;
        }
        html += '</div>';

        document.getElementById('finalizeModalText').innerHTML = html;

        // Rewire the confirm button to sprint flow
        var btnConfirm = document.querySelector('#finalizeModal .btn-primary');
        if (btnConfirm) {
            btnConfirm.onclick = function() { executeFinalizeSprint(); };
        }

        document.getElementById('finalizeModal').classList.add('visible');
    }

    // ============ FINALIZAR SPRINT — CORE EXECUTION (4.7 Etapa 4) ============
    async function executeFinalizeSprint() {
        if (!currentSprintKey || !window.decisionManager) return;

        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;

        // Close confirmation modal, show progress
        window.closeFinalizeModal();

        // Show progress in sync modal
        document.getElementById('syncModalTitle').textContent = '🏁 Finalizando Sprint';
        document.getElementById('syncModalBody').innerHTML =
            '<div style="text-align:center;padding:32px">' +
            '<div class="spinner"></div>' +
            '<p style="margin-top:12px;color:var(--text-muted)">Aplicando decisões no Monday...</p>' +
            '</div>';
        document.getElementById('syncModal').classList.add('visible');

        var report = {
            sprintKey: currentSprintKey,
            mutationsSuccess: 0,
            mutationsFailed: 0,
            updatesSuccess: 0,
            updatesFailed: 0,
            spilloverMoved: 0,
            spilloverFailed: 0,
            spilloverTarget: null,
            ataFile: null,
            baselineReset: false,
            errors: []
        };

        try {
            // 1. Build & execute mutations
            var decisions = window.decisionManager.getDecisionsForSprint(currentSprintKey);
            var cards = window.brutoParser ? window.brutoParser.getPreparacaoCards() : [];
            var cardMap = {};
            cards.forEach(function(c) { cardMap[c.id] = c; });

            if (decisions.length > 0 && token) {
                var mutations = window.decisionManager.buildMutations(currentSprintKey, cardMap);

                for (var i = 0; i < mutations.length; i++) {
                    try {
                        await window.mondayClient.mondayQuery(token, mutations[i].mutation, mutations[i].variables);
                        report.mutationsSuccess++;
                    } catch (err) {
                        report.mutationsFailed++;
                        report.errors.push('Mutation: ' + err.message);
                    }
                    if (i < mutations.length - 1) {
                        await new Promise(function(r) { setTimeout(r, 300); });
                    }
                }

                // 2. Post create_update comments for traceability
                document.getElementById('syncModalBody').innerHTML =
                    '<div style="text-align:center;padding:32px">' +
                    '<div class="spinner"></div>' +
                    '<p style="margin-top:12px;color:var(--text-muted)">Postando comentários de rastreabilidade...</p>' +
                    '</div>';

                var now = new Date().toLocaleDateString('pt-BR');
                for (var j = 0; j < decisions.length; j++) {
                    var dec = decisions[j];
                    var card = cardMap[dec.cardId];
                    var cardName = card ? card.nome : dec.cardId;
                    var commentBody = '';

                    if (dec.action === 'move_sprint') {
                        commentBody = '<p><strong>📋 Checkpoint Sprint:</strong> Sprint alterado de <em>' +
                            (dec.originalValue || '?') + '</em> para <em>' + (dec.params.targetSprint || '?') +
                            '</em>. Decisão tomada no Checkpoint em ' + now + '.</p>';
                    } else if (dec.action === 'change_atribuido') {
                        commentBody = '<p><strong>📋 Checkpoint Sprint:</strong> Atribuído alterado de <em>' +
                            (dec.originalValue || '?') + '</em> para <em>' + (dec.params.targetPerson || '?') +
                            '</em>. Decisão tomada no Checkpoint em ' + now + '.</p>';
                    } else if (dec.action === 'to_backlog') {
                        commentBody = '<p><strong>📋 Checkpoint Sprint:</strong> Removido do sprint <em>' +
                            (dec.originalValue || '?') + '</em> → Backlog. Decisão tomada no Checkpoint em ' + now + '.</p>';
                    }
                    // IMPL-D.1: Adicionar motivo da decisão
                    if (commentBody && dec.comment) {
                        commentBody += '<p><strong>Motivo:</strong> ' + dec.comment + '</p>';
                    }

                    if (commentBody && token) {
                        try {
                            var numericId = parseInt(dec.cardId);
                            if (!isNaN(numericId)) {
                                await window.mondayClient.mondayQuery(token,
                                    'mutation ($itemId: ID!, $body: String!) { create_update(item_id: $itemId, body: $body) { id } }',
                                    { itemId: String(numericId), body: commentBody }
                                );
                                report.updatesSuccess++;
                            }
                        } catch (err) {
                            report.updatesFailed++;
                            report.errors.push('Update ' + cardName + ': ' + err.message);
                        }
                        await new Promise(function(r) { setTimeout(r, 300); });
                    }
                }
            }

            // R3: Histórico de sprints por card
            document.getElementById('syncModalBody').innerHTML =
                '<div style="text-align:center;padding:32px">' +
                '<div class="spinner"></div>' +
                '<p style="margin-top:12px;color:var(--text-muted)">Calculando histórico por card (R3)...</p>' +
                '</div>';

            var sprintData = null;
            if (window.brutoParser) {
                var bySprint = window.brutoParser.getPreparacaoBySprint();
                if (bySprint && bySprint.sprints[currentSprintKey]) {
                    sprintData = bySprint.sprints[currentSprintKey];
                }
            }

            // R3.1: Calcular share proporcional por profissional
            var BD = window.BusinessDays;
            var SU = window.SprintUtils;
            var diasUteis = 5;
            if (BD && SU) {
                var parsedSp = SU.parseSprint(currentSprintKey);
                if (parsedSp) {
                    var du = BD.businessDaysBetween(parsedSp.from, parsedSp.to);
                    if (du > 0) diasUteis = du;
                }
            }

            var sprintCards = sprintData ? sprintData.cards : [];
            var profSomaEst = {};
            sprintCards.forEach(function(c) {
                var prof = c.atribuido || '?';
                if (!profSomaEst[prof]) profSomaEst[prof] = 0;
                profSomaEst[prof] += parseFloat(c.dias) || 0;
            });

            var r3Records = []; // { cardId, cardName, sprint, status, share, atribuido }
            sprintCards.forEach(function(c) {
                var prof = c.atribuido || '?';
                var se = profSomaEst[prof] || 1;
                var share = +((parseFloat(c.dias) || 0) / se * diasUteis).toFixed(2);
                r3Records.push({
                    cardId: c.id,
                    cardName: c.nome,
                    sprint: currentSprintKey,
                    status: c.status || '?',
                    share: share,
                    atribuido: prof
                });
            });

            // R3.2: Load + update card_history.json
            var cardHistory = {};
            try {
                if (window.api.fileExists('DB/card_history.json')) {
                    cardHistory = JSON.parse(window.api.readFile('DB/card_history.json'));
                }
            } catch (e) {
                console.warn('R3: erro ao ler card_history.json:', e);
            }

            r3Records.forEach(function(rec) {
                if (!cardHistory[rec.cardId]) cardHistory[rec.cardId] = [];
                cardHistory[rec.cardId].push({
                    sprint: rec.sprint,
                    status: rec.status,
                    share: rec.share
                });
            });

            try {
                window.api.writeFile('DB/card_history.json', JSON.stringify(cardHistory, null, 2));
            } catch (e) {
                report.errors.push('R3 card_history: ' + e.message);
            }

            // R3.3: Para cards Done — calcular diasReais/diasAtraso a partir do histórico completo
            var r3Mutations = [];
            var COLS = window.mondayClient ? window.mondayClient.COLUMNS : null;
            r3Records.forEach(function(rec) {
                if (rec.status.toLowerCase() !== 'done') return;
                var history = cardHistory[rec.cardId] || [];
                if (history.length === 0) return;

                var diasReais = 0;
                var diasAtraso = 0;
                history.forEach(function(h, idx) {
                    diasReais += h.share;
                    if (idx < history.length - 1) diasAtraso += h.share; // tudo exceto último
                });
                diasReais = +diasReais.toFixed(2);
                diasAtraso = +diasAtraso.toFixed(2);

                if (COLS && token) {
                    r3Mutations.push({
                        cardId: rec.cardId,
                        cardName: rec.cardName,
                        diasReais: diasReais,
                        diasAtraso: diasAtraso
                    });
                }
            });

            // R3.4: diasReais/diasAtraso não precisa de mutations aqui.
            // O post-finalize sync + cascade (passo 7) calcula e envia os mesmos valores.
            // Evita 429 (rate limit) por excesso de mutations na finalização.
            console.log('R3: ' + r3Mutations.length + ' cards Done com shares calculados. Cascade no post-sync atualizará Monday.');

            // 2.5. SPILLOVER: Mover cards não-Done para próximo sprint
            var spilloverTarget = getNextSprintForFinalize(currentSprintKey);
            var notDoneCards = sprintCards.filter(function(c) { return c.status && c.status.toLowerCase() !== 'done'; });

            if (notDoneCards.length > 0 && spilloverTarget && token) {
                report.spilloverTarget = spilloverTarget.label;

                document.getElementById('syncModalBody').innerHTML =
                    '<div style="text-align:center;padding:32px">' +
                    '<div class="spinner"></div>' +
                    '<p style="margin-top:12px;color:var(--text-muted)">Movendo ' + notDoneCards.length + ' card(s) para ' + spilloverTarget.label + '...</p>' +
                    '</div>';

                for (var sp = 0; sp < notDoneCards.length; sp++) {
                    try {
                        await window.mondayClient.mondayQuery(token,
                            'mutation ($itemId: ID!, $boardId: ID!, $colId: String!, $val: JSON!) { change_column_value(item_id: $itemId, board_id: $boardId, column_id: $colId, value: $val) { id } }',
                            {
                                itemId: String(notDoneCards[sp].id),
                                boardId: String(window.mondayClient.BOARD_ID),
                                colId: window.mondayClient.COLUMNS.sprint,
                                val: JSON.stringify({ ids: [spilloverTarget.id] })
                            }
                        );
                        report.spilloverMoved++;
                    } catch (spErr) {
                        report.spilloverFailed++;
                        report.errors.push('Spillover ' + notDoneCards[sp].nome + ': ' + spErr.message);
                    }
                    if (sp < notDoneCards.length - 1) {
                        await new Promise(function(r) { setTimeout(r, 300); });
                    }
                }

                console.log('Spillover: ' + report.spilloverMoved + '/' + notDoneCards.length + ' cards movidos para ' + spilloverTarget.label);
            }

            // 3. Generate Sprint Ata MD
            var ataMd = generateSprintAtaMd(currentSprintKey, sprintData, decisions, cardMap, report, cardHistory);
            // R2: Nome da ata usa range de datas do sprint
            var parsedR2 = window.SprintUtils ? window.SprintUtils.parseSprint(currentSprintKey) : null;
            var ataFilename;
            if (parsedR2) {
                var range = currentSprintKey.replace(/^S\d+\s*/i, '').replace(/\//g, '');
                var year = parsedR2.from.substring(0, 4);
                ataFilename = 'Sprint_' + parsedR2.id + '_' + range + year + '.md';
            } else {
                // Fallback: formato legado com data de hoje
                var parsedSprint = currentSprintKey.split(' ')[0];
                var dateStr = new Date().toLocaleDateString('pt-BR').replace(/\//g, '-');
                ataFilename = 'Sprint_' + parsedSprint + '_' + dateStr + '.md';
            }

            try {
                window.api.writeFile('Atas Finalizadas/' + ataFilename, ataMd);
                report.ataFile = ataFilename;
            } catch (err) {
                report.errors.push('Ata: ' + err.message);
            }

            // 4. Reset baseline
            var sprintId = parsedR2 ? parsedR2.id : currentSprintKey.split(' ')[0];
            if (window.syncEngine && window.syncEngine.resetBaseline) {
                var resetResult = window.syncEngine.resetBaseline(sprintId);
                report.baselineReset = resetResult && resetResult.success;
            }

            // 5. Clear decisions
            window.decisionManager.clearSprint(currentSprintKey);

            // 6. Audit log
            try {
                if (window.audit) {
                    var auditMsg = 'Sprint ' + currentSprintKey + ' finalizado: ' +
                        report.mutationsSuccess + ' mutations, ' +
                        report.updatesSuccess + ' updates, ata: ' + (report.ataFile || 'N/A');
                    var keys = getReunioesKeys();
                    var latestKey = keys.length > 0 ? keys[keys.length - 1] : 'sprint-finalize';
                    window.audit.appendEvent(latestKey, 'sprint-finalize', auditMsg, report);
                }
            } catch (e) {
                console.warn('Sprint finalize audit failed:', e);
            }

        } catch (err) {
            console.error('executeFinalizeSprint error:', err);
            report.errors.push('Fatal: ' + err.message);
        }

        // 7. Post-finalize sync (atualiza dados locais após mutations no Monday)
        try {
            document.getElementById('syncModalBody').innerHTML =
                '<div style="text-align:center;padding:32px">' +
                '<div class="spinner"></div>' +
                '<p style="margin-top:12px;color:var(--text-muted)">Sincronizando dados atualizados...</p>' +
                '</div>';
            await window.syncEngine.runSync(config.token, DATA);
            window.api.writeFile('DB/index.json', JSON.stringify(DATA, null, 2));
            if (window.CascadeEngine && token) {
                await runCascadeAfterSync(token);
            }
        } catch (syncErr) {
            console.warn('Post-finalize sync failed:', syncErr);
            report.errors.push('Post-sync: ' + syncErr.message);
        }

        // 8. Render results
        renderFinalizeResults(report);

        // 9. Refresh UI — Fix D: navegar para próximo sprint ativo após finalizar
        renderSidebar();
        selectMostRecent(); // usa Fix A: pula Backlog, acha sprint da semana atual
        updateCriticalPathCounter();
    }

    function renderFinalizeResults(report) {
        document.getElementById('syncModalTitle').textContent = '🏁 Sprint Finalizado';

        var html = '';
        html += '<div class="sync-line success">✅ Sprint <strong>' + report.sprintKey + '</strong> finalizado</div>';

        if (report.mutationsSuccess > 0 || report.mutationsFailed > 0) {
            html += '<div class="sync-line ' + (report.mutationsFailed > 0 ? 'warning' : 'success') + '">';
            html += '📤 ' + report.mutationsSuccess + ' decisão(ões) aplicada(s) no Monday';
            if (report.mutationsFailed > 0) html += ' (' + report.mutationsFailed + ' falha(s))';
            html += '</div>';
        }

        if (report.updatesSuccess > 0 || report.updatesFailed > 0) {
            html += '<div class="sync-line ' + (report.updatesFailed > 0 ? 'warning' : 'info') + '">';
            html += '💬 ' + report.updatesSuccess + ' comentário(s) de rastreabilidade postado(s)';
            if (report.updatesFailed > 0) html += ' (' + report.updatesFailed + ' falha(s))';
            html += '</div>';
        }

        if (report.ataFile) {
            html += '<div class="sync-line success">📄 Ata salva: <strong>' + report.ataFile + '</strong></div>';
        }

        if (report.baselineReset) {
            html += '<div class="sync-line success">🔄 Baseline resetada — próximo sync parte do zero</div>';
        }

        if (report.spilloverMoved > 0 || report.spilloverFailed > 0) {
            html += '<div class="sync-line ' + (report.spilloverFailed > 0 ? 'warning' : 'info') + '">';
            html += '➡️ ' + report.spilloverMoved + ' card(s) não-Done movido(s) para <strong>' + (report.spilloverTarget || '?') + '</strong>';
            if (report.spilloverFailed > 0) html += ' (' + report.spilloverFailed + ' falha(s))';
            html += '</div>';
        }

        if (report.errors.length > 0) {
            html += '<div style="margin-top:8px">';
            report.errors.forEach(function(e) {
                html += '<div class="sync-line error" style="font-size:11px">❌ ' + e + '</div>';
            });
            html += '</div>';
        }

        document.getElementById('syncModalBody').innerHTML = html;
    }

    // ============ FINALIZAR SPRINT — ATA MD (4.7 Etapa 5) ============
    function generateSprintAtaMd(sprintKey, sprintData, decisions, cardMap, report, cardHistory) {
        var now = new Date();
        var md = '# 📋 Ata Sprint — ' + sprintKey + '\n\n';
        md += '**Board:** É1 — Preparação\n';
        md += '**Finalizado em:** ' + now.toLocaleString('pt-BR') + '\n';

        if (sprintData) {
            var m = sprintData.metrics;
            md += '**Cards no sprint:** ' + m.total + ' (' + m.done + ' Done, ' + m.working + ' Working, ' + m.stuck + ' Stuck, ' + m.aguardando + ' Aguardando)\n';
            md += '**Dias estimados:** ' + m.diasEstimados + 'd | **Dias Done:** ' + m.diasDone + 'd\n';
        }

        md += '\n---\n\n';

        // Decisões aplicadas
        if (decisions.length > 0) {
            md += '## Decisões Aplicadas (' + decisions.length + ')\n\n';
            decisions.forEach(function(dec) {
                var card = cardMap[dec.cardId];
                var cardName = card ? card.nome : dec.cardId;
                var actionDesc = '';

                if (dec.action === 'move_sprint') {
                    actionDesc = 'Mover para ' + (dec.params.targetSprint || '?');
                } else if (dec.action === 'change_atribuido') {
                    actionDesc = 'Atribuir a ' + (dec.params.targetPerson || '?');
                } else if (dec.action === 'to_backlog') {
                    actionDesc = 'Enviar para Backlog';
                }

                md += '### ' + cardName + ' → ' + actionDesc + '\n';
                md += '- **Original:** ' + (dec.originalValue || '—') + '\n';
                if (dec.comment) {
                    md += '- **Motivo:** ' + dec.comment + '\n';
                }
                md += '- **Monday:** ' + (report.mutationsSuccess > 0 ? '✅ Atualizado' : '❌ Não aplicado') + '\n\n';
            });
            md += '---\n\n';
        } else {
            md += '## Decisões\n\nNenhuma decisão inline registrada neste sprint.\n\n---\n\n';
        }

        // Cards por status
        if (sprintData) {
            var statusGroups = { 'Done': [], 'Working on it': [], 'Stuck': [], 'Aguardando': [], 'Outro': [] };
            sprintData.cards.forEach(function(c) {
                var s = c.status || 'Outro';
                if (statusGroups[s]) statusGroups[s].push(c);
                else statusGroups['Outro'].push(c);
            });

            var statusIcons = { 'Done': '✅', 'Working on it': '🔵', 'Stuck': '🔴', 'Aguardando': '🟡', 'Outro': '⚪' };

            Object.keys(statusGroups).forEach(function(status) {
                var grp = statusGroups[status];
                if (grp.length === 0) return;

                md += '## ' + (statusIcons[status] || '') + ' ' + status + ' (' + grp.length + ')\n\n';
                md += '| Card | Dias Est. | Atribuído | Cronograma |\n';
                md += '|------|:---------:|-----------|------------|\n';
                grp.forEach(function(c) {
                    md += '| ' + c.nome + ' | ' + (c.dias != null ? c.dias + 'd' : '—') + ' | ' + (c.atribuido || '—') + ' | ' + (c.cronograma || '—') + ' |\n';
                });
                md += '\n';
            });
        }

        // R3: Seção Histórico por Card (spillover)
        if (cardHistory && sprintData) {
            var spilloverCards = [];
            var firstSprintCards = [];
            sprintData.cards.forEach(function(c) {
                var hist = cardHistory[c.id];
                if (!hist || hist.length === 0) return;
                if (hist.length > 1) {
                    spilloverCards.push({ card: c, history: hist });
                } else {
                    firstSprintCards.push({ card: c, history: hist });
                }
            });

            if (spilloverCards.length > 0) {
                md += '## 🔄 Cards com Spillover (' + spilloverCards.length + ')\n\n';
                md += '| Card | Sprints | Dias Reais | Atraso |\n';
                md += '|------|:-------:|:----------:|:------:|\n';
                spilloverCards.forEach(function(sc) {
                    var dr = 0, da = 0;
                    var sprints = [];
                    sc.history.forEach(function(h, idx) {
                        dr += h.share;
                        if (idx < sc.history.length - 1) da += h.share;
                        sprints.push(h.sprint.split(' ')[0]);
                    });
                    md += '| ' + sc.card.nome + ' | ' + sprints.join(' → ') + ' | ' + dr.toFixed(2) + 'd | ' + da.toFixed(2) + 'd |\n';
                });
                md += '\n';
            }

            md += '## 📊 Shares por Card (R3)\n\n';
            md += '| Card | Atribuído | Status | Share (' + sprintKey.split(' ')[0] + ') |\n';
            md += '|------|----------|--------|:-------:|\n';
            sprintData.cards.forEach(function(c) {
                var hist = cardHistory[c.id];
                var lastEntry = hist ? hist[hist.length - 1] : null;
                var share = lastEntry ? lastEntry.share : '—';
                md += '| ' + c.nome + ' | ' + (c.atribuido || '—') + ' | ' + (c.status || '—') + ' | ' + share + 'd |\n';
            });
            md += '\n';
        }

        md += '---\n\n';
        md += '*Ata gerada automaticamente pelo Checkpoint App — ' + now.toLocaleString('pt-BR') + '*\n';

        return md;
    }

    window.closeFinalizeModal = function() {
        document.getElementById('finalizeModal').classList.remove('visible');
        // Restore legacy title and button handler
        document.getElementById('finalizeModalTitle').textContent = 'Finalizar Ata?';
        var btnConfirm = document.querySelector('#finalizeModal .btn-primary');
        if (btnConfirm) {
            btnConfirm.onclick = function() { window.finalize(); };
        }
    };

    window.finalize = function() {
        var r = getReuniao(currentDataKey);
        if (!r) return;

        var md = generateAtaMd(r);
        var filename = generateMdFilename(currentDataKey);

        try {
            window.api.writeFile('Atas Finalizadas/' + filename, md);
        } catch(e) {
            console.error('Erro ao salvar ata:', e);
            alert('Erro ao salvar ata: ' + e.message);
            return;
        }

        r.status = 'finalizada';
        r.ata = filename;
        saveData();

        try {
            if (window.audit) {
                window.audit.logFinalizacao(currentDataKey, DATA);
            }
        } catch (e) {
            console.warn('Audit finalizacao failed:', e);
        }

        closeFinalizeModal();
        renderSidebar();
        renderReuniao();
        updateHeader();
        updateStats();

        showSuccessModal(filename);
    };

    function generateMdFilename(dataKey) {
        var parts = dataKey.split('-');
        if (parts.length === 3) return parts[2] + '-' + parts[1] + ' - Ata.md';
        return dataKey + ' - Ata.md';
    }

    function generateAtaMd(reuniao) {
        var teamMap = {};
        DATA.team.forEach(function(t) { teamMap[t.id] = t.nome + ' — ' + t.cargo; });
        var decisoes = reuniao.decisoes || {};

        var md = '# 📋 Ata — Reunião ' + (reuniao.dataDisplay || currentDataKey) + '\n\n';
        md += '**Board:** É1 — Preparação\n';
        md += '**Status:** Finalizada\n';
        md += '**Gerada em:** ' + new Date().toLocaleString('pt-BR') + '\n\n---\n\n';

        if (reuniao.secoes) {
            reuniao.secoes.forEach(function(secao, sIdx) {
                md += '## ' + secao.titulo + '\n\n';
                if (secao.descricao) md += secao.descricao + '\n\n';

                if (secao.cards) {
                    secao.cards.forEach(function(card) {
                        var cKey = card.id || card.nome;
                        var cDec = decisoes[cKey] || {};
                        var veredictoTag = cDec.veredicto === 'resolvido' ? ' [✅ RESOLVIDO]' : cDec.veredicto === 'pendente' ? ' [⏳ PENDENTE]' : '';
                        md += '### ' + card.nome + veredictoTag + '\n\n';
                        md += '| Campo | Valor |\n|-------|-------|\n';
                        md += '| Status | ' + (card.status || '—') + ' |\n';
                        md += '| Dias | ' + (card.dias !== null && card.dias !== undefined ? card.dias + 'd' : '—') + ' |\n';
                        md += '| Responsável Monday | ' + (card.responsavel_monday || '—') + ' |\n';
                        if (card.dependencia) md += '| Dependência | ' + card.dependencia + ' |\n';
                        if (card.cronograma) md += '| Cronograma | ' + card.cronograma + ' |\n';
                        if (card.ref_spec) md += '| Ref. Spec | ' + card.ref_spec + ' |\n';
                        md += '\n';

                        var decisao = cDec.decisao || '';
                        var prazo = cDec.prazo || '';
                        var resp = cDec.responsavel ? (teamMap[cDec.responsavel] || cDec.responsavel) : '';

                        if (decisao || prazo || resp) {
                            md += '**Decisão:** ' + (decisao || '—') + '\n\n';
                            if (prazo) md += '**Prazo:** ' + prazo + '\n\n';
                            if (resp) md += '**Responsável:** ' + resp + '\n\n';
                        } else {
                            md += '*Sem decisão registrada*\n\n';
                        }
                        md += '---\n\n';
                    });
                }

                if (secao.itens) {
                    secao.itens.forEach(function(item, iIdx) {
                        var itemKey = 'checklist-' + sIdx + '-' + iIdx;
                        var itemDec = decisoes[itemKey] || {};
                        var tag = itemDec.veredicto === 'resolvido' ? '✅' : itemDec.veredicto === 'pendente' ? '⏳' : '•';
                        md += '- ' + tag + ' ' + item + '\n';
                    });
                    md += '\n---\n\n';
                }
            });
        }

        md += '\n*Ata gerada automaticamente pelo Checkpoint App.*\n';
        return md;
    }

    function showSuccessModal(filename) {
        var modal = document.getElementById('successModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'successModal';
            modal.className = 'modal-overlay';
            modal.innerHTML =
                '<div class="modal" style="max-width:480px">' +
                    '<h3>✅ Ata Finalizada</h3>' +
                    '<p id="successModalText"></p>' +
                    '<div style="text-align:right">' +
                        '<button class="btn btn-primary" onclick="document.getElementById(\'successModal\').classList.remove(\'visible\')">OK</button>' +
                    '</div>' +
                '</div>';
            document.body.appendChild(modal);
        }
        document.getElementById('successModalText').innerHTML =
            'Arquivo <strong>' + filename + '</strong> salvo em <strong>Atas Finalizadas/</strong>.<br>' +
            '<small style="color:var(--text-muted)">A ata está travada (read-only) e disponível no histórico.</small>';
        modal.classList.add('visible');
    }

    // ============ SIDEBAR TOGGLE ============
    window.toggleSidebar = function() {
        document.getElementById('sidebar').classList.toggle('open');
    };

    // ============ IPC LISTENERS ============
    if (window.api.onOpenSettings) {
        window.api.onOpenSettings(function() {
            console.log('Settings requested');
        });
    }

    if (window.api.onGetDataPathForShell) {
        window.api.onGetDataPathForShell(function() {
            var dp = window.api.getDataPath();
            if (dp) window.api.openInExplorer(dp);
        });
    }

    // ============ SETTINGS & TOKEN ============
    function updateMondayStatus() {
        var el = document.getElementById('mondayStatus');
        var btnSync = document.getElementById('btnSync');
        var config = window.api.configExists() ? window.api.getConfig() : null;
        if (config && config.token) {
            el.className = 'connection-status';
            el.innerHTML = '🟢 Monday';
            el.title = 'Monday conectado — clique para configurações';
            btnSync.style.display = '';
        } else {
            el.className = 'connection-status disconnected';
            el.innerHTML = '🔴 Monday';
            el.title = 'Token não configurado — clique para configurar';
            btnSync.style.display = 'none';
        }
    }

    function showSettings() {
        var config = window.api.configExists() ? window.api.getConfig() : null;
        document.getElementById('settingsToken').value = (config && config.token) || '';
        document.getElementById('settingsResult').textContent = '';
        document.getElementById('btnSaveSettings').disabled = true;
        document.getElementById('settingsModal').classList.add('visible');
    }

    function closeSettings() {
        document.getElementById('settingsModal').classList.remove('visible');
    }

    async function testMondayToken() {
        var token = document.getElementById('settingsToken').value.trim();
        var resultEl = document.getElementById('settingsResult');
        var btnSave = document.getElementById('btnSaveSettings');
        var btnTest = document.getElementById('btnTestToken');

        if (!token) {
            resultEl.innerHTML = '<span style="color:var(--accent-red)">Cole o token primeiro.</span>';
            btnSave.disabled = true;
            return;
        }

        btnTest.disabled = true;
        btnTest.textContent = 'Testando...';
        resultEl.innerHTML = '<span style="color:var(--text-muted)">Conectando ao Monday...</span>';

        var result = await window.mondayClient.testToken(token);

        btnTest.disabled = false;
        btnTest.textContent = 'Testar Token';

        if (result.valid) {
            resultEl.innerHTML = '<span style="color:var(--accent-green)">✅ Conectado como <strong>' + result.name + '</strong></span>';
            btnSave.disabled = false;
        } else {
            resultEl.innerHTML = '<span style="color:var(--accent-red)">❌ Token inválido: ' + result.error + '</span>';
            btnSave.disabled = true;
        }
    }

    function saveSettings() {
        var token = document.getElementById('settingsToken').value.trim();
        var config = window.api.configExists() ? window.api.getConfig() : {};
        if (!config) config = {};
        config.token = token;
        config.boardId = window.mondayClient.BOARD_ID;
        window.api.saveConfig(config);
        updateMondayStatus();
        closeSettings();
    }

    updateMondayStatus();

    // ============ SYNC UI ============
    var _syncing = false;

    function showSyncModal() {
        document.getElementById('syncModalTitle').textContent = '🔄 Sync Monday';
        document.getElementById('syncModalBody').innerHTML =
            '<div style="text-align:center;padding:32px">' +
            '<div class="spinner"></div>' +
            '<p style="margin-top:12px;color:var(--text-muted)">Lendo board do Monday...</p>' +
            '</div>';
        document.getElementById('syncModal').classList.add('visible');
    }

    function closeSyncModal() {
        document.getElementById('syncModal').classList.remove('visible');
    }

    function renderSyncResults(result, cascadeReport) {
        var title = result.success ? '✅ Sync Concluído' : '❌ Erro no Sync';
        document.getElementById('syncModalTitle').textContent = title;

        var html = '';
        if (result.success) {
            result.summary.forEach(function(line) {
                html += '<div class="sync-line ' + line.type + '">' + line.text + '</div>';
            });

            if (cascadeReport) {
                html += '<div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border)">';
                html += '<div style="font-weight:600;margin-bottom:8px">🔗 Cascata Universal</div>';

                if (cascadeReport.ran === false) {
                    html += '<div class="sync-line error">❌ Erro: ' + (cascadeReport.error || 'desconhecido') + '</div>';
                } else if (cascadeReport.changes === 0 && cascadeReport.doneDetected === 0) {
                    html += '<div class="sync-line info">✔️ Cronograma em dia — sem ajustes necessários</div>';
                } else {
                    if (cascadeReport.changes > 0) {
                        html += '<div class="sync-line change">📅 ' + cascadeReport.changes + ' timeline(s) recalculada(s)</div>';
                    }
                    if (cascadeReport.doneDetected > 0) {
                        html += '<div class="sync-line success">✅ ' + cascadeReport.doneDetected + ' card(s) Done detectado(s) → métricas preenchidas</div>';
                    }
                    html += '<div class="sync-line ' + (cascadeReport.failed > 0 ? 'warning' : 'success') + '">';
                    html += '📤 ' + cascadeReport.applied + ' mutações aplicadas no Monday';
                    if (cascadeReport.failed > 0) {
                        html += ' (' + cascadeReport.failed + ' falha(s))';
                    }
                    html += '</div>';

                    if (cascadeReport.details && cascadeReport.details.length > 0) {
                        html += '<div style="margin-top:8px;font-size:11px;color:var(--text-muted);max-height:120px;overflow-y:auto">';
                        cascadeReport.details.forEach(function(ch) {
                            html += '<div style="padding:2px 0">' +
                                ch.cardName + ': ' +
                                (ch.oldFrom || '?') + '→' + ch.newFrom +
                                ' | ' + (ch.oldTo || '?') + '→' + ch.newTo +
                                ' <span style="opacity:0.6">(' + ch.person + ')</span>' +
                            '</div>';
                        });
                        if (cascadeReport.changes > 10) {
                            html += '<div style="padding:2px 0;font-style:italic">... +' + (cascadeReport.changes - 10) + ' mais</div>';
                        }
                        html += '</div>';
                    }
                }

                if (cascadeReport.warnings && cascadeReport.warnings.length > 0) {
                    html += '<div style="margin-top:6px">';
                    cascadeReport.warnings.slice(0, 5).forEach(function(w) {
                        html += '<div class="sync-line warning" style="font-size:11px">⚠️ ' + w + '</div>';
                    });
                    if (cascadeReport.warnings.length > 5) {
                        html += '<div class="sync-line warning" style="font-size:11px">... +' + (cascadeReport.warnings.length - 5) + ' mais avisos</div>';
                    }
                    html += '</div>';
                }

                if (cascadeReport.errors && cascadeReport.errors.length > 0) {
                    html += '<div style="margin-top:6px">';
                    cascadeReport.errors.slice(0, 3).forEach(function(e) {
                        html += '<div class="sync-line error" style="font-size:11px">❌ ' + e + '</div>';
                    });
                    html += '</div>';
                }

                html += '</div>';
            }

            html += '<div style="margin-top:16px;padding-top:12px;border-top:1px solid var(--border);font-size:12px;color:var(--text-muted)">';
            html += result.sectionsCount + ' seções | ' + result.cardsInPauta + ' cards na pauta';
            if (result.isFirstSync) html += ' | <strong>Primeiro sync — snapshot base criado</strong>';
            html += '</div>';
        } else {
            html = '<div class="sync-line error">❌ ' + (result.error || 'Erro desconhecido') + '</div>';
        }

        document.getElementById('syncModalBody').innerHTML = html;
    }

    async function startSync() {
        if (_syncing) return;

        var config = window.api.configExists() ? window.api.getConfig() : null;
        if (!config || !config.token) {
            showSettings();
            return;
        }

        _syncing = true;
        var btnSync = document.getElementById('btnSync');
        btnSync.classList.add('btn-syncing');
        btnSync.disabled = true;

        showSyncModal();

        try {
            var result = await window.syncEngine.runSync(config.token, DATA);

            window.api.writeFile('DB/index.json', JSON.stringify(DATA, null, 2));

            var cascadeReport = null;
            if (window.CascadeEngine && config.token) {
                document.getElementById('syncModalBody').innerHTML =
                    '<div style="text-align:center;padding:32px">' +
                    '<div class="spinner"></div>' +
                    '<p style="margin-top:12px;color:var(--text-muted)">🔗 Recalculando cascata...</p>' +
                    '</div>';
                cascadeReport = await runCascadeAfterSync(config.token);
            }

            renderSyncResults(result, cascadeReport);

            renderSidebar();
            selectMostRecent();
            updateCriticalPathCounter();

        } catch (err) {
            console.error('Sync error:', err);
            renderSyncResults({ success: false, error: err.message });
        } finally {
            _syncing = false;
            btnSync.classList.remove('btn-syncing');
            btnSync.disabled = false;
        }
    }

    // ============ CASCADE AFTER SYNC (universal, automática) ============
    async function runCascadeAfterSync(token) {
        try {
            var snapshot = null;
            if (window.api.fileExists('DB/last_sync.json')) {
                snapshot = JSON.parse(window.api.readFile('DB/last_sync.json'));
            }
            if (!snapshot || !snapshot.cards || snapshot.cards.length === 0) {
                return null;
            }

            var result = window.CascadeEngine.universalRecalc(snapshot.cards);

            var totalChanges = result.changes.length;
            var totalDoneMetrics = result.doneMetrics.length;

            if (totalChanges === 0 && totalDoneMetrics === 0) {
                return {
                    ran: true,
                    changes: 0,
                    doneDetected: 0,
                    warnings: result.warnings,
                    applied: 0,
                    failed: 0,
                    errors: []
                };
            }

            var mutations = window.CascadeEngine.buildMutationsV2(result);
            var execResult = await window.CascadeEngine.executeMutations(token, mutations);

            var cardMap = {};
            snapshot.cards.forEach(function(c) { cardMap[c.id] = c; });

            result.changes.forEach(function(ch) {
                var card = cardMap[ch.cardId];
                if (card) {
                    card.cronogramaRaw = { from: ch.newFrom, to: ch.newTo };
                    var parts = ch.newFrom.split('-');
                    var toP = ch.newTo.split('-');
                    card.cronograma = parts[2] + '/' + parts[1] + ' - ' + toP[2] + '/' + toP[1];
                }
            });

            result.doneMetrics.forEach(function(dm) {
                var card = cardMap[dm.cardId];
                if (card) {
                    card.conclusaoReal = dm.conclusaoReal;
                    card.diasReais = dm.diasReais;
                    card.diasAtraso = dm.diasAtraso;
                }
            });

            window.api.writeFile('DB/last_sync.json', JSON.stringify(snapshot, null, 2));

            // Fix #31: após cascade mutar o Monday, atualizar bruto_last.json
            // sem isso o app exibe dados stale até o próximo sync manual.
            if (execResult.success > 0) {
                try {
                    await window.syncEngine.runBrutoSync(token);
                } catch (brutoErr) {
                    console.warn('Post-cascade bruto refresh failed:', brutoErr);
                }
            }

            try {
                if (window.audit) {
                    var auditMsg = 'Cascata: ' + totalChanges + ' timelines, ' + totalDoneMetrics + ' Done detectados, ' +
                        execResult.success + '/' + mutations.length + ' mutations aplicadas';
                    var keys = getReunioesKeys();
                    var latestKey = keys.length > 0 ? keys[keys.length - 1] : null;
                    if (latestKey) {
                        window.audit.appendEvent(latestKey, 'cascade', auditMsg, {
                            changes: totalChanges,
                            doneDetected: totalDoneMetrics,
                            mutationsSuccess: execResult.success,
                            mutationsFailed: execResult.failed
                        });
                    }
                }
            } catch (e) {
                console.warn('Cascade audit failed:', e);
            }

            return {
                ran: true,
                changes: totalChanges,
                doneDetected: totalDoneMetrics,
                warnings: result.warnings,
                applied: execResult.success,
                failed: execResult.failed,
                errors: execResult.errors,
                details: result.changes.slice(0, 10)
            };

        } catch (err) {
            console.error('Cascade after sync error:', err);
            return {
                ran: false,
                error: err.message,
                changes: 0,
                doneDetected: 0,
                warnings: [],
                applied: 0,
                failed: 0,
                errors: [err.message]
            };
        }
    }

    // ============ EXPORT PDF (8.4) ============
    async function exportPdf() {
        if (!currentDataKey) return;
        var r = getReuniao(currentDataKey);
        if (!r || r.status !== 'finalizada') {
            alert('Apenas atas finalizadas podem ser exportadas.');
            return;
        }

        var btnPdf = document.getElementById('btnExportPdf');
        btnPdf.disabled = true;
        btnPdf.textContent = '⏳ Gerando PDF...';

        try {
            var html = window.pdfGenerator.buildPdfHtml(r, DATA);
            var dateStr = currentDataKey.substring(8, 10) + '-' + currentDataKey.substring(5, 7);
            var filename = 'Atas Finalizadas/' + dateStr + ' - Ata.pdf';

            var result = await window.api.generatePdf(html, filename);

            if (result.success) {
                alert('\u2705 PDF salvo em:\n' + result.path);
            } else {
                alert('\u274c Erro ao gerar PDF: ' + (result.error || 'desconhecido'));
            }
        } catch (e) {
            console.error('Export PDF error:', e);
            alert('\u274c Erro ao gerar PDF: ' + e.message);
        } finally {
            btnPdf.disabled = false;
            btnPdf.textContent = '\ud83d\udcc4 Exportar PDF';
        }
    }

    // ============ COMMIT UI (8.7) ============
    var _currentCommittable = null;
    var _currentCascadeResult = null;

    function showCommitModal() {
        if (!currentDataKey || !window.commitEngine) return;
        var r = getReuniao(currentDataKey);
        if (!r) return;

        _currentCommittable = window.commitEngine.scanCommittable(r);
        _currentCascadeResult = null;

        var html = window.commitEngine.buildPreviewHtml(_currentCommittable, null);

        if (_currentCommittable.length > 0 && window.CascadeEngine) {
            var config = window.api.configExists() ? window.api.getConfig() : null;
            if (config && config.token) {
                html += '<div id="cascadeSection" style="margin-top:16px;border-top:1px solid var(--border);padding-top:12px">';
                html += '<button class="btn" id="btnCalcCascade" onclick="window._app.calculateCascade()" style="width:100%">';
                html += '\ud83d\udd17 Calcular Cascata de Depend\u00eancias</button>';
                html += '</div>';
            }
        }

        document.getElementById('commitModalBody').innerHTML = html;
        document.getElementById('btnExecuteCommit').disabled = _currentCommittable.length === 0;
        document.getElementById('commitModal').classList.add('visible');
    }

    async function calculateCascade() {
        if (!_currentCommittable || !window.CascadeEngine) return;
        var config = window.api.configExists() ? window.api.getConfig() : null;
        if (!config || !config.token) return;

        var section = document.getElementById('cascadeSection');
        if (section) {
            section.innerHTML = '<div style="text-align:center;padding:12px;color:var(--text-muted);font-size:12px">' +
                '<div class="spinner" style="width:16px;height:16px;display:inline-block;margin-right:8px;vertical-align:middle"></div>' +
                'Calculando cascata...</div>';
        }

        try {
            var cascadePromise = window.commitEngine.prepareCascade(config.token, _currentCommittable);
            var timeoutPromise = new Promise(function(_, reject) {
                setTimeout(function() { reject(new Error('Timeout: cascata demorou mais de 15s')); }, 15000);
            });
            _currentCascadeResult = await Promise.race([cascadePromise, timeoutPromise]);
        } catch (err) {
            console.error('Cascade error:', err);
            _currentCascadeResult = { error: err.message, agendaResults: [], downstreamChanges: [], metrics: {}, warnings: [err.message] };
        }

        if (document.getElementById('commitModal').classList.contains('visible')) {
            document.getElementById('commitModalBody').innerHTML =
                window.commitEngine.buildPreviewHtml(_currentCommittable, _currentCascadeResult);
        }
    }

    function closeCommitModal() {
        _currentCommittable = null;
        _currentCascadeResult = null;
        document.getElementById('commitModal').classList.remove('visible');
    }

    document.addEventListener('keydown', function(e) {
        if (e.key === 'Escape') {
            if (document.getElementById('commitModal').classList.contains('visible')) closeCommitModal();
            else if (document.getElementById('syncModal').classList.contains('visible')) closeSyncModal();
            else if (document.getElementById('auditModal').classList.contains('visible')) closeAuditModal();
            else if (document.getElementById('settingsModal').classList.contains('visible')) closeSettings();
            else if (document.getElementById('restoreModal').classList.contains('visible')) closeRestoreModal();
            else if (document.getElementById('finalizeModal').classList.contains('visible')) window.closeFinalizeModal();
        }
    });

    async function executeCommit() {
        if (!_currentCommittable || _currentCommittable.length === 0) return;
        var r = getReuniao(currentDataKey);
        if (!r) return;

        var config = window.api.configExists() ? window.api.getConfig() : null;
        var token = config ? config.token : null;
        var isLive = !!token;

        var btnExec = document.getElementById('btnExecuteCommit');
        btnExec.disabled = true;
        btnExec.textContent = isLive ? '\u23f3 Executando...' : '\u23f3 Processando...';

        try {
            if (window.audit) {
                var preEvt = window.audit.appendEvent(currentDataKey, 'pre-commit', 'Pre-commit: ' + _currentCommittable.length + ' cards');
                window.audit.saveSnapshot(currentDataKey, 'pre-commit', preEvt.id, DATA);
            }
        } catch (e) {
            console.warn('Pre-commit audit failed:', e);
        }

        var cardSuccess = 0;
        var cardFailed = 0;
        var cardErrors = [];

        for (var idx = 0; idx < _currentCommittable.length; idx++) {
            var item = _currentCommittable[idx];
            var statusEl = document.getElementById('commit-status-' + idx);

            if (!isLive || !item.cardId) {
                if (statusEl) {
                    statusEl.className = 'commit-status success';
                    statusEl.textContent = '\u2705 Marcado (sem token)';
                }
                cardSuccess++;
                continue;
            }

            var allOk = true;
            for (var m = 0; m < item.mutations.length; m++) {
                var mut = item.mutations[m];
                if (mut.type === 'create_update' && mut.graphql) {
                    try {
                        await window.mondayClient.mondayQuery(
                            token,
                            mut.graphql.query,
                            mut.graphql.variables
                        );
                    } catch (err) {
                        allOk = false;
                        cardErrors.push(item.cardName + ': ' + err.message);
                    }
                }
                if (m < item.mutations.length - 1) {
                    await new Promise(function(r) { setTimeout(r, 300); });
                }
            }

            if (allOk) {
                cardSuccess++;
                if (statusEl) {
                    statusEl.className = 'commit-status success';
                    statusEl.textContent = '\u2705 Comentário postado no Monday';
                }
            } else {
                cardFailed++;
                if (statusEl) {
                    statusEl.className = 'commit-status error';
                    statusEl.textContent = '\u274c Erro ao postar';
                }
            }
        }

        var cascadeStats = { success: 0, failed: 0, errors: [] };
        var cascadeToggle = document.getElementById('cascadeToggle');
        var doCascade = cascadeToggle && cascadeToggle.checked && _currentCascadeResult && !_currentCascadeResult.error;

        if (doCascade && isLive) {
            try {
                cascadeStats = await window.commitEngine.executeCascade(token, _currentCascadeResult);
            } catch (err) {
                cascadeStats.errors.push('Cascade execution: ' + err.message);
            }

            var cascadeStatusHtml = '<div style="margin-top:8px;padding:8px;border-radius:6px;font-size:12px;';
            if (cascadeStats.failed === 0) {
                cascadeStatusHtml += 'background:var(--bg-success,#152a15);color:var(--accent-green)">';
                cascadeStatusHtml += '\u2705 Cascata aplicada: ' + cascadeStats.success + ' mutations executadas';
            } else {
                cascadeStatusHtml += 'background:var(--bg-danger,#2a1515);color:var(--text-danger,#ff6b6b)">';
                cascadeStatusHtml += '\u26a0\ufe0f Cascata parcial: ' + cascadeStats.success + ' ok, ' + cascadeStats.failed + ' erro(s)';
                cascadeStats.errors.forEach(function(e) {
                    cascadeStatusHtml += '<br><small>' + e + '</small>';
                });
            }
            cascadeStatusHtml += '</div>';

            var cascadeContent = document.getElementById('cascadePreviewContent');
            if (cascadeContent) {
                cascadeContent.insertAdjacentHTML('beforeend', cascadeStatusHtml);
            }
        } else if (doCascade && !isLive) {
            var cascadeContent2 = document.getElementById('cascadePreviewContent');
            if (cascadeContent2) {
                cascadeContent2.insertAdjacentHTML('beforeend',
                    '<div style="margin-top:8px;padding:8px;font-size:12px;color:var(--text-muted)">\u2139\ufe0f Cascata calculada mas não aplicada (sem token)</div>'
                );
            }
        }

        window.commitEngine.markCommitted(r, _currentCommittable);
        saveData();

        var commitSummary = isLive
            ? 'Commit LIVE: ' + cardSuccess + '/' + _currentCommittable.length + ' cards, cascade: ' + cascadeStats.success + ' mutations'
            : 'Commit dry-run: ' + _currentCommittable.length + ' cards';
        try {
            if (window.audit) {
                var postEvt = window.audit.appendEvent(currentDataKey, 'commit',
                    commitSummary,
                    {
                        cards: _currentCommittable.map(function(c) { return c.cardName; }),
                        live: isLive,
                        cardSuccess: cardSuccess,
                        cardFailed: cardFailed,
                        cascadeSuccess: cascadeStats.success,
                        cascadeFailed: cascadeStats.failed
                    });
                window.audit.saveSnapshot(currentDataKey, 'commit', postEvt.id, DATA);
            }
        } catch (e) {
            console.warn('Post-commit audit failed:', e);
        }

        var totalErrors = cardFailed + cascadeStats.failed;
        if (totalErrors === 0) {
            btnExec.textContent = '\u2705 Committed' + (isLive ? ' (Live)' : ' (Dry-run)');
        } else {
            btnExec.textContent = '\u26a0\ufe0f Committed com ' + totalErrors + ' erro(s)';
        }

        updateHeader();
    }

    // ============ AUDIT UI ============
    var _pendingRestorePath = null;

    function renderAuditBar() {
        if (!window.audit || !currentDataKey) return '';
        var resumo = window.audit.getResumo(currentDataKey);
        var snapshots = window.audit.listSnapshots(currentDataKey);

        if (resumo.total === 0 && snapshots.length === 0) return '';

        return '<div class="audit-bar">' +
            '<span class="audit-bar-stat">🔄 Syncs: <span class="num">' + resumo.syncs + '</span></span>' +
            '<span class="audit-bar-stat">💾 Snapshots: <span class="num">' + snapshots.length + '</span></span>' +
            '<span class="audit-bar-stat">📋 Eventos: <span class="num">' + resumo.total + '</span></span>' +
            '<span class="audit-bar-spacer"></span>' +
            '<button class="btn" onclick="window._app.showAuditTimeline()">Timeline</button>' +
            (snapshots.length > 0 ? '<button class="btn btn-danger" onclick="window._app.showRestoreModal()">Restaurar</button>' : '') +
        '</div>';
    }

    function showAuditTimeline() {
        if (!window.audit || !currentDataKey) return;
        var eventos = window.audit.getEventos(currentDataKey);
        var r = getReuniao(currentDataKey);

        document.getElementById('auditModalTitle').textContent =
            '\ud83d\udcdd Hist\u00f3rico \u2014 ' + (r ? r.dataDisplay || currentDataKey : currentDataKey);

        if (eventos.length === 0) {
            document.getElementById('auditModalBody').innerHTML =
                '<div style="text-align:center;padding:32px;color:var(--text-muted)">Nenhum evento registrado.</div>';
        } else {
            var html = '';
            eventos.slice().reverse().forEach(function(evt) {
                var icon = '\ud83d\udcdd';
                var iconClass = 'sync';
                if (evt.tipo === 'sync') { icon = '\ud83d\udd04'; iconClass = 'sync'; }
                else if (evt.tipo === 'finalizada') { icon = '\u2705'; iconClass = 'finalizada'; }
                else if (evt.tipo === 'commit' || evt.tipo === 'pre-commit') { icon = '\ud83d\udce4'; iconClass = 'commit'; }
                else if (evt.tipo === 'restore') { icon = '\u26a0\ufe0f'; iconClass = 'restore'; }
                else if (evt.tipo === 'sprint-finalize') { icon = '\ud83c\udfc1'; iconClass = 'finalizada'; }

                var date = new Date(evt.data);
                var dateStr = date.toLocaleDateString('pt-BR') + ' ' + date.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'});

                html += '<div class="audit-event">' +
                    '<div class="audit-event-icon ' + iconClass + '">' + icon + '</div>' +
                    '<div class="audit-event-info">' +
                        '<div class="audit-event-title">' + evt.resumo + '</div>' +
                        '<div class="audit-event-meta">' + evt.id + ' \u00b7 ' + dateStr + ' \u00b7 ' + evt.tipo + '</div>' +
                        (evt.snapshot ? '<div class="audit-event-snap" onclick="window._app.showRestoreModal(\'' + evt.snapshot.replace(/'/g, "\\'") + '\')">\ud83d\udcbe Snapshot dispon\u00edvel</div>' : '') +
                    '</div>' +
                '</div>';
            });
            document.getElementById('auditModalBody').innerHTML = html;
        }

        document.getElementById('auditModal').classList.add('visible');
    }

    function closeAuditModal() {
        document.getElementById('auditModal').classList.remove('visible');
    }

    function showRestoreModal(snapshotPath) {
        if (!window.audit || !currentDataKey) return;

        var snapshots = window.audit.listSnapshots(currentDataKey);
        if (snapshots.length === 0) {
            alert('Nenhum snapshot dispon\u00edvel para esta reuni\u00e3o.');
            return;
        }

        snapshots = snapshots.filter(function(s) {
            return s.filename.indexOf('[object') === -1;
        });
        if (snapshots.length === 0) {
            alert('Nenhum snapshot v\u00e1lido dispon\u00edvel (apenas corrompidos encontrados).');
            return;
        }

        if (snapshotPath) {
            _pendingRestorePath = snapshotPath;
        } else {
            _pendingRestorePath = null;
        }

        var listHtml = '<div style="margin-bottom:12px;font-size:13px;color:var(--text-secondary)">Selecione o snapshot para restaurar:</div>';
        listHtml += '<div style="max-height:200px;overflow-y:auto">';
        snapshots.slice().reverse().forEach(function(snap, idx) {
            var icon = snap.tipo === 'pre-commit' ? '\ud83d\udce4' : snap.tipo === 'finalizada' ? '\u2705' : snap.tipo === 'pre-restore' ? '\u26a0\ufe0f' : '\ud83d\udcbe';
            var selected = _pendingRestorePath === snap.path ? ' style="background:var(--accent-blue-20);border-color:var(--accent-blue)"' : '';
            listHtml += '<div class="snapshot-option" data-path="' + snap.path + '"' + selected +
                ' onclick="window._app.selectSnapshot(this)"' +
                ' style="padding:8px 12px;margin:4px 0;border:1px solid var(--border);border-radius:6px;cursor:pointer;font-size:12px">' +
                icon + ' <strong>' + snap.tipo + '</strong>' +
                (snap.evtId ? ' (' + snap.evtId + ')' : '') +
                ' \u2014 ' + snap.filename +
                '</div>';
        });
        listHtml += '</div>';

        document.getElementById('restoreModalText').innerHTML = listHtml;

        document.getElementById('restoreConfirmInput').value = '';
        document.getElementById('restoreConfirmInput').classList.remove('valid');
        document.getElementById('btnConfirmRestore').disabled = true;

        closeAuditModal();
        document.getElementById('restoreModal').classList.add('visible');
    }

    function selectSnapshot(el) {
        _pendingRestorePath = el.dataset.path;
        var parent = el.parentElement;
        if (parent) {
            parent.querySelectorAll('.snapshot-option').forEach(function(opt) {
                opt.style.background = '';
                opt.style.borderColor = 'var(--border)';
            });
        }
        el.style.background = 'var(--accent-blue-20, rgba(87,155,252,0.15))';
        el.style.borderColor = 'var(--accent-blue, #579bfc)';
    }

    function closeRestoreModal() {
        _pendingRestorePath = null;
        document.getElementById('restoreModal').classList.remove('visible');
    }

    function checkRestoreInput() {
        var val = document.getElementById('restoreConfirmInput').value.trim();
        var isValid = val === 'RESTAURAR';
        document.getElementById('restoreConfirmInput').classList.toggle('valid', isValid);
        document.getElementById('btnConfirmRestore').disabled = !isValid;
    }

    function executeRestore() {
        if (!_pendingRestorePath || !currentDataKey) {
            alert('Selecione um snapshot antes de restaurar.');
            return;
        }

        var restoredData = window.audit.restoreSnapshot(currentDataKey, _pendingRestorePath, DATA);
        if (restoredData) {
            DATA = restoredData;
            closeRestoreModal();
            renderSidebar();
            selectReuniao(currentDataKey);
            alert('\u2705 Dados restaurados com sucesso. Um snapshot pr\u00e9-restore foi salvo.');
        } else {
            alert('\u274c Erro ao restaurar snapshot.');
        }
    }

    // ============ CRITICAL PATH COUNTER ============
    function updateCriticalPathCounter() {
        var el = document.getElementById('cpcText');
        if (!el) return;

        if (!window.brutoParser) {
            el.innerHTML = '<span class="cpc-total">Sync necessário</span>';
            return;
        }

        var data = window.brutoParser.getPreparacaoBySprint();
        if (!data || data.resumo.total === 0) {
            el.innerHTML = '<span class="cpc-total">Sync necessário</span>';
            return;
        }

        var resumo = data.resumo;
        var BD = window.BusinessDays;

        // === CAMINHO CRÍTICO: universalRecalc read-only ===
        var criticalInfo = null;
        var packInfo = [];
        if (window.CascadeEngine && BD) {
            try {
                var allCards = window.brutoParser.getPreparacaoCards();
                if (allCards.length > 0) {
                    var result = window.CascadeEngine.universalRecalc(allCards);
                    var anchorMap = result.anchorMap || {};

                    // Mapear cardId → pessoa
                    var cardPerson = {};
                    allCards.forEach(function(c) {
                        if (c.atribuido) cardPerson[c.id] = c.atribuido;
                    });

                    // Data mais distante por área (só não-Done)
                    var personEnd = {};
                    var maxDate = null;
                    var maxPerson = null;
                    allCards.forEach(function(c) {
                        if (c.status && c.status.toLowerCase() === 'done') return;
                        var endDate = anchorMap[c.id];
                        if (!endDate) return;
                        var person = c.responsavel || c.atribuido || 'Sem área';
                        if (!personEnd[person] || endDate > personEnd[person]) {
                            personEnd[person] = endDate;
                        }
                        if (!maxDate || endDate > maxDate) {
                            maxDate = endDate;
                            maxPerson = person;
                        }
                    });

                    if (maxDate) {
                        var today = BD.today();
                        var diasRestantes = BD.businessDaysBetween(today, maxDate);
                        var parts = maxDate.split('-');
                        var dataFmt = parts[2] + '/' + parts[1] + '/' + parts[0];

                        criticalInfo = {
                            dataFinal: dataFmt,
                            diasRestantes: diasRestantes,
                            rotaCritica: maxPerson,
                            personEnd: personEnd,
                            warnings: result.warnings || []
                        };
                    }

                    // === PACK UX: métricas por pack (sequencial) ===
                    var packData = {};
                    allCards.forEach(function(c) {
                        var pk = c.pack;
                        if (!pk || pk === 'N/A') return;
                        if (!packData[pk]) packData[pk] = { total: 0, done: 0, maxDate: null, maxDoneDate: null, notDoneCards: [] };
                        packData[pk].total++;
                        if (c.status && c.status.toLowerCase() === 'done') {
                            packData[pk].done++;
                            var doneEnd = anchorMap[c.id];
                            if (doneEnd && (!packData[pk].maxDoneDate || doneEnd > packData[pk].maxDoneDate)) {
                                packData[pk].maxDoneDate = doneEnd;
                            }
                        } else {
                            packData[pk].notDoneCards.push(c);
                            var endDate = anchorMap[c.id];
                            if (endDate && (!packData[pk].maxDate || endDate > packData[pk].maxDate)) {
                                packData[pk].maxDate = endDate;
                            }
                        }
                    });

                    // Sequenciar packs: pack N só começa após pack N-1 terminar
                    // Caminho crítico interno = fila mais longa por profissional dentro do pack
                    var todayPk = BD.today();
                    var packKeys = Object.keys(packData).sort();
                    var prevPackEnd = null;
                    var prevPackEndBefore = null; // guarda antes de atualizar
                    packInfo = packKeys.map(function(pk) {
                        var p = packData[pk];
                        var allDone = p.done === p.total;
                        var effectiveEnd = null;
                        var drPack = null;
                        var dataFmtPack = null;

                        if (!allDone && p.maxDate) {
                            if (!prevPackEnd || p.maxDate > prevPackEnd) {
                                // Pack já termina depois do anterior na cascata
                                effectiveEnd = p.maxDate;
                            } else {
                                // Pack sobreposto ao anterior — empurrar com CP interno
                                var profQueues = {};
                                p.notDoneCards.forEach(function(c) {
                                    var prof = c.atribuido || 'Sem atribuído';
                                    if (!profQueues[prof]) profQueues[prof] = 0;
                                    profQueues[prof] += parseFloat(c.dias) || 1;
                                });
                                var packCP = 0;
                                for (var prof in profQueues) {
                                    if (profQueues[prof] > packCP) packCP = profQueues[prof];
                                }
                                if (packCP < 1) packCP = 1;
                                var dayAfter = BD.nextBusinessDay(BD.nextCalendarDay(prevPackEnd));
                                effectiveEnd = BD.addBusinessDays(dayAfter, packCP);
                            }

                            drPack = BD.businessDaysBetween(todayPk, effectiveEnd);
                            var pp = effectiveEnd.split('-');
                            dataFmtPack = pp[2] + '/' + pp[1] + '/' + pp[0];
                        }

                        // Âncora para próximo pack
                        prevPackEndBefore = prevPackEnd;
                        if (effectiveEnd) {
                            prevPackEnd = effectiveEnd;
                        } else if (allDone && p.maxDoneDate) {
                            prevPackEnd = p.maxDoneDate;
                        }

                        // Dias relativos: duração deste pack a partir do fim do anterior
                        var diasRelativos = null;
                        if (effectiveEnd && prevPackEndBefore) {
                            diasRelativos = BD.businessDaysBetween(prevPackEndBefore, effectiveEnd);
                        } else if (effectiveEnd) {
                            diasRelativos = drPack; // primeiro pack: relativo = absoluto
                        }

                        return {
                            nome: pk,
                            total: p.total,
                            done: p.done,
                            allDone: allDone,
                            dataFinal: dataFmtPack,
                            diasRestantes: drPack,
                            diasRelativos: diasRelativos
                        };
                    });

                    // Atualizar data final geral se sequenciação dos packs empurrou além
                    if (packInfo.length > 0 && criticalInfo) {
                        var lastPack = packInfo[packInfo.length - 1];
                        if (lastPack.diasRestantes && lastPack.diasRestantes > criticalInfo.diasRestantes) {
                            criticalInfo.diasRestantes = lastPack.diasRestantes;
                            criticalInfo.dataFinal = lastPack.dataFinal;
                        }
                    }
                }
            } catch (e) {
                console.warn('CPC: erro ao calcular caminho crítico:', e);
            }
        }

        // === Sprint breakdown ===
        var sprintKeys = Object.keys(data.sprints).filter(function(k) {
            return k.toLowerCase().indexOf('backlog') === -1;
        });
        // Excluir sprints já finalizados (com ata)
        var finCpcIds = {};
        try {
            var afCpc = window.api.listDir('Atas Finalizadas') || [];
            afCpc.forEach(function(f) {
                var m = f.match(/^Sprint_(S\d+)/i);
                if (m) finCpcIds[m[1].toUpperCase()] = true;
            });
        } catch(e) {}
        sprintKeys = sprintKeys.filter(function(k) {
            var sid = k.match(/^(S\d+)/i);
            return !(sid && finCpcIds[sid[1].toUpperCase()]);
        });
        var backlogKey = Object.keys(data.sprints).find(function(k) {
            return k.toLowerCase().indexOf('backlog') !== -1;
        });

        var sprintAtualKey = null;
        var sprintAtualMetrics = null;
        for (var i = 0; i < sprintKeys.length; i++) {
            var sm = data.sprints[sprintKeys[i]].metrics;
            if (sm.done < sm.total) {
                sprintAtualKey = sprintKeys[i];
                sprintAtualMetrics = sm;
                break;
            }
        }
        if (!sprintAtualKey && sprintKeys.length > 0) {
            sprintAtualKey = sprintKeys[sprintKeys.length - 1];
            sprintAtualMetrics = data.sprints[sprintAtualKey].metrics;
        }

        var spillover = 0;
        if (sprintAtualKey) {
            for (var j = 0; j < sprintKeys.length; j++) {
                if (sprintKeys[j] >= sprintAtualKey) break;
                var prev = data.sprints[sprintKeys[j]];
                prev.cards.forEach(function(c) {
                    if (c.status !== 'Done') spillover++;
                });
            }
        }

        var backlogCount = backlogKey ? data.sprints[backlogKey].metrics.total : 0;
        var semSprintCount = data.sem_sprint ? data.sem_sprint.metrics.total : 0;

        // === Sprint lines ===
        var sprintLines = '';
        sprintKeys.forEach(function(sk) {
            var sm = data.sprints[sk].metrics;
            var isCurrent = (sk === sprintAtualKey);
            sprintLines += '<div class="cpc-line' + (isCurrent ? ' cpc-current' : '') + '">' +
                sk.substring(0, 3) + ': ' + sm.done + '/' + sm.total + ' Done' +
                (sm.stuck > 0 ? ' · <span class="cpc-stuck">' + sm.stuck + ' Stuck</span>' : '') +
                '</div>';
        });
        if (!sprintLines) sprintLines = '<div class="cpc-line">Nenhum sprint ativo</div>';

        // === RENDER: Caminho Crítico no topo ===
        var criticalLine = '';
        if (criticalInfo) {
            criticalLine =
                '<div class="cpc-line cpc-critical"><strong>📅 Fim: ' + criticalInfo.dataFinal +
                ' · ' + criticalInfo.diasRestantes + 'd úteis restantes</strong></div>' +
                '<div class="cpc-line" style="font-size:11px;color:var(--text-muted)">Rota crítica: ' + criticalInfo.rotaCritica + '</div>';
        }

        // === Pack UX lines ===
        var packLines = '';
        if (packInfo.length > 0) {
            packLines += '<div class="cpc-line" style="margin-top:4px;font-size:11px;color:var(--text-muted);border-top:1px solid var(--border-color,#333);padding-top:4px">📦 Packs UX</div>';
            var firstActive = true;
            packInfo.forEach(function(pk) {
                if (pk.allDone) {
                    packLines += '<div class="cpc-line cpc-pack-done">✅ ' + pk.nome + ': ' + pk.done + '/' + pk.total + ' Done</div>';
                } else {
                    packLines += '<div class="cpc-line">📅 ' + pk.nome + ': ';
                    if (pk.dataFinal) {
                        var diasLabel = firstActive ? pk.diasRelativos + 'd' : '+' + pk.diasRelativos + 'd';
                        packLines += pk.dataFinal + ' · ' + diasLabel;
                    }
                    packLines += ' — ' + pk.done + '/' + pk.total + ' Done</div>';
                    firstActive = false;
                }
            });
        }

        el.innerHTML =
            criticalLine +
            '<div class="cpc-line"><strong>' + resumo.total + ' cards</strong> · ' + resumo.done + ' Done · ' + (resumo.total - resumo.done) + ' restantes</div>' +
            '<div class="cpc-line">' + resumo.working + ' Working · ' + resumo.stuck + ' Stuck · ' + resumo.aguardando + ' Aguardando</div>' +
            sprintLines +
            (spillover > 0 ? '<div class="cpc-line cpc-critico">Spillover: ' + spillover + ' card(s)</div>' : '') +
            (backlogCount > 0 ? '<div class="cpc-line">📦 Backlog: ' + backlogCount + ' card(s)</div>' : '') +
            (semSprintCount > 0 ? '<div class="cpc-line cpc-warn">⚠️ ' + semSprintCount + ' sem sprint</div>' : '') +
            packLines;

        // === TOOLTIP: detalhamento por profissional ===
        var pct = resumo.total > 0 ? Math.round((resumo.done / resumo.total) * 100) : 100;
        var tooltip = 'Board Preparação — ' + resumo.total + ' cards · Progresso: ' + pct + '%\n';
        tooltip += resumo.done + ' Done, ' + resumo.working + ' Working, ' + resumo.stuck + ' Stuck, ' + resumo.aguardando + ' Aguardando\n';

        if (criticalInfo) {
            tooltip += '──────────────────────────────';
            tooltip += '\n📅 Data final projetada: ' + criticalInfo.dataFinal;
            tooltip += '\n⏱ Dias úteis restantes: ' + criticalInfo.diasRestantes + 'd';
            tooltip += '\n🔴 Rota crítica: ' + criticalInfo.rotaCritica;
            tooltip += '\n──── Por área ────';
            // Ordenar por data (mais distante primeiro)
            var personKeys = Object.keys(criticalInfo.personEnd).sort(function(a, b) {
                return criticalInfo.personEnd[b].localeCompare(criticalInfo.personEnd[a]);
            });
            personKeys.forEach(function(p) {
                var d = criticalInfo.personEnd[p];
                var dp = d.split('-');
                var dFmt = dp[2] + '/' + dp[1];
                var dr = BD.businessDaysBetween(BD.today(), d);
                var marker = p === criticalInfo.rotaCritica ? ' ← ROTA CRÍTICA' : '';
                tooltip += '\n' + p + ': ' + dFmt + ' (' + dr + 'd)' + marker;
            });
            if (criticalInfo.warnings.length > 0) {
                tooltip += '\n──── Avisos cascata ────';
                criticalInfo.warnings.slice(0, 5).forEach(function(w) {
                    tooltip += '\n⚠️ ' + w;
                });
                if (criticalInfo.warnings.length > 5) {
                    tooltip += '\n... +' + (criticalInfo.warnings.length - 5) + ' avisos';
                }
            }
        }

        tooltip += '\n──────────────────────────────';
        sprintKeys.forEach(function(sk) {
            var sm = data.sprints[sk].metrics;
            var isCurrent = sk === sprintAtualKey;
            var marker = isCurrent ? ' ← ATUAL' : '';
            tooltip += '\n' + sk + ': ' + sm.done + '/' + sm.total + ' Done' + marker;
        });

        if (data.sem_sprint) {
            var ns = data.sem_sprint.metrics;
            tooltip += '\nSem sprint: ' + ns.total + ' cards';
        }

        if (spillover > 0) {
            tooltip += '\n⚠️ ' + spillover + ' card(s) em spillover';
        }

        if (packInfo.length > 0) {
            tooltip += '\n──── Packs UX ────';
            var firstActiveTT = true;
            packInfo.forEach(function(pk) {
                if (pk.allDone) {
                    tooltip += '\n✅ ' + pk.nome + ': ' + pk.done + '/' + pk.total + ' Done';
                } else {
                    tooltip += '\n📅 ' + pk.nome + ': ';
                    if (pk.dataFinal) {
                        var dlbl = firstActiveTT ? pk.diasRelativos + 'd' : '+' + pk.diasRelativos + 'd';
                        tooltip += pk.dataFinal + ' (' + dlbl + ')';
                    }
                    tooltip += ' — ' + pk.done + '/' + pk.total + ' Done';
                    firstActiveTT = false;
                }
            });
        }

        var cpcEl = document.getElementById('counterGeral');
        if (cpcEl) cpcEl.title = tooltip;

        console.log('CPC v7 critical-path:', {
            total: resumo.total,
            done: resumo.done,
            restantes: resumo.total - resumo.done,
            dataFinal: criticalInfo ? criticalInfo.dataFinal : null,
            diasRestantes: criticalInfo ? criticalInfo.diasRestantes : null,
            rotaCritica: criticalInfo ? criticalInfo.rotaCritica : null,
            sprintAtual: sprintAtualKey
        });
    }

    // ============ PUBLIC API ============
    window._app = {
        toggleSection: toggleSection,
        toggleCard: toggleCard,
        autoSave: autoSave,
        debouncedSave: debouncedSave,
        setVerdict: setVerdict,
        showSettings: showSettings,
        closeSettings: closeSettings,
        testMondayToken: testMondayToken,
        saveSettings: saveSettings,
        startSync: startSync,
        closeSyncModal: closeSyncModal,
        showAuditTimeline: showAuditTimeline,
        closeAuditModal: closeAuditModal,
        showRestoreModal: showRestoreModal,
        closeRestoreModal: closeRestoreModal,
        selectSnapshot: selectSnapshot,
        checkRestoreInput: checkRestoreInput,
        executeRestore: executeRestore,
        exportPdf: exportPdf,
        showCommitModal: showCommitModal,
        closeCommitModal: closeCommitModal,
        calculateCascade: calculateCascade,
        executeCommit: executeCommit,
        selectSprint: selectSprint,
        renderSprintPanel: renderSprintPanel,
        showMoveSprintSelector: showMoveSprintSelector,
        confirmMoveSprint: confirmMoveSprint,
        showChangeAtribuidoSelector: showChangeAtribuidoSelector,
        confirmChangeAtribuido: confirmChangeAtribuido,
        confirmToBacklog: confirmToBacklog,
        confirmClearSprint: confirmClearSprint,
        executeToBacklog: executeToBacklog,
        showChangeStatusSelector: showChangeStatusSelector,
        confirmChangeStatus: confirmChangeStatus,
        undoDecision: undoDecision,
        setDecisionComment: setDecisionComment,
        startFinalizeSprint: startFinalizeSprint,
        // 4.8 Sidebar
        toggleFinalizados: function() { window.toggleFinalizados(); },
        openAtaFinalizada: function(f) { window.openAtaFinalizada(f); },
        selectBacklog: function() { window.selectBacklog(); },
        moveBacklogToSprint: function(id) { window.moveBacklogToSprint(id); }
    };

})();
