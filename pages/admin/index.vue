<template>
  <div class="admin-page">
    <header class="admin-head">
      <h1 class="admin-title">Administração</h1>
      <div class="admin-head-links">
        <NuxtLink to="/" class="admin-back">← Reprodutor</NuxtLink>
        <NuxtLink to="/historico" class="admin-back">Histórico</NuxtLink>
        <NuxtLink to="/duplicados" class="admin-back">Duplicados</NuxtLink>
        <NuxtLink to="/shrink" class="admin-back">Shrink</NuxtLink>
        <NuxtLink to="/editor" class="admin-back">Editor</NuxtLink>
      </div>
    </header>

    <p class="admin-lead">
      Gerir pastas do menu (SQLite <code class="admin-code">library-tags.sqlite</code>), nomes e sincronizar
      <code class="admin-code">trailers/</code> (<code class="admin-code">scripts/trailer.bat</code> no
      servidor Windows). Miniaturas JPEG em
      <code class="admin-code">.thumb_cache/</code> ficam para o botão «Previews (todas)»
      (<code class="admin-code">scripts/preview.bat</code>).
    </p>

    <section class="admin-card admin-tools">
      <h2 class="admin-h2">Ferramentas de vídeo</h2>
      <p class="admin-muted admin-muted--tight">
        Encurtar vídeos completos ou cortar trechos — saída em <code class="admin-code">shrinked\</code> ou
        <code class="admin-code">edited\</code> na pasta de origem.
      </p>
      <div class="admin-row admin-tools-links">
        <NuxtLink to="/shrink" class="admin-tool-link">Shrink</NuxtLink>
        <NuxtLink to="/editor" class="admin-tool-link">Editor</NuxtLink>
        <NuxtLink to="/historico" class="admin-tool-link">Histórico</NuxtLink>
        <NuxtLink to="/duplicados" class="admin-tool-link">Duplicados</NuxtLink>
      </div>
    </section>

    <section class="admin-card">
      <h2 class="admin-h2">Shrink em lote</h2>
      <p class="admin-muted admin-muted--tight">
        Encolhe para <strong>1.5× · 1080p</strong> (HEVC por predefinição) todos os vídeos completos das bibliotecas (menos o Lixo) acima do
        limite que ainda não têm a marca de shrink. Vão para a fila de shrink do reprodutor, maiores primeiro, e
        substituem o original (fica só o backup do último em <code class="admin-code">data\shrink-last-backup</code>).
      </p>
      <div class="admin-row bulk-shrink-row">
        <label class="bulk-shrink-field">
          <span>Acima de (MB)</span>
          <input v-model.number="bulkShrinkMinMb" type="number" min="0" step="50" class="admin-input bulk-shrink-num" />
        </label>
        <label class="bulk-shrink-field">
          <span>Qualidade</span>
          <select v-model="bulkShrinkQuality" class="admin-input">
            <option v-for="o in SHRINK_QUALITY_OPTIONS" :key="o.value" :value="o.value" :title="o.hint">
              {{ o.label }}
            </option>
          </select>
        </label>
        <label class="bulk-shrink-field">
          <span>Codec</span>
          <select v-model="bulkShrinkCodec" class="admin-input">
            <option value="hevc_nvenc">HEVC (~35% menor)</option>
            <option value="h264_nvenc">H.264 (toca em tudo)</option>
          </select>
        </label>
        <button type="button" class="admin-btn admin-btn--ghost" :disabled="bulkShrinkBusy" @click="runBulkShrink(true)">
          Contar vídeos
        </button>
        <button type="button" class="admin-btn" :disabled="bulkShrinkBusy" @click="runBulkShrink(false)">
          Enfileirar shrink
        </button>
      </div>
      <p v-if="bulkShrinkBusy" class="admin-muted">A procurar vídeos (pode levar alguns segundos)…</p>
      <p v-if="bulkShrinkErr" class="admin-err">{{ bulkShrinkErr }}</p>
      <div v-if="bulkShrinkResult" class="bulk-shrink-result">
        <p :class="bulkShrinkResult.dryRun ? 'admin-meta' : 'admin-ok'">
          <template v-if="bulkShrinkResult.dryRun">
            {{ bulkShrinkResult.count }} vídeo(s) acima de {{ bulkShrinkResult.minSizeMb }} MB por encolher ·
            {{ formatBulkGb(bulkShrinkResult.totalBytes) }}
          </template>
          <template v-else>
            {{ bulkShrinkResult.added }} vídeo(s) adicionados à fila de shrink ·
            {{ formatBulkGb(bulkShrinkResult.totalBytes) }}
          </template>
        </p>
        <p class="admin-muted">
          Ignorados: {{ bulkShrinkResult.skipped.alreadyShrunk }} já encolhidos ·
          {{ bulkShrinkResult.skipped.alreadyQueued }} já na fila ·
          {{ bulkShrinkResult.skipped.belowLimit }} abaixo do limite ·
          {{ bulkShrinkResult.skipped.missing }} ficheiros inexistentes<template v-if="bulkShrinkResult.skipped.probeFailed">
            · {{ bulkShrinkResult.skipped.probeFailed }} ilegíveis</template>
        </p>
        <ul class="bulk-shrink-libs">
          <li v-for="(v, lib) in bulkShrinkResult.byLibrary" :key="lib">
            <strong>{{ lib }}</strong>: {{ v.count }} · {{ formatBulkGb(v.bytes) }}
          </li>
        </ul>
      </div>
    </section>

    <p v-if="!isWinServer" class="admin-warn" role="status">
      O processo Node está em <strong>{{ serverPlatform }}</strong>: a sincronização por .bat só funciona se o
      servidor for Windows.
    </p>

    <section class="admin-card">
      <h2 class="admin-h2">Token</h2>
      <p class="admin-muted">
        Defina <code class="admin-code">VIDEO_ADMIN_TOKEN</code> no ambiente do servidor e use o mesmo valor aqui.
      </p>
      <div class="admin-row">
        <input
          v-model="token"
          type="password"
          class="admin-input admin-input--wide"
          autocomplete="current-password"
          placeholder="VIDEO_ADMIN_TOKEN"
        />
        <button type="button" class="admin-btn" @click="persistToken">Guardar no browser</button>
        <button type="button" class="admin-btn admin-btn--ghost" @click="loadMenu">Carregar menu</button>
        <button
          type="button"
          class="admin-btn"
          :title="
            broadcastSupported
              ? 'Recarrega o menu local e avisa o reprodutor (na mesma janela/browser) para refazer a lista de bibliotecas e trailers.'
              : 'O browser não suporta BroadcastChannel — só recarrega o menu desta página.'
          "
          @click="reloadLibrariesAndBroadcast"
        >
          Recarregar bibliotecas no reprodutor
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--danger"
          :disabled="stopServerBusy"
          title="Encerra o processo Node do servidor (útil para manutenção/restart manual)"
          @click="stopServerProcess"
        >
          Parar servidor
        </button>
      </div>
      <p v-if="stopServerMsg" class="admin-ok">{{ stopServerMsg }}</p>
      <p v-if="stopServerErr" class="admin-err">{{ stopServerErr }}</p>
      <p v-if="reloadMsg" class="admin-ok">{{ reloadMsg }}</p>
      <p v-if="loadError" class="admin-err">{{ loadError }}</p>
      <p v-else-if="!rows.length && !source" class="admin-muted">
        Guarde o token e clique em «Carregar menu» para editar as pastas.
      </p>
      <p v-else-if="source" class="admin-meta">
        Origem: <strong>{{ source === 'db' ? 'SQLite (library-tags.sqlite)' : 'fallback .env (sem menu na DB)' }}</strong>
      </p>
    </section>

    <section v-if="rows.length" class="admin-card">
      <h2 class="admin-h2">Pastas e nomes do menu</h2>
      <p class="admin-muted">O «nome do menu» é o rótulo na lista de bibliotecas. O caminho deve ser a raiz onde estão os vídeos completos, <code class="admin-code">trailers/</code> e <code class="admin-code">preview/</code>.</p>
      <p class="admin-muted admin-muted--tight">
        <strong>Contagens</strong>: vídeos completos na raiz ou numa subpasta directa (ex.: <code class="admin-code">Série/Título.mkv</code>) vs catálogo em
        <code class="admin-code">trailers/</code> vs vídeos em <code class="admin-code">preview/</code> (também uma subpasta directa).
        <strong>Trailers↔preview</strong>: quantos trailers têm cópia dedicada na pasta preview e quantos ficheiros em preview não batem com nenhum trailer do catálogo.
      </p>

      <div class="admin-table-wrap">
        <table class="admin-table admin-table--folders">
          <colgroup>
            <col class="admin-col-idx" />
            <col class="admin-col-path" />
            <col class="admin-col-title" />
            <col class="admin-col-check" />
            <col class="admin-col-sync" />
            <col class="admin-col-autotags" />
            <col class="admin-col-del" />
          </colgroup>
          <thead>
            <tr>
              <th>#</th>
              <th>Caminho</th>
              <th>Nome no menu</th>
              <th>Checagem</th>
              <th title="Trailer.bat ou pipeline Novos (sem trailer → trailer → auto-tags → shrink ≥600MB)">Sincronizar</th>
              <th title="Pipeline npm run auto-tags para esta biblioteca">Auto-tags</th>
              <th aria-label="Remover linha"></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in rows" :key="i">
              <td class="admin-td-idx">{{ i }}</td>
              <td class="admin-td-path">
                <input
                  v-model="row.path"
                  type="text"
                  class="admin-input admin-input--full"
                  spellcheck="false"
                />
              </td>
              <td><input v-model="row.title" type="text" class="admin-input admin-input--full" /></td>
              <td class="admin-td-check">
                <div class="admin-check-lines" :class="{ 'admin-check-lines--dim': statsRowLoading === i }">
                  <div class="admin-check-line" :title="statsCountsByRow[i] || ''">
                    {{ statsCountsByRow[i] || '—' }}
                  </div>
                  <div v-if="statsPairByRow[i]" class="admin-check-line admin-check-line--sub" :title="statsPairByRow[i] || ''">
                    {{ statsPairByRow[i] }}
                  </div>
                </div>
                <div class="admin-check-btns">
                  <button
                    type="button"
                    class="admin-btn admin-btn--sm"
                    :disabled="statsBusy || jobActive"
                    title="Contar completos (raiz + subpasta directa), trailers/ e preview/"
                    @click="checkFolderStatsRow(i, 'counts')"
                  >
                    Contagens
                  </button>
                  <button
                    type="button"
                    class="admin-btn admin-btn--sm"
                    :disabled="statsBusy || jobActive"
                    title="Cruzar trailers do catálogo com ficheiros em preview/"
                    @click="checkFolderStatsRow(i, 'pairing')"
                  >
                    T↔P
                  </button>
                </div>
              </td>
              <td class="admin-td-sync">
                <div class="admin-sync-btns">
                  <button
                    type="button"
                    class="admin-btn admin-btn--sm"
                    :disabled="jobActive || processNewBusy || !isWinServer"
                    title="Corre só trailer.bat nesta pasta"
                    @click="startSyncJob('trailers', { session: i })"
                  >
                    Trailer
                  </button>
                  <button
                    type="button"
                    class="admin-btn admin-btn--sm"
                    :disabled="jobActive || processNewBusy || autoTagsBusy || !isWinServer"
                    title="Vídeos novos ou que ficaram por acabar: trailer padrão → auto-tags new → shrink ≥600MB sem backup"
                    @click="startProcessNewVideos(i)"
                  >
                    Novos
                  </button>
                </div>
              </td>
              <td class="admin-td-autotags">
                <div class="admin-autotags-btns">
                  <button
                    type="button"
                    class="admin-btn admin-btn--sm"
                    :disabled="autoTagsBusy || jobActive || processNewBusy"
                    title="Pipeline completo nesta sessão (limpa auto-tags e regenera)"
                    @click="runAutoTags({ session: i })"
                  >
                    Auto-tags
                  </button>
                  <button
                    type="button"
                    class="admin-btn admin-btn--sm"
                    :disabled="autoTagsBusy || jobActive || processNewBusy"
                    title="Só gera tags para vídeos desta pasta que ainda não têm nenhuma tag (não limpa existentes)"
                    @click="runAutoTags({ session: i, newOnly: true })"
                  >
                    Auto-tags new
                  </button>
                </div>
              </td>
              <td class="admin-td-del">
                <button
                  type="button"
                  class="admin-btn admin-btn--sm admin-btn--danger"
                  :disabled="rows.length <= 1"
                  :title="rows.length <= 1 ? 'Tem de existir pelo menos uma linha' : 'Remover esta pasta do menu'"
                  aria-label="Remover esta pasta do menu"
                  @click="removeRow(i)"
                >
                  <svg
                    class="admin-btn-icon"
                    viewBox="0 0 24 24"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M3 6h18M8 6V4h8v2m2 0v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V6h12M10 11v6M14 11v6" />
                  </svg>
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h3 class="admin-h3">Fast Play (reprodutor)</h3>
      <p class="admin-muted">
        Define o comportamento do botão <strong>FAST</strong> no vídeo completo: velocidade, salto entre pontos,
        tempo tocado por ponto, trecho final sem saltos e se entra em ecrã inteiro ao activar.
      </p>
      <div class="admin-row admin-row--checks">
        <label class="admin-check-label">
          <input v-model="fastPlay.fullscreenOnFastPlay" type="checkbox" />
          Ecrã inteiro ao activar FAST (vídeo completo)
        </label>
      </div>
      <div class="admin-row admin-row--checks">
        <label class="admin-check-label">
          Velocidade
          <input v-model.number="fastPlay.rate" type="number" class="admin-input" min="0.5" max="4" step="0.1" />
        </label>
        <label class="admin-check-label">
          Salto (segundos)
          <input v-model.number="fastPlay.stepSeconds" type="number" class="admin-input" min="10" max="600" step="1" />
        </label>
        <label class="admin-check-label">
          Tocar por ponto (segundos)
          <input v-model.number="fastPlay.windowSeconds" type="number" class="admin-input" min="2" max="120" step="1" />
        </label>
        <label class="admin-check-label">
          Trecho final normal (segundos)
          <input v-model.number="fastPlay.lastMinuteSeconds" type="number" class="admin-input" min="10" max="600" step="1" />
        </label>
      </div>
      <div class="admin-row">
        <button
          type="button"
          class="admin-btn admin-btn--primary"
          :disabled="fastPlaySaveBusy"
          @click="saveFastPlayOnly"
        >
          Gravar Fast Play
        </button>
        <p v-if="fastPlaySaveMsg" class="admin-ok admin-inline-msg">{{ fastPlaySaveMsg }}</p>
        <p v-if="fastPlaySaveErr" class="admin-err admin-inline-msg">{{ fastPlaySaveErr }}</p>
      </div>

      <h3 class="admin-h3">Senha do catálogo</h3>
      <p class="admin-muted">
        Se definida, o reprodutor pede a senha ao abrir a aba; F5 na mesma aba não pede de novo.
        Fechar e voltar a abrir a aba pede outra vez. Com <code class="admin-code">?tv=1</code> não pede.
        Deixe vazio e grave para desligar. Independente do token de admin.
      </p>
      <div class="admin-row">
        <label class="admin-check-label admin-input--wide">
          Senha
          <input
            v-model="catalogPassword"
            type="password"
            class="admin-input admin-input--full"
            autocomplete="new-password"
            placeholder="Vazio = sem senha"
          />
        </label>
      </div>
      <div class="admin-row">
        <button
          type="button"
          class="admin-btn admin-btn--primary"
          :disabled="catalogPasswordSaveBusy"
          @click="saveCatalogPasswordOnly"
        >
          Gravar senha do catálogo
        </button>
        <p v-if="catalogPasswordEnabled" class="admin-ok admin-inline-msg">Senha activa</p>
        <p v-else class="admin-muted admin-inline-msg">Senha desligada</p>
        <p v-if="catalogPasswordSaveMsg" class="admin-ok admin-inline-msg">{{ catalogPasswordSaveMsg }}</p>
        <p v-if="catalogPasswordSaveErr" class="admin-err admin-inline-msg">{{ catalogPasswordSaveErr }}</p>
      </div>

      <h3 class="admin-h3">Inbox worker</h3>
      <p class="admin-muted">
        De tempo em tempo procura vídeos novos na pasta de watch (ledger por caminho + tamanho + mtime).
        Para cada novo: enfileira trailer se faltar, shrink in-place se estiver acima do limite (só uma vez por
        ficheiro), e corre <code class="admin-code">auto-tags --new-only</code> na sessão correspondente.
        A pasta tem de ser uma biblioteca do menu. Só Windows.
      </p>
      <div class="admin-row admin-row--checks">
        <label class="admin-check-label">
          <input v-model="inboxWorker.enabled" type="checkbox" />
          Activar timer
        </label>
        <label class="admin-check-label">
          <input v-model="inboxWorker.runAutoTags" type="checkbox" />
          Auto-tags new
        </label>
        <label class="admin-check-label">
          <input v-model="inboxWorker.runTrailer" type="checkbox" />
          Trailer
        </label>
        <label class="admin-check-label">
          <input v-model="inboxWorker.runShrink" type="checkbox" />
          Shrink
        </label>
      </div>
      <div class="admin-row">
        <label class="admin-check-label admin-input--wide">
          Pasta (watch)
          <input
            v-model="inboxWorker.watchPath"
            type="text"
            class="admin-input admin-input--full"
            placeholder="H:\temp\note_h\downloaded"
          />
        </label>
      </div>
      <div class="admin-row admin-row--checks">
        <label class="admin-check-label">
          Intervalo (min)
          <input
            v-model.number="inboxWorker.intervalMinutes"
            type="number"
            class="admin-input"
            min="1"
            max="1440"
            step="1"
          />
        </label>
        <label class="admin-check-label">
          Shrink a partir de (MB)
          <input
            v-model.number="inboxWorkerShrinkMinMb"
            type="number"
            class="admin-input"
            min="1"
            max="100000"
            step="1"
          />
        </label>
        <label class="admin-check-label">
          Shrink altura
          <select v-model.number="inboxWorker.shrinkParams.height" class="admin-input">
            <option :value="480">480p</option>
            <option :value="720">720p</option>
            <option :value="1080">1080p</option>
            <option :value="1440">1440p</option>
          </select>
        </label>
        <label class="admin-check-label">
          Shrink velocidade
          <select v-model.number="inboxWorker.shrinkParams.speed" class="admin-input">
            <option :value="1">1× (só recodifica)</option>
            <option :value="1.25">1.25×</option>
            <option :value="1.5">1.5×</option>
            <option :value="2">2×</option>
          </select>
        </label>
        <label class="admin-check-label">
          Shrink codec
          <select v-model="inboxWorker.shrinkParams.codec" class="admin-input">
            <option value="h264_nvenc">H.264 NVENC</option>
            <option value="auto">Auto</option>
            <option value="libx264">H.264 CPU</option>
            <option value="hevc_nvenc">H.265 NVENC</option>
            <option value="libx265">H.265 CPU</option>
          </select>
        </label>
      </div>
      <div class="admin-row admin-row--checks">
        <label class="admin-check-label">
          Trailer velocidade
          <input
            v-model.number="inboxWorker.trailerParams.speed"
            type="number"
            class="admin-input"
            min="0.5"
            max="4"
            step="0.25"
          />
        </label>
        <label class="admin-check-label">
          Trailer altura (px)
          <input
            v-model.number="inboxWorker.trailerParams.heightPx"
            type="number"
            class="admin-input"
            min="240"
            max="2160"
            step="1"
          />
        </label>
      </div>
      <div class="admin-row">
        <button
          type="button"
          class="admin-btn admin-btn--primary"
          :disabled="inboxWorkerSaveBusy"
          @click="saveInboxWorker"
        >
          Gravar inbox worker
        </button>
        <button
          type="button"
          class="admin-btn"
          :disabled="inboxWorkerRunBusy || inboxWorkerStatus?.busy"
          @click="runInboxWorkerNow"
        >
          Correr agora
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--ghost"
          :disabled="inboxWorkerLoadBusy"
          @click="loadInboxWorker"
        >
          Actualizar estado
        </button>
        <p v-if="inboxWorkerSaveMsg" class="admin-ok admin-inline-msg">{{ inboxWorkerSaveMsg }}</p>
        <p v-if="inboxWorkerSaveErr" class="admin-err admin-inline-msg">{{ inboxWorkerSaveErr }}</p>
        <p v-if="inboxWorkerRunErr" class="admin-err admin-inline-msg">{{ inboxWorkerRunErr }}</p>
      </div>
      <p v-if="inboxWorkerStatusLine" class="admin-muted admin-inline-msg">{{ inboxWorkerStatusLine }}</p>
      <p v-if="inboxWorkerStatus?.lastError" class="admin-err">{{ inboxWorkerStatus.lastError }}</p>

      <h3 class="admin-h3">Tags automáticas</h3>
      <p class="admin-muted">
        Equivalente a <code class="admin-code">npm run auto-tags</code>: exporta nomes, gera
        <code class="admin-code">tags_*.csv</code>
        via Python sobre <code class="admin-code">trailers/</code> e importa para a SQLite de tags. É preciso Python no PATH
        no servidor no passo intermédio.
        <strong>Auto-tags new</strong> não limpa a base e só atribui tags a ficheiros que ainda não têm nenhuma.
      </p>
      <div class="admin-row admin-row--checks">
        <label class="admin-check-label">
          <input v-model="autoTagsDryRun" type="checkbox" /> Simulação (--dry-run)
        </label>
        <label class="admin-check-label admin-check-label--warn" title="Apaga todas as tags na base, inclusive manuais">
          <input v-model="autoTagsClearManual" type="checkbox" /> Limpar também tags manuais (--all)
        </label>
      </div>

      <div class="admin-actions">
        <button
          type="button"
          class="admin-btn admin-btn--primary"
          :disabled="autoTagsBusy || jobActive || !rows.length"
          title="Corre export + Python + import para todas as bibliotecas do menu"
          @click="runAutoTags({ all: true })"
        >
          Auto-tags (todas)
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--primary"
          :disabled="autoTagsBusy || jobActive || !rows.length"
          title="Em todas as pastas: só vídeos sem tags; não limpa tags existentes"
          @click="runAutoTags({ all: true, newOnly: true })"
        >
          Auto-tags new (todas)
        </button>
        <button type="button" class="admin-btn admin-btn--ghost" @click="addRow">+ Linha</button>
        <button type="button" class="admin-btn admin-btn--ghost" @click="removeLastRow" :disabled="rows.length <= 1">
          − Última
        </button>
        <button type="button" class="admin-btn admin-btn--primary" :disabled="saveBusy" @click="saveMenu">
          Gravar menu
        </button>
        <button
          type="button"
          class="admin-btn"
          :disabled="statsBusy || jobActive || !rows.length"
          title="Contagens para todas as linhas (usa os caminhos actuais da tabela)"
          @click="checkFolderStatsAll('counts')"
        >
          Contagens (todas)
        </button>
        <button
          type="button"
          class="admin-btn"
          :disabled="statsBusy || jobActive || !rows.length"
          title="Trailers↔preview para todas as linhas"
          @click="checkFolderStatsAll('pairing')"
        >
          Trailers↔preview (todas)
        </button>
        <button
          type="button"
          class="admin-btn admin-btn--primary"
          :disabled="jobActive || !isWinServer || !rows.length"
          title="Corre só trailer.bat para todas as bibliotecas"
          @click="startSyncJob('trailers', { all: true })"
        >
          Trailers (todas)
        </button>
        <button
          type="button"
          class="admin-btn"
          :disabled="jobActive || !isWinServer || !rows.length"
          title="Corre só preview.bat para todas as bibliotecas (miniaturas JPEG em .thumb_cache/)"
          @click="startSyncJob('previews', { all: true })"
        >
          Previews (todas)
        </button>
      </div>
      <p v-if="autoTagsBusy" class="admin-muted">A correr o pipeline auto-tags… (pode demorar vários minutos)</p>
      <p v-if="autoTagsErr" class="admin-err">{{ autoTagsErr }}</p>
      <details v-if="autoTagsResult" class="admin-autotags-details" open>
        <summary class="admin-autotags-summary">
          Saída do pipeline
          <span class="admin-meta">&nbsp;· exit {{ autoTagsResult.exitCode }}</span>
          <span v-if="autoTagsResult.truncated" class="admin-warn">&nbsp;(saída truncada)</span>
        </summary>
        <pre class="admin-pre admin-pre--autotags">{{ autoTagsMergedOutput }}</pre>
      </details>

      <p v-if="processNewErr" class="admin-err">{{ processNewErr }}</p>
      <div v-if="processNewStatus && (processNewBusy || processNewStatus.phase !== 'idle')" class="admin-process-new">
        <h3 class="admin-h3">Pipeline Novos</h3>
        <p class="admin-muted">
          {{ processNewStatusLine }}
        </p>
        <p v-if="processNewStatus.lastError" class="admin-err">{{ processNewStatus.lastError }}</p>
        <p v-if="processNewStatus.summary" class="admin-meta">
          Scan {{ processNewStatus.summary.scanned }} · candidatos {{ processNewStatus.summary.candidates }} ·
          saltados (já shrink) {{ processNewStatus.summary.skippedAlreadyShrunk }} · trailers
          {{ processNewStatus.summary.trailersEnqueued }} · shrinks {{ processNewStatus.summary.shrinksEnqueued }}
          <template v-if="processNewStatus.summary.autoTagsRan">
            · auto-tags
            {{ processNewStatus.summary.autoTagsOk === true ? 'ok' : processNewStatus.summary.autoTagsOk === false ? 'falhou' : '…' }}
          </template>
        </p>
        <details
          v-if="processNewStatus.candidates.length || processNewStatus.skipped.length"
          class="admin-autotags-details"
          open
        >
          <summary class="admin-autotags-summary">
            Lista ({{ processNewStatus.candidates.length }} candidatos
            <template v-if="processNewStatus.skipped.length">
              · {{ processNewStatus.skipped.length }} saltados
            </template>
            )
          </summary>
          <ul v-if="processNewStatus.candidates.length" class="admin-process-new-list">
            <li v-for="c in processNewStatus.candidates" :key="c.mainRel">
              {{ c.label }}
              <span class="admin-meta">
                · {{ formatMb(c.size) }}
                <template v-if="c.willTrailer"> · trailer</template>
                <template v-if="c.willShrink"> · shrink</template>
              </span>
            </li>
          </ul>
          <ul v-if="processNewStatus.skipped.length" class="admin-process-new-list admin-process-new-list--skipped">
            <li v-for="s in processNewStatus.skipped" :key="`skip-${s.mainRel}`">
              {{ s.label }}
              <span class="admin-meta"> · já shrinkado</span>
            </li>
          </ul>
        </details>
      </div>

      <p v-if="saveMsg" class="admin-ok">{{ saveMsg }}</p>
      <p v-if="saveErr" class="admin-err">{{ saveErr }}</p>
      <p v-if="statsErr" class="admin-err">{{ statsErr }}</p>
    </section>

    <section class="admin-card">
      <h2 class="admin-h2">Possíveis duplicados</h2>
      <p class="admin-muted">
        O scan e os veredictos ficam em <code class="admin-code">library-tags.sqlite</code>. A lista fica em
        <NuxtLink to="/duplicados" class="admin-tool-link">/duplicados</NuxtLink>
        sem token e sem reprocessar ao abrir.
      </p>
      <div class="admin-row admin-tools-links">
        <NuxtLink to="/duplicados" class="admin-tool-link">Abrir lista de duplicados</NuxtLink>
      </div>
    </section>

    <section class="admin-card">
      <div class="failures-head">
        <h2 class="admin-h2">Ficheiros falhados (último sync)</h2>
        <button
          type="button"
          class="admin-btn admin-btn--sm admin-btn--ghost"
          :disabled="failuresBusy"
          title="Relê data/sync-last-failures.json"
          @click="loadSyncFailures"
        >
          Actualizar
        </button>
      </div>
      <p class="admin-muted">
        Lista gravada automaticamente ao terminar jobs <strong>Trailers</strong>/<strong>Previews</strong> (erros das linhas
        <code class="admin-code">[ERRO]</code> dos scripts, com o ficheiro do último
        <code class="admin-code">[PROCESSANDO]</code> ou <code class="admin-code">[PREVIEW]</code> antes do erro).
      </p>
      <p v-if="failuresErr" class="admin-err">{{ failuresErr }}</p>
      <p
        v-else-if="failuresHydrated && !syncFailures.savedAt && !syncFailures.items.length"
        class="admin-muted"
      >
        Sem falhas registadas no último job — ou ainda não correu sync com erros.
      </p>
      <template v-else-if="failuresHydrated && (syncFailures.savedAt || syncFailures.items.length)">
        <p class="admin-meta failures-meta-summary">
          Última gravação:
          <strong>{{ syncFailures.savedAt ? formatFailuresDate(syncFailures.savedAt) : '—' }}</strong>
          · job <code class="admin-code">{{ syncFailures.jobId || '—' }}</code> · estado
          <strong>{{ syncFailures.jobStatus || '—' }}</strong> ·
          <strong>{{ syncFailures.items.length }}</strong>
          entrada{{ syncFailures.items.length === 1 ? '' : 's' }}
        </p>
      </template>
      <ul v-if="syncFailures.items.length" class="failures-list">
        <li v-for="(it, ix) in syncFailures.items" :key="ix" class="failures-item">
          <div class="failures-item-top">
            <span class="failures-phase" :class="`failures-phase--${it.phase}`">{{ it.phase }}</span>
            <span class="failures-sess">Sessão {{ it.sessionIndex }}</span>
          </div>
          <div class="failures-file" :title="it.sourceFile">{{ it.sourceFile }}</div>
          <div class="failures-detail">{{ it.detail }}</div>
          <div class="failures-lib" :title="it.libraryPath">
            {{ it.libraryTitle || it.libraryPath || '—' }}
          </div>
        </li>
      </ul>
      <div v-if="failuresBusy" class="admin-muted failures-loading">A carregar…</div>
    </section>

    <section v-if="job || jobErr" class="admin-card admin-card--log">
      <div class="job-head">
        <h2 class="admin-h2">
          Sincronização
          <span v-if="job" class="job-kind">· {{ jobScopeLabel(job) }}</span>
        </h2>
        <div class="job-head-actions">
          <span
            v-if="job"
            class="job-status"
            :class="`job-status--${job.status}`"
            :title="`Início: ${new Date(job.startedAt).toLocaleString()}`"
          >
            {{ statusLabel(job.status) }}
            <span v-if="job.cancelRequested && job.status === 'running'"> (a cancelar…)</span>
          </span>
          <button
            v-if="jobActive"
            type="button"
            class="admin-btn admin-btn--sm admin-btn--danger"
            :disabled="job?.cancelRequested"
            @click="cancelCurrentJob"
          >
            Cancelar
          </button>
          <button
            v-if="job && !jobActive"
            type="button"
            class="admin-btn admin-btn--sm admin-btn--ghost"
            @click="clearJobView"
          >
            Limpar
          </button>
        </div>
      </div>

      <p v-if="jobErr" class="admin-err">{{ jobErr }}</p>

      <div v-if="job" class="job-counters">
        <span class="job-counter">
          <strong>{{ job.totals.started }}</strong> processados
        </span>
        <span class="job-counter job-counter--ok">
          <strong>{{ job.totals.ok }}</strong> OK
        </span>
        <span class="job-counter" :class="{ 'job-counter--err': job.totals.err > 0 }">
          <strong>{{ job.totals.err }}</strong> erro{{ job.totals.err === 1 ? '' : 's' }}
        </span>
        <span v-if="job.totalSessions > 1" class="job-counter">
          sessão <strong>{{ Math.max(0, job.currentSessionIndex) + 1 }}</strong>/{{ job.totalSessions }}
        </span>
        <span class="job-counter job-counter--time">
          {{ job.endedAt ? `terminou em ${formatTimeAgo(job.endedAt)}` : `a correr há ${formatTimeAgo(job.startedAt)}` }}
        </span>
      </div>

      <div v-if="job && job.results.length" class="job-sessions">
        <table class="admin-table admin-table--compact">
          <thead>
            <tr>
              <th>#</th>
              <th v-if="job.kind === 'both'">Tipo</th>
              <th>Biblioteca</th>
              <th class="job-col-count">Iniciados</th>
              <th class="job-col-count">OK</th>
              <th class="job-col-count">Erros</th>
              <th>Estado</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(r, ri) in job.results"
              :key="`${r.kind}-${r.session}-${ri}`"
              :class="{
                'job-row--current': ri === job.currentSessionIndex && jobActive,
                'job-row--ok': r.exitCode === 0,
                'job-row--err': r.exitCode !== null && r.exitCode !== 0,
              }"
            >
              <td class="admin-td-idx">{{ r.session }}</td>
              <td v-if="job.kind === 'both'" class="job-col-kind">
                <span class="kind-pill" :class="`kind-pill--${r.kind}`">{{ r.kind === 'trailers' ? 'trailer' : 'preview' }}</span>
              </td>
              <td :class="{ 'job-td-lib--tall': r.failedItems?.length }">
                <div class="job-row-title" :title="r.path">{{ r.title || r.path }}</div>
                <ul v-if="r.failedItems?.length" class="job-failed-inline">
                  <li v-for="(fi, fiIx) in r.failedItems" :key="fiIx">
                    <span class="job-failed-file">{{ fi.file }}</span>
                    <span class="job-failed-msg">{{ fi.message }}</span>
                  </li>
                </ul>
              </td>
              <td class="job-col-count">{{ r.startedCount }}</td>
              <td class="job-col-count">{{ r.okCount }}</td>
              <td class="job-col-count">{{ r.errCount }}</td>
              <td>{{ sessionStatusLabel(r, job.currentSessionIndex, ri) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <details v-if="job && job.lines.length" class="job-tail-details" open>
        <summary class="job-tail-summary">
          Saída ao vivo
          <span class="job-tail-meta">
            {{ job.lines.length }}/{{ job.totalLines }} linhas
            <label class="job-tail-autoscroll">
              <input v-model="autoScrollTail" type="checkbox" /> auto-scroll
            </label>
          </span>
        </summary>
        <pre ref="tailRef" class="admin-pre job-tail" @scroll="onTailScroll">{{ '' }}<span
          v-for="line in job.lines"
          :key="line.seq"
          :class="lineCssClass(line)"
        >{{ line.text }}{{ '\n' }}</span></pre>
      </details>

      <p v-if="job && jobActive" class="admin-muted job-tip">
        O script corre no servidor; podes fechar ou abrir o Admin neste ou outro dispositivo — com o mesmo token
        voltas a ver o progresso (job activo global no servidor).
      </p>
    </section>
  </div>
</template>

<script setup lang="ts">
import { SHRINK_QUALITY_OPTIONS, type ShrinkQuality } from '#shared/shrinkInPlaceParams'

interface BulkShrinkResult {
  dryRun: boolean
  minSizeMb: number
  count: number
  added: number
  totalBytes: number
  byLibrary: Record<string, { count: number; bytes: number }>
  skipped: { alreadyShrunk: number; alreadyQueued: number; belowLimit: number; missing: number; probeFailed: number }
}

const bulkShrinkMinMb = ref(600)
const bulkShrinkQuality = ref<ShrinkQuality>('balanced')
const bulkShrinkCodec = ref<'hevc_nvenc' | 'h264_nvenc'>('hevc_nvenc')
const bulkShrinkBusy = ref(false)
const bulkShrinkErr = ref('')
const bulkShrinkResult = ref<BulkShrinkResult | null>(null)

function formatBulkGb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}

async function runBulkShrink(dryRun: boolean) {
  bulkShrinkErr.value = ''
  if (!dryRun) {
    const ok = window.confirm(
      `Encolher para 1.5× 1080p (${bulkShrinkCodec.value === 'hevc_nvenc' ? 'HEVC' : 'H.264'}) todos os vídeos acima de ${bulkShrinkMinMb.value} MB que ainda não foram encolhidos?\n\n` +
        'Cada vídeo substitui o original (só fica o backup do último). Os vídeos entram na fila de shrink.',
    )
    if (!ok) return
  }
  bulkShrinkBusy.value = true
  try {
    const h = await adminHeaders()
    bulkShrinkResult.value = await $fetch<BulkShrinkResult>('/api/admin/shrink-bulk', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: {
        dryRun,
        minSizeMb: bulkShrinkMinMb.value,
        params: { height: 1080, speed: 1.5, codec: bulkShrinkCodec.value, quality: bulkShrinkQuality.value },
      },
    })
  } catch (e: unknown) {
    const ex = e as { data?: { statusMessage?: string; message?: string }; message?: string }
    bulkShrinkErr.value = ex?.data?.statusMessage || ex?.data?.message || ex?.message || 'Falha no shrink em lote.'
  } finally {
    bulkShrinkBusy.value = false
  }
}

