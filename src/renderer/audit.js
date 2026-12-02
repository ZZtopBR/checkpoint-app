/**
 * audit.js — Módulo de Auditoria e Snapshots
 * Checkpoint App v2.0 — Phase 8.3
 * 
 * Responsabilidades:
 * - Gerenciar audit-log.json (eventos cronológicos)
 * - Criar/restaurar snapshots do index.json
 * - Rotação de snapshots (últimas 10 reuniões)
 */
(function() {
    'use strict';

    const AUDIT_PATH = 'DB/audit-log.json';
    const SNAPSHOTS_DIR = 'DB/snapshots';

    // ============ AUDIT-LOG CRUD ============

    /**
     * Lê o audit-log.json. Cria se não existe.
     */
    function readLog() {
        try {
            window.api.mkdir(SNAPSHOTS_DIR);
            if (window.api.fileExists(AUDIT_PATH)) {
                return JSON.parse(window.api.readFile(AUDIT_PATH));
            }
        } catch (e) {
            console.warn('audit.readLog: erro ao ler, criando novo:', e);
        }
        var fresh = { reunioes: {} };
        writeLog(fresh);
        return fresh;
    }

    /**
     * Escreve o audit-log.json.
     */
    function writeLog(log) {
        try {
            window.api.writeFile(AUDIT_PATH, JSON.stringify(log, null, 2));
        } catch (e) {
            console.error('audit.writeLog: erro ao salvar:', e);
        }
    }

    /**
     * Gera próximo event ID para uma reunião.
     * Formato: evt_001, evt_002, ...
     */
    function nextEventId(log, reunionKey) {
        var entry = log.reunioes[reunionKey];
        if (!entry || !entry.eventos || entry.eventos.length === 0) return 'evt_001';
        var max = 0;
        entry.eventos.forEach(function(evt) {
            var num = parseInt(evt.id.replace('evt_', ''), 10);
            if (num > max) max = num;
        });
        return 'evt_' + String(max + 1).padStart(3, '0');
    }

    /**
     * Converte dataKey (YYYY-MM-DD) para formato de snapshot (MM-DD).
     */
    function reunionToFilePrefix(reunionKey) {
        var parts = reunionKey.split('-');
        if (parts.length === 3) return parts[1] + '-' + parts[2];
        return reunionKey;
    }

    /**
     * Garante que a entrada da reunião existe no log.
     */
    function ensureReunionEntry(log, reunionKey) {
        if (!log.reunioes[reunionKey]) {
            log.reunioes[reunionKey] = {
                criada: new Date().toISOString(),
                finalizada: null,
                eventos: []
            };
        }
        return log.reunioes[reunionKey];
    }

    // ============ APPEND EVENT ============

    /**
     * Adiciona um evento ao audit-log.
     * @param {string} reunionKey - Chave da reunião (YYYY-MM-DD)
     * @param {string} tipo - sync | pre-commit | commit | finalizada | restore
     * @param {string} resumo - Descrição do evento
     * @param {object} extras - Campos adicionais (snapshot, commit_ref, pre_commit_ref, cards)
     * @returns {object} O evento criado
     */
    function appendEvent(reunionKey, tipo, resumo, extras) {
        var log = readLog();
        var entry = ensureReunionEntry(log, reunionKey);
        var evtId = nextEventId(log, reunionKey);

        var evento = {
            id: evtId,
            tipo: tipo,
            data: new Date().toISOString(),
            resumo: resumo,
            snapshot: null
        };

        // Merge extras
        if (extras) {
            if (extras.snapshot) evento.snapshot = extras.snapshot;
            if (extras.commit_ref) evento.commit_ref = extras.commit_ref;
            if (extras.pre_commit_ref) evento.pre_commit_ref = extras.pre_commit_ref;
            if (extras.cards) evento.cards = extras.cards;
        }

        entry.eventos.push(evento);
        writeLog(log);

        return evento;
    }

    // ============ SNAPSHOTS ============

    /**
     * Salva snapshot do index.json.
     * @param {string} reunionKey - Chave da reunião
     * @param {string} suffix - Sufixo do arquivo (pre-commit, post-commit, finalizada, pre-restore)
     * @param {string} evtId - ID do evento associado (opcional, para nomes únicos)
     * @param {object} indexData - O DATA completo para snapshot
     * @returns {string} Path relativo do snapshot salvo
     */
    function saveSnapshot(reunionKey, suffix, evtId, indexData) {
        window.api.mkdir(SNAPSHOTS_DIR);
        var prefix = reunionToFilePrefix(reunionKey);
        var filename;

        // Defensive: garantir que suffix e evtId são strings (fix #18)
        suffix = String(suffix || 'unknown');
        evtId = (evtId && typeof evtId === 'object') ? (evtId.id || 'obj') : String(evtId || 'noid');

        if (suffix === 'finalizada') {
            filename = prefix + '_finalizada.json';
        } else {
            filename = prefix + '_' + suffix + '_' + evtId + '.json';
        }

        var snapshotPath = SNAPSHOTS_DIR + '/' + filename;

        try {
            window.api.writeFile(snapshotPath, JSON.stringify(indexData, null, 2));
            return snapshotPath;
        } catch (e) {
            console.error('audit.saveSnapshot: erro ao salvar:', e);
            return null;
        }
    }

    /**
     * Lista snapshots disponíveis para uma reunião.
     * @param {string} reunionKey - Chave da reunião
     * @returns {Array} Lista de {filename, path, tipo, evtId}
     */
    function listSnapshots(reunionKey) {
        var prefix = reunionToFilePrefix(reunionKey);
        var files;
        try {
            files = window.api.listDir(SNAPSHOTS_DIR);
        } catch (e) {
            return [];
        }

        var results = [];
        files.forEach(function(f) {
            if (f.startsWith(prefix + '_') && f.endsWith('.json')) {
                var tipo = 'unknown';
                var evtId = null;

                if (f.includes('_pre-commit_')) { tipo = 'pre-commit'; evtId = f.match(/_(evt_\d+)/)?.[1]; }
                else if (f.includes('_post-commit_')) { tipo = 'post-commit'; evtId = f.match(/_(evt_\d+)/)?.[1]; }
                else if (f.includes('_finalizada')) { tipo = 'finalizada'; }
                else if (f.includes('_pre-restore_')) { tipo = 'pre-restore'; evtId = f.match(/_(evt_\d+)/)?.[1]; }

                results.push({
                    filename: f,
                    path: SNAPSHOTS_DIR + '/' + f,
                    tipo: tipo,
                    evtId: evtId
                });
            }
        });

        return results;
    }

    /**
     * Restaura um snapshot, substituindo index.json.
     * Cria snapshot pre-restore antes.
     * @param {string} reunionKey - Chave da reunião
     * @param {string} snapshotPath - Path do snapshot a restaurar
     * @param {object} currentData - DATA atual (para snapshot pre-restore)
     * @returns {object|null} Os dados restaurados, ou null se erro
     */
    function restoreSnapshot(reunionKey, snapshotPath, currentData) {
        try {
            // 1. Snapshot pre-restore
            var preEvt = appendEvent(reunionKey, 'restore', 'Snapshot pré-restore antes de restauração');
            var preSnapshotPath = saveSnapshot(reunionKey, 'pre-restore', preEvt.id, currentData);

            // Atualizar evento com path do snapshot
            var log = readLog();
            var entry = log.reunioes[reunionKey];
            if (entry) {
                var lastEvt = entry.eventos[entry.eventos.length - 1];
                if (lastEvt && lastEvt.id === preEvt.id) {
                    lastEvt.snapshot = preSnapshotPath;
                }
                writeLog(log);
            }

            // 2. Ler snapshot escolhido
            var snapshotContent = window.api.readFile(snapshotPath);
            var restoredData = JSON.parse(snapshotContent);

            // 2b. Validar que snapshot contém dados válidos (não evento de auditoria)
            if (!restoredData.version || !restoredData.reunioes) {
                console.error('audit.restoreSnapshot: snapshot inválido (não contém version/reunioes). Conteúdo:', Object.keys(restoredData));
                return null;
            }

            // 3. Salvar como index.json
            window.api.writeFile('DB/index.json', JSON.stringify(restoredData, null, 2));

            return restoredData;
        } catch (e) {
            console.error('audit.restoreSnapshot: erro:', e);
            return null;
        }
    }

    // ============ ROTAÇÃO ============

    /**
     * Remove snapshots de reuniões antigas, mantendo últimas N reuniões.
     * @param {number} keepCount - Número de reuniões a manter (default: 10)
     */
    function rotateSnapshots(keepCount) {
        keepCount = keepCount || 10;

        var log = readLog();
        var keys = Object.keys(log.reunioes).sort();

        if (keys.length <= keepCount) return;

        var toRemove = keys.slice(0, keys.length - keepCount);

        toRemove.forEach(function(reunionKey) {
            // Remover snapshots físicos
            var snapshots = listSnapshots(reunionKey);
            snapshots.forEach(function(snap) {
                try {
                    window.api.deleteFile(snap.path);
                } catch (e) {
                    console.warn('audit.rotate: erro ao deletar', snap.path, e);
                }
            });

            // Remover do audit-log
            delete log.reunioes[reunionKey];
        });

        writeLog(log);
        console.log('audit.rotate: removidas ' + toRemove.length + ' reuniões antigas');
    }

    // ============ HELPERS PARA UI ============

    /**
     * Retorna eventos de uma reunião para exibição.
     * @param {string} reunionKey
     * @returns {Array} Eventos ordenados cronologicamente
     */
    function getEventos(reunionKey) {
        var log = readLog();
        var entry = log.reunioes[reunionKey];
        if (!entry || !entry.eventos) return [];
        return entry.eventos.slice(); // cópia
    }

    /**
     * Retorna contadores resumidos de uma reunião.
     * @param {string} reunionKey
     * @returns {object} {syncs, commits, snapshots, total}
     */
    function getResumo(reunionKey) {
        var eventos = getEventos(reunionKey);
        var resumo = { syncs: 0, commits: 0, snapshots: 0, total: eventos.length };

        eventos.forEach(function(evt) {
            if (evt.tipo === 'sync') resumo.syncs++;
            if (evt.tipo === 'commit' || evt.tipo === 'pre-commit') resumo.commits++;
            if (evt.snapshot) resumo.snapshots++;
        });

        return resumo;
    }

    // ============ CONVENIENCE: LOG SYNC ============

    /**
     * Registra evento de sync no audit-log.
     * Sync NÃO gera snapshot físico, só log.
     * @param {string} reunionKey
     * @param {string} resumo - Ex: "Sync: 3 status changes, 1 new card"
     */
    function logSync(reunionKey, resumo) {
        return appendEvent(reunionKey, 'sync', resumo);
    }

    // ============ CONVENIENCE: LOG FINALIZAÇÃO ============

    /**
     * Registra finalização + snapshot.
     * @param {string} reunionKey
     * @param {object} indexData - DATA completo
     * @returns {object} O evento criado
     */
    function logFinalizacao(reunionKey, indexData) {
        var snapshotPath = saveSnapshot(reunionKey, 'finalizada', null, indexData);

        var evt = appendEvent(reunionKey, 'finalizada', 'Ata finalizada', {
            snapshot: snapshotPath
        });

        // Marcar reunião como finalizada no audit-log
        var log = readLog();
        if (log.reunioes[reunionKey]) {
            log.reunioes[reunionKey].finalizada = new Date().toISOString();
            writeLog(log);
        }

        // Rotação após finalização
        rotateSnapshots(10);

        return evt;
    }

    // ============ PUBLIC API ============
    window.audit = {
        readLog: readLog,
        appendEvent: appendEvent,
        saveSnapshot: saveSnapshot,
        listSnapshots: listSnapshots,
        restoreSnapshot: restoreSnapshot,
        rotateSnapshots: rotateSnapshots,
        getEventos: getEventos,
        getResumo: getResumo,
        logSync: logSync,
        logFinalizacao: logFinalizacao
    };

})();
