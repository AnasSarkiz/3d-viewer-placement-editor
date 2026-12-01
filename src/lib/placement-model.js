import { PlacementGroups } from "./placement-groups.js"
export { onBoard } from "./board-boundary.js"

// PCB footprints have a placement origin that can differ from their bounding-box center.
export function footprintCorners(part, pose) {
  const center = part.pcbCenter || part.nativePcb?.center || part
  const a = (-(part.rot || 0) * Math.PI) / 180,
    b = (pose.rot * Math.PI) / 180
  const ox = center.x - part.x,
    oy = center.y - part.y
  const lx = Math.cos(a) * ox - Math.sin(a) * oy,
    ly = Math.sin(a) * ox + Math.cos(a) * oy
  const mirror = pose.side === part.side ? 1 : -1
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const x = lx + (sx * part.w) / 2,
      y = (ly + (sy * part.h) / 2) * mirror
    return {
      x: pose.x + Math.cos(b) * x - Math.sin(b) * y,
      y: pose.y + Math.sin(b) * x + Math.cos(b) * y,
    }
  })
}

const precision = 1000000
const historyLimit = 80
const rounded = (n) => Math.round(n * precision) / precision || 0
const angle = (n) => rounded(((n % 360) + 360) % 360) % 360
export const angleDelta = (from, to) => {
  const delta = angle(to - from)
  return delta > 180 ? rounded(delta - 360) : delta
}
const equal = (a, b) =>
  a.x === b.x && a.y === b.y && a.rot === b.rot && a.side === b.side
const signed = (n) => (n > 0 ? "+" + rounded(n) : String(rounded(n)))

export function reviseHistoryPlacement(states, step, id, pose) {
  if (
    !Number.isInteger(step) ||
    step < 1 ||
    !Object.hasOwn(states[step] ?? {}, id) ||
    ![pose.x, pose.y, pose.rot].every((n) =>
      Number.isSafeInteger(Math.round(n * precision)),
    ) ||
    !["top", "bottom"].includes(pose.side)
  )
    return null
  let revised = {
    x: rounded(pose.x),
    y: rounded(pose.y),
    rot: angle(pose.rot),
    side: pose.side,
  }
  if (equal(revised, states[step][id])) return null

  const next = states.slice()
  for (let index = step; index < states.length; index++) {
    const current = states[index][id]
    if (index > step) {
      const previous = states[index - 1][id]
      revised = { ...revised }
      // Keep the absolute values explicitly set by later steps.
      for (const key of ["x", "y", "rot", "side"]) {
        if (current[key] !== previous[key]) revised[key] = current[key]
      }
    }
    if (!equal(revised, current))
      next[index] = { ...states[index], [id]: revised }
  }
  return next
}

export class PlacementModel {
  constructor(parts, board, boardEdits) {
    this.board = board
    this.boardEdits = boardEdits
    this.parts = parts
    this.partById = new Map(parts.map((part) => [part.id, part]))
    this.original = Object.fromEntries(
      parts.map((part) => [
        part.id,
        {
          x: rounded(part.x),
          y: rounded(part.y),
          rot: angle(part.rot || 0),
          side: part.side === "bottom" ? "bottom" : "top",
        },
      ]),
    )
    this.poses = { ...this.original }
    this.selected = []
    this.groups = new PlacementGroups(parts.map((part) => part.id))
    this.authoredLocks = parts
      .filter((part) => part.nativePcb?.locked === true)
      .map((part) => part.id)
    this.locked = new Set(this.authoredLocks)
    this.onChange = () => {}
    this.past = []
    this.future = []
    this.gesture = null
  }

  label(id) {
    return this.partById.get(id)?.reference ?? id
  }

  get canUndo() {
    return this.past.length > 0
  }
  get canRedo() {
    return this.future.length > 0
  }
  get boardProposal() {
    return this.poses.$board ?? this.boardEdits?.original
  }
  previewBoard(snapshot) {
    if (!this.boardEdits || !this.gesture) return
    const next = this.boardEdits.normalize(snapshot)
    this.poses = { ...this.poses, $board: next }
    this.onChange("preview")
  }
  get hasLockedSelection() {
    return this.selected.some((id) => this.locked.has(id))
  }
  placementChanged(id, baseline = this.original) {
    return !equal(this.poses[id], baseline[id])
  }
  get changedIds() {
    return this.parts
      .filter((p) => this.placementChanged(p.id))
      .map((p) => p.id)
  }

  get lastMovedGroup() {
    return this.poses.$lastMovedGroup ?? []
  }

  expandSelection(ids) {
    const recent = this.lastMovedGroup
    return [
      ...new Set(
        ids.flatMap((id) =>
          recent.includes(id) ? recent : this.groups.expand([id]),
        ),
      ),
    ]
  }

  select(ids) {
    const next = [...new Set(ids)].filter((id) =>
      Object.hasOwn(this.original, id),
    )
    if (
      next.length === this.selected.length &&
      next.every((id, i) => id === this.selected[i])
    )
      return
    this.commit()
    this.selected = next
    this.onChange("selection")
  }

