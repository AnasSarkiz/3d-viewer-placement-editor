import type { PlacementModel } from "../placement-model"
import { requireElement } from "../viewer-markup"
import { boardParameters } from "./board-parameters"
import {
  placementOf,
  type FeatureRow,
  type GroupPose,
  type ShaprHistory,
} from "./model"

interface ParameterOptions {
  model: PlacementModel
  history: ShaprHistory
  change: (apply: () => boolean, notice: string) => boolean
  cancel: () => void
  focusRow: () => void
  member?: string
}

function placementFields(
  container: HTMLElement,
  row: FeatureRow,
  { model, history, change, member: previousMember }: ParameterOptions,
) {
  container.innerHTML = `<label>Component<select name="member"></select></label>
    <label><span>X (mm)</span><input type="number" name="x" step="any" required></label>
    <label><span>Y (mm)</span><input type="number" name="y" step="any" required></label>
    <label><span>Rotation (°)</span><input type="number" name="rot" step="any" required></label>
    <label>Board side<select name="side"><option value="top">Top</option><option value="bottom">Bottom</option></select></label>`
  const member = requireElement<HTMLSelectElement>(container, "[name=member]")
  const fields = {
    x: requireElement<HTMLInputElement>(container, "[name=x]"),
    y: requireElement<HTMLInputElement>(container, "[name=y]"),
    rot: requireElement<HTMLInputElement>(container, "[name=rot]"),
    side: requireElement<HTMLSelectElement>(container, "[name=side]"),
  }
  const keys = ["x", "y", "rot", "side"] as const
  const poses = placementOf(row).poses
  const group = row.refs.length > 1 ? history.groupPose(row) : null
  const available: Record<string, readonly string[]> = {
    Move: ["x", "y"],
    Rotate: ["rot"],
    Flip: ["side"],
  }
  const active = available[row.kind] ?? keys
  if (group)
    member.add(new Option("All " + row.refs.length + " components", ""))
  for (const ref of row.refs) member.add(new Option(model.label(ref), ref))
  if (previousMember && row.refs.includes(previousMember))
    member.value = previousMember
  member.parentElement!.hidden = !group
  const pose = (): GroupPose =>
    member.value === "" && group ? group : poses[member.value]

  function display() {
    const initial = pose()
    const all = member.value === ""
    for (const [key, title] of [
      ["x", all ? "Center X (mm)" : "X (mm)"],
      ["y", all ? "Center Y (mm)" : "Y (mm)"],
      ["rot", all ? "Turn (°)" : "Rotation (°)"],
    ] as const)
      requireElement(fields[key].parentElement!, "span").textContent = title
    fields.side.querySelector('[value="mixed"]')?.remove()
    if (initial.side === "mixed") fields.side.add(new Option("Mixed", "mixed"))
    for (const key of keys) {
      const field = fields[key]
      field.disabled = !active.includes(key)
      field.parentElement!.hidden = field.disabled
      field.value = String(initial[key])
    }
  }
  member.onchange = display
  display()

  return () => {
    const initial = pose()
    const next = { ...initial }
    for (const key of ["x", "y", "rot"] as const)
      if (!fields[key].disabled) next[key] = fields[key].valueAsNumber
    const side = fields.side.value
    if (
      !fields.side.disabled &&
      (side === "top" || side === "bottom" || side === "mixed")
    )
      next.side = side
    return (
      keys.every((key) => initial[key] === next[key]) ||
      change(
        () => history.editPose(row.id, member.value, next),
        member.value
          ? "Updated " + model.label(member.value) + "."
          : "Updated selected components.",
      )
    )
  }
}

export function createStepParameters(
  row: FeatureRow,
  options: ParameterOptions,
) {
  const form = document.createElement("form")
  form.className = "shapr-parameters"
  form.setAttribute("aria-label", row.title + " parameters")
  form.innerHTML = `<div class="shapr-parameter-fields"></div>
    <p class="shapr-form-error" role="alert" hidden></p>
    <div class="history-form-actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">Apply</button></div>`
  const fields = requireElement(form, ".shapr-parameter-fields")
  const error = requireElement(form, "[role=alert]")
  let save: () => boolean
  if (row.kind === "Board") {
    const board = boardParameters(row, options.model.boardEdits)
    fields.innerHTML = board.fields
    save = () => {
      const next = board.read(new FormData(form))
      return (
        !next ||
        options.change(
          () => options.history.editBoard(row.id, next),
          "Updated board geometry.",
        )
      )
    }
  } else {
    save = placementFields(fields, row, options)
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    error.hidden = true
    try {
      if (save()) options.focusRow()
    } catch (reason) {
      error.textContent =
        reason instanceof Error ? reason.message : String(reason)
      error.hidden = false
    }
  }
  requireElement<HTMLButtonElement>(form, "[data-cancel]").onclick =
    options.cancel
  form.onkeydown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault()
      event.stopPropagation()
      options.cancel()
    }
  }
  return form
}
