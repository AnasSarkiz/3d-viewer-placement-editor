import { scaleHandles } from "./board-outline.js"

const ns = "http://www.w3.org/2000/svg"
function svg(parent, tag, attrs) {
  const el = document.createElementNS(ns, tag)
  for (const [name, value] of Object.entries(attrs))
    el.setAttribute(name, value)
  parent.append(el)
  return el
}
const coords = (points) =>
  points.map((p) => p.x.toFixed(2) + "," + p.y.toFixed(2)).join(" ")
const length = (x, y) => Math.hypot(x, y)
function segmentDistance(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const t = Math.max(
    0,
    Math.min(
      1,
      ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1),
    ),
  )
  return length(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

export class OutlineOverlay {
  constructor(host, groups) {
    this.svg = svg(host, "svg", {
      class: "board-outline-overlay",
      "aria-hidden": "true",
    })
    this.frame = svg(this.svg, "polygon", { class: "board-scale-frame" })
    this.halo = svg(this.svg, "polygon", { class: "board-contour-halo" })
    this.contour = svg(this.svg, "polygon", { class: "board-contour" })
    this.vertices = groups.map((group, i) => ({
      kind: "vertex",
      group,
      el: svg(this.svg, "circle", { "data-outline-point": i, r: 3.7 }),
      cursor: "move",
    }))
    this.handles = scaleHandles.map((handle) => ({
      kind: "scale",
      handle,
      el: svg(this.svg, "rect", {
        "data-scale-handle": handle.name,
        x: -4.5,
        y: -4.5,
        width: 9,
        height: 9,
        rx: 1.4,
      }),
    }))
    this.show(false)
  }
  show(visible) {
    this.svg.style.display = visible ? "block" : "none"
  }
  draw(points, state, project, active) {
    this.show(true)
    const projected = points.map(project),
      line = coords(projected)
    this.contour.setAttribute("points", line)
    this.halo.setAttribute("points", line)
    const c = state.center,
      mid = project(c)
    const x = project({ x: c.x + state.width / 2, y: c.y }),
      y = project({ x: c.x, y: c.y + state.height / 2 })
    const xx = x.x - mid.x,
      xy = x.y - mid.y,
      yx = y.x - mid.x,
      yy = y.y - mid.y
    const wx = length(xx, xy) || 1,
      wy = length(yx, yy) || 1
    const sine = Math.abs(xx * yy - xy * yx) / (wx * wy)
    // Offset the grips in screen pixels, so a corner point and the enclosing
    // square stay separately grabbable at every zoom and either board face.
    const pad = Math.min(25, 11 / Math.max(0.01, sine))
    for (const item of this.handles) {
      const h = item.handle
      const anchor = project({
        x: c.x + (h.x * state.width) / 2,
        y: c.y + (h.y * state.height) / 2,
      })
      item.x = anchor.x + pad * ((h.x * xx) / wx + (h.y * yx) / wy)
      item.y = anchor.y + pad * ((h.x * xy) / wx + (h.y * yy) / wy)
      const angle = Math.round(
        Math.atan2(item.y - mid.y, item.x - mid.x) / (Math.PI / 4),
      )
      item.cursor = ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][
        ((angle % 4) + 4) % 4
      ]
    }
    this.frame.setAttribute("points", coords(this.handles))
    for (const item of this.vertices) {
      const index = item.group[Math.floor(item.group.length / 2)]
      Object.assign(item, projected[index])
    }
    for (const item of [...this.vertices, ...this.handles]) {
      item.el.setAttribute(
        "transform",
        "translate(" + item.x + " " + item.y + ")",
      )
      item.el.classList.toggle("active", item === active)
    }
  }
  hit(p) {
    if (this.svg.style.display === "none") return null
    let near = null,
      best = p.touch ? 17 : 9
    for (const item of [...this.handles, ...this.vertices]) {
      const d = length(p.x - item.x, p.y - item.y)
      if (d < best) {
        best = d
        near = item
      }
    }
    return near
  }
  onEdge(p, points) {
    return points.some(
      (a, i) =>
        segmentDistance(p, a, points[(i + 1) % points.length]) <=
        (p.touch ? 9 : 5),
    )
  }
}