interface MenuRow {
  path: string
  title: string
}

interface FastPlaySettings {
  rate: number
  stepSeconds: number
  windowSeconds: number
  lastMinuteSeconds: number
  fullscreenOnFastPlay: boolean
}

const token = ref('')
const rows = ref<MenuRow[]>([])
const fastPlay = ref<FastPlaySettings>({
  rate: 2,
  stepSeconds: 60,
  windowSeconds: 10,
  lastMinuteSeconds: 60,
  fullscreenOnFastPlay: true,
})
const source = ref<'db' | 'env' | ''>('')
const loadError = ref('')
const saveMsg = ref('')
const saveErr = ref('')
const saveBusy = ref(false)
const fastPlaySaveMsg = ref('')
const fastPlaySaveErr = ref('')
const fastPlaySaveBusy = ref(false)
const catalogPassword = ref('')
const catalogPasswordEnabled = ref(false)
const catalogPasswordSaveMsg = ref('')
const catalogPasswordSaveErr = ref('')
const catalogPasswordSaveBusy = ref(false)

interface InboxWorkerFormSettings {
  enabled: boolean
  watchPath: string
  intervalMinutes: number
  runAutoTags: boolean
  runTrailer: boolean
  runShrink: boolean
  shrinkMinBytes: number
  shrinkParams: {
    height: number
    speed: number
    codec: string
    prioritizeSize: boolean
  }
  trailerParams: {
    speed: number
    heightPx: number
  }
}

