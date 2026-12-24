import { createError, getQuery } from 'h3'
import { getTrailerCompile } from '../../utils/trailerEditor'

export default defineEventHandler((event) => {
  const snap = getTrailerCompile(String(getQuery(event).jobId ?? ''))
  if (!snap) throw createError({ statusCode: 404, message: 'Job não encontrado ou expirado.' })
  return snap
})
