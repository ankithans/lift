import { Link, createFileRoute } from '@tanstack/react-router'
import { NotebookPen, Plus } from 'lucide-react'
import { Empty } from '#/components/Empty'

export const Route = createFileRoute('/_app/notes/')({
  component: () => (
    <div className="grid h-dvh place-items-center" data-testid="notes-blank">
      <Empty
        icon={NotebookPen}
        title="Pick a note, or start one"
        body="Type # for a heading, - for a list, [] for a checklist, or / for every block. It saves as you write."
        action={
          <Link to="/notes/$id" params={{ id: 'new' }} className="btn btn-primary btn-sm">
            <Plus className="size-4" /> New note
          </Link>
        }
      />
    </div>
  ),
})
