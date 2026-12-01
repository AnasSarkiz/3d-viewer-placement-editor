import { Color } from "three"

const equalPlacement = (a, b) =>
  a.x === b.x && a.y === b.y && a.rot === b.rot && a.side === b.side

// Moving an existing placement as a rigid group preserves the relation between
// the two footprints, including when both are flipped to the other face.
function sameRelativePose(a, b, pa, pb) {
  if (a.side !== b.side || pa.side !== pb.side) return false
  function relative(p, q) {
    const angle = (p.rot * Math.PI) / 180,
      c = Math.cos(angle),
      s = Math.sin(angle)
    const dx = q.x - p.x,
      dy = q.y - p.y,
      face = p.side === "bottom" ? -1 : 1
    return [dx * c + dy * s, face * (-dx * s + dy * c), face * (q.rot - p.rot)]
  }
  const [x, y, r] = relative(a, b),
    [nx, ny, nr] = relative(pa, pb)
  const delta = ((((nr - r) % 360) + 540) % 360) - 180
  return Math.hypot(nx - x, ny - y) < 1e-5 && Math.abs(delta) < 1e-5
}

export class CourtyardContacts {
  constructor(parts, geometry) {
    this.parts = parts
    this.geometry = geometry
    this.snapshots = new WeakMap()
    this.contacts = new Map()
    this.separated = new Set()
    this.movers = []
  }
  sync(poses, original, activeIds = []) {
    if (this.poses === poses) return
    const previous = this.poses ?? original
    this.poses = poses
    const saved = this.snapshots.get(poses)
    if (saved) {
      this.contacts = saved.contacts
      this.separated = saved.separated
      this.movers = saved.movers
      return
    }
    this.authored ??= this.geometry.courtyardIntersections(original)
    const changed = new Set(
      this.parts
        .filter(({ id }) => !equalPlacement(previous[id], poses[id]))
        .map((p) => p.id),
    )
    if (changed.size) {
      const moving = new Set(activeIds.length ? activeIds : changed)
      const next = new Map(this.contacts)
      const separated = new Set(this.separated)
      const overlaps = this.geometry.courtyardIntersections(poses, changed)
      // Contacts not touched by this edit retain the direction of their last move.
      for (const [key, { refs }] of next)
        if (refs.some((id) => changed.has(id))) next.delete(key)
      for (const [key, { refs }] of this.authored) {
        if (refs.some((id) => changed.has(id)) && !overlaps.has(key))
          separated.add(key)
      }
      for (const [key, overlap] of overlaps) {
        const [a, b] = overlap.refs
        const movedA = Boolean(
          original[a] && !equalPlacement(poses[a], original[a]),
        )
        const movedB = Boolean(
          original[b] && !equalPlacement(poses[b], original[b]),
        )
        if (
          (!movedA && !movedB) ||
          (movedA &&
            movedB &&
            sameRelativePose(original[a], original[b], poses[a], poses[b]))
        ) {
          separated.delete(key)
          continue
        }
        if (moving.has(a) && moving.has(b)) continue
        // Some authored courtyards overlap even at rest. Sliding out of that
        // overlap is not a new collision. After clearance, any re-entry is new.
        const baseline = this.authored.get(key)
        if (
          baseline &&
          !separated.has(key) &&
          overlap.area <= baseline.area + 1e-10 * Math.max(1, baseline.area)
        )
          continue
        next.set(key, { ...overlap, blocker: moving.has(a) ? b : a })
      }
      this.contacts = next
      this.separated = separated
      this.movers = [...changed]
    }
    this.snapshots.set(poses, {
      contacts: this.contacts,
      separated: this.separated,
      movers: this.movers,
    })
  }
  get pairs() {
    return [...this.contacts.values()].map((c) => c.refs)
  }
  get blockers() {
    return new Set([...this.contacts.values()].map((c) => c.blocker))
  }
}

export const ROTATION_OPACITY = 0.56

// Use cached variants so changing one component never mutates shared materials.
export class PartHighlights {
  constructor(roots) {
    this.roots = roots
    this.active = new Map()
    this.variants = new Map()
    this.rotationMaterials = new Map()
    this.rotationOpacity = ROTATION_OPACITY
  }
  update(next, rotationOpacity = ROTATION_OPACITY) {
    if (this.rotationOpacity !== rotationOpacity) {
      this.rotationOpacity = rotationOpacity
      for (const [material, opacity] of this.rotationMaterials)
        material.opacity = opacity * rotationOpacity
    }
    for (const [id, { kind, slots }] of this.active) {
      if (next.get(id) === kind) continue
      for (const [mesh, material] of slots) mesh.material = material
      this.active.delete(id)
    }
    for (const [id, kind] of next) {
      if (this.active.has(id)) continue
      const slots = new Map()
      for (const root of this.roots.get(id) ?? [])
        root.traverseVisible((mesh) => {
          if (
            !mesh.isMesh ||
            mesh.userData.placementLoading ||
            !mesh.material ||
            slots.has(mesh)
          )
            return
          const original = mesh.material
          slots.set(mesh, original)
          mesh.material = Array.isArray(original)
            ? original.map((m) => this.variant(m, kind))
            : this.variant(original, kind)
        })
      this.active.set(id, { kind, slots })
    }
  }
  variant(original, kind) {
    let styles = this.variants.get(original)
    if (!styles) {
      styles = new Map()
      this.variants.set(original, styles)
    }
    if (styles.has(kind)) return styles.get(kind)
    const material = original.clone()
    if (kind === "rotation") {
      material.transparent = true
      material.depthWrite = false
      material.forceSinglePass = true
      material.opacity = original.opacity * this.rotationOpacity
      this.rotationMaterials.set(material, original.opacity)
    } else {
      const obstacle = kind === "obstruction",
        hover = kind === "hover"
      const color = new Color(
        obstacle ? "#ee3549" : hover ? "#7bb7da" : "#48a7ee",
      )
      material.color?.lerp(color, obstacle ? 0.97 : hover ? 0.42 : 0.82)
      if (material.emissive) {
        material.emissive.copy(color)
        material.emissiveIntensity = obstacle ? 0.28 : hover ? 0.1 : 0.22
      }
    }
    material.userData.placementFeedback = kind
    styles.set(kind, material)
    return material
  }
  dispose() {
    this.update(new Map())
    for (const styles of this.variants.values())
      for (const m of styles.values()) m.dispose()
    this.variants.clear()
    this.rotationMaterials.clear()
  }
}
