import { dirty } from '../domain/case'
import { machineKey } from '../domain/identity'
import type { Workspace } from '../domain/workspace'
import { createLab } from '../lab'

/** Describe changes the user might lose. Reading another desk, inspecting a
 * picture and rotating a phasor are harmless. Submitted runs and observations
 * are append-only, so the signature need never read a mesh or a sample buffer. */
export function projectStamp(work: Workspace): string {
  const sessions = []
  for (const [key, desk] of Object.entries(work.sessions)) {
    const { c, lab, runs, states } = desk
    const original = createLab(desk.machine)
    const draft = dirty(c) ? c.draft : undefined
    const ranges = JSON.stringify(lab.ranges) === JSON.stringify(original.ranges) ? undefined : lab.ranges
    const unlocked =
      JSON.stringify(lab.unlocked) === JSON.stringify(original.unlocked) ? undefined : lab.unlocked
    const note = states.lab.note || undefined
    const { scan, path } = states.field
    if (
      c.name === '工况 1' &&
      c.revision === 1 &&
      !draft &&
      !lab.prediction &&
      !note &&
      !ranges &&
      !unlocked &&
      !runs.length &&
      !lab.records.length &&
      !scan &&
      !path
    )
      continue
    sessions.push([
      key,
      c.name,
      c.revision,
      draft,
      lab.prediction,
      note,
      ranges,
      unlocked,
      scan,
      path,
      runs.length,
      runs.at(-1)?.id,
      lab.records.length,
      lab.records.at(-1)?.id,
    ])
  }
  return JSON.stringify([work.library.map(machineKey), sessions])
}