  setLocked(ids, locked) {
    const known = ids.filter((id) => Object.hasOwn(this.original, id))
    if (!known.some((id) => this.locked.has(id) !== locked)) return
    this.cancel()
    this.begin([])
    for (const id of known) {
      if (locked) this.locked.add(id)
      else this.locked.delete(id)
    }
    this.poses = { ...this.poses, $locked: [...this.locked] }
    this.commit()
  }

  editGroup(action, ids = this.selected) {
    this.cancel()
    const affected = action === "split" ? ids : this.groups.expand(ids)
    const savedChanged = this.groups[action](ids)
    let recent = this.lastMovedGroup
    if (
      (savedChanged || action === "split" || action === "ungroup") &&
      affected.some((id) => recent.includes(id))
    ) {
      recent =
        action === "split" ? recent.filter((id) => !ids.includes(id)) : []
      if (recent.length < 2) recent = []
    } else if (!savedChanged) return false
    this.begin([])
    this.poses = {
      ...this.poses,
      $groups: this.groups.groups,
      $lastMovedGroup: recent,
    }
    return this.commit()
  }

  restoreControls() {
    this.groups.restore(this.poses.$groups)
    this.locked = new Set(this.poses.$locked ?? this.authoredLocks)
  }

  canTransform(ids = this.selected) {
    if (!ids.some((id) => this.locked.has(id))) return true
    this.onBlocked?.()
    return false
  }

  center(poses = this.poses, ids = this.selected) {
    if (!ids.length) return { x: 0, y: 0, rot: 0 }
    const x = ids.reduce((sum, id) => sum + poses[id].x, 0) / ids.length
    const y = ids.reduce((sum, id) => sum + poses[id].y, 0) / ids.length
    return { x, y, rot: poses[ids[0]].rot }
  }

  handleCenter(pivotMode, poses = this.poses, ids = this.selected) {
    const active = poses[ids.at(-1)]
    if (pivotMode === "pivot" && active) return active
    const center = this.center(poses, ids)
    return { ...center, rot: active?.rot ?? 0 }
  }

  begin(ids = this.selected) {
    if (this.gesture) return true
    if (!this.canTransform(ids)) return false
    this.gesture = {
      before: this.poses,
      base: this.poses,
      ids: ids.slice(),
      center: this.center(this.poses, ids),
    }
    return true
  }

  // Advance the working selection without committing any part of the command.
  // Escape and undo still reference the snapshot taken by begin().
  beginStep(ids) {
    if (!this.begin(ids)) return false
    this.gesture.base = this.poses
    this.gesture.ids = ids.slice()
    this.gesture.center = this.center(this.poses, ids)
    return true
  }

  // Each pointer update is relative to the start of its current step.
  transform(mapPose) {
    const standalone = !this.gesture
    if (!this.begin()) return
    const { base, ids, center } = this.gesture
    const next = { ...this.poses }
    let modified = false
    for (const id of ids) {
      const pose = mapPose(base[id], center, id)
      if (
        ![pose.x, pose.y, pose.rot].every(
          (n) =>
            Number.isFinite(n) &&
            Number.isSafeInteger(Math.round(n * precision)),
        )
      )
        continue
      const clean = {
        x: rounded(pose.x),
        y: rounded(pose.y),
        rot: angle(pose.rot),
        side: pose.side,
      }
      if (!equal(clean, next[id])) {
        next[id] = clean
        modified = true
      }
    }
    if (modified) {
      this.poses = next
      if (!standalone) this.onChange("preview")
    }
    if (standalone) this.commit()
  }

  translate(dx, dy) {
    this.transform((p) => ({ ...p, x: p.x + dx, y: p.y + dy }))
  }

  rigidMove(p, center, dx, dy, degrees) {
    const rad = (degrees * Math.PI) / 180
    const c = Math.cos(rad),
      s = Math.sin(rad)
    const x = p.x - center.x,
      y = p.y - center.y
    return {
      ...p,
      x: center.x + c * x - s * y + dx,
      y: center.y + s * x + c * y + dy,
      rot: p.rot + degrees,
    }
  }

  rotate(degrees) {
    this.applyPlacement({ degrees })
  }

  applyPlacement({
    dx = 0,
    dy = 0,
    degrees = 0,
    flipSide = false,
    pivot = undefined,
  }) {
    if (!degrees && !flipSide) {
      this.translate(dx, dy)
      return
    }
    this.transform((p, center) => {
      const next = this.rigidMove(p, pivot ?? center, dx, dy, degrees)
      if (flipSide) next.side = p.side === "top" ? "bottom" : "top"
      return next
    })
  }

  setAxes(values, pivotMode = "center") {
    if (
      ["x", "y", "rot"].some(
        (k) => values[k] !== undefined && !Number.isFinite(values[k]),
      )
    )
      return
    const center = this.handleCenter(
      pivotMode,
      this.gesture?.base ?? this.poses,
      this.gesture?.ids ?? this.selected,
    )
    this.applyPlacement({
      pivot: center,
      dx: (values.x ?? center.x) - center.x,
      dy: (values.y ?? center.y) - center.y,
      degrees:
        values.rot === undefined ? 0 : angleDelta(center.rot, values.rot),
      flipSide: values.flipSide,
    })
  }

