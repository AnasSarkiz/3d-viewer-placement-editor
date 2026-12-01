import { escapeHtml as esc } from "../viewer-markup"
import type { FeatureRow } from "./model"

export const icon = (name: string) => `<i data-icon="${esc(name)}"></i>`

export function panelMarkup(menuAttrs: string) {
  return `<header class="history-head">
    <button type="button" class="shapr-heading" data-menu="history" ${menuAttrs}>History ${icon("chevron-down")}</button>
    <div class="history-head-actions">
      <button type="button" class="history-link-button" data-action="fresh" hidden>Start fresh</button>
      <button type="button" class="history-close" data-action="close" aria-label="Close history">${icon("x")}</button>
    </div>
  </header>
  <div class="shapr-tools">
    <label class="shapr-search">${icon("search")}<input type="search" placeholder="Search Steps" aria-label="Search Steps"></label>
    <button type="button" data-menu="filter" aria-label="Filter history" title="Filter history" ${menuAttrs}>${icon("list-filter")}</button>
  </div>
  <div class="shapr-filter" hidden><span></span><button type="button" data-action="clear-filter">Clear</button></div>
  <div class="shapr-selection" hidden>
    <span aria-live="polite"></span><button type="button" data-menu="selection" ${menuAttrs}>Actions ${icon("chevron-down")}</button>
    <button type="button" data-action="deselect">Done</button>
  </div>
  <div class="history-content"><ol class="history-steps shapr-tree" aria-label="History steps" tabindex="0"></ol></div>
  <div class="history-feedback"><output class="history-message" aria-live="polite"></output><button type="button" class="history-link-button" data-action="undo-edit" hidden>Undo</button></div>
  <footer class="history-source"><a href="https://support.shapr3d.com/hc/en-us/article_attachments/11017077131036#page=80" target="_blank" rel="noreferrer">Shapr3D History reference</a></footer>`
}

export function groupMarkup(
  id: number,
  name: string,
  depth: number,
  open: boolean,
  menuAttrs: string,
) {
  const title = esc(name)
  return `<li class="shapr-group" style="--depth:${depth}" data-node-group="${id}">
    <button type="button" data-group="${id}" aria-expanded="${open}">${icon(open ? "chevron-down" : "chevron-right")}${icon("folder")}${title}</button>
    <button type="button" class="shapr-more" data-group-menu="${id}" aria-label="Options for group ${title}" ${menuAttrs}>⋯</button>
  </li>`
}

export function stepMarkup(
  row: FeatureRow,
  selected: boolean,
  details: string | null,
  menuAttrs: string,
  viewerId: string,
) {
  const { id } = row,
    title = esc(row.title),
    open = details !== null
  const detailsId = esc(viewerId) + "-history-parameters-" + id
  const state = row.error
    ? "error"
    : row.suppressed
      ? "suppressed"
      : row.pending
        ? "pending"
        : "active"
  const labels = {
    error: "Error",
    suppressed: "Suppressed",
    pending: "After breakpoint",
    active: "",
  }
  const status = labels[state]
  return `<li class="shapr-feature" data-node="${id}" data-state="${state}" style="--depth:${row.path.length}">
    <div class="shapr-feature-line">
      <button type="button" class="shapr-expand" data-expand="${id}" aria-controls="${detailsId}" aria-expanded="${open}" aria-label="${open ? "Collapse" : "Expand"} ${title}">${icon(open ? "chevron-down" : "chevron-right")}</button>
      <button type="button" class="shapr-row" data-row="${id}" aria-controls="${detailsId}" aria-pressed="${selected}" aria-label="${title}">${icon(row.icon)}<span>${title}</span>${status ? `<small>${status}</small>` : ""}</button>
      <button type="button" class="shapr-more" data-step-options="${id}" aria-label="Options for ${title}" ${menuAttrs}>⋯</button>
    </div>
    <div class="shapr-details" id="${detailsId}" ${open ? "" : "hidden"}>${esc(details)}</div>
  </li>`
}

export const field = (
  name: string,
  label: string,
  value: number | string,
  type: "text" | "number" = "text",
) =>
  `<label>${esc(label)}<input name="${esc(name)}" type="${type}" value="${esc(value)}" ${type === "number" ? 'step="any"' : ""} required></label>`

export const breakpointLine = (id: number, label = "Breakpoint") =>
  `<li class="shapr-break" data-break="${id}"><span>${esc(label)}</span><button type="button" data-action="remove-break" aria-label="Remove breakpoint">×</button></li>`
