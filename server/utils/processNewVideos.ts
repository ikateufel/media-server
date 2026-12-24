import { existsSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { isVideoFileName } from '#shared/videoExtensions'
import { SHRINK_IN_PLACE_PARAMS_DEFAULT } from '#shared/shrinkInPlaceParams'
import { TRAILER_BAT_PARAMS_DEFAULT } from '#shared/trailerParams'
import {
  NEW_VIDEOS_SHRINK_MIN_BYTES,
  type ProcessNewVideosCandidate,
  type ProcessNewVideosPhase,
  type ProcessNewVideosPublicStatus,
  type ProcessNewVideosSkipped,
  type ProcessNewVideosSummary,
} from '#shared/processNewVideos'
import { runAutoTagsPipeline } from './autoTagsPipeline'
import { loadNewVideosPending, pendingKey, updateNewVideosPending, type NewVideoPending } from './newVideosPending'
import {
  enqueueShrinkInPlaceQueueItem,
  getShrinkInPlaceQueueState,
} from './shrinkInPlaceQueue'
import {
  enqueueTrailerReprocessQueueItem,
  getTrailerReprocessQueueState,
} from './trailerReprocessQueue'
import { getVideoMenuRowsForCli } from './videoMenu'
import { probeVideoShrinkMeta } from './videoShrinkMeta'

const SKIP_DIR_NAMES = new Set([
  'trailers',
  'preview',
  'shrinked',
  'edited',
  '.thumb_cache',
  'node_modules',
  '$recycle.bin',
  'system volume information',
])

/** Um lote grande de vídeos longos leva muitas horas. */
const QUEUE_WAIT_TIMEOUT_MS = 72 * 60 * 60_000

type RuntimeState = {
  busy: boolean
  phase: ProcessNewVideosPhase
  session: number | null
  sessionTitle: string | null
  startedAt: number | null
  endedAt: number | null
  lastError: string | null
  candidates: ProcessNewVideosCandidate[]
  skipped: ProcessNewVideosSkipped[]
  summary: ProcessNewVideosSummary | null
}

const g = globalThis as typeof globalThis & { __vpProcessNewVideos?: RuntimeState }

function runtime(): RuntimeState {
  if (!g.__vpProcessNewVideos) {
    g.__vpProcessNewVideos = {
      busy: false,
      phase: 'idle',
      session: null,
      sessionTitle: null,
      startedAt: null,
      endedAt: null,
      lastError: null,
      candidates: [],
      skipped: [],
      summary: null,
    }
  }
  return g.__vpProcessNewVideos
}

function normalizeMainRel(rel: string): string {
  return rel.replace(/\\/g, '/').replace(/^\/+/, '')
}

function shouldSkipDirName(name: string): boolean {
  if (name.startsWith('.')) return true
  if (name.toUpperCase().startsWith('._')) return true
  return SKIP_DIR_NAMES.has(name.toLowerCase())
}

function shouldSkipVideoName(name: string): boolean {
  if (name.startsWith('.')) return true
  if (name.toLowerCase().startsWith('zz_')) return true
  return !isVideoFileName(name)
}

async function scanVideosRecursive(
  rootAbs: string,
  dirAbs: string,
  out: { mainRel: string; abs: string; size: number }[],
): Promise<void> {
  let entries: Awaited<ReturnType<typeof readdir>>
  try {
    entries = await readdir(dirAbs, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const name = e.name
    const abs = join(dirAbs, name)
    if (e.isDirectory()) {
      if (shouldSkipDirName(name)) continue
      await scanVideosRecursive(rootAbs, abs, out)
      continue
    }
    if (!e.isFile() || shouldSkipVideoName(name)) continue
    try {
      const st = await stat(abs)
      if (!st.isFile()) continue
      const mainRel = normalizeMainRel(relative(rootAbs, abs))
      if (!mainRel || mainRel.startsWith('..')) continue
      out.push({ mainRel, abs, size: st.size })
    } catch {
      /* */
    }
  }
}

export function catalogTrailerRelForMain(mainRel: string): string {
  const norm = normalizeMainRel(mainRel)
  const stem = basename(norm, extname(norm))
  const parent = dirname(norm).replace(/\\/g, '/')
  if (!parent || parent === '.') return `trailers/${stem}.mp4`
  return `trailers/${parent}/${stem}.mp4`
}

export function trailerExistsForVideo(rootAbs: string, videoAbs: string, mainRel: string): boolean {
  const stem = basename(videoAbs, extname(videoAbs))
  const beside = join(dirname(videoAbs), 'trailers', `${stem}.mp4`)
  if (existsSync(beside)) return true
  const catalog = join(rootAbs, ...catalogTrailerRelForMain(mainRel).split('/'))
  if (existsSync(catalog)) return true
  const rootFlat = join(rootAbs, 'trailers', `${stem}.mp4`)
  return existsSync(rootFlat)
}

function emptySummary(): ProcessNewVideosSummary {
  return {
    scanned: 0,
    candidates: 0,
    skippedAlreadyShrunk: 0,
    trailersEnqueued: 0,
    shrinksEnqueued: 0,
    autoTagsRan: false,
    autoTagsOk: null,
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

type QueueState = {
  items: { id: string; session: number; mainRel: string; status: string; error?: string }[]
}

/** Enfileira e devolve o id do item; se o vídeo já estava na fila, devolve o id desse. */
async function enqueueOrFindId(
  session: number,
  mainRel: string,
  enqueue: () => Promise<QueueState>,
  getState: () => Promise<QueueState>,
): Promise<string> {
  let state: QueueState
  try {
    state = await enqueue()
  } catch (e: unknown) {
    if (!/já está na fila/i.test(e instanceof Error ? e.message : String(e))) throw e
    state = await getState()
  }
  const item = state.items.filter((i) => i.session === session && i.mainRel === mainRel).at(-1)
  if (!item) throw new Error(`${mainRel} não ficou na fila.`)
  return item.id
}

/** Espera pelos itens e entrega o resultado de cada um assim que acaba (null = saiu da fila sem resultado). */
async function waitForQueueItems<T>(
  getState: () => Promise<QueueState>,
  waiting: Map<string, T>,
  onResult: (target: T, result: { ok: boolean; error: string }) => Promise<void>,
): Promise<void> {
  const started = Date.now()
  while (waiting.size) {
    if (Date.now() - started > QUEUE_WAIT_TIMEOUT_MS) throw new Error('Timeout à espera da fila.')
    const byId = new Map((await getState()).items.map((i) => [i.id, i]))
    for (const [id, target] of [...waiting]) {
      const item = byId.get(id)
      if (item && (item.status === 'pending' || item.status === 'running')) continue
      waiting.delete(id)
      await onResult(target, {
        ok: item?.status === 'done',
        error: item ? (item.error ?? '') : 'saiu da fila antes de terminar',
      })
    }
    if (waiting.size) await sleep(1500)
  }
}

export function getProcessNewVideosPublicStatus(): ProcessNewVideosPublicStatus {
  const rt = runtime()
  return {
    busy: rt.busy,
    phase: rt.phase,
    session: rt.session,
    sessionTitle: rt.sessionTitle,
    startedAt: rt.startedAt,
    endedAt: rt.endedAt,
    lastError: rt.lastError,
    candidates: rt.candidates.map((c) => ({ ...c })),
    skipped: rt.skipped.map((s) => ({ ...s })),
    summary: rt.summary ? { ...rt.summary } : null,
    platform: process.platform,
    windowsOnly: true,
  }
}

/**
 * Pipeline «novos»: trailer padrão em todos → auto-tags --new-only → shrink dos que passam de 600 MB (sem backup).
 * «Novo» = sem trailer, ou começado por este botão e ainda por acabar (ver newVideosPending).
 * O shrink nunca corre antes do trailer do mesmo vídeo.
 */
export async function startProcessNewVideos(session: number): Promise<ProcessNewVideosPublicStatus> {
  const rt = runtime()
  if (rt.busy) {
    return getProcessNewVideosPublicStatus()
  }

  const menu = getVideoMenuRowsForCli()
  const sess = Math.floor(session)
  if (!Number.isFinite(sess) || sess < 0 || sess >= menu.length) {
    throw new Error(`Sessão inválida (0..${Math.max(0, menu.length - 1)}).`)
  }
  if (process.platform !== 'win32') {
    throw new Error('Pipeline «novos» só corre em Windows (trailer.bat / shrink).')
  }

  const item = menu[sess]!
  const rootAbs = resolve(item.path.trim())
  if (!existsSync(rootAbs)) {
    throw new Error(`Pasta da biblioteca inexistente: ${rootAbs}`)
  }

  rt.busy = true
  rt.phase = 'scanning'
  rt.session = sess
  rt.sessionTitle = item.title
  rt.startedAt = Date.now()
  rt.endedAt = null
  rt.lastError = null
  rt.candidates = []
  rt.skipped = []
  rt.summary = emptySummary()

  void runPipeline(sess, rootAbs, item.title).finally(() => {
    const r = runtime()
    r.busy = false
    if (r.phase !== 'failed') r.phase = 'done'
    r.endedAt = Date.now()
  })

  return getProcessNewVideosPublicStatus()
}

async function runPipeline(session: number, rootAbs: string, _sessionTitle: string): Promise<void> {
  const rt = runtime()
  const summary = emptySummary()
  const problems: string[] = []
  const publish = () => {
    rt.summary = { ...summary }
  }

  try {
    const found: { mainRel: string; abs: string; size: number }[] = []
    await scanVideosRecursive(rootAbs, rootAbs, found)
    summary.scanned = found.length

    type Work = ProcessNewVideosCandidate & { abs: string }
    const work: Work[] = []
    const skipped: ProcessNewVideosSkipped[] = []
    const pending = await loadNewVideosPending()
    const toSet: NewVideoPending[] = []
    const toRemove: string[] = []

    for (const file of found) {
      const hasTrailer = trailerExistsForVideo(rootAbs, file.abs, file.mainRel)
      const unfinished = pending.get(pendingKey(file.abs))
      if (hasTrailer && !unfinished) continue

      const label = basename(file.mainRel)
      const willTrailer = !hasTrailer || unfinished?.trailerDone === false
      const big = file.size >= NEW_VIDEOS_SHRINK_MIN_BYTES
      // Só conta a marca vp_shrink do próprio ficheiro. Se o ffprobe falhar não se arrisca o shrink.
      const meta = await probeVideoShrinkMeta(file.abs)
      if (meta?.shrunk) skipped.push({ mainRel: file.mainRel, label, reason: 'already_shrunk' })
      if (!meta) problems.push(`${label}: ffprobe não leu o vídeo`)
      const willShrink = big && meta !== null && !meta.shrunk

      if (!willTrailer && !willShrink) {
        if (meta) toRemove.push(file.abs)
        continue
      }
      // Vídeo já shrinkado também leva trailer: o trailer.bat desconta a velocidade sozinho.
      work.push({ mainRel: file.mainRel, abs: file.abs, label, size: file.size, willTrailer, willShrink })
      toSet.push({ path: file.abs, trailerDone: !willTrailer })
    }
    await updateNewVideosPending({ set: toSet, remove: toRemove })

    summary.candidates = work.length
    summary.skippedAlreadyShrunk = skipped.length
    rt.candidates = work.map(({ abs: _abs, ...c }) => c)
    rt.skipped = skipped
    publish()

    const trailerFailed = new Set<Work>()
    if (work.length) {
      rt.phase = 'trailers'
      const trailerJobs = new Map<string, Work>()
      for (const c of work.filter((w) => w.willTrailer)) {
        const id = await enqueueOrFindId(
          session,
          c.mainRel,
          () =>
            enqueueTrailerReprocessQueueItem({
              session,
              mainRel: c.mainRel,
              trailerRel: catalogTrailerRelForMain(c.mainRel),
              label: c.label,
              params: TRAILER_BAT_PARAMS_DEFAULT,
            }),
          getTrailerReprocessQueueState,
        )
        trailerJobs.set(id, c)
        summary.trailersEnqueued++
        publish()
      }
      await waitForQueueItems(getTrailerReprocessQueueState, trailerJobs, async (c, r) => {
        if (!r.ok) {
          trailerFailed.add(c)
          problems.push(`trailer ${c.label}: ${r.error.slice(0, 160) || 'falhou'}`)
        } else if (c.willShrink) {
          await updateNewVideosPending({ set: [{ path: c.abs, trailerDone: true }] })
        } else {
          await updateNewVideosPending({ remove: [c.abs] })
        }
      })
    }

    // Sempre, mesmo sem trailer/shrink a fazer: apanha vídeos que já têm trailer mas ficaram sem tags.
    rt.phase = 'auto-tags'
    summary.autoTagsRan = true
    publish()
    try {
      const result = await runAutoTagsPipeline(process.cwd(), ['--new-only', `--session=${session}`])
      summary.autoTagsOk = result.exitCode === 0
      if (result.exitCode !== 0) {
        const tail = (result.stderr || result.stdout).trim().slice(-800)
        problems.push(`auto-tags exit ${result.exitCode}${tail ? `: ${tail}` : ''}`)
      }
    } catch (e: unknown) {
      // Falha nas tags não pode travar o shrink.
      summary.autoTagsOk = false
      problems.push(`auto-tags: ${e instanceof Error ? e.message : String(e)}`)
    }
    publish()

    rt.phase = 'shrink'
    const shrinkJobs = new Map<string, Work>()
    // Sem trailer = origem provavelmente danificada: não se substitui o original (é sem backup).
    for (const c of work.filter((w) => w.willShrink && !trailerFailed.has(w))) {
      const id = await enqueueOrFindId(
        session,
        c.mainRel,
        () =>
          enqueueShrinkInPlaceQueueItem({
            session,
            mainRel: c.mainRel,
            trailerRel: catalogTrailerRelForMain(c.mainRel),
            label: c.label,
            params: SHRINK_IN_PLACE_PARAMS_DEFAULT,
            skipBackup: true,
          }),
        getShrinkInPlaceQueueState,
      )
      shrinkJobs.set(id, c)
      summary.shrinksEnqueued++
      publish()
    }
    await waitForQueueItems(getShrinkInPlaceQueueState, shrinkJobs, async (c, r) => {
      if (!r.ok) problems.push(`shrink ${c.label}: ${r.error.slice(0, 160) || 'falhou'}`)
      // «Redução insuficiente» daria o mesmo resultado outra vez; as outras falhas tentam-se no próximo clique.
      if (r.ok || /Redução insuficiente/i.test(r.error)) {
        await updateNewVideosPending({ remove: [c.abs] })
      }
    })

    rt.phase = 'done'
  } catch (e: unknown) {
    problems.unshift(e instanceof Error ? e.message : String(e))
    rt.phase = 'failed'
  }
  publish()
  if (problems.length) {
    const extra = problems.length > 8 ? ` | … e mais ${problems.length - 8}` : ''
    rt.lastError = `${problems.length} problema(s): ${problems.slice(0, 8).join(' | ')}${extra}`
  }
}
