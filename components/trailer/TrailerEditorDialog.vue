<template>
  <!-- <dialog> nativo: fica por cima de tudo e torna a página de trás inerte, sem a desmontar. -->
  <dialog
    ref="dialogEl"
    class="te-dialog"
    aria-label="Editor de trailer"
    @cancel.prevent="requestClose"
    @close="requestClose"
    @pointerdown="downOnBackdrop = $event.target === dialogEl"
    @click="onBackdropClick"
  >
    <div class="te">
      <header class="te-head">
        <h1 class="te-title">Editor de trailer</h1>
        <span class="te-file" :title="props.file">{{ info?.title ?? props.file }}</span>
        <button type="button" class="te-btn te-btn--sm te-head-end" title="Fechar (Esc)" @click="requestClose">Fechar</button>
      </header>

      <div v-if="!info" class="te-empty">
        <p v-if="loading">A abrir o vídeo…</p>
        <template v-else>
          <p class="te-err" role="alert">{{ loadError }}</p>
          <button type="button" class="te-btn" @click="requestClose">Fechar</button>
        </template>
      </div>

      <main v-else class="te-main">
        <section class="te-left">
          <div class="te-stage" @click="onStageClick">
            <video
              ref="videoA"
              class="te-video"
              :class="{ 'te-video--off': frontIsB }"
              :src="videoSrc"
              preload="auto"
              playsinline
              @error="onVideoError"
              @play="onPlayState"
              @pause="onPlayState"
              @seeked="onSeeked"
            />
            <!-- Só existe durante a prévia: já vai posicionado no trecho seguinte, por isso o corte não engasga. -->
            <video
              v-if="videoBSrc"
              ref="videoB"
              class="te-video"
              :class="{ 'te-video--off': !frontIsB }"
              :src="videoBSrc"
              preload="auto"
              playsinline
            />
            <div v-if="unplayable" class="te-still">
              <img v-if="stillUrl && frames.ready.has(stillUrl)" :src="stillUrl" alt="" />
              <p>O navegador não reproduz este formato. Dá para montar o trailer pelas cenas na mesma.</p>
            </div>
            <span v-if="previewing" class="te-stage-tag">Prévia · trecho {{ previewIndex + 1 }} de {{ clips.length }}</span>
            <span v-else-if="resultUrl" class="te-stage-tag">Trailer gerado</span>
          </div>

          <div class="te-transport">
            <button type="button" class="te-btn" :disabled="unplayable" @click="togglePlay">
              {{ playing ? 'Pausar' : 'Tocar' }}
            </button>
            <span class="te-time"><span ref="timeLabel">0:00.0</span> / {{ formatTime(stageDuration) }}</span>
            <template v-if="!resultUrl">
              <button type="button" class="te-btn te-btn--primary" :disabled="previewing" @click="addAtPlayhead">
                + Trecho daqui
              </button>
              <div class="te-seg" role="group" aria-label="Duração de cada trecho novo">
                <button
                  v-for="s in CLIP_LENGTHS"
                  :key="s"
                  type="button"
                  :aria-pressed="clipLen === s"
                  @click="clipLen = s"
                >
                  {{ s }}s
                </button>
              </div>
              <span v-if="markIn !== null" class="te-markin">
                Início em {{ formatTime(markIn) }} — tecle O no fim
              </span>
            </template>
            <button v-else type="button" class="te-btn" @click="closeResult">Voltar à edição</button>
          </div>

          <template v-if="!resultUrl">
            <div
              ref="track"
              class="te-track"
              role="slider"
              aria-label="Posição no vídeo"
              :aria-valuemin="0"
              :aria-valuemax="Math.round(info.duration)"
              :aria-valuenow="Math.round(coarseTime)"
              @pointerdown="onTrackDown"
              @pointermove="onTrackMove"
              @pointerup="onTrackUp"
              @pointercancel="onTrackUp"
              @pointerleave="hover = null"
            >
              <i
                v-for="(c, i) in clips"
                :key="c.id"
                class="te-mark"
                :class="{ 'te-mark--sel': c.id === selectedId }"
                :style="{ left: pct(c.start), width: pct(c.end - c.start) }"
                :title="`Trecho ${i + 1}`"
              />
              <i ref="playhead" class="te-playhead" />
              <div v-if="hover" class="te-hover" :style="{ left: `${hover.x}px` }">
                <img v-if="hover.url && frames.ready.has(hover.url)" :src="hover.url" alt="" />
                <span>{{ formatTime(hover.t) }}</span>
              </div>
            </div>

            <!-- Num filme de 2 h um trecho de 5 s tem menos de 1 px na barra acima: o ajuste é feito aqui, ampliado. -->
            <div v-if="selected" class="te-fine">
              <div class="te-fine-side">
                <span>Início {{ formatTime(selected.start) }}</span>
                <button type="button" class="te-btn te-btn--sm" aria-label="Início 0,5 s antes" @click="nudge('start', -0.5)">−½s</button>
                <button type="button" class="te-btn te-btn--sm" aria-label="Início 0,5 s depois" @click="nudge('start', 0.5)">+½s</button>
              </div>
              <div ref="fineTrack" class="te-fine-track">
                <div
                  class="te-fine-clip"
                  :style="{ left: finePct(selected.start), width: `calc(${finePct(selected.end)} - ${finePct(selected.start)})` }"
                  @pointerdown="onFineDown($event, 'move')"
                  @pointermove="onFineMove"
                  @pointerup="onFineUp"
                  @pointercancel="onFineUp"
                >
                  <b class="te-grip te-grip--l" @pointerdown.stop="onFineDown($event, 'start')" />
                  <span>{{ (selected.end - selected.start).toFixed(1) }}s</span>
                  <b class="te-grip te-grip--r" @pointerdown.stop="onFineDown($event, 'end')" />
                </div>
                <i ref="finePlayhead" class="te-playhead" />
              </div>
              <div class="te-fine-side">
                <button type="button" class="te-btn te-btn--sm" aria-label="Fim 0,5 s antes" @click="nudge('end', -0.5)">−½s</button>
                <button type="button" class="te-btn te-btn--sm" aria-label="Fim 0,5 s depois" @click="nudge('end', 0.5)">+½s</button>
                <span>Fim {{ formatTime(selected.end) }}</span>
              </div>
            </div>

            <div class="te-scenes-head">
              <h2>Cenas</h2>
              <span class="te-muted">Clique numa cena para pôr no trailer</span>
              <div class="te-seg te-head-end" role="group" aria-label="Quantidade de cenas">
                <button
                  v-for="d in DENSITIES"
                  :key="d.n"
                  type="button"
                  :aria-pressed="density === d.n"
                  @click="density = d.n"
                >
                  {{ d.label }}
                </button>
              </div>
            </div>
            <div class="te-scenes">
              <div v-for="s in scenes" :key="s.t" class="te-scene" :class="{ 'te-scene--on': sceneClip.has(s.t) }">
                <button type="button" class="te-scene-main" :aria-label="`Cena em ${formatTime(s.t)}`" @click="onSceneClick(s.t)">
                  <img v-if="frames.ready.has(s.url)" :src="s.url" alt="" decoding="async" />
                  <span class="te-scene-time">{{ formatTime(s.t).replace(/\.\d$/, '') }}</span>
                  <span v-if="sceneClip.has(s.t)" class="te-scene-n">{{ sceneClip.get(s.t)! + 1 }}</span>
                </button>
                <button
                  v-if="sceneClip.has(s.t)"
                  type="button"
                  class="te-x"
                  aria-label="Tirar do trailer"
                  title="Tirar do trailer"
                  @click="removeClip(clips[sceneClip.get(s.t)!]!.id)"
                >
                  ×
                </button>
              </div>
            </div>
          </template>
        </section>

        <aside class="te-side">
          <div class="te-side-head">
            <h2>Trailer</h2>
            <strong class="te-total" :class="{ 'te-total--over': totalOut > TRAILER_TARGET_SEC * 1.34 }">
              {{ formatTime(totalOut) }}
            </strong>
            <span class="te-muted">de ~{{ formatTime(TRAILER_TARGET_SEC).replace('.0', '') }}</span>
          </div>
          <div class="te-meter"><i :style="{ width: `${Math.min(100, (totalOut / TRAILER_TARGET_SEC) * 100)}%` }" /></div>

          <div class="te-tools">
            <button type="button" class="te-btn te-btn--sm" title="Espalha trechos pelo filme inteiro" @click="suggest">Sugerir trechos</button>
            <button type="button" class="te-btn te-btn--sm" :disabled="clips.length < 2 || sorted" @click="sortByTime">Ordem do filme</button>
            <button type="button" class="te-btn te-btn--sm" :disabled="!undoStack.length" title="Ctrl+Z" @click="undo">Desfazer</button>
            <button type="button" class="te-btn te-btn--sm" :disabled="!redoStack.length" title="Ctrl+Shift+Z" @click="redo">Refazer</button>
            <button type="button" class="te-btn te-btn--sm" :disabled="!clips.length" @click="clearAll">Limpar</button>
          </div>

          <ol v-if="clips.length" ref="listEl" class="te-list">
            <li
              v-for="(c, i) in clips"
              :key="c.id"
              class="te-clip"
              :class="{
                'te-clip--sel': c.id === selectedId,
                'te-clip--live': previewing && previewIndex === i,
                'te-clip--drag': dragId === c.id,
                'te-clip--drop': dropIndex === i && dragId !== c.id,
                'te-clip--drop-after': dropIndex === i && i > clips.findIndex((x) => x.id === dragId),
              }"
              tabindex="0"
              :aria-label="`Trecho ${i + 1}, em ${formatTime(c.start)}`"
              @click="onClipClick(c.id)"
              @pointerdown="onClipDown($event, c.id)"
              @pointermove="onClipMove"
              @pointerup="onClipUp"
              @pointercancel="cancelClipDrag"
            >
              <span class="te-clip-n">{{ i + 1 }}</span>
              <span class="te-clip-thumb">
                <img v-if="frames.ready.has(frameUrl(c.start))" :src="frameUrl(c.start)" alt="" draggable="false" />
              </span>
              <span class="te-clip-info">
                <span>{{ formatTime(c.start) }}</span>
                <span class="te-muted">{{ (c.end - c.start).toFixed(1) }}s</span>
              </span>
              <button type="button" class="te-btn te-btn--icon" :disabled="i === 0" aria-label="Subir" @click.stop="moveClip(i, i - 1)">↑</button>
              <button type="button" class="te-btn te-btn--icon" :disabled="i === clips.length - 1" aria-label="Descer" @click.stop="moveClip(i, i + 1)">↓</button>
              <button type="button" class="te-btn te-btn--icon" aria-label="Remover trecho" @click.stop="removeClip(c.id)">×</button>
            </li>
          </ol>
          <p v-else class="te-list-empty">
            Nenhum trecho ainda. Clique nas cenas que quer, ou em <strong>Sugerir trechos</strong> e troque as que não gostar.
          </p>

          <footer class="te-foot">
            <label class="te-speed">
              Velocidade
              <select v-model.number="speed">
                <option v-for="s in speeds" :key="s" :value="s">{{ String(s).replace('.', ',') }}×</option>
              </select>
              <span v-if="info.shrinkSpeed > 1" class="te-muted">já acelerado no shrink</span>
            </label>

            <div v-if="running" class="te-job" role="status">
              <div class="te-meter"><i :style="{ width: `${Math.round(job!.progress * 100)}%` }" /></div>
              <div class="te-job-row">
                <span title="Pode fechar o editor: a geração continua">{{ job!.step }} · {{ Math.round(job!.progress * 100) }}%</span>
                <button type="button" class="te-btn te-btn--sm" @click="cancelJob">Cancelar</button>
              </div>
            </div>
            <template v-else>
              <p v-if="jobError" class="te-err" role="alert">{{ jobError }}</p>
              <div v-if="job?.status === 'done'" class="te-done" role="status">
                <span>Trailer gravado: {{ formatTime(job.outputSec) }}, {{ (job.sizeBytes / 1048576).toFixed(1).replace('.', ',') }} MB</span>
                <button type="button" class="te-btn te-btn--sm" @click="showResult">Ver resultado</button>
              </div>
              <p v-if="job?.warning" class="te-muted">{{ job.warning }}</p>
              <div class="te-actions">
                <button type="button" class="te-btn" :disabled="!clips.length || unplayable" @click="togglePreview">
                  {{ previewing ? 'Parar prévia' : 'Ver prévia' }}
                </button>
                <button type="button" class="te-btn te-btn--primary" :disabled="!clips.length || starting" @click="compile">
                  {{ info.trailerExists ? 'Substituir trailer' : 'Gerar trailer' }}
                </button>
              </div>
              <p v-if="info.trailerExists" class="te-muted">O trailer atual vai para a Lixeira.</p>
            </template>
            <p class="te-keys">
              <kbd>Espaço</kbd> tocar · <kbd>A</kbd> pôr trecho · <kbd>I</kbd>/<kbd>O</kbd> início/fim ·
              <kbd>←</kbd><kbd>→</kbd> 5s (<kbd>Shift</kbd> 1s) · <kbd>Del</kbd> remover · <kbd>P</kbd> prévia
            </p>
          </footer>
        </aside>
      </main>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import {
  TRAILER_MAX_CLIPS,
  TRAILER_MIN_CLIP_SEC,
  TRAILER_TARGET_SEC,
  type TrailerCompileSnapshot,
  type TrailerEditorInfo,
} from '#shared/trailerEditor'
import { formatTime } from '~/composables/useVideoEditor'
import { useFrameLoader } from '~/composables/useFrameLoader'
import { trackTrailerCompile, trailerCompileFor } from '~/composables/useTrailerCompile'

