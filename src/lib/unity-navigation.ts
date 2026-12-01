import type { Vector3 } from "three"
import type { NativePlacementInteractions } from "./interactions"
import type { ViewName } from "./native-viewer"
import type { Point } from "./placement-types"
import { createSvgElement as svg } from "./viewer-markup"
import type { CameraMotion } from "./viewport-gesture"

interface AxisView {
  axis: "X" | "Y" | "Z"
  sign: number
  view: ViewName
  color?: string
}

interface GizmoDrag extends CameraMotion {
  pointer: number
  origin: Point
  last: Point
  moved: boolean
  pressed: SVGElement | null
}

const axes: AxisView[] = [
  { axis: "X", sign: 1, view: "Right", color: "#cb5258" },
  { axis: "X", sign: -1, view: "Left" },
  { axis: "Y", sign: 1, view: "Back", color: "#75ab4d" },
  { axis: "Y", sign: -1, view: "Front" },
  { axis: "Z", sign: 1, view: "Top", color: "#5685c6" },
  { axis: "Z", sign: -1, view: "Bottom" },
]
function title(node: SVGElement, text: string) {
  const element = svg("title")
  element.textContent = text
  node.append(element)
}
function keyActivate(node: SVGElement, activate: () => void) {
  node.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return
    e.preventDefault()
    e.stopPropagation()
    activate()
  })
}
export function mountUnityNavigation(
  stage: HTMLElement,
  interaction: NativePlacementInteractions,
) {
  const native = interaction.native,
    { THREE, controls } = native
  const nav = document.createElement("div")
  nav.className = "unity-scene-gizmo"
  nav.dataset.duringMove = ""
  nav.setAttribute("role", "group")
  nav.setAttribute("aria-label", "Scene Gizmo")
  const widget = svg("svg", {
    viewBox: "0 0 96 87",
    class: "unity-axis-widget",
    role: "group",
    "aria-label": "Scene orientation. Drag to orbit.",
  })
  const solids = svg("g")
  widget.append(
    svg("rect", { x: 0, y: 0, width: 96, height: 87, fill: "transparent" }),
    solids,
  )
  const cube = svg("g", {
    class: "unity-gizmo-cube",
    role: "button",
    tabindex: 0,
    "aria-label": "Toggle perspective or orthographic projection",
  })
  title(cube, "Toggle perspective or orthographic projection")
  const faceColor = ["#c2c8cd", "#afb8bf", "#dce0e3"]
  const cubeFaces = axes.map(({ axis, sign }) => {
    const index = "XYZ".indexOf(axis),
      u = (index + 1) % 3,
      v = (index + 2) % 3
    const points = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => {
      const xyz = [0, 0, 0]
      xyz[index] = sign * 8
      xyz[u] = a * 8
      xyz[v] = b * 8
      return new THREE.Vector3(...xyz)
    })
    const face = svg("polygon", { fill: faceColor[index] })
    cube.append(face)
    return { face, points, index, sign }
  })
  const toggle = () => native.toggleProjection()
  keyActivate(cube, toggle)
  function activate(view?: ViewName) {
    if (!view) {
      toggle()
      return
    }
    native.setProjection("orthographic")
    interaction.setView(view)
  }
  const arrows = axes.map((axis) => {
    const index = "XYZ".indexOf(axis.axis)
    const group = svg("g", {
      "data-view": axis.view,
      "data-axis": axis.axis,
      role: "button",
      tabindex: 0,
      "aria-label": axis.view + " view",
    })
    title(group, axis.view + " view")
    keyActivate(group, () => activate(axis.view))
    const point = (along: number) => {
      const position = new THREE.Vector3()
      return position.setComponent(index, along * axis.sign)
    }
    const base = Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 3,
        v = point(15)
      return v
        .setComponent((index + 1) % 3, Math.cos(a) * 5)
        .setComponent((index + 2) % 3, Math.sin(a) * 5)
    })
    const tip = point(31),
      hue = axis.color ?? "#aab1b8"
    const hit = svg("line", {
      stroke: "transparent",
      "stroke-width": 12,
      "stroke-linecap": "butt",
    })
    group.append(hit)
    const faces = base.map((p, i) => {
      const polygon = svg("polygon", { fill: hue })
      const shade = svg("polygon", {
        fill: "#172533",
        "fill-opacity": 0.06 + (0.2 * ((i + 1) % 4)) / 3,
        "pointer-events": "none",
      })
      group.append(polygon, shade)
      return { nodes: [polygon, shade], points: [p, base[(i + 1) % 6], tip] }
    })
    const caption = svg("text", {
      "text-anchor": "middle",
      "dominant-baseline": "central",
      fill: axis.color ?? "#73808b",
    })
    caption.textContent = axis.sign > 0 ? axis.axis : ""
    group.append(caption)
    return {
      group,
      axis,
      index,
      faces,
      hit,
      caption,
      labelPoint: point(38),
      start: point(15),
      tip,
    }
  })
  let lastOrder = "",
    lastProjection = ""
  const lastQuaternion = new THREE.Quaternion(0, 0, 0, 0)
  const inverse = new THREE.Quaternion(),
    v = new THREE.Vector3()
  function project(world: Vector3) {
    v.copy(world).applyQuaternion(inverse)
    return { x: 48 + v.x, y: 43 - v.y, z: v.z }
  }
  const polygon = (points: readonly Point[]) =>
    points.map((p) => p.x.toFixed(2) + "," + p.y.toFixed(2)).join(" ")
  function render() {
    const projection = native.getProjection()
    if (lastProjection !== projection) {
      lastProjection = projection
      cube.setAttribute(
        "aria-label",
        projection === "perspective"
          ? "Perspective view. Switch to orthographic"
          : "Orthographic view. Switch to perspective",
      )
    }
    const q = native.camera.quaternion
    if (lastQuaternion.equals(q)) return
    lastQuaternion.copy(q)
    inverse.copy(q).invert()
    const axisDepth = [
      new THREE.Vector3(1, 0, 0),
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(0, 0, 1),
    ].map((p) => project(p).z)
    for (const { face, points, index, sign } of cubeFaces) {
      const visible = sign * axisDepth[index] > 0.00001
      face.style.display = visible ? "" : "none"
      if (visible) face.setAttribute("points", polygon(points.map(project)))
    }
    const order = [{ node: cube, depth: 0, name: "cube" }]
    for (const a of arrows) {
      const depth = axisDepth[a.index] * a.axis.sign
      const labelAt = project(a.labelPoint),
        tip = project(a.tip),
        start = project(a.start)
      a.hit.setAttribute("x1", String(start.x))
      a.hit.setAttribute("y1", String(start.y))
      a.hit.setAttribute("x2", String(tip.x))
      a.hit.setAttribute("y2", String(tip.y))
      a.caption.setAttribute("x", String(labelAt.x))
      a.caption.setAttribute("y", String(labelAt.y))
      a.caption.style.display = Math.abs(depth) > 0.95 ? "none" : ""
      for (const { nodes, points } of a.faces) {
        const pts = points.map(project)
        const cross =
          (pts[1].x - pts[0].x) * (pts[2].y - pts[0].y) -
          (pts[1].y - pts[0].y) * (pts[2].x - pts[0].x)
        for (const node of nodes) {
          node.style.display = cross * a.axis.sign <= 0 ? "" : "none"
          node.setAttribute("points", polygon(pts))
        }
      }
      // An end-on axis sits behind the cube, keeping its projection toggle reachable.
      order.push({
        node: a.group,
        name: a.axis.view,
        depth: Math.abs(depth) > 0.95 ? -1.1 : depth,
      })
    }
    order.sort((a, b) => a.depth - b.depth)
    const signature = order.map((item) => item.name).join(",")
    if (signature !== lastOrder) {
      lastOrder = signature
      for (const item of order) solids.append(item.node)
    }
  }
  let drag: GizmoDrag | null = null
  widget.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || drag || !interaction.beginWidgetNavigation()) return
    e.preventDefault()
    e.stopPropagation()
    const origin = { x: e.clientX, y: e.clientY }
    drag = {
      type: "orbit",
      pointer: e.pointerId,
      origin,
      last: origin,
      moved: false,
      pressed:
        e.target instanceof Element
          ? e.target.closest<SVGElement>("[data-view],.unity-gizmo-cube")
          : null,
    }
    widget.setPointerCapture(e.pointerId)
  })
  function motion(e: PointerEvent) {
    if (e.pointerId !== drag?.pointer) return
    if (
      !drag.moved &&
      Math.hypot(e.clientX - drag.origin.x, e.clientY - drag.origin.y) < 3
    )
      return
    drag.moved = true
    widget.classList.add("dragging")
    interaction.widgetMotion(
      drag.type,
      e.clientX - drag.last.x,
      e.clientY - drag.last.y,
      drag,
    )
    drag.last = { x: e.clientX, y: e.clientY }
  }
  function finish(e: PointerEvent) {
    if (e.pointerId !== drag?.pointer) return
    if (e.type === "pointerup") motion(e)
    const clicked = e.type === "pointerup" && !drag.moved ? drag.pressed : null
    drag = null
    widget.classList.remove("dragging")
    if (widget.hasPointerCapture(e.pointerId))
      widget.releasePointerCapture(e.pointerId)
    controls.dispatchEvent({ type: "end" })
    if (clicked)
      activate(axes.find(({ view }) => view === clicked.dataset.view)?.view)
  }
  widget.addEventListener("pointermove", motion)
  for (const type of [
    "pointerup",
    "pointercancel",
    "lostpointercapture",
  ] as const)
    widget.addEventListener(type, finish)
  nav.append(widget)
  stage.append(nav)
  controls.addEventListener("change", render)
  render()
  return () => {
    controls.removeEventListener("change", render)
    nav.remove()
  }
}
