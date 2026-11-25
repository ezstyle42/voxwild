// Audio-only extraction from MP4/M4A/MOV (e.g. Teams meeting recordings).
//
// Reads only the box headers, the `moov` index and the AAC audio frames from
// disk via File.slice — the video data is never loaded. The AAC frames are
// wrapped in ADTS headers and decoded in short pieces with decodeAudioData,
// so memory stays bounded even for multi-hour recordings.
// Supports regular MP4 (stbl sample tables) and fragmented MP4 (moof/trun).

const PIECE_SECONDS = 120; // decode window
const MAX_SPAN = 96 * 1024 * 1024; // max bytes read at once for one piece

const read = async (file, start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer());
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u64 = (b, o) => u32(b, o) * 2 ** 32 + u32(b, o + 4);
const type = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);

/** True if the file looks like ISO-BMFF (mp4/m4a/mov). */
export async function isMp4(file) {
  if (file.size < 12) return false;
  const h = await read(file, 0, 12);
  return ['ftyp', 'moov', 'mdat', 'free', 'wide', 'skip'].includes(type(h, 4));
}

/** Top-level boxes: [{ type, start, size, header }] without reading payloads. */
async function topLevelBoxes(file) {
  const boxes = [];
  let pos = 0;
  while (pos + 8 <= file.size) {
    const h = await read(file, pos, Math.min(pos + 16, file.size));
    let size = u32(h, 0);
    const t = type(h, 4);
    let header = 8;
    if (size === 1) { size = u64(h, 8); header = 16; }
    else if (size === 0) size = file.size - pos;
    if (size < header) break; // corrupt
    boxes.push({ type: t, start: pos, size, header });
    pos += size;
  }
  return boxes;
}

/** Iterate child boxes inside buffer b between [start, end). */
function* children(b, start, end) {
  let p = start;
  while (p + 8 <= end) {
    let size = u32(b, p);
    let header = 8;
    if (size === 1) { size = u64(b, p + 8); header = 16; }
    else if (size === 0) size = end - p;
    if (size < header || p + size > end) return;
    yield { type: type(b, p + 4), start: p, end: p + size, body: p + header };
    p += size;
  }
}
const find = (b, start, end, t) => { for (const c of children(b, start, end)) if (c.type === t) return c; return null; };
const path = (b, box, ...types) => {
  let cur = box;
  for (const t of types) { cur = cur && find(b, cur.body, cur.end, t); }
  return cur;
};

/** Parse an esds box body and return the AudioSpecificConfig bytes. */
function audioSpecificConfig(b, esds) {
  let p = esds.body + 4; // version + flags
  const end = esds.end;
  const descLen = () => { let len = 0; for (let i = 0; i < 4; i++) { const c = b[p++]; len = (len << 7) | (c & 0x7f); if (!(c & 0x80)) break; } return len; };
  while (p < end) {
    const tag = b[p++];
    const len = descLen();
    if (tag === 0x03) { // ES_Descriptor
      p += 2; const flags = b[p++];
      if (flags & 0x80) p += 2;
      if (flags & 0x40) p += 1 + b[p];
      if (flags & 0x20) p += 2;
    } else if (tag === 0x04) { // DecoderConfigDescriptor
      p += 13;
    } else if (tag === 0x05) { // DecoderSpecificInfo
      return b.slice(p, p + len);
    } else p += len;
  }
  return null;
}

