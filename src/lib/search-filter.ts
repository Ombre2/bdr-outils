// Au-delà de ce nombre d'options, un champ de recherche s'affiche en haut des listes déroulantes.
export const SEARCH_MIN_OPTIONS = 7

/** Texte comparé sans majuscules ni accents : « qualifie » trouve « Qualifié ». */
export function normalizeSearch(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

/** Filtre des listes avec recherche : compare la saisie au libellé affiché (passé en mot-clé), pas au code interne. */
export function searchFilter(_value: string, search: string, keywords?: string[]): number {
  return normalizeSearch((keywords ?? []).join(' ')).includes(normalizeSearch(search)) ? 1 : 0
}
