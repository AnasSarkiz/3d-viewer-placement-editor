import type { Material, Object3D, Texture } from "three"
import type { NativeViewer } from "./native-viewer"
import type { BoardBounds, Point } from "./placement-types"

// Clip only the board layers. Component meshes and the authored artwork keep
// their world coordinates while the proposed outline grows or shrinks.
export function createBoardSurface(
  native: NativeViewer,
  original: BoardBounds,
  perimeter: readonly Point[],
  thickness: number,
) {
  const T = native.THREE,
    size = 1024,
    pad = 1
  const width = original.width + 2 * pad,
    height = original.height + 2 * pad
  const left = original.center.x - width / 2,
    bottom = original.center.y - height / 2
  const domain = new T.Vector4(left, bottom, width, height)
  const enabled = { value: 0 },
    restores: (() => void)[] = []
  function mask() {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = size
    const ctx = canvas.getContext("2d"),
      texture = new T.CanvasTexture(canvas)
    if (!ctx) throw new Error("Could not create a board outline mask.")
    texture.generateMipmaps = false
    texture.minFilter = T.LinearFilter
    return {
      texture,
      draw(points: readonly Point[]) {
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.fillStyle = "black"
        ctx.fillRect(0, 0, size, size)
        ctx.setTransform(
          size / width,
          0,
          0,
          -size / height,
          (-left * size) / width,
          ((bottom + height) * size) / height,
        )
        ctx.beginPath()
        ctx.moveTo(points[0].x, points[0].y)
        for (let i = 1; i < points.length; i++)
          ctx.lineTo(points[i].x, points[i].y)
        ctx.closePath()
        ctx.fillStyle = "white"
        ctx.fill()
        texture.needsUpdate = true
      },
    }
  }
  const authored = mask(),
    staged = mask()
  authored.draw(perimeter)
  staged.draw(perimeter)
  function clip(mat: Material, texture: Texture, keepInside: boolean) {
    const compile = mat.onBeforeCompile,
      oldKey = mat.customProgramCacheKey,
      baseKey = oldKey.call(mat)
    mat.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer)
      shader.uniforms.boardEditMask = { value: texture }
      shader.uniforms.boardEditDomain = { value: domain }
      shader.uniforms.boardEditEnabled = enabled
      shader.vertexShader =
        "varying vec2 boardEditXY;\n" +
        shader.vertexShader.replace(
          "#include <project_vertex>",
          "#include <project_vertex>\nboardEditXY=(modelMatrix*vec4(transformed,1.0)).xy;",
        )
      shader.fragmentShader =
        "varying vec2 boardEditXY; uniform sampler2D boardEditMask; uniform vec4 boardEditDomain; uniform float boardEditEnabled;\n" +
        shader.fragmentShader.replace(
          "#include <clipping_planes_fragment>",
          "#include <clipping_planes_fragment>\nif(boardEditEnabled>0.5){ vec2 uvBoard=(boardEditXY-boardEditDomain.xy)/boardEditDomain.zw; bool inside=texture2D(boardEditMask,uvBoard).r>=0.5; if(" +
            (keepInside ? "!inside" : "inside") +
            ") discard; }",
        )
    }
    mat.customProgramCacheKey = () =>
      baseKey + "-board-outline-" + (keepInside ? "inside" : "outside")
    mat.needsUpdate = true
    restores.push(() => {
      mat.onBeforeCompile = compile
      mat.customProgramCacheKey = oldKey
      mat.needsUpdate = true
    })
  }
  const patched = new Set<Material>()
  const body = native.rootObject.getObjectByName("board-geom")
  const group = body?.parent ?? native.rootObject.getObjectByName("board")
  function visit(o: Object3D) {
    if (o.userData.cad_component_id) return
    if (o instanceof T.Mesh) {
      const materials: Material[] = [o.material].flat()
      for (const mat of materials) {
        if (!patched.has(mat)) {
          clip(mat, staged.texture, true)
          patched.add(mat)
        }
      }
    }
    for (const child of o.children) visit(child)
  }
  if (group) visit(group)
  const face = new T.MeshStandardMaterial({
    color: "#07543b",
    roughness: 0.81,
    side: T.DoubleSide,
  })
  const bodyMaterial: Material | undefined =
    body instanceof T.Mesh && !Array.isArray(body.material)
      ? body.material
      : undefined
  const edge =
    bodyMaterial?.clone() ??
    new T.MeshStandardMaterial({ color: "#17392b", side: T.DoubleSide })
  clip(face, authored.texture, false)
  const mesh = new T.Mesh(new T.BufferGeometry(), [face, edge])
  mesh.name = "staged-board-outline"
  mesh.receiveShadow = true
  mesh.visible = false
  native.scene.add(mesh)
  let previous: readonly Point[] | null = null
  return {
    update(points: readonly Point[] | null) {
      if (points === previous) return
      previous = points
      enabled.value = points ? 1 : 0
      mesh.visible = Boolean(points)
      if (!points) return
      staged.draw(points)
      const shape = new T.Shape(points.map((p) => new T.Vector2(p.x, p.y)))
      const geo = new T.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: false,
        steps: 1,
      })
      geo.translate(0, 0, -thickness / 2)
      mesh.geometry.dispose()
      mesh.geometry = geo
    },
    dispose() {
      for (const restore of restores) restore()
      mesh.removeFromParent()
      mesh.geometry.dispose()
      face.dispose()
      edge.dispose()
      authored.texture.dispose()
      staged.texture.dispose()
    },
  }
}
