import { getQuery, setHeader } from 'h3'
import { resolveTrailerSource, trailerFrame } from '../../utils/trailerEditor'

/** Miniatura JPEG de um instante do vídeo completo. Query: session, file, t, v (versão, só para cache) */
export default defineEventHandler(async (event) => {
  let closed = false
  event.node.res.on('close', () => {
    closed = true
  })
  const q = getQuery(event)
  const src = await resolveTrailerSource(q.session, q.file)
  const jpeg = await trailerFrame(src, q.t, () => !closed)
  if (!jpeg) return null
  setHeader(event, 'Content-Type', 'image/jpeg')
  setHeader(event, 'Cache-Control', 'private, max-age=604800, immutable')
  return jpeg
})
