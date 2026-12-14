import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { FormSelect } from '@/components/FormSelect'
import { RichTextEditor, RichTextView } from '@/components/RichTextEditor'
import { RdvStatusBadge } from '@/features/meetings/RdvStatusBadge'
import { rdvDateOf } from '@/features/calls/useRdvCalls'
import { contactStatusFor, rdvStatusOf } from '@/lib/rdv-status'
import { richTextLength } from '@/lib/rich-text'
import { cn } from '@/lib/utils'
import { formatDate, formatDateTime, formatTime, toDateTimeInput } from '@/lib/time'
import {
  CallInputError,
  FOLLOW_UP_DESCRIPTION_MAX,
  MAX_FOLLOW_UPS,
  addFollowUpMeeting,
  rescheduleFollowUp,
  rescheduleMeeting,
  saveRdvDetails,
  type FollowUpInput,
} from '@/services/calls.repo'
import { RDV_STATUSES, RDV_STATUS_COMMENT_MAX, RDV_STATUS_LABELS, type Call, type Contact, type MeetingChange, type RdvStatus } from '@/types/models'

// RDV de suivi en cours de saisie : la date reste au format du champ datetime-local
// orderAt : date utilisée pour le tri, figée à l'ouverture ou à l'ajout (les cartes ne bougent pas pendant la saisie)
// savedAt : date enregistrée ; si la date saisie diffère, l'enregistrement compte comme un report
type FollowUpDraft = Omit<FollowUpInput, 'meetingAt' | 'savedAt'> & { meetingInput: string; orderAt: number; savedAt: FollowUpInput['savedAt'] }

const FIRST_KEY = 'premier'
const followUpKey = (f: FollowUpDraft) => `suivi-${f.createdAt.toMillis()}`

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  call: Call
  contactName: string
  contact: Contact | null // pour mettre à jour son statut selon le statut du RDV
  done: boolean // le RDV est passé
  onSaved: () => void
  readOnly?: boolean // vue admin : consultation seule, aucune écriture
}

