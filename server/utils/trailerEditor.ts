import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { createError } from 'h3'
import {
  TRAILER_MAX_CLIPS,
  TRAILER_MAX_SOURCE_SEC,
  normalizeTrailerClips,
  normalizeTrailerSpeed,
  type TrailerClip,
  type TrailerCompileSnapshot,
  type TrailerEditorInfo,
} from '#shared/trailerEditor'
import { resolveEditorFile } from './editorJobs'
import { movePathsToRecycleBin } from './moveToRecycleBin'
import { appendProcessJobHistory } from './processJobHistory'
import { getVideoMenuItems } from './videoMenu'

/**
 * Editor de trailer: miniaturas da storyboard e compilação dos trechos escolhidos.
 *
 * Cada trecho vira um .mov intermédio (H.264 + PCM) codificado em paralelo e guardado em cache pelo
 * conteúdo: reordenar ou mexer num só trecho não recodifica os outros. A união copia o vídeo e codifica
 * o áudio uma única vez (juntar AAC trecho a trecho deixava falhas nas emendas).
 */

const execFileAsync = promisify(execFile)

const OUTPUT_HEIGHT = 720
const FRAME_WIDTH = 320
const FRAME_CONCURRENCY = 3
const SEGMENT_TTL_MS = 24 * 3600_000
const FRAME_TTL_MS = 14 * 24 * 3600_000
const JOB_RETENTION_MS = 30 * 60_000

function fail(statusCode: number, message: string) {
  return createError({ statusCode, statusMessage: message, message })
}

function workDir(kind: 'frames' | 'segments' | 'lists'): string {
  const base = process.env.VIDEO_BAT_TEMP?.trim() || join(process.cwd(), 'data', 'bat-work')
  return join(base, 'trailer-editor', kind)
}

function hashOf(parts: (string | number)[]): string {
  return createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 40)
}

async function pruneDir(dir: string, ttlMs: number) {
  const names = await readdir(dir).catch(() => [] as string[])
  const limit = Date.now() - ttlMs
  for (const name of names) {
    const p = join(dir, name)
    const st = await stat(p).catch(() => null)
    if (st?.isFile() && st.mtimeMs < limit) await unlink(p).catch(() => {})
  }
}

// ---------------------------------------------------------------- origem

interface SourceProbe {
  duration: number
  width: number
  height: number
  videoIndex: number
  audioIndex: number | null
  fpsNum: number
  fpsDen: number
  shrinkSpeed: number
}

export interface TrailerSource {
  session: number
  root: string
  rel: string
  path: string
  title: string
  version: string
  probe: SourceProbe
}

const probeCache = new Map<string, Promise<SourceProbe>>()

/** Taxa de saída constante: a da origem, reduzida a metade enquanto passar de ~30 fps. */
function outputFps(raw: unknown): { num: number; den: number } {
  const m = String(raw ?? '').match(/^(\d+)\/(\d+)$/)
  const num = Number(m?.[1])
  let den = Number(m?.[2])
  if (!num || !den || num / den < 5 || num / den > 480) return { num: 30, den: 1 }
  while (num / den > 30.5) den *= 2
  return { num, den }
}

async function probeSource(path: string): Promise<SourceProbe> {
  const { stdout } = await execFileAsync(
    'ffprobe',
    ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path],
    { windowsHide: true, maxBuffer: 8 << 20 },
  ).catch(() => {
    throw fail(400, 'O ffprobe não conseguiu ler este vídeo.')
  })
  const data = JSON.parse(stdout) as {
    format?: { duration?: string; tags?: Record<string, string> }
    streams?: {
      index: number
      codec_type?: string
      width?: number
      height?: number
      avg_frame_rate?: string
      disposition?: { attached_pic?: number }
    }[]
  }
  const video = data.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = data.streams?.find((s) => s.codec_type === 'audio')
  const duration = Number(data.format?.duration)
  if (!video || !Number.isFinite(duration) || duration <= 0) {
    throw fail(400, 'Vídeo sem duração ou sem faixa de imagem legível.')
  }
  const tag = Object.entries(data.format?.tags ?? {}).find(([k]) => k.toLowerCase() === 'vp_shrink_speed')
  const shrink = Number(tag?.[1])
  const fps = outputFps(video.avg_frame_rate)
  return {
    duration,
    width: video.width ?? 0,
    height: video.height ?? 0,
    videoIndex: video.index,
    audioIndex: audio ? audio.index : null,
    fpsNum: fps.num,
    fpsDen: fps.den,
    shrinkSpeed: Number.isFinite(shrink) && shrink > 1 ? shrink : 1,
  }
}