  setSide(side) {
    if (side !== "top" && side !== "bottom") return
    this.transform((p) => ({ ...p, side }))
  }

  flip() {
    this.applyPlacement({ flipSide: true })
  }

  commit() {
    if (!this.gesture) return false
    const { before, ids } = this.gesture
    this.gesture = null
    const boardChanged =
      this.boardEdits &&
      before.$board !== this.poses.$board &&
      JSON.stringify(before.$board ?? this.boardEdits.original) !==
        JSON.stringify(this.boardProposal)
    if (
      !boardChanged &&
      before.$groups === this.poses.$groups &&
      before.$locked === this.poses.$locked &&
      before.$lastMovedGroup === this.poses.$lastMovedGroup &&
      this.parts.every((p) => equal(before[p.id], this.poses[p.id]))
    )
      return false
    // A separate placement edit of a remembered member ends the temporary
    // group. Keep this in the same undo entry as the placement.
    if (ids.some((id) => !equal(before[id], this.poses[id]))) {
      if (ids.length > 1)
        this.poses = { ...this.poses, $lastMovedGroup: ids.slice() }
      else if (this.lastMovedGroup.includes(ids[0]))
        this.poses = { ...this.poses, $lastMovedGroup: [] }
    }
    this.past.push(before)
    if (this.past.length > historyLimit) this.past.shift()
    this.future = []
    this.onChange("commit")
    return true
  }

  cancel() {
    if (!this.gesture) return
    this.poses = this.gesture.before
    this.gesture = null
    this.onChange("cancel")
  }

  undo() {
    this.cancel()
    if (!this.canUndo) return
    this.future.push(this.poses)
    this.poses = this.past.pop()
    this.restoreControls()
    this.onChange("undo")
  }

  redo() {
    this.cancel()
    if (!this.canRedo) return
    this.past.push(this.poses)
    this.poses = this.future.pop()
    this.restoreControls()
    this.onChange("redo")
  }

  historyStates() {
    return [
      ...this.past,
      this.gesture?.before ?? this.poses,
      ...this.future.slice().reverse(),
    ]
  }

  replaceHistory(states, cursor, reason = "history-jump") {
    if (!Number.isInteger(cursor) || cursor < 0 || cursor >= states.length)
      return false
    this.gesture = null
    this.past = states.slice(0, cursor)
    this.poses = states[cursor]
    this.future = states.slice(cursor + 1).reverse()
    this.restoreControls()
    this.onChange(reason)
    return true
  }

  reset() {
    this.cancel()
    // Reset is one undoable edit, including mechanical changes and user locks.
    this.begin([])
    this.poses = { ...this.original }
    this.selected = []
    this.restoreControls()
    if (!this.commit()) this.onChange("selection")
  }

  revert(ids = this.selected, includeBoard = false) {
    this.commit()
    if (!this.begin(ids)) return
    const next = { ...this.poses }
    if (includeBoard) delete next.$board
    for (const id of ids) {
      if (Object.hasOwn(this.original, id)) next[id] = this.original[id]
    }
    this.poses = next
    this.commit()
  }

  prompt() {
    const ids = this.changedIds
    if (!ids.length) return ""
    const location = (p) =>
      "(x " +
      p.x +
      " mm, y " +
      p.y +
      " mm), " +
      p.rot +
      "°, " +
      p.side +
      " side"
    const entry = this.board.sourcePath ? " in " + this.board.sourcePath : ""
    const lines = [
      "Update the staged PCB placements for " +
        this.board.boardTitle +
        entry +
        ".",
      "",
      "Use board X/Y in millimetres for both sides. Positions are footprint origins. Angles are counterclockwise as viewed from above. Apply the absolute targets below.",
      "",
    ]
    for (const id of ids) {
      const source = this.original[id],
        target = this.poses[id]
      const part = this.partById.get(id)
      const delta = [
        "Δx " + signed(target.x - source.x) + " mm",
        "Δy " + signed(target.y - source.y) + " mm",
        "Δrotation " + signed(angleDelta(source.rot, target.rot)) + "°",
      ]
      if (source.side !== target.side)
        delta.push("flip " + source.side + " → " + target.side)
      lines.push(part.reference + (part.part ? " (" + part.part + ")" : ""))
      const identifiers = [
        part.sourceComponentId,
        part.pcbComponentId,
        ...part.cadComponentIds,
      ].filter(Boolean)
      lines.push("  Circuit JSON IDs " + identifiers.join(", "))
      if (part.group) lines.push("  Source group " + part.group)
      lines.push("  From " + location(source))
      lines.push("  To " + location(target))
      lines.push("  " + delta.join(", "), "")
    }
    lines.push(
      "Update the placement props or owning layout groups. Convert the absolute targets into each parent group’s coordinates and rotation before setting pcbX, pcbY, pcbRotation and layer. Preserve reference designators, footprints, pin assignments, nets and the placement of other components.",
    )
    return lines.join("\n")
  }
}
