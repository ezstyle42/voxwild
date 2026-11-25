// Renders the app icon from SVG to PNG/ICO with Electron's own Chromium.
// usage: npm run icons
//   design/icon/wolf.svg        → large sizes (≥ 48 px) + build/icon.png (1024)
//   design/icon/wolf-small.svg  → small sizes (16–32 px), legible in the taskbar
// Outputs: build/icon.png, build/icon.ico (multi-size), public/icon.svg, public/icon-32.png
import { app, BrowserWindow } from 'electron';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const LARGE = join(root, 'design/icon/wolf.svg');
const SMALL = join(root, 'design/icon/wolf-small.svg');
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

async function render(win, svgPath, size) {
  const svg = await readFile(svgPath, 'utf8');
  const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  const dataUrl = await win.webContents.executeJavaScript(`new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = c.height = ${size};
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, ${size}, ${size});
      res(c.toDataURL('image/png'));
    };
    img.onerror = () => rej(new Error('svg load failed'));
    img.src = ${JSON.stringify(url)};
  })`);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

/** ICO container with PNG-compressed entries (supported since Windows Vista). */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([header, dir, ...images.map((x) => x.png)]);
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
  await win.loadURL('data:text/html,<html><body></body></html>');
  await mkdir(join(root, 'build'), { recursive: true });
  await mkdir(join(root, 'public'), { recursive: true });

  await writeFile(join(root, 'build/icon.png'), await render(win, LARGE, 1024));
  const images = [];
  for (const size of ICO_SIZES) images.push({ size, png: await render(win, size <= 32 ? SMALL : LARGE, size) });
  await writeFile(join(root, 'build/icon.ico'), ico(images));
  await writeFile(join(root, 'public/icon-32.png'), images.find((x) => x.size === 32).png);
  await copyFile(LARGE, join(root, 'public/icon.svg'));
  console.log('icons written: build/icon.png, build/icon.ico (' + ICO_SIZES.join(', ') + '), public/icon.svg, public/icon-32.png');
  app.exit(0);
});
