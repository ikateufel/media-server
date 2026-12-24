import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolveCatalogRelAbsoluteCandidates } from './trailerNames'
import { resolveSafeUnderRoot } from './videoPaths'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

type DatabaseSync = import('node:sqlite').DatabaseSync

// Evitar import.meta.url: o Nitro reescreve para file:///_entry.js e o Node 24
// rejeita isso em createRequire (servidor de producao nao arranca).
const require = createRequire(join(process.cwd(), 'package.json'))
let databaseSyncCtor: typeof import('node:sqlite').DatabaseSync | null = null

function getDatabaseSyncCtor(): typeof import('node:sqlite').DatabaseSync {
  if (!databaseSyncCtor) {
    databaseSyncCtor = (require('node:sqlite') as typeof import('node:sqlite')).DatabaseSync
  }
  return databaseSyncCtor
}

let db: DatabaseSync | null = null

function dbFilePath() {
  return join(process.cwd(), 'data', 'library-tags.sqlite')
}

export function runVideoTagsTxn(d: DatabaseSync, fn: () => void) {
  d.exec('BEGIN IMMEDIATE')
  try {
    fn()
    d.exec('COMMIT')
  } catch (e) {
    try {
      d.exec('ROLLBACK')
    } catch {
      /* */
    }
    throw e
  }
}

function runInTransaction(d: DatabaseSync, fn: () => void): void {
  runVideoTagsTxn(d, fn)
}

function migrateLegacyRecentPlaybackFromJson(d: DatabaseSync): void {
  const cntRow = d.prepare('SELECT COUNT(*) AS c FROM recent_playback').get() as { c: number }
  if (cntRow.c > 0) return
  const statePath = join(process.cwd(), 'data', 'library-state.json')
  if (!existsSync(statePath)) return
  try {
    const raw = readFileSync(statePath, 'utf8')
    const j = JSON.parse(raw) as { recentPlayback?: unknown } & Record<string, unknown>
    const arr = j.recentPlayback
    if (!Array.isArray(arr) || !arr.length) return
    const rows: { session: number; trailerRel: string; touchedAt: string }[] = []
    for (const x of arr) {
      if (!x || typeof x !== 'object') continue
      const o = x as { session?: unknown; trailerRel?: unknown; touchedAt?: unknown }
      const session =
        typeof o.session === 'number' && Number.isFinite(o.session) ? Math.floor(o.session) : NaN
      const trailerRel =
        typeof o.trailerRel === 'string' ? o.trailerRel.trim().replace(/\\/g, '/') : ''
      const touchedAt = typeof o.touchedAt === 'string' ? o.touchedAt : ''
      if (!Number.isFinite(session) || session < 0) continue
      if (!trailerRel.startsWith('trailers/')) continue
      if (!touchedAt) continue
      rows.push({ session, trailerRel, touchedAt })
    }
    rows.sort((a, b) => (a.touchedAt < b.touchedAt ? 1 : a.touchedAt > b.touchedAt ? -1 : 0))
    const seen = new Set<string>()
    const capped: typeof rows = []
    for (const r of rows) {
      const k = `${r.session}:${r.trailerRel}`
      if (seen.has(k)) continue
      seen.add(k)
      capped.push(r)
      if (capped.length >= 5) break
    }
    if (!capped.length) return
    runVideoTagsTxn(d, () => {
      const ins = d.prepare(
        'INSERT INTO recent_playback (session, trailer_rel, touched_at) VALUES (?, ?, ?)',
      )
      for (const r of capped) ins.run(r.session, r.trailerRel, r.touchedAt)
    })
    delete j.recentPlayback
    writeFileSync(statePath, `${JSON.stringify(j, null, 2)}\n`, 'utf8')
  } catch {
    /* ficheiro corrompido ou bloqueado — ignorar migração */
  }
}

function ensureVideoTagsIsManualColumn(d: DatabaseSync) {
  const cols = d.prepare('PRAGMA table_info(video_tags)').all() as { name: string }[]
  if (!cols.some((c) => c.name === 'is_manual')) {
    d.exec('ALTER TABLE video_tags ADD COLUMN is_manual INTEGER NOT NULL DEFAULT 0')
  }
}

