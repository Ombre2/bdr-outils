import { useEffect, useState } from 'react'
import { useAuth } from '@/features/auth/AuthProvider'
import { useDirectory } from '@/features/directory/DirectoryProvider'
import { listRdvCallsForOwner, listTeamRdvCalls } from '@/services/calls.repo'
import type { Call, MeetingChange } from '@/types/models'

/** Date du RDV : la date du rendez-vous si elle est renseignée, sinon la date de l'appel. */
export function rdvDateOf(call: Call): Date {
  return (call.meetingAt ?? call.calledAt).toDate()
}

/** Un rendez-vous d'un appel « RDV pris » : le RDV de l'appel ou un RDV de suivi. */
export interface MeetingItem {
  number: number // position par date (1 = le plus ancien)
  followUpIndex: number | null // null : RDV de l'appel ; sinon index dans call.followUps
  at: Date
  description: string | null // RDV de suivi seulement
  compteRendu: string | null
  history: MeetingChange[] // reports de ce RDV (anciennes dates)
}

/**
 * Tous les RDV d'un appel, classés et numérotés par date :
 * un RDV saisi en retard prend sa place chronologique, pas le dernier numéro.
 */
export function meetingsOf(call: Call): MeetingItem[] {
  const first = {
    followUpIndex: null,
    at: rdvDateOf(call),
    description: null,
    compteRendu: call.compteRendu ?? null,
    history: call.meetingHistory ?? [],
  }
  const followUps = (call.followUps ?? []).map((f, i) => ({
    followUpIndex: i,
    at: f.meetingAt.toDate(),
    description: f.description ?? null,
    compteRendu: f.compteRendu,
    history: f.meetingHistory ?? [],
  }))
  return [first, ...followUps]
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .map((m, i) => ({ ...m, number: i + 1 }))
}

/** Dernier RDV d'un appel (le dernier RDV de suivi s'il y en a un). */
export function lastMeetingOf(call: Call): MeetingItem {
  return meetingsOf(call).reduce((latest, m) => (m.at > latest.at ? m : latest))
}

/**
 * Dernier RDV pris par contact (l'appel complet, pour afficher le détail et le compte rendu).
 * Vue admin : RDV de toute l'équipe (lecture seule).
 */
export function useRdvCalls(reloadKey = 0): Map<string, Call> {
  const { user } = useAuth()
  const { teamView } = useDirectory()
  const [rdvCalls, setRdvCalls] = useState<Map<string, Call>>(new Map())

  useEffect(() => {
    if (!user) return
    let cancelled = false
    const load = teamView ? listTeamRdvCalls() : listRdvCallsForOwner(user.uid)
    load
      .then((calls) => {
        if (cancelled) return
        const latest = new Map<string, Call>()
        for (const call of calls) {
          const previous = latest.get(call.contactId)
          if (!previous || lastMeetingOf(call).at > lastMeetingOf(previous).at) latest.set(call.contactId, call)
        }
        setRdvCalls(latest)
      })
      .catch(() => !cancelled && setRdvCalls(new Map()))
    return () => {
      cancelled = true
    }
  }, [user, teamView, reloadKey])

  return rdvCalls
}
