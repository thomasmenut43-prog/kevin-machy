/**
 * Le point de cadrage d'une image placée dans une section.
 *
 * Les photos remplissent leur cadre (`object-fit: cover`) : un portrait posé
 * dans un bandeau large est rogné en haut et en bas, toujours **au centre**.
 * Constaté le 25 novembre 2026 : Kevin voyait des têtes coupées et ne pouvait
 * rien y faire.
 *
 * Il désigne désormais, dans l'éditeur, le point qui doit rester visible — un
 * visage, une main, un regard. Le rognage se fait autour de ce point.
 *
 * Le point appartient à **l'emplacement**, pas à la photo : la même image peut
 * être cadrée sur un visage dans un bandeau et laissée entière ailleurs. Il est
 * rangé à côté du champ image, sous le nom `<champ>Cadrage` (`imageCadrage`,
 * `imageEtroiteCadrage`…), dans le JSON de la section — aucune colonne, aucune
 * migration.
 *
 * Ce fichier n'importe rien du serveur : l'éditeur et le site s'en servent.
 */

/** Un point en pourcentage de la largeur et de la hauteur, de 0 à 100. */
export type Cadrage = { x: number; y: number };

/** Le nom du réglage qui accompagne un champ image. */
export const cleCadrage = (champ: string) => `${champ}Cadrage`;

/** Le centre : ce qu'on obtient sans rien régler. */
export const CENTRE: Cadrage = { x: 50, y: 50 };

/**
 * Lit un cadrage venu de n'importe où — le navigateur, la base — et ne garde
 * qu'un point valide, arrondi à l'unité. Tout le reste vaut « pas de réglage ».
 */
export function lireCadrage(valeur: unknown): Cadrage | null {
  if (!valeur || typeof valeur !== 'object') return null;
  const { x, y } = valeur as { x?: unknown; y?: unknown };
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const borner = (n: number) => Math.min(100, Math.max(0, Math.round(n)));
  return { x: borner(x), y: borner(y) };
}

/** La valeur CSS de `object-position`, ou rien quand l'image reste centrée. */
export function positionCss(valeur: unknown): string | undefined {
  const c = lireCadrage(valeur);
  if (!c || (c.x === CENTRE.x && c.y === CENTRE.y)) return undefined;
  return `${c.x}% ${c.y}%`;
}

/**
 * Le format d'une image qui, sans lui, s'afficherait entière.
 *
 * Le point ne servait que là où le site coupe déjà la photo : le héros et le
 * bandeau. Partout ailleurs — texte et image, cartes, étapes, galeries — la
 * photo s'affiche à ses propres proportions, rien n'est coupé, et déplacer le
 * point ne changeait rien. Kevin l'a signalé le 30 novembre 2026 : « ça marche
 * pour les bandeaux mais pas les autres ».
 *
 * Ces emplacements proposent donc un format. « D'origine » garde la photo
 * entière, comme avant ; un autre format la coupe à ses proportions, et le
 * point choisit alors ce qui reste visible. Comme le point, le format
 * appartient à l'emplacement et vit à côté du champ (`imageFormat`).
 */
export const FORMATS = {
  carre: { libelle: 'Carré', ratio: 1 },
  portrait: { libelle: 'Portrait (4 : 5)', ratio: 4 / 5 },
  paysage: { libelle: 'Paysage (3 : 2)', ratio: 3 / 2 },
  large: { libelle: 'Large (16 : 9)', ratio: 16 / 9 },
} as const;

export type Format = keyof typeof FORMATS;

/** Le nom du réglage de format qui accompagne un champ image. */
export const cleFormat = (champ: string) => `${champ}Format`;

/** Un format connu, ou rien : « d'origine », la photo entière. */
export function lireFormat(valeur: unknown): Format | null {
  return typeof valeur === 'string' && Object.hasOwn(FORMATS, valeur) ? (valeur as Format) : null;
}

/** Les proportions à imposer à l'image, ou rien pour la laisser entière. */
export function ratioFormat(valeur: unknown): number | undefined {
  const f = lireFormat(valeur);
  return f ? FORMATS[f].ratio : undefined;
}
