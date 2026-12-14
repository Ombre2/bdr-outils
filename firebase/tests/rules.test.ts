import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  Timestamp,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore'
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const RULES = readFileSync(path.resolve(here, '../firestore.rules'), 'utf8')

// Identités de test. La liste blanche est indexée par email en minuscules.
const ADMIN = { uid: 'uid-admin', email: 'johny.andriarilalao@spoonconsulting.com' }
const BDR_A = { uid: 'uid-bdr-a', email: 'bdr.a@example.com' }
const BDR_B = { uid: 'uid-bdr-b', email: 'bdr.b@example.com' }

// Token Google valide : fournisseur google.com + adresse vérifiée
const googleClaims = (email: string, overrides: Record<string, unknown> = {}) => ({
  email,
  email_verified: true,
  firebase: { sign_in_provider: 'google.com' },
  ...overrides,
})

let env: RulesTestEnvironment

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'bdr-outils-test',
    firestore: { rules: RULES },
  })
})

afterAll(async () => {
  await env.cleanup()
})

beforeEach(async () => {
  await env.clearFirestore()
  // Seed : admin + deux BDR autorisés (ID = email), un contact appartenant à BDR_A
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, 'allowedUsers', ADMIN.email), { role: 'admin' })
    await setDoc(doc(db, 'allowedUsers', BDR_A.email), { role: 'bdr' })
    await setDoc(doc(db, 'allowedUsers', BDR_B.email), { role: 'bdr' })
    await setDoc(doc(db, 'contacts', 'c1'), {
      ownerId: BDR_A.uid,
      accountId: 'a1',
      firstName: 'Awa',
      lastName: 'Koné',
      status: 'Cold',
      statusChangedAt: Timestamp.now(),
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    })
  })
})

function ctxFor(user: { uid: string; email: string }, claims?: Record<string, unknown>) {
  return env.authenticatedContext(user.uid, claims ?? googleClaims(user.email)).firestore()
}

const validAccount = (ownerId: string) => ({
  ownerId,
  name: 'Acme Corp',
  website: 'https://acme.example',
  industry: 'Logiciel',
  headcount: '11-50',
  source: null,
  description: null,
  country: 'CI',
  city: 'Abidjan',
  timezone: 'Africa/Abidjan',
  searchName: 'acme corp',
  createdAt: serverTimestamp(),
  updatedAt: serverTimestamp(),
})

describe('Accès global : Google vérifié + liste blanche', () => {
  it('refuse la lecture sans authentification', async () => {
    const db = env.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, 'accounts', 'a1')))
  })

  it('refuse une adresse Google non vérifiée', async () => {
    const db = ctxFor(BDR_A, googleClaims(BDR_A.email, { email_verified: false }))
    await assertFails(getDoc(doc(db, 'contacts', 'c1')))
  })

  it('refuse une connexion par mot de passe (seul Google est accepté)', async () => {
    const db = ctxFor(BDR_A, googleClaims(BDR_A.email, { firebase: { sign_in_provider: 'password' } }))
    await assertFails(getDoc(doc(db, 'contacts', 'c1')))
  })

  it('refuse un compte Google absent de la liste blanche', async () => {
    const intrus = { uid: 'uid-intrus', email: 'intrus@example.com' }
    await assertFails(getDoc(doc(ctxFor(intrus), 'contacts', 'c1')))
  })

  it('accepte un email avec majuscules (comparaison en minuscules)', async () => {
    const db = ctxFor({ uid: BDR_A.uid, email: 'BDR.A@Example.com' })
    await assertSucceeds(getDoc(doc(db, 'contacts', 'c1')))
  })

  it('refuse à un utilisateur autorisé de modifier allowedUsers', async () => {
    const db = ctxFor(BDR_A)
    await assertFails(setDoc(doc(db, 'allowedUsers', BDR_A.email), { role: 'admin' }))
    await assertFails(setDoc(doc(db, 'allowedUsers', 'nouveau@example.com'), { role: 'bdr' }))
  })

  it("refuse de lire l'entrée de liste blanche d'un autre", async () => {
    await assertSucceeds(getDoc(doc(ctxFor(BDR_A), 'allowedUsers', BDR_A.email)))
    await assertFails(getDoc(doc(ctxFor(BDR_A), 'allowedUsers', BDR_B.email)))
  })

  it('refuse toute collection non listée (deny-by-default)', async () => {
    const db = ctxFor(BDR_A)
    await assertFails(setDoc(doc(db, 'secrets', 'x'), { value: 1 }))
    await assertFails(getDoc(doc(db, 'secrets', 'x')))
  })
})

describe('Propriété des données (ownerId)', () => {
  it('un BDR lit ses propres contacts', async () => {
    await assertSucceeds(getDoc(doc(ctxFor(BDR_A), 'contacts', 'c1')))
  })

  it("un autre BDR ne lit PAS le contact d'un collègue", async () => {
    await assertFails(getDoc(doc(ctxFor(BDR_B), 'contacts', 'c1')))
  })

  it("un BDR ne peut pas créer une fiche au nom d'un autre", async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_B), 'accounts', 'a2'), validAccount(BDR_A.uid)))
  })

  it("un BDR ne peut pas changer ownerId d'une fiche existante", async () => {
    const db = ctxFor(BDR_A)
    await assertFails(updateDoc(doc(db, 'contacts', 'c1'), { ownerId: BDR_B.uid, updatedAt: serverTimestamp() }))
  })
})

