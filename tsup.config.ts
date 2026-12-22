import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/protocol.ts", "src/server.ts", "src/script.ts", "src/signing.ts", "src/sandbox.ts"],
  format: ["esm"], platform: "browser", target: "es2022",
  dts: true, clean: true, sourcemap: true, splitting: true, treeshake: true,
});
