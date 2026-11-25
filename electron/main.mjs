import { app, BrowserWindow, dialog, ipcMain, safeStorage, session, shell } from 'electron';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as mistral from '../shared/mistral-api.js';

const here = dirname(fileURLToPath(import.meta.url));
const isDev = process.argv.includes('--dev');
const DEV_URL = process.env.VOXWILD_DEV_URL || 'http://127.0.0.1:5180';

// Smoke tests run against a throwaway profile, never the user's real settings.
if (process.argv.includes('--smoke-test')) {
  app.setPath('userData', join(app.getPath('temp'), `voxwild-smoke-${process.pid}`));
}

const settingsFile = () => join(app.getPath('userData'), 'settings.json');
const storeDir = () => join(app.getPath('userData'), 'transcripts');

// ---------- Settings (API key encrypted with the OS keychain when available) ----------

async function loadSettings() {
  try {
    const raw = JSON.parse(await readFile(settingsFile(), 'utf8'));
    if (raw.apiKeyEnc) {
      try {
        raw.apiKey = safeStorage.decryptString(Buffer.from(raw.apiKeyEnc, 'base64'));
      } catch {
        raw.apiKey = '';
      }
    }
    delete raw.apiKeyEnc;
    return raw;
  } catch {
    return null; // first run: renderer applies defaults
  }
}

async function saveSettings(settings) {
  const copy = { ...settings };
  if (copy.apiKey && safeStorage.isEncryptionAvailable()) {
    copy.apiKeyEnc = safeStorage.encryptString(copy.apiKey).toString('base64');
    delete copy.apiKey;
  }
  await mkdir(dirname(settingsFile()), { recursive: true });
  await writeFile(settingsFile(), JSON.stringify(copy, null, 2), 'utf8');
  return true;
}

async function apiKeyFrom(args) {
  if (args?.apiKey) return args.apiKey;
  const s = await loadSettings();
  if (!s?.apiKey) throw new Error('Geen Mistral API-sleutel ingesteld. Open Instellingen.');
  return s.apiKey;
}

// ---------- Transcript store ----------

const safeId = (id) => String(id).replace(/[^a-zA-Z0-9_-]/g, '');

async function listItems() {
  await mkdir(storeDir(), { recursive: true });
  const files = (await readdir(storeDir())).filter((f) => f.endsWith('.json'));
  const items = [];
  for (const f of files) {
    try {
      const it = JSON.parse(await readFile(join(storeDir(), f), 'utf8'));
      items.push(it);
    } catch { /* skip broken file */ }
  }
  return items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

// ---------- Window ----------

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    title: 'Voxwild',
    icon: join(here, '..', 'build', 'icon.png'),
    backgroundColor: '#0e0f12',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  if (isDev) win.loadURL(DEV_URL);
  else win.loadFile(join(here, '..', 'dist', 'index.html'));

  // `--smoke-test`: load the UI, verify the bridge and quit (used in CI).
  if (process.argv.includes('--smoke-test')) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.message ?? ''));
    win.webContents.once('did-finish-load', async () => {
      const ok = await win.webContents
        .executeJavaScript(`new Promise(r => setTimeout(async () => {
          await window.voxwild.saveSettings({ apiKey: 'smoke-key', language: 'nl' });
          const back = await window.voxwild.loadSettings();
          r({ bridge: !!window.voxwild?.desktop, title: document.title, ui: !!document.getElementById('btnRec'), settingsRoundTrip: back.apiKey === 'smoke-key' && back.language === 'nl' });
        }, 1500))`)
        .catch((err) => ({ error: String(err) }));
      console.log('SMOKE', JSON.stringify(ok));
      try {
        const raw = JSON.parse(await readFile(settingsFile(), 'utf8'));
        console.log('SMOKE settings file', JSON.stringify({ keyStoredEncrypted: Boolean(raw.apiKeyEnc) && !raw.apiKey }));
      } catch { /* ignore */ }
      app.exit(ok.bridge && ok.ui && ok.settingsRoundTrip ? 0 : 1);
    });
  }
}

app.whenReady().then(() => {
  // Allow microphone access for live recording.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  ipcMain.handle('settings:load', () => loadSettings());
  ipcMain.handle('settings:save', (_e, s) => saveSettings(s));

  ipcMain.handle('store:list', () => listItems());
  ipcMain.handle('store:save', async (_e, item) => {
    await mkdir(storeDir(), { recursive: true });
    await writeFile(join(storeDir(), `${safeId(item.id)}.json`), JSON.stringify(item), 'utf8');
    return true;
  });
  ipcMain.handle('store:delete', async (_e, id) => {
    await rm(join(storeDir(), `${safeId(id)}.json`), { force: true });
    return true;
  });

  ipcMain.handle('mistral:models', async (_e, args) =>
    mistral.listModels({ apiKey: await apiKeyFrom(args), baseUrl: args?.baseUrl }));
  ipcMain.handle('mistral:transcribe', async (_e, args) =>
    mistral.transcribe({ ...args, apiKey: await apiKeyFrom(args) }));
  ipcMain.handle('mistral:chat', async (_e, args) =>
    mistral.chat({ ...args, apiKey: await apiKeyFrom(args) }));

  ipcMain.handle('file:save', async (e, { defaultName, filters, data }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: defaultName, filters });
    if (canceled || !filePath) return null;
    await writeFile(filePath, typeof data === 'string' ? data : Buffer.from(data));
    return filePath;
  });

  ipcMain.handle('file:pdf', async (e, { html, defaultName }) => {
    const win = BrowserWindow.fromWebContents(e.sender);
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: defaultName,
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return null;
    const pdfWin = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
    await pdfWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const pdf = await pdfWin.webContents.printToPDF({ pageSize: 'A4', printBackground: true });
    pdfWin.destroy();
    await writeFile(filePath, pdf);
    return filePath;
  });

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    dataPath: app.getPath('userData'),
    encryption: safeStorage.isEncryptionAvailable(),
  }));
  ipcMain.handle('app:openDataFolder', () => shell.openPath(app.getPath('userData')));

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
