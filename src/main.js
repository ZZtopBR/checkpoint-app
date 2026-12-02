const { app, BrowserWindow, Menu, Tray, nativeImage, dialog, ipcMain, shell } = require('electron');
const path = require('path');

// ============ DEV MODE ============
const isDev = process.argv.includes('--dev') || process.env.NODE_ENV === 'development';

// ============ DATA PATH (portável) ============
// Packaged: pasta onde está o .exe  |  Dev: pasta do projeto
// CHECKPOINT_DATA_PATH set before starting wins (handy for a demo or a second board)
const DATA_PATH = process.env.CHECKPOINT_DATA_PATH || (app.isPackaged
    ? path.dirname(process.execPath)
    : path.join(__dirname, '..'));
process.env.CHECKPOINT_DATA_PATH = DATA_PATH;

let mainWindow = null;
let tray = null;
let isQuitting = false;

// ============ JANELA PRINCIPAL ============
function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        minWidth: 800,
        minHeight: 600,
        title: 'Checkpoint App',
        // Ícone: usa default Electron por agora (TODO: gerar .ico a partir do SVG)
        // icon: path.join(__dirname, '..', 'assets', 'icon.ico'),
        backgroundColor: '#0a0a0f',
        show: false, // Mostra só quando ready
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false // Necessário para fs no preload
        }
    });

    mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

    // Mostra quando carregou (evita flash branco)
    mainWindow.once('ready-to-show', () => {
        mainWindow.show();
        if (isDev) {
            mainWindow.webContents.openDevTools({ mode: 'bottom' });
        }
    });

    // 8.6.2 — Override close: esconde em vez de fechar
    mainWindow.on('close', (e) => {
        if (!isQuitting) {
            e.preventDefault();
            mainWindow.hide();
        }
    });

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

// ============ MENU ============
function buildMenu() {
    const template = [
        {
            label: 'Arquivo',
            submenu: [
                {
                    label: 'Abrir pasta de dados',
                    accelerator: 'CmdOrCtrl+O',
                    click: () => {
                        shell.openPath(DATA_PATH);
                    }
                },
                {
                    label: 'Configurações...',
                    accelerator: 'CmdOrCtrl+,',
                    click: () => {
                        mainWindow.webContents.send('open-settings');
                    }
                },
                { type: 'separator' },
                {
                    label: 'Sair',
                    accelerator: 'CmdOrCtrl+Q',
                    click: () => app.quit()
                }
            ]
        },
        {
            label: 'Visualizar',
            submenu: [
                {
                    label: 'DevTools',
                    accelerator: 'Shift+F12',
                    click: () => {
                        mainWindow.webContents.toggleDevTools();
                    }
                },
                { type: 'separator' },
                { label: 'Zoom +', accelerator: 'CmdOrCtrl+Plus', role: 'zoomIn' },
                { label: 'Zoom -', accelerator: 'CmdOrCtrl+-', role: 'zoomOut' },
                { label: 'Zoom Reset', accelerator: 'CmdOrCtrl+0', role: 'resetZoom' },
                { type: 'separator' },
                { label: 'Tela Cheia', accelerator: 'F11', role: 'togglefullscreen' }
            ]
        },
        {
            label: 'Ajuda',
            submenu: [
                {
                    label: 'Sobre o Checkpoint App',
                    click: () => {
                        dialog.showMessageBox(mainWindow, {
                            type: 'info',
                            title: 'Sobre',
                            message: 'Checkpoint App',
                            detail: 'v1.0.0\nTrustForge Solutions\n\nApp desktop para gestão de reuniões com sync Monday.com integrado.',
                            buttons: ['OK']
                        });
                    }
                },
                {
                    label: 'Abrir pasta de dados',
                    click: () => {
                        shell.openPath(DATA_PATH);
                    }
                }
            ]
        }
    ];

    const menu = Menu.buildFromTemplate(template);
    Menu.setApplicationMenu(menu);
}

// ============ IPC HANDLERS ============

