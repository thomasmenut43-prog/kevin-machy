import 'server-only';
import { ecrire, jsonDeLaBase, ligne } from './bdd';
import { clefGoogle } from './integrations';
import type { AvisGoogle, FicheGoogle } from './modeles';

/**
 * Les avis de la fiche Google, lus au moment de les montrer.
 *
 * **Rien de ce que Google envoie n'est enregistré, et ce n'est pas un oubli.**
 * Ses conditions l'interdisent mot pour mot — « copy and save […] user
 * reviews » figure dans les exemples de ce qu'il ne faut pas faire, et la seule
 * chose qu'on ait le droit de garder d'une fiche est son identifiant. Ni la
 * base, ni le cache des pages ne doivent donc contenir un avis.
 *
 *   https://cloud.google.com/terms/maps-platform/eea              § 3.3.2
 *   https://cloud.google.com/terms/maps-platform/eea/maps-service-terms  § 15
 *
 * C'est ce qui explique toute la forme de ce module : la page est servie figée,
 * sans les avis, et c'est le navigateur qui les demande à `/api/avis/` quand le
 * visiteur approche de la section. Mettre `revalidate` ou `unstable_cache`
 * autour de ceci ferait gagner quelques millisecondes et perdre la clef.
 *
 * Google n'en transmet que cinq, dans son ordre à lui. Il n'y a ni page
 * suivante, ni tri par date : c'est une limite de son API, pas la nôtre.
 */

const ADRESSE = 'https://places.googleapis.com/v1/places/';

/** Ce qu'on demande, et rien de plus : la liste décide du tarif de l'appel. */
const CHAMPS = 'displayName,rating,userRatingCount,reviews,googleMapsUri,googleMapsLinks.reviewsUri';

/**
 * Combien de lectures par mois, au plus.
 *
 * Google en offre mille par mois pour ce type d'appel (relevé en décembre
 * 2026), puis facture chacune. Le guichet étant public, n'importe qui pourrait
 * faire tourner le compteur : on s'arrête donc avant le seuil. La marge couvre
 * le décalage entre le mois de Google et le nôtre, qui ne changent pas à la
 * même heure.
 *
 * Le plafond atteint, le site montre les avis saisis à la main jusqu'au mois
 * suivant. Personne ne voit d'erreur, et Kevin ne reçoit pas de facture.
 */
export const PLAFOND_MENSUEL = 900;

const CLE_COMPTEUR = 'avis-google-appels';
const moisCourant = () => new Date().toISOString().slice(0, 7);

/** Les lectures déjà faites ce mois-ci. */
export async function appelsDuMois(): Promise<number> {
  const l = await ligne<{ valeur: { mois: string; appels: number } }>(
    'SELECT valeur FROM reglages WHERE cle = ?',
    [CLE_COMPTEUR],
  );
  const v = jsonDeLaBase(l?.valeur);
  return v?.mois === moisCourant() ? Number(v.appels) || 0 : 0;
}

/**
 * Compte une lecture **avant** de la faire, et dit si elle est permise.
 *
 * L'ordre compte : compter après coup laisserait passer toutes les demandes
 * arrivées pendant que la première attend Google. L'addition se fait en base,
 * d'un seul geste, pour que deux demandes simultanées ne comptent pas pour une.
 */
async function reserverUnAppel(): Promise<boolean> {
  const mois = moisCourant();
  const neuf = JSON.stringify({ mois, appels: 1 });
  await ecrire(
    `INSERT INTO reglages (cle, valeur) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE valeur = IF(
       JSON_UNQUOTE(JSON_EXTRACT(valeur, '$.mois')) = ?,
       JSON_SET(valeur, '$.appels', CAST(JSON_EXTRACT(valeur, '$.appels') AS UNSIGNED) + 1),
       ?
     ), modifie_le = CURRENT_TIMESTAMP(3)`,
    [CLE_COMPTEUR, neuf, mois, neuf],
  );
  return (await appelsDuMois()) <= PLAFOND_MENSUEL;
}