interface InboxWorkerStatusApi {
  settings: InboxWorkerFormSettings & {
    shrinkParams: InboxWorkerFormSettings['shrinkParams']
    trailerParams: Record<string, unknown>
  }
  busy: boolean
  schedulerActive: boolean
  nextRunAt: number | null
  lastRunAt: number | null
  lastError: string | null
  lastSummary: {
    scanned: number
    newFiles: number
    trailersEnqueued: number
    shrinksEnqueued: number
    autoTagsRan: boolean
    autoTagsOk: boolean | null
  } | null
  platform: string
  session: number | null
  sessionTitle: string | null
  ledgerFileCount: number
}

const inboxWorker = ref<InboxWorkerFormSettings>({
  enabled: false,
  watchPath: 'H:\\temp\\note_h\\downloaded',
  intervalMinutes: 15,
  runAutoTags: true,
  runTrailer: true,
  runShrink: true,
  shrinkMinBytes: 700 * 1024 * 1024,
  shrinkParams: {
    height: 1080,
    speed: 1.5,
    codec: 'hevc_nvenc',
    prioritizeSize: false,
  },
  trailerParams: {
    speed: 1.5,
    heightPx: 720,
  },
})
const inboxWorkerShrinkMinMb = computed({
  get: () => Math.round(inboxWorker.value.shrinkMinBytes / (1024 * 1024)),
  set: (mb: number) => {
    const n = Number(mb)
    inboxWorker.value.shrinkMinBytes = Number.isFinite(n)
      ? Math.max(1, Math.round(n)) * 1024 * 1024
      : 700 * 1024 * 1024
  },
})
const inboxWorkerStatus = ref<InboxWorkerStatusApi | null>(null)
const inboxWorkerLoadBusy = ref(false)
const inboxWorkerSaveBusy = ref(false)
const inboxWorkerSaveMsg = ref('')
const inboxWorkerSaveErr = ref('')
const inboxWorkerRunBusy = ref(false)
const inboxWorkerRunErr = ref('')

