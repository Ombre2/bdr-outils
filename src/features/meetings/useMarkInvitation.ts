import { useState } from 'react'
import { toast } from 'sonner'
import { useInvitations } from '@/features/meetings/InvitationsProvider'
import { setInvitationSent } from '@/services/calls.repo'

/** Marque l'invitation d'un RDV envoyée ou non, puis recharge le compteur. busyId : appel en cours d'enregistrement. */
export function useMarkInvitation(onDone?: () => void) {
  const { reload } = useInvitations()
  const [busyId, setBusyId] = useState<string | null>(null)

  async function mark(callId: string, sent: boolean) {
    if (busyId) return
    setBusyId(callId)
    try {
      await setInvitationSent(callId, sent)
      toast.success(sent ? 'Invitation marquée comme envoyée.' : 'Invitation remise à envoyer.')
      reload()
      onDone?.()
    } catch {
      toast.error('Enregistrement impossible. Réessayez.')
    } finally {
      setBusyId(null)
    }
  }

  return { mark, busyId }
}
