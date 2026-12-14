import { useEffect, useMemo, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useAuth } from '@/features/auth/AuthProvider'
import { TransferInputError, checkTransferEmail } from '@/lib/transfer'
import { requestTransfer } from '@/services/transfers.repo'
import { listTeamEmails } from '@/services/users.repo'
import type { Contact } from '@/types/models'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  contacts: Contact[]
  onDone: () => void
}

/** Demande de transfert des contacts sélectionnés à un autre BDR, qui devra l'accepter. */
export function TransferDialog({ open, onOpenChange, contacts, onDone }: Props) {
  const { user } = useAuth()
  const [email, setEmail] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const busy = progress !== null
  const [team, setTeam] = useState<string[]>([])

  // Annuaire de l'équipe, chargé à l'ouverture
  useEffect(() => {
    if (!open) return
    listTeamEmails()
      .then(setTeam)
      .catch(() => setTeam([])) // la saisie manuelle reste possible
  }, [open])

  const myEmail = user?.email?.toLowerCase()
  const suggestions = useMemo(() => {
    const q = email.trim().toLowerCase()
    return team.filter((e) => e !== myEmail && e !== q && (!q || e.includes(q))).slice(0, 6)
  }, [team, email, myEmail])

  async function submit() {
    if (!user?.email) return
    let target: string
    try {
      target = checkTransferEmail(email, user.email)
    } catch (error) {
      toast.error(error instanceof TransferInputError ? error.message : 'Email invalide.')
      return
    }
    setProgress({ done: 0, total: 1 })
    try {
      await requestTransfer(user.uid, user.email, contacts, target, (done, total) => setProgress({ done, total }))
      toast.success(`${contacts.length} contact(s) proposé(s) à ${target}. Ils passeront chez ce BDR dès qu’il aura accepté.`)
      setEmail('')
      onOpenChange(false)
      onDone()
    } catch (error) {
      console.error('Transfert refusé :', error)
      toast.error(
        'Transfert impossible. Vérifiez que l’email est celui d’un BDR qui a accès à l’outil, puis réessayez.',
      )
      onDone() // une partie a pu être écrite : on recharge pour afficher l'état réel
    } finally {
      setProgress(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 p-0 sm:max-w-md">
        <DialogHeader className="border-b px-6 py-4 pr-12">
          <DialogTitle>Transférer {contacts.length} contact(s) à un BDR</DialogTitle>
          <DialogDescription>
            Les contacts partent avec leurs numéros, emails, appels, RDV et historique. Ils restent chez vous jusqu’à ce que le BDR
            accepte.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-2">
          <Label className="text-xs text-muted-foreground" htmlFor="transfer-email">
            Email du BDR destinataire
          </Label>
          <Input
            id="transfer-email"
            type="email"
            autoComplete="off"
            placeholder="Rechercher un BDR par nom ou email…"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !busy && void submit()}
            disabled={busy}
          />
          {!busy && suggestions.length > 0 && (
            <ul className="rounded-md border border-border" aria-label="BDR de l’équipe">
              {suggestions.map((e) => (
                <li key={e}>
                  <button
                    type="button"
                    onClick={() => setEmail(e)}
                    className="w-full cursor-pointer px-3 py-1.5 text-left text-sm hover:bg-accent"
                  >
                    {e}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {busy && (
            <p className="text-xs text-muted-foreground tabular-nums">
              Transfert en cours… {progress.done} / {progress.total}
            </p>
          )}
        </DialogBody>
        <DialogFooter className="border-t px-6 py-4">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Annuler
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={busy || !email.trim()}>
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {busy ? 'Transfert…' : 'Proposer le transfert'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
