// Audio helpers: decode any file to 16 kHz mono PCM, cut it in chunks, encode
// chunks as WAV for Voxtral, and capture live microphone audio as PCM.

import { extractMp4Audio, isMp4 } from './mp4.js';

export const SAMPLE_RATE = 16000;
const WHOLE_FILE_LIMIT = 300 * 1024 * 1024; // beyond this, never load a file in one go

/**
 * Decode an audio or video file to mono Float32 at 16 kHz.
 * MP4/M4A/MOV (e.g. Teams recordings): only the audio track is read; video is skipped.
 * Other formats (mp3/wav/ogg/flac/webm…): decoded as a whole.
 */
export async function decodeFile(file, onProgress) {
  if (await isMp4(file)) {
    try {
      return await extractMp4Audio(file, SAMPLE_RATE, onProgress);
    } catch (e) {
      console.warn('MP4-audio-extractie mislukt, val terug op volledige decodering:', e);
      if (file.size > WHOLE_FILE_LIMIT) throw e;
    }
  }
  if (file.size > WHOLE_FILE_LIMIT) {
    throw new Error('Dit bestand is te groot om in één keer te verwerken. Gebruik MP4/M4A of splits het bestand.');
  }
  const buf = await file.arrayBuffer();
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
  try {
    const audio = await ctx.decodeAudioData(buf);
    return toMono(audio);
  } finally {
    ctx.close();
  }
}

function toMono(audio) {
  if (audio.numberOfChannels === 1) return audio.getChannelData(0).slice();
  const out = new Float32Array(audio.length);
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const d = audio.getChannelData(c);
    for (let i = 0; i < d.length; i++) out[i] += d[i] / audio.numberOfChannels;
  }
  return out;
}

/** Split PCM in chunks of `seconds`; returns [{ offset, pcm }]. */
export function chunk(pcm, seconds) {
  const size = Math.max(1, Math.round(seconds * SAMPLE_RATE));
  const parts = [];
  for (let i = 0; i < pcm.length; i += size) {
    parts.push({ offset: i / SAMPLE_RATE, pcm: pcm.subarray(i, Math.min(pcm.length, i + size)) });
  }
  return parts;
}

/** 16-bit PCM WAV. */
export function encodeWav(pcm, sampleRate = SAMPLE_RATE) {
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buffer);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0, o = 44; i < pcm.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buffer;
}

export function concat(parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Float32Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

export async function listMicrophones() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices.filter((d) => d.kind === 'audioinput');
  } catch {
    return [];
  }
}

/**
 * Live recorder. Captures 16 kHz mono PCM; calls onChunk({ offset, pcm }) every
 * `chunkSeconds` (for live transcription) and exposes an analyser for the meter.
 */
export class Recorder {
  constructor({ deviceId, chunkSeconds, onChunk }) {
    this.deviceId = deviceId;
    this.chunkSeconds = chunkSeconds;
    this.onChunk = onChunk;
    this.all = [];
    this.pending = [];
    this.pendingLen = 0;
    this.emitted = 0; // samples already sent as chunks
    this.paused = false;
  }

  async start() {
    const audio = this.deviceId && this.deviceId !== 'default' ? { deviceId: { exact: this.deviceId } } : true;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    // ScriptProcessor keeps this dependency-free; fine for speech capture.
    this.proc = this.ctx.createScriptProcessor(4096, 1, 1);
    this.proc.onaudioprocess = (e) => {
      if (this.paused) return;
      const data = e.inputBuffer.getChannelData(0).slice();
      this.all.push(data);
      this.pending.push(data);
      this.pendingLen += data.length;
      if (this.pendingLen >= this.chunkSeconds * SAMPLE_RATE) this.flush();
    };
    src.connect(this.analyser);
    src.connect(this.proc);
    this.proc.connect(this.ctx.destination);
    this.startedAt = performance.now();
    this.pausedMs = 0;
  }

  get label() {
    return this.stream?.getAudioTracks()[0]?.label || 'Microfoon';
  }

  get seconds() {
    return this.all.reduce((n, p) => n + p.length, 0) / SAMPLE_RATE;
  }

  flush() {
    if (!this.pendingLen) return;
    const pcm = concat(this.pending);
    const offset = this.emitted / SAMPLE_RATE;
    this.emitted += pcm.length;
    this.pending = [];
    this.pendingLen = 0;
    this.onChunk?.({ offset, pcm });
  }

  pause() { this.paused = true; }
  resume() { this.paused = false; }

  /** Stops capture, emits the last chunk and returns the full recording PCM. */
  async stop() {
    this.flush();
    this.proc?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    await this.ctx?.close();
    return concat(this.all);
  }
}
