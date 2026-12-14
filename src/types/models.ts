import type { Timestamp } from 'firebase/firestore'

export const CONTACT_STATUSES = ['Cold', 'En cours', 'Qualifié', 'Disqualifié', 'Ne plus contacter'] as const
export type ContactStatus = (typeof CONTACT_STATUSES)[number]

// Statuts qui demandent un motif (texte) à chaque changement
export const STATUSES_REQUIRING_REASON: readonly ContactStatus[] = ['Disqualifié', 'Ne plus contacter']

// Priorité du contact : P0 la plus haute. P2 par défaut (et pour les contacts créés avant ce champ).
export const CONTACT_PRIORITIES = ['P0', 'P1', 'P2'] as const
export type ContactPriority = (typeof CONTACT_PRIORITIES)[number]
export const DEFAULT_PRIORITY: ContactPriority = 'P2'

export const PRIORITY_LABELS: Record<ContactPriority, string> = {
  P0: 'P0 · haute',
  P1: 'P1 · moyenne',
  P2: 'P2 · normale',
}

/** Priorité d'un contact, P2 si absente (contacts antérieurs au champ). */
export function contactPriority(contact: { priority?: ContactPriority | null }): ContactPriority {
  return contact.priority ?? DEFAULT_PRIORITY
}

export const PHONE_LABELS =['Mobile', 'Bureau', 'Standard', 'Direct', 'Autre'] as const
export type PhoneLabel = (typeof PHONE_LABELS)[number]

export const CALL_OUTCOMES = [
  'NPR',
  'Messagerie',
  'Mauvais numéro',
  'Nurturing',
  'Argumenté',
  'Rappel demandé',
  'RDV pris',
  'Refus',
  'Erreur',
  'Not good Contact',
] as const
export type CallOutcome = (typeof CALL_OUTCOMES)[number]

// Libellés affichés. Les valeurs stockées (NPR, Not good Contact) ne changent pas, pour rester compatibles avec l'historique.
const OUTCOME_LABELS: Partial<Record<CallOutcome, string>> = {
  NPR: 'Pas de réponse',
  'Not good Contact': 'Pas la bonne personne',
}

/** Libellé lisible d'un résultat d'appel. Un résultat ancien hors liste (ex. « Dead ») garde son nom. */
export function outcomeLabel(outcome: string): string {
  return OUTCOME_LABELS[outcome as CallOutcome] ?? outcome
}

// Statut d'un RDV (ce qu'il a donné), choisi en faisant le compte rendu. Absent = « À qualifier ».
export const RDV_STATUSES = [
  'a_qualifier',
  'no_show',
  'hors_icp',
  'dead',
  'bonne',
  'a_recontacter',
  'qualifie',
  'suivi',
  'oppy',
  'propal',
] as const
export type RdvStatus = (typeof RDV_STATUSES)[number]
export const DEFAULT_RDV_STATUS: RdvStatus = 'a_qualifier'

export const RDV_STATUS_LABELS: Record<RdvStatus, string> = {
  a_qualifier: '?',
  no_show: 'No Show',
  hors_icp: 'Hors ICP',
  dead: 'Dead',
  bonne: 'Bonne',
  a_recontacter: 'À recontacter',
  qualifie: 'Qualifié / champion',
  suivi: 'Suivi en cours',
  oppy: 'Oppy en cours',
  propal: 'Propal',
}

// Autres actions que l'appel, journalisées sur un contact
export const ACTIVITY_TYPES = ['Email envoyé', 'Message LinkedIn', 'Demande de connexion LinkedIn', 'Autre'] as const
export type ActivityType = (typeof ACTIVITY_TYPES)[number]

// Cadence : suite d'étapes (appel, email, LinkedIn) à dates relatives au démarrage
export const CADENCE_CHANNELS = ['Appel', 'Email', 'LinkedIn'] as const
export type CadenceChannel = (typeof CADENCE_CHANNELS)[number]
export const MAX_CADENCE_STEPS = 20

export const MAX_PHONES_PER_CONTACT = 5
export const MAX_EMAILS_PER_CONTACT = 5

export interface Account {
  id: string
  ownerId: string
  name: string
  website: string | null
  industry: string | null
  headcount: string | null // plage libre, ex. « 11-50 »
  source: string | null
  description: string | null
  country: string | null
  city: string | null
  timezone: string | null
  searchName: string
  createdAt: Timestamp
  updatedAt: Timestamp
  transferTo?: string | null // lisible par ce BDR le temps d'un transfert de contacts
}

