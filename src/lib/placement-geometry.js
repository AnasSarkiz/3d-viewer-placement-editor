import { ShapeUtils, Vector2 } from "three"
import {
  onBoard,
  pointSegmentDistanceSquared,
  roundedFootprintCrossesEdge,
} from "./board-boundary.js"

const degree = Math.PI / 180
const epsilon = 1e-7
const otherSide = (side) => (side === "top" ? "bottom" : "top")
const valid = (p) => Number.isFinite(p?.x) && Number.isFinite(p?.y)

export function footprintFrame(part, pose) {
  const a = part.rot * degree,
    b = pose.rot * degree,
    sign = part.side === pose.side ? 1 : -1
  const ca = Math.cos(a),
    sa = Math.sin(a),
    cb = Math.cos(b),
    sb = Math.sin(b)
  const xx = cb * ca + sign * sb * sa,
    xy = cb * sa - sign * sb * ca
  const yx = sb * ca - sign * cb * sa,
    yy = sb * sa + sign * cb * ca
  return {
    apply(p) {
      const dx = p.x - part.x,
        dy = p.y - part.y
      return { x: pose.x + xx * dx + xy * dy, y: pose.y + yx * dx + yy * dy }
    },
    unapply(p) {
      const dx = p.x - pose.x,
        dy = p.y - pose.y
      return { x: part.x + xx * dx + yx * dy, y: part.y + xy * dx + yy * dy }
    },
  }
}

function bounds(points) {
  let left = Infinity,
    right = -Infinity,
    top = -Infinity,
    bottom = Infinity
  for (const p of points) {
    left = Math.min(left, p.x)
    right = Math.max(right, p.x)
    bottom = Math.min(bottom, p.y)
    top = Math.max(top, p.y)
  }
  return { left, right, top, bottom }
}
function courtyardShape(element) {
  let points = element.outline
  if (element.type === "pcb_courtyard_rect") {
    if (!valid(element.center) || !(element.width > 0) || !(element.height > 0))
      return null
    const a = (element.ccw_rotation ?? 0) * degree,
      c = Math.cos(a),
      s = Math.sin(a)
    points = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([sx, sy]) => {
      const x = (sx * element.width) / 2,
        y = (sy * element.height) / 2
      return {
        x: element.center.x + x * c - y * s,
        y: element.center.y + x * s + y * c,
      }
    })
  }
  if (!points?.length || !points.every(valid)) return null
  const clean = []
  for (const p of points)
    if (
      !clean.length ||
      Math.hypot(p.x - clean.at(-1).x, p.y - clean.at(-1).y) > epsilon
    )
      clean.push(p)
  if (
    clean.length &&
    Math.hypot(clean[0].x - clean.at(-1).x, clean[0].y - clean.at(-1).y) <
      epsilon
  )
    clean.pop()
  if (clean.length < 3) return null
  // Rectangles can be clipped in one piece. Partition concave outlines so their
  // empty corners never contribute to the shared area.
  const indices =
    element.type === "pcb_courtyard_rect"
      ? [clean.map((_, i) => i)]
      : ShapeUtils.triangulateShape(
          clean.map((p) => new Vector2(p.x, p.y)),
          [],
        )
  return indices.length ? { points: clean, indices } : null
}