/** Find the first AAC audio track in moov; returns sample table info. */
function parseMoov(b, moov) {
  let trex = {};
  const mvex = find(b, moov.body, moov.end, 'mvex');
  if (mvex) for (const c of children(b, mvex.body, mvex.end)) {
    if (c.type === 'trex') trex[u32(b, c.body + 4)] = { duration: u32(b, c.body + 12), size: u32(b, c.body + 16) };
  }
  for (const trak of children(b, moov.body, moov.end)) {
    if (trak.type !== 'trak') continue;
    const mdia = find(b, trak.body, trak.end, 'mdia');
    const hdlr = mdia && find(b, mdia.body, mdia.end, 'hdlr');
    if (!hdlr || type(b, hdlr.body + 8) !== 'soun') continue;
    const tkhd = find(b, trak.body, trak.end, 'tkhd');
    const trackId = tkhd ? u32(b, tkhd.body + (b[tkhd.body] === 1 ? 20 : 12)) : 0;
    const stbl = path(b, mdia, 'minf', 'stbl');
    const stsd = stbl && find(b, stbl.body, stbl.end, 'stsd');
    if (!stsd) continue;
    // first sample entry, e.g. 'mp4a' (audio sample entry header is 28 bytes after the 8-byte box header)
    const entry = [...children(b, stsd.body + 8, stsd.end)][0];
    if (!entry || entry.type !== 'mp4a') continue;
    const version = (b[entry.body + 8] << 8) | b[entry.body + 9];
    const extra = version === 1 ? 16 : version === 2 ? 36 : 0;
    const esds = [...children(b, entry.body + 28 + extra, entry.end)].find((c) => c.type === 'esds');
    const asc = esds && audioSpecificConfig(b, esds);
    if (!asc) continue;

    // regular sample tables
    const samples = [];
    const stsz = find(b, stbl.body, stbl.end, 'stsz');
    const stco = find(b, stbl.body, stbl.end, 'stco') || find(b, stbl.body, stbl.end, 'co64');
    const stsc = find(b, stbl.body, stbl.end, 'stsc');
    if (stsz && stco && stsc) {
      const fixed = u32(b, stsz.body + 4);
      const count = u32(b, stsz.body + 8);
      const sizeOf = (i) => (fixed ? fixed : u32(b, stsz.body + 12 + i * 4));
      const is64 = stco.type === 'co64';
      const chunkCount = u32(b, stco.body + 4);
      const chunkOffset = (i) => (is64 ? u64(b, stco.body + 8 + i * 8) : u32(b, stco.body + 8 + i * 4));
      const runs = [];
      for (let i = 0, n = u32(b, stsc.body + 4); i < n; i++) {
        const o = stsc.body + 8 + i * 12;
        runs.push({ first: u32(b, o) - 1, perChunk: u32(b, o + 4) });
      }
      let s = 0;
      for (let r = 0; r < runs.length && s < count; r++) {
        const last = r + 1 < runs.length ? runs[r + 1].first : chunkCount;
        for (let c = runs[r].first; c < last && s < count; c++) {
          let off = chunkOffset(c);
          for (let k = 0; k < runs[r].perChunk && s < count; k++, s++) {
            const size = sizeOf(s);
            samples.push({ offset: off, size });
            off += size;
          }
        }
      }
    }
    return { trackId, asc, samples, trex: trex[trackId] || {} };
  }
  return null;
}

/** Collect samples of the audio track from fragmented MP4 (moof/traf/trun). */
async function fragmentSamples(file, boxes, track) {
  const out = [];
  for (const box of boxes) {
    if (box.type !== 'moof') continue;
    const b = await read(file, box.start, box.start + box.size);
    const moof = { body: box.header, end: box.size };
    for (const traf of children(b, moof.body, moof.end)) {
      if (traf.type !== 'traf') continue;
      const tfhd = find(b, traf.body, traf.end, 'tfhd');
      if (!tfhd || u32(b, tfhd.body + 4) !== track.trackId) continue;
      const tf = u32(b, tfhd.body) & 0xffffff;
      let p = tfhd.body + 8;
      let base = box.start;
      if (tf & 0x1) { base = u64(b, p); p += 8; }
      if (tf & 0x2) p += 4;
      if (tf & 0x8) p += 4;
      let defSize = track.trex.size || 0;
      if (tf & 0x10) { defSize = u32(b, p); p += 4; }
      let next = null;
      for (const trun of children(b, traf.body, traf.end)) {
        if (trun.type !== 'trun') continue;
        const f = u32(b, trun.body) & 0xffffff;
        const count = u32(b, trun.body + 4);
        let q = trun.body + 8;
        let off = next ?? base;
        if (f & 0x1) { off = base + (u32(b, q) | 0); q += 4; }
        if (f & 0x4) q += 4;
        for (let i = 0; i < count; i++) {
          if (f & 0x100) q += 4;
          let size = defSize;
          if (f & 0x200) { size = u32(b, q); q += 4; }
          if (f & 0x400) q += 4;
          if (f & 0x800) q += 4;
          out.push({ offset: off, size });
          off += size;
        }
        next = off;
      }
    }
  }
  return out;
}