/** Détail d'un RDV : date, notes de l'appel et compte rendu à rédiger après le rendez-vous. */
export function RdvDialog({ open, onOpenChange, call, contactName, contact, done, onSaved, readOnly = false }: Props) {
  const [rdvStatus, setRdvStatus] = useState<RdvStatus>(rdvStatusOf(call))
  const [statusComment, setStatusComment] = useState('')
  const statusChanged = rdvStatus !== rdvStatusOf(call)
  const statusHistory = [...(call.rdvStatusHistory ?? [])].sort((a, b) => b.changedAt.toMillis() - a.changedAt.toMillis())
  const [compteRendu, setCompteRendu] = useState(call.compteRendu ?? '')
  const [meetingInput, setMeetingInput] = useState(toDateTimeInput(rdvDateOf(call)))
  const changes = sortedChanges(call.meetingHistory)
  const [saving, setSaving] = useState(false)
  const [now] = useState(() => Date.now())
  const [followUps, setFollowUps] = useState<FollowUpDraft[]>(() =>
    (call.followUps ?? []).map((f) => ({
      meetingInput: toDateTimeInput(f.meetingAt.toDate()),
      description: f.description ?? '',
      compteRendu: f.compteRendu ?? '',
      meetingHistory: f.meetingHistory ?? [],
      createdAt: f.createdAt,
      orderAt: f.meetingAt.toMillis(),
      savedAt: f.meetingAt,
    })),
  )
  const [newFollowUpInput, setNewFollowUpInput] = useState('')
  const [newFollowUpDescription, setNewFollowUpDescription] = useState('')
  // RDV classés et numérotés par date : un RDV saisi en retard prend sa place, pas le dernier numéro
  const order = [
    { key: FIRST_KEY, at: rdvDateOf(call).getTime(), index: null as number | null },
    ...followUps.map((f, i) => ({ key: followUpKey(f), at: f.orderAt, index: i })),
  ].sort((a, b) => a.at - b.at)
  const numberOf = (key: string) => order.findIndex((e) => e.key === key) + 1
  // Seul le prochain RDV à traiter est ouvert : le premier passé sans compte rendu, sinon le prochain à venir, sinon le dernier
  const [openCards, setOpenCards] = useState<Set<string>>(() => {
    const crOf = (key: string) =>
      key === FIRST_KEY ? compteRendu : (followUps.find((f) => followUpKey(f) === key)?.compteRendu ?? '')
    const toHandle =
      order.find((e) => e.at < now && richTextLength(crOf(e.key)) === 0) ??
      order.find((e) => e.at >= now) ??
      order[order.length - 1]
    return new Set([toHandle.key])
  })
  const [showStatusHistory, setShowStatusHistory] = useState(false)
  const [showAddFollowUp, setShowAddFollowUp] = useState(false)

  // Un seul RDV ouvert à la fois : ouvrir un RDV referme l'autre
  function toggleCard(key: string) {
    setOpenCards((current) => (current.has(key) ? new Set() : new Set([key])))
  }

  function updateFollowUp(index: number, patch: Partial<FollowUpDraft>) {
    setFollowUps((list) => list.map((f, i) => (i === index ? { ...f, ...patch } : f)))
  }

  async function addFollowUp() {
    if (saving) return
    const meetingAt = new Date(newFollowUpInput)
    if (!newFollowUpInput || Number.isNaN(meetingAt.getTime())) {
      toast.error('Date du RDV de suivi invalide.')
      return
    }
    setSaving(true)
    try {
      const added = await addFollowUpMeeting(call.id, meetingAt, newFollowUpDescription, followUps.length)
      const draft: FollowUpDraft = {
        meetingInput: newFollowUpInput,
        description: added.description ?? '',
        compteRendu: '',
        meetingHistory: [],
        createdAt: added.createdAt,
        orderAt: meetingAt.getTime(),
        savedAt: added.meetingAt,
      }
      setFollowUps((list) => [...list, draft])
      setOpenCards(new Set([followUpKey(draft)])) // le nouveau RDV de suivi s'ouvre, les autres se replient
      setNewFollowUpInput('')
      setNewFollowUpDescription('')
      setShowAddFollowUp(false)
      toast.success('RDV de suivi ajouté.')
      onSaved()
    } catch (error) {
      toast.error(error instanceof CallInputError ? error.message : 'Ajout impossible. Réessayez.')
    } finally {
      setSaving(false)
    }
  }

  async function reschedule() {
    if (saving) return
    const meetingAt = new Date(meetingInput)
    if (!meetingInput || Number.isNaN(meetingAt.getTime())) {
      toast.error('Date du RDV invalide.')
      return
    }
    setSaving(true)
    try {
      await rescheduleMeeting(call.id, meetingAt, rdvDateOf(call))
      toast.success('RDV reporté.')
      onSaved()
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof CallInputError ? error.message : 'Report impossible. Réessayez.')
    } finally {
      setSaving(false)
    }
  }

  async function rescheduleSuivi(index: number) {
    if (saving) return
    const f = followUps[index]
    const meetingAt = new Date(f.meetingInput)
    if (!f.meetingInput || Number.isNaN(meetingAt.getTime())) {
      toast.error('Date du RDV de suivi invalide.')
      return
    }
    setSaving(true)
    try {
      await rescheduleFollowUp(call.id, f.createdAt, meetingAt)
      toast.success('RDV reporté.')
      onSaved()
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof CallInputError ? error.message : 'Report impossible. Réessayez.')
    } finally {
      setSaving(false)
    }
  }

  // Statut du contact qui suivra, affiché sous la liste (seulement si le statut du RDV change)
  const nextContactStatus =
    contact && rdvStatus !== rdvStatusOf(call) ? contactStatusFor(rdvStatus, contact.status) : null

  async function save() {
    if (saving) return
    // Statut demandé avec le compte rendu d'un RDV passé (un simple changement de date reste possible sans statut)
    const hasCompteRendu = richTextLength(compteRendu) > 0 || followUps.some((f) => richTextLength(f.compteRendu) > 0)
    if (done && hasCompteRendu && rdvStatus === 'a_qualifier') {
      toast.error('Choisissez le statut du RDV avec le compte rendu.')
      return
    }
    if (statusChanged && !statusComment.trim()) {
      toast.error('Indiquez un commentaire pour le changement de statut.')
      return
    }
    setSaving(true)
    try {
      await saveRdvDetails(
        call,
        contact,
        compteRendu,
        followUps.map((f) => {
          // Date inchangée : la date exacte enregistrée (le champ ne garde pas les secondes)
          const moved = f.meetingInput !== toDateTimeInput(f.savedAt.toDate())
          return {
            meetingAt: moved ? new Date(f.meetingInput) : f.savedAt.toDate(),
            description: f.description,
            compteRendu: f.compteRendu,
            meetingHistory: f.meetingHistory,
            savedAt: f.savedAt,
            createdAt: f.createdAt,
          }
        }),
        rdvStatus,
        statusComment,
      )
      toast.success('Compte rendu enregistré.')
      onSaved()
      onOpenChange(false)
    } catch (error) {
      toast.error(error instanceof CallInputError ? error.message : 'Enregistrement impossible. Réessayez.')
    } finally {
      setSaving(false)
    }
  }

  function renderFirst() {
    return (
      <RdvCard
        key={FIRST_KEY}
        title={`R${numberOf(FIRST_KEY)}`}
        at={rdvDateOf(call)}
        done={done}
        hasCompteRendu={richTextLength(compteRendu) > 0}
        open={openCards.has(FIRST_KEY)}
        onToggle={() => toggleCard(FIRST_KEY)}
      >
      <ReschedulesNotice changes={changes} />

      {!readOnly && (
      <div className="space-y-1.5">
        <Label className="text-xs font-medium" htmlFor="rdv-reschedule">Reporter le RDV</Label>
        <div className="flex gap-2">
          <Input id="rdv-reschedule" type="datetime-local" value={meetingInput} onChange={(e) => setMeetingInput(e.target.value)} />
          <Button
            type="button"
            variant="outline"
            onClick={() => void reschedule()}
            disabled={saving || meetingInput === toDateTimeInput(rdvDateOf(call))}
          >
            Reporter
          </Button>
        </div>
      </div>
      )}

      <div className="space-y-1.5">
        <Label className="text-xs text-muted-foreground">Notes de l’appel</Label>
        <p className="whitespace-pre-line rounded-md bg-muted/50 px-3 py-2 text-sm">{call.notes || '—'}</p>
      </div>

      <div className="space-y-1.5">
        <Label className="text-xs font-medium" htmlFor="rdv-compte-rendu">Compte rendu R{numberOf(FIRST_KEY)}</Label>
        {readOnly ? (
          <ReadOnlyCompteRendu html={compteRendu} />
        ) : (
          <RichTextEditor
            id="rdv-compte-rendu"
            value={compteRendu}
            onChange={setCompteRendu}
            placeholder="Ce qui a été dit, les prochaines étapes…"
          />
        )}
      </div>
      </RdvCard>
    )
  }

  function renderFollowUp(i: number) {
    const f = followUps[i]
    const key = followUpKey(f)
    const number = numberOf(key)
    const at = new Date(f.meetingInput)
    const validDate = !Number.isNaN(at.getTime())
    return (
      <RdvCard
        key={key}
        title={`R${number}`}
        at={validDate ? at : null}
        description={f.description}
        done={validDate && at.getTime() < now}
        hasCompteRendu={richTextLength(f.compteRendu) > 0}
        open={openCards.has(key)}
        onToggle={() => toggleCard(key)}
      >
        <ReschedulesNotice changes={sortedChanges(f.meetingHistory)} />
        {!readOnly && (
        <>
        <div className="space-y-1.5">
          <Label className="text-xs font-medium" htmlFor={`rdv-suivi-date-${i}`}>Date du RDV · reporter</Label>
          <div className="flex gap-2">
            <Input
              id={`rdv-suivi-date-${i}`}
              type="datetime-local"
              value={f.meetingInput}
              onChange={(e) => updateFollowUp(i, { meetingInput: e.target.value })}
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void rescheduleSuivi(i)}
              disabled={saving || f.meetingInput === toDateTimeInput(f.savedAt.toDate())}
            >
              Reporter
            </Button>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs font-medium" htmlFor={`rdv-suivi-description-${i}`}>Description</Label>
          <Input
            id={`rdv-suivi-description-${i}`}
            value={f.description}
            maxLength={FOLLOW_UP_DESCRIPTION_MAX}
            placeholder="Ex. : démo avec le DSI"
            onChange={(e) => updateFollowUp(i, { description: e.target.value })}
          />
        </div>
        </>
        )}
        <div className="space-y-1.5">
          <Label className="text-xs font-medium" htmlFor={`rdv-suivi-cr-${i}`}>Compte rendu R{number}</Label>
          {readOnly ? (
            <ReadOnlyCompteRendu html={f.compteRendu} />
          ) : (
            <RichTextEditor
              id={`rdv-suivi-cr-${i}`}
              value={f.compteRendu}
              onChange={(html) => updateFollowUp(i, { compteRendu: html })}
              placeholder="Ce qui a été dit, les prochaines étapes…"
            />
          )}
        </div>
      </RdvCard>
    )
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b px-6 py-4 pr-12">
          <DialogTitle>Rendez-vous avec {contactName}</DialogTitle>
        </DialogHeader>

        {/* Statut fixe sous le titre : reste visible quand on fait défiler les RDV */}
        <div className="space-y-1.5 border-b px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Label className="text-xs font-medium" htmlFor="rdv-status">
              Statut
            </Label>
            {readOnly ? (
              <RdvStatusBadge status={rdvStatus} />
            ) : (
              <FormSelect
                id="rdv-status"
                className="sm:w-64"
                value={rdvStatus}
                onValueChange={(v) => setRdvStatus(v as RdvStatus)}
                options={RDV_STATUSES.map((s) => ({ value: s, label: RDV_STATUS_LABELS[s] }))}
              />
            )}
            {statusHistory.length > 0 && (
              <button
                type="button"
                className="ml-auto flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                aria-expanded={showStatusHistory}
                onClick={() => setShowStatusHistory((v) => !v)}
              >
                Historique ({statusHistory.length})
                <ChevronDown className={cn('size-3.5 transition-transform', !showStatusHistory && '-rotate-90')} aria-hidden />
              </button>
            )}
          </div>
          {!readOnly && (
            <>
              {nextContactStatus && (
                <p className="text-xs text-muted-foreground">
                  Le contact passera en « {nextContactStatus} » à l’enregistrement.
                </p>
              )}
              {statusChanged && (
                <div className="space-y-1">
                  <Label className="text-xs font-medium" htmlFor="rdv-status-comment">
                    Commentaire du changement <span className="text-red-600">*</span>
                  </Label>
                  <Textarea
                    id="rdv-status-comment"
                    rows={2}
                    maxLength={RDV_STATUS_COMMENT_MAX}
                    value={statusComment}
                    placeholder="Pourquoi ce statut ? Ex. : pas de budget avant 2027"
                    onChange={(e) => setStatusComment(e.target.value)}
                  />
                </div>
              )}
            </>
          )}
          {showStatusHistory && statusHistory.length > 0 && (
            <ul className="max-h-32 space-y-1 overflow-y-auto rounded-md bg-muted/50 px-3 py-2 text-xs">
              {statusHistory.map((h) => (
                <li key={h.changedAt.toMillis()}>
                  <span className="text-muted-foreground">{formatDateTime(h.changedAt.toDate())} · </span>
                  {RDV_STATUS_LABELS[h.fromStatus]} → <span className="font-medium">{RDV_STATUS_LABELS[h.toStatus]}</span>
                  <span className="text-muted-foreground"> · {h.comment}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogBody className="space-y-3">
          {order.map((e) => (e.index === null ? renderFirst() : renderFollowUp(e.index)))}
        </DialogBody>

        {/* Ajout d'un RDV de suivi fixe au-dessus des boutons */}
        {!readOnly && followUps.length < MAX_FOLLOW_UPS && (
          <div className="border-t px-6 py-2">
            {!showAddFollowUp ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowAddFollowUp(true)}>
                + Ajouter un RDV de suivi
              </Button>
            ) : (
              <div className="space-y-1.5 py-1">
                <Label className="text-xs font-medium" htmlFor="rdv-suivi-new">Ajouter un RDV de suivi</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <Input
                    id="rdv-suivi-new"
                    type="datetime-local"
                    className="sm:w-56"
                    value={newFollowUpInput}
                    onChange={(e) => setNewFollowUpInput(e.target.value)}
                  />
                  <Input
                    aria-label="Description du RDV de suivi"
                    value={newFollowUpDescription}
                    maxLength={FOLLOW_UP_DESCRIPTION_MAX}
                    placeholder="Description (facultatif)"
                    onChange={(e) => setNewFollowUpDescription(e.target.value)}
                  />
                  <Button type="button" variant="outline" onClick={() => void addFollowUp()} disabled={saving || !newFollowUpInput}>
                    Ajouter
                  </Button>
                  <Button type="button" variant="ghost" onClick={() => setShowAddFollowUp(false)} disabled={saving}>
                    Annuler
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="border-t px-6 py-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            {readOnly ? 'Fermer' : 'Annuler'}
          </Button>
          {!readOnly && (
            <Button type="button" onClick={() => void save()} disabled={saving}>
              {saving ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Reports d'un RDV, du plus ancien au plus récent. */
function sortedChanges(history: MeetingChange[] | undefined): MeetingChange[] {
  return [...(history ?? [])].sort((a, b) => a.changedAt.toMillis() - b.changedAt.toMillis())
}

/** Encadré des reports d'un RDV, replié par défaut : anciennes dates et date du changement. */
function ReschedulesNotice({ changes }: { changes: MeetingChange[] }) {
  const [open, setOpen] = useState(false)
  if (changes.length === 0) return null
  return (
    <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
      <button
        type="button"
        className="flex cursor-pointer items-center gap-1 font-medium"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        RDV reporté {changes.length} fois
        <ChevronDown className={cn('size-3.5 transition-transform', !open && '-rotate-90')} aria-hidden />
      </button>
      <ul hidden={!open} className="mt-1 space-y-0.5">
        {changes.map((change) => (
          <li key={change.changedAt.toMillis()}>
            Ancienne date : {formatDateTime(change.previousAt.toDate())} · changé le {formatDateTime(change.changedAt.toDate())}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Compte rendu affiché sans édition (vue admin). */
function ReadOnlyCompteRendu({ html }: { html: string }) {
  return richTextLength(html) > 0 ? (
    <RichTextView html={html} className="rounded-md bg-muted/50 px-3 py-2 text-sm" />
  ) : (
    <p className="rounded-md bg-muted/50 px-3 py-2 text-sm text-muted-foreground">Pas encore de compte rendu.</p>
  )
}

interface RdvCardProps {
  title: string
  at: Date | null
  description?: string
  done: boolean
  hasCompteRendu: boolean
  open: boolean
  onToggle: () => void
  children: ReactNode
}

/** Carte pliable d'un RDV : l'en-tête résume le RDV, le contenu (dates, compte rendu) se déplie au clic. */
function RdvCard({ title, at, description, done, hasCompteRendu, open, onToggle, children }: RdvCardProps) {
  return (
    <div className="rounded-md border">
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/50"
        aria-expanded={open}
        onClick={onToggle}
      >
        <ChevronDown className={cn('size-4 shrink-0 transition-transform', !open && '-rotate-90')} aria-hidden />
        {/* Colonnes de largeur fixe : numéro, date, heure alignés d'une carte à l'autre */}
        <span className="w-8 shrink-0 font-semibold">{title}</span>
        <span className="w-[5.5rem] shrink-0 tabular-nums">{at ? formatDate(at) : '—'}</span>
        <span className="w-11 shrink-0 tabular-nums text-muted-foreground">{at ? formatTime(at) : ''}</span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground" title={description}>
          {description}
        </span>
        <span className="ml-auto flex shrink-0 items-center gap-2 text-xs">
          <span className={hasCompteRendu ? 'text-muted-foreground' : 'text-muted-foreground/70'}>
            {hasCompteRendu ? 'CR rédigé' : 'Pas de CR'}
          </span>
          <span className={done ? 'text-muted-foreground/70' : 'font-medium text-emerald-700 dark:text-emerald-400'}>
            {done ? 'Terminé' : 'À venir'}
          </span>
        </span>
      </button>
      {/* Contenu masqué plutôt que retiré : la saisie en cours dans l'éditeur est conservée */}
      <div hidden={!open} className="space-y-4 border-t px-3 py-3">
        {children}
      </div>
    </div>
  )
}
