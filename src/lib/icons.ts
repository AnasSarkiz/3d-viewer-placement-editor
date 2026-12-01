import { createSvgElement } from "./viewer-markup"

type IconShape = [
  tag: keyof SVGElementTagNameMap,
  attributes: Record<string, string | number>,
]

/* Lucide icons, ISC license. Copyright Lucide Contributors, portions Feather, MIT. */
const studioIconData: Record<string, IconShape[]> = {
  "circuit-board": [
    [
      "rect",
      { width: "18", height: "18", x: "3", y: "3", rx: "2", key: "afitv7" },
    ],
    ["path", { d: "M11 9h4a2 2 0 0 0 2-2V3", key: "1ve2rv" }],
    ["circle", { cx: "9", cy: "9", r: "2", key: "af1f0g" }],
    ["path", { d: "M7 21v-4a2 2 0 0 1 2-2h4", key: "1fwkro" }],
    ["circle", { cx: "15", cy: "15", r: "2", key: "3i40o0" }],
  ],
  "arrow-up-right": [
    ["path", { d: "M7 7h10v10", key: "1tivn9" }],
    ["path", { d: "M7 17 17 7", key: "1vkiza" }],
  ],
  "undo-2": [
    ["path", { d: "M9 14 4 9l5-5", key: "102s5s" }],
    [
      "path",
      {
        d: "M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11",
        key: "f3b9sd",
      },
    ],
  ],
  "redo-2": [
    ["path", { d: "m15 14 5-5-5-5", key: "12vg1m" }],
    [
      "path",
      {
        d: "M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13",
        key: "6uklza",
      },
    ],
  ],
  sparkles: [
    [
      "path",
      {
        d: "M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z",
        key: "1s2grr",
      },
    ],
    ["path", { d: "M20 2v4", key: "1rf3ol" }],
    ["path", { d: "M22 4h-4", key: "gwowj6" }],
    ["circle", { cx: "4", cy: "20", r: "2", key: "6kqj1y" }],
  ],
  box: [
    [
      "path",
      {
        d: "M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z",
        key: "hh9hay",
      },
    ],
    ["path", { d: "m3.3 7 8.7 5 8.7-5", key: "g66t2b" }],
    ["path", { d: "M12 22V12", key: "d0xqtd" }],
  ],
  "chevron-down": [["path", { d: "m6 9 6 6 6-6", key: "qrunsl" }]],
  component: [
    [
      "path",
      {
        d: "M15.536 11.293a1 1 0 0 0 0 1.414l2.376 2.377a1 1 0 0 0 1.414 0l2.377-2.377a1 1 0 0 0 0-1.414l-2.377-2.377a1 1 0 0 0-1.414 0z",
        key: "1uwlt4",
      },
    ],
    [
      "path",
      {
        d: "M2.297 11.293a1 1 0 0 0 0 1.414l2.377 2.377a1 1 0 0 0 1.414 0l2.377-2.377a1 1 0 0 0 0-1.414L6.088 8.916a1 1 0 0 0-1.414 0z",
        key: "10291m",
      },
    ],
    [
      "path",
      {
        d: "M8.916 17.912a1 1 0 0 0 0 1.415l2.377 2.376a1 1 0 0 0 1.414 0l2.377-2.376a1 1 0 0 0 0-1.415l-2.377-2.376a1 1 0 0 0-1.414 0z",
        key: "1tqoq1",
      },
    ],
    [
      "path",
      {
        d: "M8.916 4.674a1 1 0 0 0 0 1.414l2.377 2.376a1 1 0 0 0 1.414 0l2.377-2.376a1 1 0 0 0 0-1.414l-2.377-2.377a1 1 0 0 0-1.414 0z",
        key: "1x6lto",
      },
    ],
  ],
  scan: [
    ["path", { d: "M3 7V5a2 2 0 0 1 2-2h2", key: "aa7l1z" }],
    ["path", { d: "M17 3h2a2 2 0 0 1 2 2v2", key: "4qcy5o" }],
    ["path", { d: "M21 17v2a2 2 0 0 1-2 2h-2", key: "6vwrx8" }],
    ["path", { d: "M7 21H5a2 2 0 0 1-2-2v-2", key: "ioqczr" }],
  ],
  "circle-help": [
    ["circle", { cx: "12", cy: "12", r: "10", key: "1mglay" }],
    ["path", { d: "M9 9.5a3 2.5 0 016 0c0 2-2 2-3 3.5", key: "1awbb0" }],
    ["path", { d: "M12 17h.01", key: "p32p05" }],
  ],
  move: [
    ["path", { d: "M12 2v20", key: "t6zp3m" }],
    ["path", { d: "m15 19-3 3-3-3", key: "11eu04" }],
    ["path", { d: "m19 9 3 3-3 3", key: "1mg7y2" }],
    ["path", { d: "M2 12h20", key: "9i4pu4" }],
    ["path", { d: "m5 9-3 3 3 3", key: "j64kie" }],
    ["path", { d: "m9 5 3-3 3 3", key: "l8vdw6" }],
  ],
  "rotate-cw": [
    [
      "path",
      { d: "M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8", key: "1p45f6" },
    ],
    ["path", { d: "M21 3v5h-5", key: "1q7to0" }],
  ],
  "flip-vertical-2": [
    ["path", { d: "M12 14v2", key: "8jcxud" }],
    ["path", { d: "M12 20v2", key: "1lh1kg" }],
    ["path", { d: "M12 2v2", key: "tus03m" }],
    ["path", { d: "M12 8v2", key: "1woqiv" }],
    [
      "path",
      {
        d: "M20.288 16.703A1 1 0 0 0 22 16V8a1 1 0 0 0-1.712-.703l-3.99 3.991a1 1 0 0 0-.001 1.424z",
        key: "yp0klk",
      },
    ],
    [
      "path",
      {
        d: "M3.712 16.703A1 1 0 0 1 2 16V8a1 1 0 0 1 1.712-.703l3.99 3.991a1 1 0 0 1 .001 1.424z",
        key: "1pfpix",
      },
    ],
  ],
  orbit: [
    ["path", { d: "M20.341 6.484A10 10 0 0 1 10.266 21.85", key: "1enhxb" }],
    ["path", { d: "M3.659 17.516A10 10 0 0 1 13.74 2.152", key: "1crzgf" }],
    ["circle", { cx: "12", cy: "12", r: "3", key: "1v7zrd" }],
    ["circle", { cx: "19", cy: "5", r: "2", key: "mhkx31" }],
    ["circle", { cx: "5", cy: "19", r: "2", key: "v8kfzx" }],
  ],
  magnet: [
    ["path", { d: "m12 15 4 4", key: "lnac28" }],
    [
      "path",
      {
        d: "M2.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.029-6.029a1 1 0 1 1 3 3l-6.029 6.029a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.365-6.367A1 1 0 0 0 8.716 4.282z",
        key: "nlhkjb",
      },
    ],
    ["path", { d: "m5 8 4 4", key: "j6kj7e" }],
  ],
  "settings-2": [
    ["path", { d: "M14 17H5", key: "gfn3mx" }],
    ["path", { d: "M19 7h-9", key: "6i9tg" }],
    ["circle", { cx: "17", cy: "17", r: "3", key: "18b49y" }],
    ["circle", { cx: "7", cy: "7", r: "3", key: "dfmy0x" }],
  ],
  x: [
    ["path", { d: "M18 6 6 18", key: "1bl5f8" }],
    ["path", { d: "m6 6 12 12", key: "d8bk6v" }],
  ],
  copy: [
    [
      "rect",
      {
        width: "14",
        height: "14",
        x: "8",
        y: "8",
        rx: "2",
        ry: "2",
        key: "17jyea",
      },
    ],
    [
      "path",
      {
        d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
        key: "zix9uf",
      },
    ],
  ],
}
// Additional viewport controls use the same 24-unit Lucide stroke grid.
const editorPaths = {
  globe: [
    "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z",
    "M3 12h18m-9-9a15.5 15.5 0 0 0 0 18 15.5 15.5 0 0 0 0-18z",
  ],

  scene: [
    "m3 12 8.7-8.7a.5.5 0 0 1 .6 0L21 12l-8.7 8.7a.5.5 0 0 1-.6 0z",
    "m5.5 12 5.1.5L12 18l1.4-5.5 5.1-.5-5.1-1.1L12 6l-1.4 4.9z",
  ],
  "chevron-right": ["m9 5 7 7-7 7"],
  folder: ["M3 7V5h6l2 2h10v12H3z"],
  "list-filter": ["M3 6h18M7 12h10m-7 6h4"],
  inspector: ["M4 5h16v15H4z", "M4 9h16m-11 4h8m-8 3h5"],
  "focus-object": [
    "M3 8V4h4m10 0h4v4M3 16v4h4m10 0h4v-4",
    "m8 9 4-2 4 2v5l-4 2-4-2zm0 0 4 2 4-2m-4 2v5",
  ],

  prompt: [
    "M8 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3",
    "M8 10l3 3-3 3m5 0h3",
  ],
  keyboard: [
    "M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z",
    "M6 9h.1m3.8 0h.1m3.8 0h.1m3.8 0h.1M6 12h.1m3.8 0h.1m3.8 0h.1m3.8 0h.1M8 15h8",
  ],
  pointer: ["M5 3 20 12l-7 2-3 7z"],
  "rotate-tool": [
    "M8 19a8 8 0 1 1 11-10",
    "M17.8 4.8 19 9.4l3.3-3.3",
    "M8.5 15.4l4.1-4.1 4.1 4.1-4.1 4.1z",
  ],
  "box-select": [
    "M8 3H5a2 2 0 0 0-2 2v3m11-5h3m4 5V5a2 2 0 0 0-2-2M3 14v3m0 2a2 2 0 0 0 2 2h3",
    "m11 10 10 4-5 2-2 5z",
  ],
  hand: [
    "M8 13V6a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v6c0 4-2.8 7-7 7h-1c-2.2 0-4.1-1-5.3-2.8L3 14.6a1.5 1.5 0 0 1 2.2-2l2.8 2.8",
  ],
  "board-size": [
    "M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z",
    "M8 4v4m4-4v3m4-3v4M4 12h3m-3 4h4",
  ],
  "outline-points": [
    "M7 5h10m2 2v10m-2 2H7M5 17V7",
    "M3 3h4v4H3zM17 3h4v4h-4zM17 17h4v4h-4zM3 17h4v4H3z",
  ],
  "reset-preview": ["M3 4v6h6", "M3.9 9a8.5 8.5 0 1 1 .1 6"],
  angle: ["M4 19h17M5 19 17 4", "M11 19a7 7 0 0 0-2.5-5.3"],
  grid: ["M3 8h18M3 16h18M8 3v18m8-18v18"],
  check: ["m5 12 4 4L19 6"],
  "split-view": ["M3 5h18v14H3zM14 5v14"],
  search: ["M16 11a5 5 0 1 1-10 0 5 5 0 0 1 10 0zm-1 4 5 5"],
  history: ["M3 4v5h5M3.7 8.8A9 9 0 1 1 4 16M12 7v5l3 2"],
}
for (const [name, paths] of Object.entries(editorPaths))
  studioIconData[name] = paths.map((d) => ["path", { d }])
