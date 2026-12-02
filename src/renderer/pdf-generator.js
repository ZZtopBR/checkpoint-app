/**
 * pdf-generator.js — Gerador de PDF para Atas Finalizadas
 * Checkpoint App v2.0 — Phase 8.4
 * 
 * Usa Electron printToPDF (zero dependências externas).
 * Fluxo: dados ata → HTML template → BrowserWindow oculta → PDF
 */
(function() {
    'use strict';

    /**
     * Gera HTML formatado da ata para impressão PDF.
     * @param {object} reunion - Objeto reunião do index.json
     * @param {object} DATA - index.json completo (para team lookup)
     * @returns {string} HTML completo
     */
    function buildPdfHtml(reunion, DATA) {
        var decisoes = reunion.decisoes || {};

        var html = '<!DOCTYPE html><html><head><meta charset="utf-8">';
        html += '<style>';
        html += 'body { font-family: "Segoe UI", Arial, sans-serif; font-size: 11px; color: #1a1a2e; margin: 0; padding: 24px 32px; line-height: 1.6; }';
        html += 'h1 { font-size: 18px; color: #1a1a2e; border-bottom: 2px solid #6366f1; padding-bottom: 8px; margin-bottom: 16px; }';
        html += 'h2 { font-size: 14px; color: #6366f1; margin: 20px 0 8px; padding: 6px 0; border-bottom: 1px solid #e0e0e8; }';
        html += '.meta { font-size: 10px; color: #666; margin-bottom: 20px; }';
        html += '.meta span { margin-right: 16px; }';
        html += '.card { border: 1px solid #e0e0e8; border-radius: 6px; padding: 10px 14px; margin-bottom: 10px; page-break-inside: avoid; }';
        html += '.card-name { font-weight: 600; font-size: 12px; margin-bottom: 4px; }';
        html += '.card-fields { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 16px; font-size: 10px; color: #555; }';
        html += '.card-fields .label { font-weight: 500; color: #333; }';
        html += '.decision { margin-top: 6px; padding: 6px 10px; background: #f0f0ff; border-radius: 4px; font-size: 10px; }';
        html += '.decision .label { font-weight: 600; color: #6366f1; }';
        html += '.verdict { display: inline-block; padding: 1px 8px; border-radius: 3px; font-size: 9px; font-weight: 600; }';
        html += '.verdict-resolvido { background: #dcfce7; color: #166534; }';
        html += '.verdict-pendente { background: #fef3c7; color: #92400e; }';
        html += '.checklist { margin: 4px 0; padding: 4px 0 4px 12px; font-size: 10px; }';
        html += '.checklist-item { padding: 2px 0; }';
        html += '.metrics-table { width: 100%; border-collapse: collapse; margin: 8px 0; font-size: 10px; }';
        html += '.metrics-table th { background: #f0f0ff; padding: 4px 8px; text-align: left; font-weight: 600; border: 1px solid #e0e0e8; }';
        html += '.metrics-table td { padding: 4px 8px; border: 1px solid #e0e0e8; }';
        html += '.footer { margin-top: 24px; padding-top: 8px; border-top: 1px solid #e0e0e8; font-size: 9px; color: #999; text-align: center; }';
        html += '.status-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; vertical-align: middle; }';
        html += '.dot-done { background: #00c875; } .dot-working { background: #fdab3d; } .dot-stuck { background: #df2f4a; } .dot-default { background: #999; }';
        html += '</style></head><body>';

        // Header
        html += '<h1>\ud83d\udccb ' + (reunion.titulo || 'Ata de Reuni\u00e3o') + '</h1>';
        html += '<div class="meta">';
        html += '<span>\ud83d\udcc5 ' + (reunion.dataDisplay || reunion.data) + '</span>';
        html += '<span>\ud83d\udcca Board: \u00c91 \u2014 Prepara\u00e7\u00e3o</span>';
        if (reunion.sync) html += '<span>\ud83d\udd04 Sync: ' + reunion.sync + '</span>';
        html += '<span>Status: Finalizada</span>';
        html += '</div>';

        // Métricas
        if (reunion.metrics) {
            var m = reunion.metrics;
            html += '<h2>\ud83d\udcca M\u00e9tricas</h2>';
            html += '<table class="metrics-table">';
            html += '<tr><th>Total Cards</th><th>Done (dias)</th><th>Restante (dias)</th></tr>';
            html += '<tr><td>' + m.totalCards + '</td><td>' + m.doneDias + 'd</td><td>' + m.restante + 'd</td></tr>';
            html += '</table>';

            if (m.byGroup) {
                html += '<table class="metrics-table">';
                html += '<tr><th>Grupo</th><th>Cards</th><th>Done</th><th>Dias</th></tr>';
                Object.keys(m.byGroup).forEach(function(g) {
                    var bg = m.byGroup[g];
                    html += '<tr><td>' + g + '</td><td>' + bg.total + '</td><td>' + bg.done + '</td><td>' + bg.dias.toFixed(1) + 'd</td></tr>';
                });
                html += '</table>';
            }
        }

        // Seções
        if (reunion.secoes) {
            reunion.secoes.forEach(function(secao, sIdx) {
                html += '<h2>' + secao.titulo + '</h2>';
                if (secao.descricao) html += '<p style="font-size:10px;color:#666;margin:0 0 8px">' + secao.descricao + '</p>';

                if (secao.cards) {
                    secao.cards.forEach(function(card) {
                        var cKey = card.id || card.nome;
                        var cDec = decisoes[cKey] || {};
                        var statusClass = getStatusDotClass(card.status);

                        html += '<div class="card">';
                        html += '<div class="card-name"><span class="status-dot ' + statusClass + '"></span>' + card.nome + '</div>';
                        html += '<div class="card-fields">';
                        html += '<div><span class="label">Status:</span> ' + (card.status || '\u2014') + '</div>';
                        html += '<div><span class="label">Dias:</span> ' + (card.dias != null ? card.dias + 'd' : '\u2014') + '</div>';
                        if (card.responsavel_monday) html += '<div><span class="label">Resp:</span> ' + card.responsavel_monday + '</div>';
                        if (card.cronograma) html += '<div><span class="label">Cronograma:</span> ' + card.cronograma + '</div>';
                        if (card.dependencia) html += '<div style="grid-column:span 2"><span class="label">Dep:</span> ' + card.dependencia + '</div>';
                        if (card.observacao) html += '<div style="grid-column:span 2"><span class="label">Obs:</span> ' + card.observacao + '</div>';
                        html += '</div>';

                        // Decisão da reunião
                        if (cDec.decisao || cDec.veredicto || cDec.responsavel || cDec.prazo) {
                            html += '<div class="decision">';
                            if (cDec.veredicto) {
                                html += '<span class="verdict verdict-' + cDec.veredicto + '">' + (cDec.veredicto === 'resolvido' ? '\u2705 Resolvido' : '\u23f3 Pendente') + '</span> ';
                            }
                            if (cDec.decisao) html += '<div><span class="label">Decis\u00e3o:</span> ' + cDec.decisao + '</div>';
                            if (cDec.responsavel) {
                                var member = findTeamMember(DATA, cDec.responsavel);
                                html += '<div><span class="label">Resp. reuni\u00e3o:</span> ' + (member ? member.nome : cDec.responsavel) + '</div>';
                            }
                            if (cDec.prazo) html += '<div><span class="label">Prazo:</span> ' + cDec.prazo + '</div>';
                            html += '</div>';
                        }

                        html += '</div>';
                    });
                }

                if (secao.itens) {
                    html += '<div class="checklist">';
                    secao.itens.forEach(function(item, iIdx) {
                        var itemKey = 'checklist-' + sIdx + '-' + iIdx;
                        var itemDec = decisoes[itemKey] || {};
                        var check = itemDec.veredicto === 'resolvido' ? '\u2705' : itemDec.veredicto === 'pendente' ? '\u23f3' : '\u25fb';
                        html += '<div class="checklist-item">' + check + ' ' + item + '</div>';
                    });
                    html += '</div>';
                }
            });
        }

        // Footer
        html += '<div class="footer">Gerado por Checkpoint App v2.0 \u2014 TrustForge Solutions \u2014 ' + new Date().toLocaleDateString('pt-BR') + '</div>';

        html += '</body></html>';
        return html;
    }

    function getStatusDotClass(status) {
        if (!status) return 'dot-default';
        var s = status.toLowerCase();
        if (s === 'done') return 'dot-done';
        if (s === 'working on it') return 'dot-working';
        if (s === 'stuck') return 'dot-stuck';
        return 'dot-default';
    }

    function findTeamMember(DATA, id) {
        if (!DATA || !DATA.team) return null;
        for (var i = 0; i < DATA.team.length; i++) {
            if (DATA.team[i].id === id) return DATA.team[i];
        }
        return null;
    }

    // ============ PUBLIC API ============
    window.pdfGenerator = {
        buildPdfHtml: buildPdfHtml
    };

})();