interface ProcessNewVideosStatusApi {
  busy: boolean
  phase: 'idle' | 'scanning' | 'trailers' | 'auto-tags' | 'shrink' | 'done' | 'failed'
  session: number | null
  sessionTitle: string | null
  startedAt: number | null
  endedAt: number | null
  lastError: string | null
  candidates: { mainRel: string; label: string; size: number; willTrailer: boolean; willShrink: boolean }[]
  skipped: { mainRel: string; label: string; reason: string }[]
  summary: {
    scanned: number
    candidates: number
    skippedAlreadyShrunk: number
    trailersEnqueued: number
    shrinksEnqueued: number
    autoTagsRan: boolean
    autoTagsOk: boolean | null
  } | null
  platform: string
  windowsOnly: boolean
}

const processNewStatus = ref<ProcessNewVideosStatusApi | null>(null)
const processNewErr = ref('')
let processNewPollTimer: ReturnType<typeof setInterval> | null = null

const processNewBusy = computed(() => Boolean(processNewStatus.value?.busy))

const processNewStatusLine = computed(() => {
  const st = processNewStatus.value
  if (!st) return ''
  const sess =
    st.sessionTitle != null
      ? ` · ${st.sessionTitle}`
      : st.session != null
        ? ` · sessão ${st.session}`
        : ''
  const phaseLabel: Record<ProcessNewVideosStatusApi['phase'], string> = {
    idle: 'Idle',
    scanning: 'A listar vídeos novos…',
    trailers: 'A gerar trailers…',
    'auto-tags': 'A correr auto-tags new…',
    shrink: 'A shrinkar (≥600 MB, sem backup)…',
    done: 'Concluído',
    failed: 'Falhou',
  }
  return `${phaseLabel[st.phase] || st.phase}${sess}`
})

function formatMb(bytes: number): string {
  const n = Number(bytes)
  if (!Number.isFinite(n) || n < 0) return '—'
  return `${Math.round(n / (1024 * 1024))} MB`
}

function stopProcessNewPoll() {
  if (processNewPollTimer) {
    clearInterval(processNewPollTimer)
    processNewPollTimer = null
  }
}

function startProcessNewPoll() {
  stopProcessNewPoll()
  processNewPollTimer = setInterval(() => {
    void refreshProcessNewStatus()
  }, 2000)
}

async function refreshProcessNewStatus() {
  const t = token.value.trim()
  if (!t) return
  try {
    const h = await adminHeaders()
    const data = await $fetch<ProcessNewVideosStatusApi>('/api/admin/process-new-videos', {
      headers: h,
    })
    processNewStatus.value = data
    if (!data.busy) stopProcessNewPoll()
  } catch {
    /* ignore poll errors */
  }
}

async function startProcessNewVideos(session: number) {
  if (processNewBusy.value || jobActive.value || autoTagsBusy.value) return
  processNewErr.value = ''
  try {
    const h = await adminHeaders()
    const data = await $fetch<ProcessNewVideosStatusApi>('/api/admin/process-new-videos', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { session },
    })
    processNewStatus.value = data
    processNewErr.value = ''
    startProcessNewPoll()
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    processNewErr.value =
      (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao iniciar pipeline Novos.'
  }
}

const inboxWorkerStatusLine = computed(() => {
  const st = inboxWorkerStatus.value
  if (!st) return ''
  const parts: string[] = []
  if (st.busy) parts.push('A correr…')
  else if (st.schedulerActive) parts.push('Timer activo')
  else parts.push('Timer parado')
  if (st.sessionTitle != null && st.session != null) {
    parts.push(`sessão ${st.session} (${st.sessionTitle})`)
  } else if (st.session == null) {
    parts.push('pasta não está no menu')
  }
  parts.push(`ledger ${st.ledgerFileCount}`)
  if (st.lastRunAt) {
    parts.push(`último ${new Date(st.lastRunAt).toLocaleString()}`)
  }
  if (st.nextRunAt && st.schedulerActive) {
    parts.push(`próximo ${new Date(st.nextRunAt).toLocaleString()}`)
  }
  const s = st.lastSummary
  if (s) {
    parts.push(
      `último ciclo: ${s.newFiles} novos / ${s.trailersEnqueued} trailers / ${s.shrinksEnqueued} shrinks` +
        (s.autoTagsRan
          ? s.autoTagsOk
            ? ' / tags ok'
            : ' / tags falhou'
          : ''),
    )
  }
  if (st.platform && st.platform.toLowerCase() !== 'win32') {
    parts.push(`plataforma ${st.platform} (só Windows processa)`)
  }
  return parts.join(' · ')
})

function applyInboxWorkerStatus(data: InboxWorkerStatusApi) {
  inboxWorkerStatus.value = data
  const s = data.settings
  inboxWorker.value = {
    enabled: Boolean(s.enabled),
    watchPath: String(s.watchPath ?? ''),
    intervalMinutes: Number(s.intervalMinutes) || 15,
    runAutoTags: Boolean(s.runAutoTags),
    runTrailer: Boolean(s.runTrailer),
    runShrink: Boolean(s.runShrink),
    shrinkMinBytes: Number(s.shrinkMinBytes) || 700 * 1024 * 1024,
    shrinkParams: {
      height: Number(s.shrinkParams?.height) || 1080,
      speed: Number(s.shrinkParams?.speed) || 1.5,
      codec: String(s.shrinkParams?.codec || 'hevc_nvenc'),
      prioritizeSize: Boolean(s.shrinkParams?.prioritizeSize),
    },
    trailerParams: {
      speed: Number(s.trailerParams?.speed) || 1.5,
      heightPx: Number(s.trailerParams?.heightPx) || 720,
    },
  }
}

