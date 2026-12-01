import { rm } from "node:fs/promises"
import { build } from "esbuild"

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
  // Exclude Node-only compiler paths from the browser bundle.
  define: { "process.versions.node": "undefined" },
  loader: { ".wasm": "dataurl" },
  external: ["react", "react-dom", "node:module", "node:fs", "node:path"],
})
