import { useMemo, useState, type ReactNode } from 'react'
import { Copy, Loader2, X } from 'lucide-react'
import Papa from 'papaparse'
import { saveAs } from 'file-saver'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { FormSelect } from '@/components/FormSelect'
import { useAuth } from '@/features/auth/AuthProvider'
import { useDirectory } from '@/features/directory/DirectoryProvider'
import {
  ACCOUNT_FIELDS,
  CONTACT_FIELDS,
  IMPORT_FIELD_HELP,
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  detectMapping,
  isMappingValid,
  mappingWarnings,
  planImport,
  type Mapping,
  type MappingField,
  type PlannedRow,
  type RowStatus,
} from '@/lib/csv-import'
import { accountsCsv, callsCsv, contactsCsv, groupCallsByContact, importTemplateCsv, utf16le } from '@/lib/csv-export'
import { COUNTRIES } from '@/lib/geo'
import { claudeImportPrompt } from '@/lib/import-prompt'
import { normalizeText } from '@/lib/text'
import { PERIOD_KEYS, PERIOD_LABELS, periodRange, type PeriodKey } from '@/lib/period'
import { runImport } from '@/services/import.service'
import { listCallsBetween } from '@/services/calls.repo'
import { cn } from '@/lib/utils'
import { useCsvDownload } from '@/components/useCsvDownload'

type Tab = 'import' | 'export'

export function ImportExportPage() {
  const { teamView } = useDirectory()
  const [tab, setTab] = useState<Tab>('import')
  if (teamView) {
    return (
      <section className="space-y-5">
        <header>
          <h1 className="text-lg font-semibold tracking-tight">Import / Export</h1>
          <p className="text-sm text-muted-foreground">
            Réservé aux BDR. Le compte administrateur consulte les données de l’équipe dans les autres écrans.
          </p>
        </header>
      </section>
    )
  }
  return (
    <section className="space-y-5">
      {/* En-tête fixe au défilement (le fond masque le contenu qui passe dessous) */}
      <div className="sticky top-0 z-20 -mx-4 -mt-4 space-y-3 border-b border-border bg-background px-4 pt-4 pb-3 md:-mx-6 md:-mt-5 md:px-6 md:pt-5">
        <header>
          <h1 className="text-lg font-semibold tracking-tight">Import / Export</h1>
          <p className="text-sm text-muted-foreground">Fichiers CSV. Les données sont nettoyées avant toute écriture.</p>
        </header>

        <div className="inline-flex rounded-md border border-border p-0.5" role="tablist">
          {(['import', 'export'] as Tab[]).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                'rounded-sm px-3 py-1 text-sm text-muted-foreground hover:text-foreground',
                tab === t && 'bg-accent font-medium text-foreground',
              )}
            >
              {t === 'import' ? 'Importer' : 'Exporter'}
            </button>
          ))}
        </div>
      </div>

      {tab === 'import' ? <ImportPanel /> : <ExportPanel />}
    </section>
  )
}

/* ------------------------------------------------------------------ IMPORT */

type Step = 'file' | 'mapping' | 'preview' | 'done'