async function loadInboxWorker() {
  inboxWorkerSaveErr.value = ''
  inboxWorkerRunErr.value = ''
  const t = token.value.trim()
  if (!t) return
  inboxWorkerLoadBusy.value = true
  try {
    const h = await adminHeaders()
    const data = await $fetch<InboxWorkerStatusApi>('/api/admin/inbox-worker', { headers: h })
    applyInboxWorkerStatus(data)
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    inboxWorkerSaveErr.value =
      (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao ler inbox worker.'
  } finally {
    inboxWorkerLoadBusy.value = false
  }
}

async function saveInboxWorker() {
  inboxWorkerSaveMsg.value = ''
  inboxWorkerSaveErr.value = ''
  inboxWorkerSaveBusy.value = true
  try {
    const h = await adminHeaders()
    const body = {
      enabled: inboxWorker.value.enabled,
      watchPath: inboxWorker.value.watchPath,
      intervalMinutes: inboxWorker.value.intervalMinutes,
      runAutoTags: inboxWorker.value.runAutoTags,
      runTrailer: inboxWorker.value.runTrailer,
      runShrink: inboxWorker.value.runShrink,
      shrinkMinBytes: inboxWorker.value.shrinkMinBytes,
      shrinkParams: { ...inboxWorker.value.shrinkParams },
      trailerParams: {
        ...inboxWorkerStatus.value?.settings.trailerParams,
        speed: inboxWorker.value.trailerParams.speed,
        heightPx: inboxWorker.value.trailerParams.heightPx,
      },
    }
    const data = await $fetch<InboxWorkerStatusApi>('/api/admin/inbox-worker', {
      method: 'PUT',
      headers: { ...h, 'Content-Type': 'application/json' },
      body,
    })
    applyInboxWorkerStatus(data)
    inboxWorkerSaveMsg.value = 'Inbox worker gravado.'
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    inboxWorkerSaveErr.value =
      (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao gravar inbox worker.'
  } finally {
    inboxWorkerSaveBusy.value = false
  }
}

async function runInboxWorkerNow() {
  inboxWorkerRunErr.value = ''
  inboxWorkerRunBusy.value = true
  try {
    const h = await adminHeaders()
    const data = await $fetch<InboxWorkerStatusApi>('/api/admin/inbox-worker', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { action: 'run-now' },
    })
    applyInboxWorkerStatus(data)
    inboxWorkerSaveMsg.value = 'Ciclo inbox worker concluído.'
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    inboxWorkerRunErr.value =
      (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao correr inbox worker.'
  } finally {
    inboxWorkerRunBusy.value = false
  }
}

/** Linha de texto: contagens (R/T/P); segunda linha: cruzamento preview. */
interface LibraryFolderStatsApiResult {
  session: number
  path: string
  ok: boolean
  error?: string
  rootVideoCount?: number
  trailerCatalogFiles?: number
  trailerIgnoredFiles?: number
  previewDirVideoFiles?: number
  trailersDirExists?: boolean
  previewDirExists?: boolean
  trailersWithDedicatedPreview?: number
  trailersWithoutDedicatedPreview?: number
  previewOrphanVideoFiles?: number
}

const statsCountsByRow = ref<Record<number, string>>({})
const statsPairByRow = ref<Record<number, string>>({})
const statsBusy = ref(false)
const statsErr = ref('')
const statsRowLoading = ref<number | null>(null)

interface SyncFailureRow {
  sessionIndex: number
  libraryTitle: string
  libraryPath: string
  phase: string
  sourceFile: string
  detail: string
}
const syncFailures = ref<{
  savedAt: string
  jobId: string
  jobStatus: string
  items: SyncFailureRow[]
}>({ savedAt: '', jobId: '', jobStatus: '', items: [] })
const failuresBusy = ref(false)
const failuresErr = ref('')
const failuresHydrated = ref(false)

interface AutoTagsApiResponse {
  ok: boolean
  exitCode: number
  stdout: string
  stderr: string
  truncated?: boolean
}

const autoTagsDryRun = ref(false)
const autoTagsClearManual = ref(false)
const autoTagsBusy = ref(false)
const autoTagsErr = ref('')
const autoTagsResult = ref<AutoTagsApiResponse | null>(null)

const autoTagsMergedOutput = computed(() => {
  const r = autoTagsResult.value
  if (!r) return ''
  const parts: string[] = []
  if (r.stdout?.trim()) parts.push('[stdout]\n' + r.stdout)
  if (r.stderr?.trim()) parts.push('[stderr]\n' + r.stderr)
  return parts.join('\n\n') || '(sem texto na saída)'
})

type JobStatus = 'running' | 'done' | 'failed' | 'cancelled'
type JobBatKind = 'trailers' | 'previews'
type JobKind = JobBatKind | 'both'
interface JobLine {
  seq: number
  at: number
  session: number
  phase: JobBatKind | 'meta'
  stream: 'stdout' | 'stderr' | 'meta'
  text: string
}
interface JobSessionResult {
  kind: JobBatKind
  session: number
  title: string
  path: string
  exitCode: number | null
  startedCount: number
  okCount: number
  errCount: number
  error?: string
  startedAt?: number
  endedAt?: number
  failedItems?: { file: string; message: string }[]
}
interface JobSnapshot {
  id: string
  kind: JobKind
  all: boolean
  status: JobStatus
  startedAt: number
  endedAt: number | null
  totalSessions: number
  currentSessionIndex: number
  totals: { started: number; ok: number; err: number }
  results: JobSessionResult[]
  lines: JobLine[]
  totalLines: number
  cancelRequested: boolean
}

const job = ref<JobSnapshot | null>(null)
const jobErr = ref('')
const jobActive = computed(() => job.value?.status === 'running')
const VISIBLE_LINES_CAP = 400
const tailRef = ref<HTMLPreElement | null>(null)
const autoScrollTail = ref(true)
const SYNC_JOB_STORAGE_KEY = 'video_admin_sync_job_id'
let eventSource: EventSource | null = null
let endedAutoBroadcastFor: string | null = null

/** Plataforma do processo Node (servidor), vinda de GET /api/admin/menu. */
const serverPlatform = ref('')
const isWinServer = computed(() => serverPlatform.value === 'win32')

/** Mensagem temporária para o botão "Recarregar bibliotecas". */
const reloadMsg = ref('')
let reloadMsgTimer: ReturnType<typeof setTimeout> | null = null
const stopServerBusy = ref(false)
const stopServerMsg = ref('')
const stopServerErr = ref('')

const broadcastSupported = computed(
  () => import.meta.client && typeof BroadcastChannel !== 'undefined',
)

let libraryRefreshChannel: BroadcastChannel | null = null

function ensureLibraryRefreshChannel(): BroadcastChannel | null {
  if (!import.meta.client || typeof BroadcastChannel === 'undefined') return null
  if (!libraryRefreshChannel) {
    try {
      libraryRefreshChannel = new BroadcastChannel('video-player-library')
    } catch {
      libraryRefreshChannel = null
    }
  }
  return libraryRefreshChannel
}

/** Avisa todos os separadores do reprodutor (no mesmo browser) para chamar loadSessions+loadTrailers. */
function broadcastLibraryRefresh(): boolean {
  const ch = ensureLibraryRefreshChannel()
  if (!ch) return false
  try {
    ch.postMessage({ type: 'library-refresh', at: Date.now() })
    return true
  } catch {
    return false
  }
}

function flashReloadMsg(text: string) {
  reloadMsg.value = text
  if (reloadMsgTimer) clearTimeout(reloadMsgTimer)
  reloadMsgTimer = setTimeout(() => {
    reloadMsg.value = ''
  }, 4000)
}

async function reloadLibrariesAndBroadcast() {
  await loadMenu()
  const sent = broadcastLibraryRefresh()
  flashReloadMsg(
    sent
      ? 'Menu recarregado. Sinal enviado ao reprodutor neste browser — outras janelas/dispositivos precisam de recarregar (F5).'
      : 'Menu recarregado. Este browser não suporta BroadcastChannel: recarregue o reprodutor manualmente (F5).',
  )
}

async function stopServerProcess() {
  if (stopServerBusy.value) return
  stopServerErr.value = ''
  stopServerMsg.value = ''
  if (!confirm('Parar o servidor agora?\n\nEsta ação encerra o processo Node atual.')) return
  if (!confirm('Confirma mesmo o encerramento do servidor?')) return
  stopServerBusy.value = true
  try {
    const h = await adminHeaders()
    await $fetch('/api/admin/stop-server', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: {},
    })
    stopServerMsg.value = 'Sinal enviado. O servidor deve encerrar em instantes.'
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    stopServerErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao parar servidor.'
  } finally {
    stopServerBusy.value = false
  }
}

onMounted(() => {
  if (!import.meta.client) return
  token.value = sessionStorage.getItem('video_admin_token') ?? ''
  if (token.value.trim()) {
    void Promise.all([
      loadMenu(),
      bootstrapSyncJobOnAdminLoad(),
      loadSyncFailures(),
      refreshProcessNewStatus().then(() => {
        if (processNewBusy.value) startProcessNewPoll()
      }),
    ])
  }
})

onUnmounted(() => {
  if (reloadMsgTimer) {
    clearTimeout(reloadMsgTimer)
    reloadMsgTimer = null
  }
  stopProcessNewPoll()
  if (libraryRefreshChannel) {
    try {
      libraryRefreshChannel.close()
    } catch {
      /* ignore */
    }
    libraryRefreshChannel = null
  }
  closeStream()
})

async function adminHeaders(): Promise<Record<string, string>> {
  const t = token.value.trim()
  if (!t) throw new Error('Preencha o token e guarde.')
  return { Authorization: `Bearer ${t}` }
}

function formatFailuresDate(iso: string): string {
  const s = iso.trim()
  if (!s) return ''
  const d = new Date(s)
  return Number.isFinite(d.getTime()) ? d.toLocaleString() : s
}

async function loadSyncFailures() {
  failuresErr.value = ''
  const t = token.value.trim()
  if (!t) {
    failuresHydrated.value = true
    syncFailures.value = { savedAt: '', jobId: '', jobStatus: '', items: [] }
    return
  }
  failuresBusy.value = true
  try {
    const h = await adminHeaders()
    const data = await $fetch<{
      savedAt?: string
      jobId?: string
      jobStatus?: string
      items?: SyncFailureRow[]
    }>('/api/admin/sync-failures-log', { headers: h })
    syncFailures.value = {
      savedAt: data.savedAt ?? '',
      jobId: data.jobId ?? '',
      jobStatus: data.jobStatus ?? '',
      items: Array.isArray(data.items) ? data.items : [],
    }
    failuresHydrated.value = true
  } catch (e: unknown) {
    failuresHydrated.value = true
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    failuresErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao ler lista de falhas.'
  } finally {
    failuresBusy.value = false
  }
}

function persistToken() {
  if (!import.meta.client) return
  sessionStorage.setItem('video_admin_token', token.value.trim())
  loadError.value = ''
  saveMsg.value = 'Token guardado neste browser.'
}

async function loadMenu() {
  loadError.value = ''
  saveMsg.value = ''
  try {
    const h = await adminHeaders()
    const data = await $fetch<{
      source: 'db' | 'env'
      serverPlatform: string
      items: MenuRow[]
      fastPlay?: Partial<FastPlaySettings>
      catalogPassword?: string
      catalogPasswordEnabled?: boolean
    }>('/api/admin/menu', { headers: h })
    source.value = data.source
    serverPlatform.value = data.serverPlatform || ''
    rows.value = data.items.map((e) => ({ path: e.path, title: e.title }))
    catalogPassword.value = typeof data.catalogPassword === 'string' ? data.catalogPassword : ''
    catalogPasswordEnabled.value = Boolean(data.catalogPasswordEnabled ?? catalogPassword.value)
    const fp = data.fastPlay ?? {}
    const nRate = Number(fp.rate)
    const nStep = Number(fp.stepSeconds)
    const nWindow = Number(fp.windowSeconds)
    const nLast = Number(fp.lastMinuteSeconds)
    const fs = fp.fullscreenOnFastPlay
    fastPlay.value = {
      rate: Number.isFinite(nRate) ? Math.max(0.5, Math.min(4, nRate)) : 2,
      stepSeconds: Number.isFinite(nStep) ? Math.max(10, Math.min(600, Math.round(nStep))) : 60,
      windowSeconds: Number.isFinite(nWindow)
        ? Math.max(2, Math.min(120, Math.round(nWindow)))
        : 10,
      lastMinuteSeconds: Number.isFinite(nLast)
        ? Math.max(10, Math.min(600, Math.round(nLast)))
        : 60,
      fullscreenOnFastPlay: typeof fs === 'boolean' ? fs : true,
    }
    if (!rows.value.length) {
      rows.value = [{ path: '', title: '' }]
    }
    statsCountsByRow.value = {}
    statsPairByRow.value = {}
    statsErr.value = ''
    if (!jobActive.value) void attachToRunningSyncJobFromServer()
    void loadSyncFailures()
    void loadInboxWorker()
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    loadError.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao carregar o menu.'
    rows.value = []
    source.value = ''
    statsCountsByRow.value = {}
    statsPairByRow.value = {}
  }
}

function addRow() {
  rows.value.push({ path: '', title: '' })
}

function removeLastRow() {
  if (rows.value.length <= 1) return
  rows.value.pop()
}

function removeRow(i: number) {
  if (rows.value.length <= 1) return
  if (i < 0 || i >= rows.value.length) return
  const row = rows.value[i]
  const isEmpty = !row.path.trim() && !row.title.trim()
  if (!isEmpty) {
    const label = (row.title || row.path || `linha ${i}`).trim() || `linha ${i}`
    if (!confirm(`Remover esta pasta do menu?\n\n${label}\n\n(Apenas remove a entrada — não apaga ficheiros. Lembre-se de gravar o menu no fim.)`)) return
  }
  rows.value.splice(i, 1)
}

async function saveFastPlayOnly() {
  fastPlaySaveErr.value = ''
  fastPlaySaveMsg.value = ''
  fastPlaySaveBusy.value = true
  try {
    const h = await adminHeaders()
    await $fetch('/api/admin/menu', {
      method: 'PUT',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { fastPlay: fastPlay.value },
    })
    fastPlaySaveMsg.value = 'Fast Play gravado. Recarregue o reprodutor para aplicar (ou mude de biblioteca).'
    await loadMenu()
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    fastPlaySaveErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao gravar.'
  } finally {
    fastPlaySaveBusy.value = false
  }
}

async function saveCatalogPasswordOnly() {
  catalogPasswordSaveErr.value = ''
  catalogPasswordSaveMsg.value = ''
  catalogPasswordSaveBusy.value = true
  try {
    const h = await adminHeaders()
    await $fetch('/api/admin/menu', {
      method: 'PUT',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { catalogPassword: catalogPassword.value },
    })
    catalogPasswordSaveMsg.value = catalogPassword.value.trim()
      ? 'Senha do catálogo gravada. Novas sessões do reprodutor pedirão a senha.'
      : 'Senha do catálogo desligada.'
    await loadMenu()
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    catalogPasswordSaveErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao gravar.'
  } finally {
    catalogPasswordSaveBusy.value = false
  }
}

async function saveMenu() {
  saveErr.value = ''
  saveMsg.value = ''
  const valid = rows.value.filter((r) => r.path.trim())
  if (!valid.length) {
    saveErr.value = 'Indique pelo menos um caminho.'
    return
  }
  saveBusy.value = true
  try {
    const h = await adminHeaders()
    await $fetch('/api/admin/menu', {
      method: 'PUT',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { items: valid, fastPlay: fastPlay.value },
    })
    saveMsg.value = 'Menu gravado. Recarregue o reprodutor para aplicar (ou mude de biblioteca).'
    await loadMenu()
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    saveErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao gravar.'
  } finally {
    saveBusy.value = false
  }
}

function formatTimeAgo(ms: number | null | undefined): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000))
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  const s = sec % 60
  if (m < 60) return `${m}m${String(s).padStart(2, '0')}s`
  const h = Math.floor(m / 60)
  return `${h}h${String(m % 60).padStart(2, '0')}m`
}