function ensureDuplicateSchema(d: DatabaseSync) {
  d.exec(`
    CREATE TABLE IF NOT EXISTS duplicate_verdicts (
      pair_key TEXT PRIMARY KEY NOT NULL,
      a_session INTEGER NOT NULL,
      a_trailer_rel TEXT NOT NULL,
      b_session INTEGER NOT NULL,
      b_trailer_rel TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS duplicate_scan (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      saved_at TEXT NOT NULL,
      scanned_videos INTEGER NOT NULL,
      candidate_pairs INTEGER NOT NULL,
      matched_pairs INTEGER NOT NULL,
      min_score REAL NOT NULL,
      min_shared_tags INTEGER NOT NULL,
      ms INTEGER NOT NULL,
      opt_min_score REAL NOT NULL,
      opt_min_shared_tags INTEGER NOT NULL,
      opt_session INTEGER,
      opt_max_groups INTEGER NOT NULL,
      groups_json TEXT NOT NULL
    );
  `)
}

function ensureVideoMenuSchema(d: DatabaseSync) {
  d.exec(`
    CREATE TABLE IF NOT EXISTS video_menu_items (
      sort_order INTEGER NOT NULL PRIMARY KEY,
      path TEXT NOT NULL,
      title TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS video_menu_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      fast_play_json TEXT NOT NULL,
      catalog_password TEXT NOT NULL DEFAULT ''
    );
  `)
}

function migrateLegacyVideoMenuFromJson(d: DatabaseSync): void {
  const cntRow = d.prepare('SELECT COUNT(*) AS c FROM video_menu_items').get() as { c: number }
  if (cntRow.c > 0) return
  const menuPath = join(process.cwd(), 'data', 'video-menu.json')
  if (!existsSync(menuPath)) return
  try {
    const raw = readFileSync(menuPath, 'utf8').trim()
    if (!raw) return
    const parsed = JSON.parse(raw) as unknown
    const rows: unknown = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && parsed !== null && 'items' in parsed
        ? (parsed as { items: unknown }).items
        : null
    if (!Array.isArray(rows) || !rows.length) return

    const items: { path: string; title: string }[] = []
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue
      const path = String((row as { path?: string }).path ?? '').trim()
      if (!path) continue
      let title = String((row as { title?: string }).title ?? '').trim()
      if (!title) title = path.replace(/[/\\]+$/, '').split(/[/\\]/).pop() || path
      items.push({ path, title })
    }
    if (!items.length) return

    let fastPlayJson = JSON.stringify({
      rate: 2,
      stepSeconds: 60,
      windowSeconds: 10,
      lastMinuteSeconds: 60,
      fullscreenOnFastPlay: true,
    })
    let catalogPassword = ''
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>
      const fp =
        obj.fastPlay ??
        (obj.settings && typeof obj.settings === 'object'
          ? (obj.settings as Record<string, unknown>).fastPlay
          : null)
      if (fp && typeof fp === 'object') {
        try {
          fastPlayJson = JSON.stringify(fp)
        } catch {
          /* keep default */
        }
      }
      if (typeof obj.catalogPassword === 'string') {
        catalogPassword = obj.catalogPassword.trim()
      }
    }

    runVideoTagsTxn(d, () => {
      const ins = d.prepare(
        'INSERT INTO video_menu_items (sort_order, path, title) VALUES (?, ?, ?)',
      )
      items.forEach((it, i) => ins.run(i, it.path, it.title))
      d.prepare(
        'INSERT OR REPLACE INTO video_menu_meta (id, fast_play_json, catalog_password) VALUES (1, ?, ?)',
      ).run(fastPlayJson, catalogPassword)
    })

    try {
      const bak = join(process.cwd(), 'data', 'video-menu.json.bak')
      writeFileSync(bak, `${raw}\n`, 'utf8')
      unlinkSync(menuPath)
    } catch {
      /* backup/remoção opcional */
    }
  } catch {
    /* JSON inválido — ignorar */
  }
}