/** AudioSpecificConfig → ADTS header fields. */
function adtsParams(asc) {
  let aot = asc[0] >> 3;
  let sfi = ((asc[0] & 0x07) << 1) | (asc[1] >> 7);
  let chan = (asc[1] >> 3) & 0x0f;
  if (sfi === 15) throw new Error('Onbekende samplefrequentie in MP4-audio.');
  if (aot === 5 || aot === 29) aot = 2; // HE-AAC: signal LC, decoder applies SBR implicitly
  if (aot < 1 || aot > 4) throw new Error('Alleen AAC-audio in MP4 wordt ondersteund.');
  return { profile: aot - 1, sfi, chan: chan || 2 };
}

function adtsFrame(p, payload) {
  const len = payload.length + 7;
  const out = new Uint8Array(len);
  out[0] = 0xff;
  out[1] = 0xf1;
  out[2] = (p.profile << 6) | (p.sfi << 2) | (p.chan >> 2);
  out[3] = ((p.chan & 3) << 6) | (len >> 11);
  out[4] = (len >> 3) & 0xff;
  out[5] = ((len & 7) << 5) | 0x1f;
  out[6] = 0xfc;
  out.set(payload, 7);
  return out;
}

const SAMPLE_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/**
 * Extract the audio track of an MP4 as mono Float32 PCM at `sampleRate`.
 * onProgress(fraction) is called while decoding. Throws if no AAC track.
 */
export async function extractMp4Audio(file, sampleRate, onProgress, pieceSeconds = PIECE_SECONDS) {
  const boxes = await topLevelBoxes(file);
  const moovBox = boxes.find((x) => x.type === 'moov');
  if (!moovBox) throw new Error('Geen geldige MP4: index (moov) ontbreekt.');
  if (moovBox.size > 256 * 1024 * 1024) throw new Error('MP4-index is te groot.');
  const b = await read(file, moovBox.start, moovBox.start + moovBox.size);
  const track = parseMoov(b, { body: moovBox.header, end: moovBox.size });
  if (!track) throw new Error('Deze video bevat geen AAC-audiospoor.');
  if (!track.samples.length) track.samples = await fragmentSamples(file, boxes, track);
  if (!track.samples.length) throw new Error('Geen audio gevonden in deze video.');

  const params = adtsParams(track.asc);
  const srcRate = SAMPLE_RATES[params.sfi] || 48000;
  const perPiece = Math.max(1, Math.round((pieceSeconds * srcRate) / 1024)); // AAC frame = 1024 samples
  const total = track.samples.length;
  const ctx = new AudioContext({ sampleRate });
  const pieces = [];
  let length = 0;
  try {
    for (let i = 0; i < total; i += perPiece) {
      const group = track.samples.slice(i, i + perPiece);
      const lo = Math.min(...group.map((s) => s.offset));
      const hi = Math.max(...group.map((s) => s.offset + s.size));
      let frames;
      if (hi - lo <= MAX_SPAN) {
        const span = await read(file, lo, hi);
        frames = group.map((s) => adtsFrame(params, span.subarray(s.offset - lo, s.offset - lo + s.size)));
      } else {
        frames = [];
        for (const s of group) frames.push(adtsFrame(params, await read(file, s.offset, s.offset + s.size)));
      }
      const adts = new Uint8Array(frames.reduce((n, f) => n + f.length, 0));
      let o = 0;
      for (const f of frames) { adts.set(f, o); o += f.length; }
      const audio = await ctx.decodeAudioData(adts.buffer);
      const mono = new Float32Array(audio.length);
      for (let c = 0; c < audio.numberOfChannels; c++) {
        const d = audio.getChannelData(c);
        for (let k = 0; k < d.length; k++) mono[k] += d[k] / audio.numberOfChannels;
      }
      pieces.push(mono);
      length += mono.length;
      onProgress?.(Math.min(1, (i + perPiece) / total));
    }
  } finally {
    ctx.close();
  }
  const out = new Float32Array(length);
  let pos = 0;
  for (const p of pieces) { out.set(p, pos); pos += p.length; }
  return out;
}
