import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Content Security Policy: Die Oberfläche darf nur eigene Dateien laden und keine Verbindungen
 * zu fremden Servern aufbauen. Im Programm laufen alle Daten über die Programm-Brücke (IPC),
 * im Browser (nur Entwicklung) über /api auf demselben Ursprung.
 * Nur im Build (der Entwicklungsserver braucht Inline-Styles und WebSockets).
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

function contentSecurityPolicy(): Plugin {
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      );
    },
  };
}

const devApi = process.env.MATBEW_DEV_API ?? 'http://127.0.0.1:47801';

export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_ID__: JSON.stringify(process.env.BUILD_ID ?? 'lokal'),
  },
  plugins: [react(), contentSecurityPolicy()],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
  server: {
    proxy: { '/api': devApi },
  },
  preview: {
    proxy: { '/api': devApi },
  },
});
