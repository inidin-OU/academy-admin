import { cpSync } from "node:fs";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: [
    "src/main.ts",
    "src/migrate-cli.ts",
    "src/staff-cli.ts",
    "src/mail-import-cli.ts",
    "src/settings-import-cli.ts",
    "src/maintenance-state-cli.ts",
    "src/inventory-cli.ts",
  ],
  format: ["esm"],
  target: "node26",
  platform: "node",
  clean: true,
  sourcemap: true,
  // The platform handbook (src/handbook.ts) goes with the build: a release holds no docs/ (deploy/update.sh).
  onSuccess: async () => {
    cpSync("../../docs/handbooks/platform/en", "dist/handbook", { recursive: true });
  },
});