function pruneLinesIfNeeded(snap: JobSnapshot) {
  if (snap.lines.length > VISIBLE_LINES_CAP) {
    snap.lines.splice(0, snap.lines.length - VISIBLE_LINES_CAP)
  }
}

async function scrollTailToBottom() {
  if (!autoScrollTail.value) return
  await nextTick()
  const el = tailRef.value
  if (!el) return
  el.scrollTop = el.scrollHeight
}

function onTailScroll(ev: Event) {
  const el = ev.currentTarget as HTMLPreElement
  if (!el) return
  const distFromBottom = el.scrollHeight - (el.scrollTop + el.clientHeight)
  autoScrollTail.value = distFromBottom < 16
}

function closeStream() {
  if (eventSource) {
    try {
      eventSource.close()
    } catch {
      /* */
    }
    eventSource = null
  }
}

function rememberJobId(id: string | null) {
  if (!import.meta.client) return
  try {
    if (id) sessionStorage.setItem(SYNC_JOB_STORAGE_KEY, id)
    else sessionStorage.removeItem(SYNC_JOB_STORAGE_KEY)
  } catch {
    /* */
  }
}

function maybeAutoBroadcastOnFinish(snap: JobSnapshot) {
  if (snap.status !== 'done') return
  if (endedAutoBroadcastFor === snap.id) return
  endedAutoBroadcastFor = snap.id
  if (broadcastLibraryRefresh()) {
    flashReloadMsg('Sincronização concluída. Reprodutor avisado para refazer a lista.')
  }
}

function openStreamForJob(jobId: string) {
  closeStream()
  const t = token.value.trim()
  if (!t) {
    jobErr.value = 'Token em falta — guarde-o e tente de novo.'
    return
  }
  const url = `/api/admin/sync-stream?jobId=${encodeURIComponent(jobId)}&token=${encodeURIComponent(t)}`
  let es: EventSource
  try {
    es = new EventSource(url)
  } catch (e) {
    jobErr.value = e instanceof Error ? e.message : String(e)
    return
  }
  eventSource = es

  es.addEventListener('snapshot', (ev) => {
    try {
      const snap = JSON.parse((ev as MessageEvent).data) as JobSnapshot
      job.value = snap
      void scrollTailToBottom()
      maybeAutoBroadcastOnFinish(snap)
    } catch {
      /* */
    }
  })
  es.addEventListener('line', (ev) => {
    if (!job.value) return
    try {
      const line = JSON.parse((ev as MessageEvent).data) as JobLine
      if (line.seq <= job.value.totalLines && job.value.lines.some((l) => l.seq === line.seq)) return
      job.value.lines.push(line)
      job.value.totalLines = Math.max(job.value.totalLines, line.seq)
      pruneLinesIfNeeded(job.value)
      void scrollTailToBottom()
    } catch {
      /* */
    }
  })
  es.addEventListener('progress', (ev) => {
    if (!job.value) return
    try {
      const data = JSON.parse((ev as MessageEvent).data) as {
        totals: JobSnapshot['totals']
        currentSessionIndex: number
      }
      job.value.totals = data.totals
      job.value.currentSessionIndex = data.currentSessionIndex
    } catch {
      /* */
    }
  })
  es.addEventListener('session-end', (ev) => {
    if (!job.value) return
    try {
      const data = JSON.parse((ev as MessageEvent).data) as {
        session: number
        result: JobSessionResult
      }
      const target = data.result
      // Em `both` há duas linhas por sessão (trailers + previews) — temos de casar
      // por (session, kind) e procurar a primeira ainda sem `endedAt`.
      const idx = job.value.results.findIndex(
        (r) => r.session === target.session && r.kind === target.kind && !r.endedAt,
      )
      const fallback = job.value.results.findIndex(
        (r) => r.session === target.session && r.kind === target.kind,
      )
      const useIdx = idx >= 0 ? idx : fallback
      if (useIdx >= 0) job.value.results[useIdx] = { ...target }
    } catch {
      /* */
    }
  })
  es.addEventListener('status', (ev) => {
    if (!job.value) return
    try {
      const data = JSON.parse((ev as MessageEvent).data) as { status: JobStatus }
      job.value.status = data.status
      if (data.status !== 'running') job.value.endedAt = Date.now()
      if (data.status !== 'running') void loadSyncFailures()
    } catch {
      /* */
    }
  })
  es.addEventListener('end', (ev) => {
    try {
      const snap = JSON.parse((ev as MessageEvent).data) as JobSnapshot
      job.value = snap
      maybeAutoBroadcastOnFinish(snap)
    } catch {
      /* */
    }
    closeStream()
    rememberJobId(null)
    void loadSyncFailures()
  })
  es.onerror = () => {
    // Não propaga UI: o EventSource tenta reconectar sozinho. Se o job já tinha terminado,
    // o snapshot ficou marcado e o servidor rejeita a próxima chamada (404) → fechamos.
    if (!job.value || job.value.status !== 'running') {
      closeStream()
    }
  }
}

async function bootstrapSyncJobOnAdminLoad() {
  const savedJobId = sessionStorage.getItem(SYNC_JOB_STORAGE_KEY) ?? ''
  if (savedJobId) await attachToJob(savedJobId)
  if (!jobActive.value) await attachToRunningSyncJobFromServer()
}

/** Reanexa ao job de trailers/previews que já está a correr neste servidor (outro separador ou sem sessionStorage). */
async function attachToRunningSyncJobFromServer() {
  if (jobActive.value) return
  try {
    const h = await adminHeaders()
    const data = await $fetch<{ syncRunningJob?: JobSnapshot | null }>('/api/admin/sync-status', {
      headers: h,
    })
    const run = data.syncRunningJob
    if (run?.status === 'running' && run.id) {
      jobErr.value = ''
      rememberJobId(run.id)
      await attachToJob(run.id)
    }
  } catch {
    /* rede ou token inválido ao pedir estado global */
  }
}

async function attachToJob(jobId: string) {
  jobErr.value = ''
  try {
    const h = await adminHeaders()
    const snap = await $fetch<JobSnapshot>(
      `/api/admin/sync-status?jobId=${encodeURIComponent(jobId)}`,
      { headers: h },
    )
    job.value = snap
    rememberJobId(snap.status === 'running' ? snap.id : null)
    void scrollTailToBottom()
    if (snap.status === 'running') {
      openStreamForJob(jobId)
    } else {
      maybeAutoBroadcastOnFinish(snap)
      void loadSyncFailures()
    }
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string; statusCode?: number }
    jobErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao ler estado do job.'
    rememberJobId(null)
  }
}

