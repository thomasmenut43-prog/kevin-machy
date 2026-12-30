import 'server-only';
import { ligne, poserReglage, jsonDeLaBase } from './bdd';
import { chiffrer, dechiffrer } from './secret';

/**
 * Les services extérieurs branchés au site.
 *
 * Trois pour l'instant, et un seul utilisable : les avis Google. Stripe et
 * SumUp encaissent des paiements — ils n'ont rien à faire ici tant que la
 * boutique n'existe pas, et ils sont donc présents mais fermés, comme l'onglet
 * Boutique du menu.
 *
 * Les deux ne peuvent pas cohabiter : deux systèmes d'encaissement sur un même
 * site, c'est une commande payée deux fois ou perdue entre les deux.
 */

const CLE = 'integrations';

export type Paiement = 'stripe' | 'sumup' | null;

type Enregistre = {
  google?: { placeId: string; cle: string | null; connecteLe: string } | null;
  paiement?: Paiement;
};

/** Ce que l'écran a le droit de voir : jamais la clef, seulement son existence. */
export type IntegrationsAffichables = {
  google: {
    connecte: boolean;
    placeId: string;
    connecteLe: string | null;
    /** Les lectures faites ce mois-ci, et la limite que le site s'impose. */
    appels: number;
    plafond: number;
  };
  paiement: Paiement;
  /** La boutique n'existe pas encore : les encaissements restent fermés. */
  boutiqueActive: boolean;
};

async function lire(): Promise<Enregistre> {
  const l = await ligne<{ valeur: Enregistre }>('SELECT valeur FROM reglages WHERE cle = ?', [CLE]);
  return jsonDeLaBase(l?.valeur) ?? {};
}

async function ecrire(valeur: Enregistre) {
  await poserReglage(CLE, valeur);
}

export async function lireIntegrations(): Promise<IntegrationsAffichables> {
  // Chargé ici et non en tête : `avis-google` lit la clef dans ce module, et les
  // deux se tiendraient l'un l'autre.
  const { appelsDuMois, PLAFOND_MENSUEL } = await import('./avis-google');
  const [v, acces, appels] = await Promise.all([lire(), clefGoogle(), appelsDuMois()]);
  return {
    google: {
      // Une clef présente mais illisible — la clé de chiffrement du serveur a
      // changé — compte pour absente : il faut la ressaisir, autant le montrer.
      connecte: acces !== null,
      placeId: v.google?.placeId ?? '',
      connecteLe: v.google?.connecteLe ?? null,
      appels,
      plafond: PLAFOND_MENSUEL,
    },
    paiement: v.paiement ?? null,
    boutiqueActive: false,
  };
}

/** Ce que l'écran dit après un essai : ce que Google a répondu, ou pourquoi non. */
export type EssaiGoogle = { succes?: string; erreur?: string; detail?: string };

/**
 * Branche les avis Google, **après avoir vérifié que Google répond**.
 *
 * Une clef fautive ne se remarquerait pas autrement : le site garde ses avis
 * saisis, rien n'a l'air cassé, et Kevin attendrait des avis qui ne viendront
 * jamais. Rien n'est enregistré tant que l'essai échoue.
 *
 * La clef d'API est chiffrée avant d'entrer en base, comme le mot de passe
 * d'envoi : une sauvegarde qui fuite ne doit pas donner l'accès au compte
 * Google de Kevin. Elle ne ressort jamais vers l'écran.
 */
export async function connecterGoogle(placeId: string, cle: string): Promise<EssaiGoogle> {
  const identifiant = placeId.trim().slice(0, 300);
  const secret = cle.trim();

  if (!identifiant) return { erreur: 'L’identifiant de la fiche Google est obligatoire.' };
  if (!secret) return { erreur: 'La clef d’API est obligatoire.' };

  const essai = await essayer(identifiant, secret);
  if (essai.erreur) return essai;

  const v = await lire();
  await ecrire({
    ...v,
    google: { placeId: identifiant, cle: chiffrer(secret), connecteLe: new Date().toISOString() },
  });
  return essai;
}

/** Redemande la fiche à Google, avec la clef déjà enregistrée. */
export async function verifierGoogle(): Promise<EssaiGoogle> {
  const acces = await clefGoogle();
  if (!acces) return { erreur: 'La fiche Google n’est pas connectée.' };
  return essayer(acces.placeId, acces.cle);
}

async function essayer(placeId: string, cle: string): Promise<EssaiGoogle> {
  const { lireFicheGoogle } = await import('./avis-google');
  const lecture = await lireFicheGoogle(placeId, cle);
  if ('erreur' in lecture) return lecture;

  // Le nom de la fiche d'abord : c'est lui qui dit si l'identifiant est le bon.
  // Un identifiant valide peut très bien désigner la boulangerie d'à côté.
  const { nom, note, total, avis } = lecture.fiche;
  const combien = `${total} avis${note !== null ? `, ${note.toLocaleString('fr-FR')} sur 5` : ''}`;
  return {
    succes: avis.length
      ? `Google répond : « ${nom} », ${combien}. Le site en affiche ${avis.length}.`
      : `Google répond : « ${nom} », ${combien}, mais n’en transmet aucun. Le site garde les avis saisis à la main.`,
  };
}

export async function deconnecterGoogle() {
  const v = await lire();
  await ecrire({ ...v, google: null });
}

/** La clef en clair, pour le serveur seul. `null` si elle manque ou ne se déchiffre plus. */
export async function clefGoogle() {
  const v = await lire();
  const cle = dechiffrer(v.google?.cle);
  return v.google && cle ? { placeId: v.google.placeId, cle } : null;
}

/**
 * Le site doit-il demander les avis à Google ?
 *
 * Lu quand la page se construit, pas à chaque visite : sans fiche branchée, le
 * navigateur n'a aucune raison d'aller frapper au guichet. Brancher ou
 * débrancher la fiche rafraîchit toutes les pages.
 */
export async function avisGoogleActifs(): Promise<boolean> {
  // La vitrine figée n'a pas de guichet à elle.
  if (process.env.EXPORT_STATIQUE === '1') return false;
  return (await clefGoogle().catch(() => null)) !== null;
}

/**
 * Choisit l'encaisseur. L'un chasse l'autre, par construction : le champ ne
 * peut contenir qu'une valeur, donc les deux ne peuvent pas être actifs.
 */
export async function choisirPaiement(paiement: Paiement) {
  const v = await lire();
  await ecrire({ ...v, paiement });
}
