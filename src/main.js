import './styles.css';
import './app.css';
import { isDesktop, platform } from './platform.js';
import { LANGUAGES, loadSettings, saveSettings, settings, template } from './settings.js';
import { decodeFile, encodeWav, listMicrophones, Recorder, SAMPLE_RATE } from './audio.js';
import { fmtTime, formatTranscript, speakerLabeler, speakerName, transcribeChunk, transcribePcm, transcriptText } from './transcribe.js';
import { consentFooter, consentLine, exportItem, renderMarkdown } from './export.js';
import { openSettings } from './settings-ui.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const state = {
  items: [],
  selectedId: null,
  view: 'verbatim',
  recorder: null,
  recItemId: null,
};
const pcmById = new Map(); // in-memory audio per item (not persisted)
const audioUrlById = new Map();
let queue = Promise.resolve();

const selected = () => state.items.find((i) => i.id === state.selectedId) || null;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// ---------------------------------------------------------------- toast
let toastTimer;
function toast(msg, err = false) {
  const t = $('toast');
  t.textContent = msg;
  t.className = 'toast' + (err ? ' err' : '');
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), err ? 7000 : 3200);
}

function requireKey() {
  if (settings().apiKey) return true;
  toast('Stel eerst je Mistral API-sleutel in via Instellingen.', true);
  openSettingsModal('verbinding');
  return false;
}

// ---------------------------------------------------------------- persistence
const persistTimers = new Map();
function persist(item, now = false) {
  clearTimeout(persistTimers.get(item.id));
  const run = () => platform.saveItem(stripRuntime(item)).catch((e) => console.error(e));
  if (now) return run();
  persistTimers.set(item.id, setTimeout(run, 400));
}
const stripRuntime = (item) => ({ ...item, status: ['transcribing', 'formatting', 'recording', 'decoding'].includes(item.status) ? 'error' : item.status, error: ['transcribing', 'formatting', 'recording', 'decoding'].includes(item.status) ? 'Onderbroken' : item.error });

function update(item, patch) {
  Object.assign(item, patch);
  persist(item);
  renderList();
  if (item.id === state.selectedId) renderDoc();
}

// ---------------------------------------------------------------- list
const STATUS = {
  decoding: ['busy', 'Bestand inlezen'],
  recording: ['rec', 'Opname loopt'],
  transcribing: ['busy', 'Transcriberen…'],
  formatting: ['busy', 'Opmaak genereren…'],
  done: ['ok', ''],
  ready: ['', 'Klaar'],
  error: ['err', 'Fout'],
};

function renderList() {
  const box = $('files');
  if (!state.items.length) {
    box.innerHTML = '<div class="empty-list">Nog geen bronnen. Neem iets op of upload een bestand.</div>';
    return;
  }
  box.innerHTML = state.items
    .map((it) => {
      const [dot, label] = STATUS[it.status] || ['', ''];
      const sub = label || new Date(it.createdAt).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' }) + ' · ' + (template(it.templateId)?.name || '');
      return `<div class="file ${it.id === state.selectedId ? 'on' : ''}" data-id="${it.id}">
        <span class="dot ${dot}"></span>
        <span class="name">${esc(it.title)}<small>${esc(sub)}</small></span>
        <span class="dur">${it.duration ? fmtTime(it.duration, false) : ''}</span>
        <button class="del" data-del="${it.id}" title="Verwijderen">✕</button>
      </div>`;
    })
    .join('');
}

$('files').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) {
    e.stopPropagation();
    const id = del.dataset.del;
    if (id === state.recItemId) return toast('Stop eerst de opname.', true);
    if (!confirm('Dit transcript verwijderen?')) return;
    state.items = state.items.filter((i) => i.id !== id);
    pcmById.delete(id);
    await platform.deleteItem(id);
    if (state.selectedId === id) state.selectedId = state.items[0]?.id || null;
    renderAll();
    return;
  }
  const row = e.target.closest('.file');
  if (row) select(row.dataset.id);
});

function select(id) {
  state.selectedId = id;
  loadAudio();
  renderAll();
}

// ---------------------------------------------------------------- document
function speakerClass(item, label) {
  const keys = Object.values(item.speakers || {});
  const i = keys.indexOf(label);
  return 's' + ((i >= 0 ? i : 0) % 6 + 1);
}

