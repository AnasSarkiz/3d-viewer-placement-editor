// CadViewer 0.0.654 owns PCB geometry and model loading. It does not expose
// its scene or orbit controls, so adapt its published entry points at build time.
// Keep this bridge in the bundle so embedding hosts need only the viewer package.
import { readFile } from "node:fs/promises"
import { basename } from "node:path"
import type { Plugin as EsbuildPlugin } from "esbuild"
import type { Plugin as VitePlugin } from "vite"

const viewerFile =
  /[\\/]@tscircuit[\\/]3d-viewer[\\/]dist[\\/](index|chunk-W2WUWJT6)\.js$/

function bridgeSource(id: string, source: string) {
  let code = source
  function extend(oldText: string, newText: string) {
    if (!code.includes(oldText)) {
      throw new Error(
        "The @tscircuit/3d-viewer scene bridge no longer matches " + oldText,
      )
    }
    code = code.replace(oldText, newText)
  }
  function replaceSection(start: string, end: string, replacement: string) {
    const first = code.indexOf(start)
    const last = code.indexOf(end, first + start.length)
    if (first < 0 || last < 0) {
      throw new Error(
        "The @tscircuit/3d-viewer scene bridge no longer matches " + start,
      )
    }
    extend(code.slice(first, last), replacement)
  }
  if (basename(id) === "index.js") {
    extend(
      "initialCameraType: readStoredCameraType(),",
      "initialCameraType: props.cameraType,",
    )
    // Placement uses the assembled Circuit JSON directly. Omit JSX rendering
    // and assembly playback, which otherwise pull in the circuit compiler.
    replaceSection(
      "function useAssemblyExplosion(children, circuit, circuitJson, rotations)",
      "// src/assembly-explosion/AssemblyExplosionControl.tsx",
      "function useAssemblyExplosion(_children, _circuit, circuitJson) { return { assembled: circuitJson ?? EMPTY, stages: [] }; }\n\n",
    )
    replaceSection(
      "  const [engine, setEngine] = useState31(() => {",
      "  const containerRef = useRef22(null);",
      "  const [engine, setEngine] = useState31(props.placementEngine);\n",
    )
    // The host owns keyboard input, including when two viewers share a page.
    replaceSection(
      "var registerHotkey = (registration) => {",
      "var unregisterHotkey",
      "var registerHotkey = () => {};\n",
    )
    replaceSection(
      "var registerHotkeyViewer = (element) => {",
      "// src/components/KeyboardShortcutsDialog.tsx",
      "var registerHotkeyViewer = () => {};\n\n",
    )
    return code
  }
  replaceSection(
    "var useConvertChildrenToCircuitJson = (children) => {",
    "// src/three-components/Error3d.tsx",
    "var useConvertChildrenToCircuitJson = () => EMPTY;\n\n",
  )
  // Start every PCB session with the native shadow-lighting option off.
  extend("useState11(\n    readStoredLightingEnabled\n  )", "useState11(false)")
  // Imported OBJ models temporarily render a tiny cube while their meshes load.
  extend(
    "configureObjectShadows(fallbackMesh, {",
    "fallbackMesh.userData.placementLoading = true; fallbackMesh.visible = false; configureObjectShadows(fallbackMesh, {",
  )
  extend(
    "sceneRef.current = scene;",
    'sceneRef.current = scene; scene.renderer.domElement[Symbol.for("placement.nativeScene")] = { ...scene, get camera() { return scene.getActiveCamera(); } };',
  )
  // Switch the existing renderer and controller to a real second camera.
  // Both projections keep the same scene, groups, React mount, and canvas.
  extend(
    'const camera = cameraType === "perspective"',
    'let camera = cameraType === "perspective"',
  )
  extend(
    "setContextState({\n        scene,\n        camera,",
    `let animationFrameId = 0, isVisible = true, renderOnDemand = false;
      const requestRender = () => {
        if (isVisible && !animationFrameId) animationFrameId = requestAnimationFrame(animate);
      };
      setContextState({
        scene, camera, getActiveCamera: () => camera, setActiveCamera: (next) => { camera = next; },
        requestRender, usePlacementInput: () => { renderOnDemand = true; requestRender(); },
        usesPlacementInput: () => renderOnDemand,`,
  )
  // The editor queues a frame after input or a scene change. Keep the native
  // frame listeners and renderer so meshes and guides paint together.
  extend(
    "let animationFrameId;\n      const clock = new THREE25.Clock();\n      let isVisible = true;",
    "const clock = new THREE25.Clock();",
  )
  extend(
    "if (isVisible) handleResize();",
    "if (isVisible) { handleResize(); requestRender(); }",
  )
  extend(
    "animationFrameId = requestAnimationFrame(animate);\n        if (!isVisible) return;\n        const time = clock.getElapsedTime();\n        const delta = clock.getDelta();",
    "animationFrameId = 0;\n        if (!isVisible) return;\n        if (!renderOnDemand) requestRender();\n        const delta = clock.getDelta();\n        const time = clock.elapsedTime;",
  )
  extend(
    "const handleResize = () => {\n        if (mountRef.current?.clientWidth",
    "const handleResize = () => {\n        if (renderOnDemand) return;\n        if (mountRef.current?.clientWidth",
  )
  extend(
    "applyInfiniteDolly({ camera, controls, minimumDollyDistance });",
    "applyInfiniteDolly({ camera: controls.object, controls, minimumDollyDistance });",
  )
  // These callbacks are registered on mount and read their camera each time.
  extend(
    "vector.project(camera);",
    'vector.project(renderer.domElement[Symbol.for("placement.nativeScene")]?.camera ?? camera);',
  )
  // The editor already picks from a shortlist of bounding boxes on each
  // display frame. Avoid a second raycast across every mesh on mousemove.
  extend(
    "if (!renderer.domElement) return;\n      const rect = renderer.domElement.getBoundingClientRect();",
    'if (!renderer.domElement || renderer.domElement[Symbol.for("placement.nativeScene")]?.usesPlacementInput()) return;\n      const rect = renderer.domElement.getBoundingClientRect();',
  )
  extend(
    "const { scene, camera } = useThree();",
    "const { scene, camera, getActiveCamera } = useThree();",
  )
  extend(
    "gridMesh.position.set(camera.position.x, camera.position.y, 0);",
    "const position = getActiveCamera().position; gridMesh.position.set(position.x, position.y, 0);",
  )
  extend(
    "[size, cellSize, sectionSize, rotation]",
    "[size, cellSize, sectionSize, rotation?.[0], rotation?.[1], rotation?.[2]]",
  )
  extend(
    "return new ThreeOrbitControls(camera, renderer.domElement);",
    'const nativeControls = new ThreeOrbitControls(camera, renderer.domElement); renderer.domElement[Symbol.for("placement.nativeControls")] = nativeControls; return nativeControls;',
  )
  // The host provides viewport tools; omit the second WebGL orientation canvas
  // and its remote text/font worker. Board meshes and rendering are untouched.
  extend("/* @__PURE__ */ jsx16(OrientationCubeCanvas, {})", "null")
  extend("/* @__PURE__ */ jsx16(RotationTracker, {})", "null")
  // The host's Grid switch controls this same native grid object.
  extend(
    "const [gridEnabled, setGridEnabled] = useState11(false);",
    "const [gridEnabled, setGridEnabled] = useState11(true);",
  )

  extend("window.__TSCIRCUIT_THREE_OBJECT = rootObject.current;", "")
  return code
}

export function placementViewerEsbuildBridge(): EsbuildPlugin {
  return {
    name: "placement-viewer-bridge",
    setup(build) {
      build.onLoad({ filter: viewerFile }, async ({ path }) => ({
        contents: bridgeSource(path, await readFile(path, "utf8")),
        loader: "js",
      }))
    },
  }
}

export function placementViewerViteBridge(): VitePlugin {
  return {
    name: "placement-viewer-bridge",
    enforce: "pre",
    transform(source, id) {
      if (!viewerFile.test(id)) return
      return { code: bridgeSource(id, source), map: null }
    },
  }
}
