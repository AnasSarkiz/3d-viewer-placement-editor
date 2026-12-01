import { $ } from "bun"
import { cp, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const viewer = new URL("../node_modules/@tscircuit/3d-viewer/", import.meta.url)

// Git installs contain the upstream source until its public API is released.
if (
  !(await Bun.file(new URL("dist/index.js", viewer)).exists()) ||
  !(await Bun.file(new URL("dist/index.d.ts", viewer)).exists())
) {
  const directory = fileURLToPath(viewer)
  // Build outside node_modules so esbuild resolves the upstream tsconfig aliases.
  const checkout = await mkdtemp(join(tmpdir(), "placement-viewer-"))
  try {
    await cp(directory, checkout, {
      recursive: true,
      filter: (path) => path !== join(directory, "node_modules"),
    })
    await $`bun install --no-save`.cwd(checkout)
    await $`bun run build`.cwd(checkout)
    await cp(join(checkout, "dist"), join(directory, "dist"), {
      recursive: true,
    })
  } finally {
    await rm(checkout, { recursive: true, force: true })
  }
}
