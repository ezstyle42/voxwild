import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import { platform } from './platform.js';
import { fmtTime, speakerName, transcriptText } from './transcribe.js';

marked.setOptions({ gfm: true, breaks: true });

export function renderMarkdown(md) {
  return DOMPurify.sanitize(marked.parse(md || ''));
}

const slug = (s) => (s || 'transcript').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase();

/**
 * Plain-text consent statement for a transcript, written by Voxwild (not the
 * language model) so it is always exact. Empty for transcripts made before
 * consent was recorded.
 */
export function consentLine(item) {
  const c = item?.consent;
  if (!c?.confirmedAt) return '';
  const at = new Date(c.confirmedAt);
  const date = at.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
  const time = at.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  const how = c.scope === 'upload' ? 'bij het uploaden in Voxwild' : 'bij de start van de live opname in Voxwild';
  return `Opname met toestemming: “${c.text}” — bevestigd op ${date} om ${time}, ${how}.`;
}

/** Markdown closing block with the consent statement (or '' if none). */
export function consentFooter(item) {
  const line = consentLine(item);
  return line ? `\n\n---\n\n*${line}*\n` : '';
}

/** Markdown for the current view (formatted output, or verbatim if none). */
function viewMarkdown(item, view) {
  if (view === 'formatted' && item.formatted) return item.formatted + consentFooter(item);
  const lines = [`# ${item.title}`, ''];
  for (const g of item.segments || []) {
    const who = g.speaker ? `**${speakerName(item, g.speaker)}:** ` : '';
    lines.push(`\`${fmtTime(g.start)}\` ${who}${g.text}`, '');
  }
  return lines.join('\n') + consentFooter(item);
}

function srt(item) {
  const t = (sec) => {
    const ms = Math.round((sec || 0) * 1000);
    const pad = (n, l = 2) => String(n).padStart(l, '0');
    return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
  };
  return (item.segments || [])
    .map((g, i) => `${i + 1}\n${t(g.start)} --> ${t(g.end)}\n${g.speaker ? speakerName(item, g.speaker) + ': ' : ''}${g.text}\n`)
    .join('\n');
}

// ---- DOCX from Markdown tokens ----
function inlineRuns(tokens, style = {}) {
  const runs = [];
  for (const tk of tokens || []) {
    if (tk.type === 'strong') runs.push(...inlineRuns(tk.tokens, { ...style, bold: true }));
    else if (tk.type === 'em') runs.push(...inlineRuns(tk.tokens, { ...style, italics: true }));
    else if (tk.type === 'codespan') runs.push(new TextRun({ text: tk.text, font: 'Consolas', ...style }));
    else if (tk.type === 'br') runs.push(new TextRun({ text: '', break: 1 }));
    else if (tk.tokens) runs.push(...inlineRuns(tk.tokens, style));
    else runs.push(new TextRun({ text: decode(tk.text ?? tk.raw ?? ''), ...style }));
  }
  return runs;
}
function decode(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

function docxBlocks(md) {
  const out = [];
  const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4];
  for (const tk of marked.lexer(md || '')) {
    if (tk.type === 'heading') out.push(new Paragraph({ heading: headings[Math.min(tk.depth, 4) - 1], children: inlineRuns(tk.tokens) }));
    else if (tk.type === 'paragraph') out.push(new Paragraph({ children: inlineRuns(tk.tokens), spacing: { after: 120 } }));
    else if (tk.type === 'list') {
      tk.items.forEach((it, i) => {
        const inner = it.tokens.flatMap((t) => (t.type === 'text' || t.type === 'paragraph' ? t.tokens || [t] : []));
        const prefix = tk.ordered ? [new TextRun(`${(tk.start || 1) + i}. `)] : [];
        out.push(new Paragraph({ children: [...prefix, ...inlineRuns(inner)], bullet: tk.ordered ? undefined : { level: 0 } }));
      });
    } else if (tk.type === 'table') {
      const row = (cells, bold) =>
        new TableRow({ children: cells.map((c) => new TableCell({ children: [new Paragraph({ children: inlineRuns(c.tokens, bold ? { bold: true } : {}) })] })) });
      out.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [row(tk.header, true), ...tk.rows.map((r) => row(r))] }));
      out.push(new Paragraph(''));
    } else if (tk.type === 'hr') out.push(new Paragraph({ thematicBreak: true }));
    else if (tk.type === 'blockquote' || tk.type === 'code') out.push(new Paragraph({ children: [new TextRun({ text: tk.text, italics: true })] }));
  }
  return out;
}

function pdfHtml(item, md) {
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>${item.title}</title>
<style>body{font-family:"Segoe UI",system-ui,sans-serif;color:#111;margin:32px;font-size:11pt;line-height:1.5}
h1{font-size:20pt;margin:0 0 8px}h2{font-size:14pt;margin:22px 0 8px;border-bottom:1px solid #ddd;padding-bottom:4px}h3{font-size:12pt;margin:16px 0 6px}
table{width:100%;border-collapse:collapse;margin:8px 0 16px}th,td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f2f2f2}
code{font-family:Consolas,monospace;color:#666}</style></head><body>${renderMarkdown(md)}</body></html>`;
}

export async function exportItem(item, kind, view) {
  const name = slug(item.title);
  const md = viewMarkdown(item, view);
  switch (kind) {
    case 'txt':
      return platform.saveFile({
        defaultName: `${name}.txt`, mime: 'text/plain',
        filters: [{ name: 'Tekst', extensions: ['txt'] }],
        data: (view === 'formatted' && item.formatted ? item.formatted : transcriptText(item)) + (consentLine(item) ? `\n\n---\n${consentLine(item)}\n` : ''),
      });
    case 'md':
      return platform.saveFile({ defaultName: `${name}.md`, mime: 'text/markdown', filters: [{ name: 'Markdown', extensions: ['md'] }], data: md });
    case 'srt':
      return platform.saveFile({ defaultName: `${name}.srt`, mime: 'application/x-subrip', filters: [{ name: 'SRT-ondertitels', extensions: ['srt'] }], data: srt(item) });
    case 'json': {
      const { audioUrl, ...rest } = item;
      return platform.saveFile({ defaultName: `${name}.json`, mime: 'application/json', filters: [{ name: 'JSON', extensions: ['json'] }], data: JSON.stringify(rest, null, 2) });
    }
    case 'docx': {
      const doc = new Document({ creator: 'Voxwild', title: item.title, sections: [{ children: docxBlocks(md) }] });
      const blob = await Packer.toBlob(doc);
      return platform.saveFile({
        defaultName: `${name}.docx`,
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        filters: [{ name: 'Word-document', extensions: ['docx'] }],
        data: new Uint8Array(await blob.arrayBuffer()),
      });
    }
    case 'pdf':
      return platform.savePdf({ html: pdfHtml(item, md), defaultName: `${name}.pdf` });
    default:
      throw new Error(`Onbekend exportformaat: ${kind}`);
  }
}
