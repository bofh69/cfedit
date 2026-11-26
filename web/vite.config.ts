/// <reference types="vitest/config" />
import { configDefaults } from "vitest/config";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// During development the API is served by cfedit-server.
export default defineConfig({
  plugins: [svelte()],
  test: {
    // Playwright runs those (npm run e2e).
    exclude: [...configDefaults.exclude, "e2e/**"],
  },
  server: {
    proxy: {
      "/api": process.env.CFEDIT_API ?? "http://127.0.0.1:8080",
    },
  },
});
