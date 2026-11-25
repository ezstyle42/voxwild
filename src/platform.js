// One API for the renderer: the Electron bridge when running as the desktop
// app, a browser fallback (localStorage + direct fetch + downloads) otherwise.
import * as mistral from '../shared/mistral-api.js';

const bridge = typeof window !== 'undefined' ? window.voxwild : undefined;
export const isDesktop = Boolean(bridge?.desktop);

const LS_SETTINGS = 'voxwild.settings';
const LS_ITEMS = 'voxwild.items';

function download(name, data, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'application/octet-stream' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return name;
}

const browser = {
  async loadSettings() {
    try { return JSON.parse(localStorage.getItem(LS_SETTINGS)); } catch { return null; }
  },
  async saveSettings(s) { localStorage.setItem(LS_SETTINGS, JSON.stringify(s)); return true; },
  async listItems() {
    try { return JSON.parse(localStorage.getItem(LS_ITEMS)) || []; } catch { return []; }
  },
  async saveItem(item) {
    const items = (await browser.listItems()).filter((i) => i.id !== item.id);
    items.unshift(item);
    try {
      localStorage.setItem(LS_ITEMS, JSON.stringify(items));
    } catch {
      // localStorage full: keep the newest 20 transcripts
      localStorage.setItem(LS_ITEMS, JSON.stringify(items.slice(0, 20)));
    }
    return true;
  },
  async deleteItem(id) {
    const items = (await browser.listItems()).filter((i) => i.id !== id);
    localStorage.setItem(LS_ITEMS, JSON.stringify(items));
    return true;
  },
  listModels: (args) => mistral.listModels(args),
  transcribe: (args) => mistral.transcribe(args),
  chat: (args) => mistral.chat(args),
  async saveFile({ defaultName, data, mime }) { return download(defaultName, data, mime); },
  async savePdf({ html }) {
    const w = window.open('', '_blank');
    if (!w) return null;
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
    return 'print';
  },
  async info() {
    return { version: 'browser', platform: 'web', dataPath: 'localStorage', encryption: false };
  },
  async openDataFolder() {},
};

export const platform = isDesktop ? bridge : browser;