interface Clip {
  id: number
  start: number
  end: number
}

const CLIP_LENGTHS = [3, 5, 8, 12] as const
const DENSITIES = [
  { n: 48, label: 'Menos' },
  { n: 96, label: 'Mais' },
  { n: 192, label: 'Muitas' },
] as const

const props = defineProps<{ session: number; file: string }>()
const emit = defineEmits<{ close: [] }>()

const dialogEl = ref<HTMLDialogElement | null>(null)
let downOnBackdrop = false

function requestClose() {
  emit('close')
}
/** Só fecha se o gesto começou e acabou no fundo: largar um arrasto lá fora não conta. */
function onBackdropClick(e: MouseEvent) {
  if (downOnBackdrop && e.target === dialogEl.value) requestClose()
  downOnBackdrop = false
}

const frames = useFrameLoader()

const info = ref<TrailerEditorInfo | null>(null)
const loading = ref(true)
const loadError = ref('')
const session = computed(() => props.session)

const clips = ref<Clip[]>([])
const selectedId = ref<number | null>(null)
const clipLen = ref<number>(5)
const density = ref<number>(48)
const speed = ref(1.5)
const markIn = ref<number | null>(null)

const videoA = ref<HTMLVideoElement | null>(null)
const videoB = ref<HTMLVideoElement | null>(null)
const videoBSrc = ref('')
const frontIsB = ref(false)
const playing = ref(false)
const unplayable = ref(false)
const resultUrl = ref('')

