import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { createError, readBody } from 'h3'
import { normalizeShrinkInPlaceParams } from '#shared/shrinkInPlaceParams'
import { requireAdminToken } from '../../utils/requireAdmin'
import { getVideoMenuItems } from '../../utils/videoMenu'
import { isTrashLibrarySession } from '../../utils/trashLibrary'
import { getVideoTagsDb } from '../../utils/videoTagsDb'
import { getVideoProcessMeta } from '../../utils/videoProcessMeta'
import {
  enqueueShrinkInPlaceQueueItems,
  getShrinkInPlaceQueueState,
} from '../../utils/shrinkInPlaceQueue'

/** Pastas de saída / backup / trailers: nunca entram no lote. */
const SKIP_DIR_RE = /(^|\/)(shrinked|shrinked_backup|edited|edited_backup|trailers|preview)(\/|$)/i

type Candidate = { session: number; mainRel: string; sizeBytes: number; library: string }

/**
 * Shrink em lote: todos os vídeos completos das bibliotecas (menos o Lixo) acima de
 * `minSizeMb` que ainda não têm a marca vp_shrink. `dryRun` só conta.
 * Body: { minSizeMb?: number, dryRun?: boolean, params?: { height, speed, codec, quality } }
 */
export default defineEventHandler(async (event) => {
  requireAdminToken(event)
  if (process.platform !== 'win32') {
    throw createError({ statusCode: 400, statusMessage: 'Shrink só funciona com o servidor em Windows.' })
  }
  const body = (await readBody(event).catch(() => null)) as {
    minSizeMb?: unknown
    dryRun?: unknown
    params?: unknown
  } | null

  const minSizeMbRaw = Number(body?.minSizeMb ?? 600)
  const minSizeMb = Number.isFinite(minSizeMbRaw) && minSizeMbRaw >= 0 ? Math.floor(minSizeMbRaw) : 600
  const minBytes = minSizeMb * 1024 * 1024
  const dryRun = body?.dryRun === true
  const params = normalizeShrinkInPlaceParams(
    body?.params && typeof body.params === 'object' ? (body.params as Record<string, unknown>) : null,
  )

  const menu = getVideoMenuItems(useRuntimeConfig(event) as unknown as Parameters<typeof getVideoMenuItems>[0])
  const rows = getVideoTagsDb()
    .prepare('SELECT session, main_rel FROM main_file_meta ORDER BY session, main_rel')
    .all() as { session: number; main_rel: string }[]

  const queue = await getShrinkInPlaceQueueState()
  const inQueue = new Set(
    queue.items
      .filter((i) => i.status === 'pending' || i.status === 'running')
      .map((i) => `${i.session}|${i.mainRel}`),
  )

  const work = rows.filter((r) => {
    if (r.session < 0 || r.session >= menu.length) return false
    if (isTrashLibrarySession(r.session, menu)) return false
    return !SKIP_DIR_RE.test(r.main_rel.replace(/\\/g, '/'))
  })

  const candidates: Candidate[] = []
  let alreadyShrunk = 0
  let alreadyQueued = 0
  let belowLimit = 0
  let missing = 0
  let probeFailed = 0

  let next = 0
  async function worker() {
    for (;;) {
      const r = work[next++]
      if (!r) return
      const root = menu[r.session]!.path.trim()
      const abs = join(root, r.main_rel)
      let size: number
      try {
        const st = await stat(abs)
        if (!st.isFile()) {
          missing++
          continue
        }
        size = st.size
      } catch {
        missing++
        continue
      }
      if (size < minBytes) {
        belowLimit++
        continue
      }
      if (inQueue.has(`${r.session}|${r.main_rel}`)) {
        alreadyQueued++
        continue
      }
      // Banco primeiro; só lê o ficheiro (ffprobe) se não houver registo válido.
      const meta = await getVideoProcessMeta(r.session, r.main_rel, abs).catch(() => null)
      if (!meta) {
        probeFailed++
        continue
      }
      if (meta.shrunk) {
        alreadyShrunk++
        continue
      }
      candidates.push({
        session: r.session,
        mainRel: r.main_rel,
        sizeBytes: size,
        library: menu[r.session]!.title || String(r.session),
      })
    }
  }
  await Promise.all(Array.from({ length: 8 }, () => worker()))

  // Maiores primeiro: é onde se ganha mais espaço.
  candidates.sort((a, b) => b.sizeBytes - a.sizeBytes)
  const totalBytes = candidates.reduce((n, c) => n + c.sizeBytes, 0)

  const byLibrary: Record<string, { count: number; bytes: number }> = {}
  for (const c of candidates) {
    const e = (byLibrary[c.library] ??= { count: 0, bytes: 0 })
    e.count++
    e.bytes += c.sizeBytes
  }

  const summary = {
    minSizeMb,
    params,
    count: candidates.length,
    totalBytes,
    byLibrary,
    skipped: { alreadyShrunk, alreadyQueued, belowLimit, missing, probeFailed },
    sample: candidates.slice(0, 10).map((c) => ({
      library: c.library,
      mainRel: c.mainRel,
      sizeBytes: c.sizeBytes,
    })),
  }

  if (dryRun || !candidates.length) return { ...summary, dryRun: true, added: 0 }

  const res = await enqueueShrinkInPlaceQueueItems(
    candidates.map((c) => ({ session: c.session, mainRel: c.mainRel, params })),
  )
  return { ...summary, dryRun: false, added: res.added, skippedDuplicates: res.skippedDuplicates }
})
