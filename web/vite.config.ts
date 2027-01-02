/// <reference types="vitest/config" />
import { configDefaults } from "vitest/config";
import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// During development the API is served by crossfire-creator-server.
export default defineConfig({
  // Relative asset URLs, so the built client works under any path (such as
  // https://example.org/crossfire-creator/ behind a proxy). The client's API URLs are
  // relative too.
  base: "./",
  plugins: [svelte()],
  // Source maps for the end-to-end tests that record what each test runs
  // (npm run e2e:map).
  build: { sourcemap: !!process.env.E2E_COVERAGE },
  test: {
    // Playwright runs those (npm run e2e).
    exclude: [...configDefaults.exclude, "e2e/**"],
  },
  server: {
    proxy: {
      "/api": process.env.CROSSFIRE_CREATOR_API ?? "http://127.0.0.1:8080",
    },
  },
});
