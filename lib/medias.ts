import 'server-only';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { coffre } from './coffre';
import { ecrire, estDoublon, ligne, requete, transaction, jsonDeLaBase } from './bdd';
import { COTES_AVATAR, LARGEURS, OCTETS_MAX } from './largeurs-medias';
import type { Dossier, Media, Taille } from './modeles';

export type { Dossier, Media, Taille } from './modeles';
export { urlMedia } from './modeles';

/**
 * La médiathèque.
 *
 * Les fichiers vivent hors de `public/` et sont servis par une route dédiée.
 * Deux raisons : `public/` est figé à la construction, et une image envoyée
 * après coup n'y serait pas servie de façon fiable ; et les fichiers
 * appartiennent au serveur et à ses sauvegardes, pas au dépôt.
 *
 * Chaque envoi produit quatre largeurs en WebP, comme le fait déjà le script
 * d'encodage du site. Le navigateur choisit celle qu'il lui faut.
 *
 * **L'encodage a lieu dans le navigateur**, pas ici — voir
 * `lib/encoder-images.ts` pour la raison. Ce module ne reçoit donc que des
 * octets déjà en WebP : il les vérifie, les écrit, et tient la fiche du média.
 */

// Les formats vivent à part : le navigateur encode, et il ne peut pas lire un
// module `server-only`. Les deux côtés doivent pourtant s'accorder au pixel.
export { LARGEURS, COTES_AVATAR, TYPES } from './largeurs-medias';

/**
 * Les octets reçus sont-ils vraiment du WebP ?
 *
 * Le serveur ne décode plus les images, donc il ne peut plus constater de
 * lui-même qu'un fichier est bien ce qu'il prétend. Cette vérification lui
 * rend l'essentiel : un WebP commence par `RIFF`, puis quatre octets de
 * longueur, puis `WEBP`. Rien d'autre ne passe, même envoyé par un compte
 * légitime dont le navigateur aurait été détourné.
 */
function estWebp(octets: Buffer) {
  return (
    octets.length > 12 &&
    octets.toString('ascii', 0, 4) === 'RIFF' &&
    octets.toString('ascii', 8, 12) === 'WEBP'
  );
}

type LigneMedia = Omit<Media, 'aRemplacer' | 'dossierId'> & {
  a_remplacer: number | boolean;
  dossier_id: number | null;
};

const versMedia = (l: LigneMedia): Media => ({
  id: l.id,
  fichier: l.fichier,
  alt: l.alt,
  legende: l.legende,
  largeur: l.largeur,
  hauteur: l.hauteur,
  tailles: jsonDeLaBase(l.tailles) ?? [],
  aRemplacer: Boolean(l.a_remplacer),
  dossierId: l.dossier_id,
});

const CHAMPS = 'id, fichier, alt, legende, largeur, hauteur, tailles, a_remplacer, dossier_id';

export async function listerMedias(limite = 200) {
  const lignes = await requete<LigneMedia>(
    `SELECT ${CHAMPS} FROM medias ORDER BY cree_le DESC LIMIT ${Math.trunc(limite) || 200}`,
  );
  return lignes.map(versMedia);
}

export async function mediaParId(id: number) {
  const l = await ligne<LigneMedia>(`SELECT ${CHAMPS} FROM medias WHERE id = ?`, [id]);
  return l ? versMedia(l) : null;
}

/** Charge plusieurs médias d'un coup, pour ne pas interroger la base par image. */
export async function mediasParIds(ids: number[]) {
  const utiles = [...new Set(ids.filter((n) => Number.isInteger(n) && n > 0))];
  if (!utiles.length) return new Map<number, Media>();

  const marqueurs = utiles.map(() => '?').join(', ');
  const lignes = await requete<LigneMedia>(
    `SELECT ${CHAMPS} FROM medias WHERE id IN (${marqueurs})`,
    utiles,
  );
  return new Map(lignes.map((l) => [l.id, versMedia(l)]));
}

export type ResultatEnvoi = { ok: true; media: Media } | { ok: false; message: string };

/** Une image déjà encodée par le navigateur, telle qu'elle arrive ici. */
export type ImageRecue = {
  largeur: number;
  hauteur: number;
  /** Poids du fichier d'origine, avant réencodage. */
  octets: number;
  principal: Blob;
  variantes: { largeur: number; blob: Blob }[];
};

