import { platform } from './platform.js';
import { settings } from './settings.js';
import { chunk, encodeWav, SAMPLE_RATE } from './audio.js';

export function fmtTime(sec, withHours = true) {
  if (sec == null || Number.isNaN(sec)) return '--:--';
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return withHours || h ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

function apiArgs() {
  const s = settings();
  return { apiKey: s.apiKey || undefined, baseUrl: s.baseUrl };
}

/** Speaker ids from the API → stable "Spreker N" labels within one transcript. */
export function speakerLabeler(existing = {}) {
  const map = { ...existing };
  return {
    map,
    label(id) {
      if (id == null || id === '') return null;
      if (!map[id]) map[id] = `Spreker ${Object.keys(map).length + 1}`;
      return map[id];
    },
  };
}

/** Transcribe one PCM chunk; returns segments with absolute times. */
export async function transcribeChunk(pcm, offset, labeler) {
  const s = settings();
  const res = await platform.transcribe({
    ...apiArgs(),
    audio: encodeWav(pcm),
    filename: `chunk-${Math.round(offset)}.wav`,
    mime: 'audio/wav',
    model: s.sttModel,
    language: s.language,
    diarize: s.diarize,
    timestamps: s.timestamps || s.diarize,
    contextBias: s.contextBias.split(/[,\n]/).map((t) => t.trim()).filter(Boolean),
  });
  const dur = pcm.length / SAMPLE_RATE;
  const segs = res.segments.length
    ? res.segments
    : [{ start: 0, end: dur, text: res.text.trim(), speaker: null }];
  return {
    language: res.language,
    segments: segs
      .filter((g) => g.text)
      .map((g) => ({
        start: (g.start ?? 0) + offset,
        end: (g.end ?? dur) + offset,
        text: g.text,
        speaker: labeler.label(g.speaker),
      })),
  };
}

/** Transcribe a whole recording/file in chunks. */
export async function transcribePcm(pcm, { onProgress, onSegments } = {}) {
  const parts = chunk(pcm, settings().chunkMinutes * 60);
  const labeler = speakerLabeler();
  const segments = [];
  let language = null;
  for (let i = 0; i < parts.length; i++) {
    onProgress?.(i, parts.length);
    const r = await transcribeChunk(parts[i].pcm, parts[i].offset, labeler);
    language = language || r.language;
    segments.push(...r.segments);
    onSegments?.(segments);
  }
  onProgress?.(parts.length, parts.length);
  return { segments, language, speakers: labeler.map };
}

/** Plain text transcript, used for the LLM and for TXT export. */
export function transcriptText(item, { timestamps = true, speakers = true } = {}) {
  return (item.segments || [])
    .map((g) => {
      const parts = [];
      if (timestamps) parts.push(`[${fmtTime(g.start)}]`);
      if (speakers && g.speaker) parts.push(`${speakerName(item, g.speaker)}:`);
      parts.push(g.text);
      return parts.join(' ');
    })
    .join('\n');
}

export function speakerName(item, label) {
  return item.speakerNames?.[label] || label;
}

/** Run the selected template through the Mistral LLM. Returns Markdown. */
export async function formatTranscript(item, tpl) {
  const s = settings();
  const meeting = item.meeting || {};
  const today = new Date(item.createdAt || Date.now()).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
  const fill = (text) =>
    text
      .replaceAll('{{titel}}', meeting.title || item.title || 'Vergadering')
      .replaceAll('{{datum}}', meeting.date || today)
      .replaceAll('{{aanwezigen}}', meeting.attendees?.trim() || '<namen afgeleid uit het gesprek, zie de regels hieronder>');

  let user = '';
  if (tpl.meeting) {
    user += `Titel: ${meeting.title || item.title || 'Vergadering'}\nDatum: ${meeting.date || today}\nAanwezigen: ${meeting.attendees?.trim() || 'niet opgegeven — leid ze af uit het gesprek'}\n`;
    user += meeting.agenda?.trim() ? `\nAgenda:\n${meeting.agenda.trim()}\n` : '\nAgenda: niet meegegeven — leid de agendapunten af uit het gesprek.\n';
  }
  if (item.instructions?.trim()) user += `\nExtra instructies: ${item.instructions.trim()}\n`;
  user += `\nTranscript:\n"""\n${transcriptText(item, { timestamps: s.timestamps, speakers: true })}\n"""`;

  return platform.chat({
    ...apiArgs(),
    model: s.llmModel,
    temperature: Number(s.llmTemperature),
    messages: [
      { role: 'system', content: fill(tpl.prompt) },
      { role: 'user', content: user },
    ],
  });
}

export async function testConnection(overrides) {
  return platform.listModels({ ...apiArgs(), ...overrides });
}