/** Tableau d'aide : un champ par ligne, avec les en-têtes reconnus et ses règles. */
function FieldHelpTable({ title, fields }: { title: string; fields: (MappingField | 'phones' | 'emails')[] }) {
  return (
    <div className="space-y-1.5">
      <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
      <div className="rounded-md border">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead className="w-[30%] sm:w-36">Champ</TableHead>
              <TableHead>Règles et en-têtes reconnus</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {fields.map((field) => {
              const help = IMPORT_FIELD_HELP[field]
              return (
                <TableRow key={field}>
                  <TableCell className="whitespace-normal align-top font-medium">
                    {help.name}
                    {help.required && <span className="text-destructive"> *</span>}
                  </TableCell>
                  <TableCell className="whitespace-normal align-top text-muted-foreground">
                    {help.rules}
                    <span className="mt-1 block text-xs">En-têtes : {help.headers}</span>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function ImportPanel() {
  const { user } = useAuth()
  const { phones, emails, accounts, refresh } = useDirectory()
  const [step, setStep] = useState<Step>('file')
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<Record<string, string>[]>([])
  const [fileName, setFileName] = useState('')
  const [mapping, setMapping] = useState<Mapping>({ fields: {}, phones: [], emails: [] })
  const [defaultCountry, setDefaultCountry] = useState('MG')
  const [plan, setPlan] = useState<PlannedRow[]>([])
  const [createAccounts, setCreateAccounts] = useState(true)
  const [progress, setProgress] = useState<{ stage: string; done: number; total: number } | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onFile(file: File | undefined) {
    if (!file) return
    if (file.size > MAX_IMPORT_BYTES) {
      toast.error('Fichier trop volumineux (5 Mo maximum).')
      return
    }
    // Le modèle et les exports sont en UTF-16LE (BOM FF FE) ; les autres fichiers en UTF-8
    const bom = new Uint8Array(await file.slice(0, 2).arrayBuffer())
    const encoding = bom[0] === 0xff && bom[1] === 0xfe ? 'utf-16le' : 'utf-8'
    Papa.parse<Record<string, string>>(file, {
      header: true,
      encoding,
      skipEmptyLines: 'greedy',
      delimitersToGuess: [',', ';', '\t'],
      transformHeader: (h) => h.replace(/^﻿/, '').trim(),
      complete: (res) => {
        const fields = res.meta.fields ?? []
        if (fields.length === 0 || res.data.length === 0) {
          toast.error('Fichier vide ou sans en-têtes.')
          return
        }
        if (res.data.length > MAX_IMPORT_ROWS) {
          toast.warning(`Seules les ${MAX_IMPORT_ROWS} premières lignes seront traitées.`)
        }
        setFileName(file.name)
        setHeaders(fields)
        setRows(res.data)
        setMapping(detectMapping(fields)) // correspondance pré-remplie, modifiable à la main
        setStep('mapping')
      },
      error: () => toast.error('Lecture du fichier impossible.'),
    })
  }

  function runPlan() {
    const existingEmails = new Set(emails.map((e) => e.address))
    const existingPhones = new Set(phones.map((p) => p.number))
    const existingAccountKeys = new Set(accounts.map((a) => normalizeText(a.name)))
    const planned = planImport(rows, {
      mapping,
      defaultCountry: defaultCountry || null,
      existingEmails,
      existingPhones,
      existingAccountKeys,
    })
    setPlan(planned)
    setStep('preview')
  }

  const counts = useMemo(() => {
    const c: Record<RowStatus, number> = { ready: 0, warning: 0, error: 0, duplicate: 0 }
    plan.forEach((r) => (c[r.status] += 1))
    return c
  }, [plan])

  const importable = plan.filter((r) => r.contact && (r.status === 'ready' || r.status === 'warning'))

  async function doImport() {
    if (!user || importable.length === 0) return
    setBusy(true)
    setProgress({ stage: 'Préparation', done: 0, total: importable.length })
    try {
      const accountIdByKey = new Map(accounts.map((a) => [normalizeText(a.name), a.id]))
      const res = await runImport(
        user.uid,
        importable.map((r) => r.contact!),
        {
          createMissingAccounts: createAccounts,
          accountIdByKey,
          onProgress: (stage, done, total) => setProgress({ stage, done, total }),
        },
      )
      await refresh()
      setResult(
        `${res.contactsCreated} contact(s) importé(s)` +
          (res.accountsCreated ? `, ${res.accountsCreated} compte(s) créé(s)` : '') +
          (res.accountsLinked ? `, ${res.accountsLinked} compte(s) existant(s) rattaché(s)` : '') +
          (res.contactsFailed ? `, ${res.contactsFailed} en échec` : '') +
          (res.phonesIncomplete
            ? `, ${res.phonesIncomplete} sans numéro (erreur d'écriture : ${res.subError ?? 'inconnue'}, voir la console F12)`
            : '') +
          '.',
      )
      setStep('done')
    } catch {
      toast.error('Import interrompu. Les lots déjà écrits sont conservés. Vérifiez la liste des contacts.')
    } finally {
      setBusy(false)
      setProgress(null)
    }
  }

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(claudeImportPrompt())
      toast.success('Prompt copié. Collez-le dans Claude avec votre fichier.')
    } catch {
      toast.error('Copie impossible. Ouvrez « Voir le prompt » et copiez le texte manuellement.')
    }
  }

  function downloadTemplate() {
    saveAs(new Blob([utf16le(importTemplateCsv())], { type: 'text/csv;charset=utf-16le' }), 'modele-import-contacts.csv')
  }

  function reset() {
    setStep('file')
    setRows([])
    setHeaders([])
    setPlan([])
    setResult(null)
  }

  if (step === 'file') {
    return (
      <div className="space-y-6">
        <div className="space-y-3 rounded-md border border-dashed border-border p-8 text-center">
          <p className="text-sm text-muted-foreground">
            Fichier CSV avec en-têtes (séparateur virgule, point-virgule ou tabulation). 5 Mo et {MAX_IMPORT_ROWS} lignes maximum.
          </p>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void onFile(e.target.files?.[0])}
            className="mx-auto block text-sm"
            aria-label="Choisir un fichier CSV"
          />
        </div>

        <div className="max-w-3xl space-y-3 xl:max-w-none">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-medium">Format attendu</h2>
            <Button variant="outline" size="sm" onClick={downloadTemplate}>
              Télécharger un exemple de fichier
            </Button>
          </div>
          {/* Grand écran : contact et entreprise côte à côte */}
          <div className="grid items-start gap-4 xl:grid-cols-2">
          <FieldHelpTable title="Contact" fields={[...CONTACT_FIELDS.slice(0, 3), 'phones', 'emails', ...CONTACT_FIELDS.slice(3)]} />
          <FieldHelpTable title="Entreprise (compte)" fields={[...ACCOUNT_FIELDS]} />
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
            <li>Une ligne dont un email ou un téléphone existe déjà (dans l’application ou plus haut dans le fichier) est ignorée comme doublon.</li>
            <li>Une colonne absente ou vide n’empêche pas l’import : le champ reste vide ou prend sa valeur par défaut.</li>
          </ul>
          <p className="text-xs text-muted-foreground">
            Les colonnes sont reconnues automatiquement à partir de leurs en-têtes. Vous pouvez corriger la correspondance avant l'import. * : obligatoire.
          </p>
        </div>

        <div className="max-w-3xl space-y-3 rounded-md border border-border p-4 xl:max-w-none">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-medium">Préparer un fichier avec Claude</h2>
            <Button variant="outline" size="sm" onClick={() => void copyPrompt()}>
              <Copy className="size-4" aria-hidden />
              Copier le prompt
            </Button>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Copiez le prompt et collez-le une fois au début d'une conversation Claude.</li>
            <li>Joignez votre fichier (export CRM, LinkedIn, liste de salon…). Claude vous demande sa Source et vérifie la correspondance des colonnes avec vous.</li>
            <li>Importez ici le fichier CSV qu'il vous rend. Pour un autre fichier, continuez dans la même conversation.</li>
          </ol>
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Voir le prompt</summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">{claudeImportPrompt()}</pre>
          </details>
        </div>
      </div>
    )
  }

  if (step === 'mapping') {
    // Première valeur non vide de la colonne, pour reconnaître son contenu
    const sample = (header: string | undefined): string => {
      if (!header) return ''
      const value = rows.find((r) => r[header]?.trim())?.[header]?.trim() ?? ''
      return value.length > 40 ? `${value.slice(0, 40)}…` : value
    }
    const headerOptions = headers.map((h) => ({ value: h, label: h }))
    const used = new Set<string>([
      ...Object.values(mapping.fields).filter((v): v is string => !!v),
      ...mapping.phones,
      ...mapping.emails,
    ])
    const ignored = headers.filter((h) => !used.has(h))
    const warnings = mappingWarnings(mapping)
    const valid = isMappingValid(mapping)

    const fieldName = (key: MappingField | 'phones' | 'emails') => (
      <TableCell className="whitespace-normal align-top font-medium">
        {IMPORT_FIELD_HELP[key].name}
        {IMPORT_FIELD_HELP[key].required && <span className="text-destructive"> *</span>}
      </TableCell>
    )
    const fieldRow = (field: MappingField) => (
      <TableRow key={field}>
        {fieldName(field)}
        <TableCell className="align-top">
          <FormSelect
            value={mapping.fields[field] ?? ''}
            onValueChange={(v) => setMapping((m) => ({ ...m, fields: { ...m.fields, [field]: v || undefined } }))}
            options={headerOptions}
            emptyLabel="— ne pas importer —"
            ariaLabel={`Colonne du fichier pour ${IMPORT_FIELD_HELP[field].name}`}
          />
        </TableCell>
        <TableCell className="truncate align-top text-muted-foreground">{sample(mapping.fields[field])}</TableCell>
      </TableRow>
    )
    // Téléphones et emails : plusieurs colonnes possibles
    const columnsRow = (key: 'phones' | 'emails') => {
      const available = headerOptions.filter((o) => !mapping[key].includes(o.value))
      return (
        <TableRow key={key}>
          {fieldName(key)}
          <TableCell className="space-y-1.5 whitespace-normal align-top">
            {mapping[key].length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {mapping[key].map((h) => (
                  <Badge key={h} variant="secondary" className="gap-1 font-normal">
                    {h}
                    <button
                      type="button"
                      className="cursor-pointer rounded-sm opacity-70 hover:opacity-100"
                      aria-label={`Retirer la colonne ${h}`}
                      onClick={() => setMapping((m) => ({ ...m, [key]: m[key].filter((x) => x !== h) }))}
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  </Badge>
                ))}
              </div>
            )}
            {available.length > 0 && (
              <FormSelect
                value=""
                onValueChange={(v) => v && setMapping((m) => ({ ...m, [key]: [...m[key], v] }))}
                options={available}
                placeholder={mapping[key].length > 0 ? '+ Ajouter une colonne' : '— ne pas importer —'}
                ariaLabel={`Ajouter une colonne pour ${IMPORT_FIELD_HELP[key].name}`}
              />
            )}
          </TableCell>
          <TableCell className="truncate align-top text-muted-foreground">
            {mapping[key].map(sample).filter(Boolean).join(' · ')}
          </TableCell>
        </TableRow>
      )
    }
    const mappingTable = (title: string, body: ReactNode) => (
      <div className="space-y-1.5">
        <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</h3>
        <div className="rounded-md border">
          <Table className="table-fixed">
            <TableHeader>
              <TableRow>
                <TableHead className="w-[30%]">Champ BDR Outils</TableHead>
                <TableHead className="w-[38%]">Colonne du fichier</TableHead>
                <TableHead>Exemple</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>{body}</TableBody>
          </Table>
        </div>
      </div>
    )

    return (
      <div className="space-y-6">
        <p className="text-sm text-muted-foreground">
          {fileName} · {rows.length} ligne(s). Correspondance détectée à partir des en-têtes : vérifiez-la et corrigez-la si besoin.
          <span className="text-destructive"> *</span> : obligatoire.
        </p>

        <div className="grid items-start gap-4 xl:grid-cols-2">
          {mappingTable(
            'Contact',
            <>
              {CONTACT_FIELDS.slice(0, 3).map(fieldRow)}
              {columnsRow('phones')}
              {columnsRow('emails')}
              {CONTACT_FIELDS.slice(3).map(fieldRow)}
            </>,
          )}
          {mappingTable('Entreprise (compte)', ACCOUNT_FIELDS.map(fieldRow))}
        </div>

        {ignored.length > 0 && <p className="text-xs text-muted-foreground">Colonnes du fichier non importées : {ignored.join(', ')}</p>}

        {warnings.map((w) => (
          <p key={w} className="text-sm text-amber-700 dark:text-amber-400">
            {w}
          </p>
        ))}

        <label className="block max-w-xs space-y-1.5">
          <span className="text-xs text-muted-foreground">Pays par défaut (numéros sans indicatif)</span>
          <FormSelect
            value={defaultCountry}
            onValueChange={(v) => setDefaultCountry(v)}
            options={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))}
            ariaLabel="Pays par défaut"
          />
        </label>

        {/* Boutons fixes en bas de l'écran au défilement */}
        <div className="sticky bottom-0 z-20 -mx-4 space-y-2 border-t border-border bg-background px-4 py-3 md:-mx-6 md:px-6">
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={reset}>
              Annuler
            </Button>
            <Button onClick={runPlan} disabled={!valid}>
              Vérifier les données
            </Button>
          </div>
          {!valid && (
            <p className="text-xs text-destructive">Choisissez une colonne pour Source, Prénom, Nom et Entreprise.</p>
          )}
        </div>
      </div>
    )
  }

  if (step === 'preview') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap gap-6 text-sm">
          <Count label="Prêtes" value={counts.ready} />
          <Count label="Prêtes avec corrections" value={counts.warning} />
          <Count label="Doublons (ignorés)" value={counts.duplicate} />
          <Count label="Rejetées" value={counts.error} warn={counts.error > 0} />
        </div>

        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={createAccounts} onCheckedChange={(v) => setCreateAccounts(v === true)} />
          Créer les comptes (entreprises) qui n'existent pas encore
        </label>

        <div className="max-h-[50svh] overflow-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-background">
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-3 py-2 font-medium">Ligne</th>
                <th className="px-3 py-2 font-medium">Contact</th>
                <th className="px-3 py-2 font-medium">Téléphones</th>
                <th className="px-3 py-2 font-medium">Statut</th>
                <th className="px-3 py-2 font-medium">Remarques</th>
              </tr>
            </thead>
            <tbody>
              {plan.slice(0, 300).map((r, i) => (
                <tr key={`${r.line}-${i}`} className="border-b border-border last:border-0 align-top">
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.line || '—'}</td>
                  <td className="px-3 py-2">
                    {r.contact ? `${r.contact.firstName} ${r.contact.lastName}` : '—'}
                    {r.contact?.account && (
                      <span className="block text-xs text-muted-foreground">{r.contact.account.name}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{r.contact?.phones.map((p) => p.number).join(', ') || '—'}</td>
                  <td className="px-3 py-2">
                    <Badge variant={r.status === 'error' ? 'destructive' : 'outline'} className="font-normal">
                      {STATUS_LABEL[r.status]}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{r.messages.join(' ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {plan.length > 300 && (
          <p className="text-xs text-muted-foreground">Aperçu limité aux 300 premières lignes.</p>
        )}

        {progress && (
          <div className="max-w-md space-y-1.5" role="status" aria-live="polite">
            <div className="flex justify-between text-sm">
              <span>{progress.stage}…</span>
              <span className="tabular-nums text-muted-foreground">
                {progress.done} / {progress.total} ({progress.total ? Math.round((progress.done / progress.total) * 100) : 0} %)
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-[width] duration-300"
                style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setStep('mapping')} disabled={busy}>
            Retour
          </Button>
          <Button onClick={() => void doImport()} disabled={busy || importable.length === 0}>
            Importer {importable.length} contact(s)
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <p className="text-sm">{result}</p>
      <Button variant="outline" onClick={reset}>
        Nouvel import
      </Button>
    </div>
  )
}

const STATUS_LABEL: Record<RowStatus, string> = {
  ready: 'Prête',
  warning: 'Corrigée',
  duplicate: 'Doublon',
  error: 'Rejetée',
}

function Count({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
  return (
    <div>
      <p className={cn('text-lg font-semibold tabular-nums', warn && 'text-destructive')}>{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  )
}

/* ------------------------------------------------------------------ EXPORT */

type Dataset = 'contacts' | 'accounts' | 'calls'

function ExportPanel() {
  const { user } = useAuth()
  const { contacts, accounts, phonesOf, emailsOf, accountById, cadenceById } = useDirectory()
  const [dataset, setDataset] = useState<Dataset>('contacts')
  const [period, setPeriod] = useState<PeriodKey>('month')
  const { busy, download: save } = useCsvDownload()

  function download() {
    if (!user) return
    void save(async () => {
      if (dataset === 'contacts') {
        const callsByContact = groupCallsByContact(await listCallsBetween(user.uid, new Date(0), new Date()))
        return {
          csv: contactsCsv(contacts, {
            phonesOf,
            emailsOf,
            accountById,
            cadenceName: (id) => cadenceById(id)?.name,
            callsOf: (id) => callsByContact.get(id) ?? [],
          }),
          name: 'contacts',
        }
      }
      if (dataset === 'accounts') {
        const counts = new Map<string, number>()
        contacts.forEach((c) => c.accountId && counts.set(c.accountId, (counts.get(c.accountId) ?? 0) + 1))
        return { csv: accountsCsv(accounts, { contactCount: (id) => counts.get(id) ?? 0 }), name: 'comptes' }
      }
      const range = periodRange(period)
      if (!range) throw new Error('Période invalide')
      const calls = await listCallsBetween(user.uid, range.start, range.end)
      const byId = new Map(contacts.map((c) => [c.id, `${c.firstName} ${c.lastName}`]))
      return {
        csv: callsCsv(calls, (id) => byId.get(id) ?? '', (id) => accountById(id ?? null)?.name),
        name: `appels-${PERIOD_LABELS[period].toLowerCase().replace(/\s+/g, '-')}`,
      }
    })
  }

  return (
    <div className="max-w-xl space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="text-xs text-muted-foreground">Données</span>
          <FormSelect
            value={dataset}
            onValueChange={(v) => setDataset(v as Dataset)}
            options={[
              { value: 'contacts', label: `Contacts (${contacts.length})` },
              { value: 'accounts', label: `Comptes (${accounts.length})` },
              { value: 'calls', label: 'Appels (par période)' },
            ]}
            ariaLabel="Données à exporter"
          />
        </label>
        {dataset === 'calls' && (
          <label className="space-y-1.5">
            <span className="text-xs text-muted-foreground">Période</span>
            <FormSelect
              value={period}
              onValueChange={(v) => setPeriod(v as PeriodKey)}
              options={PERIOD_KEYS.filter((k) => k !== 'custom').map((k) => ({ value: k, label: PERIOD_LABELS[k] }))}
              ariaLabel="Période"
            />
          </label>
        )}
      </div>

      <p className="text-xs text-muted-foreground">
        Le fichier contient des données personnelles. Ne le transmettez que par un canal autorisé. Il est encodé en UTF-8
        avec séparateur « ; » (ouverture directe dans Excel). Les cellules commençant par =, +, - ou @ sont neutralisées.
      </p>

      <Button onClick={download} disabled={busy}>
        {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
        Télécharger le CSV
      </Button>
    </div>
  )
}
