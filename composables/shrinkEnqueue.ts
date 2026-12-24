/**
 * Enfileira um shrink in-place. Se o servidor responder 409 `already_shrunk`
 * (o ficheiro já tem a marca vp_shrink nos metadados), pergunta ao utilizador
 * e só repete com `allowReshrink` se ele confirmar — nunca encolhe 2× em silêncio.
 *
 * Devolve `null` se o utilizador recusar.
 */
export async function postShrinkInPlaceEnqueue<T>(
  body: Record<string, unknown>,
  opts: { alreadyConfirmed?: boolean } = {},
): Promise<T | null> {
  const send = (allowReshrink: boolean) =>
    $fetch<T>('/api/admin/shrink-in-place-queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: { ...body, action: 'enqueue', allowReshrink },
    })

  const confirmed = opts.alreadyConfirmed === true
  try {
    return await send(confirmed)
  } catch (err: unknown) {
    const ex = err as { data?: { statusMessage?: string; data?: { code?: string } } }
    if (confirmed || ex?.data?.data?.code !== 'already_shrunk') throw err
    const why = ex.data.statusMessage || 'Este vídeo já foi encolhido (marca vp_shrink).'
    const ok = confirm(
      `${why}\n\nEncolher outra vez? O ficheiro actual será processado e substituído de novo.`,
    )
    if (!ok) return null
    return await send(true)
  }
}
