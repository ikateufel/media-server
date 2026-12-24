import { readBody } from 'h3'
import { resolveTrailerSource, startTrailerCompile } from '../../utils/trailerEditor'

/** Compila o trailer. Body: { session, file, clips: [{ start, end }], speed } — clips na ordem final. */
export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) as Record<string, unknown> | null
  const src = await resolveTrailerSource(body?.session, body?.file)
  return startTrailerCompile(src, body?.clips, body?.speed)
})
