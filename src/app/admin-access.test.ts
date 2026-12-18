import { describe, expect, it } from 'vitest'
import { homePath } from '@/app/admin-access'

describe('homePath', () => {
  it('envoie un BDR sur Ma Journée', () => {
    expect(homePath(false)).toBe('/today')
  })

  it("envoie l'admin sur le tableau de bord tant que Ma Journée lui est masquée", () => {
    expect(homePath(true)).toBe('/dashboard')
  })
})
