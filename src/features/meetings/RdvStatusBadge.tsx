import { RDV_STATUS_CLASSES } from '@/lib/rdv-status'
import { cn } from '@/lib/utils'
import { RDV_STATUS_LABELS, type RdvStatus } from '@/types/models'

/** Badge coloré du statut d'un RDV (lecture seule : le statut se choisit en faisant le compte rendu). */
export function RdvStatusBadge({ status, className }: { status: RdvStatus; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap',
        RDV_STATUS_CLASSES[status],
        className,
      )}
    >
      {RDV_STATUS_LABELS[status]}
    </span>
  )
}
