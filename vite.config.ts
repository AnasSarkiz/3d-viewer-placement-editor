import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import {
  placementViewerEsbuildBridge,
  placementViewerViteBridge,
} from "./scripts/viewer-bridge"

export default defineConfig({
  assetsInclude: ["**/*.wasm"],
  plugins: [react(), placementViewerViteBridge()],
  resolve: {
    dedupe: ["react", "react-dom", "three"],
  },
  optimizeDeps: {
    esbuildOptions: { plugins: [placementViewerEsbuildBridge()] },
  },
})
