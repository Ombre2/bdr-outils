import type { Call } from '@/types/models'

/**
 * Invitation à envoyer : RDV pris, date du RDV connue et pas encore passée, invitation pas encore marquée envoyée.
 * Un RDV déjà passé n'est plus signalé : l'invitation n'a plus d'intérêt.
 */
export function needsInvitation(call: Pick<Call, 'outcome' | 'meetingAt' | 'invitationSentAt'>, now: number): boolean {
  return call.outcome === 'RDV pris' && !!call.meetingAt && !call.invitationSentAt && call.meetingAt.toMillis() >= now
}

/** Appels dont l'invitation reste à envoyer, du RDV le plus proche au plus lointain. */
export function pendingInvitations<T extends Pick<Call, 'outcome' | 'meetingAt' | 'invitationSentAt'>>(calls: T[], now: number): T[] {
  return calls
    .filter((c) => needsInvitation(c, now))
    .sort((a, b) => a.meetingAt!.toMillis() - b.meetingAt!.toMillis())
}
