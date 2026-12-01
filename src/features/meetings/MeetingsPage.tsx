import { useEffect, useMemo, useState } from 'react'
import { Building2 } from 'lucide-react'
import { Link } from 'react-router'
import { Pagination, paginate } from '@/components/Pagination'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { RdvDialog } from '@/features/calls/RdvDialog'
import { meetingsOf } from '@/features/calls/useRdvCalls'
import { useDirectory } from '@/features/directory/DirectoryProvider'
import { useInvitations } from '@/features/meetings/InvitationsProvider'
import { useMarkInvitation } from '@/features/meetings/useMarkInvitation'
import { needsInvitation } from '@/lib/invitation'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { listMeetingsForOwner } from '@/services/calls.repo'
import type { Call } from '@/types/models'

/** Rendez-vous pris par le BDR : à venir (par défaut) ou passés. Toutes les infos sont dans la ligne. */
export function MeetingsPage() {
  const { user } = useAuth()
  const { contacts, accountById, loading, teamView } = useDirectory()
  const [meetings, setMeetings] = useState<Call[] | null>(null)
  const [error, setError] = useState(false)
  const [showPast, setShowPast] = useState(false)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(25)
  const [reloadKey, setReloadKey] = useState(0) // rechargé après l'enregistrement d'un compte rendu
  const [openRdv, setOpenRdv] = useState<Call | null>(null) // RDV dont le détail est ouvert
  const [now] = useState(() => Date.now()) // heure d'ouverture : sépare RDV à venir et passés
  const { mark, busyId } = useMarkInvitation(() => setReloadKey((k) => k + 1))
  const { reload: reloadInvitations } = useInvitations()

  useEffect(() => {
    if (!user) return
    let cancelled = false
    listMeetingsForOwner(user.uid)
      .then((list) => !cancelled && setMeetings(list))
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [user, reloadKey])

  const contactById = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts])

  function contactNameOf(call: Call): string {
    const contact = contactById.get(call.contactId)
    return contact ? `${contact.firstName} ${contact.lastName}` : 'Contact'
  }

  // Une ligne par RDV : le premier RDV et chacun de ses RDV de suivi
  const { upcoming, past } = useMemo(() => {
    const rows = (meetings ?? []).flatMap((call) => meetingsOf(call).map((meeting) => ({ call, meeting })))
    const sorted = rows.sort((a, b) => a.meeting.at.getTime() - b.meeting.at.getTime())
    return {
      upcoming: sorted.filter((r) => r.meeting.at.getTime() >= now),
      past: sorted.filter((r) => r.meeting.at.getTime() < now).reverse(), // les plus récents d'abord
    }
  }, [meetings, now])

  const visible = showPast ? past : upcoming
  const pg = paginate(visible, page, pageSize)

  return (
    <section className="flex h-full min-h-0 flex-col gap-4">
      <header className="flex shrink-0 flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Rendez-vous</h1>
          <p className="text-sm text-muted-foreground">
            {meetings === null ? '—' : `${upcoming.length} à venir · ${past.length} passé${past.length > 1 ? 's' : ''}`}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setShowPast((v) => !v)}>
          {showPast ? 'Voir les RDV à venir' : `Voir les RDV passés (${past.length})`}
        </Button>
      </header>

      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-48">Date du RDV</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead className="hidden md:table-cell">Notes</TableHead>
              <TableHead className="w-36">Invitation</TableHead>
              <TableHead className="sticky right-0 w-px border-l border-border bg-background text-right">Compte rendu</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pg.items.map(({ call: m, meeting }) => {
              const contact = contactById.get(m.contactId)
              const done = meeting.at.getTime() < now
              const accountName = accountById(m.accountId)?.name ?? contact?.accountName
              return (
                <TableRow key={`${m.id}-${meeting.number}`} className="group">
                  {/* Date du RDV, puis date de l'appel en gris */}
                  <TableCell className="tabular-nums">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className="cursor-pointer text-left font-medium hover:underline"
                        onClick={() => setOpenRdv(m)}
                      >
                        {formatDateTime(meeting.at)}
                      </button>
                      {meeting.number > 1 && (
                        <Badge variant="outline" className="border-sky-400 px-1.5 py-0 text-[11px] font-normal text-sky-700 dark:text-sky-300">
                          Suivi n°&nbsp;{meeting.number}
                        </Badge>
                      )}
                      {meeting.number === 1 && m.meetingHistory && m.meetingHistory.length > 0 && (
                        <Badge variant="outline" className="border-amber-400 px-1.5 py-0 text-[11px] font-normal text-amber-700 dark:text-amber-300">
                          Reporté
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">Appel du {formatDateTime(m.calledAt.toDate())}</p>
                  </TableCell>
                  {/* Comme Ma Journée : nom + statut, puis compte · poste */}
                  <TableCell>
                    {contact ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <Link to={`/contacts/${contact.id}`} className="font-medium hover:underline">
                            {contact.firstName} {contact.lastName}
                          </Link>
                          <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
                            {contact.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {accountName && (
                            <span className="font-medium text-foreground">
                              <Building2 className="mr-1 inline size-3 align-[-2px]" aria-hidden />
                              {accountName}
                            </span>
                          )}
                          {accountName && contact.title && ' · '}
                          {contact.title && <span className="italic">{contact.title}</span>}
                        </p>
                      </>
                    ) : (
                      <span className="text-muted-foreground">Contact introuvable</span>
                    )}
                  </TableCell>
                  <TableCell className="hidden max-w-xs md:table-cell">
                    <p className="line-clamp-2 whitespace-pre-line text-sm text-muted-foreground">
                      {meeting.number > 1 ? (meeting.description ?? '') : (m.notes ?? '')}
                    </p>
                  </TableCell>
                  {/* Invitation suivie sur le premier RDV seulement */}
                  <TableCell>
                    {meeting.number === 1 && (
                      <label
                        className={cn(
                          'flex cursor-pointer items-center gap-1.5 text-xs whitespace-nowrap',
                          needsInvitation(m, now) ? 'font-medium text-red-700 dark:text-red-300' : 'text-muted-foreground',
                        )}
                      >
                        <Checkbox
                          checked={!!m.invitationSentAt}
                          disabled={teamView || busyId === m.id}
                          onCheckedChange={(checked) => void mark(m.id, checked === true)}
                        />
                        {busyId === m.id ? 'Enregistrement…' : m.invitationSentAt ? 'Envoyée' : 'À envoyer'}
                      </label>
                    )}
                  </TableCell>
                  {/* Colonne fixée à droite, comme « Logger » dans Ma Journée */}
                  <TableCell className="sticky right-0 border-l border-border bg-background text-right group-hover:bg-muted">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => setOpenRdv(m)}
                    >
                      {meeting.compteRendu ? 'Voir le CR' : done ? 'Faire le CR' : 'Préparer le CR'}
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-muted-foreground">
                  {error
                    ? 'Rendez-vous indisponibles pour le moment.'
                    : meetings === null || loading
                      ? 'Chargement…'
                      : showPast
                        ? 'Aucun rendez-vous passé.'
                        : 'Aucun rendez-vous à venir. Pour en ajouter un, loggez un appel avec le résultat « RDV pris ».'}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <Pagination
        page={pg.page}
        pageCount={pg.pageCount}
        from={pg.from}
        to={pg.to}
        total={pg.total}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size)
          setPage(1)
        }}
      />

      {openRdv && (
        <RdvDialog
          open
          onOpenChange={(open) => !open && setOpenRdv(null)}
          call={openRdv}
          contactName={contactNameOf(openRdv)}
          done={openRdv.meetingAt!.toMillis() < now}
          onSaved={() => {
            setReloadKey((k) => k + 1)
            reloadInvitations() // un report de RDV peut changer les invitations à envoyer
          }}
        />
      )}
    </section>
  )
}