function openDb(): DatabaseSync {
  const path = dbFilePath()
  const dir = dirname(path)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
  const DatabaseSync = getDatabaseSyncCtor()
  const d = new DatabaseSync(path)
  d.exec('PRAGMA journal_mode = WAL')
  d.exec('PRAGMA busy_timeout = 30000')
  d.exec('PRAGMA synchronous = NORMAL')
  d.exec('PRAGMA foreign_keys = ON')
  d.exec(`
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE
    );
    CREATE TABLE IF NOT EXISTS video_tags (
      session INTEGER NOT NULL,
      trailer_rel TEXT NOT NULL,
      tag_id INTEGER NOT NULL,
      is_manual INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (session, trailer_rel, tag_id),
      FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_video_tags_lookup ON video_tags(session, trailer_rel);
    CREATE TABLE IF NOT EXISTS main_file_meta (
      session INTEGER NOT NULL,
      main_rel TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      mtime_ms INTEGER NOT NULL,
      birthtime_ms INTEGER,
      PRIMARY KEY (session, main_rel)
    );
    CREATE TABLE IF NOT EXISTS video_process_meta (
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
    );
    CREATE TABLE IF NOT EXISTS recent_playback (
      session INTEGER NOT NULL,
      trailer_rel TEXT NOT NULL,
      touched_at TEXT NOT NULL,
      PRIMARY KEY (session, trailer_rel)
    );
    CREATE INDEX IF NOT EXISTS idx_recent_playback_touched ON recent_playback(touched_at);
  `)
  ensureDuplicateSchema(d)
  ensureVideoTagsIsManualColumn(d)
  ensureVideoMenuSchema(d)
  migrateLegacyRecentPlaybackFromJson(d)
  migrateLegacyVideoMenuFromJson(d)
  return d
}

export function getVideoTagsDb(): DatabaseSync {
  if (!db) db = openDb()
  else {
    ensureDuplicateSchema(db)
    ensureVideoMenuSchema(db)
  }
  return db
}

export const TAG_MAX_LEN = 80

/**
 * Tag canónica usada para marcar um vídeo como já visto até ao fim na versão "full".
 * Comparações são case-insensitive (SQLite COLLATE NOCASE), mas sensíveis a acentos —
 * por isso fixamos uma forma ASCII para evitar duplicados acidentais (`concluido` ≠ `concluído`).
 */
export const COMPLETED_TAG_NAME = 'concluido'

/**
 * Tag canónica para marcar que o utilizador viu o **trailer/preview** até ao fim.
 * Diferente de `concluido` (que se refere ao vídeo full). Não influencia a ordenação
 * nem o "trailer aleatório"; serve apenas como indicador visual no catálogo.
 */
export const TRAILER_WATCHED_TAG_NAME = 'trailer-visto'

/**
 * Tag canónica para marcar um vídeo como "memorável" — escolha manual do utilizador
 * (botão trofeu). Equivale a "já assistido" para efeitos de ordenação/aleatório
 * (vai para o fim e fica fora do random), mas é apresentado com badge dourado
 * próprio para se distinguir de `concluido`.
 *
 * Nota: o vídeo pode ter ambas as tags em simultâneo (ex.: visto e memorável).
 */
export const MEMORABLE_TAG_NAME = 'memoravel'

export function isCompletedTagName(name: string): boolean {
  return name.trim().toLowerCase() === COMPLETED_TAG_NAME
}

export function isTrailerWatchedTagName(name: string): boolean {
  return name.trim().toLowerCase() === TRAILER_WATCHED_TAG_NAME
}

export function isMemorableTagName(name: string): boolean {
  return name.trim().toLowerCase() === MEMORABLE_TAG_NAME
}

export function normalizeTagInput(raw: string): string | null {
  const t = raw.trim().replace(/\s+/g, ' ')
  if (!t || t.length > TAG_MAX_LEN) return null
  return t
}