// ————————————————————————————— La lecture —————————————————————————————

/** La réponse de Google, réduite à ce qu'on en lit. Tout y est facultatif. */
type Reponse = {
  displayName?: { text?: string };
  rating?: number;
  userRatingCount?: number;
  googleMapsUri?: string;
  googleMapsLinks?: { reviewsUri?: string };
  reviews?: {
    rating?: number;
    text?: { text?: string; languageCode?: string };
    originalText?: { text?: string; languageCode?: string };
    authorAttribution?: { displayName?: string; uri?: string; photoUri?: string };
    publishTime?: string;
    visitDate?: { year?: number; month?: number };
    googleMapsUri?: string;
  }[];
};

export type Lecture = { fiche: FicheGoogle } | { erreur: string; detail?: string };

/**
 * Lit la fiche chez Google.
 *
 * Un refus revient en français, avec le texte d'origine à côté : le premier dit
 * à Kevin quoi corriger, le second sert à qui répare.
 */
export async function lireFicheGoogle(placeId: string, cle: string): Promise<Lecture> {
  let permis: boolean;
  try {
    permis = await reserverUnAppel();
  } catch {
    // Sans compteur, on ne sait plus où on en est du plafond : on s'abstient.
    return { erreur: 'La base de données ne répond pas. Réessayez dans un instant.' };
  }
  if (!permis) {
    return {
      erreur: `Le plafond de ${PLAFOND_MENSUEL} lectures par mois est atteint. Les avis Google reviennent le mois prochain.`,
    };
  }

  let reponse: Response;
  let corps: Reponse & { error?: ErreurGoogle };
  try {
    reponse = await fetch(`${ADRESSE}${encodeURIComponent(placeId)}?languageCode=fr&regionCode=FR`, {
      headers: { 'X-Goog-Api-Key': cle, 'X-Goog-FieldMask': CHAMPS },
      cache: 'no-store',
      signal: AbortSignal.timeout(6000),
    });
    corps = await reponse.json();
  } catch (erreur) {
    return { erreur: 'Google n’a pas répondu. Réessayez dans un instant.', detail: String(erreur) };
  }

  if (!reponse.ok) return enFrancais(corps.error, reponse.status);

  const avis = await Promise.all((corps.reviews ?? []).map(enAvis));
  return {
    fiche: {
      nom: corps.displayName?.text ?? '',
      note: typeof corps.rating === 'number' ? corps.rating : null,
      total: corps.userRatingCount ?? 0,
      lien: adresseSure(corps.googleMapsLinks?.reviewsUri) ?? adresseSure(corps.googleMapsUri),
      avis,
    },
  };
}

async function enAvis(r: NonNullable<Reponse['reviews']>[number]): Promise<AvisGoogle> {
  // Le texte d'origine, pas sa traduction : ce sont les mots du client. Google
  // traduit `text` de lui-même quand l'avis n'est pas en français.
  const texte = r.originalText?.text ? r.originalText : r.text;
  const { year, month } = r.visitDate ?? {};

  return {
    auteur: r.authorAttribution?.displayName ?? '',
    profil: adresseSure(r.authorAttribution?.uri),
    photo: await portrait(r.authorAttribution?.photoUri),
    note: Math.max(0, Math.min(5, Math.round(r.rating ?? 0))),
    texte: texte?.text ?? '',
    langue: texte?.languageCode ?? null,
    publieLe: r.publishTime ?? null,
    visite: year && month ? `${year}-${String(month).padStart(2, '0')}` : null,
    lien: adresseSure(r.googleMapsUri),
  };
}

/** Une adresse qui finira dans un `href` : en https, ou rien. */
function adresseSure(brute?: string): string | null {
  try {
    return brute && new URL(brute).protocol === 'https:' ? brute : null;
  } catch {
    return null;
  }
}

/** Au-delà, ce n'est plus une vignette. */
const POIDS_PORTRAIT = 80_000;