function renderDoc() {
  const it = selected();
  $('emptyState').hidden = Boolean(it);
  $('docContent').hidden = !it;
  $('crumb').textContent = it ? it.title : 'Nieuw transcript';
  const tpl = template(it?.templateId || settings().defaultTemplate);
  $('tabTplName').textContent = tpl.name;
  if (!it) return;

  if (document.activeElement !== $('docTitle')) $('docTitle').value = it.title;
  const speakers = Object.keys(it.speakers || {}).length;
  const lang = LANGUAGES.find(([k]) => k === it.language)?.[1] || it.language;
  $('docSub').textContent = [
    it.source === 'recording' ? 'Live opname' : it.fileName,
    it.duration ? fmtTime(it.duration) : null,
    speakers ? `${speakers} spreker${speakers > 1 ? 's' : ''}` : null,
    lang || null,
    it.consent ? `✓ toestemming bevestigd om ${new Date(it.consent.confirmedAt).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })}` : null,
  ].filter(Boolean).join(' · ');

  // status
  const st = $('status');
  if (['transcribing', 'formatting', 'decoding', 'recording'].includes(it.status)) {
    const pct = it.progress != null ? `<div class="bar-prog"><i style="width:${Math.round(it.progress * 100)}%"></i></div>` : '';
    st.innerHTML = `<div class="status-line"><span class="spinner"></span><span>${esc(STATUS[it.status][1])}${it.progressText ? ' ' + esc(it.progressText) : ''}</span>${pct}</div>`;
  } else if (it.status === 'error') {
    st.innerHTML = `<div class="status-line err">⚠ ${esc(it.error || 'Er ging iets mis.')}</div>`;
  } else st.innerHTML = '';

  // verbatim
  const showTs = settings().timestamps;
  const segs = it.segments || [];
  const ver = $('verbatim');
  if (!segs.length) {
    ver.innerHTML = it.status === 'recording' || it.status === 'transcribing'
      ? '<p class="formatted-empty">De tekst verschijnt hier zodra het eerste fragment is verwerkt…</p>'
      : '<p class="formatted-empty">Nog geen transcript.</p>';
  } else {
    const live = it.status === 'recording';
    ver.innerHTML = segs
      .map((g, i) => `<div class="seg ${showTs ? '' : 'no-ts'} ${live && i === segs.length - 1 ? 'live' : ''}" data-i="${i}">
        <span class="ts" data-seek="${g.start}">${fmtTime(g.start)}</span>
        <span class="who ${g.speaker ? speakerClass(it, g.speaker) : ''}" data-speaker="${esc(g.speaker || '')}" title="Klik om de naam te wijzigen">${esc(g.speaker ? speakerName(it, g.speaker) : '')}</span>
        <p contenteditable="true" spellcheck="false">${esc(g.text)}</p>
      </div>`)
      .join('');
    if (live) $('doc').scrollTop = $('doc').scrollHeight;
  }

  // formatted
  const f = $('formatted');
  if (it.formatted) f.innerHTML = renderMarkdown(it.formatted + consentFooter(it));
  else if (!template(it.templateId).prompt) f.innerHTML = '<p class="formatted-empty">Dit sjabloon is letterlijk 1:1 — er is geen opgemaakte versie. Kies een ander sjabloon rechts, bijvoorbeeld Notulen.</p>';
  else f.innerHTML = `<p class="formatted-empty">${it.status === 'formatting' ? 'Bezig met opmaken…' : 'Nog geen opgemaakte versie. Klik rechts op “Opmaak genereren”.'}</p>`;

  renderPanel();
}

$('docTitle').addEventListener('input', (e) => {
  const it = selected();
  if (!it) return;
  it.title = e.target.value || 'Naamloos';
  $('crumb').textContent = it.title;
  persist(it);
  renderList();
});

$('verbatim').addEventListener('focusout', (e) => {
  const p = e.target.closest('.seg p');
  const it = selected();
  if (!p || !it) return;
  const i = Number(p.parentElement.dataset.i);
  if (it.segments[i] && it.segments[i].text !== p.textContent) {
    it.segments[i].text = p.textContent;
    persist(it);
  }
});