export function getTagsForVideo(session: number, trailerRel: string): string[] {
  const d = getVideoTagsDb()
  const rows = d
    .prepare(
      `SELECT t.name
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ? AND vt.trailer_rel = ?
       ORDER BY t.name COLLATE NOCASE`,
    )
    .all(session, trailerRel) as { name: string }[]
  return rows.map((r) => r.name)
}

/** True se o vídeo já tem pelo menos uma tag na SQLite. */
export function videoHasAnyTags(session: number, trailerRel: string): boolean {
  const rel = String(trailerRel || '').replace(/\\/g, '/').trim()
  if (!rel) return false
  const d = getVideoTagsDb()
  const row = d
    .prepare(
      `SELECT 1 AS ok
       FROM video_tags
       WHERE session = ? AND trailer_rel = ?
       LIMIT 1`,
    )
    .get(Math.floor(session), rel) as { ok: number } | undefined
  return Boolean(row)
}

export type TaggedVideoRow = {
  session: number
  trailerRel: string
  tags: string[]
}

/** Todos os vídeos com tags na SQLite (base para scan de duplicados). */
export function listTaggedVideosForDuplicateScan(sessionFilter?: number | null): TaggedVideoRow[] {
  const d = getVideoTagsDb()
  const hasSession =
    typeof sessionFilter === 'number' && Number.isFinite(sessionFilter) && sessionFilter >= 0
  const rows = (
    hasSession
      ? d
          .prepare(
            `SELECT vt.session, vt.trailer_rel, t.name
             FROM video_tags vt
             JOIN tags t ON t.id = vt.tag_id
             WHERE vt.session = ?
             ORDER BY vt.session, vt.trailer_rel, t.name COLLATE NOCASE`,
          )
          .all(Math.floor(sessionFilter as number))
      : d
          .prepare(
            `SELECT vt.session, vt.trailer_rel, t.name
             FROM video_tags vt
             JOIN tags t ON t.id = vt.tag_id
             ORDER BY vt.session, vt.trailer_rel, t.name COLLATE NOCASE`,
          )
          .all()
  ) as { session: number; trailer_rel: string; name: string }[]

  const map = new Map<string, TaggedVideoRow>()
  for (const r of rows) {
    const trailerRel = String(r.trailer_rel || '').replace(/\\/g, '/').trim()
    if (!trailerRel) continue
    const session = Math.floor(Number(r.session))
    if (!Number.isFinite(session) || session < 0) continue
    const key = `${session}\0${trailerRel}`
    let row = map.get(key)
    if (!row) {
      row = { session, trailerRel, tags: [] }
      map.set(key, row)
    }
    const name = String(r.name || '').trim()
    if (name) row.tags.push(name)
  }
  return [...map.values()]
}

/** Trailer (ou candidato legado) existe na raiz da sessão. */
export function catalogTrailerExistsOnDisk(root: string, trailerRel: string): boolean {
  const rel = String(trailerRel || '').replace(/\\/g, '/').trim()
  if (!rel || !root?.trim()) return false
  for (const p of resolveCatalogRelAbsoluteCandidates(root.trim(), rel)) {
    if (existsSync(p)) return true
  }
  try {
    if (existsSync(resolveSafeUnderRoot(root.trim(), rel))) return true
  } catch {
    /* */
  }
  return false
}

/**
 * Apaga tags cujo trailer já não existe no disco (ex.: sessão apontava para pasta errada).
 * `roots` = menu na mesma ordem das sessions.
 */
export function purgeOrphanVideoTags(roots: string[]): { checked: number; purged: number } {
  const rows = listTaggedVideosForDuplicateScan()
  let purged = 0
  for (const row of rows) {
    const root = roots[row.session]
    if (!root?.trim() || !catalogTrailerExistsOnDisk(root, row.trailerRel)) {
      purgeVideoTags(row.session, row.trailerRel)
      purged++
    }
  }
  return { checked: rows.length, purged }
}

/** Filtra linhas de scan: só títulos com ficheiro de trailer na pasta da sessão. */
export function filterTaggedVideosExistingOnDisk(
  rows: TaggedVideoRow[],
  roots: string[],
): TaggedVideoRow[] {
  return rows.filter((row) => {
    const root = roots[row.session]
    return !!root?.trim() && catalogTrailerExistsOnDisk(root, row.trailerRel)
  })
}

