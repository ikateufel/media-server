/**
 * Preenche `video_process_meta` (marcas vp_shrink / vp_edit) para todos os vídeos
 * completos conhecidos do catálogo (`main_file_meta`), lendo cada ficheiro com ffprobe.
 * Os que já estão no banco com o mesmo tamanho+data são saltados (use --force para reler).
 *
 * Uso: npm run backfill-process-meta
 *      npm run backfill-process-meta -- --force
 *      npm run backfill-process-meta -- --session=3
 */
import { existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { probeVideoShrinkMeta } from '../server/utils/videoShrinkMeta'

const CONCURRENCY = 4
const dbPath = join(process.cwd(), 'data', 'library-tags.sqlite')

async function main() {
  const argv = process.argv.slice(2)
  const force = argv.includes('--force')
  const ms = argv.map((a) => a.match(/^--session=(\d+)$/)).find(Boolean)
  const onlySession = ms ? Number(ms[1]) : null

  if (!existsSync(dbPath)) {
    console.error('Banco não encontrado:', dbPath)
    process.exit(1)
  }
  const d = new DatabaseSync(dbPath)
  d.exec('PRAGMA journal_mode = WAL')
  d.exec('PRAGMA busy_timeout = 30000')
  d.exec(`CREATE TABLE IF NOT EXISTS video_process_meta (
    session INTEGER NOT NULL,
    main_rel TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    mtime_ms INTEGER NOT NULL,
    shrunk INTEGER NOT NULL DEFAULT 0,
    shrink_speed REAL,
    edited INTEGER NOT NULL DEFAULT 0,
    edit_speed REAL,
    probed_at TEXT NOT NULL,
    PRIMARY KEY (session, main_rel)
  )`)

  const roots = new Map<number, string>()
  for (const r of d.prepare('SELECT sort_order, path FROM video_menu_items').all() as {
    sort_order: number
    path: string
  }[]) {
    roots.set(r.sort_order, resolve(r.path.trim()))
  }

  const rows = (d.prepare('SELECT session, main_rel FROM main_file_meta').all() as {
    session: number
    main_rel: string
  }[]).filter((r) => onlySession === null || r.session === onlySession)

  const cached = d.prepare(
    'SELECT size_bytes, mtime_ms FROM video_process_meta WHERE session = ? AND main_rel = ?',
  )
  const upsert = d.prepare(
    `INSERT INTO video_process_meta
       (session, main_rel, size_bytes, mtime_ms, shrunk, shrink_speed, edited, edit_speed, probed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(session, main_rel) DO UPDATE SET
       size_bytes = excluded.size_bytes, mtime_ms = excluded.mtime_ms,
       shrunk = excluded.shrunk, shrink_speed = excluded.shrink_speed,
       edited = excluded.edited, edit_speed = excluded.edit_speed,
       probed_at = excluded.probed_at`,
  )

  const stats = { total: rows.length, missing: 0, skipped: 0, probed: 0, failed: 0, shrunk: 0, edited: 0 }
  const started = Date.now()
  let next = 0

  async function worker() {
    while (next < rows.length) {
      const r = rows[next++]!
      const root = roots.get(r.session)
      if (!root) {
        stats.missing++
        continue
      }
      const abs = join(root, r.main_rel)
      let st
      try {
        st = await stat(abs)
      } catch {
        stats.missing++
        continue
      }
      const mtimeMs = Math.floor(st.mtimeMs)
      if (!force) {
        const c = cached.get(r.session, r.main_rel) as { size_bytes: number; mtime_ms: number } | undefined
        if (c && c.size_bytes === st.size && c.mtime_ms === mtimeMs) {
          stats.skipped++
          continue
        }
      }
      const meta = await probeVideoShrinkMeta(abs)
      if (!meta) {
        stats.failed++
        continue
      }
      upsert.run(
        r.session,
        r.main_rel,
        st.size,
        mtimeMs,
        meta.shrunk ? 1 : 0,
        meta.speed,
        meta.edited ? 1 : 0,
        meta.editSpeed,
        new Date().toISOString(),
      )
      stats.probed++
      if (meta.shrunk) stats.shrunk++
      if (meta.edited) stats.edited++
      const done = stats.probed + stats.skipped + stats.missing + stats.failed
      if (stats.probed % 250 === 0) {
        console.log(`  ${done}/${stats.total} · ${Math.round((Date.now() - started) / 1000)}s`)
      }
    }
  }

  console.log(`A ler marcas de ${rows.length} vídeo(s)${force ? ' (--force)' : ''}…`)
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()))
  d.close()
  console.log(
    `\nFeito em ${Math.round((Date.now() - started) / 1000)}s: ${stats.probed} lidos, ` +
      `${stats.skipped} já em cache, ${stats.missing} ficheiros inexistentes, ${stats.failed} falhas de ffprobe.`,
  )
  console.log(`Com marca: ${stats.shrunk} shrink, ${stats.edited} editados.`)
}

void main()
