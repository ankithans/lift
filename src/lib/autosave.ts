export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error'

type Options<T> = {
  initial: T
  save: (value: T) => Promise<void>
  equal: (a: T, b: T) => boolean
  delay?: number
  retry?: number[]
}

export class Autosaver<T> {
  current: T
  saved: T
  state: SaveState = 'idle'
  private opts: Options<T>
  private readonly listeners = new Set<() => void>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private failures = 0

  via(save: (value: T) => Promise<void>) {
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
    if (this.clean) return this.emit(this.state === 'dirty' ? 'idle' : this.state, true)
    if (this.state !== 'saving') this.emit('dirty', true)
    this.schedule(this.opts.delay ?? 600)
  }

  adopt(value: T) {
    if (!this.clean) return false
    this.current = value
    this.saved = value
    this.emit(this.state, true)
    return true
  }

  flush(): Promise<void> {
    this.cancel()
    if (this.running) return this.running
    if (this.opts.equal(this.current, this.saved)) return Promise.resolve()
    this.running = this.run().finally(() => {
      this.running = null
      this.emit(this.state, true)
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
        await this.opts.save(sending)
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