describe('Comptes', () => {
  it('crée un compte valide avec son propre ownerId', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'accounts', 'a2'), validAccount(BDR_A.uid)))
  })

  it('refuse un nom trop long', async () => {
    const bad = { ...validAccount(BDR_A.uid), name: 'x'.repeat(121) }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'accounts', 'a2'), bad))
  })

  it('refuse un champ inconnu (hasOnly)', async () => {
    const bad = { ...validAccount(BDR_A.uid), isAdmin: true }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'accounts', 'a2'), bad))
  })

  it('refuse un site web en http (non https)', async () => {
    const bad = { ...validAccount(BDR_A.uid), website: 'http://acme.example' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'accounts', 'a2'), bad))
  })

  it('refuse un code pays invalide', async () => {
    const bad = { ...validAccount(BDR_A.uid), country: "Cote d'Ivoire" }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'accounts', 'a2'), bad))
  })
})

describe('Contacts', () => {
  const validContact = (ownerId: string) => ({
    ownerId,
    accountId: 'a1',
    accountName: 'Acme Corp',
    firstName: 'Awa',
    lastName: 'Koné',
    title: 'DRH',
    email: 'awa.kone@acme.example',
    description: null,
    source: null,
    status: 'Cold',
    country: 'CI',
    city: 'Abidjan',
    timezone: 'Africa/Abidjan',
    nextReminderAt: null,
    lastCallAt: null,
    statusChangedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  it('crée un contact valide', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c2'), validContact(BDR_A.uid)))
  })

  it('refuse un statut hors liste fermée', async () => {
    const bad = { ...validContact(BDR_A.uid), status: 'Chaud' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c2'), bad))
  })

  it('refuse un email mal formé', async () => {
    const bad = { ...validContact(BDR_A.uid), email: 'pas un email' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c2'), bad))
  })

  it('refuse un ancien champ phone unique (remplacé par la sous-collection)', async () => {
    const bad = { ...validContact(BDR_A.uid), phone: '+2250700000000' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c2'), bad))
  })

  it('refuse un createdAt fourni par le client (horodatage serveur obligatoire)', async () => {
    const bad = { ...validContact(BDR_A.uid), createdAt: Timestamp.fromDate(new Date('2020-01-01')) }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c2'), bad))
  })

  it('un BDR peut supprimer son contact', async () => {
    await assertSucceeds(deleteDoc(doc(ctxFor(BDR_A), 'contacts', 'c1')))
  })

  it("un BDR ne peut pas supprimer le contact d'un autre", async () => {
    await assertFails(deleteDoc(doc(ctxFor(BDR_B), 'contacts', 'c1')))
  })
})

describe('Numéros de téléphone (sous-collection)', () => {
  const validPhone = (ownerId: string) => ({
    ownerId,
    number: '+2250700000000',
    label: 'Mobile',
    isPrimary: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  it('ajoute un numéro valide à son contact', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'phones', 'p1'), validPhone(BDR_A.uid)))
  })

  it('refuse un numéro non E.164 (espaces)', async () => {
    const bad = { ...validPhone(BDR_A.uid), number: '+225 07 00 00 00' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'phones', 'p2'), bad))
  })

  it('refuse un numéro sans préfixe +', async () => {
    const bad = { ...validPhone(BDR_A.uid), number: '0700000000' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'phones', 'p2'), bad))
  })

  it('refuse un libellé hors liste', async () => {
    const bad = { ...validPhone(BDR_A.uid), label: 'WhatsApp' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'phones', 'p2'), bad))
  })

  it("refuse d'ajouter un numéro au contact d'un autre BDR", async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_B), 'contacts', 'c1', 'phones', 'p3'), validPhone(BDR_B.uid)))
  })
})