async function startSyncJob(kind: JobKind, opts: { all?: boolean; session?: number }) {
  if (jobActive.value) return
  jobErr.value = ''
  try {
    const h = await adminHeaders()
    const data = await $fetch<{ jobId: string }>('/api/admin/sync-start', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { kind, ...(opts.all ? { all: true } : { session: opts.session }) },
    })
    endedAutoBroadcastFor = null
    rememberJobId(data.jobId)
    await attachToJob(data.jobId)
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    jobErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao iniciar a sincronização.'
  }
}

async function runAutoTags(opts: { all?: boolean; session?: number; newOnly?: boolean }) {
  if (autoTagsBusy.value || jobActive.value || processNewBusy.value) return

  const newOnly = opts.newOnly === true
  const clearManual = !newOnly && autoTagsClearManual.value
  if (clearManual) {
    if (
      !confirm(
        'Limpar todas as tags na base (automatic + manuais) antes do pipeline? Equivalente ao flag --all. Não dá para anular só isto.',
      )
    )
      return
  }

  autoTagsBusy.value = true
  autoTagsErr.value = ''
  autoTagsResult.value = null
  try {
    const h = await adminHeaders()
    const data = await $fetch<AutoTagsApiResponse>('/api/admin/auto-tags', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: {
        dryRun: autoTagsDryRun.value,
        all: opts.all === true,
        ...(opts.all === true ? {} : { session: opts.session }),
        clearManual,
        newOnly,
      },
    })
    autoTagsResult.value = data
    if (!data.ok) {
      autoTagsErr.value = `O pipeline terminou com código ${data.exitCode}.`
    } else {
      flashReloadMsg(
        newOnly
          ? 'Auto-tags new concluído (só ficheiros sem tags). Recarrega o reprodutor (F5) se precisares.'
          : 'Pipeline auto-tags concluído. Recarrega o reprodutor (F5) para ver tags actualizadas.',
      )
    }
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    autoTagsErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao correr auto-tags.'
  } finally {
    autoTagsBusy.value = false
  }
}

async function cancelCurrentJob() {
  if (!job.value || !jobActive.value) return
  if (!confirm('Cancelar a sincronização em curso? O ficheiro a meio será descartado.')) return
  jobErr.value = ''
  try {
    const h = await adminHeaders()
    await $fetch('/api/admin/sync-cancel', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { jobId: job.value.id },
    })
    if (job.value) job.value.cancelRequested = true
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    jobErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha ao cancelar.'
  }
}

function clearJobView() {
  closeStream()
  job.value = null
  jobErr.value = ''
  endedAutoBroadcastFor = null
  rememberJobId(null)
}

function statusLabel(s: JobStatus): string {
  if (s === 'running') return 'A correr'
  if (s === 'done') return 'Concluído'
  if (s === 'failed') return 'Falhou'
  return 'Cancelado'
}

function kindLabel(k: JobKind): string {
  if (k === 'both') return 'trailers + previews'
  return k
}

function jobScopeLabel(snap: JobSnapshot): string {
  const scope = snap.all
    ? '(todas)'
    : `(sessão ${snap.results[0]?.session ?? '?'})`
  return `${kindLabel(snap.kind)} ${scope}`
}

function sessionStatusLabel(r: JobSessionResult, currentIdx: number, rowIdx: number): string {
  if (r.exitCode === null) {
    if (rowIdx === currentIdx) return 'a correr'
    if (rowIdx < currentIdx) return '—'
    return 'à espera'
  }
  if (r.exitCode === 0) return 'OK'
  if (r.error) return r.error
  return `exit ${r.exitCode}`
}

function lineCssClass(line: JobLine): string {
  if (line.stream === 'stderr') return 'tail-line tail-line--err'
  if (line.stream === 'meta') return 'tail-line tail-line--meta'
  const t = line.text.trimStart()
  if (t.startsWith('[OK]')) return 'tail-line tail-line--ok'
  if (t.startsWith('[ERRO]')) return 'tail-line tail-line--err'
  if (t.startsWith('[PROCESSANDO]')) return 'tail-line tail-line--proc'
  return 'tail-line'
}

function formatStatsCountsLine(r: LibraryFolderStatsApiResult): string {
  if (!r.ok) return r.error ? `Erro: ${r.error}` : 'Erro'
  const warn: string[] = []
  if (r.trailersDirExists === false) warn.push('sem trailers/')
  if (r.previewDirExists === false) warn.push('sem preview/')
  const tail = warn.length ? ` · ${warn.join(', ')}` : ''
  const ign = r.trailerIgnoredFiles ? ` (${r.trailerIgnoredFiles} ign.)` : ''
  return `R:${r.rootVideoCount ?? '?'} · T:${r.trailerCatalogFiles ?? '?'}${ign} · P:${r.previewDirVideoFiles ?? '?'}${tail}`
}

function formatStatsPairLine(r: LibraryFolderStatsApiResult): string {
  if (!r.ok) return ''
  const hasDedicated =
    typeof r.trailersWithDedicatedPreview === 'number' &&
    typeof r.trailersWithoutDedicatedPreview === 'number'
  const orph =
    typeof r.previewOrphanVideoFiles === 'number' ? r.previewOrphanVideoFiles : null
  if (!hasDedicated && orph === null) return ''
  if (!hasDedicated) return `órf.preview ${orph}`
  const ded = r.trailersWithDedicatedPreview ?? 0
  const noDed = r.trailersWithoutDedicatedPreview ?? '—'
  const o = orph ?? 0
  return `Prev.ded. ${ded} · s/preview ${noDed} · órf.preview ${o}`
}

async function checkFolderStatsRow(rowIndex: number, mode: 'counts' | 'pairing') {
  statsErr.value = ''
  const path = rows.value[rowIndex]?.path?.trim() ?? ''
  if (!path) {
    statsErr.value = 'Preenche o caminho desta linha antes de checar.'
    return
  }
  statsBusy.value = true
  statsRowLoading.value = rowIndex
  try {
    const h = await adminHeaders()
    const data = await $fetch<{ results: LibraryFolderStatsApiResult[] }>('/api/admin/library-folder-stats', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: {
        mode,
        items: [{ session: rowIndex, path }],
      },
    })
    const r = data.results[0]
    if (!r) return
    statsCountsByRow.value = { ...statsCountsByRow.value, [rowIndex]: formatStatsCountsLine(r) }
    if (mode === 'pairing') {
      statsPairByRow.value = { ...statsPairByRow.value, [rowIndex]: formatStatsPairLine(r) }
    }
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    statsErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha na checagem.'
  } finally {
    statsBusy.value = false
    statsRowLoading.value = null
  }
}

async function checkFolderStatsAll(mode: 'counts' | 'pairing') {
  statsErr.value = ''
  const items = rows.value.map((row, session) => ({ session, path: row.path }))
  statsBusy.value = true
  statsRowLoading.value = null
  try {
    const h = await adminHeaders()
    const data = await $fetch<{ results: LibraryFolderStatsApiResult[] }>('/api/admin/library-folder-stats', {
      method: 'POST',
      headers: { ...h, 'Content-Type': 'application/json' },
      body: { mode, items },
    })
    const counts: Record<number, string> = { ...statsCountsByRow.value }
    const pairs: Record<number, string> = { ...statsPairByRow.value }
    for (const r of data.results) {
      counts[r.session] = formatStatsCountsLine(r)
      if (mode === 'pairing') pairs[r.session] = formatStatsPairLine(r)
    }
    statsCountsByRow.value = counts
    if (mode === 'pairing') statsPairByRow.value = pairs
  } catch (e: unknown) {
    const ex = e as { data?: { message?: string; statusMessage?: string }; message?: string }
    statsErr.value = (ex?.data?.message || ex?.data?.statusMessage) || ex?.message || 'Falha na checagem.'
  } finally {
    statsBusy.value = false
  }
}
</script>

<style scoped>
.admin-page {
  max-width: 1280px;
  margin: 0 auto;
  padding: clamp(0.75rem, 2vw, 1.5rem);
  color: #e8eaed;
  font-family: system-ui, 'Segoe UI', Roboto, sans-serif;
  flex: 1 1 auto;
  width: 100%;
  box-sizing: border-box;
  min-height: 100dvh;
  min-height: 100%;
  background: #0c0d10;
}

.admin-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.admin-head-links {
  display: flex;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.bulk-shrink-row {
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.bulk-shrink-field {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  font-size: 0.85rem;
}

.bulk-shrink-num {
  width: 7rem;
}

.bulk-shrink-libs {
  margin: 0.25rem 0 0;
  padding-left: 1.1rem;
  font-size: 0.85rem;
  columns: 2;
}

.admin-tools-links {
  margin-top: 0.35rem;
}

.admin-tool-link {
  display: inline-block;
  padding: 0.45rem 0.9rem;
  border-radius: 6px;
  background: #238636;
  border: 1px solid #2ea043;
  color: #e8eaed;
  text-decoration: none;
  font-size: 0.9rem;
  font-weight: 600;
}

.admin-tool-link:hover {
  background: #2ea043;
}

.admin-tool-link + .admin-tool-link {
  background: #2d333b;
  border-color: #444c56;
}

.admin-tool-link + .admin-tool-link:hover {
  background: #373e47;
}

.admin-title {
  margin: 0;
  font-size: 1.35rem;
  font-weight: 700;
}

.admin-back {
  color: #8ab4f8;
  text-decoration: none;
  font-weight: 600;
}

.admin-back:hover {
  text-decoration: underline;
}

.admin-lead,
.admin-muted {
  color: #9aa0a6;
  font-size: 0.9rem;
  line-height: 1.5;
  margin: 0 0 1rem;
}

.admin-muted--tight {
  margin-top: -0.5rem;
  font-size: 0.82rem;
}

.admin-code {
  font-size: 0.85em;
  background: #1a1d22;
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
  color: #c8e4ff;
}

.admin-warn {
  background: #2a2415;
  border: 1px solid #6b5a2a;
  color: #fdd663;
  padding: 0.65rem 0.85rem;
  border-radius: 8px;
  font-size: 0.88rem;
  margin: 0 0 1rem;
}

.admin-warn--sync {
  margin-top: 0.35rem;
}

.admin-card {
  background: #15171c;
  border: 1px solid #2d333b;
  border-radius: 10px;
  padding: 1rem 1.1rem;
  margin-bottom: 1rem;
}

.admin-card--log {
  max-height: min(70vh, 560px);
  display: flex;
  flex-direction: column;
}

.admin-h2 {
  margin: 0 0 0.5rem;
  font-size: 1rem;
  font-weight: 700;
  color: #e8eaed;
}

.admin-h3 {
  margin: 1rem 0 0.35rem;
  font-size: 0.92rem;
  font-weight: 700;
  color: #bdc1c6;
}

.admin-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
  margin-top: 0.5rem;
}

.admin-row--checks {
  gap: 1rem;
}

.admin-check-label {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.85rem;
  color: #bdc1c6;
  cursor: pointer;
}

.admin-check-label input {
  cursor: pointer;
}

.admin-check-label--warn {
  color: #f0b88c;
}

.admin-input {
  flex: 1;
  min-width: 0;
  padding: 0.45rem 0.55rem;
  border-radius: 8px;
  border: 1px solid #454a53;
  background: #0c0d10;
  color: #e8eaed;
  font: inherit;
  font-size: 0.88rem;
}

.admin-input--wide {
  flex: 2 1 240px;
  min-width: 200px;
}

.admin-btn {
  padding: 0.45rem 0.75rem;
  border-radius: 8px;
  border: 1px solid #454a53;
  background: #252a32;
  color: #e8eaed;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 600;
  cursor: pointer;
}

.admin-btn:hover:not(:disabled) {
  background: #2d333b;
}

.admin-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.admin-btn--ghost {
  background: transparent;
}

.admin-btn--primary {
  background: #1a73e8;
  border-color: #1a73e8;
  color: #fff;
}

.admin-btn--sm {
  padding: 0.28rem 0.45rem;
  font-size: 0.78rem;
}

.admin-meta {
  margin: 0.5rem 0 0;
  font-size: 0.85rem;
  color: #9aa0a6;
}

.admin-err {
  color: #f8b4b0;
  margin: 0.5rem 0 0;
  font-size: 0.88rem;
}

.admin-ok {
  color: #81c995;
  margin: 0.5rem 0 0;
  font-size: 0.88rem;
}

.admin-inline-msg {
  margin: 0;
  flex: 1;
  min-width: 10rem;
}

.admin-table-wrap {
  overflow-x: auto;
  margin: 0.75rem 0;
  width: 100%;
  min-width: 0;
  align-self: stretch;
  background-color: #14161c;
  border-radius: 8px;
  border: 1px solid #2d333b;
}

.admin-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.85rem;
  table-layout: auto;
}

