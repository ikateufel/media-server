import { getQuery } from 'h3'
import { findRunningTrailerCompile, resolveTrailerSource, trailerEditorInfo } from '../../utils/trailerEditor'

/** Dados do vídeo para o editor de trailer + compilação em curso (se houver). Query: session, file */
export default defineEventHandler(async (event) => {
  const q = getQuery(event)
  const src = await resolveTrailerSource(q.session, q.file)
  return { info: trailerEditorInfo(src), job: findRunningTrailerCompile(src.session, src.rel) }
})
