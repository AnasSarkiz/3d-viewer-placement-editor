import { ShaprHistory, type FeatureRow, type HistoryDocument } from "./model"
import { createStepParameters } from "./step-parameters"
import { mountHistoryMenu, type MenuChoice } from "./menu"
import { mountHistorySorting } from "./sorting"
import { renderIcons } from "../icons"
import { escapeHtml as esc, requireElement } from "../viewer-markup"
import type { PlacementModel } from "../placement-model"
import {
  panelMarkup,
  stepMarkup,
  groupMarkup,
  icon,
  field,
  breakpointLine,
} from "./markup"
interface PanelOptions {
  identifier: string
  prepareChange: () => void
  afterChange: () => void
  zoomTo: (ids: readonly string[]) => void
  isolate: (ids: readonly string[] | null) => void
  undoRedo: (action: "undo" | "redo") => void
  signal: AbortSignal
  sample: boolean
}
const hasParameters = (row: FeatureRow) =>
  row.poseOperation || row.kind === "Board"
const choice = (command: string, label: string): MenuChoice => [command, label]
export function mountShaprSidebar(
  root: HTMLElement,
  model: PlacementModel,
  api: PanelOptions,
) {
  const history = new ShaprHistory(model)
  const menuId = api.identifier + "-step-menu"
  const menuAttrs =
    'aria-haspopup="menu" aria-expanded="false" aria-controls="' +
    esc(menuId) +
    '"'
  const toggle = requireElement<HTMLButtonElement>(
    root,
    "#show-placement-history",
  )
  const host = document.createElement("aside")
  host.id = api.identifier + "-placement-history"
  toggle.setAttribute("aria-controls", host.id)
  host.className = "placement-history shapr-history"
  host.setAttribute("aria-label", "History")
  host.setAttribute("data-history-ui", "")
  host.setAttribute("data-during-move", "")
  host.innerHTML = panelMarkup(menuAttrs)
  requireElement(root, ".history-workspace").append(host)
  renderIcons(host)
  const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
      requireElement<T>(host, selector),
    tree = $(".shapr-tree"),
    search = $<HTMLInputElement>("input[type=search]"),
    message = $(".history-message")
  const buttonFor = (id: number) =>
    tree.querySelector<HTMLButtonElement>('[data-row="' + id + '"]')
  let doc: HistoryDocument,
    rows: FeatureRow[] = [],
    shown: number[] = [],
    selected = new Set<number>(),
    expanded = new Set<number>(),
    collapsed = new Set<number>(),
    anchor: number | null = null,
    bulk = false
  let isolated: readonly string[] | null = null,
    partFilter: string[] = [],
    typeFilter = "all",
    scope: number[] = [],
    contextGroup: number | null = null,
    sample = api.sample
  let submitDialog: ((form: FormData) => boolean | void) | null = null,
    lastError: number | null = null
  let editors = new Map<number, { row: FeatureRow; form: HTMLFormElement }>()
  const step = (id: number | null | undefined) =>
    rows.find((row) => row.id === id)
  const groupIds = (id: number) =>
    rows.filter((row) => row.path.includes(id)).map((row) => row.id)
  const menu = mountHistoryMenu(host, run, menuId, api.signal)
  const dialog = document.createElement("dialog")
  dialog.className = "shapr-dialog"
  dialog.setAttribute(
    "aria-labelledby",
    api.identifier + "-history-dialog-title",
  )
  dialog.setAttribute("data-history-ui", "")
  dialog.innerHTML =
    '<form><h3></h3><div class="shapr-fields"></div><p class="shapr-form-error" role="alert"></p><div class="history-form-actions"><button type="button" data-dismiss>Cancel</button><button type="submit" class="history-apply">Apply</button></div></form>'
  host.append(dialog)
  requireElement(dialog, "h3").id = api.identifier + "-history-dialog-title"
  requireElement<HTMLButtonElement>(dialog, "[data-dismiss]").onclick = () =>
    dialog.close()
  dialog.onclose = () => {
    submitDialog = null
  }

  function showDialog(
    title: string,
    content: string,
    apply: string,
    submit: (form: FormData) => boolean | void,
  ) {
    submitDialog = submit
    requireElement(dialog, "h3").textContent = title
    requireElement(dialog, ".shapr-fields").innerHTML = content
    requireElement(dialog, ".shapr-form-error").textContent = ""
    requireElement(dialog, "[type=submit]").textContent = apply
    dialog.showModal()
    const input = dialog.querySelector("input")
    if (input) {
      input.focus()
      input.select()
    } else requireElement<HTMLButtonElement>(dialog, "[data-dismiss]").focus()
  }
  requireElement<HTMLFormElement>(dialog, "form").onsubmit = (e) => {
    e.preventDefault()
    try {
      if (
        submitDialog?.(
          new FormData(requireElement<HTMLFormElement>(dialog, "form")),
        ) === false
      )
        return
      dialog.close()
    } catch (error) {
      requireElement(dialog, ".shapr-form-error").textContent =
        error instanceof Error ? error.message : String(error)
    }
  }
  function change(apply: () => boolean, notice: string) {
    const before = doc
    api.prepareChange()
    if (history.document !== before) {
      message.textContent = "History changed. Select the step again."
      return false
    }
    try {
      if (!apply()) return false
      api.afterChange()
      message.textContent = notice
      return true
    } catch (error) {
      message.textContent =
        error instanceof Error ? error.message : String(error)
      return false
    }
  }
  function clearSelection() {
    selected.clear()
    anchor = null
    bulk = false
  }
  function paintSelection() {
    for (const row of tree.querySelectorAll<HTMLElement>("[data-row]"))
      row.setAttribute(
        "aria-pressed",
        String(selected.has(Number(row.dataset.row))),
      )
    const bar = $(".shapr-selection")
    bar.hidden = !bulk && selected.size < 2
    requireElement(bar, "span").textContent = selected.size + " selected"
    requireElement<HTMLButtonElement>(bar, "[data-menu]").disabled =
      !selected.size
  }
  function choose(
    id: number,
    event: Partial<Pick<MouseEvent, "shiftKey" | "ctrlKey" | "metaKey">> = {},
  ) {
    if (event.shiftKey && anchor !== null) {
      const a = shown.indexOf(anchor),
        b = shown.indexOf(id)
      if (a !== -1 && b !== -1) {
        for (const value of shown.slice(Math.min(a, b), Math.max(a, b) + 1))
          selected.add(value)
      } else selected.add(id)
    } else if (bulk || event.ctrlKey || event.metaKey) {
      if (selected.has(id)) selected.delete(id)
      else selected.add(id)
      anchor = id
    } else {
      selected = new Set([id])
      anchor = id
      openParameters(id)
    }
    paintSelection()
  }
  function openParameters(id: number) {
    if (!expanded.has(id)) changeExpanded([id], true)
    const input = editors
      .get(id)
      ?.form.querySelector<HTMLElement>(
        "label:not([hidden]) > :is(input,select):not(:disabled)",
      )
    const target = input ?? buttonFor(id)
    target?.focus()
  }

  function render() {
    menu.close()
    const query = search.value.trim().toLowerCase(),
      ids = partFilter,
      constrained = Boolean(ids.length)
    const banner = $(".shapr-filter"),
      filters = []
    if (isolated) filters.push("Isolated components")
    if (constrained && !isolated) filters.push("Related to Selection")
    if (typeFilter !== "all")
      filters.push(
        typeFilter.startsWith("kind-")
          ? typeFilter.slice(5)
          : typeFilter === "errors"
            ? "Steps with errors"
            : "Suppressed steps",
      )
    banner.hidden = !filters.length
    requireElement(banner, "span").textContent = filters.join(" · ")
    const contents: string[] = []
    const editing: FeatureRow[] = []
    let previousPath: number[] = [],
      gap = 0
    shown = []
    const matchPart = (row: FeatureRow) =>
      !constrained || row.refs.some((id) => ids.includes(id))
    const flushGap = () => {
      if (gap) {
        contents.push(
          '<li class="shapr-gap" aria-label="' +
            gap +
            ' unrelated steps">(' +
            gap +
            ")</li>",
        )
        gap = 0
      }
    }
    if (doc.merged)
      contents.push(
        '<li class="shapr-baseline">' +
          icon("circuit-board") +
          " Merged placement</li>",
      )
    if (doc.breakpoint === 0)
      contents.push(breakpointLine(0, "Breakpoint at start"))
    for (const row of rows) {
      if (!matchPart(row)) {
        gap++
        continue
      }
      if (
        (typeFilter === "errors" && !row.error) ||
        (typeFilter === "suppressed" && !row.suppressed)
      )
        continue
      if (typeFilter.startsWith("kind-") && typeFilter.slice(5) !== row.kind)
        continue
      if (
        query &&
        ![
          row.title,
          row.kind,
          ...row.refs.map((id) => model.label(id)),
          ...row.path.map((id) => doc.groups[id]),
        ]
          .join(" ")
          .toLowerCase()
          .includes(query)
      )
        continue
      flushGap()
      let hidden = false
      for (let d = 0; d < row.path.length; d++) {
        const group = row.path[d],
          closed = collapsed.has(group) && !query
        if (previousPath[d] !== group) {
          contents.push(
            groupMarkup(group, doc.groups[group], d, !closed, menuAttrs),
          )
        }
        if (closed) {
          hidden = true
          break
        }
      }
      previousPath = row.path
      if (hidden) continue
      shown.push(row.id)
      if (expanded.has(row.id) && hasParameters(row)) editing.push(row)
      contents.push(
        stepMarkup(
          row,
          selected.has(row.id),
          expanded.has(row.id) ? detail(row) : null,
          menuAttrs,
          api.identifier,
        ),
      )
      if (doc.breakpoint === row.id) contents.push(breakpointLine(row.id))
    }
    flushGap()
    if (!shown.length && !contents.some((html) => html.includes("shapr-group")))
      contents.push(
        '<li class="history-empty">' +
          (!rows.length
            ? doc.merged
              ? "New edits will appear here."
              : "Move, rotate, or flip a component to record a step."
            : "No matching history steps.") +
          "</li>",
      )
    if (
      doc.breakpoint !== null &&
      !contents.some((html) => html.includes("data-break="))
    )
      contents.push(
        breakpointLine(
          doc.breakpoint,
          "Breakpoint after " + (step(doc.breakpoint)?.title ?? "step"),
        ),
      )
    tree.innerHTML = contents.join("")
    renderIcons(tree)
    // Keep drafts when only the tree layout changes. Replay gives edited steps
    // new row objects, so their fields pick up the current placement values.
    const previous = editors
    editors = new Map()
    for (const row of editing) {
      const cached = previous.get(row.id)
      const focusRow = () => buttonFor(row.id)?.focus({ preventScroll: true })
      const form =
        cached?.row === row
          ? cached.form
          : createStepParameters(row, {
              model,
              history,
              change,
              focusRow,
              member:
                cached?.form.querySelector<HTMLSelectElement>("[name=member]")
                  ?.value,
              cancel: () => {
                changeExpanded([row.id], false)
                focusRow()
              },
            })
      requireElement(tree, `[data-node="${row.id}"] .shapr-details`).append(
        form,
      )
      editors.set(row.id, { row, form })
    }
    paintSelection()
    $("[data-action=fresh]").hidden = !sample
    const undo = $("[data-action=undo-edit]")
    undo.hidden = !doc.action || !model.canUndo
    undo.textContent = "Undo " + (doc.action ?? "")
  }
  function detail(row: FeatureRow) {
    if (row.error || hasParameters(row)) return row.error
    return row.refs.length
      ? row.refs.map((id) => model.label(id)).join(", ") + " · " + row.summary
      : row.summary
  }
  function sync(reason: string) {
    const next = history.document
    if (!next) return
    const filter = isolated
      ? model.selected.length
        ? model.selected.filter((id) => isolated?.includes(id))
        : isolated
      : model.selected
    const changed = next !== doc,
      filterChanged =
        filter.length !== partFilter.length ||
        filter.some((id, i) => id !== partFilter[i])
    if (!changed && !filterChanged) return
    if (changed) {
      doc = next
      rows = history.evaluate().rows
      const live = new Set(rows.map((s) => s.id))
      selected = new Set([...selected].filter((id) => live.has(id)))
      if (!selected.size) bulk = false
      if (reason === "commit") sample = false
      message.textContent = ""
    }
    if (filterChanged) {
      partFilter = [...filter]
      clearSelection()
    }
    render()
  }
  function setIsolation(ids: readonly string[] | null) {
    isolated = ids?.length ? [...ids] : null
    api.isolate(isolated)
    sync("isolation")
    render()
  }
  function clearFilters() {
    typeFilter = "all"
    isolated = null
    api.isolate(null)
    model.select([])
    partFilter = []
    render()
  }
  function changeExpanded(ids: readonly number[], value: boolean) {
    for (const id of ids)
      if (value) expanded.add(id)
      else expanded.delete(id)
    render()
  }
  function nameDialog(
    label: string,
    value: string,
    apply: (name: string) => boolean,
    rename = false,
  ) {
    showDialog(label, field("name", "Name", value), "Apply", (form) => {
      const name = String(form.get("name")).trim()
      if (!name) throw Error("Enter a name.")
      if (rename && name === value) return true
      return apply(name)
    })
  }

  function openContext(
    button: HTMLButtonElement,
    ids: readonly number[],
    group: number | null = null,
  ) {
    scope = [...ids]
    contextGroup = group
    const chosen = scope
        .map(step)
        .filter((row): row is FeatureRow => row !== undefined),
      one = chosen.length === 1 ? chosen[0] : null
    if (!chosen.length) return
    const choices = []
    if (group !== null)
      choices.push(
        choice("rename-group", "Rename group"),
        choice("ungroup", "Ungroup steps"),
        null,
      )
    if (one && group === null) {
      if (hasParameters(one)) choices.push(choice("edit", "Edit parameters"))
      choices.push(choice("rename", "Rename"))
    }
    if (one)
      choices.push(
        choice(
          "break",
          doc.breakpoint === one.id
            ? "Remove breakpoint"
            : doc.breakpoint !== null
              ? "Move breakpoint here"
              : "Insert breakpoint",
        ),
      )
    choices.push(
      choice(
        "suppress",
        chosen.every((s) => s.suppressed) ? "Unsuppress" : "Suppress",
      ),
      choice("zoom", "Zoom To"),
      choice("duplicate", "Duplicate"),
    )
    choices.push(
      null,
      choice("group", "New group with selection"),
      choice("select", "Select steps…"),
      choice(
        "toggle-expand",
        (
          group === null
            ? chosen.every((s) => expanded.has(s.id))
            : !collapsed.has(group)
        )
          ? "Collapse"
          : "Expand",
      ),
    )
    choices.push(
      choice("up", "Move up"),
      choice("down", "Move down"),
      null,
      choice(
        "delete",
        one ? "Delete step" : "Delete " + scope.length + " steps",
      ),
    )
    menu.open(
      button,
      group !== null
        ? "Group options"
        : one
          ? "Options for " + one.title
          : "Selected step options",
      choices,
    )
  }
  function reorder(ids: readonly number[], offset: number) {
    const picked = new Set(ids),
      indices = rows
        .map((r, i) => (picked.has(r.id) ? i : -1))
        .filter((i) => i >= 0)
    if (!indices.length) return false
    const target = offset < 0 ? indices[0] - 1 : indices[indices.length - 1] + 1
    if (target < 0 || target >= rows.length) return false
    const before = offset < 0 ? rows[target].id : (rows[target + 1]?.id ?? null)
    return change(
      () => history.move(ids, before, rows[target].path, contextGroup),
      "Reordered steps.",
    )
  }
  function run(command: string) {
    const ids = [...scope],
      row = step(ids[0]),
      group = contextGroup
    if (command.startsWith("kind-")) {
      typeFilter = command
      render()
      return
    }
    switch (command) {
      case "edit":
        if (row) openParameters(row.id)
        break
      case "rename":
        if (row)
          nameDialog(
            "Rename step",
            row.title,
            (name) =>
              change(() => history.rename(row.id, name), "Renamed step."),
            true,
          )
        break
      case "group":
        nameDialog("New group with selection", "Group", (name) =>
          change(() => history.group(ids, name), "Grouped steps."),
        )
        break
      case "rename-group":
        if (group !== null)
          nameDialog(
            "Rename group",
            doc.groups[group],
            (name) =>
              change(() => history.renameGroup(group, name), "Renamed group."),
            true,
          )
        break
      case "ungroup":
        if (group !== null)
          change(() => history.ungroup(group), "Ungrouped steps.")
        break
      case "suppress": {
        const value = ids.some((id) => !step(id)?.suppressed)
        change(
          () => history.suppress(ids, value),
          value ? "Suppressed selected steps." : "Restored selected steps.",
        )
        break
      }
      case "break":
        if (row)
          change(
            () => history.breakpoint(doc.breakpoint === row.id ? null : row.id),
            "Updated breakpoint.",
          )
        break
      case "remove-break":
        change(() => history.breakpoint(null), "Removed breakpoint.")
        break
      case "start-break":
        change(
          () => history.breakpoint(0),
          "Moved breakpoint before the first step.",
        )
        break
      case "delete": {
        const label = ids.length === 1 ? row?.title : ids.length + " steps"
        if (change(() => history.remove(ids), "Deleted " + label + "."))
          $("[data-action=undo-edit]").focus({ preventScroll: true })
        break
      }
      case "duplicate":
        change(() => history.duplicate(ids), "Duplicated selected steps.")
        break
      case "select":
        selected = new Set(ids)
        anchor = ids[0]
        bulk = true
        paintSelection()
        buttonFor(anchor)?.focus()
        break
      case "toggle-expand":
        if (group === null)
          changeExpanded(ids, !ids.every((id) => expanded.has(id)))
        else {
          if (collapsed.has(group)) collapsed.delete(group)
          else collapsed.add(group)
          render()
        }
        break
      case "expand-all":
        collapsed.clear()
        changeExpanded(
          rows.map((r) => r.id),
          true,
        )
        break
      case "collapse-all":
        collapsed = new Set(Object.keys(doc.groups).map(Number))
        expanded.clear()
        render()
        break
      case "up":
        reorder(ids, -1)
        break
      case "down":
        reorder(ids, 1)
        break
      case "zoom":
        api.zoomTo([...new Set(ids.flatMap((id) => step(id)?.refs ?? []))])
        break
      case "isolate":
        if (isolated) setIsolation(null)
        else if (model.selected.length) setIsolation(model.selected)
        break
      case "all":
      case "suppressed":
      case "errors":
        typeFilter = command
        render()
        break
      case "next-error": {
        const issues = rows.filter((r) => r.error)
        if (!issues.length) break
        const k =
            (issues.findIndex((r) => r.id === lastError) + 1) % issues.length,
          id = issues[k].id
        clearFilters()
        search.value = ""
        step(id)?.path.forEach((group) => collapsed.delete(group))
        expanded.add(id)
        selected = new Set([id])
        lastError = id
        render()
        buttonFor(id)?.focus()
        break
      }
      case "merge": {
        const cutoff = step(doc.breakpoint)
        const content =
          "<p>" +
          (cutoff
            ? "Keep the placement through <strong>" +
              esc(cutoff.title) +
              "</strong> and discard the later steps."
            : doc.breakpoint === 0
              ? "Keep the starting placement and discard all later steps."
              : "Combine the active steps into one placement.") +
          " The merged placement becomes the starting point for future edits.</p>"
        showDialog("Merge history", content, "Merge now", () =>
          change(() => history.merge(), "Merged history."),
        )
        break
      }
    }
  }
  function close() {
    host.hidden = true
    toggle.setAttribute("aria-expanded", "false")
    menu.close()
    toggle.focus({ preventScroll: true })
  }
  function open() {
    host.hidden = false
    toggle.setAttribute("aria-expanded", "true")
    tree.focus({ preventScroll: true })
  }
  toggle.onclick = () => (host.hidden ? open() : close())
  requireElement(root, "#stage").addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0) return
      const form =
        document.activeElement?.closest<HTMLFormElement>(".shapr-parameters")
      if (!form || !tree.contains(form)) return
      if (form.reportValidity()) form.requestSubmit()
      else {
        event.preventDefault()
        event.stopImmediatePropagation()
      }
    },
    { capture: true, signal: api.signal },
  )
  search.oninput = () => {
    clearSelection()
    render()
  }
  function stepMenu(button: HTMLButtonElement, id: number) {
    if (!selected.has(id)) {
      selected = new Set([id])
      anchor = id
      bulk = false
    }
    paintSelection()
    openContext(button, [...selected])
  }
  host.addEventListener("click", (e) => {
    const button =
      e.target instanceof Element ? e.target.closest("button") : null
    if (!button || dialog.contains(button)) return
    if (button.dataset.stepOptions) {
      stepMenu(button, Number(button.dataset.stepOptions))
      return
    }
    if (button.dataset.groupMenu) {
      const id = Number(button.dataset.groupMenu)
      openContext(button, groupIds(id), id)
      return
    }
    if (button.dataset.row) {
      choose(Number(button.dataset.row), e)
      return
    }
    if (button.dataset.expand) {
      const id = Number(button.dataset.expand)
      changeExpanded([id], !expanded.has(id))
      tree
        .querySelector<HTMLButtonElement>(`[data-expand="${id}"]`)
        ?.focus({ preventScroll: true })
      editors.get(id)?.form.scrollIntoView({ block: "nearest" })
      return
    }
    if (button.dataset.group) {
      const id = Number(button.dataset.group)
      if (collapsed.has(id)) collapsed.delete(id)
      else collapsed.add(id)
      render()
      return
    }
    if (button.dataset.menu === "selection") {
      openContext(button, [...selected])
      return
    }
    if (button.dataset.menu === "filter") {
      const kinds = [...new Set(rows.map((row) => row.kind))]
        .sort()
        .map((kind) => choice("kind-" + kind, kind))
      menu.open(button, "Filter history", [
        choice("all", "All steps"),
        choice("suppressed", "Suppressed steps"),
        choice("errors", "Steps with errors"),
        ...(kinds.length ? [null, ...kinds] : []),
        ...(isolated || model.selected.length
          ? [
              null,
              choice(
                "isolate",
                isolated ? "Exit isolation" : "Isolate selection",
              ),
            ]
          : []),
      ])
      return
    }
    if (button.dataset.menu === "history") {
      menu.open(button, "History options", [
        choice("expand-all", "Expand all"),
        choice("collapse-all", "Collapse all"),
        ...(rows.length && doc.breakpoint !== 0
          ? [choice("start-break", "Set breakpoint at start")]
          : []),
        ...(doc.breakpoint !== null
          ? [choice("remove-break", "Remove breakpoint")]
          : []),
        ...(rows.some((r) => r.error)
          ? [choice("next-error", "Next step with an error")]
          : []),
        ...(rows.length ? [null, choice("merge", "Merge history…")] : []),
      ])
      return
    }
    switch (button.dataset.action) {
      case "close":
        close()
        break
      case "clear-filter":
        clearFilters()
        break
      case "deselect":
        clearSelection()
        paintSelection()
        tree.focus()
        break
      case "remove-break":
        run("remove-break")
        break
      case "undo-edit":
        api.undoRedo("undo")
        break
      case "fresh":
        api.prepareChange()
        sample = false
        search.value = ""
        clearFilters()
        clearSelection()
        history.clear()
        api.afterChange()
        break
    }
  })
  tree.addEventListener("contextmenu", (e) => {
    if (e.target instanceof Element && e.target.closest("form")) return
    const li =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>("[data-node],[data-node-group]")
        : null
    if (!li) return
    e.preventDefault()
    if (li.dataset.node)
      stepMenu(
        requireElement<HTMLButtonElement>(li, "[data-step-options]"),
        Number(li.dataset.node),
      )
    else {
      const id = Number(li.dataset.nodeGroup)
      openContext(
        requireElement<HTMLButtonElement>(li, "[data-group-menu]"),
        groupIds(id),
        id,
      )
    }
  })
  mountHistorySorting(
    tree,
    (node) => {
      const id = Number(node.dataset.node)
      menu.close()
      return node.dataset.break
        ? { ids: [], breakpoint: true }
        : node.dataset.nodeGroup
          ? {
              ids: groupIds(Number(node.dataset.nodeGroup)),
              group: Number(node.dataset.nodeGroup),
            }
          : { ids: selected.has(id) ? [...selected] : [id] }
    },
    (move, t) => {
      if (move.breakpoint && t) {
        const target = t.id
          ? step(t.id)
          : t.after
            ? rows.findLast((r) => r.path.includes(t.group))
            : rows.find((r) => r.path.includes(t.group))
        if (target)
          change(
            () =>
              history.breakpoint(
                t.after ? target.id : (rows[rows.indexOf(target) - 1]?.id ?? 0),
              ),
            "Moved breakpoint.",
          )
      } else if (move.breakpoint) {
        const last = rows.at(-1)
        if (last) change(() => history.breakpoint(last.id), "Moved breakpoint.")
      } else if (t?.group && t.group !== move.group) {
        const members = rows.filter((r) => r.path.includes(t.group)),
          last = members.at(-1),
          next = last ? rows[rows.indexOf(last) + 1] : undefined
        if (!last) return
        const path = last.path.slice(0, last.path.indexOf(t.group) + 1)
        if (move.group === undefined || !path.includes(move.group))
          change(
            () => history.move(move.ids, next?.id ?? null, path, move.group),
            "Moved steps into group.",
          )
      } else if (!t || (t.id && !move.ids.includes(t.id))) {
        const dest = t ? step(t.id) : null,
          next = dest && t?.after ? rows[rows.indexOf(dest) + 1] : dest
        const path = dest?.path ?? []
        if (move.group === undefined || !path.includes(move.group))
          change(
            () => history.move(move.ids, next?.id ?? null, path, move.group),
            "Reordered steps.",
          )
      }
      render()
    },
    api.signal,
  )
  host.addEventListener("keydown", (e) => {
    if (
      !(e.target instanceof Element) ||
      e.defaultPrevented ||
      dialog.open ||
      e.target.closest("input,textarea,select,form,[role=menu]")
    )
      return
    const k = e.key.toLowerCase(),
      cmd = e.metaKey || e.ctrlKey
    const id = Number(
      e.target.closest<HTMLElement>("[data-node]")?.dataset.node,
    )
    const ids = selected.size ? [...selected] : id ? [id] : []
    if (cmd && (k === "z" || k === "y"))
      api.undoRedo(k === "y" || e.shiftKey ? "redo" : "undo")
    else if (cmd && k === "a") {
      selected = new Set(shown)
      paintSelection()
    } else if (e.altKey && (k === "l" || e.code === "KeyL")) run("collapse-all")
    else if ((k === "delete" || k === "backspace") && ids.length) {
      scope = ids
      run(e.shiftKey ? "delete" : "suppress")
    } else if (k === "escape") {
      if (selected.size || bulk) {
        clearSelection()
        paintSelection()
        tree.focus()
      } else close()
    } else if (k === "f2" && ids.length === 1) {
      scope = ids
      run("rename")
    } else if (k === "arrowdown" || k === "arrowup") {
      const i = shown.indexOf(id),
        next =
          shown[
            Math.max(
              0,
              Math.min(shown.length - 1, i + (k === "arrowdown" ? 1 : -1)),
            )
          ]
      if (next) {
        buttonFor(next)?.focus()
        if (e.shiftKey) choose(next, e)
      }
    } else return
    e.preventDefault()
    e.stopPropagation()
  })
  root.addEventListener(
    "keydown",
    (e) => {
      if (
        e.altKey &&
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === "h" || e.code === "KeyH") &&
        !dialog.open
      ) {
        e.preventDefault()
        host.hidden ? open() : close()
      }
    },
    { signal: api.signal },
  )
  sync("load")
  toggle.setAttribute("aria-expanded", String(!host.hidden))
  return {
    sync,
    dispose() {
      menu.close()
      if (dialog.open) dialog.close()
      model.onPlacementCommit = undefined
      host.remove()
    },
  }
}