describe('Appels (journal)', () => {
  const validCall = (ownerId: string) => ({
    ownerId,
    contactId: 'c1',
    accountId: 'a1',
    calledAt: Timestamp.now(),
    calledPhone: '+2250700000000',
    outcome: 'Argumenté',
    notes: 'Intéressée, démo jeudi.',
    nextReminderAt: Timestamp.fromDate(new Date(Date.now() + 86400000)),
    createdAt: serverTimestamp(),
  })

  it('logge un appel valide', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'calls', 'call1'), validCall(BDR_A.uid)))
  })

  it('accepte les résultats « Rappel demandé » et « Messagerie »', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'calls', 'call2'), { ...validCall(BDR_A.uid), outcome: 'Rappel demandé' }))
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'calls', 'call3'), { ...validCall(BDR_A.uid), outcome: 'Messagerie' }))
  })

  it('refuse un résultat hors liste', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'calls', 'call4'), { ...validCall(BDR_A.uid), outcome: 'Intéressé' }))
  })

  it('refuse des notes de plus de 5000 caractères', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'calls', 'call5'), { ...validCall(BDR_A.uid), notes: 'x'.repeat(5001) }))
  })

  it('accepte une date de RDV (timestamp) à la création et à la correction', async () => {
    const db = ctxFor(BDR_A)
    const meetingAt = Timestamp.fromDate(new Date(Date.now() + 86400000))
    await assertSucceeds(setDoc(doc(db, 'calls', 'call11'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call11'), { meetingAt, editedAt: serverTimestamp() }))
  })

  it('enregistre le report d\'un RDV avec la trace de l\'ancienne date', async () => {
    const db = ctxFor(BDR_A)
    const meetingAt = Timestamp.fromDate(new Date(Date.now() + 2 * 86400000))
    const previousAt = Timestamp.fromDate(new Date(Date.now() + 86400000))
    await assertSucceeds(setDoc(doc(db, 'calls', 'call14'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: previousAt }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call14'), {
      meetingAt,
      meetingHistory: [{ previousAt, changedAt: Timestamp.now() }],
      editedAt: serverTimestamp(),
    }))
  })

  it('refuse une date de RDV qui n\'est pas une date', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'calls', 'call12'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: '2026-11-12T14:30' }))
  })

  it('corrige un appel (résultat, notes) avec la date de correction', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'calls', 'call6'), validCall(BDR_A.uid)))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call6'), { notes: 'modifié', outcome: 'RDV pris', editedAt: serverTimestamp() }))
  })

  it("refuse de changer le contact d'un appel corrigé", async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'calls', 'call8'), validCall(BDR_A.uid)))
    await assertFails(updateDoc(doc(db, 'calls', 'call8'), { contactId: 'autre', editedAt: serverTimestamp() }))
  })

  it('refuse une correction sans date de correction', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'calls', 'call9'), validCall(BDR_A.uid)))
    await assertFails(updateDoc(doc(db, 'calls', 'call9'), { notes: 'modifié' }))
  })

  it('enregistre un compte rendu de RDV, mais pas un compte rendu trop long', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'calls', 'call13'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: Timestamp.fromDate(new Date(Date.now() - 86400000)) }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call13'), { compteRendu: 'Intéressé, envoyer la proposition', editedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'calls', 'call13'), { compteRendu: 'x'.repeat(20001), editedAt: serverTimestamp() }))
  })

  it('marque l’invitation au RDV envoyée, puis non envoyée', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'calls', 'call16'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: Timestamp.now() }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call16'), { invitationSentAt: serverTimestamp(), editedAt: serverTimestamp() }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call16'), { invitationSentAt: null, editedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'calls', 'call16'), { invitationSentAt: 'oui', editedAt: serverTimestamp() }))
    await assertFails(setDoc(doc(db, 'calls', 'call17'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: Timestamp.now(), invitationSentAt: Timestamp.now() }))
  })

  it('ajoute des RDV de suivi dans le même RDV, 20 au maximum', async () => {
    const db = ctxFor(BDR_A)
    const followUp = { meetingAt: Timestamp.fromDate(new Date(Date.now() + 86400000)), description: 'Démo avec le DSI', compteRendu: null, createdAt: Timestamp.now() }
    await assertSucceeds(setDoc(doc(db, 'calls', 'call15'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: Timestamp.now() }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call15'), { followUps: [followUp], editedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'calls', 'call15'), { followUps: Array(21).fill(followUp), editedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'calls', 'call15'), { followUps: 'demain', editedAt: serverTimestamp() }))
    // Report d'un RDV de suivi : l'ancienne date est gardée dans son historique
    const moved = { ...followUp, meetingAt: Timestamp.fromDate(new Date(Date.now() + 2 * 86400000)), meetingHistory: [{ previousAt: followUp.meetingAt, changedAt: Timestamp.now() }] }
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call15'), { followUps: [moved], editedAt: serverTimestamp() }))
  })

  it('enregistre le statut d’un RDV, mais pas un statut hors liste ni à la création', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'calls', 'call18'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: Timestamp.now() }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call18'), { rdvStatus: 'propal', rdvStatusChangedAt: serverTimestamp(), editedAt: serverTimestamp() }))
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call18'), { rdvStatus: null, editedAt: serverTimestamp() }))
    const change = { fromStatus: 'a_qualifier', toStatus: 'propal', comment: 'Proposition envoyée', changedAt: Timestamp.now() }
    await assertSucceeds(updateDoc(doc(db, 'calls', 'call18'), { rdvStatusHistory: [change], editedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'calls', 'call18'), { rdvStatusHistory: 'propal', editedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'calls', 'call18'), { rdvStatus: 'R2', editedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'calls', 'call18'), { rdvStatusChangedAt: 'hier', editedAt: serverTimestamp() }))
    await assertFails(setDoc(doc(db, 'calls', 'call19'), { ...validCall(BDR_A.uid), outcome: 'RDV pris', meetingAt: Timestamp.now(), rdvStatus: 'propal' }))
  })

  it('un autre BDR ne peut pas corriger un appel', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'calls', 'call10'), validCall(BDR_A.uid)))
    await assertFails(updateDoc(doc(ctxFor(BDR_B), 'calls', 'call10'), { notes: 'piraté', editedAt: serverTimestamp() }))
  })

  it("un BDR ne lit pas les appels d'un autre", async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'calls', 'call7'), validCall(BDR_A.uid)))
    await assertFails(getDoc(doc(ctxFor(BDR_B), 'calls', 'call7')))
  })
})

