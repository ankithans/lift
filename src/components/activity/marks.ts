type Mark = { id: string; by: string }

export const marksArgs = (day: number) => ({ earlier: { before: day }, today: { from: day } })

export const byAgent = (earlier: Mark[] | undefined, today: Mark[] | undefined) =>
  earlier && today && new Map([...earlier, ...today].map((m) => [m.id, m.by]))
