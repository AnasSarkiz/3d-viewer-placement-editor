import { rm } from "node:fs/promises"
import { build } from "esbuild"
import { placementViewerEsbuildBridge } from "./viewer-bridge"

const outdir = "dist"

await rm(outdir, { recursive: true, force: true })
await build({
  entryPoints: ["src/index.tsx"],
  outdir,
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
  splitting: true,
  minify: true,
  sourcemap: true,
  loader: { ".wasm": "dataurl" },
  external: ["react", "react-dom", "node:module", "node:fs", "node:path"],
  // The renderer needs the scene and camera hooks provided by this plugin.
  plugins: [placementViewerEsbuildBridge()],
})
