import { defineConfig } from "tsup"
import { placementViewerEsbuildBridge } from "./scripts/viewer-bridge"

export default defineConfig({
  entry: ["src/index.tsx"],
  format: ["esm"],
  platform: "browser",
  target: "es2022",
  dts: true,
  clean: true,
  splitting: true,
  minify: true,
  sourcemap: true,
  loader: { ".wasm": "dataurl" },
  esbuildPlugins: [placementViewerEsbuildBridge()],
  noExternal: ["@tscircuit/3d-viewer", "manifold-3d/manifold.wasm"],
  external: ["node:module", "node:fs", "node:path"],
})
