import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from 'convex/react'
import { Info, Tv, UserPlus, Users } from 'lucide-react'
import { useRef, useState } from 'react'
import { api } from '../../../../convex/_generated/api'
import type { Id } from '../../../../convex/_generated/dataModel'
import { partnerInitial } from '../../../../shared/partners'
import { Empty } from '#/components/Empty'
import { PageHeader } from '#/components/PageHeader'
import { DisplaysSheet } from '#/components/partners/DisplaysSheet'
import { HeadToHead } from '#/components/partners/HeadToHead'
import { InviteSheet, ScoringSheet } from '#/components/partners/InviteSheet'
import { pairOf } from '#/components/partners/pair'
import { BOARD_EVERY_MS, Initial, Medal, WeekRows, WeekStrip, type Overview } from '#/components/partners/parts'
import { errorText } from '#/lib/errors'
import { AcceptSheet, NeverShared, PartnerSheet } from '#/components/partners/ShareSheets'
import { timeBucket, useLatest } from '#/lib/hooks/latest'
import { toast } from '#/lib/toast'
import { useNow } from '#/lib/useNow'

export const Route = createFileRoute('/_app/partners/')({
  head: () => ({ meta: [{ title: 'Partners · Lift' }] }),
  component: PartnersPage,
})

type Incoming = Overview['incoming'][number]
type Tab = 'today' | 'week'
const TABS: { id: Tab; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Week' },
]
const DAY_MS = 24 * 3600_000

