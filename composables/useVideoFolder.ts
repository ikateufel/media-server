import { shallowRef } from 'vue'
/** Velocidades comuns de reprodução */
export const PLAYBACK_RATES = [0.25, 0.5, 0.75, 0.8, 1, 1.25, 1.5, 1.75, 2] as const

/**
 * Índice reservado no menu de bibliotecas: aba «Favoritos» (`GET /api/sessions`).
 * Não corresponde a uma entrada em `VIDEO_ROOT`; o catálogo vem de `GET /api/trailers/recent`.
 */
export const RECENTS_SESSION_ID = -1
/** Índice reservado: aba «Surpresa» — 5 aleatórios não vistos por pasta. */
export const SURPRESA_SESSION_ID = -3
/** Índice reservado: aba «Últimos vistos» — últimos trailers reproduzidos (mesmo que pouco). */
export const LAST_VIEWED_SESSION_ID = -4
/** Quantos títulos cabem na lista «Últimos vistos». */
export const LAST_VIEWED_LIMIT = 50
/** Índice reservado no menu de bibliotecas: aba «Busca» (resultados globais em todas as pastas). */
export const SEARCH_SESSION_ID = -2

/**
 * Tag canónica que marca um vídeo como concluído (visto até ao fim na versão full).
 * Estes vídeos são empurrados para o fim da grelha e excluídos do botão "aleatório".
 * Mantida em sincronia com `server/utils/videoTagsDb.ts → COMPLETED_TAG_NAME`.
 */
export const COMPLETED_TAG_NAME = 'concluido'

/**
 * Tag canónica que marca o trailer (preview clip) como visto até ao fim.
 * NÃO afeta a ordenação nem o "trailer aleatório" — serve só como indicador visual.
 * Mantida em sincronia com `server/utils/videoTagsDb.ts → TRAILER_WATCHED_TAG_NAME`.
 */
export const TRAILER_WATCHED_TAG_NAME = 'trailer-visto'

/**
 * Tag canónica para marcar um vídeo como "memorável" (botão trofeu).
 * Empurra para o fim da grelha **e** exclui do "trailer aleatório", igual ao `concluido`,
 * mas é apresentado com badge dourado próprio para distinguir a marca manual.
 * Mantida em sincronia com `server/utils/videoTagsDb.ts → MEMORABLE_TAG_NAME`.
 */
export const MEMORABLE_TAG_NAME = 'memoravel'

export function isCompletedTag(name: string): boolean {
  return name.trim().toLowerCase() === COMPLETED_TAG_NAME
}

export function isTrailerWatchedTag(name: string): boolean {
  return name.trim().toLowerCase() === TRAILER_WATCHED_TAG_NAME
}

export function isMemorableTag(name: string): boolean {
  return name.trim().toLowerCase() === MEMORABLE_TAG_NAME
}

export function isEntryCompleted(entry: { tags?: string[] }): boolean {
  const tags = entry.tags
  if (!tags || !tags.length) return false
  for (const t of tags) {
    if (isCompletedTag(t)) return true
  }
  return false
}

export function isEntryTrailerWatched(entry: { tags?: string[] }): boolean {
  const tags = entry.tags
  if (!tags || !tags.length) return false
  for (const t of tags) {
    if (isTrailerWatchedTag(t)) return true
  }
  return false
}

export function isEntryMemorable(entry: { tags?: string[] }): boolean {
  const tags = entry.tags
  if (!tags || !tags.length) return false
  for (const t of tags) {
    if (isMemorableTag(t)) return true
  }
  return false
}

/** Considerado "já visto" para sort/random: concluído OU memorável. */
export function isEntryWatchedClass(entry: { tags?: string[] }): boolean {
  return isEntryCompleted(entry) || isEntryMemorable(entry)
}

export interface TrailerListEntry {
  trailerRel: string
  /**
   * Fonte de miniaturas (`preview-frame`) e, se for `preview/…`, slideshow legado.
   * Na prática aponta para `trailers/…` quando só há trailer.
   */
  previewRel: string | null
  mainRel: string
  mainFilename: string
  label: string
  trailerSizeBytes: number
  hasMain: boolean
  /** Tamanho do vídeo completo na raiz (ficheiro `mainFilename`); 0 se não existir. */
  mainSizeBytes: number
  /** Epoch ms para ordenar por data: birthtime do main quando fiável, senão mtime. */
  mainSortTimeMs: number
  /** Epoch ms em que o título entrou em Destaques (`recent_playback.touched_at`); só na sessão Destaques. */
  highlightedAtMs?: number
  /** Definido no servidor (`data/library-state.json`). */
  isFavorite?: boolean
  /** Epoch ms em que o utilizador marcou favorito (`library-state.json → favoriteAt`). */
  favoritedAtMs?: number
  /** Tags SQLite (`data/library-tags.sqlite`), por sessão + `trailerRel`. */
  tags?: string[]
  /**
   * Só quando o trailer está em `trailers/<pasta>/ficheiro`: tag derivada das duas primeiras
   * palavras do nome da pasta (juntas); também é fundida em `tags` ao servir o catálogo.
   */
  folderPairTag?: string
  /**
   * Segundos vistos da versão completa (resume / progresso parcial) — `null` se nunca foi tocada.
   * Vem de `data/library-state.json → fullProgress`. Usado para mostrar o badge de "parcial".
   */
  watchedSeconds?: number | null
  /** Índice real em `VIDEO_ROOT` quando o item aparece só em vistas agregadas (Favoritos). */
  librarySession?: number
  /**
   * Marcas vp_shrink / vp_edit do vídeo completo (cache `video_process_meta`).
   * Só vem quando o vídeo foi encolhido ou editado.
   */
  processMeta?: CatalogProcessMeta
}