export async function resolveTrailerSource(sessionRaw: unknown, fileRaw: unknown): Promise<TrailerSource> {
  const menu = getVideoMenuItems(useRuntimeConfig())
  const session = Number(sessionRaw)
  if (!Number.isInteger(session) || session < 0 || !menu[session]) {
    throw fail(400, 'Biblioteca inválida.')
  }
  const root = resolve(menu[session]!.path.trim())
  const file = await resolveEditorFile(root, String(fileRaw ?? ''))
  const st = await stat(file.path)
  const version = hashOf([file.path.toLowerCase(), st.size, st.mtimeMs]).slice(0, 16)

  let probe = probeCache.get(version)
  if (!probe) {
    probe = probeSource(file.path)
    probeCache.set(version, probe)
    probe.catch(() => probeCache.delete(version))
    if (probeCache.size > 50) probeCache.delete(probeCache.keys().next().value!)
  }
  return {
    session,
    root,
    rel: file.rel,
    path: file.path,
    title: basename(file.rel, extname(file.rel)),
    version,
    probe: await probe,
  }
}

/** Onde gravar: por cima do trailer que já existe; senão no mesmo sítio que o trailer.bat usa. */
function trailerTarget(src: TrailerSource): { path: string; rel: string; exists: boolean } {
  const file = `${src.title}.mp4`
  const sub = dirname(src.rel).replace(/\\/g, '/')
  const inRoot = sub === '.'
  const rel = inRoot ? `trailers/${file}` : `trailers/${sub}/${file}`
  const besideMain = join(dirname(src.path), 'trailers', file)
  const underRoot = join(src.root, ...rel.split('/'))
  for (const p of [underRoot, besideMain]) {
    if (existsSync(p)) return { path: p, rel, exists: true }
  }
  return { path: besideMain, rel, exists: false }
}

export function trailerEditorInfo(src: TrailerSource): TrailerEditorInfo {
  const target = trailerTarget(src)
  const p = src.probe
  return {
    session: src.session,
    file: src.rel,
    title: src.title,
    duration: p.duration,
    width: p.width,
    height: p.height,
    hasAudio: p.audioIndex != null,
    version: src.version,
    shrinkSpeed: p.shrinkSpeed,
    defaultSpeed: Math.round(Math.max(1, 1.5 / p.shrinkSpeed) * 100) / 100,
    trailerRel: target.rel,
    trailerExists: target.exists,
  }
}

// ---------------------------------------------------------------- miniaturas

let framesRunning = 0
const frameWaiters: (() => void)[] = []

async function withFrameSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (framesRunning >= FRAME_CONCURRENCY) await new Promise<void>((r) => frameWaiters.push(r))
  else framesRunning++
  try {
    return await fn()
  } finally {
    // Passa a vaga directamente ao próximo; só a liberta se não houver ninguém à espera.
    const next = frameWaiters.shift()
    if (next) next()
    else framesRunning--
  }
}

async function extractFrame(path: string, sec: number): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    'ffmpeg',
    [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-ss', sec.toFixed(2), '-i', path,
      '-an', '-sn', '-dn', '-frames:v', '1',
      '-vf', `scale=${FRAME_WIDTH}:-2:flags=fast_bilinear,format=yuvj420p`,
      '-c:v', 'mjpeg', '-q:v', '5', '-f', 'image2pipe', '-',
    ],
    { windowsHide: true, maxBuffer: 8 << 20, encoding: 'buffer', timeout: 30_000 },
  )
  return stdout
}

/** `wanted` é reavaliado ao chegar a vez: pedidos de quem já saiu da página não gastam ffmpeg. */
export async function trailerFrame(src: TrailerSource, tRaw: unknown, wanted: () => boolean): Promise<Buffer | null> {
  const t = Number(tRaw)
  if (!Number.isFinite(t) || t < 0) throw fail(400, 'Instante inválido.')
  const sec = Math.round(Math.min(t, Math.max(0, src.probe.duration - 0.3)) * 10) / 10
  const dir = workDir('frames')
  const cached = join(dir, `${src.version}-${sec.toFixed(1)}.jpg`)
  const hit = await readFile(cached).catch(() => null)
  if (hit?.length) return hit

  return withFrameSlot(async () => {
    if (!wanted()) return null
    // Perto do fim alguns ficheiros já não têm imagem: recua um pouco.
    for (const back of [0, 1.5, 5]) {
      const buf = await extractFrame(src.path, Math.max(0, sec - back)).catch(() => null)
      if (!buf?.length) continue
      await mkdir(dir, { recursive: true })
      const tmp = `${cached}.${randomUUID()}.tmp`
      await writeFile(tmp, buf)
      await rename(tmp, cached).catch(() => unlink(tmp).catch(() => {}))
      return buf
    }
    throw fail(404, 'Sem imagem neste instante.')
  })
}