.admin-col-idx {
  width: 2.5rem;
}

.admin-col-path {
  width: 38%;
}

.admin-col-title {
  width: 22%;
}

.admin-col-check {
  min-width: 11.5rem;
  width: 18%;
}

.admin-col-sync {
  width: 1px;
}

.admin-col-autotags {
  width: 1px;
}

.admin-td-autotags {
  white-space: nowrap;
  vertical-align: top;
}

.admin-td-sync {
  white-space: nowrap;
  vertical-align: top;
}

.admin-sync-btns {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  align-items: stretch;
}

.admin-autotags-btns {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  align-items: stretch;
}

.admin-process-new {
  margin-top: 1rem;
  padding-top: 0.75rem;
  border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent);
}

.admin-process-new-list {
  margin: 0.5rem 0 0;
  padding-left: 1.25rem;
  max-height: 14rem;
  overflow: auto;
  font-size: 0.9rem;
}

.admin-process-new-list--skipped {
  opacity: 0.75;
}

.admin-col-del {
  width: 1px;
}

.admin-table th,
.admin-table td {
  border: 1px solid #2d333b;
  padding: 0.35rem 0.45rem;
  text-align: left;
  vertical-align: middle;
}

.admin-table--folders tbody td {
  background-color: #17181e;
  color: #e8eaed;
}

.admin-table--folders tbody tr:hover td {
  background-color: #1f2229;
}

.admin-table th {
  background: #1a1d22;
  color: #bdc1c6;
  font-weight: 600;
}

.admin-td-idx {
  text-align: center;
  color: #9aa0a6;
}


.admin-input--full {
  width: 100%;
  box-sizing: border-box;
}

.admin-td-check {
  font-size: 0.74rem;
  line-height: 1.35;
  color: #bdc1c6;
  vertical-align: top;
}

.admin-check-lines--dim {
  opacity: 0.45;
}

.admin-check-line {
  font-variant-numeric: tabular-nums;
  word-break: break-word;
}

.admin-check-line--sub {
  color: #9aa0a6;
  margin-top: 0.2rem;
  font-size: 0.7rem;
}

.admin-check-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
  margin-top: 0.4rem;
}

.admin-td-sync {
  white-space: nowrap;
}

.admin-td-sync .admin-btn {
  margin-right: 0.35rem;
}

.admin-td-del {
  text-align: center;
  white-space: nowrap;
}

.admin-btn--danger {
  border-color: #5b2a2a;
  background: #2a1717;
  color: #f8b4b0;
}

.admin-btn--danger:hover:not(:disabled) {
  background: #3a1f1f;
  border-color: #7a3838;
  color: #ffd0cc;
}

.admin-btn-icon {
  width: 16px;
  height: 16px;
  display: block;
}

.admin-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-top: 0.75rem;
}

.admin-pre {
  margin: 0;
  flex: 1;
  min-height: 120px;
  overflow: auto;
  font-size: 0.78rem;
  line-height: 1.35;
  background: #0c0d10;
  color: #bdc1c6;
  padding: 0.65rem;
  border-radius: 8px;
  border: 1px solid #2d333b;
}

.admin-pre--autotags {
  max-height: min(45vh, 320px);
  min-height: 80px;
  margin-top: 0.5rem;
}

.admin-autotags-details {
  margin-top: 0.65rem;
}

.admin-autotags-summary {
  cursor: pointer;
  color: #bdc1c6;
  font-size: 0.88rem;
}

.admin-btn--danger {
  background: #3a1f20;
  border-color: #c5302a;
  color: #f8b4b0;
}

.admin-btn--danger:hover:not(:disabled) {
  background: #4a2a2c;
}

.job-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.35rem;
}

.job-head .admin-h2 {
  margin: 0;
}

.job-kind {
  color: #9aa0a6;
  font-weight: 500;
  font-size: 0.85rem;
}

.job-head-actions {
  display: flex;
  gap: 0.4rem;
  align-items: center;
}

.job-status {
  font-size: 0.78rem;
  font-weight: 700;
  padding: 0.18rem 0.5rem;
  border-radius: 999px;
  border: 1px solid #454a53;
  background: #252a32;
  color: #bdc1c6;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

.job-status--running {
  background: #1a2a3d;
  border-color: #2f6cb6;
  color: #8ab4f8;
}

.job-status--done {
  background: #1a3a23;
  border-color: #2c8c4a;
  color: #81c995;
}

.job-status--failed {
  background: #3a1f20;
  border-color: #c5302a;
  color: #f8b4b0;
}

.job-status--cancelled {
  background: #2a2415;
  border-color: #6b5a2a;
  color: #fdd663;
}

.job-counters {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.85rem;
  font-size: 0.85rem;
  color: #bdc1c6;
  margin: 0.45rem 0 0.65rem;
}

.job-counter strong {
  font-size: 0.95rem;
  color: #e8eaed;
}

.job-counter--ok strong {
  color: #81c995;
}

.job-counter--err strong {
  color: #f8b4b0;
}

.job-counter--time {
  color: #9aa0a6;
}

.admin-table--compact th,
.admin-table--compact td {
  padding: 0.25rem 0.4rem;
  font-size: 0.8rem;
}

.admin-table--compact tbody td {
  background-color: #17181e;
}

.dup-groups {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
  margin-top: 0.75rem;
  max-height: min(70vh, 720px);
  overflow: auto;
}

.dup-group {
  border: 1px solid #2d333b;
  border-radius: 8px;
  padding: 0.55rem 0.7rem;
  background: #12141a;
}

.dup-group-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.35rem 0.75rem;
  margin-bottom: 0.35rem;
}

.dup-video-list,
.dup-pair-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.28rem;
}

.dup-video,
.dup-pair-list li {
  display: grid;
  grid-template-columns: auto minmax(0, 1.4fr) minmax(0, 1fr);
  gap: 0.35rem 0.55rem;
  align-items: baseline;
  font-size: 0.82rem;
}

.dup-sess {
  color: #8ab4f8;
  font-weight: 600;
}

.dup-name,
.dup-pair-names {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #e8eaed;
}

.dup-tags,
.dup-shared {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #9aa0a6;
  font-size: 0.76rem;
}

.dup-pct {
  color: #fdd663;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.dup-pairs {
  margin-top: 0.45rem;
  color: #bdc1c6;
  font-size: 0.8rem;
}

.dup-pairs summary {
  cursor: pointer;
  user-select: none;
}

.failures-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.35rem;
}

.failures-head .admin-h2 {
  margin: 0;
}

.failures-meta-summary {
  margin: 0 0 0.75rem;
}

.failures-list {
  list-style: none;
  padding: 0;
  margin: 0.35rem 0 0;
  max-height: min(52vh, 400px);
  overflow: auto;
}

.failures-item {
  border: 1px solid #2d333b;
  border-radius: 8px;
  padding: 0.45rem 0.55rem;
  margin-bottom: 0.45rem;
  background: #14161c;
}

.failures-item-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
}

.failures-phase {
  font-size: 0.66rem;
  font-weight: 700;
  padding: 0.08rem 0.42rem;
  border-radius: 4px;
  text-transform: lowercase;
}

.failures-phase--trailers {
  background: color-mix(in srgb, #d97a2a 22%, transparent);
  color: #ffd9b8;
}

.failures-phase--previews {
  background: color-mix(in srgb, #2f6cb6 22%, transparent);
  color: #cfe1f6;
}

.failures-sess {
  font-size: 0.72rem;
  color: #9aa0a6;
}

.failures-file {
  font-family: ui-monospace, 'Cascadia Code', 'Consolas', monospace;
  font-size: 0.8rem;
  color: #cfe1f6;
  margin-top: 0.25rem;
  word-break: break-all;
}

.failures-detail {
  font-size: 0.8rem;
  color: #f8b4b0;
  margin-top: 0.2rem;
  line-height: 1.35;
}

.failures-lib {
  font-size: 0.74rem;
  color: #9aa0a6;
  margin-top: 0.2rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.failures-loading {
  margin-top: 0.35rem;
}

.job-failed-inline {
  list-style: none;
  padding: 0;
  margin: 0.35rem 0 0;
  max-width: 28rem;
}

.job-failed-inline li {
  margin-top: 0.2rem;
}

.job-failed-file {
  display: block;
  font-size: 0.72rem;
  color: #fdd663;
  word-break: break-all;
}

.job-failed-msg {
  display: block;
  font-size: 0.7rem;
  color: #f8b4b0;
  line-height: 1.3;
  word-break: break-word;
}

.job-col-count {
  text-align: right;
  width: 4.5rem;
  font-variant-numeric: tabular-nums;
}

.job-row-title {
  max-width: 32rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.job-td-lib--tall .job-row-title {
  white-space: normal;
  overflow: visible;
  text-overflow: unset;
}

.job-col-kind {
  width: 5.5rem;
}

.kind-pill {
  display: inline-block;
  padding: 0.05rem 0.45rem;
  border-radius: 999px;
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  text-transform: lowercase;
  border: 1px solid transparent;
}

.kind-pill--trailers {
  background: color-mix(in srgb, #d97a2a 25%, transparent);
  color: #ffd9b8;
  border-color: color-mix(in srgb, #d97a2a 60%, transparent);
}

.kind-pill--previews {
  background: color-mix(in srgb, #2f6cb6 25%, transparent);
  color: #cfe1f6;
  border-color: color-mix(in srgb, #2f6cb6 60%, transparent);
}

.job-row--current {
  background: color-mix(in srgb, #2f6cb6 18%, transparent);
}

.job-row--ok td {
  color: #cfe9d4;
}

.job-row--err td {
  color: #f8b4b0;
}

.job-tail-details {
  margin-top: 0.6rem;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.job-tail-summary {
  cursor: pointer;
  font-size: 0.85rem;
  font-weight: 600;
  color: #bdc1c6;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  padding: 0.25rem 0;
}

.job-tail-meta {
  font-weight: 400;
  font-size: 0.78rem;
  color: #9aa0a6;
  display: inline-flex;
  align-items: center;
  gap: 0.65rem;
}

.job-tail-autoscroll {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.78rem;
  cursor: pointer;
}

.job-tail {
  margin-top: 0.35rem;
  white-space: pre;
  max-height: 40vh;
  min-height: 180px;
}

.tail-line {
  display: block;
}

.tail-line--meta {
  color: #8ab4f8;
}

.tail-line--ok {
  color: #81c995;
}

.tail-line--err {
  color: #f8b4b0;
}

.tail-line--proc {
  color: #fdd663;
}

.job-tip {
  font-size: 0.78rem;
  margin-top: 0.5rem;
}
</style>
