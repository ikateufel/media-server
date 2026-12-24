import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

export interface VideoShrinkMeta {
  /** O ficheiro traz a marca de shrink (vp_shrink / vp_shrink_speed) escrita pelo shrink_video.bat. */
  shrunk: boolean
  /** Velocidade aplicada no shrink (ex.: 1.5); null se não marcado ou valor ilegível. */
  speed: number | null
  /** O ficheiro traz a marca do editor (vp_edit) escrita pelo edit_video.bat. */
  edited: boolean
  /** Velocidade aplicada no editor; null se não marcado. */
  editSpeed: number | null
}

function resolveFfprobe(): string {
  const candidates: string[] = []
  if (process.env.FFMPEG_DIR) candidates.push(join(process.env.FFMPEG_DIR, 'ffprobe.exe'))
  candidates.push('C:\\ffmpeg\\bin\\ffprobe.exe')
  for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']]) {
    if (base) candidates.push(join(base, 'ffmpeg', 'bin', 'ffprobe.exe'))
  }
  return candidates.find((c) => existsSync(c)) ?? 'ffprobe'
}

/**
 * Lê as tags do contentor (`vp_shrink`, `vp_shrink_speed`).
 * Devolve `null` se o ffprobe falhar — quem chama decide (não assumir «não shrinkado»).
 */
export async function probeVideoShrinkMeta(absPath: string): Promise<VideoShrinkMeta | null> {
  try {
    const { stdout } = await execFileAsync(
      resolveFfprobe(),
      ['-v', 'error', '-print_format', 'json', '-show_entries', 'format_tags', absPath],
      { windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
    )
    const tags = (JSON.parse(stdout || '{}') as { format?: { tags?: Record<string, unknown> } }).format?.tags ?? {}
    const lower: Record<string, string> = {}
    for (const [k, v] of Object.entries(tags)) lower[k.toLowerCase()] = String(v ?? '').trim()
    const speedNum = Number(lower.vp_shrink_speed)
    const flag = (lower.vp_shrink ?? '').toLowerCase()
    const shrunk =
      Boolean(lower.vp_shrink_speed) || flag === '1' || flag === 'true' || flag === 'yes'
    const editSpeedNum = Number(lower.vp_edit_speed)
    const editFlag = (lower.vp_edit ?? '').toLowerCase()
    return {
      shrunk,
      speed: Number.isFinite(speedNum) && speedNum > 0 ? speedNum : null,
      edited: editFlag === '1' || editFlag === 'true' || Boolean(lower.vp_edit_speed),
      editSpeed: Number.isFinite(editSpeedNum) && editSpeedNum > 0 ? editSpeedNum : null,
    }
  } catch {
    return null
  }
}