describe('Autres actions (email, LinkedIn…)', () => {
  const validActivity = (ownerId: string) => ({
    ownerId,
    contactId: 'c1',
    accountId: 'a1',
    type: 'Email envoyé',
    occurredAt: Timestamp.now(),
    notes: 'Présentation envoyée',
    createdAt: serverTimestamp(),
  })

  it('journalise une action sur son contact', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'activities', 'act1'), validActivity(BDR_A.uid)))
  })

  it('refuse un type hors liste', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'activities', 'act2'), { ...validActivity(BDR_A.uid), type: 'Tweet' }))
  })

  it("refuse une action sur le contact d'un autre BDR", async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_B), 'activities', 'act3'), { ...validActivity(BDR_B.uid) }))
  })

  it('un BDR lit ses actions, pas celles des autres, et ne les modifie pas', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'activities', 'act4'), validActivity(BDR_A.uid)))
    await assertSucceeds(getDoc(doc(ctxFor(BDR_A), 'activities', 'act4')))
    await assertFails(getDoc(doc(ctxFor(BDR_B), 'activities', 'act4')))
    await assertFails(updateDoc(doc(ctxFor(BDR_A), 'activities', 'act4'), { notes: 'modifié' }))
  })
})

describe('Cadences et étapes du contact', () => {
  const validCadence = (ownerId: string, steps = 1) => ({
    ownerId,
    name: 'Séquence test',
    steps: Array.from({ length: steps }, (_, i) => ({ dayOffset: i * 2, channel: 'Appel', label: `Étape ${i + 1}` })),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  const validContact = (ownerId: string) => ({
    ownerId,
    accountId: null,
    accountName: null,
    firstName: 'Kofi',
    lastName: 'Mensah',
    title: null,
    email: null,
    linkedinUrl: null,
    description: null,
    source: null,
    status: 'Cold',
    country: null,
    city: null,
    timezone: null,
    nextReminderAt: null,
    lastCallAt: null,
    statusChangedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  it('crée une cadence avec ses étapes', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'cadences', 'cad1'), validCadence(BDR_A.uid, 3)))
  })

  it('refuse une cadence sans étape ou avec plus de 20 étapes', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'cadences', 'cad2'), validCadence(BDR_A.uid, 0)))
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'cadences', 'cad3'), validCadence(BDR_A.uid, 21)))
  })

  it("un BDR ne modifie pas la cadence d'un autre", async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'cadences', 'cad4'), validCadence(BDR_A.uid)))
    await assertFails(updateDoc(doc(ctxFor(BDR_B), 'cadences', 'cad4'), { name: 'Volé', updatedAt: serverTimestamp() }))
  })

  it('démarre une cadence sur un contact, puis fait avancer les étapes', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'contacts', 'c9'), validContact(BDR_A.uid)))
    await assertSucceeds(
      updateDoc(doc(db, 'contacts', 'c9'), { cadenceId: 'cad1', cadenceStartedAt: serverTimestamp(), cadenceStep: 0, updatedAt: serverTimestamp() }),
    )
    await assertSucceeds(updateDoc(doc(db, 'contacts', 'c9'), { cadenceStep: 1, updatedAt: serverTimestamp() }))
  })

  it("refuse un nombre d'étapes faites incohérent", async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'contacts', 'c10'), validContact(BDR_A.uid)))
    await assertFails(updateDoc(doc(db, 'contacts', 'c10'), { cadenceStep: 25, updatedAt: serverTimestamp() }))
  })
})

describe('Emails multiples (sous-collection)', () => {
  const validEmail = (ownerId: string) => ({
    ownerId,
    address: 'awa.kone@acme.example',
    isPrimary: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  it('ajoute un email valide à son contact', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'emails', 'e1'), validEmail(BDR_A.uid)))
  })

  it('refuse une adresse mal formée', async () => {
    const bad = { ...validEmail(BDR_A.uid), address: 'pas-un-email' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'emails', 'e2'), bad))
  })

  it('refuse un champ inconnu', async () => {
    const bad = { ...validEmail(BDR_A.uid), label: 'pro' }
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'emails', 'e3'), bad))
  })

  it("refuse d'ajouter un email au contact d'un autre BDR", async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_B), 'contacts', 'c1', 'emails', 'e4'), validEmail(BDR_B.uid)))
  })

  it('refuse la modification directe d\'un email (remplacement en bloc uniquement)', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'contacts', 'c1', 'emails', 'e5'), validEmail(BDR_A.uid)))
    await assertFails(updateDoc(doc(db, 'contacts', 'c1', 'emails', 'e5'), { address: 'autre@exemple.com' }))
  })

  it("un BDR ne lit pas les emails d'un collègue (groupe de collections)", async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'c1', 'emails', 'e6'), validEmail(BDR_A.uid)))
    await assertFails(getDoc(doc(ctxFor(BDR_B), 'contacts', 'c1', 'emails', 'e6')))
  })
})

describe('Profil LinkedIn sur le contact', () => {
  const contactWith = (linkedinUrl: unknown) => ({
    ownerId: BDR_A.uid,
    accountId: null,
    accountName: null,
    firstName: 'Awa',
    lastName: 'Koné',
    title: null,
    email: null,
    linkedinUrl,
    description: null,
    source: null,
    status: 'Cold',
    country: null,
    city: null,
    timezone: null,
    nextReminderAt: null,
    lastCallAt: null,
    statusChangedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  it('accepte une URL linkedin.com en https', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'lk1'), contactWith('https://www.linkedin.com/in/awa-kone')))
  })

  it('accepte un contact sans profil LinkedIn', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'lk2'), contactWith(null)))
  })

  it('refuse une URL vers un autre site', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'lk3'), contactWith('https://exemple.com/in/awa')))
  })

  it('refuse une URL en http', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'lk4'), contactWith('http://www.linkedin.com/in/awa')))
  })
})

