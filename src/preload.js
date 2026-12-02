const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

// ============ PATHS ============
// Dev: __dirname/../  |  Prod: ao lado do .exe (via env do main.js)
const APP_ROOT = process.env.CHECKPOINT_DATA_PATH || path.join(__dirname, '..');
const CONFIG_PATH = path.join(APP_ROOT, 'config.json');

function resolvePath(relativePath) {
    return path.join(APP_ROOT, relativePath);
}

// ============ CONFIG ============
function readConfig() {
    try {
        if (fs.existsSync(CONFIG_PATH)) {
            return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
        }
    } catch (e) {
        console.error('Erro ao ler config.json:', e);
    }
    return null;
}

function writeConfig(config) {
    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2), 'utf-8');
        return true;
    } catch (e) {
        console.error('Erro ao salvar config.json:', e);
        return false;
    }
}

// ============ EXPOSED API ============
contextBridge.exposeInMainWorld('api', {

    // --- Config ---
    getConfig: () => readConfig(),
    saveConfig: (config) => writeConfig(config),
    configExists: () => fs.existsSync(CONFIG_PATH),

    // --- Filesystem (relativo à pasta do app) ---
    readFile: (relativePath) => {
        const fullPath = resolvePath(relativePath);
        return fs.readFileSync(fullPath, 'utf-8');
    },

    writeFile: (relativePath, content) => {
        const fullPath = resolvePath(relativePath);
        const dir = path.dirname(fullPath);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(fullPath, content, 'utf-8');
        return true;
    },

    fileExists: (relativePath) => {
        return fs.existsSync(resolvePath(relativePath));
    },

    listDir: (relativePath) => {
        const fullPath = resolvePath(relativePath);
        if (!fs.existsSync(fullPath)) return [];
        return fs.readdirSync(fullPath);
    },

    mkdir: (relativePath) => {
        const fullPath = resolvePath(relativePath);
        if (!fs.existsSync(fullPath)) fs.mkdirSync(fullPath, { recursive: true });
        return true;
    },

    deleteFile: (relativePath) => {
        const fullPath = resolvePath(relativePath);
        if (fs.existsSync(fullPath)) {
            fs.unlinkSync(fullPath);
            return true;
        }
        return false;
    },

    // --- Path helpers ---
    getAppRoot: () => APP_ROOT,

    // --- Monday API ---
    mondayFetch: async (token, query, variables) => {
        const response = await fetch('https://api.monday.com/v2', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': token,
                'API-Version': '2024-10'
            },
            body: JSON.stringify({ query, variables: variables || {} })
        });
        if (!response.ok) {
            throw new Error(`Monday API ${response.status}: ${response.statusText}`);
        }
        return response.json();
    },

    // --- IPC ---
    selectDirectory: () => ipcRenderer.invoke('select-directory'),
    openInExplorer: (dirPath) => ipcRenderer.invoke('open-in-explorer', dirPath),

    onOpenSettings: (callback) => {
        ipcRenderer.on('open-settings', () => callback());
    },
    onGetDataPathForShell: (callback) => {
        ipcRenderer.on('get-data-path-for-shell', () => callback());
    },

    onTraySync: (callback) => {
        ipcRenderer.on('tray-sync', () => callback());
    },

    generatePdf: (html, outputPath) => {
        return ipcRenderer.invoke('generate-pdf', { html, outputPath });
    }
});