/** Nomes de tags já usados nesta sessão (autocompletar). */
export function listTagNamesForSession(session: number): string[] {
  const d = getVideoTagsDb()
  const rows = d
    .prepare(
      `SELECT DISTINCT t.name
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ?
       ORDER BY t.name COLLATE NOCASE`,
    )
    .all(session) as { name: string }[]
  return rows.map((r) => r.name)
}

function normalizeSessionId(session: number): number {
  return Math.max(0, Math.floor(Number(session) || 0))
}

/** `trailer_rel` com a tag exacta (NOCASE) nesta sessão. */
export function listTrailerRelsWithTagExact(session: number, tagName: string): string[] {
  const name = tagName.trim()
  if (!name) return []
  const d = getVideoTagsDb()
  const rows = d
    .prepare(
      `SELECT DISTINCT vt.trailer_rel AS trailerRel
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ? AND t.name = ? COLLATE NOCASE`,
    )
    .all(normalizeSessionId(session), name) as { trailerRel: string }[]
  return rows
    .map((r) => String(r.trailerRel ?? '').replace(/\\/g, '/').trim())
    .filter((r) => r.startsWith('trailers/'))
}

/** `trailer_rel` cuja alguma tag contém o texto (para filtro local por tags). */
export function listTrailerRelsWithTagSubstring(session: number, query: string): string[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const d = getVideoTagsDb()
  const rows = d
    .prepare(
      `SELECT DISTINCT vt.trailer_rel AS trailerRel
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ? AND lower(t.name) LIKE ?`,
    )
    .all(normalizeSessionId(session), `%${q.replace(/[%_]/g, '')}%`) as { trailerRel: string }[]
  return rows
    .map((r) => String(r.trailerRel ?? '').replace(/\\/g, '/').trim())
    .filter((r) => r.startsWith('trailers/'))
}

/**
 * Títulos com `concluido` ou `memoravel` (classe "vistos" do catálogo).
 */
export function listTrailerRelsWatchedClass(session: number): string[] {
  const d = getVideoTagsDb()
  const rows = d
    .prepare(
      `SELECT DISTINCT vt.trailer_rel AS trailerRel
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ?
         AND (t.name = ? COLLATE NOCASE OR t.name = ? COLLATE NOCASE)`,
    )
    .all(normalizeSessionId(session), COMPLETED_TAG_NAME, MEMORABLE_TAG_NAME) as {
    trailerRel: string
  }[]
  return rows
    .map((r) => String(r.trailerRel ?? '').replace(/\\/g, '/').trim())
    .filter((r) => r.startsWith('trailers/'))
}

export function countWatchedClassForSession(session: number): number {
  const d = getVideoTagsDb()
  const row = d
    .prepare(
      `SELECT COUNT(DISTINCT vt.trailer_rel) AS c
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ?
         AND (t.name = ? COLLATE NOCASE OR t.name = ? COLLATE NOCASE)`,
    )
    .get(normalizeSessionId(session), COMPLETED_TAG_NAME, MEMORABLE_TAG_NAME) as { c: number }
  return Math.max(0, Math.floor(Number(row?.c) || 0))
}

/** Top tags por quantidade de títulos na sessão (para menu da pasta). */
export function listTopTagNamesForSession(session: number, limit = 5): string[] {
  const n = Number.isFinite(limit) ? Math.max(1, Math.min(20, Math.floor(limit))) : 5
  const d = getVideoTagsDb()
  const rows = d
    .prepare(
      `SELECT t.name, COUNT(*) AS qty
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ?
       GROUP BY t.id, t.name
       ORDER BY qty DESC, t.name COLLATE NOCASE
       LIMIT ?`,
    )
    .all(session, n) as { name: string; qty: number }[]
  return rows.map((r) => r.name)
}

export type TagCountRow = { name: string; count: number }

