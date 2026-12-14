import { useCallback, useEffect, useState } from 'react'
import { Inbox, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useAuth } from '@/features/auth/AuthProvider'
import { useDirectory } from '@/features/directory/DirectoryProvider'
import { countryLabel } from '@/lib/geo'
import { acceptTransfers, declineTransfers, listIncomingTransfers } from '@/services/transfers.repo'
import type { Contact } from '@/types/models'

/** Contacts qu'un autre BDR propose de transférer : acceptation ou refus, en tout ou en partie. */
export function IncomingTransfers() {
  const { user } = useAuth()
  const { accounts, refresh, teamView } = useDirectory()
  const email = user?.email ?? null
  const [incoming, setIncoming] = useState<Contact[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [action, setAction] = useState<'accept' | 'decline' | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)

  const load = useCallback(async () => {
    if (!email || teamView) return
    try {
      setIncoming(await listIncomingTransfers(email))
    } catch (error) {
      console.error('Lecture des transferts reçus en échec :', error)
    }
  }, [email, teamView])

  useEffect(() => {
    void load()
  }, [load])

  if (teamView || incoming.length === 0 || !user || !email) return null

  const targets = selected.length > 0 ? incoming.filter((c) => selected.includes(c.id)) : incoming
  const senders = [...new Set(incoming.map((c) => c.transferFrom).filter((v): v is string => !!v))]

  async function run(kind: 'accept' | 'decline') {
    if (!user || !email) return
    setAction(kind)
    setProgress({ done: 0, total: 1 })
    const onProgress = (done: number, total: number) => setProgress({ done, total })
    try {
      if (kind === 'accept') {
        const { accountsCreated } = await acceptTransfers(user.uid, email, targets, accounts, incoming, onProgress)
        toast.success(
          `${targets.length} contact(s) ajouté(s) à vos contacts, avec leur historique` +
            (accountsCreated > 0 ? ` et ${accountsCreated} compte(s) copié(s).` : '.'),
        )
      } else {
        await declineTransfers(email, targets, incoming, onProgress)
        toast.success(`${targets.length} contact(s) refusé(s). Ils restent chez le BDR d’origine.`)
      }
    } catch (error) {
      console.error('Transfert en échec :', error)
      toast.error('Une partie du transfert n’a pas pu être enregistrée. Réessayez : les contacts restants sont toujours listés.')
    } finally {
      setSelected([])
      setAction(null)
      setProgress(null)
      await load()
      await refresh()
    }
  }

  const busy = action !== null
  const toggle = (id: string) => setSelected((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]))

  return (
    <div className="space-y-2 rounded-md border border-primary/40 bg-accent/40 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <Inbox className="size-4 text-primary" aria-hidden />
        <span className="font-medium">
          {incoming.length} contact(s) reçu(s){senders.length > 0 && ` de ${senders.join(', ')}`}
        </span>
        {busy && progress && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {action === 'accept' ? 'Acceptation' : 'Refus'} en cours… {progress.done} / {progress.total}
          </span>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" onClick={() => void run('accept')} disabled={busy}>
            {action === 'accept' && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {selected.length > 0 ? `Accepter la sélection (${selected.length})` : 'Tout accepter'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => void run('decline')} disabled={busy}>
            {action === 'decline' && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {selected.length > 0 ? `Refuser la sélection (${selected.length})` : 'Tout refuser'}
          </Button>
        </div>
      </div>
      <ul className="max-h-48 space-y-1 overflow-auto">
        {incoming.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <Checkbox
              checked={selected.includes(c.id)}
              onCheckedChange={() => toggle(c.id)}
              disabled={busy}
              aria-label={`Sélectionner ${c.firstName} ${c.lastName}`}
            />
            <span className="font-medium">
              {c.firstName} {c.lastName}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {[c.title, c.accountName, c.country ? countryLabel(c.country) : null].filter(Boolean).join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
