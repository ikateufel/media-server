import { randomUUID } from 'node:crypto'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

/** Pasta temporária exclusiva de um job (.bat). O %RANDOM% do cmd repete-se entre processos simultâneos. */
export async function createJobTempDir(base: string): Promise<string> {
  const dir = join(base, `job-${randomUUID()}`)
  await mkdir(dir, { recursive: true })
  return dir
}

export async function removeJobTempDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }).catch(() => {})
}