const track = ref<HTMLElement | null>(null)
const playhead = ref<HTMLElement | null>(null)
const fineTrack = ref<HTMLElement | null>(null)
const finePlayhead = ref<HTMLElement | null>(null)
const timeLabel = ref<HTMLElement | null>(null)
const listEl = ref<HTMLElement | null>(null)

let nextId = 1
let alive = true

const selected = computed(() => clips.value.find((c) => c.id === selectedId.value) ?? null)
const totalOut = computed(() => clips.value.reduce((n, c) => n + c.end - c.start, 0) / speed.value)
const sorted = computed(() => clips.value.every((c, i, a) => i === 0 || a[i - 1]!.start <= c.start))
const speeds = computed(() => [...new Set([1, 1.25, 1.5, 2, info.value?.defaultSpeed ?? 1.5])].sort((a, b) => a - b))
function errText(e: unknown, fallback: string): string {
  const x = e as { data?: { message?: string; statusMessage?: string } }
  return x?.data?.message || x?.data?.statusMessage || fallback
}

function editorVideoUrl(rel: string, bust = ''): string {
  const q = new URLSearchParams({ session: String(session.value), rel })
  if (bust) q.set('v', bust)
  return `/api/admin/editor-video?${q}`
}

const sourceUrl = computed(() => (info.value ? editorVideoUrl(info.value.file) : ''))
const videoSrc = computed(() => resultUrl.value || sourceUrl.value)
const stageDuration = computed(() => (resultUrl.value ? (job.value?.outputSec ?? 0) : (info.value?.duration ?? 0)))

function frameUrl(t: number): string {
  const i = info.value!
  const q = new URLSearchParams({ session: String(session.value), file: i.file, t: t.toFixed(1), v: i.version })
  return `/api/admin/trailer-editor-frame?${q}`
}

// ------------------------------------------------------------ cenas

const sceneStep = computed(() => Math.max(1, (info.value?.duration ?? 0) / density.value))
const scenes = computed(() => {
  if (!info.value) return []
  const out: { t: number; url: string }[] = []
  for (let t = sceneStep.value / 2; t < info.value.duration; t += sceneStep.value) {
    const r = Math.round(t * 10) / 10
    out.push({ t: r, url: frameUrl(r) })
  }
  return out
})

/** Cena → índice do trecho que começa dentro dela. */
const sceneClip = computed(() => {
  const map = new Map<number, number>()
  const list = scenes.value
  clips.value.forEach((c, i) => {
    const s = list[Math.min(list.length - 1, Math.floor((c.start + 0.06) / sceneStep.value))]
    if (s && !map.has(s.t)) map.set(s.t, i)
  })
  return map
})

/** Carrega espalhado (1 em 8, depois 1 em 4…): a grelha e a barra ficam úteis logo ao abrir. */
watch(scenes, (list) => {
  frames.clearQueue()
  const order: string[] = []
  const seen = new Set<string>()
  for (const stride of [8, 4, 2, 1]) {
    for (let i = 0; i < list.length; i += stride) {
      const u = list[i]!.url
      if (!seen.has(u)) order.push(u)
      seen.add(u)
    }
  }
  frames.request(order)
  frames.request(clips.value.map((c) => frameUrl(c.start)), true)
})

