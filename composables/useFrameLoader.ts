import { shallowReactive } from 'vue'

/**
 * Fila de miniaturas: no máximo 3 pedidos em simultâneo. O browser só abre 6 ligações por servidor —
 * pedir dezenas de frames de uma vez deixava o próprio <video> à espera de vaga.
 */
export function useFrameLoader(concurrency = 3) {
  const ready = shallowReactive(new Set<string>())
  const failed = new Set<string>()
  const queue: string[] = []
  const active = new Map<string, HTMLImageElement>()

  function pump() {
    while (active.size < concurrency && queue.length) {
      const url = queue.shift()!
      if (ready.has(url) || active.has(url)) continue
      const img = new Image()
      active.set(url, img)
      const finish = (ok: boolean) => {
        if (active.get(url) !== img) return
        active.delete(url)
        if (ok) ready.add(url)
        else failed.add(url)
        pump()
      }
      img.onload = () => finish(true)
      img.onerror = () => finish(false)
      img.src = url
    }
  }

  /** `urgent` passa à frente da storyboard (ex.: capa de um trecho acabado de criar). */
  function request(urls: string[], urgent = false) {
    const fresh = urls.filter((u) => !ready.has(u) && !failed.has(u) && !active.has(u))
    if (!fresh.length) return
    const set = new Set(fresh)
    const rest = queue.filter((u) => !set.has(u))
    queue.length = 0
    queue.push(...(urgent ? [...set, ...rest] : [...rest, ...set]))
    pump()
  }

  function clearQueue() {
    queue.length = 0
  }

  function dispose() {
    queue.length = 0
    for (const img of active.values()) {
      img.onload = null
      img.onerror = null
      img.src = ''
    }
    active.clear()
  }

  return { ready, request, clearQueue, dispose }
}
