import type { PlacementSnapshot } from "./placement-model"
import {
  isPlacementNumber,
  normalizePose,
  samePose,
} from "./placement-transform"
import type { Pose } from "./placement-types"

export function reviseHistoryPlacement(
  states: readonly PlacementSnapshot[],
  step: number,
  id: string,
  pose: Pose,
): PlacementSnapshot[] | null {
  if (
    !Number.isInteger(step) ||
    step < 1 ||
    !Object.hasOwn(states[step]?.poses ?? {}, id) ||
    ![pose.x, pose.y, pose.rot].every(isPlacementNumber)
  ) {
    return null
  }
  let revised = normalizePose(pose)
  if (samePose(revised, states[step].poses[id])) return null

  const next = states.slice()
  for (let index = step; index < states.length; index++) {
    const current = states[index].poses[id]
    if (index > step) {
      const previous = states[index - 1].poses[id]
      // Later steps preserve each absolute value they explicitly set.
      revised = {
        x: current.x === previous.x ? revised.x : current.x,
        y: current.y === previous.y ? revised.y : current.y,
        rot: current.rot === previous.rot ? revised.rot : current.rot,
        side: current.side === previous.side ? revised.side : current.side,
      }
    }
    if (!samePose(revised, current)) {
      next[index] = {
        ...states[index],
        poses: { ...states[index].poses, [id]: revised },
      }
    }
  }
  return next
}
