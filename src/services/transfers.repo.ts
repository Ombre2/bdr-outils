import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
  type DocumentReference,
  type QuerySnapshot,
} from 'firebase/firestore'
import { matchAccountId } from '@/lib/transfer'
import { db } from '@/services/firebase'
import type { Account, Contact } from '@/types/models'

/** Un document lié à un contact (numéro, email, historique, appel, action). */
interface LinkedDoc {
  ref: DocumentReference
  contactId: string
  hasAccount: boolean // appels et actions : leur compte suit celui du contact
}

export type TransferProgress = (done: number, total: number) => void

const CONCURRENCY = 10

/**
 * Écrit document par document, par petits groupes en parallèle (pas de batch :
 * les lots sur les sous-collections sont refusés en production). Lève la première erreur.
 */
async function runUpdates(ops: (() => Promise<void>)[], onProgress?: TransferProgress, offset = 0, total = ops.length) {
  let firstError: unknown = null
  for (let i = 0; i < ops.length; i += CONCURRENCY) {
    const results = await Promise.allSettled(ops.slice(i, i + CONCURRENCY).map((op) => op()))
    for (const r of results) if (r.status === 'rejected') firstError ??= r.reason
    onProgress?.(offset + Math.min(i + CONCURRENCY, ops.length), total)
  }
  if (firstError) throw firstError
}

/** Sous-collection : l'identifiant du contact est celui du document parent. */
function subDocs(snap: QuerySnapshot<DocumentData>): LinkedDoc[] {
  return snap.docs.map((d) => ({ ref: d.ref, contactId: d.ref.parent.parent?.id ?? '', hasAccount: false }))
}

/** Appels et actions : l'identifiant du contact est dans le document. */
function topDocs(snap: QuerySnapshot<DocumentData>): LinkedDoc[] {
  return snap.docs.map((d) => ({ ref: d.ref, contactId: String(d.data().contactId ?? ''), hasAccount: true }))
}

/** Documents liés des contacts du propriétaire. */
async function ownedLinkedDocs(ownerId: string, contactIds: Set<string>): Promise<LinkedDoc[]> {
  const mine = where('ownerId', '==', ownerId)
  const [phones, emails, calls, activities, histories] = await Promise.all([
    getDocs(query(collectionGroup(db, 'phones'), mine)),
    getDocs(query(collectionGroup(db, 'emails'), mine)),
    getDocs(query(collection(db, 'calls'), mine)),
    getDocs(query(collection(db, 'activities'), mine)),
    Promise.all(
      [...contactIds].map((id) => getDocs(query(collection(db, 'contacts', id, 'statusHistory'), mine))),
    ),
  ])
  return [
    ...subDocs(phones),
    ...subDocs(emails),
    ...topDocs(calls),
    ...topDocs(activities),
    ...histories.flatMap(subDocs),
  ].filter((d) => contactIds.has(d.contactId))
}

/** Documents liés en attente de transfert vers cet email. */
async function incomingLinkedDocs(email: string, contactIds: Set<string>): Promise<LinkedDoc[]> {
  const forMe = where('transferTo', '==', email)
  const [phones, emails, histories, calls, activities] = await Promise.all([
    getDocs(query(collectionGroup(db, 'phones'), forMe)),
    getDocs(query(collectionGroup(db, 'emails'), forMe)),
    getDocs(query(collectionGroup(db, 'statusHistory'), forMe)),
    getDocs(query(collection(db, 'calls'), forMe)),
    getDocs(query(collection(db, 'activities'), forMe)),
  ])
  return [...subDocs(phones), ...subDocs(emails), ...subDocs(histories), ...topDocs(calls), ...topDocs(activities)].filter(
    (d) => contactIds.has(d.contactId),
  )
}

/**
 * Demande de transfert : pose l'email du destinataire sur les documents liés, puis sur les contacts
 * (le contact en dernier : le destinataire ne le voit qu'une fois tout prêt).
 */
