import { useEffect, useMemo, useState } from 'react'
import { Building2 } from 'lucide-react'
import { Link, useSearchParams } from 'react-router'
import { FormSelect } from '@/components/FormSelect'
import { Pagination, paginate } from '@/components/Pagination'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { RdvDialog } from '@/features/calls/RdvDialog'
import { lastMeetingOf } from '@/features/calls/useRdvCalls'
import { useDirectory } from '@/features/directory/DirectoryProvider'
import { useInvitations } from '@/features/meetings/InvitationsProvider'
import { RdvStatusBadge } from '@/features/meetings/RdvStatusBadge'
import { useMarkInvitation } from '@/features/meetings/useMarkInvitation'
import { needsInvitation } from '@/lib/invitation'
import { rdvStatusOf } from '@/lib/rdv-status'
import { formatDateTime } from '@/lib/time'
import { cn } from '@/lib/utils'
import { listMeetingsForOwner, listTeamMeetings } from '@/services/calls.repo'
import { RDV_STATUSES, RDV_STATUS_LABELS, type Call } from '@/types/models'

/** Rendez-vous pris par le BDR (vue admin : toute l'équipe, en lecture seule) : à venir (par défaut) ou passés. */
export function MeetingsPage() {
  const { user } = useAuth()
  const { contacts, accountById, loading, teamView, owners, ownerEmail, refresh } = useDirectory()
  // Filtre BDR dans l'URL (?bdr=…), comme l'Historique
  const [params, setParams] = useSearchParams()
  const bdrParam = teamView ? (params.get('bdr') ?? '') : ''
  // Les fiches contact et compte ouvertes d'ici reviennent sur cette page (avec son filtre)
  const backState = { from: `/meetings${params.size > 0 ? `?${params.toString()}` : ''}` }
  const [meetings, setMeetings] = useState<Call[] | null>(null)
  const [error, setError] = useState(false)
  const [showPast, setShowPast] = useState(false)
  const [statusFilter, setStatusFilter] = useState('') // statut du RDV ('' : tous)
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
    const load = teamView ? listTeamMeetings() : listMeetingsForOwner(user.uid)
    load
      .then((list) => !cancelled && setMeetings(list))
      .catch(() => !cancelled && setError(true))
    return () => {
      cancelled = true
    }
  }, [user, teamView, reloadKey])

  const contactById = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts])

  function contactNameOf(call: Call): string {
    const contact = contactById.get(call.contactId)
    return contact ? `${contact.firstName} ${contact.lastName}` : 'Contact'
  }

  // Une ligne par RDV (appel « RDV pris ») : elle montre son dernier suivi, le détail est dans la fenêtre du RDV
  const { upcoming, past } = useMemo(() => {
    const shown = (meetings ?? []).filter(
      (c) => (!bdrParam || c.ownerId === bdrParam) && (!statusFilter || rdvStatusOf(c) === statusFilter),
    )
    const rows = shown.map((call) => ({ call, meeting: lastMeetingOf(call) }))
    const sorted = rows.sort((a, b) => a.meeting.at.getTime() - b.meeting.at.getTime())
    return {
      upcoming: sorted.filter((r) => r.meeting.at.getTime() >= now),
      past: sorted.filter((r) => r.meeting.at.getTime() < now).reverse(), // les plus récents d'abord
    }
  }, [meetings, bdrParam, statusFilter, now])

  function setBdr(id: string) {
    const next = new URLSearchParams(params)
    if (id) next.set('bdr', id)
    else next.delete('bdr')
    setParams(next, { replace: true })
    setPage(1)
  }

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
        <div className="flex flex-wrap items-center gap-2">
          {teamView && (
            <FormSelect
              className="w-56"
              value={bdrParam}
              onValueChange={setBdr}
              options={owners.map((o) => ({ value: o.id, label: o.label }))}
              emptyLabel="Tous les BDR"
              ariaLabel="BDR"
            />
          )}
          <FormSelect
            className="w-52"
            value={statusFilter}
            onValueChange={(v) => {
              setStatusFilter(v)
              setPage(1)
            }}
            options={RDV_STATUSES.map((s) => ({ value: s, label: RDV_STATUS_LABELS[s] }))}
            emptyLabel="Tous les statuts"
            ariaLabel="Statut du RDV"
          />
          <Button variant="outline" size="sm" onClick={() => setShowPast((v) => !v)}>
            {showPast ? 'Voir les RDV à venir' : `Voir les RDV passés (${past.length})`}
          </Button>
        </div>
      </header>

      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-48">Date du RDV</TableHead>
              {teamView && <TableHead className="hidden lg:table-cell">BDR</TableHead>}
              <TableHead>Contact</TableHead>
              <TableHead className="w-44">Statut du RDV</TableHead>
              <TableHead className="hidden md:table-cell">Notes</TableHead>
              <TableHead className="w-36">Invitation</TableHead>
              <TableHead className="sticky right-0 w-px border-l border-border bg-background text-right">Compte rendu</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pg.items.map(({ call: m, meeting }) => {
              const contact = contactById.get(m.contactId)
              const done = meeting.at.getTime() < now
              const accountId = accountById(m.accountId)?.id ?? (contact?.accountId ? accountById(contact.accountId)?.id : undefined)
              const accountName = accountById(m.accountId)?.name ?? contact?.accountName
              // Report affiché seulement pour un RDV à venir, et si la ligne montre bien le RDV reporté (celui de l'appel)
              const changes = !done && meeting.followUpIndex === null ? (m.meetingHistory ?? []) : []
              const lastChange = changes.reduce<(typeof changes)[number] | null>(
                (latest, c) => (!latest || c.changedAt.toMillis() > latest.changedAt.toMillis() ? c : latest),
                null,
              )
              return (
                // Clic sur la ligne : ouvre la fenêtre du RDV (sauf le nom du contact, la case Invitation et le bouton)
                <TableRow key={m.id} className="group cursor-pointer" onClick={() => setOpenRdv(m)}>
                  {/* Date du RDV, puis date de l'appel en gris ; barre orange à gauche si le RDV a été reporté */}
                  <TableCell className={cn('border-l-4 tabular-nums', lastChange ? 'border-l-amber-500' : 'border-l-transparent')}>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        className="cursor-pointer text-left font-medium hover:underline"
                        onClick={(e) => {
                          e.stopPropagation()
                          setOpenRdv(m)
                        }}
                      >
                        {formatDateTime(meeting.at)}
                      </button>
                      {meeting.number > 1 && (
                        <Badge variant="outline" className="border-sky-400 px-1.5 py-0 text-[11px] font-normal text-sky-700 dark:text-sky-300">
                          R{meeting.number}
                        </Badge>
                      )}
                    </div>
                    {lastChange && (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                        Reporté du {formatDateTime(lastChange.previousAt.toDate())}
                        {changes.length > 1 && ` (×${changes.length})`}
                      </p>
                    )}
                    <p className="text-xs text-muted-foreground">Appel du {formatDateTime(m.calledAt.toDate())}</p>
                  </TableCell>
                  {teamView && (
                    <TableCell className="hidden text-muted-foreground lg:table-cell">{ownerEmail(m.ownerId) ?? '—'}</TableCell>
                  )}
                  {/* Comme Ma Journée : nom + statut, puis compte · poste */}
                  <TableCell>
                    {contact ? (
                      <>
                        <div className="flex items-center gap-1.5">
                          <Link to={`/contacts/${contact.id}`} state={backState} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                            {contact.firstName} {contact.lastName}
                          </Link>
                          <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
                            {contact.status}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {accountName &&
                            (accountId ? (
                              <Link
                                to={`/accounts/${accountId}`}
                                state={backState}
                                className="font-medium text-foreground hover:underline"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Building2 className="mr-1 inline size-3 align-[-2px]" aria-hidden />
                                {accountName}
                              </Link>
                            ) : (
                              <span className="font-medium text-foreground">
                                <Building2 className="mr-1 inline size-3 align-[-2px]" aria-hidden />
                                {accountName}
                              </span>
                            ))}
                          {accountName && contact.title && ' · '}
                          {contact.title && <span className="italic">{contact.title}</span>}
                        </p>
                      </>
                    ) : (
                      <span className="text-muted-foreground">Contact introuvable</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <RdvStatusBadge status={rdvStatusOf(m)} />
                  </TableCell>
                  <TableCell className="hidden max-w-xs md:table-cell">
                    <p className="line-clamp-1 text-sm text-muted-foreground">
                      {meeting.number > 1 && meeting.description ? meeting.description : (m.notes ?? '')}
                    </p>
                  </TableCell>
                  {/* Invitation suivie sur le premier RDV de l'appel */}
                  <TableCell>
                    <label
                      onClick={(e) => e.stopPropagation()}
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
                  </TableCell>
                  {/* Colonne fixée à droite, comme « Logger » dans Ma Journée */}
                  <TableCell className="sticky right-0 border-l border-border bg-background text-right group-hover:bg-muted">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={(e) => {
                        e.stopPropagation()
                        setOpenRdv(m)
                      }}
                    >
                      {meeting.compteRendu ? 'Voir le CR' : teamView ? 'Voir' : done ? 'Faire le CR' : 'Préparer le CR'}
                    </Button>
                  </TableCell>
                </TableRow>
              )
            })}
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={teamView ? 7 : 6} className="py-10 text-center text-muted-foreground">
                  {error
                    ? 'Rendez-vous indisponibles pour le moment.'
                    : meetings === null || loading
                      ? 'Chargement…'
                      : showPast
                        ? 'Aucun rendez-vous passé.'
                        : teamView
                          ? 'Aucun rendez-vous à venir.'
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
          contact={contactById.get(openRdv.contactId) ?? null}
          done={openRdv.meetingAt!.toMillis() < now}
          onSaved={() => {
            setReloadKey((k) => k + 1)
            void refresh() // le statut du contact a pu changer avec le statut du RDV
            reloadInvitations() // un report de RDV peut changer les invitations à envoyer
          }}
          readOnly={teamView}
        />
      )}
    </section>
  )
}
