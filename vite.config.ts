import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  assetsInclude: ["**/*.wasm"],
  plugins: [react()],
  resolve: {
    dedupe: ["react", "react-dom", "three"],
  },
})