/** Contagem global de tags (todas as sessões) — ecrã Busca. */
export function listTagCountsGlobal(): TagCountRow[] {
  const d = getVideoTagsDb()
  const rows = d
    .prepare(
      `SELECT t.name AS name, COUNT(*) AS count
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       GROUP BY t.id, t.name
       ORDER BY count DESC, t.name COLLATE NOCASE`,
    )
    .all() as { name: string; count: number }[]
  return rows.map((r) => ({
    name: String(r.name ?? '').trim(),
    count: Math.max(0, Math.floor(Number(r.count) || 0)),
  })).filter((r) => r.name)
}

export function getTagsMapForSession(session: number, trailerRels: string[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  if (!trailerRels.length) return out
  const d = getVideoTagsDb()
  const placeholders = trailerRels.map(() => '?').join(', ')
  const rows = d
    .prepare(
      `SELECT vt.trailer_rel, t.name
       FROM video_tags vt
       JOIN tags t ON t.id = vt.tag_id
       WHERE vt.session = ? AND vt.trailer_rel IN (${placeholders})
       ORDER BY t.name COLLATE NOCASE`,
    )
    .all(session, ...trailerRels) as { trailer_rel: string; name: string }[]
  for (const r of rows) {
    const arr = out.get(r.trailer_rel) ?? []
    arr.push(r.name)
    out.set(r.trailer_rel, arr)
  }
  return out
}

export function addTagToVideo(
  session: number,
  trailerRel: string,
  rawName: string,
  isManual = false,
): string[] {
  return addTagsToVideo(session, trailerRel, [rawName], isManual)
}

/** Insere várias tags numa única transacção (import auto-tags / bulk). */
export function addTagsToVideo(
  session: number,
  trailerRel: string,
  rawNames: string[],
  isManual = false,
): string[] {
  const rel = trailerRel.replace(/\\/g, '/').trim()
  const names = [
    ...new Set(
      rawNames
        .map((n) => normalizeTagInput(n))
        .filter((n): n is string => !!n),
    ),
  ]
  if (!names.length) return getTagsForVideo(session, rel)

  const manualFlag = isManual ? 1 : 0
  const d = getVideoTagsDb()
  runInTransaction(d, () => {
    const insTag = d.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)')
    const selId = d.prepare('SELECT id FROM tags WHERE name = ? COLLATE NOCASE')
    const link = d.prepare(
      `INSERT INTO video_tags (session, trailer_rel, tag_id, is_manual)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(session, trailer_rel, tag_id) DO UPDATE SET
         is_manual = MAX(video_tags.is_manual, excluded.is_manual)`,
    )
    for (const name of names) {
      insTag.run(name)
      const row = selId.get(name) as { id: number } | undefined
      if (!row) continue
      link.run(session, rel, row.id, manualFlag)
    }
  })

  return getTagsForVideo(session, rel)
}

/** Marca o vídeo como concluído (tag manual `concluido`). Devolve a lista de tags resultante. */
export function markTrailerCompleted(session: number, trailerRel: string): string[] {
  return addTagToVideo(session, trailerRel, COMPLETED_TAG_NAME, true)
}

/** Remove a marca de concluído (apaga a tag `concluido`). Devolve a lista de tags resultante. */
export function unmarkTrailerCompleted(session: number, trailerRel: string): string[] {
  return removeTagFromVideo(session, trailerRel, COMPLETED_TAG_NAME)
}

export function isTrailerCompleted(session: number, trailerRel: string): boolean {
  return getTagsForVideo(session, trailerRel).some(isCompletedTagName)
}

/** Marca que o trailer (preview) foi visto até ao fim (tag manual `trailer-visto`). */
export function markTrailerWatched(session: number, trailerRel: string): string[] {
  return addTagToVideo(session, trailerRel, TRAILER_WATCHED_TAG_NAME, true)
}

/** Remove a marca de trailer-visto. */
export function unmarkTrailerWatched(session: number, trailerRel: string): string[] {
  return removeTagFromVideo(session, trailerRel, TRAILER_WATCHED_TAG_NAME)
}

export function isTrailerWatched(session: number, trailerRel: string): boolean {
  return getTagsForVideo(session, trailerRel).some(isTrailerWatchedTagName)
}

