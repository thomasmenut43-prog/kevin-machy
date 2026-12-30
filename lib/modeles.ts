/**
 * Les formes de données partagées entre le serveur et le navigateur.
 *
 * Ce fichier n'importe rien du serveur, et c'est toute sa raison d'être.
 * `lib/pages.ts` et `lib/medias.ts` sont marqués `server-only` : ils ouvrent la
 * base, et les importer depuis un composant client casserait la construction —
 * ce qui est exactement le but de ce marquage. Mais l'éditeur et l'aperçu, qui
 * tournent dans le navigateur, ont besoin des mêmes types.
 *
 * D'où cette séparation : les formes ici, les accès à la base là-bas.
 */

// ————————————————————————————— Médiathèque —————————————————————————————

export type Taille = { largeur: number; fichier: string };

export type Dossier = {
  id: number;
  nom: string;
  images: number;
  /** Le dossier qui le contient, ou null s'il est à la racine. */
  parentId: number | null;
};

export type Media = {
  id: number;
  fichier: string;
  alt: string;
  legende: string | null;
  largeur: number | null;
  hauteur: number | null;
  tailles: Taille[];
  aRemplacer: boolean;
  /** Le dossier de rangement, ou null pour « aucun ». */
  dossierId?: number | null;
};

/**
 * D'où sont servies les images de la médiathèque.
 *
 * Vide, elles passent par la route `/medias/` de l'application — c'est le cas
 * sur un serveur classique, où les fichiers sont sur le disque d'à côté.
 *
 * Renseignée, elles viennent d'ailleurs. C'est ce qu'on fait avec Cloudflare :
 * les photographies restent chez Hostinger, sur un sous-domaine qui ne passe
 * pas par le Worker. Deux raisons, et la seconde surprend : un hébergement
 * mutualisé sert un fichier figé mieux qu'un Worker ne le relaierait, et
 * surtout Cloudflare compte chaque requête. Une page de vingt photos en vaut
 * vingt-et-une — de quoi entamer sérieusement les cent mille quotidiennes
 * offertes, pour des fichiers qu'Apache rend sans effort.
 */
const BASE_MEDIAS = (process.env.NEXT_PUBLIC_BASE_MEDIAS ?? '').replace(/\/+$/, '');

/**
 * L'adresse publique d'une image.
 *
 * Deux origines cohabitent, et c'est volontaire. Les images envoyées depuis le
 * BackOffice sont servies par la médiathèque ; celles encodées à l'avance par
 * le script d'images du site portent déjà leur chemin complet et sont servies
 * telles quelles. Un `/` en tête suffit à les distinguer.
 */
export const urlMedia = (fichier: string) =>
  fichier.startsWith('/') ? fichier : `${BASE_MEDIAS || '/medias'}/${fichier}`;

/**
 * La photo de profil d'un compte, dans la largeur demandée.
 *
 * Elle suit le même chemin que la médiathèque sans y figurer : le carré de
 * 256 pour une fiche, celui de 128 pour la pastille du menu.
 */
export const urlAvatar = (avatar: string, largeur: 128 | 256 = 256) =>
  `${BASE_MEDIAS || '/medias'}/${avatar}-${largeur}.webp`;

// ————————————————————————————— Entreprise —————————————————————————————

export type Horaire = { jour: string; ouverture: string | null };

/**
 * L'entreprise : ce que le site affirme de Kevin.
 *
 * Le type est ici, avec les autres formes partagées, parce que le pied de page
 * l'affiche depuis le navigateur ; la lecture en base, elle, est dans
 * `lib/entreprise.ts` et ne quitte jamais le serveur.
 */
export type Entreprise = {
  nom: string;
  role: string;
  /** La phrase qui présente l'entreprise à Google et aux réseaux sociaux. */
  description: string;
  raisonSociale: string;
  siret: string;
  url: string;
  adresse: string;
  codePostal: string;
  ville: string;
  region: string;
  zone: string;
  telephone: string;
  email: string;
  /** Le point sur la carte, en degrés décimaux. Vide : aucune position n'est déclarée. */
  latitude: string;
  longitude: string;
  /* Ce que la loi exige des mentions légales, et rien de plus. */
  directeurPublication: string;
  hebergeurNom: string;
  hebergeurAdresse: string;
  hebergeurSite: string;
  mediateurNom: string;
  mediateurSite: string;
  liens: {
    accesClients: string;
    reservation: string;
    instagram: string;
    facebook: string;
    linkedin: string;
    youtube: string;
    avis: string;
    mentions: string;
    cgv: string;
    cookies: string;
  };
  horaires: Horaire[];
};

