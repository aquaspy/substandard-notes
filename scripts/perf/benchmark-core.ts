/**
 * Shared DOM + requestAnimationFrame benchmark for Tauri and Electron.
 *
 * This file is compiled separately and injected only by the opt-in benchmark
 * harness. It intentionally has no Tauri or Electron imports: the Electron CDP
 * harness injects this exact compiled file, while the Tauri wrapper supplies the
 * same options and a reporter callback.
 */

export type BenchmarkOptions = {
  expectedNotes: number
  switches: number
  typingChars: number
  idleMs: number
  offline: boolean
  timeoutMs: number
}

export type BenchmarkEvent = {
  type: 'installed' | 'app-ready' | 'idle' | 'switch-complete' | 'typing-complete' | 'done' | 'error'
  atMs: number
  [key: string]: unknown
}

export type DomBenchmarkApi = {
  start: (options: BenchmarkOptions) => void
}

type Reporter = (event: BenchmarkEvent) => void

type NoteRecord = {
  uuid: string
  text?: string
}

type ItemListController = {
  completedFullSync: boolean
  notes: NoteRecord[]
  selectedUuids?: Set<string>
}

type BenchmarkApplication = {
  itemListController: ItemListController
  syncStatusController: {
    inProgress: boolean
    errorMessage?: string
  }
}

type ApplicationGroup = {
  primaryApplication?: BenchmarkApplication
}

type ReadyState = {
  app: BenchmarkApplication
  editor: HTMLTextAreaElement
  notes: Map<string, string>
  selectedUuid: string
}

type FrameValue<T> = {
  value: T
  atMs: number
}

declare global {
  interface Window {
    __SN_BENCH_OPTIONS__?: BenchmarkOptions
    __SN_BENCH_REPORT__?: Reporter
    __SN_DOM_BENCH__?: DomBenchmarkApi
  }
}

const INSTALLED_AT_MS = performance.now()
const INSTALLED_READY_STATE = document.readyState
const LONG_NOTE_MIN_CHARS = 45_000
const SHORT_NOTE_MAX_CHARS = 2_000
const MEDIUM_NOTE_MIN_CHARS = 3_000
const INPUT_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

let started = false

function report(event: BenchmarkEvent): void {
  try {
    window.__SN_BENCH_REPORT__?.(event)
  } catch (error) {
    console.error('benchmark reporter failed', error)
  }
}

function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve))
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForValue<T>(
  predicate: () => T | null | undefined | false,
  timeoutMs: number,
  label: string,
): Promise<FrameValue<T>> {
  const deadline = performance.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const poll = (atMs: number) => {
      try {
        const value = predicate()
        if (value) {
          resolve({ value, atMs })
          return
        }
        if (performance.now() >= deadline) {
          reject(new Error(`timed out waiting for ${label}`))
          return
        }
        requestAnimationFrame(poll)
      } catch (error) {
        reject(error)
      }
    }
    requestAnimationFrame(poll)
  })
}

function application(): BenchmarkApplication | undefined {
  return (window as unknown as { mainApplicationGroup?: ApplicationGroup }).mainApplicationGroup
    ?.primaryApplication
}

function visibleEditor(): HTMLTextAreaElement | null {
  const editor = document.getElementById('note-text-editor')
  if (!(editor instanceof HTMLTextAreaElement) || editor.getClientRects().length === 0) {
    return null
  }
  return editor
}

function noteMap(app: BenchmarkApplication): Map<string, string> {
  return new Map(app.itemListController.notes.map((note) => [note.uuid, note.text ?? '']))
}