/** Marca o vídeo como memorável (tag manual `memoravel`). Devolve a lista de tags resultante. */
export function markTrailerMemorable(session: number, trailerRel: string): string[] {
  return addTagToVideo(session, trailerRel, MEMORABLE_TAG_NAME, true)
}

/** Remove a marca de memorável (apaga a tag `memoravel`). Devolve a lista de tags resultante. */
export function unmarkTrailerMemorable(session: number, trailerRel: string): string[] {
  return removeTagFromVideo(session, trailerRel, MEMORABLE_TAG_NAME)
}

export function isTrailerMemorable(session: number, trailerRel: string): boolean {
  return getTagsForVideo(session, trailerRel).some(isMemorableTagName)
}

export function removeTagFromVideo(session: number, trailerRel: string, rawName: string): string[] {
  const name = normalizeTagInput(rawName)
  if (!name) return getTagsForVideo(session, trailerRel)

  const d = getVideoTagsDb()
  runInTransaction(d, () => {
    const row = d.prepare('SELECT id FROM tags WHERE name = ?').get(name) as { id: number } | undefined
    if (!row) return
    d.prepare('DELETE FROM video_tags WHERE session = ? AND trailer_rel = ? AND tag_id = ?').run(
      session,
      trailerRel,
      row.id,
    )
    const still = d
      .prepare('SELECT 1 AS ok FROM video_tags WHERE tag_id = ? LIMIT 1')
      .get(row.id) as { ok: number } | undefined
    if (!still) d.prepare('DELETE FROM tags WHERE id = ?').run(row.id)
  })

  return getTagsForVideo(session, trailerRel)
}

export interface MainFileMetaRow {
  size_bytes: number
  mtime_ms: number
  birthtime_ms: number | null
}

export function getMainMetaMap(session: number, mainRels: string[]): Map<string, MainFileMetaRow> {
  const out = new Map<string, MainFileMetaRow>()
  if (!mainRels.length) return out
  const d = getVideoTagsDb()
  const placeholders = mainRels.map(() => '?').join(', ')
  const rows = d
    .prepare(
      `SELECT main_rel, size_bytes, mtime_ms, birthtime_ms
       FROM main_file_meta
       WHERE session = ? AND main_rel IN (${placeholders})`,
    )
    .all(session, ...mainRels) as {
      main_rel: string
      size_bytes: number
      mtime_ms: number
      birthtime_ms: number | null
    }[]
  for (const r of rows) {
    out.set(r.main_rel, {
      size_bytes: r.size_bytes,
      mtime_ms: r.mtime_ms,
      birthtime_ms: r.birthtime_ms,
    })
  }
  return out
}

/** Marcas de processamento lidas do ficheiro (vp_shrink / vp_edit), válidas para este tamanho+mtime. */
export interface VideoProcessMetaRow {
  sizeBytes: number
  mtimeMs: number
  shrunk: boolean
  shrinkSpeed: number | null
  edited: boolean
  editSpeed: number | null
}

export function getVideoProcessMetaRow(session: number, mainRel: string): VideoProcessMetaRow | null {
  const r = getVideoTagsDb()
    .prepare(
      `SELECT size_bytes, mtime_ms, shrunk, shrink_speed, edited, edit_speed
       FROM video_process_meta WHERE session = ? AND main_rel = ?`,
    )
    .get(session, mainRel) as
    | { size_bytes: number; mtime_ms: number; shrunk: number; shrink_speed: number | null; edited: number; edit_speed: number | null }
    | undefined
  if (!r) return null
  return {
    sizeBytes: r.size_bytes,
    mtimeMs: r.mtime_ms,
    shrunk: r.shrunk === 1,
    shrinkSpeed: r.shrink_speed,
    edited: r.edited === 1,
    editSpeed: r.edit_speed,
  }
}