const cross = (a, b, p) => (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
function signedArea(points) {
  let twiceArea = 0
  for (let i = 1; i + 1 < points.length; i++)
    twiceArea += cross(points[0], points[i], points[i + 1])
  return twiceArea / 2
}

function intersectConvex(subject, clip) {
  const winding = Math.sign(signedArea(clip))
  let points = subject
  for (let i = 0; i < clip.length; i++) {
    const a = clip[i],
      b = clip[(i + 1) % clip.length],
      output = []
    let previous = points.at(-1),
      before = winding * cross(a, b, previous)
    for (const p of points) {
      const after = winding * cross(a, b, p)
      if (before < 0 !== after < 0) {
        const t = before / (before - after)
        output.push({
          x: previous.x + t * (p.x - previous.x),
          y: previous.y + t * (p.y - previous.y),
        })
      }
      if (after >= 0) output.push(p)
      previous = p
      before = after
    }
    if (output.length < 3) return null
    points = output
  }
  const area = signedArea(points)
  // Suppress floating-point residue on coincident edges, without adding a
  // clearance margin to either authored polygon.
  const { left, right, top, bottom } = bounds(points)
  if (
    Math.abs(area) <=
    32 * Number.EPSILON * Math.max(1, (right - left) ** 2, (top - bottom) ** 2)
  )
    return null
  return { points: area < 0 ? points.reverse() : points, area: Math.abs(area) }
}

function verticesNearEdges(vertices, outline, maxGapSquared) {
  return vertices.some((p) =>
    outline.some(
      (a, i) =>
        pointSegmentDistanceSquared(p, a, outline[(i + 1) % outline.length]) <=
        maxGapSquared,
    ),
  )
}

function courtyardsWithinGap(a, b, maxGapSquared) {
  const dx = Math.max(0, a.left - b.right, b.left - a.right)
  const dy = Math.max(0, a.bottom - b.top, b.bottom - a.top)
  if (dx * dx + dy * dy > maxGapSquared) return false
  if (
    verticesNearEdges(a.points, b.points, maxGapSquared) ||
    verticesNearEdges(b.points, a.points, maxGapSquared)
  )
    return true
  // A courtyard can sit wholly inside another, or two long edges can cross
  // with all vertices far apart. In both cases the clearance is zero.
  return (
    dx === 0 &&
    dy === 0 &&
    a.pieces.some((first) =>
      b.pieces.some((second) => intersectConvex(first, second)),
    )
  )
}

function padInfo(e, ports) {
  const poly =
    e.shape === "polygon" && e.points?.length >= 3 && e.points.every(valid)
      ? { outline: e.points }
      : null
  let center = valid(e) ? e : ports.get(e.pcb_port_id)
  if (!valid(center) && poly) {
    const b = bounds(poly.outline)
    center = { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }
  }
  if (!valid(center)) return null
  const w =
    e.rect_pad_width ??
    e.outer_width ??
    e.width ??
    e.outer_diameter ??
    2 * e.radius
  const h =
    e.rect_pad_height ??
    e.outer_height ??
    e.height ??
    e.outer_diameter ??
    2 * e.radius
  const a = (e.rect_ccw_rotation ?? e.ccw_rotation ?? 0) * degree,
    c = Math.cos(a),
    s = Math.sin(a)
  const round =
    e.shape === "circle" ||
    (!e.rect_pad_width && ["pill", "rotated_pill"].includes(e.shape))
  const maxRadius = Math.min(w, h) / 2
  const requestedRadius = round
    ? (e.radius ?? maxRadius)
    : (e.corner_radius ?? e.rect_border_radius ?? 0)
  const radius = poly ? 0 : Math.max(0, Math.min(maxRadius, requestedRadius))
  let core = poly?.outline ?? []
  if (!poly && Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
    const hx = w / 2 - radius,
      hy = h / 2 - radius
    // A circle has one core point; a capsule has two. Elide duplicate corners.
    const local = [[-hx, -hy]]
    if (hx > 0) local.push([hx, -hy])
    if (hx > 0 && hy > 0) local.push([hx, hy])
    if (hy > 0) local.push([-hx, hy])
    core = local.map(([x, y]) => ({
      x: center.x + c * x - s * y,
      y: center.y + s * x + c * y,
    }))
  }
  const layers = e.layers ?? [e.layer]
  return {
    id: e.pcb_smtpad_id ?? e.pcb_plated_hole_id,
    center,
    layers,
    name: e.port_hints?.[0],
    core,
    radius,
    contains(q) {
      if (poly) return onBoard(q, poly)
      const dx = q.x - center.x,
        dy = q.y - center.y
      const x = Math.abs(c * dx + s * dy),
        y = Math.abs(-s * dx + c * dy)
      if (
        !Number.isFinite(w) ||
        !Number.isFinite(h) ||
        x > w / 2 + epsilon ||
        y > h / 2 + epsilon
      )
        return false
      if (radius)
        return (
          Math.hypot(
            Math.max(0, x - (w / 2 - radius)),
            Math.max(0, y - (h / 2 - radius)),
          ) <=
          radius + epsilon
        )
      return true
    },
  }
}

export function createPlacementGeometry(parts, circuit) {
  const records = parts.map((part) => ({ part, shapes: [], pads: [] }))
  const collisionRecords = [...records]
  const byRef = new Map(records.map((record) => [record.part.id, record]))
  const byPcb = new Map(
    records.map((record) => [record.part.pcbComponentId, record]),
  )
  const pcbs = new Map(
    circuit
      .filter((e) => e.type === "pcb_component")
      .map((e) => [e.pcb_component_id, e]),
  )
  const ports = new Map(
    circuit.filter((e) => e.type === "pcb_port").map((e) => [e.pcb_port_id, e]),
  )
  for (const e of circuit) {
    let record = byPcb.get(e.pcb_component_id)
    if (e.type === "pcb_courtyard_rect" || e.type === "pcb_courtyard_outline") {
      const shape = courtyardShape(e)
      if (!shape) continue
      if (!record) {
        // A do-not-place footprint can reserve space even without a CAD model.
        const pcb = pcbs.get(e.pcb_component_id)
        if (!pcb) continue
        const part = {
          id: pcb.pcb_component_id,
          ...(pcb.footprint_origin ?? pcb.center),
          rot: pcb.rotation ?? 0,
          side: pcb.layer,
        }
        record = { part, shapes: [], pads: [] }
        byPcb.set(pcb.pcb_component_id, record)
        byRef.set(part.id, record)
        collisionRecords.push(record)
      }
      record.shapes.push({ ...shape, side: e.layer ?? record.part.side })
    } else if (
      record &&
      (e.type === "pcb_smtpad" || e.type === "pcb_plated_hole")
    ) {
      const pad = padInfo(e, ports)
      if (pad) record.pads.push(pad)
    }
  }
  for (const record of records) {
    const pcb = pcbs.get(record.part.pcbComponentId) ?? record.part.nativePcb
    if (record.shapes.length || !pcb?.obstructs_within_bounds) continue
    // pcb_component width/height describe its bounds in authored board axes.
    // Apply only the subsequent pose delta, as for a pre-positioned courtyard.
    const shape = courtyardShape({
      type: "pcb_courtyard_rect",
      center: pcb.center,
      width: pcb.width,
      height: pcb.height,
    })
    if (shape)
      record.shapes.push({ ...shape, side: pcb.layer ?? record.part.side })
  }
  const origin = (id, pose) => ({
    id,
    x: pose.x,
    y: pose.y,
    kind: "origin",
    side: pose.side,
  })
  const padAnchor = (id, pad, transform, side) => ({
    id,
    ...transform.apply(pad.center),
    kind: "pad",
    padId: pad.id,
    padName: pad.name,
    side,
  })
  function polygons(record, pose = record.part) {
    if (pose === record.cachedPose) return record.cachedPolygons
    const transform = footprintFrame(record.part, pose)
    record.cachedPose = pose
    record.cachedPolygons = record.shapes.map((shape) => {
      const points = shape.points.map(transform.apply)
      const pieces = shape.indices.map((indices) =>
        indices.map((i) => points[i]),
      )
      return {
        ...bounds(points),
        points,
        id: record.part.id,
        side:
          pose.side === record.part.side ? shape.side : otherSide(shape.side),
        pieces,
      }
    })
    return record.cachedPolygons
  }
  function courtyardIntersections(poses, changed) {
    const shapes = collisionRecords
      .flatMap((record) => polygons(record, poses[record.part.id]))
      .sort((a, b) => a.left - b.left)
    const found = new Map()
    for (let i = 0; i < shapes.length; i++)
      for (let j = i + 1; j < shapes.length; j++) {
        const a = shapes[i],
          b = shapes[j]
        if (b.left >= a.right - epsilon) break
        if (
          a.id === b.id ||
          a.side !== b.side ||
          Math.min(a.top, b.top) - Math.max(a.bottom, b.bottom) <= epsilon
        )
          continue
        if (changed && !changed.has(a.id) && !changed.has(b.id)) continue
        const pair = a.id < b.id ? [a.id, b.id] : [b.id, a.id],
          key = JSON.stringify(pair)
        for (const first of a.pieces)
          for (const second of b.pieces) {
            const intersection = intersectConvex(first, second)
            if (!intersection) continue
            let contact = found.get(key)
            if (!contact) {
              contact = { refs: pair, area: 0, regions: [] }
              found.set(key, contact)
            }
            contact.area += intersection.area
            contact.regions.push({ side: a.side, points: intersection.points })
          }
      }
    return found
  }
  let baseline
  return {
    courtyards(id, pose) {
      const record = byRef.get(id)
      return record ? polygons(record, pose) : []
    },
    nearbyCourtyards(poses, movingIds, side, maxGapMm) {
      const movingRefs = new Set(movingIds),
        moving = [],
        stationary = [],
        nearby = new Set()
      const maxGapSquared = (maxGapMm + epsilon) ** 2
      for (const record of collisionRecords) {
        const group = movingRefs.has(record.part.id) ? moving : stationary
        for (const shape of polygons(record, poses[record.part.id]))
          if (shape.side === side) group.push(shape)
      }
      for (const part of moving)
        for (const neighbor of stationary) {
          if (!courtyardsWithinGap(part, neighbor, maxGapSquared)) continue
          nearby.add(part)
          nearby.add(neighbor)
        }
      return nearby
    },
    padsOutsideBoard(id, pose, board) {
      const record = byRef.get(id)
      if (!record || !pose || !board) return []
      if (record.padPose === pose && record.padBoard === board)
        return record.outsidePads
      const frame = footprintFrame(record.part, pose),
        outside = []
      for (const pad of record.pads) {
        if (
          pad.core.length &&
          roundedFootprintCrossesEdge(
            pad.core.map(frame.apply),
            pad.radius,
            board,
          )
        ) {
          outside.push({ id: pad.id, name: pad.name })
        }
      }
      record.padPose = pose
      record.padBoard = board
      record.outsidePads = outside
      return outside
    },
    courtyardIntersections,
    overlappingCourtyardPairs(poses, changed) {
      return new Map(
        Array.from(courtyardIntersections(poses, changed), ([key, contact]) => [
          key,
          contact.refs,
        ]),
      )
    },
    newCourtyardPairs(poses) {
      baseline ??= new Set(courtyardIntersections({}).keys())
      return [...courtyardIntersections(poses)]
        .filter(([key]) => !baseline.has(key))
        .map(([, contact]) => contact.refs)
        .sort(([a, b], [c, d]) => a.localeCompare(c) || b.localeCompare(d))
    },
    referenceForPart(id, pose, worldXY) {
      const record = byRef.get(id)
      if (!record || !pose) return null
      if (!valid(worldXY)) return origin(id, pose)
      const t = footprintFrame(record.part, pose),
        q = t.unapply(worldXY)
      let best = null,
        distance = Infinity
      for (const pad of record.pads) {
        if (!pad.layers.includes(record.part.side) || !pad.contains(q)) continue
        const d = Math.hypot(q.x - pad.center.x, q.y - pad.center.y)
        if (d < distance) {
          distance = d
          best = pad
        }
      }
      return best ? padAnchor(id, best, t, pose.side) : origin(id, pose)
    },
    nearestAnchor(
      poses,
      point,
      { side, ids, exclude, maxDistance = Infinity, project = (a) => a } = {},
    ) {
      if (!valid(point) || maxDistance < 0) return null
      const included = ids ? new Set(ids) : null,
        skipped = exclude ? new Set(exclude) : null
      let best = null,
        distance = maxDistance
      function consider(anchor) {
        const screen = project(anchor)
        if (!valid(screen)) return
        const d = Math.hypot(screen.x - point.x, screen.y - point.y)
        if (
          d < distance ||
          (Math.abs(d - distance) < epsilon &&
            (!best || (anchor.kind === "pad" && best.kind === "origin")))
        ) {
          best = anchor
          distance = d
        }
      }
      for (const { part, pads } of records) {
        if ((included && !included.has(part.id)) || skipped?.has(part.id))
          continue
        const pose = poses[part.id],
          t = footprintFrame(part, pose)
        if (!side || pose.side === side) consider(origin(part.id, pose))
        const sourceSide =
          side && pose.side !== part.side ? otherSide(side) : side
        for (const pad of pads)
          if (!sourceSide || pad.layers.includes(sourceSide))
            consider(padAnchor(part.id, pad, t, side ?? pose.side))
      }
      return best
    },
  }
}