/**
 * Le numéro tel qu'un téléphone le compose.
 *
 * Calculé, jamais saisi : demander deux fois le même numéro sous deux formes
 * garantit qu'un jour les deux diffèrent, et c'est l'appel qui échoue.
 */
export function telephoneInternational(telephone: string) {
  return telephoneUri(telephone).replace('tel:', '');
}

export function telephoneUri(telephone: string) {
  const chiffres = telephone.replace(/[^\d+]/g, '');
  if (chiffres.startsWith('+')) return `tel:${chiffres}`;
  if (chiffres.startsWith('0')) return `tel:+33${chiffres.slice(1)}`;
  return `tel:${chiffres}`;
}

// ————————————————————————————— Avis Google —————————————————————————————

/** Un avis tel que Google le transmet. Il s'affiche, il ne s'enregistre jamais. */
export type AvisGoogle = {
  auteur: string;
  /** Le profil public de l'auteur sur Google Maps. */
  profil: string | null;
  /** La photo de l'auteur, en `data:` — voir `portrait()` dans lib/avis-google.ts. */
  photo: string | null;
  /** De 1 à 5. */
  note: number;
  /** Vide quand le client n'a laissé que des étoiles. */
  texte: string;
  langue: string | null;
  /** Date de publication, au format ISO. */
  publieLe: string | null;
  /** Le mois de la prestation, `2026-03`, quand le client l'a indiqué. */
  visite: string | null;
  lien: string | null;
};

export type FicheGoogle = {
  nom: string;
  /** La note moyenne, sur 5. */
  note: number | null;
  /** Le nombre d'avis sur la fiche — pas celui des avis transmis, plafonné à cinq. */
  total: number;
  lien: string | null;
  avis: AvisGoogle[];
};

// ——————————————————————————————— Pages ———————————————————————————————

/** Une section enregistrée : son type, et les valeurs de ses champs. */
export type Section = {
  /** Identifiant stable, pour le glisser-déposer et la sélection. */
  cle: string;
  type: string;
  valeurs: Record<string, unknown>;
};

export type Page = {
  id: number;
  chemin: string;
  titre: string;
  statut: 'brouillon' | 'publie';
  sections: Section[];
  brouillon: Section[] | null;
  metaTitre: string | null;
  metaDescription: string | null;
  metaImage: string | null;
  horsIndexation: boolean;
  /** Une page que la loi ou le pied de page exigent : ni supprimable, ni renommable. */
  systeme: boolean;
  modifieLe: Date;
  publieLe: Date | null;
};

/** Identifiant court et stable, pour distinguer deux sections du même type. */
export function nouvelleCle() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}


/** Un lien du menu principal : une page du site, et le nom qu'on lui donne. */
export type LienNav = { chemin: string; libelle?: string };

/**
 * La barre de navigation, telle qu'elle est enregistrée.
 *
 * Ici plutôt que dans `lib/navigation.ts` : l'en-tête du site et l'éditeur sont
 * des composants client, et ne peuvent pas importer un module serveur.
 */
/**
 * Le pied de page, tel que Kevin le règle.
 *
 * Les coordonnées n'y figurent pas : elles appartiennent à l'entreprise, et
 * sont réglées une seule fois dans Paramètres → Mon entreprise. Ici vivent
 * les textes du pied et les interrupteurs qui décident de ce qu'on montre.
 */
export type PiedDePage = {
  signature: string;
  reseauxActifs: boolean;
  site: { titre: string; menu: LienNav[] };
  joindre: {
    titre: string;
    telephone: boolean;
    email: boolean;
    acces: boolean;
    reservation: boolean;
    adresse: boolean;
  };
  encadre: { actif: boolean; titre: string; texte: string; lien: boolean; zone: boolean };
};

export type Navigation = {
  logoActif: boolean;
  logoImage: number | null;
  menu: LienNav[];
  telephoneActif: boolean;
  telephone: string;
  accesActif: boolean;
  accesLibelle: string;
  accesLien: string;
};
