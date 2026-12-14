import { useState } from 'react'
import { Popover } from 'radix-ui'
import { CheckIcon, ChevronDownIcon } from 'lucide-react'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { SEARCH_MIN_OPTIONS, searchFilter } from '@/lib/search-filter'
import { cn } from '@/lib/utils'

// Jeton interne pour l'option « aucun choix » (une valeur vide n'est pas une valeur d'élément valable).
const EMPTY_TOKEN = '__empty__'

export interface FormSelectOption {
  value: string
  label: string
}

interface Props {
  value: string
  onValueChange: (value: string) => void
  options: FormSelectOption[]
  emptyLabel?: string // libellé de l'option « vide » (ex. « — » ou « Tous les pays »). Absent = pas d'option vide.
  placeholder?: string
  ariaLabel?: string
  id?: string
  className?: string
  disabled?: boolean
}

/**
 * Liste déroulante de l'application, avec recherche quand la liste est longue. Son apparence ne dépend pas
 * du thème du système (contrairement à un <select> natif), et elle se contrôle au clavier.
 */
export function FormSelect({
  value,
  onValueChange,
  options,
  emptyLabel,
  placeholder,
  ariaLabel,
  id,
  className,
  disabled,
}: Props) {
  const [open, setOpen] = useState(false)
  const hasEmpty = emptyLabel !== undefined
  const items = [...(hasEmpty ? [{ value: EMPTY_TOKEN, label: emptyLabel }] : []), ...options]
  const selected = value === '' && hasEmpty ? EMPTY_TOKEN : value
  const selectedLabel =
    value === '' ? (hasEmpty ? emptyLabel : placeholder ?? '') : (options.find((o) => o.value === value)?.label ?? value)
  const showPlaceholder = value === '' && !hasEmpty

  function choose(next: string) {
    onValueChange(next === EMPTY_TOKEN ? '' : next)
    setOpen(false)
  }

  return (
    // modal : la liste reste défilable à la molette quand elle s'ouvre dans une fenêtre
    <Popover.Root open={open} onOpenChange={setOpen} modal>
      <Popover.Trigger asChild disabled={disabled}>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          className={cn(
            'flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 py-2 text-left text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30 dark:hover:bg-input/50',
            className,
          )}
        >
          <span className={cn('truncate', showPlaceholder && 'text-muted-foreground')}>
            {showPlaceholder ? (placeholder ?? '—') : selectedLabel}
          </span>
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="z-50 w-[var(--radix-popover-trigger-width)] min-w-[8rem] overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md"
        >
          <Command filter={searchFilter}>
            {items.length >= SEARCH_MIN_OPTIONS && <CommandInput placeholder="Rechercher…" />}
            <CommandList className="max-h-72">
              <CommandEmpty>Aucun résultat.</CommandEmpty>
              {items.map((o) => (
                <CommandItem key={o.value} value={o.value} keywords={[o.label]} onSelect={() => choose(o.value)} className="cursor-pointer">
                  <span className="flex-1 truncate">{o.label}</span>
                  {o.value === selected && <CheckIcon className="size-4" aria-hidden />}
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
