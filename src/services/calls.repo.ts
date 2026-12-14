import {
  Timestamp,
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { cleanText } from '@/lib/text'
import { contactStatusFor, rdvStatusOf } from '@/lib/rdv-status'
import { richTextLength, sanitizeRichText } from '@/lib/rich-text'
import { db } from '@/services/firebase'
import { addStatusChangeToBatch, checkStatusReason } from '@/services/status-history.repo'
import {
  CALL_OUTCOMES,
  CONTACT_STATUSES,
  RDV_STATUSES,
  RDV_STATUS_COMMENT_MAX,
  RDV_STATUS_LABELS,
  type Call,
  type CallOutcome,
  type Contact,
  type ContactStatus,
  type FollowUpMeeting,
  type MeetingChange,
  type RdvStatus,
} from '@/types/models'

export interface CallInput {
  outcome: CallOutcome
  calledPhone: string | null
  notes: string
  nextReminderAt: Date | null
  meetingAt?: Date | null // date et heure du RDV, obligatoire si résultat « RDV pris »
  status: ContactStatus // statut du contact après l'appel (inchangé si identique)
  statusReason?: string | null // motif, demandé si le statut change vers Disqualifié / Ne plus contacter
  calledAt?: Date // date de l'appel choisie ; par défaut, maintenant
}

export class CallInputError extends Error {}

/** Un RDV pris doit avoir sa date et son heure. */
function checkMeetingAt(outcome: CallOutcome, meetingAt: Date | null | undefined): void {
  if (outcome === 'RDV pris' && !meetingAt) throw new CallInputError('Indiquez la date et l’heure du RDV.')
}

/**
 * Enregistre un appel ET met à jour le contact (prochain rappel, dernier appel, statut)
 * dans un seul batch : soit tout est écrit, soit rien.
 */
export async function logCall(ownerId: string, contact: Contact, input: CallInput): Promise<void> {
  if (!input.outcome) throw new CallInputError('Choisissez un résultat.')
  if (!CONTACT_STATUSES.includes(input.status)) throw new CallInputError('Statut invalide.')
  checkMeetingAt(input.outcome, input.meetingAt)

  const calledAt = input.calledAt ?? new Date()
  if (calledAt.getTime() > Date.now() + 60_000) throw new CallInputError('La date de l’appel ne peut pas être dans le futur.')
  const notes = cleanText(input.notes, 5000)
  const batch = writeBatch(db)

  const callRef = doc(collection(db, 'calls'))
  batch.set(callRef, {
    ownerId,
    contactId: contact.id,
    accountId: contact.accountId,
    calledAt: Timestamp.fromDate(calledAt),
    calledPhone: input.calledPhone,
    outcome: input.outcome,
    notes,
    nextReminderAt: input.nextReminderAt ? Timestamp.fromDate(input.nextReminderAt) : null,
    meetingAt: input.meetingAt ? Timestamp.fromDate(input.meetingAt) : null,
    createdAt: serverTimestamp(),
  })

  const statusChanged = input.status !== contact.status
  batch.update(doc(db, 'contacts', contact.id), {
    nextReminderAt: input.nextReminderAt ? Timestamp.fromDate(input.nextReminderAt) : null,
    lastCallAt: Timestamp.fromDate(calledAt),
    ...(statusChanged ? { status: input.status, statusChangedAt: serverTimestamp() } : {}),
    updatedAt: serverTimestamp(),
  })
  if (statusChanged) {
    addStatusChangeToBatch(batch, ownerId, contact.id, contact.status, input.status, checkStatusReason(input.status, input.statusReason))
  }

  await batch.commit()
}

export interface CallCorrection {
  outcome: CallOutcome
  calledPhone: string | null
  notes: string
  calledAt: Date
  meetingAt: Date | null
}

/** Corrige un appel déjà enregistré (résultat, numéro, date, RDV, notes). Le rappel et le statut ne changent pas. */
export async function updateCall(callId: string, input: CallCorrection): Promise<void> {
  if (!CALL_OUTCOMES.includes(input.outcome)) throw new CallInputError('Choisissez un résultat.')
  checkMeetingAt(input.outcome, input.meetingAt)
  if (input.calledAt.getTime() > Date.now() + 60_000) throw new CallInputError('La date de l’appel ne peut pas être dans le futur.')
  await updateDoc(doc(db, 'calls', callId), {
    outcome: input.outcome,
    calledPhone: input.calledPhone,
    notes: cleanText(input.notes, 5000),
    calledAt: Timestamp.fromDate(input.calledAt),
    meetingAt: input.meetingAt ? Timestamp.fromDate(input.meetingAt) : null,
    editedAt: serverTimestamp(),
  })
}

/** Report d'un RDV : la date change, l'ancienne est gardée dans meetingHistory. Le reste de l'appel est conservé. */
export async function rescheduleMeeting(callId: string, meetingAt: Date, previousAt: Date): Promise<void> {
  if (Number.isNaN(meetingAt.getTime())) throw new CallInputError('Date du RDV invalide.')
  await updateDoc(doc(db, 'calls', callId), {
    meetingAt: Timestamp.fromDate(meetingAt),
    // Timestamp.now() car serverTimestamp() n'est pas accepté dans un tableau
    meetingHistory: arrayUnion({ previousAt: Timestamp.fromDate(previousAt), changedAt: Timestamp.now() }),
    editedAt: serverTimestamp(),
  })
}

/** Marque l'invitation au RDV comme envoyée (maintenant) ou non envoyée. */
export async function setInvitationSent(callId: string, sent: boolean): Promise<void> {
  await updateDoc(doc(db, 'calls', callId), {
    invitationSentAt: sent ? serverTimestamp() : null,
    editedAt: serverTimestamp(),
  })
}

/** Compte rendu en texte riche nettoyé (vide = null). */
function cleanCompteRendu(html: string): string | null {
  const compteRendu = sanitizeRichText(html)
  if (richTextLength(compteRendu) > 5000) throw new CallInputError('Un compte rendu ne peut pas dépasser 5000 caractères.')
  return richTextLength(compteRendu) > 0 ? compteRendu : null
}

export const MAX_FOLLOW_UPS = 20
export const FOLLOW_UP_DESCRIPTION_MAX = 200

/** Ajoute un RDV de suivi dans le même RDV (pas de nouvel appel). Renvoie le RDV ajouté. */
export async function addFollowUpMeeting(
  callId: string,
  meetingAt: Date,
  description: string,
  currentCount: number,
): Promise<FollowUpMeeting> {
  if (Number.isNaN(meetingAt.getTime())) throw new CallInputError('Date du RDV de suivi invalide.')
  if (currentCount >= MAX_FOLLOW_UPS) throw new CallInputError(`${MAX_FOLLOW_UPS} RDV de suivi au maximum.`)
  const followUp: FollowUpMeeting = {
    meetingAt: Timestamp.fromDate(meetingAt),
    description: cleanText(description, FOLLOW_UP_DESCRIPTION_MAX),
    compteRendu: null,
    // Timestamp.now() car serverTimestamp() n'est pas accepté dans un tableau
    createdAt: Timestamp.now(),
  }
  await updateDoc(doc(db, 'calls', callId), { followUps: arrayUnion(followUp), editedAt: serverTimestamp() })
  return followUp
}

export interface FollowUpInput {
  meetingAt: Date
  description: string
  compteRendu: string
  meetingHistory: MeetingChange[] // anciennes dates (reports), conservées à l'enregistrement
  savedAt: Timestamp // date enregistrée avant modification : si elle change, c'est un report
  createdAt: Timestamp
}

/** Report d'un RDV de suivi : sa date change, l'ancienne est gardée dans son meetingHistory. */
export async function rescheduleFollowUp(callId: string, createdAt: Timestamp, meetingAt: Date): Promise<void> {
  if (Number.isNaN(meetingAt.getTime())) throw new CallInputError('Date du RDV de suivi invalide.')
  // Relu en base : la liste a pu changer depuis l'ouverture de la fenêtre (RDV de suivi ajouté)
  const snap = await getDoc(doc(db, 'calls', callId))
  const current = (snap.data()?.followUps ?? []) as FollowUpMeeting[]
  if (!current.some((f) => f.createdAt.toMillis() === createdAt.toMillis())) {
    throw new CallInputError('RDV de suivi introuvable. Rechargez la page.')
  }
  const followUps = current.map((f) =>
    f.createdAt.toMillis() === createdAt.toMillis()
      ? {
          ...f,
          meetingAt: Timestamp.fromDate(meetingAt),
          // Timestamp.now() car serverTimestamp() n'est pas accepté dans un tableau
          meetingHistory: [...(f.meetingHistory ?? []), { previousAt: f.meetingAt, changedAt: Timestamp.now() }],
        }
      : f,
  )
  await updateDoc(doc(db, 'calls', callId), { followUps, editedAt: serverTimestamp() })
}

/**
 * Enregistre les comptes rendus du RDV et de ses RDV de suivi (dates des suivis comprises), et son statut.
 * Si le statut du RDV change, le statut du contact suit (voir contactStatusFor), dans le même batch.
 */
export async function saveRdvDetails(
  call: Call,
  contact: Contact | null,
  compteRendu: string,
  followUps: FollowUpInput[],
  rdvStatus: RdvStatus,
  statusComment: string,
): Promise<void> {
  if (!RDV_STATUSES.includes(rdvStatus)) throw new CallInputError('Statut du RDV invalide.')
  if (followUps.some((f) => Number.isNaN(f.meetingAt.getTime()))) throw new CallInputError('Date du RDV de suivi invalide.')
  const statusChanged = rdvStatus !== rdvStatusOf(call)
  const comment = cleanText(statusComment, RDV_STATUS_COMMENT_MAX)
  if (statusChanged && !comment) throw new CallInputError('Indiquez un commentaire pour le changement de statut.')
  const batch = writeBatch(db)
  batch.update(doc(db, 'calls', call.id), {
    compteRendu: cleanCompteRendu(compteRendu),
    ...(followUps.length > 0
      ? {
          followUps: followUps.map((f) => ({
            meetingAt: Timestamp.fromDate(f.meetingAt),
            description: cleanText(f.description, FOLLOW_UP_DESCRIPTION_MAX),
            compteRendu: cleanCompteRendu(f.compteRendu),
            // Date changée à l'enregistrement : c'est aussi un report, l'ancienne date est gardée
            meetingHistory:
              f.meetingAt.getTime() !== f.savedAt.toMillis()
                ? [...f.meetingHistory, { previousAt: f.savedAt, changedAt: Timestamp.now() }]
                : f.meetingHistory,
            createdAt: f.createdAt,
          })),
        }
      : {}),
    ...(statusChanged
      ? {
          rdvStatus,
          rdvStatusChangedAt: serverTimestamp(),
          // Timestamp.now() car serverTimestamp() n'est pas accepté dans un tableau
          rdvStatusHistory: arrayUnion({ fromStatus: rdvStatusOf(call), toStatus: rdvStatus, comment, changedAt: Timestamp.now() }),
        }
      : {}),
    editedAt: serverTimestamp(),
  })
  const nextContactStatus = statusChanged && contact ? contactStatusFor(rdvStatus, contact.status) : null
  if (contact && nextContactStatus) {
    batch.update(doc(db, 'contacts', contact.id), {
      status: nextContactStatus,
      statusChangedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    // Motif limité à 500 caractères par les règles
    const reason = cleanText(`RDV : ${RDV_STATUS_LABELS[rdvStatus]} — ${comment}`, 500)
    addStatusChangeToBatch(batch, contact.ownerId, contact.id, contact.status, nextContactStatus, reason)
  }
  await batch.commit()
}

function fromSnapshot(d: { id: string; data: () => unknown }): Call {
  return { id: d.id, ...(d.data() as Omit<Call, 'id'>) }
}

/** Historique d'un contact, du plus récent au plus ancien. Filtré sur ownerId (règles). */
export async function listCallsForContact(ownerId: string, contactId: string): Promise<Call[]> {
  const snap = await getDocs(
    query(
      collection(db, 'calls'),
      where('ownerId', '==', ownerId),
      where('contactId', '==', contactId),
      orderBy('calledAt', 'desc'),
    ),
  )
  return snap.docs.map(fromSnapshot)
}

/** Historique d'un compte (tous ses contacts). */
export async function listCallsForAccount(ownerId: string, accountId: string): Promise<Call[]> {
  const snap = await getDocs(
    query(
      collection(db, 'calls'),
      where('ownerId', '==', ownerId),
      where('accountId', '==', accountId),
      orderBy('calledAt', 'desc'),
    ),
  )
  return snap.docs.map(fromSnapshot)
}

/** Appels d'une période (bornes incluses). Même index que listCallsSince. */
export async function listCallsBetween(ownerId: string, start: Date, end: Date): Promise<Call[]> {
  const snap = await getDocs(
    query(
      collection(db, 'calls'),
      where('ownerId', '==', ownerId),
      where('calledAt', '>=', Timestamp.fromDate(start)),
      where('calledAt', '<=', Timestamp.fromDate(end)),
      orderBy('calledAt', 'desc'),
    ),
  )
  return snap.docs.map(fromSnapshot)
}

/** Appels de toute l'équipe sur une période. Réservé à l'admin (lecture seule, règles : rôle admin). */
export async function listTeamCallsBetween(start: Date, end: Date): Promise<Call[]> {
  const snap = await getDocs(
    query(
      collection(db, 'calls'),
      where('calledAt', '>=', Timestamp.fromDate(start)),
      where('calledAt', '<=', Timestamp.fromDate(end)),
      orderBy('calledAt', 'desc'),
    ),
  )
  return snap.docs.map(fromSnapshot)
}

/** Tous les appels « RDV pris » du BDR, avec ou sans date de RDV. Filtre fait dans l'appli, donc pas d'index composite. */
export async function listRdvCallsForOwner(ownerId: string): Promise<Call[]> {
  const snap = await getDocs(
    query(collection(db, 'calls'), where('ownerId', '==', ownerId), where('outcome', '==', 'RDV pris')),
  )
  return snap.docs.map(fromSnapshot)
}

/** Appels « RDV pris » de toute l'équipe. Réservé à l'admin (lecture seule, règles : rôle admin). */
export async function listTeamRdvCalls(): Promise<Call[]> {
  const snap = await getDocs(query(collection(db, 'calls'), where('outcome', '==', 'RDV pris')))
  return snap.docs.map(fromSnapshot)
}

/** Rendez-vous à date connue de toute l'équipe. Réservé à l'admin. */
export async function listTeamMeetings(): Promise<Call[]> {
  return (await listTeamRdvCalls()).filter((c) => !!c.meetingAt)
}

/** Rendez-vous à date connue (résultat « RDV pris » avec date et heure du RDV). */
export async function listMeetingsForOwner(ownerId: string): Promise<Call[]> {
  return (await listRdvCallsForOwner(ownerId)).filter((c) => !!c.meetingAt)
}

/** Appels depuis une date (ex. début de la journée), pour les compteurs de Ma Journée. */
export async function listCallsSince(ownerId: string, since: Date): Promise<Call[]> {
  const snap = await getDocs(
    query(
      collection(db, 'calls'),
      where('ownerId', '==', ownerId),
      where('calledAt', '>=', Timestamp.fromDate(since)),
      orderBy('calledAt', 'desc'),
    ),
  )
  return snap.docs.map(fromSnapshot)
}
