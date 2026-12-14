import { normalizeText } from '@/lib/text'

export class TransferInputError extends Error {}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Email du BDR destinataire : format valide, en minuscules, différent du sien. */
export function checkTransferEmail(raw: string, myEmail: string | null | undefined): string {
  const email = raw.trim().toLowerCase()
  if (!email) throw new TransferInputError('Indiquez l’email du BDR destinataire.')
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new TransferInputError(`Email invalide : ${raw.trim()}`)
  if (myEmail && email === myEmail.toLowerCase()) throw new TransferInputError('Vous ne pouvez pas vous transférer vos propres contacts.')
  return email
}

/**
 * Compte du destinataire correspondant au nom du compte d'origine (même nom, accents et casse ignorés).
 * Null si aucun : le contact garde seulement le nom du compte.
 */
export function matchAccountId(accountName: string | null | undefined, accounts: { id: string; name: string }[]): string | null {
  const key = normalizeText(accountName ?? '')
  if (!key) return null
  return accounts.find((a) => normalizeText(a.name) === key)?.id ?? null
}
