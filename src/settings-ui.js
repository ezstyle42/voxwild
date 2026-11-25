// Instellingen-venster. Works on a draft copy; "Opslaan" persists it
// (Electron: settings.json in the user data folder, API key OS-encrypted).
import { isDesktop, platform } from './platform.js';
import { DEFAULT_SETTINGS, LANGUAGES, saveSettings, settings } from './settings.js';
import { DEFAULT_TEMPLATES } from './templates.js';
import { DEFAULT_BASE_URL } from '../shared/mistral-api.js';
import { testConnection } from './transcribe.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const TABS = [
  ['verbinding', 'Mistral-verbinding'],
  ['modellen', 'Modellen'],
  ['transcriptie', 'Transcriptie'],
  ['uitvoer', 'Uitvoer'],
  ['sjablonen', 'Sjablonen'],
  ['over', 'Over Voxwild'],
];

const EXPORTS = [['docx', 'Word (DOCX)'], ['pdf', 'PDF'], ['md', 'Markdown'], ['txt', 'Tekst (TXT)'], ['srt', 'Ondertitels (SRT)'], ['json', 'JSON']];

export function openSettings(overlay, { tab = 'verbinding', microphones, onSaved }) {
  const draft = structuredClone(settings());
  let current = tab;
  let tplId = draft.templates[0]?.id;
  let models = { audio: [], chat: [] };
  let mics = [];
  let testMsg = null;
  let showKey = false;

  microphones().then((m) => { mics = m; if (current === 'transcriptie') render(); });

  const close = () => { overlay.hidden = true; overlay.innerHTML = ''; document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);

  function body() {
    switch (current) {
      case 'verbinding':
        return `
          <h3>Mistral-verbinding</h3>
          <p class="intro">Voxwild gebruikt Mistral voor spraak-naar-tekst (Voxtral) en voor het opmaken van transcripten. Maak een API-sleutel aan op console.mistral.ai.</p>
          <label class="field"><span>API-sleutel</span>
            <div class="key-row">
              <input class="input" type="${showKey ? 'text' : 'password'}" data-k="apiKey" value="${esc(draft.apiKey)}" placeholder="Plak hier je Mistral API-sleutel" autocomplete="off" spellcheck="false" />
              <button class="btn" data-act="toggleKey">${showKey ? 'Verbergen' : 'Tonen'}</button>
            </div>
          </label>
          <label class="field"><span>API-adres</span><input class="input" data-k="baseUrl" value="${esc(draft.baseUrl)}" placeholder="${DEFAULT_BASE_URL}" /></label>
          <div class="hint">Laat op ${DEFAULT_BASE_URL} staan, tenzij je organisatie een eigen endpoint of proxy gebruikt.</div>
          <div style="margin-top:14px"><button class="btn primary" data-act="test">Verbinding testen</button></div>
          ${testMsg ? `<div class="test-result ${testMsg.ok ? 'ok' : 'err'}">${esc(testMsg.text)}</div>` : ''}
          <div class="hint" style="margin-top:16px">${isDesktop
            ? 'De sleutel wordt versleuteld opgeslagen met de beveiligde opslag van je besturingssysteem.'
            : 'Browservoorbeeld: de sleutel wordt alleen in deze browser bewaard. Gebruik voor echt werk de desktopapp.'}</div>`;
      case 'modellen':
        return `
          <h3>Modellen</h3>
          <p class="intro">Kies welke Mistral-modellen Voxwild gebruikt. Test eerst de verbinding om de beschikbare modellen in de lijst te zien.</p>
          <label class="field"><span>Spraak-naar-tekst (Voxtral)</span>
            <input class="input" data-k="sttModel" list="dlAudio" value="${esc(draft.sttModel)}" /></label>
          <datalist id="dlAudio">${['voxtral-mini-latest', ...models.audio].filter((v, i, a) => a.indexOf(v) === i).map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
          <label class="field"><span>Taalmodel voor opmaak (notulen, samenvattingen)</span>
            <input class="input" data-k="llmModel" list="dlChat" value="${esc(draft.llmModel)}" /></label>
          <datalist id="dlChat">${['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest', ...models.chat].filter((v, i, a) => a.indexOf(v) === i).map((m) => `<option value="${esc(m)}">`).join('')}</datalist>
          <label class="field"><span>Temperatuur (0 = feitelijk, 1 = creatief)</span>
            <input class="input" type="number" min="0" max="1" step="0.1" data-k="llmTemperature" value="${esc(draft.llmTemperature)}" style="max-width:120px" /></label>
          ${models.chat.length ? `<div class="hint">${models.audio.length} spraakmodellen en ${models.chat.length} taalmodellen gevonden.</div>` : ''}`;
      case 'transcriptie':
        return `
          <h3>Transcriptie</h3>
          <p class="intro">Standaardinstellingen voor elke nieuwe opname of upload.</p>
          <div class="grid-2">
            <label class="field"><span>Gesproken taal</span>
              <select class="input" data-k="language">${LANGUAGES.map(([k, v]) => `<option value="${k}" ${draft.language === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
            <label class="field"><span>Microfoon</span>
              <select class="input" data-k="microphoneId">
                <option value="default">Standaardmicrofoon</option>
                ${mics.filter((m) => m.deviceId !== 'default').map((m, i) => `<option value="${esc(m.deviceId)}" ${draft.microphoneId === m.deviceId ? 'selected' : ''}>${esc(m.label || 'Microfoon ' + (i + 1))}</option>`).join('')}
              </select></label>
          </div>
          <label class="check"><input type="checkbox" data-k="diarize" ${draft.diarize ? 'checked' : ''} /> Sprekerherkenning (sprekers onderscheiden)</label>
          <label class="check"><input type="checkbox" data-k="timestamps" ${draft.timestamps ? 'checked' : ''} /> Tijdstempels tonen en meesturen</label>
          <label class="field" style="margin-top:12px"><span>Woordenlijst (namen, vaktermen — gescheiden door komma's)</span>
            <textarea class="input" data-k="contextBias" rows="3" placeholder="bijv. Voxwild, Mistral, bestemmingsplan, VvE">${esc(draft.contextBias)}</textarea></label>
          <div class="grid-2">
            <label class="field"><span>Bestanden opdelen per (minuten)</span>
              <input class="input" type="number" min="1" max="30" data-k="chunkMinutes" value="${esc(draft.chunkMinutes)}" /></label>
            <label class="field"><span>Live opname: fragment per (seconden)</span>
              <input class="input" type="number" min="10" max="120" step="5" data-k="liveChunkSeconds" value="${esc(draft.liveChunkSeconds)}" /></label>
          </div>
          <div class="hint">Lange bestanden worden in delen verwerkt. Tijdens een live opname verschijnt de tekst per fragment.</div>`;
      case 'uitvoer':
        return `
          <h3>Uitvoer</h3>
          <p class="intro">Wat Voxwild doet nadat de transcriptie klaar is.</p>
          <label class="field"><span>Standaard opmaaksjabloon</span>
            <select class="input" data-k="defaultTemplate">${draft.templates.map((t) => `<option value="${t.id}" ${draft.defaultTemplate === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" data-k="autoFormat" ${draft.autoFormat ? 'checked' : ''} /> Automatisch opmaken na transcriptie</label>
          <label class="field" style="margin-top:12px"><span>Standaard exportformaat (knop "Exporteren")</span>
            <select class="input" data-k="defaultExport">${EXPORTS.map(([k, v]) => `<option value="${k}" ${draft.defaultExport === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>`;
      case 'sjablonen': {
        const t = draft.templates.find((x) => x.id === tplId) || draft.templates[0];
        const builtin = DEFAULT_TEMPLATES.some((d) => d.id === t?.id);
        return `
          <h3>Opmaaksjablonen</h3>
          <p class="intro">Een sjabloon is de opdracht die het taalmodel krijgt om het letterlijke transcript om te zetten. In Notulen kun je {{titel}}, {{datum}} en {{aanwezigen}} gebruiken.</p>
          <div class="tpl-edit">
            <div class="items">
              ${draft.templates.map((x) => `<button data-tpl="${x.id}" class="${x.id === t.id ? 'on' : ''}">${esc(x.name)}${x.id === draft.defaultTemplate ? '<small>standaard</small>' : ''}</button>`).join('')}
              <button data-act="newTpl">＋ Nieuw sjabloon</button>
            </div>
            <div>
              <div class="grid-2">
                <label class="field"><span>Naam</span><input class="input" data-t="name" value="${esc(t.name)}" /></label>
                <label class="field"><span>Omschrijving</span><input class="input" data-t="description" value="${esc(t.description)}" /></label>
              </div>
              <label class="check"><input type="checkbox" data-t="meeting" ${t.meeting ? 'checked' : ''} /> Vergaderdetails tonen (titel, datum, aanwezigen, agenda)</label>
              ${t.prompt === null
                ? '<div class="hint">Dit sjabloon gebruikt geen taalmodel: het resultaat is het letterlijke 1:1-transcript.</div>'
                : `<label class="field"><span>Opdracht voor het taalmodel</span><textarea class="input" data-t="prompt">${esc(t.prompt)}</textarea></label>`}
              <div style="display:flex; gap:8px; margin-top:8px">
                ${builtin && t.prompt !== null ? '<button class="btn" data-act="resetTpl">Standaardtekst herstellen</button>' : ''}
                ${t.id !== 'letterlijk' && t.id !== 'notulen' ? '<button class="btn danger" data-act="delTpl">Verwijderen</button>' : ''}
              </div>
            </div>
          </div>`;
      }
      case 'over':
        return `
          <h3>Over Voxwild</h3>
          <p class="intro">Audio letterlijk transcriberen of omzetten naar notulen, met Mistral.</p>
          <dl class="about" id="aboutInfo"><dt>Laden…</dt></dl>
          ${isDesktop ? '<div style="margin-top:14px"><button class="btn" data-act="openData">Gegevensmap openen</button></div>' : ''}
          <div style="margin-top:14px"><button class="btn danger" data-act="resetAll">Alle instellingen terugzetten</button></div>`;
    }
    return '';
  }

  function render() {
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-label="Instellingen">
        <div class="modal-head"><h2>Instellingen</h2><button class="btn" data-act="close">✕</button></div>
        <nav class="modal-nav">${TABS.map(([k, v]) => `<button data-tab="${k}" class="${k === current ? 'on' : ''}">${v}</button>`).join('')}</nav>
        <div class="modal-body">${body()}</div>
        <div class="modal-foot"><span class="saved-note">Instellingen worden bewaard en bij de volgende sessie weer ingeladen.</span><span class="spacer"></span>
          <button class="btn" data-act="close">Annuleren</button><button class="btn primary" data-act="save">Opslaan</button></div>
      </div>`;
    overlay.hidden = false;
    if (current === 'over') {
      platform.info().then((i) => {
        const el = overlay.querySelector('#aboutInfo');
        if (el) el.innerHTML = `<dt>Versie</dt><dd>${esc(i.version)}</dd><dt>Platform</dt><dd>${esc({ win32: 'Windows', darwin: 'macOS', linux: 'Linux', web: 'Browser' }[i.platform] || i.platform)}</dd><dt>Opslaglocatie</dt><dd>${esc(i.dataPath)}</dd><dt>API-sleutel versleuteld</dt><dd>${i.encryption ? 'Ja' : 'Nee'}</dd>`;
      });
    }
  }

  // read inputs into the draft as the user types
  overlay.oninput = overlay.onchange = (e) => {
    const el = e.target;
    const val = el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value;
    if (el.dataset.k) draft[el.dataset.k] = val;
    if (el.dataset.t) {
      const t = draft.templates.find((x) => x.id === tplId) || draft.templates[0];
      t[el.dataset.t] = val;
      if (el.dataset.t === 'name' && e.type === 'change') render();
    }
  };

  overlay.onclick = async (e) => {
    if (e.target === overlay) return close();
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.tab) { current = b.dataset.tab; return render(); }
    if (b.dataset.tpl) { tplId = b.dataset.tpl; return render(); }
    switch (b.dataset.act) {
      case 'close': return close();
      case 'toggleKey': showKey = !showKey; return render();
      case 'test':
        testMsg = { ok: true, text: 'Bezig met testen…' };
        render();
        try {
          const list = await testConnection({ apiKey: draft.apiKey, baseUrl: draft.baseUrl });
          models = { audio: list.filter((m) => m.audio).map((m) => m.id), chat: list.filter((m) => m.chat && !m.audio).map((m) => m.id) };
          testMsg = { ok: true, text: `✓ Verbonden met Mistral — ${list.length} modellen beschikbaar.` };
        } catch (err) {
          const m = err.message || String(err);
          testMsg = { ok: false, text: /401/.test(m) ? '✕ Ongeldige API-sleutel.' : /fetch/i.test(m) && !isDesktop ? '✕ De browser kan Mistral niet rechtstreeks bereiken. Test dit in de desktopapp.' : '✕ ' + m.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') };
        }
        return render();
      case 'newTpl': {
        const id = 'eigen-' + Date.now().toString(36);
        draft.templates.push({ id, name: 'Nieuw sjabloon', description: '', meeting: false, prompt: 'Zet het transcript hieronder om naar …' });
        tplId = id;
        return render();
      }
      case 'resetTpl': {
        const d = DEFAULT_TEMPLATES.find((x) => x.id === tplId);
        const i = draft.templates.findIndex((x) => x.id === tplId);
        if (d && i >= 0) draft.templates[i] = structuredClone(d);
        return render();
      }
      case 'delTpl':
        draft.templates = draft.templates.filter((x) => x.id !== tplId);
        if (draft.defaultTemplate === tplId) draft.defaultTemplate = 'notulen';
        tplId = draft.templates[0].id;
        return render();
      case 'openData': return platform.openDataFolder();
      case 'resetAll':
        if (!confirm('Alle instellingen (behalve je API-sleutel) terugzetten naar de standaardwaarden?')) return;
        Object.assign(draft, structuredClone(DEFAULT_SETTINGS), { apiKey: draft.apiKey });
        return render();
      case 'save':
        draft.chunkMinutes = Math.min(30, Math.max(1, Number(draft.chunkMinutes) || 10));
        draft.liveChunkSeconds = Math.min(120, Math.max(10, Number(draft.liveChunkSeconds) || 30));
        draft.llmTemperature = Math.min(1, Math.max(0, Number(draft.llmTemperature) || 0));
        draft.baseUrl = (draft.baseUrl || DEFAULT_BASE_URL).trim();
        draft.apiKey = (draft.apiKey || '').trim();
        await saveSettings(draft);
        close();
        onSaved?.();
    }
  };

  render();
}