$('verbatim').addEventListener('click', (e) => {
  const ts = e.target.closest('[data-seek]');
  if (ts) {
    const a = $('audio');
    if (a.src) { a.currentTime = Number(ts.dataset.seek); a.play(); }
    return;
  }
  const who = e.target.closest('.who');
  const it = selected();
  if (who && who.dataset.speaker && it) {
    const label = who.dataset.speaker;
    const input = document.createElement('input');
    input.className = 'input';
    input.value = speakerName(it, label);
    who.replaceChildren(input);
    input.focus();
    input.select();
    const done = () => {
      it.speakerNames = { ...(it.speakerNames || {}), [label]: input.value.trim() || label };
      persist(it);
      renderDoc();
    };
    input.addEventListener('blur', done, { once: true });
    input.addEventListener('keydown', (k) => { if (k.key === 'Enter') input.blur(); if (k.key === 'Escape') { input.value = speakerName(it, label); input.blur(); } });
  }
});

function setView(v) {
  state.view = v;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.view === v));
  $('center').classList.toggle('show-formatted', v === 'formatted');
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

$('btnCopy').addEventListener('click', async () => {
  const it = selected();
  if (!it) return;
  const body = state.view === 'formatted' && it.formatted ? it.formatted : transcriptText(it, { timestamps: settings().timestamps });
  const text = body + (consentLine(it) ? `\n\n---\n${consentLine(it)}` : '');
  await navigator.clipboard.writeText(text);
  toast('Gekopieerd naar het klembord.');
});

// ---------------------------------------------------------------- right panel
function renderPanel() {
  const s = settings();
  const it = selected();
  const tplId = it?.templateId || s.defaultTemplate;
  const sel = $('tplSelect');
  sel.innerHTML = s.templates.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  sel.value = tplId;
  const tpl = template(tplId);
  $('tplDesc').textContent = tpl.description || '';
  $('meetingFields').hidden = !tpl.meeting;

  const m = it?.meeting || {};
  for (const [id, key] of [['mTitle', 'title'], ['mDate', 'date'], ['mAttendees', 'attendees'], ['mAgenda', 'agenda']]) {
    if (document.activeElement !== $(id)) $(id).value = m[key] || '';
  }
  if (document.activeElement !== $('instructions')) $('instructions').value = it?.instructions || '';

  $('langSelect').value = s.language;
  $('swDiarize').classList.toggle('on', s.diarize);
  $('swTimestamps').classList.toggle('on', s.timestamps);

  const busy = it && ['transcribing', 'formatting', 'decoding', 'recording'].includes(it.status);
  $('btnFormat').disabled = !it || busy || !it.segments?.length || !tpl.prompt;
  $('btnFormat').textContent = it?.formatted ? 'Opmaak opnieuw genereren' : 'Opmaak genereren';
  $('btnRetranscribe').disabled = !it || busy || !pcmById.has(it.id);
  document.querySelectorAll('#exportBtns .btn, #btnExport').forEach((b) => (b.disabled = !it || !it.segments?.length));
}

$('langSelect').innerHTML = LANGUAGES.map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('langSelect').addEventListener('change', (e) => saveSettings({ language: e.target.value }));
$('swDiarize').addEventListener('click', async () => { await saveSettings({ diarize: !settings().diarize }); renderPanel(); });
$('swTimestamps').addEventListener('click', async () => { await saveSettings({ timestamps: !settings().timestamps }); renderDoc(); });

$('tplSelect').addEventListener('change', (e) => {
  const it = selected();
  if (it) {
    const changed = it.templateId !== e.target.value;
    it.templateId = e.target.value;
    if (changed) { it.formatted = ''; }
    persist(it);
    renderAll();
    if (changed && template(it.templateId).prompt && it.status === 'done') setView('formatted');
  } else {
    saveSettings({ defaultTemplate: e.target.value }).then(renderAll);
  }
});

for (const [id, key] of [['mTitle', 'title'], ['mDate', 'date'], ['mAttendees', 'attendees'], ['mAgenda', 'agenda']]) {
  $(id).addEventListener('input', (e) => {
    const it = selected();
    if (!it) return;
    it.meeting = { ...(it.meeting || {}), [key]: e.target.value };
    persist(it);
  });
}
$('instructions').addEventListener('input', (e) => {
  const it = selected();
  if (!it) return;
  it.instructions = e.target.value;
  persist(it);
});

$('btnFormat').addEventListener('click', () => {
  const it = selected();
  if (it && requireKey()) enqueue(() => runFormat(it));
});
$('btnRetranscribe').addEventListener('click', () => {
  const it = selected();
  if (it && requireKey()) enqueue(() => runTranscription(it));
});