export async function requestTransfer(
  ownerId: string,
  myEmail: string,
  contacts: Contact[],
  targetEmail: string,
  onProgress?: TransferProgress,
): Promise<void> {
  const [linked, accountRefs] = await Promise.all([
    ownedLinkedDocs(ownerId, new Set(contacts.map((c) => c.id))),
    ownedAccountRefs(ownerId, contacts),
  ])
  const before = [...linked.map((d) => d.ref), ...accountRefs]
  const total = before.length + contacts.length
  // Le compte est ouvert en lecture au destinataire, qui pourra en faire sa copie
  await runUpdates(before.map((ref) => () => updateDoc(ref, { transferTo: targetEmail })), onProgress, 0, total)
  await runUpdates(
    contacts.map((c) => () =>
      updateDoc(doc(db, 'contacts', c.id), {
        transferTo: targetEmail,
        transferFrom: myEmail.toLowerCase(),
        updatedAt: serverTimestamp(),
      }),
    ),
    onProgress,
    before.length,
    total,
  )
}

/** Annulation par l'expéditeur : le contact d'abord (il disparaît chez le destinataire), puis ses documents liés. */
export async function cancelTransfer(
  ownerId: string,
  contacts: Contact[],
  allMyContacts: Contact[],
  onProgress?: TransferProgress,
): Promise<void> {
  const linked = await ownedLinkedDocs(ownerId, new Set(contacts.map((c) => c.id)))
  const total = linked.length + contacts.length
  await runUpdates(
    contacts.map((c) => () =>
      updateDoc(doc(db, 'contacts', c.id), { transferTo: null, transferFrom: null, updatedAt: serverTimestamp() }),
    ),
    onProgress,
    0,
    total,
  )
  await runUpdates(linked.map((d) => () => updateDoc(d.ref, { transferTo: null })), onProgress, contacts.length, total)
  // Le compte reste ouvert s'il sert encore à un autre transfert en attente
  const stillPending = allMyContacts.filter((c) => c.transferTo && !contacts.some((x) => x.id === c.id))
  await closeAccounts(contacts, stillPending)
}

/** Contacts qu'un autre BDR propose de transférer à cet email. */
export async function listIncomingTransfers(email: string): Promise<Contact[]> {
  const snap = await getDocs(query(collection(db, 'contacts'), where('transferTo', '==', email.toLowerCase())))
  return snap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Omit<Contact, 'id'>) }))
    .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr'))
}

/**
 * Acceptation : le destinataire devient propriétaire des documents liés, puis des contacts.
 * Compte : celui du destinataire qui porte le même nom, sinon une copie du compte de l'expéditeur (qui garde le sien).
 * Le contact est traité en dernier : en cas d'erreur, il reste dans les transferts reçus et l'on peut relancer.
 */
export async function acceptTransfers(
  uid: string,
  email: string,
  contacts: Contact[],
  myAccounts: { id: string; name: string }[],
  allIncoming: Contact[],
  onProgress?: TransferProgress,
): Promise<{ accountsCreated: number }> {
  const myEmail = email.toLowerCase()
  const { accountOf, created } = await resolveAccounts(uid, contacts, myAccounts)
  const linked = await incomingLinkedDocs(myEmail, new Set(contacts.map((c) => c.id)))
  const total = linked.length + contacts.length
  await runUpdates(
    linked.map((d) => () =>
      updateDoc(d.ref, {
        ownerId: uid,
        transferTo: null,
        ...(d.hasAccount ? { accountId: accountOf.get(d.contactId) ?? null } : {}),
      }),
    ),
    onProgress,
    0,
    total,
  )
  await runUpdates(
    contacts.map((c) => () =>
      updateDoc(doc(db, 'contacts', c.id), {
        ownerId: uid,
        transferTo: null,
        transferFrom: null,
        accountId: accountOf.get(c.id) ?? null,
        // La cadence appartient à l'expéditeur : elle n'est pas transférée
        cadenceId: null,
        cadenceStartedAt: null,
        cadenceStep: 0,
        updatedAt: serverTimestamp(),
      }),
    ),
    onProgress,
    linked.length,
    total,
  )
  await closeAccounts(contacts, allIncoming.filter((c) => !contacts.some((x) => x.id === c.id)))
  return { accountsCreated: created }
}

