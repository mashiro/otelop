import { resolve } from "node:path";
import { defineConfig } from "vite-plus";
import { playwright } from "vite-plus/test/browser-playwright";
import { pointer } from "./src/test/browser-commands";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import { shadcnOverrides, shadcnRules } from "./lint.shadcn";

const generatedSources = ["src/gql/**"];

// Overridable so e2e verification runs can point the dev proxy at an
// isolated backend instance instead of the developer's live :4319 server
// (see mise-tasks/e2e-env). The ws:// target is derived from the same
// origin rather than duplicated, so the two proxies can never drift apart.
// 127.0.0.1, not localhost: the backend now binds loopback-only
// (internal/config.DefaultHTTPAddr), and Node's DNS resolution order can
// try ::1 first, which the IPv4-only bind won't accept.
const backendOrigin = process.env.OTELOP_BACKEND_ORIGIN ?? "http://127.0.0.1:4319";
const backendWsOrigin = backendOrigin.replace(/^http/, "ws");

export default defineConfig(({ mode }) => ({
  plugins: [react(), babel({ presets: [reactCompilerPreset()] }), tailwindcss()],
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
      // class-variance-authority still imports clsx; route it to cn so the
      // bundle carries a single class-joining implementation.
      clsx: "cn",
    },
    dedupe: ["react", "react-dom"],
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 800,
  },
  server: {
    // Tests run in a browser served by this same server, so a request the
    // application makes must not reach the developer's live backend.
    proxy:
      mode === "test"
        ? undefined
        : {
            "/graphql": backendOrigin,
            "/ws": {
              target: backendWsOrigin,
              ws: true,
            },
          },
  },
  fmt: { ignorePatterns: generatedSources },
  lint: {
    ignorePatterns: generatedSources,
    jsPlugins: [
      { name: "vite-plus", specifier: "vite-plus/oxlint-plugin" },
      "@shadcn/lint",
      { name: "local", specifier: "./lint.local-rules.ts" },
    ],
    rules: {
      "vite-plus/prefer-vite-plus-imports": "error",
      "local/no-template-literal-classname": "error",
      // Tests run in a real browser; a simulated DOM or simulated input would
      // quietly bring back the behaviour differences that move was made to remove.
      "no-restricted-imports": [
        "error",
        {
          paths: [
            "happy-dom",
            "jsdom",
            "@testing-library/dom",
            "@testing-library/react",
            "@testing-library/user-event",
          ].map((name) => ({
            name,
            message: "Use vitest-browser-react/pure and vite-plus/test/browser.",
          })),
        },
      ],
      ...shadcnRules,
    },
    overrides: shadcnOverrides,
    options: { typeAware: true, typeCheck: true },
  },
  test: {
    setupFiles: ["./src/test/setup.ts"],
    browser: {
      enabled: true,
      commands: { pointer },
      headless: true,
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: [...generatedSources, "src/test/**", "src/**/*.d.ts"],
      reporter: [
        "text-summary",
        "html",
        // octocov reads paths relative to the repository root.
        ["lcovonly", { projectRoot: resolve(import.meta.dirname, "..") }],
      ],
    },
  },
}));