// Unity-style tool silhouettes use the same axis colors as the scene handles.
studioIconData["scene-move"] = [
  ["path", { d: "M11 15V4m-2.3 3.5L11 4l2.3 3.5", stroke: "#487fae" }],
  ["path", { d: "m11 15 9-4.7m-4.1-.3 4.1.3-1.8 3.7", stroke: "#bb4c4c" }],
  ["path", { d: "m11 15-7.5 5m1.3-3.7L3.5 20l4.1-.1", stroke: "#39854b" }],
]
studioIconData["scene-rotate"] = [
  ["circle", { cx: "12", cy: "12", r: "8", stroke: "#ad5553" }],
  [
    "ellipse",
    {
      cx: "12",
      cy: "12",
      rx: "3.5",
      ry: "8",
      transform: "rotate(-28 12 12)",
      stroke: "#47844e",
    },
  ],
  [
    "ellipse",
    {
      cx: "12",
      cy: "12",
      rx: "8",
      ry: "3",
      transform: "rotate(-20 12 12)",
      stroke: "#437bad",
    },
  ],
]
export function renderIcons(container: ParentNode) {
  for (const icon of container.querySelectorAll<HTMLElement>("[data-icon]")) {
    const paths = icon.dataset.icon && studioIconData[icon.dataset.icon]
    if (!paths) continue
    const svg = createSvgElement("svg", {
      class: "icon " + icon.className,
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.75",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false",
    })
    for (const [tag, attributes] of paths) {
      const { key: _key, ...rest } = attributes
      svg.append(createSvgElement(tag, rest))
    }
    icon.replaceWith(svg)
  }
}
