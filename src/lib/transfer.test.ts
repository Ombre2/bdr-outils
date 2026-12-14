import { describe, expect, it } from 'vitest'
import { TransferInputError, checkTransferEmail, matchAccountId } from '@/lib/transfer'

describe('checkTransferEmail', () => {
  it('met en minuscules et retire les espaces', () => {
    expect(checkTransferEmail('  Bdr.B@Example.com ', 'bdr.a@example.com')).toBe('bdr.b@example.com')
  })

  it('refuse un email vide ou invalide', () => {
    expect(() => checkTransferEmail('', 'a@x.com')).toThrow(TransferInputError)
    expect(() => checkTransferEmail('pas-un-email', 'a@x.com')).toThrow(TransferInputError)
  })

  it('refuse son propre email', () => {
    expect(() => checkTransferEmail('BDR.A@example.com', 'bdr.a@example.com')).toThrow(TransferInputError)
  })
})

describe('matchAccountId', () => {
  const accounts = [
    { id: 'a1', name: 'Société Générale' },
    { id: 'a2', name: 'Acme' },
  ]

  it('retrouve le compte par son nom, sans tenir compte des accents ni de la casse', () => {
    expect(matchAccountId('societe generale', accounts)).toBe('a1')
  })

  it('renvoie null sans nom ou sans correspondance', () => {
    expect(matchAccountId(null, accounts)).toBeNull()
    expect(matchAccountId('Inconnue', accounts)).toBeNull()
  })
})
