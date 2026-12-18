import Papa from 'papaparse'
import { describe, expect, it } from 'vitest'
import { detectMapping, isMappingValid, planImport } from '@/lib/csv-import'
import { IMPORT_TEMPLATE_HEADERS } from '@/lib/csv-export'
import { COUNTRIES } from '@/lib/geo'
import { claudeImportPrompt } from '@/lib/import-prompt'

describe('prompt Claude pour l\'import', () => {
  const prompt = claudeImportPrompt()

  it('reprend les en-têtes du modèle, dans l\'ordre, et tous les pays', () => {
    expect(prompt).toContain(IMPORT_TEMPLATE_HEADERS.join(';'))
    COUNTRIES.forEach((c) => expect(prompt).toContain(c.name))
  })

  it('la ligne d\'exemple du prompt s\'importe sans rejet', () => {
    const lines = prompt.split('\n')
    const header = IMPORT_TEMPLATE_HEADERS.join(';')
    const example = lines[lines.indexOf('Exemple de ligne correcte :') + 1]
    const parsed = Papa.parse<Record<string, string>>(`${header}\n${example}`, { header: true, delimiter: ';' })
    const mapping = detectMapping(parsed.meta.fields ?? [])
    expect(isMappingValid(mapping)).toBe(true)
    const [row] = planImport(parsed.data, {
      mapping,
      defaultCountry: 'MG',
      existingEmails: new Set(),
      existingPhones: new Set(),
      existingAccountKeys: new Set(),
    })
    expect(row.messages).toEqual([])
    expect(row.contact?.phones).toHaveLength(3)
    expect(row.contact?.emails).toEqual(['awa.kone@acme.com', 'awa.perso@gmail.com'])
    expect(row.contact?.priority).toBe('P0')
    expect(row.contact?.source).toBe('Salon 2026')
  })
})
