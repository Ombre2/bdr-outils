import { CONTACT_STATUSES, DEFAULT_PRIORITY } from '@/types/models'
import { COUNTRIES } from '@/lib/geo'
import { IMPORT_TEMPLATE_HEADERS } from '@/lib/csv-export'

/**
 * Prompt à copier dans Claude pour convertir un fichier de contacts au format d'import.
 * Construit à partir des listes de l'application : en-têtes, statuts et pays restent à jour.
 */
export function claudeImportPrompt(): string {
  const headers = IMPORT_TEMPLATE_HEADERS.join(';')
  const countries = COUNTRIES.map((c) => c.name).join(', ')
  const statuses = CONTACT_STATUSES.join(', ')

  return `Tu prépares un fichier de contacts pour l'import dans l'application « BDR Outils ».
Ces instructions valent pour toute la conversation : je vais t'envoyer un ou plusieurs fichiers sources
(export CRM, LinkedIn, liste de salon, Excel…), un par un. Pour chacun, ton travail : produire un fichier CSV
prêt à importer, exactement au format ci-dessous, sans rien inventer.
Si je n'ai pas encore joint de fichier, réponds seulement que tu es prêt et attends-le.

## ÉTAPE 1 — Source et analyse (à chaque nouveau fichier ; attends mes réponses avant de convertir)
1. Demande-moi la Source de ce fichier (ex. « Salon Tech Antananarivo 2026 », « Liste LinkedIn RH »). Elle sera
   la même pour toutes les lignes du fichier. Ne la devine pas et ne reprends pas celle d'un fichier précédent.
2. Liste les colonnes du fichier source avec 3 valeurs d'exemple chacune.
3. Donne un tableau de correspondance : « Colonne du fichier source » → « Colonne BDR Outils » (ou « ignorée »).
4. Signale tout ce qui est ambigu : nom complet à découper, adresse (personne ou entreprise ?), plusieurs
   colonnes de téléphone, pays manquant, etc. Pose tes questions, puis attends ma réponse.

## ÉTAPE 2 — Format de sortie (obligatoire)
Fichier CSV, séparateur « ; », encodage UTF-8, une ligne d'en-tête, colonnes dans CET ordre et avec CES noms exacts :

${headers}

Exemple de ligne correcte :
Salon 2026;Awa;Koné;DRH;https://www.linkedin.com/in/awa-kone;awa.kone@acme.com, awa.perso@gmail.com;+261 20 22 123 45;+261 34 12 345 67 : +261 32 52 82 013;Acme;https://acme.com;Logiciel;11-50;Madagascar;Antananarivo;Cold;P0;Madagascar;Antananarivo;;Rencontrée au salon;Éditeur de logiciels RH

Le « ; » sépare les colonnes : il ne doit apparaître dans aucune valeur (sinon, mets la cellule entre guillemets).

## ÉTAPE 3 — Règles par colonne
OBLIGATOIRES (sinon la ligne est rejetée par l'outil) : Source, Prénom, Nom, Entreprise, et au moins un numéro valide
dans Téléphone ou Mobile.

- Source : la valeur que je t'ai donnée pour ce fichier (120 caractères max).
- Prénom / Nom : séparés, première lettre en majuscule (ex. « Jean-Paul », « Rakotomalala »), 80 caractères max.
  Si le fichier n'a qu'un nom complet, découpe-le. En cas de doute (noms composés, ordre NOM Prénom), liste-moi
  les cas incertains au lieu de deviner.
- Poste : 120 caractères max.
- Profil LinkedIn : uniquement une adresse linkedin.com (ex. https://www.linkedin.com/in/xxx). Sinon, laisse vide.
- Email : en minuscules, format valide. Plusieurs adresses dans la même cellule, séparées par « , » (jamais « ; »), 5 max,
  la principale en premier. Ignore les adresses invalides.
- Téléphone (fixe, standard, bureau) et Mobile (portable, GSM) :
  - format international avec indicatif et espaces : « +261 34 12 345 67 », « +225 07 00 00 00 01 », « +33 6 12 34 56 78 » ;
  - « 00 » en tête → « + » ; numéro sans indicatif → ajoute l'indicatif du pays de la personne
    (Madagascar par défaut si le pays est inconnu, et signale-le) ;
  - plusieurs numéros dans une cellule : séparés par « : » ; 5 numéros max par contact ;
  - un numéro incomplet ou incohérent : ne l'invente pas, retire-le et signale-le ;
  - jamais de notation scientifique (2,61E+11) ni de numéro sans espaces.
- Entreprise : nom d'usage de l'entreprise, 120 caractères max. Écris la même entreprise de la même façon sur
  toutes les lignes (l'outil regroupe les contacts par nom d'entreprise).
- Site web : domaine ou URL (ex. acme.com ou https://acme.com). Sinon, laisse vide.
- Industrie : texte court, 100 caractères max.
- Headcount : plage en texte, parmi 1-10, 11-50, 51-200, 201-500, 501-1000, 1001-5000, 5001-10000, 10001+.
  Un nombre exact (ex. 35) devient sa plage (11-50). Une date (ex. « Nov-50 ») est une plage transformée par Excel :
  remets-la sous forme de plage (« 11-50 »).
- Pays entreprise / Pays : nom en français, exactement comme dans cette liste : ${countries}.
  Un pays hors liste : écris son code à 2 lettres (ex. ES) et signale-le.
  « Pays » est celui de la personne : il fixe son fuseau horaire et l'indicatif des numéros sans indicatif.
- Ville entreprise / Ville : 80 caractères max.
- Statut : exactement l'une de ces valeurs : ${statuses}. Valeur absente ou inconnue : Cold.
- Priorité : P0 (haute), P1 (moyenne) ou P2 (normale). Valeur absente ou inconnue : ${DEFAULT_PRIORITY}.
- Fuseau horaire : format international (ex. Indian/Antananarivo, Africa/Abidjan, Europe/Paris). En général,
  laisse vide : l'outil le déduit du pays.
- Description contact / Description entreprise : notes utiles du fichier source, 2000 caractères max.
- Aucune cellule ne doit commencer par « = », « - » ou « @ ». Le « + » n'est accepté qu'en tête d'un numéro de téléphone.

## ÉTAPE 4 — Contrôles avant de me donner le fichier
- Doublons : même email ou même numéro → garde la première ligne, retire les suivantes.
- Ne complète jamais une donnée absente par une supposition (pas d'email deviné, pas de numéro inventé).
- Une ligne sans Prénom, Nom, Entreprise ou numéro valide ne va PAS dans le fichier : elle va dans les rejets.

## ÉTAPE 5 — Ce que tu me rends
1. Le fichier CSV prêt à importer (à télécharger).
2. Un fichier CSV des rejets : la ligne d'origine et la raison du rejet.
3. Un court bilan : lignes lues, lignes prêtes, lignes rejetées, doublons retirés, liste des corrections faites
   (numéros reformatés, pays convertis, noms découpés, valeurs incertaines à vérifier).
`
}
