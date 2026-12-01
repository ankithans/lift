export async function bestEffort<T>(pending: Promise<T>, why: string): Promise<T | null> {
  try {
    return await pending
  } catch (e) {
    console.warn(`${why}: ${e instanceof Error ? e.message : String(e)}`)
    return null
  }
}