function onSceneClick(t: number) {
  const i = sceneClip.value.get(t)
  if (i !== undefined) selectClip(clips.value[i]!.id, true)
  else addClip(t, t + clipLen.value, true)
}

// ------------------------------------------------------------ trechos + desfazer

const undoStack = ref<string[]>([])
const redoStack = ref<string[]>([])

function snapshot(): string {
  return JSON.stringify(clips.value)
}

function remember(before = snapshot()) {
  undoStack.value.push(before)
  if (undoStack.value.length > 100) undoStack.value.shift()
  redoStack.value = []
}

function restore(from: string[], to: string[]) {
  const prev = from.pop()
  if (prev === undefined) return
  to.push(snapshot())
  stopPreview()
  clips.value = JSON.parse(prev) as Clip[]
  if (!selected.value) selectedId.value = null
}
const undo = () => restore(undoStack.value, redoStack.value)
const redo = () => restore(redoStack.value, undoStack.value)

function addClip(startRaw: number, endRaw: number, seek = false) {
  const dur = info.value!.duration
  if (clips.value.length >= TRAILER_MAX_CLIPS) {
    jobError.value = `Máximo de ${TRAILER_MAX_CLIPS} trechos.`
    return
  }
  const len = Math.min(dur, Math.max(TRAILER_MIN_CLIP_SEC, endRaw - startRaw))
  const start = Math.max(0, Math.min(startRaw, dur - len))
  stopPreview()
  remember()
  const clip = { id: nextId++, start, end: start + len }
  clips.value.push(clip)
  selectClip(clip.id, seek)
}

function addAtPlayhead() {
  if (previewing.value || resultUrl.value) return
  const t = now()
  addClip(t, t + clipLen.value)
}

function selectClip(id: number, seek = false) {
  selectedId.value = id
  const c = selected.value
  if (seek && c) {
    stopPreview()
    seekTo(c.start)
  }
  void nextTick(() => listEl.value?.querySelector('.te-clip--sel')?.scrollIntoView({ block: 'nearest' }))
}

function removeClip(id: number) {
  const i = clips.value.findIndex((c) => c.id === id)
  if (i < 0) return
  stopPreview()
  remember()
  clips.value.splice(i, 1)
  if (selectedId.value === id) selectedId.value = null
}

function moveClip(from: number, to: number) {
  if (from === to || !clips.value[from]) return
  stopPreview()
  remember()
  const [c] = clips.value.splice(from, 1)
  clips.value.splice(to, 0, c!)
}

function sortByTime() {
  stopPreview()
  remember()
  clips.value = [...clips.value].sort((a, b) => a.start - b.start)
}

function clearAll() {
  stopPreview()
  remember()
  clips.value = []
  selectedId.value = null
}

function suggest() {
  const dur = info.value!.duration
  const len = Math.min(clipLen.value, dur)
  const n = Math.max(1, Math.min(TRAILER_MAX_CLIPS, Math.floor(Math.min(TRAILER_TARGET_SEC * speed.value, dur) / len)))
  stopPreview()
  remember()
  // Um trecho no meio de cada fatia do filme: evita a abertura e os créditos exactos.
  clips.value = Array.from({ length: n }, (_, i) => {
    const start = Math.max(0, Math.min(dur - len, ((i + 0.5) * dur) / n - len / 2))
    return { id: nextId++, start, end: start + len }
  })
  selectedId.value = null
}

const dragId = ref<number | null>(null)
const dropIndex = ref<number | null>(null)
let dragFromY: number | null = null
let dragCandidate = -1
let justDragged = false

