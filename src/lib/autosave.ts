export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

type Options<T> = {
  initial: T
  save: (value: T) => Promise<number | void>
  equal: (a: T, b: T) => boolean
  delay?: number
  retry?: number[]
}

export class Autosaver<T> {
  current: T
  saved: T
  state: SaveState = 'idle'
  adopted = 0
  private at = 0
  private offered: { value: T; at: number } | null = null
  private opts: Options<T>
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private failures = 0

  via(save: (value: T) => Promise<number | void>) {
    this.opts = { ...this.opts, save }
  }

  constructor(opts: Options<T>) {
    this.opts = opts
    this.current = opts.initial
    this.saved = opts.initial
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get clean() {
    return this.running === null && this.opts.equal(this.current, this.saved)
  }

  patch(part: Partial<T>) {
    this.current = { ...this.current, ...part }
    if (this.clean) {
      this.emit(this.state === 'dirty' ? 'idle' : this.state, true)
      return this.settle()
    }
    this.emit(this.state === 'saving' ? 'saving' : 'dirty', true)
    this.schedule(this.opts.delay ?? 600)
  }

  offer(value: T, at: number) {
    if (at <= this.at) return
    this.offered = { value, at }
    this.settle()
  }

  private settle() {
    const newer = this.offered
    if (!newer || !this.clean) return
    this.offered = null
    this.at = newer.at
    if (this.opts.equal(newer.value, this.current)) return
    this.current = newer.value
    this.saved = newer.value
    this.adopted++
    this.emit(this.state, true)
  }

  flush(): Promise<void> {
    this.cancel()
    if (this.running) return this.running
    if (this.opts.equal(this.current, this.saved)) return Promise.resolve()
    this.running = this.run().finally(() => {
      this.running = null
      this.emit(this.state, true)
      this.settle()
    })
    return this.running
  }

  dispose() {
    this.cancel()
    this.listeners.clear()
  }

  private async run() {
    while (!this.opts.equal(this.current, this.saved)) {
      const sending = this.current
      this.emit('saving')
      try {
        const at = (await this.opts.save(sending)) ?? null
        if (at !== null) this.at = Math.max(this.at, at)
        if (this.offered && (at === null || this.offered.at <= this.at)) this.offered = null
      } catch {
        this.failures++
        this.emit('error')
        const steps = this.opts.retry ?? [2000, 5000, 15000]
        this.schedule(steps[Math.min(this.failures, steps.length) - 1])
        return
      }
      this.failures = 0
      this.saved = sending
    }
    this.emit('saved')
  }

  private schedule(ms: number) {
    this.cancel()
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, ms)
  }

  private cancel() {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
  }

  private emit(state: SaveState, force = false) {
    if (state === this.state && !force) return
    this.state = state
    this.listeners.forEach((l) => l())
  }
}
