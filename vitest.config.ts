import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// src/themes.ts reads the theme blocks out of style.css, and src/export-style.ts the export's stylesheet and KaTeX's;
// Vitest returns an empty string for CSS it is not told to load.
// The preview runtime is built by `pnpm preview:bundle` and is absent in a fresh checkout; no test runs it.
// The setup file mends happy-dom's MutationObserver, which a garbage collection silenced.
export default defineConfig({
  resolve: { alias: [{ find: /^.*\/preview-runtime\/runtime\.js\?raw$/, replacement: fileURLToPath(new URL('./tests/stubs/preview-runtime.ts', import.meta.url)) }] },
  test: { include: ['tests/**/*.test.{ts,tsx}'], setupFiles: ['tests/setup/mutation-observer.ts'], css: { include: [/src\/style\.css/, /src\/export\.css/, /katex\.min\.css/] } },
});