/** Vários títulos de uma vez (só o que está no banco; sem ler ficheiros). */
export function getVideoProcessMetaMap(session: number, mainRels: string[]): Map<string, VideoProcessMetaRow> {
  const out = new Map<string, VideoProcessMetaRow>()
  if (!mainRels.length) return out
  const placeholders = mainRels.map(() => '?').join(', ')
  const rows = getVideoTagsDb()
    .prepare(
      `SELECT main_rel, size_bytes, mtime_ms, shrunk, shrink_speed, edited, edit_speed
       FROM video_process_meta WHERE session = ? AND main_rel IN (${placeholders})`,
    )
    .all(session, ...mainRels) as {
    main_rel: string
    size_bytes: number
    mtime_ms: number
    shrunk: number
    shrink_speed: number | null
    edited: number
    edit_speed: number | null
  }[]
  for (const r of rows) {
    out.set(r.main_rel, {
      sizeBytes: r.size_bytes,
      mtimeMs: r.mtime_ms,
      shrunk: r.shrunk === 1,
      shrinkSpeed: r.shrink_speed,
      edited: r.edited === 1,
      editSpeed: r.edit_speed,
    })
  }
  return out
}

export function upsertVideoProcessMeta(session: number, mainRel: string, row: VideoProcessMetaRow): void {
  getVideoTagsDb()
    .prepare(
      `INSERT INTO video_process_meta
         (session, main_rel, size_bytes, mtime_ms, shrunk, shrink_speed, edited, edit_speed, probed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session, main_rel) DO UPDATE SET
         size_bytes = excluded.size_bytes,
         mtime_ms = excluded.mtime_ms,
         shrunk = excluded.shrunk,
         shrink_speed = excluded.shrink_speed,
         edited = excluded.edited,
         edit_speed = excluded.edit_speed,
         probed_at = excluded.probed_at`,
    )
    .run(
      session,
      mainRel,
      row.sizeBytes,
      Math.floor(row.mtimeMs),
      row.shrunk ? 1 : 0,
      row.shrinkSpeed,
      row.edited ? 1 : 0,
      row.editSpeed,
      new Date().toISOString(),
    )
}

export function upsertMainFileMeta(
  session: number,
  mainRel: string,
  sizeBytes: number,
  mtimeMs: number,
  birthtimeMs: number | null,
): void {
  const d = getVideoTagsDb()
  d.prepare(
    `INSERT INTO main_file_meta (session, main_rel, size_bytes, mtime_ms, birthtime_ms)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(session, main_rel) DO UPDATE SET
       size_bytes = excluded.size_bytes,
       mtime_ms = excluded.mtime_ms,
       birthtime_ms = excluded.birthtime_ms`,
  ).run(session, mainRel, sizeBytes, mtimeMs, birthtimeMs)
}

export function transferTitleBetweenSessions(
  fromSession: number,
  toSession: number,
  trailerRel: string,
  mainRel: string,
): void {
  const d = getVideoTagsDb()
  runInTransaction(d, () => {
    d.prepare('UPDATE video_tags SET session = ? WHERE session = ? AND trailer_rel = ?').run(
      toSession,
      fromSession,
      trailerRel,
    )
    d.prepare('UPDATE main_file_meta SET session = ? WHERE session = ? AND main_rel = ?').run(
      toSession,
      fromSession,
      mainRel,
    )
    d.prepare('UPDATE OR REPLACE video_process_meta SET session = ? WHERE session = ? AND main_rel = ?').run(
      toSession,
      fromSession,
      mainRel,
    )
  })
}

export function purgeVideoTags(session: number, trailerRel: string): void {
  const d = getVideoTagsDb()
  runInTransaction(d, () => {
    const tagIds = d
      .prepare('SELECT tag_id FROM video_tags WHERE session = ? AND trailer_rel = ?')
      .all(session, trailerRel) as { tag_id: number }[]
    d.prepare('DELETE FROM video_tags WHERE session = ? AND trailer_rel = ?').run(session, trailerRel)
    for (const { tag_id } of tagIds) {
      const still = d
        .prepare('SELECT 1 AS ok FROM video_tags WHERE tag_id = ? LIMIT 1')
        .get(tag_id) as { ok: number } | undefined
      if (!still) d.prepare('DELETE FROM tags WHERE id = ?').run(tag_id)
    }
  })
}
