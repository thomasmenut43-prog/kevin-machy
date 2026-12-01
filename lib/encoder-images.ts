/**
 * L'encodage des images, dans le navigateur.
 *
 * Il se faisait sur le serveur, par `sharp`. C'était le choix évident tant que
 * le site tournait sur une machine à nous : `sharp` est rapide, précis, et
 * lit tous les formats.
 *
 * Il est parti pour une raison d'hébergement. `sharp` est un binaire natif :
 * il n'existe ni sur Cloudflare Workers, ni sur aucun hébergement qui ne soit
 * pas un vrai serveur. Tant qu'il était là, l'application ne pouvait se poser
 * que sur un serveur Node — et c'est précisément ce qu'on cherche à ne plus
 * exiger.
 *
 * Le navigateur sait faire la même chose. Il décode l'image, la redresse selon
 * son orientation EXIF, la redimensionne et la réencode en WebP. Le serveur ne
 * reçoit plus que des octets déjà prêts, et n'a plus rien à installer.
 *
 * Deux conséquences assumées :
 *
 * - **Le TIFF n'est plus accepté.** Aucun navigateur ne le décode, là où
 *   `sharp` le faisait. JPEG, PNG, WebP et AVIF continuent de passer.
 * - **Les fichiers produits ne pèsent pas exactement le même poids.** Le
 *   « quality » d'un canvas et celui de `sharp` ne désignent pas le même
 *   réglage. L'écart est faible, la qualité perçue identique.
 *
 * Ce fichier n'importe rien du serveur : il part dans le navigateur.
 */

/** La qualité du WebP, à l'échelle du navigateur (0 à 1). */
const QUALITE_PRINCIPALE = 0.82;
const QUALITE_VARIANTE = 0.8;

/**
 * Le plus grand côté de l'image principale, en pixels.
 *
 * Elle était gardée en pleine définition. Pour un photographe, c'est 45 ou
 * 60 mégapixels : un WebP de dix mégaoctets par photo, que personne ne voit
 * jamais — le site sert au plus la réduction de 2 400 pixels. Ce poids mort
 * faisait déborder l'envoi (constaté le 25 novembre 2026 : « il y a un bug,
 * rechargez la page », dix fois de suite).
 *
 * 3 200 pixels restent au-dessus de toute réduction et d'un écran 4K en
 * largeur utile : rien de visible ne se perd.
 */
const COTE_MAX_PRINCIPALE = 3200;

export type Variante = { largeur: number; blob: Blob };

export type ImageEncodee = {
  /** Dimensions du fichier principal : l'image redressée, réduite à `COTE_MAX_PRINCIPALE`. */
  largeur: number;
  hauteur: number;
  /** Poids du fichier d'origine, conservé pour la fiche du média. */
  octets: number;
  /** L'image entière, réencodée en WebP. */
  principal: Blob;
  /** Les réductions, une par largeur demandée qui soit plus étroite que l'original. */
  variantes: Variante[];
};

/** Levée quand le fichier n'est pas une image que le navigateur sait lire. */
export class ImageIllisible extends Error {
  constructor() {
    super('Ce fichier n’est pas une image lisible.');
    this.name = 'ImageIllisible';
  }
}

/**
 * Levée quand le navigateur refuse une surface de dessin : sa mémoire réservée
 * aux images est pleine. L'image, elle, est saine — c'est l'appel suivant, une
 * fois la mémoire rendue, qui la passera.
 */
export class MemoireSaturee extends Error {
  constructor() {
    super('Le navigateur n’a plus de mémoire pour préparer cette image.');
    this.name = 'MemoireSaturee';
  }
}

type Toile = OffscreenCanvas | HTMLCanvasElement;
type Pinceau = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/**
 * Une surface de dessin hors de la page.
 *
 * `OffscreenCanvas` évite de passer par le document, mais tous les navigateurs
 * ne l'ont pas : le repli dessine dans un canvas ordinaire, jamais inséré dans
 * la page.
 *
 * **Un contexte refusé n'est pas une image illisible.** Safari plafonne la
 * mémoire de toutes ses toiles réunies ; le plafond atteint, `getContext`
 * rend `null`, sans rien dire. On levait alors `ImageIllisible` : le 30
 * novembre 2026, Kevin a vu des photos saines refusées comme illisibles après
 * les huit premières d'un envoi, et toutes les suivantes avec, jusqu'au
 * rechargement de la page. Voir aussi `liberer`.
 */
function nouvelleToile(largeur: number, hauteur: number): { toile: Toile; pinceau: Pinceau } {
  const toile: Toile =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(largeur, hauteur)
      : Object.assign(document.createElement('canvas'), { width: largeur, height: hauteur });
  const pinceau = toile.getContext('2d') as Pinceau | null;
  if (!pinceau) {
    liberer(toile);
    throw new MemoireSaturee();
  }
  // Une réduction lissée au mieux : par défaut, le navigateur choisit le
  // lissage le plus rapide, visible sur les fins détails d'une forte réduction.
  pinceau.imageSmoothingEnabled = true;
  pinceau.imageSmoothingQuality = 'high';
  return { toile, pinceau };
}