function readyState(expectedNotes: number, offline: boolean): ReadyState | null {
  const app = application()
  const editor = visibleEditor()
  if (!app || !editor || app.itemListController.notes.length < expectedNotes) {
    return null
  }

  if (
    !offline &&
    (!app.itemListController.completedFullSync || app.syncStatusController.inProgress)
  ) {
    return null
  }

  const notes = noteMap(app)
  const selectedElement = document.querySelector<HTMLElement>(
    '#notes-scrollable .content-list-item.selected',
  )
  const selectedUuid =
    selectedElement?.id || app.itemListController.selectedUuids?.values().next().value
  if (!selectedUuid || !notes.has(selectedUuid)) {
    return null
  }

  // Waiting for the selected note's exact text avoids marking APP_READY after the
  // list appears but before the editor has decoded and displayed that note.
  if (editor.value !== notes.get(selectedUuid)) {
    return null
  }

  if (!document.querySelector('#notes-scrollable .content-list-item')) {
    return null
  }

  return { app, editor, notes, selectedUuid }
}

function renderedNoteElements(notes: Map<string, string>): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('#notes-scrollable .content-list-item'),
  ).filter((element) => notes.has(element.id))
}

async function clickAndWait(
  element: HTMLElement,
  expectedText: string,
  timeoutMs: number,
): Promise<number> {
  const startedAt = performance.now()
  element.click()
  const frame = await waitForValue(
    () => {
      const editor = visibleEditor()
      return editor?.value === expectedText && element.classList.contains('selected')
        ? editor
        : null
    },
    timeoutMs,
    `note ${element.id}`,
  )
  return frame.atMs - startedAt
}

async function runSwitches(options: BenchmarkOptions, state: ReadyState): Promise<void> {
  const elements = renderedNoteElements(state.notes)
  const longNotes = elements.filter(
    (element) => (state.notes.get(element.id)?.length ?? 0) >= LONG_NOTE_MIN_CHARS,
  )
  const shortNotes = elements.filter(
    (element) => (state.notes.get(element.id)?.length ?? 0) <= SHORT_NOTE_MAX_CHARS,
  )
  if (longNotes.length === 0 || shortNotes.length === 0) {
    throw new Error(
      `benchmark requires rendered short and long notes; got ${shortNotes.length} short and ${longNotes.length} long`,
    )
  }

  const latenciesMs: number[] = []
  let previousUuid = state.selectedUuid
  for (let index = 0; index < options.switches; index++) {
    const pool = index % 2 === 0 ? longNotes : shortNotes
    const poolIndex = Math.floor(index / 2) % pool.length
    let target = pool[poolIndex]
    if (target.id === previousUuid && pool.length > 1) {
      target = pool[(poolIndex + 1) % pool.length]
    }
    if (target.id === previousUuid) {
      throw new Error(`cannot alternate away from the only rendered note ${target.id}`)
    }

    const expectedText = state.notes.get(target.id)
    if (expectedText === undefined) {
      throw new Error(`note text disappeared for ${target.id}`)
    }
    latenciesMs.push(await clickAndWait(target, expectedText, options.timeoutMs))
    previousUuid = target.id
    // Do not include inter-sample settling in the click -> editor -> rAF sample.
    await nextFrame()
  }

  report({
    type: 'switch-complete',
    atMs: performance.now(),
    latenciesMs,
    longCandidates: longNotes.length,
    shortCandidates: shortNotes.length,
    renderedCandidates: elements.length,
  })
}

type TypingResult = {
  noteUuid: string
  initialChars: number
  latenciesMs: number[]
  frameIntervalsMs: number[]
  framesOver16_7: number
  framesOver50: number
  inputSamplesOver16_7: number
  inputSamplesOver50: number
}