// ---------------------------------------------------------------- compilação

interface CompileJob {
  snap: TrailerCompileSnapshot
  children: Set<ChildProcess>
  cancelled: boolean
}

type Encoder = 'h264_nvenc' | 'libx264'

const jobs = new Map<string, CompileJob>()

const ENCODER_ARGS: Record<Encoder, string[]> = {
  h264_nvenc: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', '25', '-b:v', '0', '-bf', '0', '-g', '60'],
  libx264: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-bf', '0', '-g', '60'],
}

let nvencCheck: Promise<boolean> | null = null
function nvencAvailable(): Promise<boolean> {
  if (process.env.USE_NVENC === '0') return Promise.resolve(false)
  nvencCheck ??= execFileAsync(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:r=1',
      '-frames:v', '1', '-c:v', 'h264_nvenc', '-f', 'null', '-'],
    { windowsHide: true, timeout: 15_000 },
  ).then(() => true, () => false)
  return nvencCheck
}

function runFfmpeg(job: CompileJob, args: string[], onOutSec?: (sec: number) => void): Promise<void> {
  return new Promise((resolveRun, reject) => {
    if (job.cancelled) return reject(new Error('cancelado'))
    const child = spawn(
      'ffmpeg',
      ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin', '-progress', 'pipe:1', ...args],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
    )
    job.children.add(child)
    let err = ''
    child.stderr.on('data', (c: Buffer) => {
      if (err.length < 8000) err += c.toString('utf8')
    })
    child.stdout.on('data', (c: Buffer) => {
      const us = [...c.toString('utf8').matchAll(/out_time_us=(\d+)/g)].pop()?.[1]
      if (us) onOutSec?.(Number(us) / 1e6)
    })
    child.on('error', (e) => {
      job.children.delete(child)
      reject(e)
    })
    child.on('close', (code) => {
      job.children.delete(child)
      if (code === 0) resolveRun()
      else reject(new Error(err.trim().split(/\r?\n/)[0] || `ffmpeg terminou com código ${code}`))
    })
  })
}

function killChildren(job: CompileJob) {
  for (const c of job.children) c.kill()
}

interface SegmentPlan {
  clip: TrailerClip
  frames: number
  outSec: number
}

function planSegment(clip: TrailerClip, speed: number, p: SourceProbe): SegmentPlan {
  const fps = p.fpsNum / p.fpsDen
  const frames = Math.max(1, Math.round(((clip.end - clip.start) / speed) * fps))
  return { clip, frames, outSec: frames / fps }
}

/** Áudio e vídeo saem exactamente com `outSec`: sem isso o desvio acumulava a cada emenda. */
function segmentArgs(src: TrailerSource, plan: SegmentPlan, speed: number, encoder: Encoder, out: string): string[] {
  const p = src.probe
  const fps = `${p.fpsNum}/${p.fpsDen}`
  const height = Math.max(2, Math.floor(Math.min(p.height || OUTPUT_HEIGHT, OUTPUT_HEIGHT) / 2) * 2)
  let graph =
    `[0:${p.videoIndex}]setpts=PTS/${speed},fps=fps=${fps}:start_time=0,` +
    `scale=-2:${height}:flags=bicubic,setsar=1,format=yuv420p,` +
    `tpad=stop_mode=clone:stop_duration=${Math.ceil(plan.outSec)}[v]`
  if (p.audioIndex != null) {
    graph +=
      `;[0:${p.audioIndex}]aresample=48000:async=1:first_pts=0,aformat=channel_layouts=stereo,` +
      `atempo=${speed},apad,atrim=end=${plan.outSec.toFixed(6)}[a]`
  }
  return [
    '-ss', plan.clip.start.toFixed(3),
    '-t', (plan.clip.end - plan.clip.start).toFixed(3),
    '-i', src.path,
    '-filter_complex', graph,
    '-map', '[v]', '-frames:v', String(plan.frames), ...ENCODER_ARGS[encoder],
    ...(p.audioIndex != null ? ['-map', '[a]', '-c:a', 'pcm_s16le'] : []),
    '-map_metadata', '-1', '-f', 'mov', out,
  ]
}