function onClipDown(e: PointerEvent, id: number) {
  justDragged = false
  // No toque o gesto é para rolar a lista; aí a ordem muda pelas setas.
  if (e.button !== 0 || e.pointerType === 'touch' || (e.target as HTMLElement).closest('button')) return
  dragFromY = e.clientY
  dragCandidate = id
}
function onClipMove(e: PointerEvent) {
  if (dragFromY === null) return
  if (dragId.value === null) {
    if (Math.abs(e.clientY - dragFromY) < 5) return
    dragId.value = dragCandidate
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const list = listEl.value!
  const box = list.getBoundingClientRect()
  if (e.clientY < box.top + 24) list.scrollTop -= 12
  else if (e.clientY > box.bottom - 24) list.scrollTop += 12
  const rows = [...list.children]
  const at = rows.findIndex((el) => e.clientY < el.getBoundingClientRect().bottom)
  dropIndex.value = at < 0 ? rows.length - 1 : at
}
function onClipUp() {
  if (dragId.value !== null) {
    justDragged = true
    const from = clips.value.findIndex((c) => c.id === dragId.value)
    if (from >= 0 && dropIndex.value !== null) moveClip(from, dropIndex.value)
  }
  cancelClipDrag()
}
function cancelClipDrag() {
  dragFromY = null
  dragId.value = null
  dropIndex.value = null
}
/** Soltar depois de arrastar também gera um click: esse não deve mudar a selecção. */
function onClipClick(id: number) {
  if (!justDragged) selectClip(id, true)
  justDragged = false
}

// ------------------------------------------------------------ posição e scrub

/** Instante pedido enquanto o <video> ainda procura: só o último conta. */
let pendingSeek: number | null = null
let virtualTime = 0
const coarseTime = ref(0)
const stillUrl = ref('')
let stillTimer: ReturnType<typeof setTimeout> | null = null

function now(): number {
  if (unplayable.value) return virtualTime
  return pendingSeek ?? videoA.value?.currentTime ?? 0
}

function seekTo(t: number) {
  const max = Math.max(0, stageDuration.value - 0.05)
  const target = Math.max(0, Math.min(max, t))
  virtualTime = target
  coarseTime.value = target
  if (unplayable.value) {
    if (stillTimer) clearTimeout(stillTimer)
    stillTimer = setTimeout(() => {
      if (!info.value) return
      const url = frameUrl(target)
      frames.request([url], true)
      stillUrl.value = url
    }, 120)
    return paint()
  }
  const v = videoA.value
  if (!v) return
  if (v.seeking) pendingSeek = target
  else v.currentTime = target
  paint()
}

function onSeeked() {
  if (pendingSeek !== null && videoA.value) {
    const t = pendingSeek
    pendingSeek = null
    videoA.value.currentTime = t
  } else {
    paint()
  }
}

/** Escreve directamente no DOM: a posição muda 60×/s e não deve re-renderizar as centenas de cenas. */
function paint() {
  const clip = previewing.value ? clips.value[previewIndex.value] : null
  const front = frontIsB.value ? videoB.value : videoA.value
  const t = clip && front ? front.currentTime : now()
  if (timeLabel.value) timeLabel.value.textContent = formatTime(t)
  const dur = info.value?.duration || 1
  if (playhead.value) playhead.value.style.left = `${(t / dur) * 100}%`
  if (finePlayhead.value && selected.value) {
    const w = fineWindow.value
    const p = (t - w.from) / (w.to - w.from)
    finePlayhead.value.style.left = `${p * 100}%`
    finePlayhead.value.style.visibility = p < 0 || p > 1 ? 'hidden' : 'visible'
  }
}

let raf = 0
function tick() {
  raf = 0
  if (!playing.value && !previewing.value) return
  if (previewing.value) stepPreview()
  paint()
  if (!raf) raf = requestAnimationFrame(tick)
}
function startTicking() {
  if (!raf) raf = requestAnimationFrame(tick)
}

function onPlayState() {
  if (previewing.value) return
  playing.value = !!videoA.value && !videoA.value.paused
  if (playing.value) startTicking()
  else if (videoA.value) coarseTime.value = videoA.value.currentTime
}

function togglePlay() {
  if (previewing.value) return stopPreview()
  const v = videoA.value
  if (!v || unplayable.value) return
  if (v.paused) void v.play().catch(() => {})
  else v.pause()
}

function onStageClick() {
  togglePlay()
}

function onVideoError() {
  if (resultUrl.value) {
    jobError.value = 'O navegador não conseguiu abrir o trailer gerado.'
    return
  }
  unplayable.value = true
  playing.value = false
  seekTo(virtualTime)
}

const pct = (sec: number) => `${(sec / (info.value?.duration || 1)) * 100}%`

const hover = ref<{ x: number; t: number; url: string } | null>(null)
let scrubbing = false

function trackTime(e: PointerEvent): { x: number; t: number } {
  const r = track.value!.getBoundingClientRect()
  const x = Math.max(0, Math.min(r.width, e.clientX - r.left))
  return { x, t: (x / r.width) * info.value!.duration }
}

function onTrackDown(e: PointerEvent) {
  if (e.button !== 0) return
  stopPreview()
  scrubbing = true
  track.value!.setPointerCapture(e.pointerId)
  seekTo(trackTime(e).t)
}
function onTrackMove(e: PointerEvent) {
  const { x, t } = trackTime(e)
  const s = scenes.value[Math.min(scenes.value.length - 1, Math.floor(t / sceneStep.value))]
  hover.value = { x, t, url: s?.url ?? '' }
  if (scrubbing) seekTo(t)
}
function onTrackUp() {
  scrubbing = false
}

// ------------------------------------------------------------ ajuste fino

let fineDrag: { edge: 'start' | 'end' | 'move'; x: number; clip: Clip; before: string; width: number } | null = null
/** Durante o arrasto a janela fica parada; senão a escala fugia debaixo do rato. */
const frozenWindow = ref<{ from: number; to: number } | null>(null)
const fineWindow = computed(() => {
  if (frozenWindow.value) return frozenWindow.value
  const c = selected.value
  if (!c) return { from: 0, to: 1 }
  const pad = Math.max(8, c.end - c.start)
  return { from: Math.max(0, c.start - pad), to: Math.min(info.value!.duration, c.end + pad) }
})
const finePct = (t: number) => {
  const w = fineWindow.value
  return `${Math.max(0, Math.min(1, (t - w.from) / (w.to - w.from))) * 100}%`
}

function applyEdge(c: Clip, edge: 'start' | 'end' | 'move', base: Clip, delta: number) {
  const dur = info.value!.duration
  if (edge === 'start') c.start = Math.max(0, Math.min(base.end - TRAILER_MIN_CLIP_SEC, base.start + delta))
  else if (edge === 'end') c.end = Math.min(dur, Math.max(base.start + TRAILER_MIN_CLIP_SEC, base.end + delta))
  else {
    const len = base.end - base.start
    c.start = Math.max(0, Math.min(dur - len, base.start + delta))
    c.end = c.start + len
  }
  seekTo(edge === 'end' ? c.end : c.start)
}

function onFineDown(e: PointerEvent, edge: 'start' | 'end' | 'move') {
  if (e.button !== 0 || !selected.value) return
  stopPreview()
  videoA.value?.pause()
  frozenWindow.value = { ...fineWindow.value }
  fineDrag = {
    edge,
    x: e.clientX,
    clip: { ...selected.value },
    before: snapshot(),
    width: fineTrack.value!.getBoundingClientRect().width,
  }
  ;(e.currentTarget as HTMLElement).closest('.te-fine-clip')!.setPointerCapture(e.pointerId)
}
function onFineMove(e: PointerEvent) {
  if (!fineDrag || !selected.value) return
  const w = fineWindow.value
  applyEdge(selected.value, fineDrag.edge, fineDrag.clip, ((e.clientX - fineDrag.x) / fineDrag.width) * (w.to - w.from))
}
function onFineUp() {
  if (!fineDrag) return
  if (fineDrag.before !== snapshot()) remember(fineDrag.before)
  fineDrag = null
  frozenWindow.value = null
}
function nudge(edge: 'start' | 'end', delta: number) {
  if (!selected.value) return
  stopPreview()
  remember()
  applyEdge(selected.value, edge, { ...selected.value }, delta)
}

// ------------------------------------------------------------ prévia sem renderizar

const previewing = ref(false)
const previewIndex = ref(0)
let standbyIndex = -1

function cue(v: HTMLVideoElement, i: number) {
  v.muted = true
  v.pause()
  v.currentTime = clips.value[i]!.start
}
function goLive(v: HTMLVideoElement) {
  v.muted = false
  v.playbackRate = speed.value
  void v.play().catch(() => {})
}

async function togglePreview() {
  if (previewing.value) return stopPreview()
  if (!clips.value.length || unplayable.value) return
  if (resultUrl.value) await closeResult()
  videoA.value?.pause()
  pendingSeek = null
  videoBSrc.value = sourceUrl.value
  await nextTick()
  const a = videoA.value
  const b = videoB.value
  if (!a || !b) return
  const from = clips.value.findIndex((c) => c.id === selectedId.value)
  previewIndex.value = Math.max(0, from)
  frontIsB.value = false
  previewing.value = true
  a.currentTime = clips.value[previewIndex.value]!.start
  goLive(a)
  standbyIndex = previewIndex.value + 1
  if (standbyIndex < clips.value.length) cue(b, standbyIndex)
  startTicking()
}

function stepPreview() {
  const front = frontIsB.value ? videoB.value : videoA.value
  const back = frontIsB.value ? videoA.value : videoB.value
  const clip = clips.value[previewIndex.value]
  if (!front || !back || !clip) return stopPreview()
  if (front.seeking || (front.currentTime < clip.end && !front.ended)) return
  if (standbyIndex >= clips.value.length) return stopPreview()
  goLive(back)
  front.pause()
  frontIsB.value = !frontIsB.value
  previewIndex.value = standbyIndex
  standbyIndex++
  if (standbyIndex < clips.value.length) cue(front, standbyIndex)
}

function stopPreview() {
  if (!previewing.value) return
  previewing.value = false
  const clip = clips.value[previewIndex.value]
  videoB.value?.pause()
  frontIsB.value = false
  videoBSrc.value = ''
  playing.value = false
  const a = videoA.value
  if (a) {
    a.pause()
    a.muted = false
    a.playbackRate = 1
  }
  if (clip) seekTo(clip.start)
}

// ------------------------------------------------------------ compilação

const job = computed(() => (info.value ? trailerCompileFor(session.value, info.value.file) : null))
const jobError = ref('')
const starting = ref(false)
const running = computed(() => job.value?.status === 'running')

async function compile() {
  if (running.value || starting.value || !clips.value.length) return
  stopPreview()
  if (resultUrl.value) await closeResult()
  starting.value = true
  jobError.value = ''
  try {
    const started = await $fetch<TrailerCompileSnapshot>('/api/admin/trailer-editor-start', {
      method: 'POST',
      body: {
        session: session.value,
        file: info.value!.file,
        speed: speed.value,
        clips: clips.value.map(({ start, end }) => ({ start, end })),
      },
    })
    void trackTrailerCompile(started)
  } catch (e) {
    jobError.value = errText(e, 'Não foi possível gerar o trailer.')
  } finally {
    starting.value = false
  }
}

watch(
  () => job.value?.status,
  (status) => {
    if (status === 'done' && info.value) info.value = { ...info.value, trailerExists: true }
    else if (status === 'failed') jobError.value = `O trailer falhou: ${job.value?.error ?? 'erro desconhecido'}`
  },
)

async function cancelJob() {
  if (!job.value) return
  await $fetch('/api/admin/trailer-editor-cancel', { method: 'POST', body: { jobId: job.value.id } }).catch(() => {})
}

async function showResult() {
  if (!job.value) return
  stopPreview()
  resultUrl.value = editorVideoUrl(job.value.trailerRel, job.value.id)
  unplayable.value = false
  pendingSeek = null
  await nextTick()
  void videoA.value?.play().catch(() => {})
}
async function closeResult() {
  resultUrl.value = ''
  pendingSeek = null
  playing.value = false
  await nextTick()
  if (selected.value) seekTo(selected.value.start)
}

// ------------------------------------------------------------ teclado, rascunho, arranque

function onKey(e: KeyboardEvent) {
  // Em captura no window: os atalhos do reprodutor (no document) não podem reagir por trás do diálogo.
  e.stopPropagation()
  if (!info.value) return
  const el = e.target as HTMLElement
  if (e.key === 'Enter' && el?.classList?.contains('te-clip')) return el.click()
  if (el?.closest?.('input, textarea, select')) return
  const key = e.key.toLowerCase()
  if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
    e.preventDefault()
    if (key === 'y' || e.shiftKey) redo()
    else undo()
    return
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return
  if (key === ' ') {
    e.preventDefault()
    return togglePlay()
  }
  if (key === 'escape' && markIn.value !== null) {
    e.preventDefault()
    markIn.value = null
    return
  }
  if (resultUrl.value) return
  if (key === 'p') return void togglePreview()
  if (key === 'arrowleft' || key === 'arrowright') {
    e.preventDefault()
    stopPreview()
    return seekTo(now() + (key === 'arrowleft' ? -1 : 1) * (e.shiftKey ? 1 : 5))
  }
  if (previewing.value) return
  if (key === 'a') addAtPlayhead()
  else if (key === 'i') markIn.value = now()
  else if (key === 'o' && markIn.value !== null) {
    const [a, b] = [markIn.value, now()].sort((x, y) => x - y)
    markIn.value = null
    addClip(a!, b!)
  } else if ((key === 'delete' || key === 'backspace') && selectedId.value !== null) {
    e.preventDefault()
    removeClip(selectedId.value)
  }
}
/** Espaço num botão focado também o "clicaria" ao soltar. */
function onKeyUp(e: KeyboardEvent) {
  if (e.key === ' ' && (e.target as HTMLElement)?.closest?.('button')) e.preventDefault()
}

const draftKey = () => `vp-trailer-draft:${session.value}:${info.value!.file}`

function loadDraft() {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey()) ?? 'null') as {
      clips?: Clip[]
      speed?: number
      duration?: number
    } | null
    // Duração diferente = o vídeo foi trocado (shrink/edição): os tempos já não batem certo.
    if (!d || !Array.isArray(d.clips) || Math.abs((d.duration ?? 0) - info.value!.duration) > 1) return
    clips.value = d.clips
      .filter((c) => Number.isFinite(c.start) && c.end > c.start)
      .map((c) => ({ id: nextId++, start: c.start, end: c.end }))
    if (d.speed && speeds.value.includes(d.speed)) speed.value = d.speed
  } catch {
    /* rascunho ilegível: começa vazio */
  }
}

