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

type Toile = OffscreenCanvas | HTMLCanvasElement;
type Pinceau = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

/**
 * Une surface de dessin hors de la page.
 *
 * `OffscreenCanvas` évite de passer par le document, mais tous les navigateurs
 * ne l'ont pas : le repli dessine dans un canvas ordinaire, jamais inséré dans
 * la page.
 */
function nouvelleToile(largeur: number, hauteur: number): { toile: Toile; pinceau: Pinceau } {
  if (typeof OffscreenCanvas !== 'undefined') {
    const toile = new OffscreenCanvas(largeur, hauteur);
    const pinceau = toile.getContext('2d');
    if (!pinceau) throw new ImageIllisible();
    return { toile, pinceau };
  }
  const toile = document.createElement('canvas');
  toile.width = largeur;
  toile.height = hauteur;
  const pinceau = toile.getContext('2d');
  if (!pinceau) throw new ImageIllisible();
  return { toile, pinceau };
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
    try {
      const { toile } = nouvelleToile(2, 2);
      return (await blobNatif(toile, 0.8))?.type === 'image/webp';
    } catch {
      return false;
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

/** Dessine l'image à la taille voulue et rend le WebP correspondant. */
async function versWebp(image: ImageBitmap, largeur: number, qualite: number): Promise<Blob> {
  const hauteur = Math.max(1, Math.round((image.height * largeur) / image.width));
  const { toile, pinceau } = nouvelleToile(largeur, hauteur);
  pinceau.drawImage(image, 0, 0, largeur, hauteur);
  return encoderWebp(toile, pinceau, qualite);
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
  pinceau.drawImage(image, x, y, source, source, 0, 0, cote, cote);
  return encoderWebp(toile, pinceau, QUALITE_PRINCIPALE);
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

  try {
    if (!image.width || !image.height) throw new ImageIllisible();

    const echelle = Math.min(1, COTE_MAX_PRINCIPALE / Math.max(image.width, image.height));
    const largeurPrincipale = Math.max(1, Math.round(image.width * echelle));
    const hauteurPrincipale = Math.max(1, Math.round((image.height * largeurPrincipale) / image.width));
    const principal = await versWebp(image, largeurPrincipale, QUALITE_PRINCIPALE);

    const variantes: Variante[] = [];
    for (const largeur of largeurs) {
      // Agrandir n'apporte rien : on ne produit que des réductions, jamais
      // plus larges que l'image principale elle-même.
      if (largeur > largeurPrincipale) continue;
      variantes.push({ largeur, blob: await versWebp(image, largeur, QUALITE_VARIANTE) });
    }

    return {
      largeur: largeurPrincipale,
      hauteur: hauteurPrincipale,
      octets: fichier.size,
      principal,
      variantes,
    };
  } finally {
    // Sans ça, une série d'envois garde en mémoire toutes les images décodées.
    image.close();
  }
}
