import type { NativeViewer } from "./native-viewer"
import type { CameraMotion } from "./viewport-gesture"

const ORBIT_RADIANS_PER_PIXEL = 0.008
const DEG = Math.PI / 180
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

export function orbitCamera(
  native: NativeViewer,
  dx: number,
  dy: number,
  nav?: CameraMotion,
) {
  const { camera, controls, THREE } = native
  const offset = camera.position.clone().sub(controls.target),
    radius = offset.length()
  const previousDirection = offset.clone().divideScalar(radius)
  const angleX = dx * ORBIT_RADIANS_PER_PIXEL,
    angleY = dy * ORBIT_RADIANS_PER_PIXEL
  const screenUp = new THREE.Vector3().setFromMatrixColumn(
    camera.matrixWorld,
    1,
  )
  let rollLimit = Math.hypot(angleX, angleY)
  if (nav?.type === "orbit" && nav.faceOrbit === undefined) {
    // Yaw has no travel when looking straight down on the board. Use the
    // screen axes from the start of that drag to tilt away in any direction.
    nav.faceOrbit =
      Math.abs(previousDirection.z) > 0.99999
        ? {
            eye: offset.clone(),
            right: new THREE.Vector3().setFromMatrixColumn(
              camera.matrixWorld,
              0,
            ),
            up: screenUp.clone(),
            x: 0,
            y: 0,
          }
        : null
  }
  if (nav?.faceOrbit) {
    const start = nav.faceOrbit
    start.x += angleX
    start.y += angleY
    const axis = start.right
      .clone()
      .multiplyScalar(-start.y)
      .addScaledVector(start.up, -start.x)
    offset.copy(start.eye)
    screenUp.copy(start.up)
    rollLimit = Math.hypot(start.x, start.y)
    if (rollLimit > 0) {
      axis.normalize()
      offset.applyAxisAngle(axis, rollLimit)
      screenUp.applyAxisAngle(axis, rollLimit)
    }
  } else {
    const azimuth = Math.atan2(offset.y, offset.x) - angleX
    const elevation = clamp(
      Math.asin(clamp(previousDirection.z, -1, 1)) + angleY,
      -Math.PI / 2 + 0.001,
      Math.PI / 2 - 0.001,
    )
    const horizontal = radius * Math.cos(elevation)
    offset.set(
      horizontal * Math.cos(azimuth),
      horizontal * Math.sin(azimuth),
      radius * Math.sin(elevation),
    )
  }
  // Carry the current screen-up direction with the camera. Near top and
  // bottom, immediately aligning to board Z would roll the image abruptly.
  const direction = offset.clone().divideScalar(radius)
  if (!nav?.faceOrbit)
    screenUp.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(previousDirection, direction),
    )
  const upright = new THREE.Vector3(0, 0, 1).addScaledVector(
    direction,
    -direction.z,
  )
  if (upright.lengthSq() > 1e-8) {
    upright.normalize()
    const twist = Math.atan2(
      direction.dot(new THREE.Vector3().crossVectors(screenUp, upright)),
      screenUp.dot(upright),
    )
    screenUp.applyAxisAngle(direction, clamp(twist, -rollLimit, rollLimit))
  }
  camera.up.copy(screenUp)
  camera.position.copy(controls.target).add(offset)
  controls.update()
  camera.updateMatrixWorld()
}
export function panCamera(
  native: NativeViewer,
  height: number,
  dx: number,
  dy: number,
) {
  const { camera, controls, THREE } = native
  const distance = camera.position.distanceTo(controls.target),
    units =
      camera instanceof THREE.PerspectiveCamera
        ? (2 * distance * Math.tan((camera.fov * DEG) / 2)) / height
        : (camera.top - camera.bottom) / (camera.zoom * height)
  const offset = new THREE.Vector3()
    .setFromMatrixColumn(camera.matrix, 0)
    .multiplyScalar(-dx * units)
    .addScaledVector(
      new THREE.Vector3().setFromMatrixColumn(camera.matrix, 1),
      dy * units,
    )
  controls.target.add(offset)
  camera.position.add(offset)
  controls.update()
  camera.updateMatrixWorld()
}
