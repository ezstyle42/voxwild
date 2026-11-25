import { defineConfig } from 'vite';

// Strict Content-Security-Policy for the packaged desktop app only; the dev
// server stays unrestricted so it can be previewed and hot-reloaded.
const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://api.mistral.ai";

const cspPlugin = {
  name: 'voxwild-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
};

export default defineConfig({
  base: './',
  plugins: [cspPlugin],
  server: { port: 5180, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, rollupOptions: { input: 'index.html' } },
});
