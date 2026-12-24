import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { getVideoRootsFromRuntime } from './videoMenu'
import { probeVideoShrinkMeta } from './videoShrinkMeta'
import {
  getVideoProcessMetaRow,
  upsertVideoProcessMeta,
  type VideoProcessMetaRow,
} from './videoTagsDb'

/**
 * Marcas vp_shrink / vp_edit de um vídeo completo, com cache em `video_process_meta`.
 * Só lê o ficheiro (ffprobe, ~0,1 s) se o banco não tiver o registo ou se o
 * tamanho / data do ficheiro mudaram desde a última leitura.
 * `null` se o ficheiro não existir ou o ffprobe falhar (falhas não ficam em cache).
 */
export async function getVideoProcessMeta(
  session: number,
  mainRel: string,
  absPath: string,
  opts: { force?: boolean } = {},
): Promise<VideoProcessMetaRow | null> {
  let st
  try {
    st = await stat(absPath)
  } catch {
    return null
  }
  if (!st.isFile()) return null
  const sizeBytes = st.size
  const mtimeMs = Math.floor(st.mtimeMs)

  if (!opts.force) {
    const cached = getVideoProcessMetaRow(session, mainRel)
    if (cached && cached.sizeBytes === sizeBytes && cached.mtimeMs === mtimeMs) return cached
  }

  const meta = await probeVideoShrinkMeta(absPath)
  if (!meta) return null
  const row: VideoProcessMetaRow = {
    sizeBytes,
    mtimeMs,
    shrunk: meta.shrunk,
    shrinkSpeed: meta.speed,
    edited: meta.edited,
    editSpeed: meta.editSpeed,
  }
  try {
    upsertVideoProcessMeta(session, mainRel, row)
  } catch {
    /* banco ocupado: devolve na mesma o que foi lido */
  }
  return row
}

/** Fila em segundo plano: lê marcas de vídeos que a lista do catálogo ainda não conhece. */
const pendingProbes: { session: number; mainRel: string }[] = []
const pendingKeys = new Set<string>()
let probeWorkers = 0
const PROBE_CONCURRENCY = 2

export function scheduleProcessMetaProbes(session: number, mainRels: string[]): void {
  for (const mainRel of mainRels) {
    const key = `${session}|${mainRel}`
    if (pendingKeys.has(key)) continue
    pendingKeys.add(key)
    pendingProbes.push({ session, mainRel })
  }
  while (probeWorkers < PROBE_CONCURRENCY && pendingProbes.length) {
    probeWorkers++
    void runProbeWorker().finally(() => {
      probeWorkers--
    })
  }
}

async function runProbeWorker(): Promise<void> {
  let roots: string[]
  try {
    const config = useRuntimeConfig() as unknown as Parameters<typeof getVideoRootsFromRuntime>[0]
    roots = getVideoRootsFromRuntime(config)
  } catch {
    pendingProbes.length = 0
    pendingKeys.clear()
    return
  }
  for (;;) {
    const job = pendingProbes.shift()
    if (!job) return
    const root = roots[job.session]?.trim()
    try {
      if (root) await getVideoProcessMeta(job.session, job.mainRel, join(root, job.mainRel))
    } catch {
      /* ignora: tenta de novo na próxima carga da lista */
    } finally {
      pendingKeys.delete(`${job.session}|${job.mainRel}`)
    }
  }
}