async function runTypingBurst(
  element: HTMLElement,
  initialText: string,
  options: BenchmarkOptions,
): Promise<TypingResult> {
  await clickAndWait(element, initialText, options.timeoutMs)
  await nextFrame()

  const valueSetter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )?.set
  if (!valueSetter) {
    throw new Error('HTMLTextAreaElement value setter is unavailable')
  }

  let expectedText = initialText
  const latenciesMs: number[] = []
  const frameTimes: number[] = []
  for (let index = 0; index < options.typingChars; index++) {
    const editor = visibleEditor()
    if (!editor) {
      throw new Error('editor disappeared during typing burst')
    }
    editor.focus()
    const character = INPUT_ALPHABET[index % INPUT_ALPHABET.length]
    expectedText += character
    const startedAt = performance.now()
    valueSetter.call(editor, expectedText)
    editor.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        cancelable: false,
        data: character,
        inputType: 'insertText',
      }),
    )

    const atMs = await nextFrame()
    if (visibleEditor()?.value !== expectedText) {
      throw new Error(`editor rejected deterministic input at character ${index}`)
    }
    latenciesMs.push(atMs - startedAt)
    frameTimes.push(atMs)
  }

  const frameIntervalsMs = frameTimes
    .slice(1)
    .map((atMs, index) => atMs - frameTimes[index])
  return {
    noteUuid: element.id,
    initialChars: initialText.length,
    latenciesMs,
    frameIntervalsMs,
    framesOver16_7: frameIntervalsMs.filter((value) => value > 16.7).length,
    framesOver50: frameIntervalsMs.filter((value) => value > 50).length,
    inputSamplesOver16_7: latenciesMs.filter((value) => value > 16.7).length,
    inputSamplesOver50: latenciesMs.filter((value) => value > 50).length,
  }
}

async function runTyping(options: BenchmarkOptions, state: ReadyState): Promise<void> {
  const elements = renderedNoteElements(state.notes)
  const medium = elements.find((element) => {
    const length = state.notes.get(element.id)?.length ?? 0
    return length >= MEDIUM_NOTE_MIN_CHARS && length < LONG_NOTE_MIN_CHARS
  })
  const long = elements.find(
    (element) => (state.notes.get(element.id)?.length ?? 0) >= LONG_NOTE_MIN_CHARS,
  )
  if (!medium || !long) {
    throw new Error('benchmark requires rendered medium and long notes for typing')
  }

  const mediumText = state.notes.get(medium.id)
  const longText = state.notes.get(long.id)
  if (mediumText === undefined || longText === undefined) {
    throw new Error('typing note text is unavailable')
  }

  const mediumResult = await runTypingBurst(medium, mediumText, options)
  const longResult = await runTypingBurst(long, longText, options)
  report({
    type: 'typing-complete',
    atMs: performance.now(),
    medium: mediumResult,
    long: longResult,
  })
}

async function run(options: BenchmarkOptions): Promise<void> {
  report({
    type: 'installed',
    atMs: INSTALLED_AT_MS,
    readyState: INSTALLED_READY_STATE,
    options,
  })

  const initial = await waitForValue(
    () => readyState(options.expectedNotes, options.offline),
    options.timeoutMs,
    'application ready',
  )
  // APP_READY means the selected editor content has also had a paint opportunity.
  await nextFrame()
  const ready = readyState(options.expectedNotes, options.offline) ?? initial.value
  report({
    type: 'app-ready',
    atMs: performance.now(),
    notes: ready.app.itemListController.notes.length,
    renderedNotes: renderedNoteElements(ready.notes).length,
    editorChars: ready.editor.value.length,
    completedFullSync: ready.app.itemListController.completedFullSync,
    syncInProgress: ready.app.syncStatusController.inProgress,
    syncError: ready.app.syncStatusController.errorMessage ?? null,
    offline: options.offline,
  })

  if (options.idleMs > 0) {
    await delay(options.idleMs)
  }
  report({ type: 'idle', atMs: performance.now(), idleMs: options.idleMs })

  const current = readyState(options.expectedNotes, options.offline)
  if (!current) {
    throw new Error('application is no longer ready after idle')
  }
  await runSwitches(options, current)
  await runTyping(options, current)
  report({
    type: 'done',
    atMs: performance.now(),
    notes: current.app.itemListController.notes.length,
    completedFullSync: current.app.itemListController.completedFullSync,
    syncInProgress: current.app.syncStatusController.inProgress,
  })
}

function start(options: BenchmarkOptions): void {
  if (started) {
    throw new Error('benchmark start called more than once')
  }
  started = true
  void run(options).catch((error: unknown) => {
    report({
      type: 'error',
      atMs: performance.now(),
      message: error instanceof Error ? error.message : String(error),
    })
  })
}

window.__SN_DOM_BENCH__ = { start }