/** Refus : les contacts et leurs documents restent chez l'expéditeur, sans demande en cours. */
export async function declineTransfers(
  email: string,
  contacts: Contact[],
  allIncoming: Contact[],
  onProgress?: TransferProgress,
): Promise<void> {
  const myEmail = email.toLowerCase()
  const linked = await incomingLinkedDocs(myEmail, new Set(contacts.map((c) => c.id)))
  const total = linked.length + contacts.length
  // Le contact en dernier : en cas d'erreur, il reste dans les transferts reçus et l'on peut relancer
  await runUpdates(linked.map((d) => () => updateDoc(d.ref, { transferTo: null })), onProgress, 0, total)
  await runUpdates(
    contacts.map((c) => () => updateDoc(doc(db, 'contacts', c.id), { transferTo: null, transferFrom: null })),
    onProgress,
    linked.length,
    total,
  )
  await closeAccounts(contacts, allIncoming.filter((c) => !contacts.some((x) => x.id === c.id)))
}

/** Comptes de l'expéditeur rattachés aux contacts (ceux qui existent encore). */
async function ownedAccountRefs(ownerId: string, contacts: Contact[]): Promise<DocumentReference[]> {
  const ids = new Set(contacts.map((c) => c.accountId).filter((v): v is string => !!v))
  if (ids.size === 0) return []
  const snap = await getDocs(query(collection(db, 'accounts'), where('ownerId', '==', ownerId)))
  return snap.docs.filter((d) => ids.has(d.id)).map((d) => d.ref)
}

/**
 * Compte de chaque contact chez le destinataire : par nom, sinon copie du compte de l'expéditeur.
 * Une seule copie par nom, même si plusieurs contacts partagent le compte.
 */
async function resolveAccounts(
  uid: string,
  contacts: Contact[],
  myAccounts: { id: string; name: string }[],
): Promise<{ accountOf: Map<string, string | null>; created: number }> {
  const known = [...myAccounts]
  const accountOf = new Map<string, string | null>()
  const sourceCache = new Map<string, Account | null>()
  let created = 0

  for (const c of contacts) {
    const byName = matchAccountId(c.accountName, known)
    if (byName || !c.accountId) {
      accountOf.set(c.id, byName)
      continue
    }
    if (!sourceCache.has(c.accountId)) sourceCache.set(c.accountId, await readSourceAccount(c.accountId))
    const source = sourceCache.get(c.accountId)
    if (!source) {
      accountOf.set(c.id, null) // compte illisible ou supprimé : le contact garde seulement le nom
      continue
    }
    const existing = matchAccountId(source.name, known)
    if (existing) {
      accountOf.set(c.id, existing)
      continue
    }
    const ref = await addDoc(collection(db, 'accounts'), {
      ownerId: uid,
      name: source.name,
      website: source.website ?? null,
      industry: source.industry ?? null,
      headcount: source.headcount ?? null,
      description: source.description ?? null,
      source: source.source ?? null,
      country: source.country ?? null,
      city: source.city ?? null,
      timezone: source.timezone ?? null,
      searchName: source.searchName ?? '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    known.push({ id: ref.id, name: source.name })
    accountOf.set(c.id, ref.id)
    created++
  }
  return { accountOf, created }
}

async function readSourceAccount(accountId: string): Promise<Account | null> {
  try {
    const snap = await getDoc(doc(db, 'accounts', accountId))
    return snap.exists() ? ({ id: snap.id, ...snap.data() } as Account) : null
  } catch {
    return null // pas ouvert au destinataire (transfert demandé avant la copie des comptes)
  }
}

/**
 * Ferme la lecture des comptes de ces contacts, sauf ceux qui servent encore à un transfert en attente.
 * Sans gravité si cela échoue : le compte reste seulement lisible par le destinataire.
 */
async function closeAccounts(done: Contact[], stillPending: Contact[]): Promise<void> {
  const keep = new Set(stillPending.map((c) => c.accountId))
  const ids = [...new Set(done.map((c) => c.accountId).filter((v): v is string => !!v && !keep.has(v)))]
  await Promise.allSettled(ids.map((id) => updateDoc(doc(db, 'accounts', id), { transferTo: null })))
}
