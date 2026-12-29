import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import release from "./public/insight-release.json";

export default defineConfig({
  base: "/note-insight/",
  plugins: [react(), {
    name: "insight-build-version",
    transformIndexHtml() {
      return [{ tag: "meta", attrs: { name: "insight-build", content: release.appVersion }, injectTo: "head" as const }];
    },
  }],
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