describe('Priorité du contact', () => {
  const contactWith = (extra: Record<string, unknown>) => ({
    ownerId: BDR_A.uid,
    accountId: null,
    accountName: null,
    firstName: 'Awa',
    lastName: 'Koné',
    title: null,
    email: null,
    description: null,
    status: 'Cold',
    country: null,
    city: null,
    timezone: null,
    nextReminderAt: null,
    lastCallAt: null,
    statusChangedAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...extra,
  })

  it('accepte P0, P1 et P2, et un contact sans priorité', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'pr0'), contactWith({ priority: 'P0' })))
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'pr1'), contactWith({ priority: 'P1' })))
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'pr2'), contactWith({ priority: 'P2' })))
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'pr3'), contactWith({})))
  })

  it('refuse une priorité inconnue', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'pr4'), contactWith({ priority: 'P3' })))
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'contacts', 'pr5'), contactWith({ priority: 0 })))
  })

  it('change la priorité d’un contact existant, sans accepter une valeur inconnue', async () => {
    const db = ctxFor(BDR_A)
    await assertSucceeds(setDoc(doc(db, 'contacts', 'pr6'), contactWith({})))
    await assertSucceeds(updateDoc(doc(db, 'contacts', 'pr6'), { priority: 'P0', updatedAt: serverTimestamp() }))
    await assertFails(updateDoc(doc(db, 'contacts', 'pr6'), { priority: 'urgent', updatedAt: serverTimestamp() }))
  })

  it('un autre BDR ne peut pas changer la priorité', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'contacts', 'pr7'), contactWith({})))
    await assertFails(updateDoc(doc(ctxFor(BDR_B), 'contacts', 'pr7'), { priority: 'P0', updatedAt: serverTimestamp() }))
  })
})

describe('Import en lots : contact puis numéros dans un second lot', () => {
  it('accepte le lot de numéros après le lot de contacts (même séquence que l\'import)', async () => {
    const db = ctxFor(BDR_A)
    const ref = doc(collection(db, 'contacts'))
    const contactBatch = writeBatch(db)
    contactBatch.set(ref, {
      ownerId: BDR_A.uid,
      accountId: null,
      accountName: null,
      firstName: 'Daniel',
      lastName: 'Mensah-Nuamah',
      title: 'IT MANAGER',
      email: null,
      linkedinUrl: null,
      description: null,
      source: 'LinkedIn',
      status: 'Cold',
      country: 'GH',
      city: null,
      timezone: 'Africa/Accra',
      nextReminderAt: null,
      lastCallAt: null,
      statusChangedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    await assertSucceeds(contactBatch.commit())

    const phoneBatch = writeBatch(db)
    phoneBatch.set(doc(collection(ref, 'phones')), {
      ownerId: BDR_A.uid,
      number: '+233208111165',
      label: 'Standard',
      isPrimary: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
    await assertSucceeds(phoneBatch.commit())
  })
})

describe('Admin : lecture seule sur l’équipe', () => {
  it("l'admin lit le contact d'un BDR", async () => {
    await assertSucceeds(getDoc(doc(ctxFor(ADMIN), 'contacts', 'c1')))
  })

  it("l'admin liste les contacts de toute l'équipe (sans filtre ownerId)", async () => {
    await assertSucceeds(getDocs(collection(ctxFor(ADMIN), 'contacts')))
  })

  it("un BDR ne peut pas lister les contacts sans filtrer sur lui-même", async () => {
    await assertFails(getDocs(collection(ctxFor(BDR_B), 'contacts')))
  })

  it("l'admin ne peut pas modifier le contact d'un BDR", async () => {
    await assertFails(updateDoc(doc(ctxFor(ADMIN), 'contacts', 'c1'), { status: 'En cours', statusChangedAt: serverTimestamp(), updatedAt: serverTimestamp() }))
  })

  it("l'admin ne peut pas supprimer le contact d'un BDR", async () => {
    await assertFails(deleteDoc(doc(ctxFor(ADMIN), 'contacts', 'c1')))
  })

  it("l'admin ne peut pas créer de contact", async () => {
    await assertFails(setDoc(doc(ctxFor(ADMIN), 'contacts', 'c9'), { ownerId: ADMIN.uid }))
  })

  it("un BDR ne devient pas admin : il ne lit pas le contact d'un collègue", async () => {
    await assertFails(getDoc(doc(ctxFor(BDR_B), 'contacts', 'c1')))
  })

  it("l'admin lit les numéros d'un contact d'un BDR (collectionGroup compris)", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'contacts', 'c1', 'phones', 'p1'), {
        ownerId: BDR_A.uid, number: '+33612345678', label: 'Mobile', isPrimary: true,
        createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
      })
    })
    await assertSucceeds(getDoc(doc(ctxFor(ADMIN), 'contacts', 'c1', 'phones', 'p1')))
    await assertSucceeds(getDocs(collectionGroup(ctxFor(ADMIN), 'phones')))
    await assertFails(getDocs(collectionGroup(ctxFor(BDR_B), 'phones')))
  })

  it("l'admin lit les appels et les comptes de l'équipe, sans rien modifier", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'calls', 'k1'), { ownerId: BDR_A.uid, contactId: 'c1', accountId: 'a1', outcome: 'NPR', calledAt: Timestamp.now(), createdAt: Timestamp.now() })
      await setDoc(doc(ctx.firestore(), 'accounts', 'a1'), validAccount(BDR_A.uid))
    })
    await assertSucceeds(getDoc(doc(ctxFor(ADMIN), 'calls', 'k1')))
    await assertSucceeds(getDoc(doc(ctxFor(ADMIN), 'accounts', 'a1')))
    await assertFails(deleteDoc(doc(ctxFor(ADMIN), 'calls', 'k1')))
    await assertFails(deleteDoc(doc(ctxFor(ADMIN), 'accounts', 'a1')))
  })
})