/**
 * La photo de profil de l'auteur, glissée dans la réponse.
 *
 * Google demande qu'elle accompagne l'avis. Mais laisser le navigateur aller la
 * chercher donnerait l'adresse IP de chaque visiteur à Google — ce que la
 * politique de confidentialité du site promet de ne pas faire, et la raison
 * pour laquelle les polices sont déjà hébergées ici. Le serveur va donc la
 * prendre et la transmet, sans la garder.
 *
 * Le contrôle du domaine n'est pas une formalité : sans lui, une réponse
 * trafiquée ferait appeler n'importe quelle adresse par le serveur.
 */
async function portrait(brute?: string): Promise<string | null> {
  const adresse = adresseSure(brute);
  if (!adresse || !new URL(adresse).hostname.endsWith('.googleusercontent.com')) return null;

  try {
    const r = await fetch(adresse, {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    });
    const type = r.headers.get('content-type')?.split(';')[0] ?? '';
    if (!r.ok || !/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
    const octets = await r.arrayBuffer();
    if (octets.byteLength > POIDS_PORTRAIT) return null;
    return `data:${type};base64,${Buffer.from(octets).toString('base64')}`;
  } catch {
    // Une photo qui manque ne prive pas de l'avis : l'initiale la remplace.
    return null;
  }
}

// ————————————————————————————— Les refus —————————————————————————————

type ErreurGoogle = {
  message?: string;
  status?: string;
  details?: { reason?: string }[];
};

function enFrancais(e: ErreurGoogle | undefined, code: number): { erreur: string; detail?: string } {
  const motif = e?.details?.find((d) => d.reason)?.reason ?? '';
  const detail = [e?.status ?? `HTTP ${code}`, motif, e?.message].filter(Boolean).join(' · ');
  const dire = (erreur: string) => ({ erreur, detail });

  switch (motif) {
    case 'API_KEY_INVALID':
      return dire('Google ne reconnaît pas cette clef d’API. Vérifiez qu’elle est copiée en entier.');
    case 'SERVICE_DISABLED':
      return dire('« Places API (New) » n’est pas activée sur le projet Google de cette clef.');
    case 'BILLING_DISABLED':
      return dire('La facturation n’est pas activée sur le projet Google de cette clef.');
    case 'API_KEY_SERVICE_BLOCKED':
      return dire('Cette clef n’a pas le droit d’utiliser « Places API (New) ». À autoriser dans ses restrictions.');
    case 'API_KEY_HTTP_REFERRER_BLOCKED':
      return dire('Cette clef est réservée à des sites web. Ici c’est le serveur qui l’utilise : retirez cette restriction.');
    case 'API_KEY_IP_ADDRESS_BLOCKED':
      return dire('Cette clef est réservée à certaines adresses IP, et celle du serveur n’en fait pas partie.');
  }

  switch (e?.status) {
    case 'NOT_FOUND':
    case 'INVALID_ARGUMENT':
      return dire('Google ne trouve aucune fiche avec cet identifiant.');
    case 'RESOURCE_EXHAUSTED':
      return dire('Le quota fixé sur le projet Google est épuisé.');
    case 'PERMISSION_DENIED':
      return dire('Google refuse cette clef : API non activée, facturation absente, ou restriction.');
  }
  return dire('Google a refusé la demande.');
}

// ————————————————————————————— Pour le site —————————————————————————————

/** La fiche branchée dans les Paramètres, ou `null` : le site garde alors ses avis saisis. */
export async function ficheDuSite(): Promise<FicheGoogle | null> {
  const acces = await clefGoogle();
  if (!acces) return null;

  const lecture = await lireFicheGoogle(acces.placeId, acces.cle);
  if ('fiche' in lecture) return lecture.fiche;

  // Le visiteur n'en saura rien, et c'est voulu. Le journal, lui, doit le dire.
  console.error(`Avis Google : ${lecture.erreur}${lecture.detail ? ` (${lecture.detail})` : ''}`);
  return null;
}
