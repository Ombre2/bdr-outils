import { Timestamp } from 'firebase/firestore'
import { describe, expect, it } from 'vitest'
import { needsInvitation, pendingInvitations } from '@/lib/invitation'

const NOW = new Date('2026-12-01T10:00:00Z').getTime()
const at = (iso: string) => Timestamp.fromDate(new Date(iso))

describe('needsInvitation', () => {
  it('RDV à venir sans invitation : à envoyer', () => {
    expect(needsInvitation({ outcome: 'RDV pris', meetingAt: at('2026-12-05T09:00:00Z') }, NOW)).toBe(true)
  })

  it('invitation déjà envoyée : rien à faire', () => {
    expect(
      needsInvitation({ outcome: 'RDV pris', meetingAt: at('2026-12-05T09:00:00Z'), invitationSentAt: at('2026-11-20T09:00:00Z') }, NOW),
    ).toBe(false)
  })

  it('RDV passé, sans date ou autre résultat : pas signalé', () => {
    expect(needsInvitation({ outcome: 'RDV pris', meetingAt: at('2026-11-30T09:00:00Z') }, NOW)).toBe(false)
    expect(needsInvitation({ outcome: 'RDV pris', meetingAt: null }, NOW)).toBe(false)
    expect(needsInvitation({ outcome: 'NPR', meetingAt: at('2026-12-05T09:00:00Z') }, NOW)).toBe(false)
  })
})

describe('pendingInvitations', () => {
  it('garde les invitations à envoyer, RDV le plus proche en premier', () => {
    const later = { outcome: 'RDV pris' as const, meetingAt: at('2026-12-10T09:00:00Z') }
    const sooner = { outcome: 'RDV pris' as const, meetingAt: at('2026-12-03T09:00:00Z') }
    const sent = { outcome: 'RDV pris' as const, meetingAt: at('2026-12-02T09:00:00Z'), invitationSentAt: at('2026-11-25T09:00:00Z') }
    expect(pendingInvitations([later, sent, sooner], NOW)).toEqual([sooner, later])
  })
})