describe('Annuaire users (propriétaire affiché à l’admin)', () => {
  it('un BDR écrit sa propre entrée avec son email', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'users', BDR_A.uid), { email: BDR_A.email, updatedAt: serverTimestamp() }))
  })

  it("un BDR ne peut pas écrire l'entrée d'un autre", async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'users', BDR_B.uid), { email: BDR_A.email, updatedAt: serverTimestamp() }))
  })

  it('refuse un email différent de celui du compte connecté', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'users', BDR_A.uid), { email: BDR_B.email, updatedAt: serverTimestamp() }))
  })

  it("l'admin lit tous les annuaires, un BDR seulement le sien", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', BDR_A.uid), { email: BDR_A.email, updatedAt: Timestamp.now() })
    })
    await assertSucceeds(getDoc(doc(ctxFor(ADMIN), 'users', BDR_A.uid)))
    await assertSucceeds(getDoc(doc(ctxFor(BDR_A), 'users', BDR_A.uid)))
    await assertFails(getDoc(doc(ctxFor(BDR_B), 'users', BDR_A.uid)))
  })

  it("un BDR enregistre son objectif d'appels du jour sans effacer son email", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', BDR_A.uid), { email: BDR_A.email, updatedAt: Timestamp.now() })
    })
    await assertSucceeds(
      setDoc(doc(ctxFor(BDR_A), 'users', BDR_A.uid), { dailyCallGoal: 40, updatedAt: serverTimestamp() }, { merge: true }),
    )
    // La reconnexion (merge) garde l'objectif
    await assertSucceeds(
      setDoc(doc(ctxFor(BDR_A), 'users', BDR_A.uid), { email: BDR_A.email, updatedAt: serverTimestamp() }, { merge: true }),
    )
  })

  it("refuse un objectif hors limites, décimal ou en texte, et l'objectif d'un autre BDR", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', BDR_A.uid), { email: BDR_A.email, updatedAt: Timestamp.now() })
      await setDoc(doc(ctx.firestore(), 'users', BDR_B.uid), { email: BDR_B.email, updatedAt: Timestamp.now() })
    })
    for (const dailyCallGoal of [0, 501, 12.5, '40']) {
      await assertFails(
        setDoc(doc(ctxFor(BDR_A), 'users', BDR_A.uid), { dailyCallGoal, updatedAt: serverTimestamp() }, { merge: true }),
      )
    }
    await assertFails(
      setDoc(doc(ctxFor(BDR_A), 'users', BDR_B.uid), { dailyCallGoal: 40, updatedAt: serverTimestamp() }, { merge: true }),
    )
  })

  it("l'admin ne peut pas modifier l'objectif d'un BDR", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', BDR_A.uid), { email: BDR_A.email, updatedAt: Timestamp.now() })
    })
    await assertFails(
      setDoc(doc(ctxFor(ADMIN), 'users', BDR_A.uid), { dailyCallGoal: 40, updatedAt: serverTimestamp() }, { merge: true }),
    )
  })

  it("un BDR ne peut pas supprimer son entrée", async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', BDR_A.uid), { email: BDR_A.email, updatedAt: Timestamp.now() })
    })
    await assertFails(deleteDoc(doc(ctxFor(BDR_A), 'users', BDR_A.uid)))
  })
})

