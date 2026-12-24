import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPersistGate, writeJsonFileAtomic } from './atomicJsonFile'
import { PREVIEW_FRAME_MAX_SLOTS } from './previewFrameCache'

/** Ficheiro com a capa escolhida por título: `{ "<session>|<rel>": slot[] }`. */
const COVERS_FILE = () => join(process.cwd(), 'data', 'preview-covers.json')

const persistCovers = createPersistGate()

export function previewCoverKey(session: number, rel: string): string {
  const n = rel.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
  return `${Math.floor(session)}|${n}`
}

/** Máximo de frames escolhidos por título (a grelha 2×2 do catálogo mostra 4). */
export const PREVIEW_COVER_MAX = 4

function validSlot(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < PREVIEW_FRAME_MAX_SLOTS
}

/** Lê `{ "<session>|<rel>": slot[] }`; aceita o formato antigo (um número só). */
export async function readPreviewCovers(): Promise<Record<string, number[]>> {
  try {
    const raw = JSON.parse(await readFile(COVERS_FILE(), 'utf8')) as unknown
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const out: Record<string, number[]> = {}
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const list = (Array.isArray(v) ? v : [v]).filter(validSlot)
      const uniq = [...new Set(list)].slice(0, PREVIEW_COVER_MAX)
      if (uniq.length) out[k] = uniq
    }
    return out
  } catch {
    return {}
  }
}

/** `slots = []` remove a escolha (volta aos frames automáticos). */
export function setPreviewCover(
  session: number,
  rel: string,
  slots: number[],
): Promise<Record<string, number[]>> {
  return persistCovers(async () => {
    const covers = await readPreviewCovers()
    const key = previewCoverKey(session, rel)
    const clean = [...new Set(slots.filter(validSlot))].slice(0, PREVIEW_COVER_MAX)
    if (!clean.length) delete covers[key]
    else covers[key] = clean
    await writeJsonFileAtomic(COVERS_FILE(), covers)
    return covers
  })
}