/**
 * Rend tout de suite la mémoire d'une toile.
 *
 * Une toile abandonnée ne libère sa mémoire qu'au passage du ramasse-miettes,
 * quand il lui plaît. Safari, lui, compte cette mémoire contre son plafond dès
 * la création : une série de photos de 45 mégapixels, cinq toiles chacune,
 * l'atteint en quelques images. Réduire la toile à zéro pixel la rend
 * aussitôt.
 */
function liberer(toile: Toile) {
  toile.width = 0;
  toile.height = 0;
}

/** Ce que le navigateur produit quand on lui demande du WebP — pas forcément du WebP. */
function blobNatif(toile: Toile, qualite: number): Promise<Blob | null> {
  if ('convertToBlob' in toile) return toile.convertToBlob({ type: 'image/webp', quality: qualite });
  return new Promise((resoudre) => toile.toBlob(resoudre, 'image/webp', qualite));
}

/**
 * Le navigateur sait-il écrire du WebP ?
 *
 * Safari sait le lire, pas l'écrire. Interrogé, il ne dit pas non : il rend un
 * PNG à la place, en silence. Le 30 novembre 2026, Kevin a envoyé treize
 * photos depuis son Mac, et les treize ont échoué. Le serveur refusait les plus
 * légères (« pas une image lisible » : ce n'était pas du WebP), et les plus
 * lourdes n'arrivaient même pas (« envoi interrompu » : un PNG de 3 200 pixels
 * pèse des dizaines de mégaoctets). Sur Chrome, tout passait.
 *
 * On le demande une fois, sur deux pixels, et on regarde ce qui revient.
 */
let ecritWebp: Promise<boolean> | undefined;
function navigateurEcritWebp() {
  ecritWebp ??= (async () => {
    let toile: Toile | undefined;
    try {
      toile = nouvelleToile(2, 2).toile;
      return (await blobNatif(toile, 0.8))?.type === 'image/webp';
    } catch {
      return false;
    } finally {
      if (toile) liberer(toile);
    }
  })();
  return ecritWebp;
}

/**
 * Le WebP de ce qui est dessiné sur la toile.
 *
 * Par le navigateur quand il sait le faire ; sinon par un encodeur WebAssembly
 * (libwebp, celui de Squoosh), chargé seulement à ce moment-là : Chrome et
 * Firefox ne le téléchargent jamais. Le serveur reçoit du WebP dans les deux
 * cas, et n'a pas à savoir quel navigateur l'a produit.
 */
async function encoderWebp(toile: Toile, pinceau: Pinceau, qualite: number): Promise<Blob> {
  if (await navigateurEcritWebp()) {
    const blob = await blobNatif(toile, qualite);
    if (blob?.type === 'image/webp') return blob;
  }

  const { default: encoder } = await import('@jsquash/webp/encode.js');
  const pixels = pinceau.getImageData(0, 0, toile.width, toile.height);
  const octets = await encoder(pixels, { quality: Math.round(qualite * 100) });
  return new Blob([octets], { type: 'image/webp' });
}

/**
 * Réduit une toile à la largeur voulue et rend le WebP correspondant.
 *
 * La source est la toile de l'image principale, plus l'original décodé : à
 * 3 200 pixels au plus, elle porte tout le détail qu'une réduction peut
 * montrer, et l'original de 45 mégapixels n'a plus à rester en mémoire
 * pendant les quatre réductions.
 */
async function reduireEnWebp(
  source: Toile,
  largeur: number,
  qualite: number,
): Promise<Blob> {
  const hauteur = Math.max(1, Math.round((source.height * largeur) / source.width));
  const { toile, pinceau } = nouvelleToile(largeur, hauteur);
  try {
    pinceau.drawImage(source, 0, 0, largeur, hauteur);
    return await encoderWebp(toile, pinceau, qualite);
  } finally {
    liberer(toile);
  }
}

/**
 * Découpe un carré au centre, puis le réduit à la taille voulue.
 *
 * `sharp` visait la zone la plus « intéressante » de l'image. Le navigateur ne
 * sait pas faire ça : on prend le carré central, ce qui convient à une photo
 * de profil cadrée normalement. À l'usage, si un visage se retrouve rogné,
 * c'est qu'il faut recadrer la photo avant de l'envoyer.
 */
async function versCarreWebp(image: ImageBitmap, cote: number): Promise<Blob> {
  const source = Math.min(image.width, image.height);
  const x = (image.width - source) / 2;
  const y = (image.height - source) / 2;
  const { toile, pinceau } = nouvelleToile(cote, cote);
  try {
    pinceau.drawImage(image, x, y, source, source, 0, 0, cote, cote);
    return await encoderWebp(toile, pinceau, QUALITE_PRINCIPALE);
  } finally {
    liberer(toile);
  }
}