async function encodeSegments(
  job: CompileJob,
  src: TrailerSource,
  plans: SegmentPlan[],
  speed: number,
  encoder: Encoder,
): Promise<string[]> {
  const dir = workDir('segments')
  await mkdir(dir, { recursive: true })
  const outputs = plans.map((p) =>
    join(dir, `${hashOf([src.version, p.clip.start, p.frames, speed, OUTPUT_HEIGHT, ENCODER_ARGS[encoder].join(' ')])}.mov`),
  )
  const total = plans.reduce((n, p) => n + p.outSec, 0)
  const doneSec = new Map<string, number>()
  const report = () => {
    let sum = 0
    for (const p of doneSec.values()) sum += p
    job.snap.progress = Math.min(0.95, (sum / total) * 0.95)
  }

  // O mesmo trecho pode aparecer duas vezes: codifica-se uma só.
  const todo = new Map<string, { plan: SegmentPlan; copies: number }>()
  job.snap.reusedClips = 0
  for (const [i, out] of outputs.entries()) {
    const pending = todo.get(out)
    if (pending) {
      pending.copies++
    } else if (existsSync(out)) {
      const now = new Date()
      await utimes(out, now, now).catch(() => {})
      job.snap.reusedClips++
      doneSec.set(out, (doneSec.get(out) ?? 0) + plans[i]!.outSec)
    } else {
      todo.set(out, { plan: plans[i]!, copies: 1 })
    }
  }
  report()

  const queue = [...todo.entries()]
  let finished = plans.length - queue.reduce((n, [, q]) => n + q.copies, 0)
  const setStep = () => {
    job.snap.step = `Trechos ${finished}/${plans.length}`
  }
  setStep()

  let failure: Error | null = null
  const worker = async () => {
    while (!failure && !job.cancelled) {
      const next = queue.shift()
      if (!next) return
      const [out, { plan, copies }] = next
      const tmp = `${out}.${randomUUID()}.tmp`
      try {
        await runFfmpeg(job, segmentArgs(src, plan, speed, encoder, tmp), (sec) => {
          doneSec.set(out, Math.min(sec, plan.outSec) * copies)
          report()
        })
        await rename(tmp, out)
        doneSec.set(out, plan.outSec * copies)
        finished += copies
        report()
        setStep()
      } catch (e) {
        await rm(tmp, { force: true, maxRetries: 3 }).catch(() => {})
        if (!failure) {
          failure = e instanceof Error ? e : new Error(String(e))
          killChildren(job)
        }
      }
    }
  }
  const workers = Math.max(1, Math.min(3, Math.floor(cpus().length / 4)))
  await Promise.all(Array.from({ length: workers }, worker))
  if (failure) throw failure
  if (job.cancelled) throw new Error('cancelado')
  return outputs
}

async function renameWithRetry(from: string, to: string) {
  for (let i = 0; ; i++) {
    try {
      return await rename(from, to)
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code ?? ''
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(code)) throw e
      await new Promise((r) => setTimeout(r, 250))
    }
  }
}