export async function enregistrerMedia(
  recue: ImageRecue,
  alt: string,
  options?: { aRemplacer?: boolean },
): Promise<ResultatEnvoi> {
  if (!alt.trim()) {
    return { ok: false, message: 'Le texte alternatif est obligatoire.' };
  }
  if (!Number.isInteger(recue.largeur) || !Number.isInteger(recue.hauteur)) {
    return { ok: false, message: 'Ce fichier n’est pas une image lisible.' };
  }
  if (recue.largeur < 1 || recue.hauteur < 1) {
    return { ok: false, message: 'Ce fichier n’est pas une image lisible.' };
  }
  // Le plafond porte sur ce qui arrive, pas sur le fichier d'origine : depuis
  // que le navigateur réduit les photos, un JPEG de quarante mégaoctets sorti
  // d'un boîtier arrive à quelques mégaoctets. Le refuser sur son poids de
  // départ bloquait justement les photos d'un photographe.
  if (recue.principal.size > OCTETS_MAX) {
    return { ok: false, message: 'Image trop lourde, même réduite. Vingt-cinq mégaoctets au maximum.' };
  }

  const fichiers = await ecrireFichiers(recue);
  if (!fichiers.ok) return fichiers;
  const { nomPrincipal, tailles } = fichiers;

  const { insertId } = await ecrire(
    `INSERT INTO medias (fichier, alt, type_mime, largeur, hauteur, octets, tailles, a_remplacer)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      nomPrincipal,
      alt.trim().slice(0, 500),
      'image/webp',
      recue.largeur,
      recue.hauteur,
      recue.octets,
      JSON.stringify(tailles),
      options?.aRemplacer ? 1 : 0,
    ],
  );

  const cree = await ligne<LigneMedia>(`SELECT ${CHAMPS} FROM medias WHERE id = ?`, [insertId]);
  if (!cree) return { ok: false, message: 'L’enregistrement a échoué.' };
  return { ok: true, media: versMedia(cree) };
}

/**
 * Remplacer la photo d'un média, sans changer de média.
 *
 * Les pages désignent une image par son numéro. Remplacer les fichiers sous le
 * même numéro change donc la photo partout où elle sert, d'un coup, sans
 * rouvrir une seule page dans l'éditeur. C'est le geste attendu pour les
 * images d'attente, posées en marque-place et marquées « à remplacer ». Kevin
 * l'a demandé au clic droit le 30 novembre 2026.
 *
 * Les nouveaux fichiers portent un nouveau nom. Les anciens sont servis avec
 * un cache « immutable » d'un an : sous le même nom, un navigateur qui les a
 * déjà vus continuerait d'afficher l'ancienne photo. La description et le
 * dossier restent ; le point de cadrage aussi, il appartient à l'emplacement.
 */
export async function remplacerMedia(id: number, recue: ImageRecue): Promise<ResultatEnvoi> {
  const ancien = await mediaParId(id);
  if (!ancien) return { ok: false, message: 'Cette image n’existe plus.' };

  if (!Number.isInteger(recue.largeur) || !Number.isInteger(recue.hauteur)) {
    return { ok: false, message: 'Ce fichier n’est pas une image lisible.' };
  }
  if (recue.largeur < 1 || recue.hauteur < 1) {
    return { ok: false, message: 'Ce fichier n’est pas une image lisible.' };
  }
  if (recue.principal.size > OCTETS_MAX) {
    return { ok: false, message: 'Image trop lourde, même réduite. Vingt-cinq mégaoctets au maximum.' };
  }

  const fichiers = await ecrireFichiers(recue);
  if (!fichiers.ok) return fichiers;

  await requete(
    `UPDATE medias
        SET fichier = ?, type_mime = ?, largeur = ?, hauteur = ?, octets = ?, tailles = ?,
            a_remplacer = 0
      WHERE id = ?`,
    [
      fichiers.nomPrincipal,
      'image/webp',
      recue.largeur,
      recue.hauteur,
      recue.octets,
      JSON.stringify(fichiers.tailles),
      id,
    ],
  );

  /*
   * Les anciens fichiers restent sur le serveur.
   *
   * Une page déjà ouverte, ou gardée en cache jusqu'à un jour, désigne encore
   * leurs noms : les effacer tout de suite casserait l'image chez ce visiteur
   * dès qu'il fait défiler la page (relevé par la relecture automatique).
   * Quelques centaines de kilo-octets orphelins sont un moindre mal. Et pour
   * une image d'attente, les « anciens fichiers » sont les photos d'origine du
   * site (`/img/…`) : on n'a pas à y toucher.
   */

  const remplace = await mediaParId(id);
  return remplace ? { ok: true, media: remplace } : { ok: false, message: 'Le remplacement a échoué.' };
}

/** Vérifie et écrit les fichiers d'une image reçue, sous un nom tiré au hasard. */
async function ecrireFichiers(
  recue: ImageRecue,
): Promise<{ ok: true; nomPrincipal: string; tailles: Taille[] } | { ok: false; message: string }> {
  const illisible = { ok: false as const, message: 'Ce fichier n’est pas une image lisible.' };

  const principal = Buffer.from(await recue.principal.arrayBuffer());
  if (!estWebp(principal)) return illisible;

  // La largeur sert à composer un nom de fichier : elle ne peut être que l'une
  // de celles qu'on produit. Sans ce contrôle, une valeur choisie par
  // l'appelant écrirait où bon lui semble.
  const variantes: { largeur: number; octets: Buffer }[] = [];
  for (const v of recue.variantes) {
    if (!LARGEURS.includes(v.largeur as (typeof LARGEURS)[number])) return illisible;
    const octets = Buffer.from(await v.blob.arrayBuffer());
    if (!estWebp(octets)) return illisible;
    variantes.push({ largeur: v.largeur, octets });
  }

  const rangement = await coffre();

  // Nom tiré au hasard : le nom d'origine peut contenir n'importe quoi, y
  // compris des séquences qui feraient sortir du dossier.
  const base = randomBytes(12).toString('hex');
  const nomPrincipal = `${base}.webp`;

  await rangement.ecrire(nomPrincipal, principal);

  const tailles: Taille[] = [];
  for (const { largeur, octets } of variantes) {
    const nom = `${base}-${largeur}.webp`;
    await rangement.ecrire(nom, octets);
    tailles.push({ largeur, fichier: nom });
  }

  return { ok: true, nomPrincipal, tailles };
}

export type ResultatAvatar = { ok: true; nom: string } | { ok: false; message: string };

/**
 * La photo de profil d'un compte.
 *
 * Elle n'entre pas dans la médiathèque : celle-ci tient les photographies du
 * site, et une tête dans une galerie de mariages n'a pas de sens. Elle vit
 * dans le même dossier et passe par la même route — deux carrés, 256 et 128 —
 * mais n'est référencée que par la ligne du compte.
 */
export async function enregistrerAvatar(
  carres: { largeur: number; blob: Blob }[],
): Promise<ResultatAvatar> {
  const illisible = { ok: false as const, message: 'Ce fichier n’est pas une image lisible.' };

  // Les deux tailles sont attendues, ni plus ni moins : une photo de profil
  // sans sa vignette s'afficherait à trous selon l'écran.
  if (carres.length !== COTES_AVATAR.length) return illisible;

  const prets: { cote: number; octets: Buffer }[] = [];
  for (const cote of COTES_AVATAR) {
    const carre = carres.find((c) => c.largeur === cote);
    if (!carre) return illisible;
    const octets = Buffer.from(await carre.blob.arrayBuffer());
    if (!estWebp(octets)) return illisible;
    if (octets.length > OCTETS_MAX) {
      return { ok: false, message: 'Fichier trop lourd. Vingt-cinq mégaoctets au maximum.' };
    }
    prets.push({ cote, octets });
  }

  const rangement = await coffre();

  // Même longueur de nom que la médiathèque : la route qui sert les fichiers
  // n'accepte que cette forme, et une photo de profil doit y passer aussi.
  const base = randomBytes(12).toString('hex');
  for (const { cote, octets } of prets) {
    await rangement.ecrire(`${base}-${cote}.webp`, octets);
  }

  return { ok: true, nom: base };
}

/** Efface les fichiers d'une photo de profil remplacée ou retirée. */
export async function effacerAvatar(avatar: string | null) {
  if (!avatar || !/^[a-f0-9]{24}$/.test(avatar)) return;
  const rangement = await coffre();
  for (const cote of COTES_AVATAR) {
    await rangement.effacer(`${avatar}-${cote}.webp`);
  }
}

export async function majMedia(id: number, d: { alt: string; legende: string }) {
  await requete('UPDATE medias SET alt = ?, legende = NULLIF(?, ?) WHERE id = ?', [
    d.alt.trim().slice(0, 500),
    d.legende.trim().slice(0, 500),
    '',
    id,
  ]);
}

/**
 * Les pages qui se servent d'un média.
 *
 * Supprimer une image utilisée laisserait un trou dans une page en ligne, et
 * personne ne s'en apercevrait avant longtemps. On regarde donc avant.
 *
 * Le parcours se fait en mémoire plutôt qu'en SQL : un identifiant d'image peut
 * se trouver à n'importe quelle profondeur d'une section, et une requête JSONB
 * capable de le suivre partout serait bien plus difficile à relire que ces
 * quinze lignes.
 */
/**
 * Les champs qui désignent une image par son numéro.
 *
 * Seul `image` était reconnu. Or une section a aussi son « Image pour
 * téléphone » (`imageEtroite`), et le menu du site son logo (`logoImage`) :
 * une photo qui ne servait qu'à l'un d'eux passait pour inutilisée, et la
 * médiathèque acceptait de la supprimer, laissant un trou dans une page en
 * ligne. Relevé le 30 novembre 2026, avant de faire le ménage dans les
 * doublons.
 */
const CHAMP_IMAGE = /^image$|^image[A-Z]\w*$|Image$/;

export type Usage = {
  /** La page (0 pour un réglage). */
  id: number;
  titre: string;
  chemin: string;
  /** Un réglage (le logo du menu) : l'image est sur toutes les pages. */
  partout: boolean;
  /** Présente seulement dans un brouillon, pas dans la version en ligne. */
  brouillon: boolean;
};

/**
 * Où sert chaque image, pour toutes les images d'un coup.
 *
 * Une seule lecture des pages et des réglages, au lieu d'une par image :
 * c'est ce qui permet à la vue en liste de la médiathèque d'afficher, pour
 * cent images, où chacune apparaît. Thomas voulait savoir, le 30 novembre
 * 2026, si supprimer les cadres vides « à remplacer » toucherait le site.
 * La réponse est désormais sous ses yeux.
 */
export async function usagesParMedia(): Promise<Map<number, Usage[]>> {
  const [pages, reglages] = await Promise.all([
    requete<{
      id: number;
      titre: string;
      chemin: string;
      statut: string;
      sections: unknown;
      brouillon: unknown;
    }>('SELECT id, titre, chemin, statut, sections, brouillon FROM pages'),
    requete<{ cle: string; valeur: unknown }>('SELECT cle, valeur FROM reglages'),
  ]);

  // MariaDB rend une colonne JSON en texte : sans la relire, le parcours ne
  // voyait qu'une chaîne et ne trouvait jamais rien. Une valeur illisible
  // compte comme vide plutôt que de bloquer la vérification.
  const lu = (valeur: unknown) => {
    try {
      return jsonDeLaBase(valeur);
    } catch {
      return null;
    }
  };

  /** Les numéros d'image désignés quelque part dans une valeur. */
  const numeros = (valeur: unknown, trouves = new Set<number>()): Set<number> => {
    if (Array.isArray(valeur)) {
      for (const v of valeur) numeros(v, trouves);
    } else if (valeur && typeof valeur === 'object') {
      for (const [cle, v] of Object.entries(valeur)) {
        if (CHAMP_IMAGE.test(cle) && typeof v === 'number') trouves.add(v);
        else numeros(v, trouves);
      }
    }
    return trouves;
  };

  const index = new Map<number, Usage[]>();
  const noter = (mediaId: number, usage: Usage) => {
    const liste = index.get(mediaId) ?? [];
    liste.push(usage);
    index.set(mediaId, liste);
  };

  for (const p of pages) {
    // Une page non publiée (une copie en préparation, par exemple) n'est pas
    // servie aux visiteurs : ce qu'elle contient ne compte qu'en brouillon.
    const publiee = p.statut === 'publie';
    const enLigne = publiee ? numeros(lu(p.sections)) : new Set<number>();
    const enBrouillon = numeros(lu(p.brouillon), publiee ? new Set<number>() : numeros(lu(p.sections)));
    for (const id of new Set([...enLigne, ...enBrouillon])) {
      noter(id, {
        id: p.id,
        titre: p.titre,
        chemin: p.chemin,
        partout: false,
        brouillon: !enLigne.has(id),
      });
    }
  }
  // Le logo du menu, et tout réglage qui désignerait une image.
  for (const r of reglages) {
    for (const id of numeros(lu(r.valeur))) {
      noter(id, { id: 0, titre: `les réglages (${r.cle})`, chemin: '', partout: true, brouillon: false });
    }
  }
  return index;
}

export async function utilisationsMedia(id: number) {
  return (await usagesParMedia()).get(id) ?? [];
}

/** Supprime le média, ses largeurs dérivées et ses fichiers. */
export async function supprimerMedia(id: number) {
  const media = await mediaParId(id);
  if (!media) return;

  // La base d'abord : si l'effacement des fichiers échoue, il restera des
  // octets orphelins, ce qui est sans conséquence. L'inverse laisserait une
  // ligne pointant vers le vide, que les pages afficheraient comme une image
  // cassée.
  await requete('DELETE FROM medias WHERE id = ?', [id]);

  const rangement = await coffre();
  for (const nom of [media.fichier, ...media.tailles.map((t) => t.fichier)]) {
    await rangement.effacer(nom);
  }
}


// ————————————————————————— Dossiers —————————————————————————

/**
 * Les dossiers de la médiathèque.
 *
 * Un seul niveau : ranger des photographies par chantier n'appelle pas une
 * arborescence, et une arborescence appellerait un explorateur de fichiers.
 * Le compte d'images voyage avec le dossier — c'est ce qui permet d'afficher
 * « Mariages (34) » sans une requête par dossier.
 */
export async function listerDossiers(): Promise<Dossier[]> {
  const lignes = await requete<{ id: number; nom: string; images: number; parent_id: number | null }>(
    `SELECT d.id, d.nom, d.parent_id, count(m.id) AS images
       FROM dossiers_medias d
       LEFT JOIN medias m ON m.dossier_id = d.id
      GROUP BY d.id, d.nom, d.parent_id
      ORDER BY d.nom`,
  );
  return lignes.map((l) => ({ id: l.id, nom: l.nom, images: l.images, parentId: l.parent_id }));
}

export async function creerDossier(
  nom: string,
  parentId: number | null = null,
): Promise<{ id?: number; erreur?: string }> {
  const propre = nom.trim().slice(0, 60);
  if (!propre) return { erreur: 'Donnez un nom au dossier.' };

  try {
    // L'identifiant revient avec la création : l'écran ouvre aussitôt le champ
    // de renommage sur le dossier tout neuf, et il faut savoir lequel.
    const { insertId } = await ecrire(
      'INSERT INTO dossiers_medias (nom, parent_id) VALUES (?, ?)',
      [propre, parentId],
    );
    return { id: insertId };
  } catch (erreur) {
    // Deux dossiers du même nom seraient impossibles à distinguer.
    if (estDoublon(erreur)) {
      return { erreur: 'Un dossier porte déjà ce nom.' };
    }
    throw erreur;
  }
}

/**
 * Crée un dossier sans nom choisi, et rend son identifiant.
 *
 * Le nom d'attente se décide ici, au plus près de la base : calculé dans
 * l'écran, deux clics rapprochés viseraient le même et le second échouerait
 * sur une erreur que personne n'a demandée. La seule erreur possible de
 * `creerDossier` sur un nom non vide est la collision : on passe au suivant.
 */
export async function creerDossierNomLibre(parentId: number | null = null) {
  for (let n = 1; n <= 50; n++) {
    const resultat = await creerDossier(n === 1 ? 'Nouveau dossier' : `Nouveau dossier ${n}`, parentId);
    if (!resultat.erreur) return resultat;
  }
  return { erreur: 'Trop de dossiers sans nom. Renommez-en un avant d’en créer un autre.' };
}

export async function renommerDossier(id: number, nom: string) {
  const propre = nom.trim().slice(0, 60);
  if (!propre) return { erreur: 'Donnez un nom au dossier.' };

  try {
    await requete('UPDATE dossiers_medias SET nom = ? WHERE id = ?', [propre, id]);
    return {};
  } catch (erreur) {
    if (estDoublon(erreur)) {
      return { erreur: 'Un dossier porte déjà ce nom.' };
    }
    throw erreur;
  }
}

/** Le dossier disparaît, ses images non : elles retournent au fonds commun. */
/**
 * Supprime un dossier, et libère ce qu'il contenait.
 *
 * PostgreSQL détachait tout seul : ses clés étrangères remettaient à `NULL` les
 * sous-dossiers et les images. MySQL refuse cette règle sur `parent_id`, dont
 * dépend la colonne qui tient l'unicité des noms — le détachement se fait donc
 * ici, en trois temps et dans une transaction : les sous-dossiers remontent à
 * la racine, les images retournent aux non rangées, puis le dossier part.
 */
export async function supprimerDossier(id: number) {
  await transaction(async (_q, e) => {
    await e('UPDATE dossiers_medias SET parent_id = NULL WHERE parent_id = ?', [id]);
    await e('UPDATE medias SET dossier_id = NULL WHERE dossier_id = ?', [id]);
    await e('DELETE FROM dossiers_medias WHERE id = ?', [id]);
  });
}

export async function rangerMedia(id: number, dossierId: number | null) {
  await requete('UPDATE medias SET dossier_id = ? WHERE id = ?', [dossierId, id]);
}


/**
 * Déplace un dossier dans un autre.
 *
 * Le garde-fou compte : sans lui, glisser un dossier dans son propre
 * sous-dossier détacherait la branche entière de l'arbre — elle existerait
 * encore en base, mais plus aucun chemin n'y mènerait.
 */
export async function deplacerDossier(id: number, parentId: number | null) {
  if (id === parentId) return { erreur: 'Un dossier ne peut pas se contenir lui-même.' };

  if (parentId) {
    const tous = await requete<{ id: number; parent_id: number | null }>(
      'SELECT id, parent_id FROM dossiers_medias',
    );
    const parents = new Map(tous.map((d) => [d.id, d.parent_id]));
    for (let n: number | null = parentId; n; n = parents.get(n) ?? null) {
      if (n === id) return { erreur: 'Ce dossier est déjà à l’intérieur de celui-là.' };
    }
  }

  await requete('UPDATE dossiers_medias SET parent_id = ? WHERE id = ?', [parentId, id]);
  return {};
}

/**
 * Duplique un dossier, ses sous-dossiers et ses photographies.
 *
 * Une copie véritable : les fichiers sont réécrits sur le disque, et les
 * images obtenues sont indépendantes. C'est ce que fait un explorateur de
 * fichiers — et c'est pourquoi l'écran prévient du nombre d'images avant de
 * lancer l'opération : deux cents photographies dupliquées, ce sont deux cents
 * fichiers de plus à sauvegarder.
 */
export async function dupliquerDossier(id: number, parentId?: number | null): Promise<number> {
  const source = await ligne<{ nom: string; parent_id: number | null }>(
    'SELECT nom, parent_id FROM dossiers_medias WHERE id = ?',
    [id],
  );
  if (!source) return 0;

  const cible = parentId === undefined ? source.parent_id : parentId;
  const nom = parentId === undefined ? `${source.nom} (copie)`.slice(0, 60) : source.nom;

  const copie = await ecrire('INSERT INTO dossiers_medias (nom, parent_id) VALUES (?, ?)', [
    nom,
    cible,
  ]);
  if (!copie.insertId) return 0;

  const images = await requete<LigneMedia>(`SELECT ${CHAMPS} FROM medias WHERE dossier_id = ?`, [id]);
  let copiees = 0;
  const rangement = await coffre();

  for (const l of images) {
    const media = versMedia(l);
    const base = randomBytes(12).toString('hex');

    // Le fichier principal, puis chaque largeur : les noms changent, les
    // octets non.
    const principal = `${base}${path.extname(media.fichier)}`;
    await rangement.copier(media.fichier, principal);

    const tailles: Taille[] = [];
    for (const t of media.tailles) {
      const nomTaille = `${base}-${t.largeur}${path.extname(t.fichier)}`;
      await rangement.copier(t.fichier, nomTaille);
      tailles.push({ largeur: t.largeur, fichier: nomTaille });
    }

    await requete(
      `INSERT INTO medias (fichier, alt, legende, largeur, hauteur, tailles, a_remplacer,
                           dossier_id, type_mime, octets)
       SELECT ?, alt, legende, largeur, hauteur, ?, a_remplacer, ?, type_mime, octets
         FROM medias WHERE id = ?`,
      [principal, JSON.stringify(tailles), copie.insertId, media.id],
    );
    copiees++;
  }

  // Les sous-dossiers suivent, avec leur contenu.
  const enfants = await requete<{ id: number }>(
    'SELECT id FROM dossiers_medias WHERE parent_id = ?',
    [id],
  );
  for (const enfant of enfants) copiees += await dupliquerDossier(enfant.id, copie.insertId);

  return copiees;
}

/** Le nombre d'images d'un dossier et de tout ce qu'il contient. */
export async function compterRecursif(id: number) {
  const l = await ligne<{ n: number }>(
    `WITH RECURSIVE branche AS (
       SELECT id FROM dossiers_medias WHERE id = ?
       UNION ALL
       SELECT d.id FROM dossiers_medias d JOIN branche b ON d.parent_id = b.id
     )
     SELECT count(m.id) AS n FROM medias m WHERE m.dossier_id IN (SELECT id FROM branche)`,
    [id],
  );
  return l?.n ?? 0;
}
