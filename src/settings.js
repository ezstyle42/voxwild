import { platform } from './platform.js';
import { DEFAULT_TEMPLATES, PREVIOUS_PROMPTS } from './templates.js';
import { DEFAULT_BASE_URL } from '../shared/mistral-api.js';

export const DEFAULT_SETTINGS = {
  apiKey: '',
  baseUrl: DEFAULT_BASE_URL,
  sttModel: 'voxtral-mini-latest',
  llmModel: 'mistral-large-latest',
  llmTemperature: 0.2,
  language: 'nl',
  diarize: true,
  timestamps: true,
  contextBias: '',
  chunkMinutes: 10,
  liveChunkSeconds: 30,
  microphoneId: 'default',
  defaultTemplate: 'notulen',
  autoFormat: true,
  defaultExport: 'docx',
  templates: DEFAULT_TEMPLATES,
};

export const LANGUAGES = [
  ['auto', 'Automatisch herkennen'],
  ['nl', 'Nederlands'],
  ['en', 'Engels'],
  ['de', 'Duits'],
  ['fr', 'Frans'],
  ['es', 'Spaans'],
  ['it', 'Italiaans'],
  ['pt', 'Portugees'],
];

let current = structuredClone(DEFAULT_SETTINGS);

export function settings() {
  return current;
}

export async function loadSettings() {
  const saved = (await platform.loadSettings()) || {};
  current = { ...structuredClone(DEFAULT_SETTINGS), ...saved };
  // Make sure built-in templates exist even if an older settings file lacks them.
  const ids = new Set((current.templates || []).map((t) => t.id));
  current.templates = [...(current.templates || []), ...DEFAULT_TEMPLATES.filter((t) => !ids.has(t.id))];
  // Upgrade built-in prompts the user never edited to the current default text.
  current.templates = current.templates.map((t) => {
    const def = DEFAULT_TEMPLATES.find((d) => d.id === t.id);
    return def && (PREVIOUS_PROMPTS[t.id] || []).includes(t.prompt) ? { ...t, prompt: def.prompt } : t;
  });
  return current;
}

export async function saveSettings(next) {
  current = { ...current, ...next };
  await platform.saveSettings(current);
  return current;
}

export function template(id) {
  return current.templates.find((t) => t.id === id) || current.templates[0];
}