export interface Contact {
  id: string
  ownerId: string
  accountId: string | null
  accountName: string | null
  firstName: string
  lastName: string
  title: string | null
  email: string | null
  linkedinUrl: string | null
  description: string | null
  source: string | null
  status: ContactStatus
  priority?: ContactPriority // absente sur les anciens contacts : lire avec contactPriority()
  cadenceId?: string | null // cadence en cours
  cadenceStartedAt?: Timestamp | null
  cadenceStep?: number // nombre d'étapes faites
  country: string | null
  city: string | null
  timezone: string | null
  nextReminderAt: Timestamp | null
  lastCallAt: Timestamp | null
  statusChangedAt: Timestamp
  createdAt: Timestamp
  updatedAt: Timestamp
  transferTo?: string | null // email du BDR destinataire d'un transfert en attente
  transferFrom?: string | null // email du BDR qui a demandé le transfert
}

export interface Call {
  id: string
  ownerId: string
  contactId: string
  accountId: string | null
  calledAt: Timestamp
  calledPhone: string | null // E.164 du numéro réellement composé
  outcome: CallOutcome
  notes: string | null
  nextReminderAt: Timestamp | null
  meetingAt?: Timestamp | null // date et heure du RDV, obligatoire si résultat « RDV pris »
  meetingHistory?: MeetingChange[] // anciennes dates du RDV, à chaque report
  compteRendu?: string | null // compte rendu rédigé après le RDV
  followUps?: FollowUpMeeting[] // RDV de suivi, ajoutés dans le même RDV sans nouvel appel
  invitationSentAt?: Timestamp | null // invitation au RDV envoyée (null ou absent : pas encore)
  rdvStatus?: RdvStatus | null // statut du RDV (absent : à qualifier) — lire avec rdvStatusOf()
  rdvStatusChangedAt?: Timestamp | null
  rdvStatusHistory?: RdvStatusChange[] // chaque changement de statut du RDV, avec son commentaire
  createdAt: Timestamp
  editedAt?: Timestamp | null // dernière correction
  transferTo?: string | null
}

/** RDV de suivi d'un premier RDV : sa date et son propre compte rendu. */
export interface FollowUpMeeting {
  meetingAt: Timestamp
  description?: string | null // courte description (objet du RDV de suivi)
  compteRendu: string | null
  meetingHistory?: MeetingChange[] // anciennes dates de ce RDV de suivi, à chaque report
  createdAt: Timestamp
}

/** Un changement de statut d'un RDV, avec le commentaire du BDR. */
export interface RdvStatusChange {
  fromStatus: RdvStatus
  toStatus: RdvStatus
  comment: string
  changedAt: Timestamp
}

export const RDV_STATUS_COMMENT_MAX = 500

/** Trace d'un report de RDV : l'ancienne date, et le moment où le changement a été fait. */
export interface MeetingChange {
  previousAt: Timestamp
  changedAt: Timestamp
}

export interface Activity {
  id: string
  ownerId: string
  contactId: string
  accountId: string | null
  type: ActivityType
  occurredAt: Timestamp
  notes: string | null
  createdAt: Timestamp
  transferTo?: string | null
}

export interface CadenceStep {
  dayOffset: number // jours après le démarrage de la cadence
  channel: CadenceChannel
  label: string
}

export interface Cadence {
  id: string
  ownerId: string
  name: string
  steps: CadenceStep[]
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** Un changement de statut d'un contact (journal, non modifiable). */
export interface StatusChange {
  id: string
  ownerId: string
  contactId: string
  fromStatus: ContactStatus | null
  toStatus: ContactStatus
  reason: string | null
  changedAt: Timestamp
  createdAt: Timestamp
  transferTo?: string | null
}

export interface ContactEmail {
  id: string
  contactId: string
  ownerId: string
  address: string // minuscules
  isPrimary: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
  transferTo?: string | null
}

export interface Phone {
  id: string
  contactId: string
  ownerId: string
  number: string // E.164
  label: PhoneLabel
  isPrimary: boolean
  createdAt: Timestamp
  updatedAt: Timestamp
  transferTo?: string | null
}
