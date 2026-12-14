import { Popover } from 'radix-ui'
import { CheckIcon, ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { SEARCH_MIN_OPTIONS, searchFilter } from '@/lib/search-filter'
import { cn } from '@/lib/utils'

export interface MultiFilterOption {
  value: string
  label: string
}

interface Props {
  label: string // libellé du filtre, ex. « Pays »
  options: MultiFilterOption[]
  selected: string[]
  onChange: (selected: string[]) => void
  className?: string
}

/**
 * Filtre à choix multiples : on coche plusieurs valeurs, avec recherche quand la liste est longue.
 * Aucune valeur cochée = tout afficher.
 */
export function MultiSelectFilter({ label, options, selected, onChange, className }: Props) {
  const toggle = (value: string) => {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value])
  }

  const summary =
    selected.length === 0
      ? `Tous`
      : selected.length === 1
        ? (options.find((o) => o.value === selected[0])?.label ?? selected[0])
        : `${selected.length} sélectionnés`

  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <Button variant="outline" size="sm" className={`h-9 justify-between gap-2 font-normal ${className ?? ''}`} aria-label={`Filtrer par ${label.toLowerCase()}`}>
          <span className="truncate">
            {label} : <span className="text-muted-foreground">{summary}</span>
          </span>
          <ChevronDown className="size-4 opacity-60" aria-hidden />
        </Button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={4}
          className="z-50 w-64 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md"
        >
          <Command filter={searchFilter}>
            {options.length >= SEARCH_MIN_OPTIONS && <CommandInput placeholder={`Rechercher ${label.toLowerCase()}…`} />}
            <CommandList className="max-h-72">
              <CommandEmpty>{options.length === 0 ? 'Aucune valeur' : 'Aucun résultat.'}</CommandEmpty>
              {options.map((o) => {
                const checked = selected.includes(o.value)
                return (
                  // La liste reste ouverte : on peut cocher plusieurs valeurs d'affilée
                  <CommandItem key={o.value} value={o.value} keywords={[o.label]} onSelect={() => toggle(o.value)} className="cursor-pointer">
                    <span
                      className={cn(
                        'flex size-4 shrink-0 items-center justify-center rounded-sm border',
                        checked ? 'border-primary bg-primary text-primary-foreground' : 'border-input',
                      )}
                      aria-hidden
                    >
                      {checked && <CheckIcon className="size-3 text-current" />}
                    </span>
                    <span className="flex-1 truncate">{o.label}</span>
                  </CommandItem>
                )
              })}
            </CommandList>
          </Command>
          {selected.length > 0 && (
            <button
              type="button"
              className="w-full cursor-pointer border-t px-3 py-2 text-left text-sm text-muted-foreground hover:text-foreground"
              onClick={() => onChange([])}
            >
              Tout effacer
            </button>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
