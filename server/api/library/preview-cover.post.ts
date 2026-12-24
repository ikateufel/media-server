import { requireCatalogUnlock } from '../../utils/catalogAccess'
import { createError, readBody } from 'h3'
import { isPreviewCatalogRel, PREVIEW_FRAME_MAX_SLOTS } from '../../utils/previewFrameCache'
import { PREVIEW_COVER_MAX, setPreviewCover } from '../../utils/previewCoverStore'
import { getVideoRootsFromRuntime } from '../../utils/videoMenu'

/**
 * Define (ou limpa) os frames (até 4) usados como fotos de um título na lista.
 *
 * Body: `{ session: number, rel: string, slots: number[] }` (`slots` vazio limpa)
 */
export default defineEventHandler(async (event) => {
  requireCatalogUnlock(event)
  const config = useRuntimeConfig(event)
  const roots = getVideoRootsFromRuntime(config)
  if (!roots.length) {
    throw createError({ statusCode: 503, statusMessage: 'VIDEO_ROOT não configurado' })
  }

  const body = (await readBody(event)) as { session?: unknown; rel?: unknown; slots?: unknown }
  const session = Number(body.session)
  const rel = typeof body.rel === 'string' ? body.rel.trim() : ''
  const slots = Array.isArray(body.slots) ? body.slots.map(Number) : []

  if (!Number.isInteger(session) || session < 0 || session >= roots.length) {
    throw createError({ statusCode: 400, statusMessage: 'session inválida.' })
  }
  if (!rel || !isPreviewCatalogRel(rel)) {
    throw createError({ statusCode: 400, statusMessage: 'rel tem de ser um ficheiro de preview.' })
  }
  if (
    slots.length > PREVIEW_COVER_MAX ||
    slots.some((n) => !Number.isInteger(n) || n < 0 || n >= PREVIEW_FRAME_MAX_SLOTS)
  ) {
    throw createError({ statusCode: 400, statusMessage: 'slots inválidos.' })
  }

  const covers = await setPreviewCover(session, rel, slots)
  return { ok: true, covers }
})
