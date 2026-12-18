// L'admin ne passe pas d'appels pour l'instant : « Ma Journée » lui est masquée.
// Passer à true le jour où il fait des appels, pour lui rendre l'écran et le menu.
export const ADMIN_SEES_TODAY = false

/** Écran d'accueil après connexion : Ma Journée, ou le tableau de bord pour l'admin qui ne l'a pas. */
export function homePath(isAdmin: boolean): string {
  return isAdmin && !ADMIN_SEES_TODAY ? '/dashboard' : '/today'
}
