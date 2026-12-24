import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createPersistGate, writeJsonFileAtomic } from './atomicJsonFile'

/**
 * Vídeos que o botão «Novos» começou e ainda não terminou. Sem isto, ter trailer bastava para o vídeo
 * deixar de ser «novo»: um shrink falhado ou interrompido nunca mais era tentado.
 */
export interface NewVideoPending {
  path: string
  trailerDone: boolean
}

const PENDING_FILE = () => join(process.cwd(), 'data', 'new-videos-pending.json')
const runExclusive = createPersistGate()

export function pendingKey(absPath: string): string {
  return resolve(absPath).replace(/\\/g, '/').toLowerCase()
}

async function readMap(): Promise<Map<string, NewVideoPending>> {
  const map = new Map<string, NewVideoPending>()
  let raw: string
  try {
    raw = await readFile(PENDING_FILE(), 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return map
    throw e
  }
  const items = (JSON.parse(raw) as { items?: unknown }).items
  for (const it of Array.isArray(items) ? items : []) {
    const path = typeof it?.path === 'string' ? it.path.trim() : ''
    if (path) map.set(pendingKey(path), { path, trailerDone: it.trailerDone === true })
  }
  return map
}

export function loadNewVideosPending(): Promise<Map<string, NewVideoPending>> {
  return runExclusive(readMap)
}

export function updateNewVideosPending(change: {
  set?: NewVideoPending[]
  remove?: string[]
}): Promise<void> {
  return runExclusive(async () => {
    const map = await readMap()
    for (const it of change.set ?? []) map.set(pendingKey(it.path), it)
    for (const path of change.remove ?? []) map.delete(pendingKey(path))
    await writeJsonFileAtomic(PENDING_FILE(), { items: [...map.values()] })
  })
}
