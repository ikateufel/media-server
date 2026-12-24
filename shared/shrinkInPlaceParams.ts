/** 1 = não mexe na velocidade, só recodifica. */
export type ShrinkInPlaceSpeed = 1 | 1.25 | 1.5 | 2
export type ShrinkInPlaceCodec = 'auto' | 'h264_nvenc' | 'libx264' | 'hevc_nvenc' | 'libx265'
/** fast = antigo (rápido, perde detalhe); balanced = predefinido; high = maior ficheiro. */
export type ShrinkQuality = 'fast' | 'balanced' | 'high'

export interface ShrinkInPlaceParams {
  height: number
  speed: ShrinkInPlaceSpeed
  codec: ShrinkInPlaceCodec
  prioritizeSize: boolean
  quality: ShrinkQuality
}

export const SHRINK_IN_PLACE_PARAMS_DEFAULT: ShrinkInPlaceParams = {
  height: 1080,
  speed: 1.5,
  codec: 'hevc_nvenc',
  prioritizeSize: false,
  quality: 'balanced',
}

/**
 * Sobe quando o padrão muda (ex.: H.264 → HEVC em 2026-12). Escolhas guardadas no browser
 * com versão menor voltam ao codec padrão.
 */
export const SHRINK_PARAMS_DEFAULTS_VERSION = 2

export const SHRINK_QUALITY_OPTIONS: { value: ShrinkQuality; label: string; hint: string }[] = [
  { value: 'balanced', label: 'Equilibrada (recomendada)', hint: 'CQ24, teto 120% do bitrate original — sem pixelar no movimento; vídeo 1080p fica ~80% do original, 4K→1080p ~30%' },
  { value: 'high', label: 'Alta', hint: 'CQ21, teto 150% — quase sem perda; vídeo 1080p pode ficar quase do tamanho do original' },
  { value: 'fast', label: 'Rápida (antiga)', hint: 'CQ30, teto 88% (o antigo) — menor ficheiro, pixela nas cenas com movimento' },
]

/**
 * Shrink no lugar: a saída só substitui o original se ficar até esta fração do tamanho.
 * Na rápida o teto de bitrate garante ~60%; na equilibrada/alta o teto é maior.
 */
export const SHRINK_QUALITY_MAX_KEEP_RATIO: Record<ShrinkQuality, number> = {
  fast: 0.7,
  balanced: 0.85,
  high: 0.95,
}

export function normalizeShrinkQuality(raw: unknown): ShrinkQuality {
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'fast' || s === 'balanced' || s === 'high') return s
  return SHRINK_IN_PLACE_PARAMS_DEFAULT.quality
}

export const SHRINK_IN_PLACE_SPEED_OPTIONS: ShrinkInPlaceSpeed[] = [1, 1.25, 1.5, 2]

export const SHRINK_IN_PLACE_HEIGHT_OPTIONS: number[] = [480, 720, 1080, 1440]

export const SHRINK_IN_PLACE_HEIGHT_LABELS: Record<number, string> = {
  480: '480p',
  720: '720p',
  1080: '1080p',
  1440: '1440p (2K)',
}

export const SHRINK_IN_PLACE_CODEC_OPTIONS: { value: ShrinkInPlaceCodec; label: string }[] = [
  { value: 'auto', label: 'Auto (escolhe encoder)' },
  { value: 'h264_nvenc', label: 'H.264 NVENC (NVIDIA, toca em tudo)' },
  { value: 'libx264', label: 'H.264 CPU (libx264)' },
  { value: 'hevc_nvenc', label: 'H.265 / HEVC NVENC (NVIDIA, predefinido — ~35% menor)' },
  { value: 'libx265', label: 'H.265 CPU (libx265)' },
]

function normalizeSpeed(raw: unknown): ShrinkInPlaceSpeed {
  const n = Number(raw)
  if (n === 1 || n === 1.25 || n === 1.5 || n === 2) return n
  return SHRINK_IN_PLACE_PARAMS_DEFAULT.speed
}

function normalizeCodec(raw: unknown): ShrinkInPlaceCodec {
  const s = String(raw ?? '').trim().toLowerCase()
  if (
    s === 'auto' ||
    s === 'h264_nvenc' ||
    s === 'libx264' ||
    s === 'hevc_nvenc' ||
    s === 'libx265'
  ) {
    return s
  }
  return SHRINK_IN_PLACE_PARAMS_DEFAULT.codec
}

function normalizeHeight(raw: unknown): number {
  const n = Number(raw)
  if (!Number.isFinite(n)) return SHRINK_IN_PLACE_PARAMS_DEFAULT.height
  const h = Math.floor(n)
  if (SHRINK_IN_PLACE_HEIGHT_OPTIONS.includes(h)) return h
  let best = SHRINK_IN_PLACE_HEIGHT_OPTIONS[0]!
  let bestDist = Math.abs(h - best)
  for (const opt of SHRINK_IN_PLACE_HEIGHT_OPTIONS) {
    const d = Math.abs(h - opt)
    if (d < bestDist) {
      best = opt
      bestDist = d
    }
  }
  return best
}

export function normalizeShrinkInPlaceParams(
  raw?: Partial<ShrinkInPlaceParams> | Record<string, unknown> | null,
): ShrinkInPlaceParams {
  const src = raw && typeof raw === 'object' ? raw : {}
  return {
    height: normalizeHeight((src as { height?: unknown }).height),
    speed: normalizeSpeed((src as { speed?: unknown }).speed),
    codec: normalizeCodec((src as { codec?: unknown }).codec),
    prioritizeSize: Boolean((src as { prioritizeSize?: unknown }).prioritizeSize),
    quality: normalizeShrinkQuality((src as { quality?: unknown }).quality),
  }
}