/** Prépare une photo de profil : un carré par taille demandée. */
export async function encoderAvatar(
  fichier: File,
  cotes: readonly number[],
): Promise<Variante[]> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
  } catch {
    throw new ImageIllisible();
  }

  try {
    if (!image.width || !image.height) throw new ImageIllisible();
    const carres: Variante[] = [];
    for (const cote of cotes) {
      carres.push({ largeur: cote, blob: await versCarreWebp(image, cote) });
    }
    return carres;
  } finally {
    image.close();
  }
}

/**
 * Prépare un fichier envoyé par le visiteur de l'éditeur.
 *
 * `imageOrientation: 'from-image'` applique l'orientation EXIF au décodage :
 * c'est ce qui remplace le `.rotate()` de `sharp`. Sans lui, une photo prise
 * en portrait avec un téléphone arriverait couchée.
 */
export async function encoderImage(
  fichier: File,
  largeurs: readonly number[],
): Promise<ImageEncodee> {
  let image: ImageBitmap;
  try {
    image = await createImageBitmap(fichier, { imageOrientation: 'from-image' });
  } catch {
    // Un fichier qui se prétend JPEG sans en être un échoue ici, avant d'avoir
    // occupé quoi que ce soit sur le serveur.
    throw new ImageIllisible();
  }

  let base: Toile | undefined;
  try {
    if (!image.width || !image.height) throw new ImageIllisible();

    const echelle = Math.min(1, COTE_MAX_PRINCIPALE / Math.max(image.width, image.height));
    const largeurPrincipale = Math.max(1, Math.round(image.width * echelle));
    const hauteurPrincipale = Math.max(1, Math.round((image.height * largeurPrincipale) / image.width));

    // L'image principale d'abord. L'original décodé — jusqu'à 240 Mo pour
    // 60 mégapixels — est rendu dès qu'elle est dessinée : les réductions
    // partent d'elle (voir `reduireEnWebp`).
    const dessin = nouvelleToile(largeurPrincipale, hauteurPrincipale);
    base = dessin.toile;
    dessin.pinceau.drawImage(image, 0, 0, largeurPrincipale, hauteurPrincipale);
    image.close();
    const principal = await encoderWebp(base, dessin.pinceau, QUALITE_PRINCIPALE);

    const variantes: Variante[] = [];
    for (const largeur of largeurs) {
      // Agrandir n'apporte rien : on ne produit que des réductions, jamais
      // plus larges que l'image principale elle-même.
      if (largeur > largeurPrincipale) continue;
      variantes.push({ largeur, blob: await reduireEnWebp(base, largeur, QUALITE_VARIANTE) });
    }

    return {
      largeur: largeurPrincipale,
      hauteur: hauteurPrincipale,
      octets: fichier.size,
      principal,
      variantes,
    };
  } finally {
    // Sans ça, une série d'envois garde en mémoire toutes les images décodées
    // et toutes leurs toiles. `close` une seconde fois ne fait rien.
    image.close();
    if (base) liberer(base);
  }
}

/**
 * `encoderImage`, avec une seconde chance si le navigateur manque de mémoire.
 *
 * La mémoire des toiles est rendue à la fin de chaque photo, mais Safari peut
 * encore être plein d'autre chose — l'onglet ouvert depuis le matin, une photo
 * énorme juste avant. On lui laisse un instant pour faire le ménage, puis on
 * recommence une fois. Une image illisible, elle, ne le deviendra pas plus :
 * elle échoue tout de suite.
 */
export async function encoderImageAvecRelance(
  fichier: File,
  largeurs: readonly number[],
): Promise<ImageEncodee> {
  try {
    return await encoderImage(fichier, largeurs);
  } catch (erreur) {
    if (erreur instanceof ImageIllisible) throw erreur;
    await new Promise((resoudre) => setTimeout(resoudre, 800));
    return encoderImage(fichier, largeurs);
  }
}

/**
 * La raison d'un échec, dite à Kevin.
 *
 * « Préparation impossible » ne disait rien de ce qui s'était passé, et une
 * mémoire pleine passait pour une image illisible : on ne savait ni quoi lui
 * conseiller, ni quoi corriger. Le message d'origine suit, entre parenthèses,
 * pour qui devra réparer.
 */
export function raisonDEchec(erreur: unknown): string {
  if (erreur instanceof ImageIllisible) return 'image illisible — JPEG, PNG, WebP ou AVIF';
  if (erreur instanceof MemoireSaturee) {
    return 'mémoire du navigateur pleine — rechargez la page, puis renvoyez cette photo';
  }
  const detail = erreur instanceof Error ? erreur.message : String(erreur);
  return `préparation impossible dans le navigateur (${detail.slice(0, 120)})`;
}