describe('Transfert de contacts entre BDR', () => {
  const BDR_C = { uid: 'uid-bdr-c', email: 'bdr.c@example.com' }

  // Contact c1 de BDR_A avec un numéro, un email, un historique, un appel et une action
  async function seedLinked(transferTo: string | null = null) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const db = ctx.firestore()
      await setDoc(doc(db, 'allowedUsers', BDR_C.email), { role: 'bdr' })
      const t = transferTo ? { transferTo } : {}
      if (transferTo) await updateDoc(doc(db, 'contacts', 'c1'), { transferTo, transferFrom: BDR_A.email })
      await setDoc(doc(db, 'contacts', 'c1', 'phones', 'p1'), {
        ownerId: BDR_A.uid, number: '+2250700000000', label: 'Mobile', isPrimary: true,
        createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...t,
      })
      await setDoc(doc(db, 'contacts', 'c1', 'emails', 'e1'), {
        ownerId: BDR_A.uid, address: 'awa@acme.example', isPrimary: true,
        createdAt: Timestamp.now(), updatedAt: Timestamp.now(), ...t,
      })
      await setDoc(doc(db, 'contacts', 'c1', 'statusHistory', 'h1'), {
        ownerId: BDR_A.uid, fromStatus: null, toStatus: 'Cold', reason: null,
        changedAt: Timestamp.now(), createdAt: Timestamp.now(), ...t,
      })
      await setDoc(doc(db, 'calls', 'call1'), {
        ownerId: BDR_A.uid, contactId: 'c1', accountId: 'a1', calledAt: Timestamp.now(), calledPhone: null,
        outcome: 'NPR', notes: null, nextReminderAt: null, createdAt: Timestamp.now(), ...t,
      })
      await setDoc(doc(db, 'activities', 'act1'), {
        ownerId: BDR_A.uid, contactId: 'c1', accountId: 'a1', type: 'Autre', occurredAt: Timestamp.now(),
        notes: null, createdAt: Timestamp.now(), ...t,
      })
    })
  }

  const linkedPaths = [
    ['contacts', 'c1', 'phones', 'p1'],
    ['contacts', 'c1', 'emails', 'e1'],
    ['contacts', 'c1', 'statusHistory', 'h1'],
    ['calls', 'call1'],
    ['activities', 'act1'],
  ] as const

  it('le propriétaire demande le transfert vers un BDR autorisé', async () => {
    await seedLinked()
    const db = ctxFor(BDR_A)
    for (const p of linkedPaths) await assertSucceeds(updateDoc(doc(db, p.join('/')), { transferTo: BDR_B.email }))
    await assertSucceeds(
      updateDoc(doc(db, 'contacts', 'c1'), { transferTo: BDR_B.email, transferFrom: BDR_A.email, updatedAt: serverTimestamp() }),
    )
  })

  it('refuse un destinataire inconnu, l’admin ou soi-même', async () => {
    await seedLinked()
    const db = ctxFor(BDR_A)
    const req = (to: string) => updateDoc(doc(db, 'contacts', 'c1'), { transferTo: to, transferFrom: BDR_A.email, updatedAt: serverTimestamp() })
    await assertFails(req('inconnu@example.com'))
    await assertFails(req(ADMIN.email))
    await assertFails(req(BDR_A.email))
  })

  it('refuse un transferFrom qui n’est pas l’expéditeur', async () => {
    await seedLinked()
    await assertFails(
      updateDoc(doc(ctxFor(BDR_A), 'contacts', 'c1'), { transferTo: BDR_B.email, transferFrom: BDR_C.email, updatedAt: serverTimestamp() }),
    )
  })

  it('un autre BDR ne peut pas demander le transfert du contact', async () => {
    await seedLinked()
    await assertFails(
      updateDoc(doc(ctxFor(BDR_B), 'contacts', 'c1'), { transferTo: BDR_B.email, transferFrom: BDR_B.email, updatedAt: serverTimestamp() }),
    )
  })

  it('une mise à jour ordinaire ne peut pas poser de transfert', async () => {
    await seedLinked()
    await assertFails(
      updateDoc(doc(ctxFor(BDR_A), 'contacts', 'c1'), { firstName: 'Aminata', transferTo: BDR_B.email, transferFrom: BDR_A.email, updatedAt: serverTimestamp() }),
    )
  })

  it('le destinataire lit les données en attente, un tiers non', async () => {
    await seedLinked(BDR_B.email)
    const b = ctxFor(BDR_B)
    await assertSucceeds(getDocs(query(collection(b, 'contacts'), where('transferTo', '==', BDR_B.email))))
    await assertSucceeds(getDocs(query(collectionGroup(b, 'phones'), where('transferTo', '==', BDR_B.email))))
    await assertSucceeds(getDocs(query(collectionGroup(b, 'emails'), where('transferTo', '==', BDR_B.email))))
    await assertSucceeds(getDocs(query(collectionGroup(b, 'statusHistory'), where('transferTo', '==', BDR_B.email))))
    await assertSucceeds(getDocs(query(collection(b, 'calls'), where('transferTo', '==', BDR_B.email))))
    await assertSucceeds(getDocs(query(collection(b, 'activities'), where('transferTo', '==', BDR_B.email))))
    await assertFails(getDoc(doc(ctxFor(BDR_C), 'contacts', 'c1')))
    await assertFails(getDocs(query(collection(ctxFor(BDR_C), 'calls'), where('transferTo', '==', BDR_B.email))))
  })

  it('le destinataire accepte : il devient propriétaire de tout', async () => {
    await seedLinked(BDR_B.email)
    const b = ctxFor(BDR_B)
    for (const p of linkedPaths) {
      const extra = p[0] === 'calls' || p[0] === 'activities' ? { accountId: null } : {}
      await assertSucceeds(updateDoc(doc(b, p.join('/')), { ownerId: BDR_B.uid, transferTo: null, ...extra }))
    }
    await assertSucceeds(
      updateDoc(doc(b, 'contacts', 'c1'), {
        ownerId: BDR_B.uid, transferTo: null, transferFrom: null, accountId: null,
        cadenceId: null, cadenceStartedAt: null, cadenceStep: 0, updatedAt: serverTimestamp(),
      }),
    )
    await assertSucceeds(getDoc(doc(b, 'contacts', 'c1')))
    await assertFails(getDoc(doc(ctxFor(BDR_A), 'contacts', 'c1')))
  })

  it('le destinataire ne peut rien modifier d’autre en acceptant', async () => {
    await seedLinked(BDR_B.email)
    const b = ctxFor(BDR_B)
    await assertFails(updateDoc(doc(b, 'calls', 'call1'), { ownerId: BDR_B.uid, transferTo: null, notes: 'modifié' }))
    await assertFails(
      updateDoc(doc(b, 'contacts', 'c1'), { ownerId: BDR_B.uid, transferTo: null, transferFrom: null, firstName: 'Autre', updatedAt: serverTimestamp() }),
    )
    // Il ne peut pas non plus donner la propriété à quelqu'un d'autre
    await assertFails(updateDoc(doc(b, 'contacts', 'c1', 'phones', 'p1'), { ownerId: BDR_C.uid, transferTo: null }))
  })

  it('un tiers ne peut pas réclamer un transfert qui ne lui est pas destiné', async () => {
    await seedLinked(BDR_B.email)
    await assertFails(updateDoc(doc(ctxFor(BDR_C), 'calls', 'call1'), { ownerId: BDR_C.uid, transferTo: null, accountId: null }))
    await assertFails(
      updateDoc(doc(ctxFor(BDR_C), 'contacts', 'c1'), {
        ownerId: BDR_C.uid, transferTo: null, transferFrom: null, accountId: null,
        cadenceId: null, cadenceStartedAt: null, cadenceStep: 0, updatedAt: serverTimestamp(),
      }),
    )
  })

  it('le destinataire refuse : le contact reste chez l’expéditeur', async () => {
    await seedLinked(BDR_B.email)
    const b = ctxFor(BDR_B)
    for (const p of linkedPaths) await assertSucceeds(updateDoc(doc(b, p.join('/')), { transferTo: null }))
    await assertSucceeds(updateDoc(doc(b, 'contacts', 'c1'), { transferTo: null, transferFrom: null }))
    await assertSucceeds(getDoc(doc(ctxFor(BDR_A), 'contacts', 'c1')))
    await assertFails(getDoc(doc(b, 'contacts', 'c1')))
  })

  it('l’expéditeur annule sa demande', async () => {
    await seedLinked(BDR_B.email)
    const a = ctxFor(BDR_A)
    await assertSucceeds(updateDoc(doc(a, 'contacts', 'c1'), { transferTo: null, transferFrom: null, updatedAt: serverTimestamp() }))
    for (const p of linkedPaths) await assertSucceeds(updateDoc(doc(a, p.join('/')), { transferTo: null }))
  })

  it('l’admin ne peut pas réclamer un transfert', async () => {
    await seedLinked(ADMIN.email)
    await assertFails(updateDoc(doc(ctxFor(ADMIN), 'calls', 'call1'), { ownerId: ADMIN.uid, transferTo: null, accountId: null }))
  })
})

