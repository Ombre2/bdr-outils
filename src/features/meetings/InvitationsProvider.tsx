import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router'
import { useAuth } from '@/features/auth/AuthProvider'
import { useDirectory } from '@/features/directory/DirectoryProvider'
import { pendingInvitations } from '@/lib/invitation'
import { listMeetingsForOwner } from '@/services/calls.repo'
import type { Call } from '@/types/models'

interface InvitationsValue {
  /** RDV dont l'invitation reste à envoyer, du plus proche au plus lointain. */
  pending: Call[]
  /** À appeler après un changement (invitation marquée, RDV pris ou reporté). */
  reload: () => void
}

const InvitationsContext = createContext<InvitationsValue | null>(null)

/** Invitations de RDV à envoyer, partagées par le menu, Ma Journée et la page Rendez-vous. Vue personnelle seulement. */
export function InvitationsProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth()
  const { teamView, contacts } = useDirectory()
  // Rechargé à chaque changement de page et après chaque appel loggé (les contacts sont alors rechargés)
  const { pathname } = useLocation()
  // RDV chargés et heure du chargement (sépare les RDV à venir des RDV passés)
  const [loaded, setLoaded] = useState<{ meetings: Call[]; at: number }>({ meetings: [], at: 0 })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    if (!user || teamView) return
    let cancelled = false
    listMeetingsForOwner(user.uid)
      .then((list) => !cancelled && setLoaded({ meetings: list, at: Date.now() }))
      .catch(() => !cancelled && setLoaded({ meetings: [], at: Date.now() }))
    return () => {
      cancelled = true
    }
  }, [user, teamView, reloadKey, pathname, contacts])

  const reload = useCallback(() => setReloadKey((k) => k + 1), [])
  const value = useMemo(
    () => ({ pending: teamView ? [] : pendingInvitations(loaded.meetings, loaded.at), reload }),
    [loaded, teamView, reload],
  )

  return <InvitationsContext.Provider value={value}>{children}</InvitationsContext.Provider>
}

export function useInvitations(): InvitationsValue {
  const value = useContext(InvitationsContext)
  if (!value) throw new Error('useInvitations doit être utilisé dans InvitationsProvider')
  return value
}
