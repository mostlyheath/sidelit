import { defineConfig } from 'vitest/config';

// src/themes.ts reads the theme blocks out of style.css; Vitest returns an empty string for CSS it is not told to load.
export default defineConfig({ test: { include: ['tests/**/*.test.{ts,tsx}'], css: { include: [/src\/style\.css/] } } });
