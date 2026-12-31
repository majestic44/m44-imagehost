import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./test",
  testMatch: "*.spec.js",
  workers: 1,
  use: { channel: process.env.IMAGEHOST_TEST_BROWSER || undefined },
});
