import { readBody } from 'h3'
import { cancelTrailerCompile } from '../../utils/trailerEditor'

export default defineEventHandler(async (event) => {
  const body = (await readBody(event).catch(() => null)) as { jobId?: unknown } | null
  return { ok: cancelTrailerCompile(String(body?.jobId ?? '')) }
})
