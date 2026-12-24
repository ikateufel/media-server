export interface TrailerClip {
  start: number
  end: number
}

export interface TrailerEditorInfo {
  session: number
  file: string
  title: string
  duration: number
  width: number
  height: number
  hasAudio: boolean
  /** Muda quando o ficheiro muda — entra nas URLs das miniaturas. */
  version: string
  /** Velocidade já aplicada pelo shrink (tag vp_shrink_speed). */
  shrinkSpeed: number
  /** Velocidade sugerida: 1,5× descontando o shrink. */
  defaultSpeed: number
  /** Rel no formato do catálogo (`trailers/…`). */
  trailerRel: string
  trailerExists: boolean
}

export type TrailerCompileStatus = 'running' | 'done' | 'failed' | 'cancelled'

export interface TrailerCompileSnapshot {
  id: string
  status: TrailerCompileStatus
  session: number
  file: string
  trailerRel: string
  /** 0..1 */
  progress: number
  step: string
  clipCount: number
  reusedClips: number
  outputSec: number
  sizeBytes: number
  encoder: string
  warning?: string
  error?: string
  startedAt: number
  endedAt: number | null
}

export const TRAILER_MAX_CLIPS = 100
export const TRAILER_MIN_CLIP_SEC = 0.5
export const TRAILER_MAX_SOURCE_SEC = 30 * 60
/** Mesma duração alvo do trailer.bat (TRAILER_MAX_OUT_SEC). */
export const TRAILER_TARGET_SEC = 90

/** Limpa os trechos preservando a ORDEM recebida (é a ordem do trailer). */
export function normalizeTrailerClips(raw: unknown, duration: number): TrailerClip[] {
  if (!Array.isArray(raw)) return []
  const out: TrailerClip[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const s = Number((item as TrailerClip).start)
    const e = Number((item as TrailerClip).end)
    if (!Number.isFinite(s) || !Number.isFinite(e)) continue
    const start = Math.round(Math.max(0, s) * 1000) / 1000
    const end = Math.round(Math.min(duration, e) * 1000) / 1000
    if (end - start < TRAILER_MIN_CLIP_SEC - 0.001) continue
    out.push({ start, end })
  }
  return out
}

export function normalizeTrailerSpeed(raw: unknown): number | null {
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0.5 || n > 4) return null
  return Math.round(n * 1000) / 1000
}
