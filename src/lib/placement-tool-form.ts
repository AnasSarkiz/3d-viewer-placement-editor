import type { PlacementModel } from "./placement-model"
import {
  applyPlacementTool,
  placementActions,
  type LayoutOptions,
  type PlacementReference,
} from "./placement-tools"
import type { Point } from "./placement-types"
import { requireElement } from "./viewer-markup"

type PlacementCommand = "reference" | "individual" | "packMove"

interface PlacementToolFormOptions {
  initial?: string
  onApply?: (action: string) => void
  pickPoint?: (onPicked: (point: Point) => void) => void
  onCommand?: (action: PlacementCommand, options: LayoutOptions) => void
}

const radians = Math.PI / 180

export function mountPlacementTools(
  body: HTMLElement,
  model: PlacementModel,
  {
    initial = "absolute",
    onApply,
    pickPoint,
    onCommand,
  }: PlacementToolFormOptions = {},
) {
  const absolute = requireElement<HTMLFormElement>(body, "#transform-form")
  const form = document.createElement("form")
  const picker = document.createElement("label")
  picker.className = "key-row snap-setting"
  picker.style.cssText = "margin:0 0 12px;padding:0;border:0"
  picker.append("Operation")
  const command = document.createElement("select")
  command.id = "placement-action"
  const interactiveCommands = [
    ["reference", "Move with reference", 1],
    ["individual", "Move individually", 2],
    ["packMove", "Pack and move", 2],
  ] as const
  for (const [value, caption, count] of onCommand
    ? [...placementActions, ...interactiveCommands]
    : placementActions) {
    const option = new Option(caption, value)
    option.disabled = model.selected.length < count
    command.add(option)
  }
  picker.append(command)
  absolute.before(picker)
  absolute.after(form)
  const node = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    parent: HTMLElement,
    text?: string | null,
    className?: string,
  ) => {
    const el = document.createElement(tag)
    if (className) el.className = className
    if (text != null) el.textContent = text
    parent.append(el)
    return el
  }
  const select = (
    label: string,
    id: string,
    choices: readonly (readonly [string, string])[],
  ) => {
    const row = node("label", form, label, "key-row snap-setting")
    const el = node("select", row)
    el.id = id
    for (const [key, title] of choices) el.add(new Option(title, key))
    return el
  }
  const input = (
    parent: HTMLElement,
    caption: string,
    id: string,
    value: number,
  ) => {
    const label = node("label", parent)
    const name = node("span", label, caption)
    const field = node("input", label, null, "number-field")
    Object.assign(field, {
      id,
      type: "number",
      step: "any",
      required: true,
      value: String(value),
    })
    return { field, name }
  }
  function referenceControl(
    caption: string,
    prefix: string,
    choices: readonly (readonly [string, string])[],
    initialPoint: Point,
  ): () => PlacementReference {
    const ref = select(caption, "layout-" + prefix, choices)
    const row = node("div", form, null, "fields")
    const x = input(row, "Point X (mm)", prefix + "-x", initialPoint.x).field
    const y = input(row, "Point Y (mm)", prefix + "-y", initialPoint.y).field
    if (pickPoint) {
      const button = node("button", row, "Pick on board", "quiet")
      button.type = "button"
      button.onclick = () =>
        pickPoint((point) => {
          x.value = String(point.x)
          y.value = String(point.y)
        })
    }
    const update = () => {
      row.hidden = ref.value !== "point"
      x.disabled = y.disabled = row.hidden
    }
    ref.onchange = update
    update()
    return () =>
      ref.value === "point"
        ? { x: x.valueAsNumber, y: y.valueAsNumber }
        : ref.value
  }
  function render() {
    const action = command.value
    absolute.hidden = action !== "absolute"
    form.hidden = !absolute.hidden
    if (form.hidden) return
    form.replaceChildren()
    let read: () => LayoutOptions
    if (action === "offset" || action === "relative") {
      let fixedReference: (() => PlacementReference) | undefined
      let movingReference: (() => PlacementReference) | undefined
      if (action === "relative") {
        const others = model.parts.filter((p) => !model.selected.includes(p.id))
        movingReference = referenceControl(
          "Point on selection",
          "moving-point",
          [
            ["center", "Selection center"],
            ["point", "Board point"],
            ...model.selected.map((id) => [id, model.label(id)] as const),
          ],
          model.center(),
        )
        fixedReference = referenceControl(
          "Fixed reference",
          "reference",
          [
            ["origin", "Board origin"],
            ["point", "Board point"],
            ...others.map((p) => [p.id, p.reference] as const),
          ],
          { x: 0, y: 0 },
        )
      }
      const coordinates = select("Offset coordinates", "offset-coordinates", [
        ["cartesian", "Cartesian"],
        ["polar", "Polar"],
      ])
      const row = node("div", form, null, "fields")
      const a = input(row, "ΔX (mm)", "offset-x", 0),
        b = input(row, "ΔY (mm)", "offset-y", 0)
      const degrees = input(row, "Δ rotation (°)", "offset-rotation", 0).field
      const pivot =
        action === "offset"
          ? referenceControl(
              "Rotate around",
              "pivot",
              [
                ["center", "Selection center"],
                ["origin", "Board origin"],
                ["point", "Board point"],
                ...model.selected.map((id) => [id, model.label(id)] as const),
              ],
              model.center(),
            )
          : null
      coordinates.onchange = () => {
        const polar = coordinates.value === "polar",
          x = a.field.valueAsNumber,
          y = b.field.valueAsNumber
        a.name.textContent = polar ? "Distance (mm)" : "ΔX (mm)"
        b.name.textContent = polar ? "Bearing (°)" : "ΔY (mm)"
        if (polar) a.field.min = "0"
        else a.field.removeAttribute("min")
        if (Number.isFinite(x) && Number.isFinite(y)) {
          a.field.value = String(
            Number(
              (polar ? Math.hypot(x, y) : x * Math.cos(y * radians)).toFixed(6),
            ),
          )
          b.field.value = String(
            Number(
              (polar
                ? Math.atan2(y, x) / radians
                : x * Math.sin(y * radians)
              ).toFixed(6),
            ),
          )
        }
      }
      read = () => ({
        coordinates: coordinates.value,
        x: a.field.valueAsNumber,
        y: b.field.valueAsNumber,
        distance: a.field.valueAsNumber,
        bearing: b.field.valueAsNumber,
        degrees: degrees.valueAsNumber,
        reference: fixedReference?.(),
        movingPoint: movingReference?.(),
        pivot: pivot?.(),
      })
    } else if (action === "align") {
      const edge = select("Align by", "layout-edge", [
        ["left", "Left edge"],
        ["centerX", "Horizontal center"],
        ["right", "Right edge"],
        ["top", "Top edge"],
        ["centerY", "Vertical center"],
        ["bottom", "Bottom edge"],
      ])
      const anchor = select("Align to", "layout-anchor", [
        ["outer", "Outermost component"],
        ...model.selected.map((id) => [id, model.label(id)] as const),
      ])
      read = () => ({ edge: edge.value, anchor: anchor.value })
    } else if (action === "distribute") {
      const axis = select("Direction", "layout-axis", [
        ["x", "Horizontal"],
        ["y", "Vertical"],
      ])
      const spacing = select("Spacing", "layout-spacing", [
        ["centers", "Equal center spacing"],
        ["gaps", "Equal gaps"],
      ])
      read = () => ({ axis: axis.value, spacing: spacing.value })
    } else if (action === "pack" || action === "packMove") {
      const row = node("div", form, null, "fields"),
        gap = input(row, "Footprint gap (mm)", "pack-gap", 0.5).field
      gap.min = "0"
      read = () => ({ gap: gap.valueAsNumber })
    } else if (action === "swap") {
      node(
        "p",
        form,
        "Cycle positions, angles and board sides in selection order.",
        "muted",
      )
      read = () => ({})
    } else {
      read = () => ({})
    }
    const error = node("p", form, null, "muted")
    error.hidden = true
    error.setAttribute("role", "alert")
    const footer = node("div", form, null, "dialog-footer")
    footer.style.justifyContent = "flex-end"
    const interactive = interactiveCommands.find(([key]) => action === key)?.[0]
    node(
      "button",
      footer,
      interactive ? "Start placement" : "Apply to preview",
      "primary",
    ).type = "submit"
    form.onsubmit = (e) => {
      e.preventDefault()
      try {
        const options = read()
        if (interactive) {
          onCommand?.(interactive, options)
          return
        }
        applyPlacementTool(model, action, options)
      } catch (exception) {
        error.hidden = false
        error.textContent =
          exception instanceof Error
            ? exception.message
            : "Could not apply the placement."
        return
      }
      onApply?.(action)
    }
  }
  const selected = [...command.options].find(
    (o) => o.value === initial && !o.disabled,
  )
  command.value = selected?.value ?? "absolute"
  command.onchange = render
  render()
}
