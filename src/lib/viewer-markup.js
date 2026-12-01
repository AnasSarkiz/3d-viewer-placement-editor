// Control names are scoped to this viewer. Only IDREF targets need document IDs.
export function viewerMarkup(container, markup, prefix) {
  container.innerHTML = markup
  scopeViewerControls(container, prefix)
}

export function scopeViewerControls(container, prefix) {
  for (const element of container.querySelectorAll("[id]")) {
    const role = element.id
    element.dataset.placementControl = role
    element.id = prefix + "-" + role
  }
  for (const attribute of ["aria-controls", "aria-labelledby", "for"]) {
    for (const element of container.querySelectorAll("[" + attribute + "]")) {
      const ids = element.getAttribute(attribute).split(/\s+/)
      element.setAttribute(
        attribute,
        ids.map((id) => prefix + "-" + id).join(" "),
      )
    }
  }
}

export function viewerSelector(selector) {
  return selector.replace(/#([\w-]+)/g, '[data-placement-control="$1"]')
}