let draftTimer: ReturnType<typeof setTimeout> | null = null
function saveDraft() {
  if (draftTimer) clearTimeout(draftTimer)
  draftTimer = null
  if (!info.value) return
  try {
    if (!clips.value.length) localStorage.removeItem(draftKey())
    else {
      localStorage.setItem(
        draftKey(),
        JSON.stringify({ clips: clips.value, speed: speed.value, duration: info.value.duration }),
      )
    }
  } catch {
    /* armazenamento cheio/bloqueado: segue sem rascunho */
  }
}

watch(
  [clips, speed],
  () => {
    if (!info.value) return
    if (draftTimer) clearTimeout(draftTimer)
    // Espera o fim do arrasto: não pede uma miniatura por cada pixel.
    draftTimer = setTimeout(() => {
      saveDraft()
      frames.request(clips.value.map((c) => frameUrl(c.start)), true)
    }, 200)
  },
  { deep: true },
)
watch(selectedId, () => void nextTick(paint))

onMounted(async () => {
  dialogEl.value?.showModal()
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('pagehide', saveDraft)
  try {
    const r = await $fetch<{ info: TrailerEditorInfo; job: TrailerCompileSnapshot | null }>(
      '/api/admin/trailer-editor-info',
      { query: { session: props.session, file: props.file } },
    )
    if (!alive) return
    speed.value = r.info.defaultSpeed
    info.value = r.info
    loadDraft()
    if (r.job) void trackTrailerCompile(r.job)
  } catch (e) {
    loadError.value = errText(e, 'Não foi possível abrir o vídeo.')
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  alive = false
  dialogEl.value?.close()
  if (draftTimer) saveDraft()
  if (stillTimer) clearTimeout(stillTimer)
  if (raf) cancelAnimationFrame(raf)
  frames.dispose()
  // Solta as ligações de streaming já, em vez de esperar pelo garbage collector.
  for (const v of [videoA.value, videoB.value]) {
    if (!v) continue
    v.pause()
    v.removeAttribute('src')
    v.load()
  }
  window.removeEventListener('keydown', onKey, true)
  window.removeEventListener('keyup', onKeyUp)
  window.removeEventListener('pagehide', saveDraft)
})
</script>

<style scoped>
.te-dialog {
  width: min(96vw, 1700px);
  max-width: none;
  height: 94dvh;
  max-height: none;
  margin: auto;
  padding: 0;
  overflow: hidden;
  border: 1px solid #343a47;
  border-radius: 10px;
  background: #0c0d10;
}
.te-dialog::backdrop {
  background: rgb(0 0 0 / 0.7);
}
.te {
  --line: #2a2e37;
  --panel: #14161b;
  --muted: #9aa3b2;
  --accent: #f5b942;
  color-scheme: dark;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  height: 100%;
  padding: 0.5rem 0.75rem 0.75rem;
  background: #0c0d10;
  color: #e8eaed;
  font: 14px/1.4 system-ui, sans-serif;
}
.te h1,
.te h2,
.te p {
  margin: 0;
}
.te h2 {
  font-size: 0.95rem;
}
.te-head {
  display: flex;
  align-items: baseline;
  gap: 0.9rem;
  padding-bottom: 0.5rem;
}
.te-title {
  font-size: 1.05rem;
  white-space: nowrap;
}
.te-file {
  overflow: hidden;
  color: var(--muted);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.te-head-end {
  margin-left: auto;
}
.te-muted {
  color: var(--muted);
  font-size: 0.82rem;
}
.te-err {
  color: #ff9d9d;
}
.te-empty {
  display: grid;
  gap: 1rem;
  place-content: center;
  justify-items: center;
  flex: 1;
  text-align: center;
}

.te-btn {
  padding: 0.42rem 0.8rem;
  border: 1px solid #3a404c;
  border-radius: 7px;
  background: #1d2028;
  color: inherit;
  font: inherit;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
}
.te-btn:hover:not(:disabled) {
  background: #282c37;
}
.te-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.te-btn--primary {
  border-color: var(--accent);
  background: var(--accent);
  color: #1b1405;
  font-weight: 600;
}
.te-btn--primary:hover:not(:disabled) {
  background: #ffcb62;
}
.te-btn--sm {
  padding: 0.22rem 0.5rem;
  font-size: 0.82rem;
}
.te-btn--icon {
  padding: 0;
  width: 1.7rem;
  height: 1.7rem;
  border-color: transparent;
  background: transparent;
}
.te :focus-visible {
  outline: 2px solid #9ecbff;
  outline-offset: 1px;
}

.te-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 21rem;
  gap: 0.75rem;
  flex: 1;
  min-height: 0;
}
.te-left {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  min-width: 0;
  min-height: 0;
}
.te-stage {
  position: relative;
  flex: 1 1 46%;
  min-height: 11rem;
  overflow: hidden;
  border-radius: 8px;
  background: #000;
}
.te-video,
.te-still img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.te-video--off {
  opacity: 0;
}
.te-still {
  position: absolute;
  inset: 0;
  background: #000;
}
.te-still p {
  position: absolute;
  inset: auto 0 0;
  padding: 0.5rem;
  background: rgb(0 0 0 / 0.7);
  text-align: center;
}
.te-stage-tag {
  position: absolute;
  top: 0.6rem;
  left: 0.6rem;
  padding: 0.2rem 0.55rem;
  border-radius: 5px;
  background: rgb(0 0 0 / 0.72);
}
.te-transport {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}
.te-time {
  min-width: 9.5rem;
  font-variant-numeric: tabular-nums;
}
.te-markin {
  color: var(--accent);
}
.te-seg {
  display: inline-flex;
  overflow: hidden;
  border: 1px solid #3a404c;
  border-radius: 7px;
}
.te-seg button {
  padding: 0.36rem 0.6rem;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  cursor: pointer;
}
.te-seg button[aria-pressed='true'] {
  background: #343a47;
  color: #fff;
}

.te-track {
  position: relative;
  flex: none;
  height: 2.1rem;
  border-radius: 6px;
  background: #1d2028;
  cursor: pointer;
  touch-action: none;
}
.te-mark {
  position: absolute;
  inset-block: 5px;
  min-width: 4px;
  border-radius: 2px;
  background: var(--accent);
  opacity: 0.65;
  pointer-events: none;
}
.te-mark--sel {
  inset-block: 1px;
  opacity: 1;
}
.te-playhead {
  position: absolute;
  inset-block: -3px;
  left: 0;
  width: 2px;
  margin-left: -1px;
  background: #fff;
  pointer-events: none;
}
.te-hover {
  position: absolute;
  bottom: calc(100% + 6px);
  z-index: 5;
  display: grid;
  overflow: hidden;
  border: 1px solid #444b59;
  border-radius: 6px;
  background: #0c0d10;
  font-size: 0.8rem;
  text-align: center;
  pointer-events: none;
  transform: translateX(-50%);
}
.te-hover img {
  display: block;
  max-width: 160px;
  max-height: 110px;
}
.te-hover span {
  padding: 0.1rem 0.4rem;
}

.te-fine {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex: none;
}
.te-fine-side {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  font-size: 0.82rem;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.te-fine-track {
  position: relative;
  flex: 1;
  height: 2.2rem;
  border-radius: 6px;
  background: repeating-linear-gradient(90deg, #1d2028 0 9px, #22262f 9px 10px);
}
.te-fine-clip {
  position: absolute;
  inset-block: 0;
  display: grid;
  place-items: center;
  border-radius: 5px;
  background: rgb(245 185 66 / 0.32);
  font-size: 0.8rem;
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.te-grip {
  position: absolute;
  inset-block: 0;
  width: 12px;
  border-radius: 4px;
  background: var(--accent);
  cursor: ew-resize;
  touch-action: none;
}
.te-grip--l {
  left: -6px;
}
.te-grip--r {
  right: -6px;
}

.te-scenes-head {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  flex: none;
}
.te-scenes {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(8.6rem, 1fr));
  align-content: start;
  gap: 0.4rem;
  flex: 1 1 40%;
  min-height: 9rem;
  overflow-y: auto;
  padding: 2px;
}
.te-scene {
  position: relative;
  aspect-ratio: 16 / 9;
  /* Fora do ecrã não custa layout nem pintura (há até 192 cenas). */
  content-visibility: auto;
  contain-intrinsic-size: auto 8.6rem auto 4.9rem;
}
.te-scene-main {
  position: absolute;
  inset: 0;
  overflow: hidden;
  padding: 0;
  border: 2px solid transparent;
  border-radius: 6px;
  background: #1a1d24;
  color: #fff;
  cursor: pointer;
}
.te-scene-main:hover {
  border-color: #6b7484;
}
.te-scene--on .te-scene-main {
  border-color: var(--accent);
}
.te-scene-main img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.te-scene-time,
.te-scene-n {
  position: absolute;
  padding: 0 0.32rem;
  border-radius: 4px;
  background: rgb(0 0 0 / 0.72);
  font-size: 0.75rem;
}
.te-scene-time {
  right: 3px;
  bottom: 3px;
}
.te-scene-n {
  top: 3px;
  left: 3px;
  background: var(--accent);
  color: #1b1405;
  font-weight: 700;
}
.te-x {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 1.5rem;
  height: 1.5rem;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: rgb(0 0 0 / 0.75);
  color: #fff;
  font-size: 1rem;
  line-height: 1;
  cursor: pointer;
}

.te-side {
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
  min-height: 0;
  padding: 0.7rem;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
}
.te-side-head {
  display: flex;
  align-items: baseline;
  gap: 0.45rem;
}
.te-total {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}
.te-total--over {
  color: #ff9d9d;
}
.te-meter {
  flex: none;
  height: 5px;
  overflow: hidden;
  border-radius: 3px;
  background: #2a2e37;
}
.te-meter i {
  display: block;
  height: 100%;
  background: var(--accent);
}
.te-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}
.te-list {
  flex: 1;
  min-height: 7rem;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}
.te-list-empty {
  flex: 1;
  padding: 1.5rem 0.5rem;
  color: var(--muted);
  text-align: center;
}
.te-clip {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.25rem;
  border: 1px solid transparent;
  border-radius: 7px;
  cursor: grab;
  user-select: none;
}
.te-clip--drag {
  opacity: 0.45;
}
.te-clip:hover {
  background: #1d2028;
}
.te-clip--sel {
  border-color: var(--accent);
}
.te-clip--live {
  background: #2b2718;
}
.te-clip--drop {
  box-shadow: inset 0 2px 0 #9ecbff;
}
.te-clip--drop.te-clip--drop-after {
  box-shadow: inset 0 -2px 0 #9ecbff;
}
.te-clip-n {
  width: 1.4rem;
  color: var(--muted);
  text-align: center;
}
.te-clip-thumb {
  width: 4.6rem;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 4px;
  background: #22262f;
}
.te-clip-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.te-clip-info {
  display: grid;
  flex: 1;
  font-variant-numeric: tabular-nums;
}
.te-foot {
  display: grid;
  gap: 0.5rem;
  padding-top: 0.55rem;
  border-top: 1px solid var(--line);
}
.te-speed {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}
.te-speed select {
  padding: 0.25rem 0.4rem;
  border: 1px solid #3a404c;
  border-radius: 6px;
  background: #1d2028;
  color: inherit;
  font: inherit;
}
.te-actions {
  display: grid;
  grid-template-columns: 1fr 1.4fr;
  gap: 0.5rem;
}
.te-job {
  display: grid;
  gap: 0.4rem;
}
.te-job-row,
.te-done {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
}
.te-done {
  color: #9be3a8;
}
.te-keys {
  color: var(--muted);
  font-size: 0.76rem;
}
.te-keys kbd {
  padding: 0 0.25rem;
  border: 1px solid #3a404c;
  border-radius: 3px;
  font: inherit;
}

@media (max-width: 900px) {
  .te-dialog {
    width: 100vw;
    height: 100dvh;
    border: 0;
    border-radius: 0;
  }
  .te {
    overflow-y: auto;
  }
  .te-main {
    grid-template-columns: minmax(0, 1fr);
  }
  .te-stage {
    flex: none;
    aspect-ratio: 16 / 9;
  }
  .te-fine {
    flex-wrap: wrap;
  }
  .te-fine-track {
    flex: 1 0 100%;
    order: -1;
  }
  .te-scenes {
    max-height: 60vh;
  }
}
</style>