document.querySelectorAll('#exportBtns .btn').forEach((b) => b.addEventListener('click', () => doExport(b.dataset.kind)));
$('btnExport').addEventListener('click', () => doExport(settings().defaultExport));

async function doExport(kind) {
  const it = selected();
  if (!it) return;
  try {
    const view = state.view === 'formatted' && it.formatted ? 'formatted' : 'verbatim';
    const path = await exportItem(it, kind, view);
    if (path === 'print') toast('Afdrukvenster geopend — kies daar "Opslaan als PDF".');
    else if (path) toast(`Geëxporteerd als ${kind.toUpperCase()}: ${path}`);
  } catch (e) {
    console.error(e);
    toast('Exporteren mislukt: ' + e.message, true);
  }
}

// ---------------------------------------------------------------- jobs
function enqueue(job) {
  queue = queue.then(job).catch((e) => console.error(e));
  return queue;
}

function newItem(patch) {
  const s = settings();
  const item = {
    id: newId(),
    createdAt: Date.now(),
    status: 'ready',
    segments: [],
    speakers: {},
    speakerNames: {},
    templateId: s.defaultTemplate,
    meeting: { date: new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' }) },
    instructions: '',
    formatted: '',
    ...patch,
  };
  state.items.unshift(item);
  persist(item, true);
  return item;
}

async function runTranscription(item) {
  const pcm = pcmById.get(item.id);
  if (!pcm) return;
  update(item, { status: 'transcribing', progress: 0, progressText: '', error: '', segments: [], formatted: '' });
  try {
    const res = await transcribePcm(pcm, {
      onProgress: (i, n) => update(item, { progress: i / n, progressText: n > 1 ? `(deel ${Math.min(i + 1, n)} van ${n})` : '' }),
      onSegments: (segments) => update(item, { segments: [...segments] }),
    });
    update(item, { segments: res.segments, speakers: res.speakers, language: res.language, status: 'done', progress: null, progressText: '' });
    if (settings().autoFormat && template(item.templateId).prompt) await runFormat(item);
  } catch (e) {
    console.error(e);
    update(item, { status: 'error', error: friendlyError(e), progress: null });
  }
}

async function runFormat(item) {
  const tpl = template(item.templateId);
  if (!tpl.prompt || !item.segments?.length) return;
  update(item, { status: 'formatting', progress: null, error: '' });
  if (item.id === state.selectedId) setView('formatted');
  try {
    const md = await formatTranscript(item, tpl);
    update(item, { formatted: md.trim(), formattedTemplateId: tpl.id, status: 'done' });
  } catch (e) {
    console.error(e);
    update(item, { status: 'error', error: friendlyError(e) });
  }
}

function friendlyError(e) {
  const msg = e?.message || String(e);
  if (/401|unauthori/i.test(msg)) return 'De Mistral API-sleutel is ongeldig. Controleer hem in Instellingen.';
  if (/Failed to fetch|NetworkError|CORS/i.test(msg)) return isDesktop ? 'Geen verbinding met Mistral. Controleer je internetverbinding.' : 'De browser kon Mistral niet bereiken (mogelijk CORS). Gebruik de desktopapp voor transcriptie.';
  if (/API-sleutel/.test(msg)) return msg;
  return msg.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

// ---------------------------------------------------------------- upload
$('drop').addEventListener('click', () => $('fileInput').click());
$('drop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') $('fileInput').click(); });
$('emptyUpload').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', (e) => { addFiles([...e.target.files]); e.target.value = ''; });
['dragenter', 'dragover'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); $('drop').classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => document.addEventListener(ev, (e) => { e.preventDefault(); if (ev === 'drop' || e.target === document.documentElement) $('drop').classList.remove('over'); }));
document.addEventListener('drop', (e) => addFiles([...(e.dataTransfer?.files || [])]));

// ---------------------------------------------------------------- upload consent
// Recordings made outside Voxwild need the same explicit consent before upload.
const UPLOAD_CONSENT_TEXT = 'Iedereen die in deze opname te horen is, is akkoord met audio opname en transcriptie';
const fmtSize = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(b / 1048576)) + ' MB');