async function compile(job: CompileJob, src: TrailerSource, clips: TrailerClip[], speed: number) {
  const { snap } = job
  const plans = clips.map((c) => planSegment(c, speed, src.probe))
  const expectedSec = plans.reduce((n, p) => n + p.outSec, 0)

  void pruneDir(workDir('segments'), SEGMENT_TTL_MS)
  void pruneDir(workDir('frames'), FRAME_TTL_MS)

  let segments: string[]
  snap.encoder = (await nvencAvailable()) ? 'h264_nvenc' : 'libx264'
  try {
    segments = await encodeSegments(job, src, plans, speed, snap.encoder as Encoder)
  } catch (e) {
    if (job.cancelled || snap.encoder === 'libx264') throw e
    // GPU ocupada/limite de sessões: refaz tudo em CPU (misturar encoders estraga a união por cópia).
    snap.encoder = 'libx264'
    segments = await encodeSegments(job, src, plans, speed, 'libx264')
  }

  snap.step = 'A unir'
  const target = trailerTarget(src)
  await mkdir(dirname(target.path), { recursive: true })
  await mkdir(workDir('lists'), { recursive: true })
  const list = join(workDir('lists'), `${snap.id}.txt`)
  // Nome com ponto inicial: o catálogo ignora o ficheiro enquanto está a meio.
  const tmpOut = join(dirname(target.path), `.vp-trailer-${snap.id}.mp4`)
  try {
    await writeFile(
      list,
      segments.map((s) => `file '${s.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n',
    )
    await runFfmpeg(job, [
      '-f', 'concat', '-safe', '0', '-i', list,
      '-map', '0:v:0', '-c:v', 'copy',
      ...(src.probe.audioIndex != null ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '160k'] : []),
      '-movflags', '+faststart', tmpOut,
    ])
    const result = await probeSource(tmpOut)
    if (Math.abs(result.duration - expectedSec) > 1.5) {
      throw new Error(`Trailer saiu com ${result.duration.toFixed(1)}s em vez de ${expectedSec.toFixed(1)}s.`)
    }
    if (job.cancelled) throw new Error('cancelado')

    snap.step = 'A gravar'
    snap.progress = 0.98
    if (target.exists) {
      await movePathsToRecycleBin([target.path]).catch(() => {
        snap.warning = 'O trailer anterior não pôde ir para a Lixeira e foi substituído.'
      })
    }
    await renameWithRetry(tmpOut, target.path)
    snap.outputSec = result.duration
    snap.sizeBytes = (await stat(target.path)).size
  } finally {
    await rm(list, { force: true }).catch(() => {})
    await rm(tmpOut, { force: true, maxRetries: 3 }).catch(() => {})
  }
}

async function runJob(job: CompileJob, src: TrailerSource, clips: TrailerClip[], speed: number) {
  const { snap } = job
  try {
    await compile(job, src, clips, speed)
    snap.progress = 1
    snap.step = 'Pronto'
    snap.status = 'done'
  } catch (e) {
    snap.status = job.cancelled ? 'cancelled' : 'failed'
    if (!job.cancelled) snap.error = e instanceof Error ? e.message : String(e)
  }
  snap.endedAt = Date.now()
  if (snap.status === 'cancelled') return
  await appendProcessJobHistory({
    kind: 'trailer',
    status: snap.status === 'done' ? 'done' : 'failed',
    session: snap.session,
    mainRel: snap.file,
    trailerRel: snap.trailerRel,
    label: src.title,
    startedAt: snap.startedAt,
    endedAt: snap.endedAt,
    jobId: snap.id,
    ...(snap.error ? { error: snap.error } : {}),
    log: `Editor de trailer: ${clips.length} trechos a ${speed}x (${snap.encoder}, ${snap.reusedClips} reaproveitados)`,
  }).catch(() => {})
}

export function startTrailerCompile(src: TrailerSource, clipsRaw: unknown, speedRaw: unknown): TrailerCompileSnapshot {
  const speed = normalizeTrailerSpeed(speedRaw)
  if (!speed) throw fail(400, 'Velocidade inválida.')
  const clips = normalizeTrailerClips(clipsRaw, src.probe.duration)
  if (!clips.length) throw fail(400, 'Escolha pelo menos um trecho.')
  if (clips.length > TRAILER_MAX_CLIPS) throw fail(400, `Máximo de ${TRAILER_MAX_CLIPS} trechos.`)
  if (clips.reduce((n, c) => n + c.end - c.start, 0) > TRAILER_MAX_SOURCE_SEC) {
    throw fail(400, 'Trechos longos demais para um trailer (máximo 30 min).')
  }

  for (const [id, j] of jobs) {
    if (j.snap.endedAt && Date.now() - j.snap.endedAt > JOB_RETENTION_MS) jobs.delete(id)
    else if (j.snap.status === 'running' && j.snap.session === src.session && j.snap.file === src.rel) {
      throw fail(409, 'O trailer deste vídeo já está a ser gerado.')
    }
  }

  const snap: TrailerCompileSnapshot = {
    id: randomUUID(),
    status: 'running',
    session: src.session,
    file: src.rel,
    trailerRel: trailerTarget(src).rel,
    progress: 0,
    step: 'A preparar',
    clipCount: clips.length,
    reusedClips: 0,
    outputSec: 0,
    sizeBytes: 0,
    encoder: '',
    startedAt: Date.now(),
    endedAt: null,
  }
  const job: CompileJob = { snap, children: new Set(), cancelled: false }
  jobs.set(snap.id, job)
  void runJob(job, src, clips, speed)
  return { ...snap }
}

export function getTrailerCompile(id: string): TrailerCompileSnapshot | null {
  const j = jobs.get(id)
  return j ? { ...j.snap } : null
}

export function findRunningTrailerCompile(session: number, file: string): TrailerCompileSnapshot | null {
  for (const j of jobs.values()) {
    if (j.snap.status === 'running' && j.snap.session === session && j.snap.file === file) return { ...j.snap }
  }
  return null
}

export function cancelTrailerCompile(id: string): boolean {
  const j = jobs.get(id)
  if (!j || j.snap.status !== 'running') return false
  j.cancelled = true
  killChildren(j)
  return true
}