// Dialogo para selecionar pasta
ipcMain.handle('select-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        properties: ['openDirectory'],
        title: 'Selecionar pasta de dados'
    });
    if (result.canceled) return null;
    return result.filePaths[0];
});

// Abrir pasta no explorer
ipcMain.handle('open-in-explorer', async (event, dirPath) => {
    shell.openPath(dirPath);
});

// 8.4 — Gerar PDF a partir de HTML (printToPDF nativo)
ipcMain.handle('generate-pdf', async (event, { html, outputPath }) => {
    const fullPath = path.join(DATA_PATH, outputPath);
    const dir = path.dirname(fullPath);
    const fs = require('fs');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    // Criar janela oculta para renderizar HTML
    const pdfWin = new BrowserWindow({
        width: 800,
        height: 1100,
        show: false,
        webPreferences: { offscreen: true }
    });

    try {
        await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
        // Aguardar renderização
        await new Promise(r => setTimeout(r, 500));

        const pdfData = await pdfWin.webContents.printToPDF({
            printBackground: true,
            pageSize: 'A4',
            margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 }
        });

        fs.writeFileSync(fullPath, pdfData);
        return { success: true, path: fullPath };
    } catch (err) {
        console.error('PDF generation error:', err);
        return { success: false, error: err.message };
    } finally {
        pdfWin.destroy();
    }
});

// ============ APP LIFECYCLE ============
// ============ TRAY ICON (8.6) ============
function createTray() {
  try {
    // Ícone 32x32 roxo (#6366f1) embutido como PNG base64
    const TRAY_ICON_B64 = 'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAVUlEQVR4nGNggILktI//6YkZkAG9LUdxxEBZDnfEqANGHUCsQnLAqANGHUBzBwx4Lhh1ADUcNeqAoe2AAU+Eow4YdcDIcgCt8KgDBt4BA945HejuOQAknYeL5MpdGAAAAABJRU5ErkJggg==';
    const icon = nativeImage.createFromDataURL('data:image/png;base64,' + TRAY_ICON_B64);

    tray = new Tray(icon);
    tray.setToolTip('Checkpoint App');

    // 8.6.3 — Menu de contexto
    const contextMenu = Menu.buildFromTemplate([
        {
            label: 'Abrir o Checkpoint App',
            click: () => {
                if (mainWindow) {
                    mainWindow.show();
                    mainWindow.focus();
                }
            }
        },
        {
            label: '🔄 Sync Monday',
            click: () => {
                if (mainWindow) {
                    mainWindow.show();
                    mainWindow.focus();
                    mainWindow.webContents.send('tray-sync');
                }
            }
        },
        { type: 'separator' },
        {
            label: 'Abrir pasta de dados',
            click: () => shell.openPath(DATA_PATH)
        },
        { type: 'separator' },
        {
            label: 'Sair',
            click: () => {
                isQuitting = true;
                app.quit();
            }
        }
    ]);
    tray.setContextMenu(contextMenu);

    // 8.6.4 — Clique restaura janela
    tray.on('click', () => {
        if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
        }
    });
    tray.on('double-click', () => {
        if (mainWindow) {
            mainWindow.show();
            mainWindow.focus();
        }
    });
  } catch (err) {
    console.error('Tray creation failed:', err);
    tray = null;
  }
}

// ============ SINGLE INSTANCE LOCK ============
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
    // Já existe uma instância rodando — sair imediatamente
    app.quit();
} else {
    // Segunda instância tentou abrir: focar janela existente
    app.on('second-instance', () => {
        if (mainWindow) {
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.show();
            mainWindow.focus();
        }
    });
}

// ============ APP LIFECYCLE ============
app.whenReady().then(() => {
    buildMenu();
    createWindow();
    createTray();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
});

// Quit real via menu ou tray "Sair"
app.on('before-quit', () => {
    isQuitting = true;
});

app.on('window-all-closed', () => {
    // No Windows/Linux: não sair se tray existe
    if (process.platform !== 'darwin' && !tray) {
        app.quit();
    }
});