function confirmUploadConsent(files) {
  const ov = $('uploadConsentOverlay');
  const check = $('ucCheck');
  $('ucFiles').innerHTML = files.map((f) => `<li><span>${esc(f.name)}</span><small>${fmtSize(f.size)}</small></li>`).join('');
  $('ucPlural').hidden = files.length < 2;
  check.checked = false;
  const sync = () => {
    $('ucOk').disabled = !check.checked;
    $('ucConsent').classList.toggle('ok', check.checked);
    $('ucNote').textContent = check.checked ? 'Bevestigd' : 'Verplicht — vink aan om door te gaan';
  };
  sync();
  ov.hidden = false;
  setTimeout(() => check.focus(), 0);
  return new Promise((resolve) => {
    const done = (ok) => {
      ov.hidden = true;
      check.removeEventListener('change', sync);
      $('ucOk').removeEventListener('click', onOk);
      $('ucCancel').removeEventListener('click', onCancel);
      document.removeEventListener('keydown', onKey, true);
      resolve(ok ? new Date() : null);
    };
    const onOk = () => check.checked && done(true);
    const onCancel = () => done(false);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); done(false); }
      if (e.key === 'Enter' && check.checked) { e.preventDefault(); done(true); }
    };
    check.addEventListener('change', sync);
    $('ucOk').addEventListener('click', onOk);
    $('ucCancel').addEventListener('click', onCancel);
    document.addEventListener('keydown', onKey, true);
  });
}

