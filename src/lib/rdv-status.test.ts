import { describe, expect, it } from 'vitest'
import { contactStatusFor, countRdvStatuses, rdvStatusOf } from './rdv-status'

describe('rdvStatusOf', () => {
  it('renvoie « à qualifier » si absent ou inconnu', () => {
    expect(rdvStatusOf({})).toBe('a_qualifier')
    expect(rdvStatusOf({ rdvStatus: null })).toBe('a_qualifier')
    expect(rdvStatusOf({ rdvStatus: 'xxx' as never })).toBe('a_qualifier')
  })
  it('renvoie le statut choisi', () => {
    expect(rdvStatusOf({ rdvStatus: 'propal' })).toBe('propal')
  })
})

describe('contactStatusFor', () => {
  it('disqualifie pour Hors ICP et Dead', () => {
    expect(contactStatusFor('hors_icp', 'En cours')).toBe('Disqualifié')
    expect(contactStatusFor('dead', 'Qualifié')).toBe('Disqualifié')
  })
  it('qualifie pour les statuts positifs', () => {
    for (const s of ['bonne', 'qualifie', 'suivi', 'oppy', 'propal'] as const) {
      expect(contactStatusFor(s, 'En cours')).toBe('Qualifié')
    }
  })
  it('remet en cours pour À recontacter', () => {
    expect(contactStatusFor('a_recontacter', 'Cold')).toBe('En cours')
  })
  it('ne change rien pour No Show et À qualifier', () => {
    expect(contactStatusFor('no_show', 'En cours')).toBeNull()
    expect(contactStatusFor('a_qualifier', 'En cours')).toBeNull()
  })
  it('ne change rien si le statut est déjà le bon', () => {
    expect(contactStatusFor('propal', 'Qualifié')).toBeNull()
  })
  it('ne touche jamais un contact « Ne plus contacter »', () => {
    expect(contactStatusFor('propal', 'Ne plus contacter')).toBeNull()
    expect(contactStatusFor('dead', 'Ne plus contacter')).toBeNull()
  })
})

describe('countRdvStatuses', () => {
  it('compte seulement les RDV pris, sans statut = à qualifier', () => {
    const counts = countRdvStatuses([
      { outcome: 'RDV pris' },
      { outcome: 'RDV pris', rdvStatus: 'no_show' },
      { outcome: 'RDV pris', rdvStatus: 'no_show' },
      { outcome: 'Argumenté', rdvStatus: 'propal' },
    ])
    expect(counts.a_qualifier).toBe(1)
    expect(counts.no_show).toBe(2)
    expect(counts.propal).toBe(0)
  })
})
