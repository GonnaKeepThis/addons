import { join, resolve } from "node:path";
import { defineConfig } from "vitest/config";

// A build's extras (apps/extension/wxt.config.ts): GONNAKEEPTHIS_EXTRAS names the folder whose index.ts stands in for lib/extras/none.ts.
const extras = process.env.GONNAKEEPTHIS_EXTRAS;

export default defineConfig({
  ...(extras ? { resolve: { alias: { "#gk-extras": join(resolve(extras), "index.ts") } } } : {}),
  test: {
    include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts", "apps/*/lib/**/*.test.ts", "apps/*/entrypoints/**/*.test.ts", "apps/*/ui/**/*.test.ts", "tools/lint/*.test.ts", "tools/release/*.test.ts", "tools/store/*.test.ts", "apps/extension/notices.test.ts"],
    // Test files share workers instead of each getting a fresh one: about a
    // third faster. A test that passes alone but fails in the full run is
    // leaking globals (fake timers, stubbed fetch, indexedDB); check with
    // `pnpm exec vitest run --isolate` and clean up in afterEach.
    isolate: false,
    setupFiles: ["tools/vitest-setup.ts"],
    // Unit tests run as the Chrome build: import.meta.env.FIREFOX marks the
    // Firefox build, and vitest fills import.meta.env from the shell, where
    // FIREFOX names a Firefox binary for the browser checks (CI sets one).
    env: { FIREFOX: "" },
  },
});
