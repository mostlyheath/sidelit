import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: "bench/pdf/reference",
  publicDir: false,
  base: "./",
  plugins: [react()],
  build: { target: "safari16", outDir: "../../../test-results/pdf/reference", emptyOutDir: true },
});
