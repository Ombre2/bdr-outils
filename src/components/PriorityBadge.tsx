import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { PRIORITY_LABELS, type ContactPriority } from '@/types/models'

// P0 en rouge, P1 en orange, P2 discret
const PRIORITY_CLASSES: Record<ContactPriority, string> = {
  P0: 'border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300',
  P1: 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300',
  P2: 'text-muted-foreground',
}

export function PriorityBadge({ priority, className }: { priority: ContactPriority; className?: string }) {
  return (
    <Badge variant="outline" className={cn('font-medium tabular-nums', PRIORITY_CLASSES[priority], className)} title={`Priorité ${PRIORITY_LABELS[priority]}`}>
      {priority}
    </Badge>
  )
}
