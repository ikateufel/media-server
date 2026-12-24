import { createError, getQuery } from 'h3'
import { requireCatalogUnlock } from '../../utils/catalogAccess'
import { getVideoMenuItems } from '../../utils/videoMenu'
import { resolveTrailerReprocessVideo } from '../../utils/trailerReprocessJobs'
import { getVideoProcessMeta } from '../../utils/videoProcessMeta'

/**
 * Marcas do vídeo completo (shrink / editor) para o ícone na tela do trailer.
 * Query: `session`, `mainRel`. Usa o cache do banco; só lê o ficheiro se mudou.
 */
export default defineEventHandler(async (event) => {
  requireCatalogUnlock(event)
  const q = getQuery(event)
  const session = Number(q.session ?? NaN)
  const mainRel = String(q.mainRel ?? '').trim()
  if (!Number.isFinite(session) || session < 0 || !mainRel) {
    throw createError({ statusCode: 400, statusMessage: 'Parâmetros "session" e "mainRel" obrigatórios.' })
  }
  const resolved = resolveTrailerReprocessVideo(
    getVideoMenuItems(useRuntimeConfig(event)),
    Math.floor(session),
    mainRel,
  )
  const meta = await getVideoProcessMeta(resolved.session, resolved.mainRel, resolved.path)
  return {
    session: resolved.session,
    mainRel: resolved.mainRel,
    known: meta !== null,
    shrunk: meta?.shrunk ?? false,
    shrinkSpeed: meta?.shrinkSpeed ?? null,
    edited: meta?.edited ?? false,
    editSpeed: meta?.editSpeed ?? null,
  }
})
