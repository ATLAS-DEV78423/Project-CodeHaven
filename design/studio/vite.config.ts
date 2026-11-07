import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// `base: "/"` because history routing means a page can be reached at
// `/settings/members`; a relative base would resolve `./assets/x.js` against
// that path and ask the server for `/settings/assets/x.js`.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "/",
  build: { outDir: "dist", emptyOutDir: true },
});
