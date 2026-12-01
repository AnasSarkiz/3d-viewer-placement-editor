# @tscircuit/circuit-json-3d-placement-viewer

A React viewer for staging component placement changes on a 3D Circuit JSON board. Move, rotate, and flip components individually or together. The preview draws the original positions and movement arrows, and keeps an editable history of staged changes.

## Development

```sh
bun install
bun run cosmos        # interactive fixtures
bun run cosmos-export # static Cosmos site in cosmos-export/
bun run build         # package and type declarations in dist/
bun run typecheck
bun test
```

The Cosmos fixtures include an offline Sensor hub board, the published RP2040 motor controller Circuit JSON, and the four history layouts. The RP2040 fixture uses the v1.0.57 release. Its linked supplier models load from the model URLs in that release. Footprint envelopes appear where a model is unavailable. [RP2040 release data](https://registry-api.tscircuit.com/package_releases/get_preview_circuit_json?package_name_with_version=imrishabh18%2Frp2040-motor-controller%401.0.57)

### Source layout

- `src/index.tsx` exposes the React component and its typed callbacks. `studio.ts` mounts the viewer and connects the controls.
- `placement-model.ts` owns draft poses, grouping, and undo snapshots. `placement-draft.ts` turns those snapshots into the host payload and prompt.
- `interactions.ts` handles input. Viewport projection, picking, camera navigation, and guide drawing live in separate modules.
- `native-viewer.tsx` adapts the tscircuit 3D scene. It applies draft poses to scene objects in board coordinates.

## Embedding

The package bundles the renderer, WebAssembly, and Circuit JSON declarations. The host provides React and React DOM.

```tsx
import { CircuitJson3dPlacementViewer } from "@tscircuit/circuit-json-3d-placement-viewer"
import "@tscircuit/circuit-json-3d-placement-viewer/styles.css"

function PlacementTab() {
  return (
    <div style={{ height: "100%" }}>
      <CircuitJson3dPlacementViewer
        circuitJson={circuitJson}
        boardTitle="Motor controller"
        sourcePath="index.circuit.tsx"
        onDraftChange={setPlacementDraft}
        onUsePrompt={({ prompt }) => setComposerText(prompt)}
      />
    </div>
  )
}
```

Pass the published Circuit JSON for a single PCB with a stable array reference. Replacing the array starts a new placement session. The viewer uses the host’s available height. WebGL is required for the viewport.

`onDraftChange` receives absolute before/after poses, stable Circuit JSON IDs, any board outline edits, and the prompt after committed changes. Positions use board X/Y in millimetres, and rotation uses counterclockwise degrees as viewed from above for both sides. **Review prompt** offers **Copy prompt** and, when the host provides `onUsePrompt`, **Use prompt**. The host owns any subsequent circuit or AI action. Use `resolveStaticAsset` to resolve CAD model URLs for desktop projects.

The viewer uses Manifold when available and falls back to JSCAD in hosts that restrict its initialization. The package builds a pinned `@tscircuit/3d-viewer` scene bridge into its browser bundle. The original Circuit JSON is mounted once per session, and each draft moves the existing scene objects. The bridge verifies its source anchors at build time so upgrades surface any scene API changes.

## Controls

- Left-drag a part to move it. Drag an X or Y handle for an axis-constrained move.
- Shift-click to extend selection or drag from empty space to select a group.
- Press **R** or **Shift+R** to turn 90°, **E** for the rotation ring, and **L** to flip board side.
- Right-drag to orbit, middle-drag to pan, and scroll to zoom. The view menu and cube expose board-side and camera presets.
- Open **Placement → Transform** for exact coordinates, angles, and placement tools. Open **History** to inspect or revise a recorded step.