async function addFiles(files) {
  const audio = files.filter((f) => /^(audio|video)\//.test(f.type) || /\.(mp3|wav|m4a|ogg|oga|flac|opus|webm|aac|mp4|m4v|mov)$/i.test(f.name));
  if (!audio.length) return files.length && toast('Geen ondersteund audio- of videobestand gevonden.', true);
  if (!requireKey()) return;
  if (!$('uploadConsentOverlay').hidden) return; // a confirmation is already open
  const consentAt = await confirmUploadConsent(audio);
  if (!consentAt) return toast('Upload geannuleerd — er is geen toestemming bevestigd.');
  const consent = { text: UPLOAD_CONSENT_TEXT, confirmedAt: consentAt.toISOString(), scope: 'upload' };
  for (const file of audio) {
    const isVideo = /^video\//.test(file.type) || /\.(mp4|m4v|mov)$/i.test(file.name);
    const item = newItem({ title: file.name.replace(/\.[^.]+$/, ''), fileName: file.name, source: isVideo ? 'video' : 'upload', status: 'decoding', consent });
    audioUrlById.set(item.id, URL.createObjectURL(file));
    state.selectedId = item.id;
    renderAll();
    loadAudio();
    enqueue(async () => {
      try {
        update(item, { progress: 0, progressText: isVideo ? '— audio uit de video halen' : '' });
        const pcm = await decodeFile(file, (f) => update(item, { progress: f }));
        if (!pcm.length) throw new Error('Geen audio gevonden in dit bestand.');
        pcmById.set(item.id, pcm);
        update(item, { duration: pcm.length / SAMPLE_RATE, progress: null, progressText: '' });
        await runTranscription(item);
      } catch (e) {
        console.error(e);
        const detail = /^(Geen|Deze|Dit|Alleen|MP4|Onbekende)/.test(e?.message || '') ? e.message : 'Probeer MP3, WAV, M4A, OGG, FLAC of MP4.';
        update(item, { status: 'error', progress: null, error: `Dit bestand kon niet worden ingelezen. ${detail}` });
      }
    });
  }
}

// ---------------------------------------------------------------- recording
const WAVE_BARS = 40;
$('wave').innerHTML = '<i></i>'.repeat(WAVE_BARS);
const bars = [...$('wave').children];
function idleWave() { bars.forEach((b, i) => (b.style.height = 3 + Math.abs(Math.sin(i * 0.9)) * 4 + 'px')); }
idleWave();

let meterRaf, clockTimer;
function meter() {
  const r = state.recorder;
  if (!r?.analyser) return;
  const data = new Uint8Array(r.analyser.frequencyBinCount);
  r.analyser.getByteTimeDomainData(data);
  const step = Math.floor(data.length / WAVE_BARS);
  bars.forEach((b, i) => {
    let peak = 0;
    for (let j = 0; j < step; j++) peak = Math.max(peak, Math.abs(data[i * step + j] - 128));
    b.style.height = 3 + Math.min(1, (peak / 128) * 2.2) * 33 + 'px';
  });
  meterRaf = requestAnimationFrame(meter);
}

function setRecUi(mode) {
  const card = $('recCard');
  card.classList.toggle('idle', mode === 'idle');
  $('btnRec').classList.toggle('idle', mode === 'idle');
  $('btnRec').title = mode === 'idle' ? 'Opname starten' : 'Opname stoppen';
  $('btnRec').setAttribute('aria-label', $('btnRec').title);
  $('recState').textContent = { idle: 'KLAAR OM OP TE NEMEN', rec: '● OPNAME LOOPT', paused: '❚❚ GEPAUZEERD' }[mode];
  $('btnPause').hidden = mode === 'idle';
  $('btnPause').textContent = mode === 'paused' ? 'Hervatten' : 'Pauzeren';
  $('emptyRec').textContent = mode === 'idle' ? '● Opname starten' : '■ Opname stoppen';
  renderConsent();
}

// ---------------------------------------------------------------- recording consent
// Recording is only possible after explicit consent. It is confirmed per recording:
// locked while recording, reset after stopping, and stored with the transcript.
const CONSENT_TEXT = 'Iedereen in de ruimte is akkoord met audio opname';

function renderConsent() {
  const checked = $('consentCheck').checked;
  const recording = Boolean(state.recorder);
  const locked = !checked && !recording;
  $('recCard').classList.toggle('locked', locked);
  $('emptyRec').classList.toggle('locked', locked);
  $('consent').classList.toggle('ok', checked);
  $('consent').classList.toggle('fixed', recording);
  $('consentCheck').disabled = recording;
  if (!recording) {
    $('recState').textContent = checked ? 'KLAAR OM OP TE NEMEN' : 'TOESTEMMING VEREIST';
    $('consentNote').textContent = checked ? 'Bevestigd — je kunt nu opnemen' : 'Verplicht — vink aan voordat je gaat opnemen';
    $('btnRec').title = checked ? 'Opname starten' : 'Bevestig eerst de toestemming hierboven';
    $('btnRec').setAttribute('aria-label', $('btnRec').title);
  }
}

function nudgeConsent() {
  const c = $('consent');
  c.classList.remove('nudge');
  void c.offsetWidth; // restart animation
  c.classList.add('nudge');
  setTimeout(() => c.classList.remove('nudge'), 600);
  $('consentCheck').focus();
  toast('Vink eerst aan dat iedereen in de ruimte akkoord is met de audio-opname.', true);
}

$('consentCheck').addEventListener('change', renderConsent);
renderConsent();

async function toggleRecording() {
  if (state.recorder) return stopRecording();
  if (!$('consentCheck').checked) return nudgeConsent();
  if (!requireKey()) return;
  const s = settings();
  const when = new Date();
  const item = newItem({
    title: 'Opname ' + when.toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }),
    source: 'recording',
    status: 'recording',
    consent: { text: CONSENT_TEXT, confirmedAt: when.toISOString(), scope: 'recording' },
  });
  const labeler = speakerLabeler();
  let chunkQueue = Promise.resolve();
  const rec = new Recorder({
    deviceId: s.microphoneId,
    chunkSeconds: s.liveChunkSeconds,
    onChunk: ({ offset, pcm }) => {
      chunkQueue = chunkQueue.then(async () => {
        try {
          const r = await transcribeChunk(pcm, offset, labeler);
          item.segments.push(...r.segments);
          item.speakers = { ...labeler.map };
          item.language = item.language || r.language;
          update(item, {});
        } catch (e) {
          console.error(e);
          toast('Fragment kon niet worden getranscribeerd: ' + friendlyError(e), true);
        }
      });
    },
  });
  try {
    await rec.start();
  } catch (e) {
    console.error(e);
    state.items = state.items.filter((i) => i.id !== item.id);
    platform.deleteItem(item.id);
    renderAll();
    return toast('Geen toegang tot de microfoon. Controleer de rechten van je systeem.', true);
  }
  rec.chunkQueue = () => chunkQueue;
  state.recorder = rec;
  state.recItemId = item.id;
  state.selectedId = item.id;
  $('micLabel').textContent = '🎙 ' + rec.label;
  setRecUi('rec');
  $('consentNote').textContent = `Bevestigd om ${when.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' })} — geldt voor deze opname`;
  setView('verbatim');
  renderAll();
  meter();
  clockTimer = setInterval(() => {
    $('recTime').textContent = fmtTime(rec.seconds, false);
    item.duration = rec.seconds;
  }, 250);
}