export interface CatalogProcessMeta {
  shrunk: boolean
  shrinkSpeed: number | null
  edited: boolean
  editSpeed: number | null
}

/** Limiar em segundos para considerar que o vídeo foi "visto parcialmente". */
export const PARTIAL_WATCHED_THRESHOLD_SECONDS = 60

export function isEntryPartiallyWatched(entry: TrailerListEntry): boolean {
  if (isEntryCompleted(entry)) return false
  if (isEntryMemorable(entry)) return false
  const s = entry.watchedSeconds
  return typeof s === 'number' && Number.isFinite(s) && s >= PARTIAL_WATCHED_THRESHOLD_SECONDS
}

export function apiVideoUrl(rel: string, session: number) {
  const s = Number.isFinite(session) && session >= 0 ? Math.floor(session) : 0
  const v = replacedTrailerVersion(rel, s)
  return `/api/video?rel=${encodeURIComponent(rel)}&session=${s}${v ? `&v=${v}` : ''}`
}

const REPLACED_TRAILERS_KEY = 'vp-replaced-trailers'
/** As miniaturas ficam 7 dias em cache no browser; depois disso a marca já não faz falta. */
const REPLACED_TRAILERS_TTL_MS = 8 * 24 * 3600_000

function readReplacedTrailers(): Record<string, number> {
  if (typeof localStorage === 'undefined') return {}
  try {
    const raw = JSON.parse(localStorage.getItem(REPLACED_TRAILERS_KEY) ?? '{}') as Record<string, number>
    const limit = Date.now() - REPLACED_TRAILERS_TTL_MS
    return Object.fromEntries(Object.entries(raw ?? {}).filter(([, at]) => at > limit))
  } catch {
    return {}
  }
}

/** Trailer regravado no mesmo caminho: muda o URL para não tocar a versão antiga em cache. */
export function markTrailerReplaced(rel: string, session: number) {
  const next = { ...readReplacedTrailers(), [`${session}|${rel}`]: Date.now() }
  replacedTrailers.value = next
  try {
    localStorage.setItem(REPLACED_TRAILERS_KEY, JSON.stringify(next))
  } catch {
    /* sem armazenamento vale só até recarregar a página */
  }
}

/** Reactivo: capas e cartões à vista trocam para o trailer novo sem recarregar a página. */
const replacedTrailers = shallowRef<Record<string, number> | null>(null)
function replacedTrailerVersion(rel: string, session: number): number | undefined {
  if (typeof window === 'undefined') return undefined
  replacedTrailers.value ??= readReplacedTrailers()
  return replacedTrailers.value[`${session}|${rel}`]
}

/** Lê `rel` e `session` de um URL criado por {@link apiVideoUrl} (path relativo ou absoluto). */
export function parseApiVideoUrl(href: string): { rel: string; session: number } | null {
  if (!href || typeof href !== 'string') return null
  try {
    const u = new URL(href, 'http://video-player.local')
    const pathOnly = u.pathname.replace(/\/+$/, '') || '/'
    if (!pathOnly.endsWith('/api/video')) return null
    const rel = u.searchParams.get('rel')
    if (!rel) return null
    const sRaw = u.searchParams.get('session')
    const session =
      sRaw != null && String(sRaw).length > 0 && Number.isFinite(Number(sRaw)) ? Math.floor(Number(sRaw)) : 0
    return { rel, session }
  } catch {
    return null
  }
}

/** Número de slots de JPEG estático por título (API `preview-frame`; grelha usa 0..3, diálogo usa todos). */
export const CATALOG_PREVIEW_FRAME_SLOTS = 12

/**
 * Ordem cronológica dos slots no diálogo de capa. Tem de acompanhar `PREVIEW_FRAME_SLOT_FRACS`
 * em `server/utils/previewFrameCache.ts` (ordenado pela fracção da duração).
 */
export const CATALOG_PREVIEW_FRAME_ORDER = [4, 5, 0, 6, 7, 1, 8, 2, 9, 3, 10, 11] as const

/** Slideshow em `preview/` (geração descontinuada); não usar para o palco — só miniatura inline legada. */
export function isDedicatedPreviewVideoRel(rel: string | null | undefined): boolean {
  if (!rel) return false
  return rel.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase().startsWith('preview/')
}

export function catalogPreviewFrameUrl(previewRel: string, session: number, slot: number): string {
  const sess = Number.isFinite(session) && session >= 0 ? Math.floor(session) : 0
  const s = ((slot % CATALOG_PREVIEW_FRAME_SLOTS) + CATALOG_PREVIEW_FRAME_SLOTS) % CATALOG_PREVIEW_FRAME_SLOTS
  const q = new URLSearchParams()
  q.set('session', String(sess))
  q.set('rel', previewRel)
  q.set('slot', String(s))
  const v = replacedTrailerVersion(previewRel, sess)
  if (v) q.set('v', String(v))
  return `/api/library/preview-frame?${q.toString()}`
}
