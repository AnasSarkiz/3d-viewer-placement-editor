import { renderIcons } from "../icons"
import { requireElement } from "../viewer-markup"
import type { PoseMap } from "../placement-types"
import type { FeatureRow, GroupPose } from "./model"

interface CardOptions {
  save: (id: number, ref: string, pose: GroupPose) => boolean
  returnFocus: (id: number) => void
  label: (id: string) => string
  signal: AbortSignal
  stage: HTMLElement
}

export function mountParameterCard(
  host: HTMLElement,
  { save, returnFocus, label, signal, stage }: CardOptions,
) {
  const form = document.createElement("form")
  form.className = "shapr-parameter-card"
  form.hidden = true
  form.innerHTML = `<header><h3></h3><details class="history-card-settings"><summary aria-label="Parameter card settings"><i data-icon="list-filter"></i></summary><label><input type="checkbox" checked> Show on History Edit</label></details><button type="button" data-cancel aria-label="Close parameters"><i data-icon="x"></i></button></header>
    <label class="history-member">Component<select name="member"></select></label>
    <div class="history-edit-fields">
    <label><span>X (mm)</span><input type="number" name="x" step="any" required></label>
    <label><span>Y (mm)</span><input type="number" name="y" step="any" required></label>
    <label><span>Rotation (°)</span><input type="number" name="rot" step="any" required></label>
    <label>Board side<select name="side"><option value="top">Top</option><option value="bottom">Bottom</option></select></label></div>
    <div class="history-form-actions"><button type="button" data-cancel>Cancel</button><button type="submit" class="primary">Apply</button></div>`
  host.append(form)
  renderIcons(form)
  const heading = requireElement(form, "h3"),
    header = requireElement(form, "header")
  const member = requireElement<HTMLSelectElement>(form, "[name=member]")
  const fields = {
    x: requireElement<HTMLInputElement>(form, "[name=x]"),
    y: requireElement<HTMLInputElement>(form, "[name=y]"),
    rot: requireElement<HTMLInputElement>(form, "[name=rot]"),
    side: requireElement<HTMLSelectElement>(form, "[name=side]"),
  }
  const settings = requireElement<HTMLDetailsElement>(form, "details"),
    auto = requireElement<HTMLInputElement>(settings, "input")
  const keys = ["x", "y", "rot", "side"] as const
  let edit:
    | { row: FeatureRow; poses: PoseMap; group: GroupPose | null }
    | undefined
  const pose = (): GroupPose =>
    member.value === "" && edit!.group ? edit!.group : edit!.poses[member.value]
  function display() {
    const initial = pose(),
      group = member.value === ""
    for (const [key, title] of [
      ["x", group ? "Center X (mm)" : "X (mm)"],
      ["y", group ? "Center Y (mm)" : "Y (mm)"],
      ["rot", group ? "Turn (°)" : "Rotation (°)"],
    ] as const)
      requireElement(fields[key].parentElement!, "span").textContent = title
    fields.side.querySelector('[value="mixed"]')?.remove()
    if (initial.side === "mixed") fields.side.add(new Option("Mixed", "mixed"))
    const allowed: Record<string, readonly string[]> = {
      Move: ["x", "y"],
      Rotate: ["rot"],
      Flip: ["side"],
    }
    for (const key of keys) {
      const field = fields[key],
        active = allowed[edit!.row.kind]
      field.disabled = Boolean(active && !active.includes(key))
      field.parentElement!.hidden = field.disabled
      field.value = String(initial[key])
    }
  }
  function close(focus = false) {
    const step = edit
    edit = undefined
    settings.open = false
    form.hidden = true
    if (step && focus) returnFocus(step.row.id)
  }
  function open(
    row: FeatureRow,
    poses: PoseMap,
    group: GroupPose | null,
    preferred?: string,
  ) {
    edit = { row, poses, group }
    heading.textContent = row.title
    form.setAttribute("aria-label", row.title)
    member.replaceChildren(
      ...row.refs.map((ref) => new Option(label(ref), ref)),
    )
    if (group)
      member.add(new Option("All " + row.refs.length + " components", ""), 0)
    member.value = group
      ? ""
      : preferred && row.refs.includes(preferred)
        ? preferred
        : row.refs[0]
    member.parentElement!.hidden = row.refs.length < 2
    display()
    form.hidden = false
    Object.values(fields)
      .find((field) => !field.disabled)
      ?.focus({ preventScroll: true })
  }
  member.onchange = display
  form.onsubmit = (e) => {
    e.preventDefault()
    if (!edit) return
    const initial = pose(),
      next = { ...initial }
    for (const key of ["x", "y", "rot"] as const)
      if (!fields[key].disabled) next[key] = fields[key].valueAsNumber
    const side = fields.side.value
    if (
      !fields.side.disabled &&
      (side === "top" || side === "bottom" || side === "mixed")
    )
      next.side = side
    if (
      keys.every((key) => initial[key] === next[key]) ||
      save(edit.row.id, member.value, next)
    )
      close()
  }
  form.onclick = (e) => {
    if (e.target instanceof Element && e.target.closest("[data-cancel]"))
      close(true)
  }
  form.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation()
      e.preventDefault()
      close(true)
    }
  }
  stage.addEventListener(
    "pointerdown",
    (e) => {
      if (!edit) return
      if (!form.reportValidity()) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return
      }
      form.requestSubmit()
    },
    { capture: true, signal },
  )
  let offset = { x: 0, y: 0 }
  let drag: {
    pointer: number
    dx: number
    dy: number
    left: number
    top: number
    width: number
    height: number
  } | null = null
  header.onpointerdown = (e) => {
    if (
      e.button !== 0 ||
      !(e.target instanceof Element) ||
      e.target.closest("button,details")
    )
      return
    const b = form.getBoundingClientRect()
    drag = {
      pointer: e.pointerId,
      dx: e.clientX - b.left,
      dy: e.clientY - b.top,
      left: b.left - offset.x,
      top: b.top - offset.y,
      width: b.width,
      height: b.height,
    }
    header.setPointerCapture(e.pointerId)
    e.preventDefault()
  }
  header.onpointermove = (e) => {
    if (drag?.pointer !== e.pointerId) return
    const area = stage.getBoundingClientRect()
    offset = {
      x:
        Math.max(
          area.left,
          Math.min(e.clientX - drag.dx, area.right - drag.width),
        ) - drag.left,
      y:
        Math.max(
          area.top,
          Math.min(e.clientY - drag.dy, area.bottom - drag.height),
        ) - drag.top,
    }
    form.style.translate = offset.x + "px " + offset.y + "px"
  }
  header.onlostpointercapture = () => {
    drag = null
  }
  window.addEventListener(
    "resize",
    () => {
      offset = { x: 0, y: 0 }
      form.style.translate = ""
    },
    { signal },
  )
  return {
    open,
    close,
    get autoShow() {
      return auto.checked
    },
  }
}