describe('Transfert : copie du compte', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'accounts', 'a1'), {
        ...validAccount(BDR_A.uid),
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      })
    })
  })

  it('le propriétaire ouvre le compte au destinataire, qui le lit et en fait sa copie', async () => {
    await assertFails(getDoc(doc(ctxFor(BDR_B), 'accounts', 'a1')))
    await assertSucceeds(updateDoc(doc(ctxFor(BDR_A), 'accounts', 'a1'), { transferTo: BDR_B.email }))
    await assertSucceeds(getDoc(doc(ctxFor(BDR_B), 'accounts', 'a1')))
    await assertSucceeds(setDoc(doc(ctxFor(BDR_B), 'accounts', 'a1-copie'), validAccount(BDR_B.uid)))
  })

  it('le destinataire ferme la lecture mais ne peut ni réclamer ni modifier le compte', async () => {
    await assertSucceeds(updateDoc(doc(ctxFor(BDR_A), 'accounts', 'a1'), { transferTo: BDR_B.email }))
    const b = ctxFor(BDR_B)
    await assertFails(updateDoc(doc(b, 'accounts', 'a1'), { ownerId: BDR_B.uid, transferTo: null }))
    await assertFails(updateDoc(doc(b, 'accounts', 'a1'), { name: 'Autre', transferTo: null }))
    await assertSucceeds(updateDoc(doc(b, 'accounts', 'a1'), { transferTo: null }))
    await assertFails(getDoc(doc(b, 'accounts', 'a1')))
  })

  it('un autre BDR ne peut pas ouvrir le compte', async () => {
    await assertFails(updateDoc(doc(ctxFor(BDR_B), 'accounts', 'a1'), { transferTo: BDR_B.email }))
  })
})

describe('Annuaire de l’équipe (destinataire d’un transfert)', () => {
  const entry = (email: string) => ({ email, updatedAt: serverTimestamp() })

  it('un BDR écrit sa propre entrée et lit celles des autres', async () => {
    await assertSucceeds(setDoc(doc(ctxFor(BDR_A), 'teamDirectory', BDR_A.uid), entry(BDR_A.email)))
    await assertSucceeds(getDocs(collection(ctxFor(BDR_B), 'teamDirectory')))
  })

  it('refuse l’entrée d’un autre, un autre email ou un champ en plus', async () => {
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'teamDirectory', BDR_B.uid), entry(BDR_B.email)))
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'teamDirectory', BDR_A.uid), entry(BDR_B.email)))
    await assertFails(setDoc(doc(ctxFor(BDR_A), 'teamDirectory', BDR_A.uid), { ...entry(BDR_A.email), role: 'admin' }))
  })

  it('l’admin n’y figure pas', async () => {
    await assertFails(setDoc(doc(ctxFor(ADMIN), 'teamDirectory', ADMIN.uid), entry(ADMIN.email)))
  })

  it('refuse la lecture hors liste blanche', async () => {
    const intrus = { uid: 'uid-intrus', email: 'intrus@example.com' }
    await assertFails(getDocs(collection(ctxFor(intrus), 'teamDirectory')))
  })
})
