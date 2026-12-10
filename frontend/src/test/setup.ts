import "@/index.css";
import { cleanup } from "vitest-browser-react/pure";
import { queryClient } from "@/lib/query-client";
import { afterEach, beforeEach } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

beforeEach(async () => {
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  // A test that resizes the viewport must not decide the layout of the next one.
  await page.viewport(1100, 800);
});

afterEach(async () => {
  await cleanup();
  queryClient.clear();
});
