import { useState } from 'react'
import { Sheet } from './Sheet'

export type TrainingDeletion = {
  title: string
  detail: string
  remove: () => Promise<unknown>
}

export function TrainingDelete({ selection, close }: { selection: TrainingDeletion; close: () => void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const confirm = async () => {
    if (busy) return
    setBusy(true)
    setFailed(false)
    try {
      await selection.remove()
      close()
    } catch {
      setFailed(true)
      setBusy(false)
    }
  }

  return (
    <Sheet
      open
      onClose={() => {
        if (!busy) close()
      }}
      title={selection.title}
    >
      <p className="text-muted">{selection.detail}</p>
      {failed && (
        <p role="alert" className="mt-3 text-danger">
          Couldn’t delete this entry. Please try again.
        </p>
      )}
      <div className="mt-5 grid grid-cols-2 gap-2 pb-2">
        <button className="btn btn-secondary" onClick={close} disabled={busy}>
          Cancel
        </button>
        <button className="btn bg-danger/15 text-danger" onClick={confirm} disabled={busy}>
          {busy ? 'Deleting…' : 'Delete'}
        </button>
      </div>
    </Sheet>
  )
}
