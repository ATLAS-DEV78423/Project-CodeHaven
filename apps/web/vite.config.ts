import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The product entry.
 *
 * Every page, layout and design token lives in `design/studio/src` — the design
 * artefact — and this app imports it rather than copying it. One copy of each
 * surface means the screenshot in the design review and the page in production
 * cannot drift apart.
 *
 * Two things make that sharing work, and both are load-bearing:
 *
 * `dedupe` — the studio has its own `node_modules` (it is an npm project outside
 * the pnpm workspace, so its preview installs independently). Its components
 * would otherwise resolve `react` from its own tree while this app resolved a
 * second copy from ours, and two Reacts means every hook throws at runtime.
 *
 * `fs.allow` — in dev, Vite refuses to serve files outside the project root.
 * The studio source is a sibling, not a child, so it has to be named.
 */
const studioSrc = fileURLToPath(new URL("../../design/studio/src", import.meta.url));
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // History routing: a page can be reached at `/settings/members`, so assets must
  // resolve from the origin root rather than from that path.
  base: "/",
  resolve: {
    alias: { "@studio": studioSrc },
    dedupe: ["react", "react-dom"],
  },
  server: { fs: { allow: [repoRoot] } },
  build: { outDir: "dist", emptyOutDir: true },
});
