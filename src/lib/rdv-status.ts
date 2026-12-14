import { DEFAULT_RDV_STATUS, RDV_STATUSES, type ContactStatus, type RdvStatus } from '@/types/models'

/** Statut d'un RDV, « À qualifier » s'il n'a pas encore été choisi. */
export function rdvStatusOf(call: { rdvStatus?: RdvStatus | null }): RdvStatus {
  return call.rdvStatus && RDV_STATUSES.includes(call.rdvStatus) ? call.rdvStatus : DEFAULT_RDV_STATUS
}

// Statut du contact qui découle du statut du RDV (absent : le contact ne change pas)
const CONTACT_STATUS_FOR: Partial<Record<RdvStatus, ContactStatus>> = {
  hors_icp: 'Disqualifié',
  dead: 'Disqualifié',
  bonne: 'Qualifié',
  a_recontacter: 'En cours',
  qualifie: 'Qualifié',
  suivi: 'Qualifié',
  oppy: 'Qualifié',
  propal: 'Qualifié',
}

/**
 * Nouveau statut du contact après le choix du statut du RDV, ou null s'il ne change pas.
 * Un contact « Ne plus contacter » n'est jamais modifié automatiquement.
 */
export function contactStatusFor(rdvStatus: RdvStatus, current: ContactStatus): ContactStatus | null {
  if (current === 'Ne plus contacter') return null
  const next = CONTACT_STATUS_FOR[rdvStatus]
  return next && next !== current ? next : null
}

// Couleurs des badges, reprises de la liste utilisée par l'équipe
export const RDV_STATUS_CLASSES: Record<RdvStatus, string> = {
  a_qualifier: 'bg-stone-100 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
  no_show: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  hors_icp: 'bg-orange-100 text-orange-800 dark:bg-orange-950 dark:text-orange-300',
  dead: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  bonne: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300',
  a_recontacter: 'bg-pink-100 text-pink-800 dark:bg-pink-950 dark:text-pink-300',
  qualifie: 'bg-zinc-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-200',
  suivi: 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300',
  oppy: 'bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200',
  propal: 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300',
}

/** Nombre de RDV (appels « RDV pris ») par statut du RDV. */
export function countRdvStatuses(
  calls: readonly { outcome: string; rdvStatus?: RdvStatus | null }[],
): Record<RdvStatus, number> {
  const counts = Object.fromEntries(RDV_STATUSES.map((s) => [s, 0])) as Record<RdvStatus, number>
  for (const call of calls) {
    if (call.outcome === 'RDV pris') counts[rdvStatusOf(call)] += 1
  }
  return counts
}
