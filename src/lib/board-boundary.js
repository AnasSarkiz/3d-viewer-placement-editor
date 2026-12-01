// PCB units are millimetres. Treat a point within 0.1 micrometre of the
// perimeter as touching; several registry outlines contain a repeated endpoint.
const EPS = 0.0001
const preparedOutlines = new WeakMap()
const cross = (ax, ay, bx, by) => ax * by - ay * bx

function prepare(board) {
  let profile = preparedOutlines.get(board)
  if (profile) return profile
  let source = board.outline
  if (!source?.length) {
    if (!Number.isFinite(board.width) || !Number.isFinite(board.height))
      return null
    const { x = 0, y = 0 } = board.center || {}
    const w = board.width / 2,
      h = board.height / 2
    source = [
      { x: x - w, y: y - h },
      { x: x + w, y: y - h },
      { x: x + w, y: y + h },
      { x: x - w, y: y + h },
    ]
  }
  const points = []
  for (const p of source) {
    const last = points.at(-1)
    if (!last || Math.hypot(last.x - p.x, last.y - p.y) > EPS) points.push(p)
  }
  if (
    points.length > 2 &&
    Math.hypot(points[0].x - points.at(-1).x, points[0].y - points.at(-1).y) <=
      EPS
  )
    points.pop()
  if (points.length < 3) return null
  const edges = points.map((a, i) => {
    const b = points[(i + 1) % points.length],
      dx = b.x - a.x,
      dy = b.y - a.y
    return {
      a,
      b,
      dx,
      dy,
      length: Math.hypot(dx, dy),
      minX: Math.min(a.x, b.x) - EPS,
      maxX: Math.max(a.x, b.x) + EPS,
      minY: Math.min(a.y, b.y) - EPS,
      maxY: Math.max(a.y, b.y) + EPS,
    }
  })
  let clockwise = false,
    counterclockwise = false
  edges.forEach((e, i) => {
    const next = edges[(i + 1) % edges.length],
      turn = cross(e.dx, e.dy, next.dx, next.dy)
    if (turn > 1e-12) counterclockwise = true
    if (turn < -1e-12) clockwise = true
  })
  profile = { edges, convex: !(clockwise && counterclockwise) }
  preparedOutlines.set(board, profile)
  return profile
}

function contains(p, profile) {
  let inside = false
  for (const e of profile.edges) {
    if (p.y < e.minY || p.y > e.maxY) continue
    if (
      p.x >= e.minX &&
      p.x <= e.maxX &&
      Math.abs(cross(e.dx, e.dy, p.x - e.a.x, p.y - e.a.y)) <= EPS * e.length
    )
      return true
    if (
      e.a.y > p.y !== e.b.y > p.y &&
      p.x < e.a.x + (e.dx * (p.y - e.a.y)) / e.dy
    )
      inside = !inside
  }
  return inside
}

export function onBoard(point, board) {
  const profile = prepare(board)
  return !profile || contains(point, profile)
}

export function footprintCrossesEdge(corners, board) {
  const profile = prepare(board)
  if (!profile) return false
  if (corners.some((point) => !contains(point, profile))) return true
  if (profile.convex) return false
  // A rectangle can bridge a concave notch with all four corners on board.
  // Split each footprint edge at perimeter crossings and check each open span.
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i],
      b = corners[(i + 1) % corners.length],
      dx = b.x - a.x,
      dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    if (length <= EPS) continue
    const fractions = [0, 1],
      tEps = EPS / length
    const add = (t) => {
      if (t > tEps && t < 1 - tEps) fractions.push(t)
    }
    for (const e of profile.edges) {
      if (
        Math.max(a.x, b.x) < e.minX ||
        Math.min(a.x, b.x) > e.maxX ||
        Math.max(a.y, b.y) < e.minY ||
        Math.min(a.y, b.y) > e.maxY
      )
        continue
      const qx = e.a.x - a.x,
        qy = e.a.y - a.y,
        det = cross(dx, dy, e.dx, e.dy)
      if (Math.abs(det) > 1e-12 * length * e.length) {
        const u = cross(qx, qy, dx, dy) / det
        if (u >= -EPS / e.length && u <= 1 + EPS / e.length)
          add(cross(qx, qy, e.dx, e.dy) / det)
      } else if (Math.abs(cross(dx, dy, qx, qy)) <= EPS * length) {
        add((qx * dx + qy * dy) / (length * length))
        add(((e.b.x - a.x) * dx + (e.b.y - a.y) * dy) / (length * length))
      }
    }
    fractions.sort((x, y) => x - y)
    for (let j = 1; j < fractions.length; j++) {
      if (fractions[j] - fractions[j - 1] <= tEps) continue
      const t = (fractions[j] + fractions[j - 1]) / 2
      if (!contains({ x: a.x + t * dx, y: a.y + t * dy }, profile)) return true
    }
  }
  return false
}

export function pointSegmentDistanceSquared(p, a, b) {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    lengthSquared = dx * dx + dy * dy
  const t = lengthSquared
    ? Math.max(
        0,
        Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared),
      )
    : 0
  const x = p.x - a.x - t * dx,
    y = p.y - a.y - t * dy
  return x * x + y * y
}

// A rounded rectangular land is its inset rectangle swept by a disk.
// For a pill the inset is a line segment, and for a circle it is one point.
export function roundedFootprintCrossesEdge(core, radius, board) {
  if (footprintCrossesEdge(core, board)) return true
  if (radius <= EPS) return false
  const profile = prepare(board)
  if (!profile) return false
  const threshold = (radius - EPS) ** 2
  for (let i = 0; i < core.length; i++) {
    const a = core[i],
      b = core[(i + 1) % core.length]
    const left = Math.min(a.x, b.x) - radius,
      right = Math.max(a.x, b.x) + radius
    const bottom = Math.min(a.y, b.y) - radius,
      top = Math.max(a.y, b.y) + radius
    for (const edge of profile.edges) {
      if (
        edge.minX > right ||
        edge.maxX < left ||
        edge.minY > top ||
        edge.maxY < bottom
      )
        continue
      if (
        pointSegmentDistanceSquared(a, edge.a, edge.b) < threshold ||
        pointSegmentDistanceSquared(b, edge.a, edge.b) < threshold ||
        pointSegmentDistanceSquared(edge.a, a, b) < threshold ||
        pointSegmentDistanceSquared(edge.b, a, b) < threshold
      )
        return true
    }
  }
  return false
}
