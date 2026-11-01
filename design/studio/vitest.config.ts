import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // No jsdom: every test renders to a string with react-dom/server.
  // `.ts` as well as `.tsx`, because not every rule worth pinning lives inside a
  // component: `ui/code.ts` is the digit-row rule, extracted precisely so it can
  // be asserted without a DOM.
  test: { environment: "node", include: ["test/**/*.test.ts", "test/**/*.test.tsx"] },
});