function PartnersPage() {
  const now = useNow(60_000)
  const overview = useQuery(api.partners.overview, {})
  const board = useLatest(useQuery(api.partners.scoreboard, { at: timeBucket(now, BOARD_EVERY_MS) }))
  const answer = useMutation(api.partners.answer)
  const cancel = useMutation(api.partners.cancelInvite)
  const [tab, setTab] = useState<Tab>('today')
  const [sheet, setSheet] = useState<null | 'invite' | 'scoring' | 'displays'>(null)
  const [accepting, setAccepting] = useState<Incoming | null>(null)
  const [openId, setOpenId] = useState<Id<'users'> | null>(null)
  const [turn, setTurn] = useState(0)
  const touch = useRef<{ x: number; y: number } | null>(null)

  const respond = async (invite: Incoming, accept: boolean, share: Parameters<typeof answer>[0]['share'] = []) => {
    await answer({ inviteId: invite.inviteId, accept, share })
    setAccepting(null)
    toast(accept ? `You and ${invite.fromName} are partners` : 'Invite dismissed')
  }
  const dismiss = (invite: Incoming) =>
    respond(invite, false).catch((e: unknown) => toast(errorText(e), { tone: 'error' }))
  const takeBack = (inviteId: Id<'partnerInvites'>) =>
    cancel({ inviteId }).then(
      () => toast('Invite cancelled'),
      (e: unknown) => toast(errorText(e), { tone: 'error' }),
    )

  const partners = overview?.partners ?? []
  const pair = board ? pairOf(board.people, turn) : null
  const swipe = (dx: number, dy: number) => {
    const count = pair?.others.length ?? 0
    if (count < 2 || Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 2) return
    setTurn((t) => (((t + (dx < 0 ? 1 : -1)) % count) + count) % count)
  }
  const nothing =
    overview !== undefined && partners.length === 0 && overview.incoming.length === 0 && overview.outgoing.length === 0

  return (
    <main className="page">
      <PageHeader
        title="Partners"
        back="/settings"
        subtitle="Who did what today. You each choose what the other sees."
        action={
          <>
            <button
              type="button"
              className="icon-btn"
              aria-label="Big screens"
              data-testid="partners-displays"
              onClick={() => setSheet('displays')}
            >
              <Tv className="size-5" />
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Invite a partner"
              data-testid="partners-invite"
              onClick={() => setSheet('invite')}
            >
              <UserPlus className="size-5" />
            </button>
          </>
        }
      />

      {overview === undefined || board === undefined ? null : nothing ? (
        <Empty
          icon={Users}
          title="Better with a partner"
          body="Invite someone who already uses Lift and see who did what today. Nothing is shared until each of you switches it on."
          action={
            <button
              type="button"
              className="btn btn-primary"
              data-testid="partners-empty-invite"
              onClick={() => setSheet('invite')}
            >
              Invite a partner
            </button>
          }
        />
      ) : (
        <div className="space-y-6">
          {overview.incoming.length > 0 && (
            <section data-testid="partners-incoming">
              <h2 className="mb-2 text-caption font-[650] text-muted">Invites</h2>
              <ul className="space-y-2">
                {overview.incoming.map((invite, i) => (
                  <li key={invite.inviteId} className="rounded-[20px] bg-surface p-4">
                    <div className="flex items-center gap-3">
                      <Initial person={{ initial: partnerInitial(invite.fromName) }} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-callout font-[650] text-ink">{invite.fromName}</div>
                        <div className="truncate text-caption text-muted">
                          {invite.fromEmail ?? 'Wants to be your partner'}
                        </div>
                      </div>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        className="btn btn-secondary h-11 flex-1"
                        data-testid={`partners-not-now-${i}`}
                        onClick={() => void dismiss(invite)}
                      >
                        Not now
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary h-11 flex-1"
                        data-testid={`partners-accept-${i}`}
                        onClick={() => setAccepting(invite)}
                      >
                        Accept
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {partners.length > 0 && (
            <section>
              <div role="tablist" aria-label="Scoreboard" className="mb-4 flex rounded-full bg-surface p-1">
                {TABS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === t.id}
                    data-testid={`partners-tab-${t.id}`}
                    onClick={() => setTab(t.id)}
                    className={`h-9 flex-1 rounded-full text-callout font-[650] ${
                      tab === t.id ? 'bg-raised text-ink' : 'text-muted'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              {board.hint && (
                <p
                  className="mb-3 rounded-2xl bg-surface px-4 py-3 text-caption text-muted"
                  data-testid="partners-hint"
                >
                  {board.hint}
                </p>
              )}
              {tab === 'today' ? (
                pair?.them && (
                  <div
                    data-testid="partners-board"
                    onTouchStart={(e) => {
                      touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
                    }}
                    onTouchEnd={(e) => {
                      const from = touch.current
                      touch.current = null
                      if (from) swipe(e.changedTouches[0].clientX - from.x, e.changedTouches[0].clientY - from.y)
                    }}
                  >
                    {pair.others.length > 1 && (
                      <div
                        role="tablist"
                        aria-label="Partner"
                        className="-mx-5 mb-1 flex gap-2 overflow-x-auto px-5 pb-1 lg:mx-0 lg:px-0"
                        data-testid="partners-pager"
                      >
                        {pair.others.map((p, i) => (
                          <button
                            key={p.id}
                            type="button"
                            role="tab"
                            aria-selected={p.id === pair.them?.id}
                            data-testid={`partners-chip-${i}`}
                            onClick={() => setTurn(i)}
                            className={`press flex h-10 shrink-0 items-center gap-2 rounded-full pl-1.5 pr-3 text-caption font-[650] ${
                              p.id === pair.them?.id ? 'bg-raised text-ink' : 'bg-surface text-muted'
                            }`}
                          >
                            <Medal rank={p.rank} />
                            {p.name}
                            <span className="num text-subtle">{p.score ?? '–'}</span>
                          </button>
                        ))}
                      </div>
                    )}
                    <HeadToHead
                      me={pair.me}
                      them={pair.them}
                      onOpenThem={() => setOpenId(pair.them?.id ?? null)}
                      onScore={() => setSheet('scoring')}
                    />
                    {pair.others.length > 1 && (
                      <p className="mt-3 text-center text-caption text-subtle">
                        Swipe, or tap a name above, to compare with someone else.
                      </p>
                    )}
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  <WeekStrip board={board} />
                  <WeekRows board={board} />
                  <p className="text-center text-caption text-subtle">
                    A finished day goes to its top score. Today shows who leads so far.
                  </p>
                </div>
              )}
            </section>
          )}

          {overview.outgoing.length > 0 && (
            <section data-testid="partners-outgoing">
              <h2 className="mb-2 text-caption font-[650] text-muted">Waiting for an answer</h2>
              <ul className="overflow-hidden rounded-[20px] bg-surface">
                {overview.outgoing.map((invite, i) => (
                  <li
                    key={invite.inviteId}
                    className={`flex min-h-[60px] items-center gap-3 px-4 ${i === 0 ? '' : 'border-t border-line'}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-callout font-[600] text-ink">{invite.to}</div>
                      <div className="text-caption text-muted">
                        Open for {Math.max(1, Math.ceil((invite.expiresAt - now) / DAY_MS))} more days
                      </div>
                    </div>
                    <button
                      type="button"
                      className="h-10 px-2 text-caption font-[650] text-danger"
                      data-testid={`partners-cancel-${i}`}
                      onClick={() => void takeBack(invite.inviteId)}
                    >
                      Cancel
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="space-y-3">
            <button
              type="button"
              className="press flex min-h-11 w-full items-center justify-center gap-2 text-callout font-[600] text-muted"
              data-testid="partners-how"
              onClick={() => setSheet('scoring')}
            >
              <Info className="size-4" /> How scoring works
            </button>
            <NeverShared />
          </section>
        </div>
      )}

      <InviteSheet open={sheet === 'invite'} onClose={() => setSheet(null)} />
      <ScoringSheet open={sheet === 'scoring'} onClose={() => setSheet(null)} />
      <DisplaysSheet open={sheet === 'displays'} onClose={() => setSheet(null)} overview={overview} />
      <AcceptSheet
        invite={accepting ? { key: accepting.inviteId, fromName: accepting.fromName } : null}
        onClose={() => setAccepting(null)}
        onAccept={(share) => (accepting ? respond(accepting, true, share) : Promise.resolve())}
        onDecline={() => (accepting ? respond(accepting, false) : Promise.resolve())}
      />
      <PartnerSheet partner={partners.find((p) => p.id === openId) ?? null} onClose={() => setOpenId(null)} />
    </main>
  )
}