async function stopRecording() {
  const rec = state.recorder;
  const item = state.items.find((i) => i.id === state.recItemId);
  state.recorder = null;
  state.recItemId = null;
  cancelAnimationFrame(meterRaf);
  clearInterval(clockTimer);
  idleWave();
  $('consentCheck').checked = false; // a new recording needs new consent
  setRecUi('idle');
  const pcm = await rec.stop();
  $('recTime').textContent = '00:00';
  if (!item) return;
  pcmById.set(item.id, pcm);
  audioUrlById.set(item.id, URL.createObjectURL(new Blob([encodeWav(pcm)], { type: 'audio/wav' })));
  update(item, { status: 'transcribing', duration: pcm.length / SAMPLE_RATE, progressText: '(laatste fragment)' });
  loadAudio();
  await rec.chunkQueue();
  update(item, { status: 'done', progressText: '' });
  if (settings().autoFormat && template(item.templateId).prompt && item.segments.length) enqueue(() => runFormat(item));
}

$('btnRec').addEventListener('click', toggleRecording);
$('emptyRec').addEventListener('click', toggleRecording);
$('btnPause').addEventListener('click', () => {
  const r = state.recorder;
  if (!r) return;
  if (r.paused) { r.resume(); setRecUi('rec'); } else { r.pause(); setRecUi('paused'); }
});

// ---------------------------------------------------------------- player
function loadAudio() {
  const a = $('audio');
  const url = selected() && audioUrlById.get(selected().id);
  if (url) { if (a.src !== url) a.src = url; } else { a.removeAttribute('src'); a.load(); }
  $('player').classList.toggle('off', !url);
  $('btnPlay').textContent = '▶';
  $('tCur').textContent = '00:00';
  $('tDur').textContent = selected()?.duration ? fmtTime(selected().duration, false) : '00:00';
  $('trackFill').style.width = '0%';
}
$('btnPlay').addEventListener('click', () => { const a = $('audio'); a.paused ? a.play() : a.pause(); });
$('audio').addEventListener('play', () => ($('btnPlay').textContent = '❚❚'));
$('audio').addEventListener('pause', () => ($('btnPlay').textContent = '▶'));
$('audio').addEventListener('timeupdate', () => {
  const a = $('audio');
  $('tCur').textContent = fmtTime(a.currentTime, false);
  if (a.duration && Number.isFinite(a.duration)) {
    $('tDur').textContent = fmtTime(a.duration, false);
    $('trackFill').style.width = (a.currentTime / a.duration) * 100 + '%';
  }
});
$('track').addEventListener('click', (e) => {
  const a = $('audio');
  if (!a.duration) return;
  const r = e.currentTarget.getBoundingClientRect();
  a.currentTime = ((e.clientX - r.left) / r.width) * a.duration;
});
const RATES = [1, 1.25, 1.5, 2, 0.75];
$('btnRate').addEventListener('click', () => {
  const a = $('audio');
  a.playbackRate = RATES[(RATES.indexOf(a.playbackRate) + 1) % RATES.length];
  $('btnRate').textContent = String(a.playbackRate).replace('.', ',') + '×';
});

// ---------------------------------------------------------------- settings
function openSettingsModal(tab) {
  openSettings($('settingsOverlay'), {
    tab,
    microphones: listMicrophones,
    onSaved: () => { toast('Instellingen opgeslagen.'); renderAll(); },
  });
}
$('btnSettings').addEventListener('click', () => openSettingsModal());

// ---------------------------------------------------------------- boot
function renderAll() {
  renderList();
  renderDoc();
  renderPanel();
}

async function boot() {
  $('modeBadge').hidden = isDesktop;
  await loadSettings();
  state.items = (await platform.listItems()) || [];
  state.selectedId = state.items[0]?.id || null;
  const mics = await listMicrophones();
  const mic = mics.find((m) => m.deviceId === settings().microphoneId);
  if (mic?.label) $('micLabel').textContent = '🎙 ' + mic.label;
  renderAll();
  if (selected()?.formatted) setView('formatted');
  if (!settings().apiKey && isDesktop) {
    // first run on desktop: point the user at the settings
    setTimeout(() => openSettingsModal('verbinding'), 300);
  }
}

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); openSettingsModal(); }
});

boot();
