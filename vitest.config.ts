import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
  plugins: [cloudflareTest({
    main: "./src/index.ts", remoteBindings: false,
    miniflare: {
      compatibilityDate: "2026-12-20", bindings: { LAMP_SECRET: "test-secret-that-is-long-enough-0001", RESET_CODE: "reset-code-for-the-tests-0001" },
      durableObjects: { KEEPER: { className: "Keeper", useSQLite: true }, DOOR: { className: "Door", useSQLite: true } },
    },
  })],
});
