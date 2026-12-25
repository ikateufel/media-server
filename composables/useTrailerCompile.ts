import { onScopeDispose, shallowReactive } from 'vue'
import type { TrailerCompileSnapshot } from '#shared/trailerEditor'
import { markTrailerReplaced } from '~/composables/useVideoFolder'

/**
 * Compilações do editor de trailer, seguidas fora do componente: fechar o diálogo a meio não perde
 * o fim do job (aviso, capa nova e palco actualizado). Só no cliente.
 */
const jobs = shallowReactive(new Map<string, TrailerCompileSnapshot>())
const polling = new Set<string>()
const listeners = new Set<(job: TrailerCompileSnapshot) => void>()

export const trailerCompileKey = (session: number, file: string) => `${session}|${file}`

export function trailerCompileFor(session: number, file: string): TrailerCompileSnapshot | null {
  return jobs.get(trailerCompileKey(session, file)) ?? null
}

export async function trackTrailerCompile(first: TrailerCompileSnapshot) {
  const key = trailerCompileKey(first.session, first.file)
  jobs.set(key, first)
  if (polling.has(first.id)) return
  polling.add(first.id)
  let job = first
  let misses = 0
  while (job.status === 'running') {
    await new Promise((r) => setTimeout(r, 400))
    try {
      job = await $fetch<TrailerCompileSnapshot>('/api/admin/trailer-editor-status', { query: { jobId: job.id } })
      misses = 0
    } catch (e) {
      const gone = (e as { statusCode?: number }).statusCode === 404
      if (!gone && ++misses < 10) continue
      job = { ...job, status: 'failed', error: 'perdeu-se o contacto com o servidor. Gere de novo.' }
    }
    jobs.set(key, job)
  }
  polling.delete(job.id)
  if (job.status === 'done') markTrailerReplaced(job.trailerRel, job.session)
  for (const fn of listeners) fn(job)
}

/** Chamado quando uma compilação termina (qualquer estado). Remove-se sozinho com o componente. */
export function onTrailerCompileEnd(fn: (job: TrailerCompileSnapshot) => void) {
  listeners.add(fn)
  onScopeDispose(() => listeners.delete(fn))
}
