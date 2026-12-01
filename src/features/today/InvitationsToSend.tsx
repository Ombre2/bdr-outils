import { useMemo } from 'react'
import { Mail } from 'lucide-react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { useDirectory } from '@/features/directory/DirectoryProvider'
import { useInvitations } from '@/features/meetings/InvitationsProvider'
import { useMarkInvitation } from '@/features/meetings/useMarkInvitation'
import { formatDateTime } from '@/lib/time'

/** Ma Journée : RDV pris dont l'invitation n'est pas encore envoyée. Masqué quand il n'y en a aucun. */
export function InvitationsToSend() {
  const { contacts, accountById } = useDirectory()
  const { pending } = useInvitations()
  const { mark, busyId } = useMarkInvitation()
  const contactById = useMemo(() => new Map(contacts.map((c) => [c.id, c])), [contacts])

  if (pending.length === 0) return null

  return (
    <div className="shrink-0 rounded-md border border-red-300 bg-red-50 px-3 py-2 dark:border-red-800 dark:bg-red-950/30">
      <h2 className="flex items-center gap-2 text-sm font-medium text-red-900 dark:text-red-200">
        <Mail className="size-4" aria-hidden />
        Invitations à envoyer ({pending.length})
      </h2>
      <ul className="mt-2 max-h-48 divide-y divide-red-200 overflow-auto dark:divide-red-900">
        {pending.map((call) => {
          const contact = contactById.get(call.contactId)
          const account = accountById(call.accountId)?.name ?? contact?.accountName
          return (
            <li key={call.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 text-sm">
              <span className="w-40 shrink-0 tabular-nums">RDV {formatDateTime(call.meetingAt!.toDate())}</span>
              <span className="min-w-0 flex-1 truncate">
                {contact ? (
                  <Link to={`/contacts/${contact.id}`} className="font-medium hover:underline">
                    {contact.firstName} {contact.lastName}
                  </Link>
                ) : (
                  <span className="text-muted-foreground">Contact introuvable</span>
                )}
                {account && <span className="text-muted-foreground"> · {account}</span>}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 px-2 text-xs"
                disabled={busyId !== null}
                onClick={() => void mark(call.id, true)}
              >
                {busyId === call.id ? 'Enregistrement…' : 'Marquer envoyée'}
              </Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
