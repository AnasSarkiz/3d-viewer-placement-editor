export function viewerMarkup(
  container: HTMLElement,
  markup: string,
  prefix: string,
) {
  container.innerHTML = markup
  scopeViewerControls(container, prefix)
}

// Scoped control names keep instances independent when they share a host.
export function scopeViewerControls(container: HTMLElement, prefix: string) {
  for (const element of container.querySelectorAll<HTMLElement>("[id]")) {
    const role = element.id
    element.dataset.placementControl = role
    element.id = `${prefix}-${role}`
  }
  for (const attribute of ["aria-controls", "aria-labelledby", "for"]) {
    for (const element of container.querySelectorAll(`[${attribute}]`)) {
      const ids = element.getAttribute(attribute)?.split(/\s+/) ?? []
      element.setAttribute(
        attribute,
        ids.map((id) => `${prefix}-${id}`).join(" "),
      )
    }
  }
}

export function viewerSelector(selector: string) {
  return selector.replace(/#([\w-]+)/g, '[data-placement-control="$1"]')
}

export function requireElement<T extends HTMLElement = HTMLElement>(
  root: ParentNode,
  selector: string,
): T {
  const value =
    root.querySelector<T>(viewerSelector(selector)) ??
    root.querySelector<T>(selector)
  if (!value) throw new Error(`Missing placement viewer control ${selector}.`)
  return value
}

const htmlEntities: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
}

export function escapeHtml(value: string | number | null | undefined) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) => htmlEntities[character],
  )
}

export function createSvgElement<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Readonly<Record<string, string | number>> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag)
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, String(value))
  }
  return element
}

export function setText(element: Element, value: string) {
  if (element.textContent !== value) element.textContent = value
}
