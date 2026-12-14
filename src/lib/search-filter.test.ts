import { describe, expect, it } from 'vitest'
import { searchFilter } from './search-filter'

describe('searchFilter', () => {
  it('ignore les accents et les majuscules', () => {
    expect(searchFilter('qualifie', 'QUALIFIE', ['Qualifié / champion'])).toBe(1)
    expect(searchFilter('a_recontacter', 'recont', ['À recontacter'])).toBe(1)
  })

  it('cherche dans le libellé, pas dans le code interne', () => {
    expect(searchFilter('a_qualifier', 'qualifier', ['?'])).toBe(0)
  })

  it('garde tout quand la recherche est vide', () => {
    expect(searchFilter('fr', '', ['France'])).toBe(1)
  })

  it('écarte un libellé qui ne correspond pas', () => {
    expect(searchFilter('fr', 'allem', ['France'])).toBe(0)
  })
})
