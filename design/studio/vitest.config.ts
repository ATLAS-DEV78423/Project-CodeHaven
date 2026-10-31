import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // No jsdom: every test renders to a string with react-dom/server.
  test: { environment: "node", include: ["test/**/*.test.tsx"] },
});
