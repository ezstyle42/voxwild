// Mistral HTTP client. Plain fetch/FormData/Blob, so it runs both in the
// Electron main process (Node 22+) and in a browser.

export const DEFAULT_BASE_URL = 'https://api.mistral.ai/v1';

function base(url) {
  return (url || DEFAULT_BASE_URL).replace(/\/+$/, '');
}

async function failure(res) {
  let detail = '';
  try {
    const body = await res.json();
    detail = body?.message || body?.detail || JSON.stringify(body);
    if (typeof detail !== 'string') detail = JSON.stringify(detail);
  } catch {
    try { detail = await res.text(); } catch { /* ignore */ }
  }
  const err = new Error(`Mistral ${res.status}: ${detail || res.statusText}`);
  err.status = res.status;
  err.detail = detail;
  return err;
}

/** GET /models — used to test the API key and fill the model pickers. */
export async function listModels({ apiKey, baseUrl }) {
  const res = await fetch(`${base(baseUrl)}/models`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw await failure(res);
  const json = await res.json();
  return (json.data || []).map((m) => ({
    id: m.id,
    name: m.name || m.id,
    audio: Boolean(m.audio_transcription_capabilities) || /voxtral/i.test(m.id),
    chat: Boolean(m.capabilities?.completion_chat),
  }));
}

/**
 * POST /audio/transcriptions (Voxtral), multipart.
 * audio: ArrayBuffer | Uint8Array; returns { text, language, segments[] }.
 */
export async function transcribe({ apiKey, baseUrl, audio, filename, mime, model, language, diarize, timestamps, contextBias }) {
  const send = async (withLanguage) => {
    const form = new FormData();
    form.append('model', model);
    form.append('file', new Blob([audio], { type: mime || 'audio/wav' }), filename || 'audio.wav');
    if (withLanguage && language && language !== 'auto') form.append('language', language);
    if (timestamps) form.append('timestamp_granularities', 'segment');
    if (diarize) form.append('diarize', 'true');
    for (const term of contextBias || []) form.append('context_bias', term);
    return fetch(`${base(baseUrl)}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
  };

  let res = await send(true);
  // Some model versions refuse `language` together with timestamps; retry without it.
  if (!res.ok && res.status >= 400 && res.status < 500 && language && language !== 'auto') {
    const err = await failure(res);
    if (/language/i.test(err.detail || '')) res = await send(false);
    else throw err;
  }
  if (!res.ok) throw await failure(res);
  const json = await res.json();
  return {
    text: json.text || '',
    language: json.language || null,
    segments: (json.segments || []).map((s) => ({
      start: s.start ?? null,
      end: s.end ?? null,
      text: (s.text || '').trim(),
      speaker: s.speaker_id ?? null,
    })),
  };
}

/** POST /chat/completions; returns the assistant message text. */
export async function chat({ apiKey, baseUrl, model, messages, temperature }) {
  const res = await fetch(`${base(baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, temperature }),
  });
  if (!res.ok) throw await failure(res);
  const json = await res.json();
  const content = json.choices?.[0]?.message?.content;
  if (Array.isArray(content)) return content.map((c) => c.text || '').join('');
  return content || '';
}
