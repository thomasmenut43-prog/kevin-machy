import 'server-only';
import nodemailer from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import { ligne, poserReglage, requete, jsonDeLaBase } from './bdd';
import { chiffrer, dechiffrer } from './secret';

/**
 * Envoi des e-mails, réglé par Kevin depuis son BackOffice.
 *
 * Rien n'est codé en dur : ni serveur, ni identifiants, ni adresse
 * d'expédition. Kevin saisit les réglages de son hébergeur, clique sur
 * « Envoyer un test », et voit tout de suite si ça passe. C'est le seul moyen
 * qu'une configuration SMTP soit utilisable par quelqu'un qui n'est pas
 * administrateur système.
 *
 * **Un seul chemin : la boîte de Kevin, en SMTP.** Du 8 octobre au 27 novembre
 * 2026, le site tournait sur un Worker Cloudflare, qui ne pouvait pas joindre
 * le serveur d'envoi de Hostinger (lui-même derrière Cloudflare : les deux
 * refusaient de se parler, sur 465 comme sur 587). Les messages passaient
 * alors par un service d'envoi tiers, Resend, appelé en HTTP. Revenu chez
 * Hostinger, le site parle directement au serveur de Kevin : ce détour est
 * retiré, à la demande de Thomas. Les messages partent de la vraie boîte,
 * et la réception passe par la même (IMAP, voir `lib/boite-mail.ts`).
 */

export type ReglagesSmtp = {
  serveur: string;
  port: number;
  chiffrement: 'tls' | 'starttls' | 'aucun';
  identifiant: string;
  /** Toujours chiffré en base. Jamais renvoyé au navigateur. */
  motDePasse: string | null;
  expediteurNom: string;
  expediteurEmail: string;
  reponseEmail: string;
  /** Où Kevin reçoit les demandes du formulaire. */
  destinataire: string;
  /** Accusé de réception envoyé au visiteur, rédigé par Kevin. */
  accuseActif: boolean;
  accuseObjet: string;
  accuseTexte: string;
  /**
   * La réception, pour la boîte mail du BackOffice (`lib/boite-mail.ts`).
   *
   * Seuls le serveur et le port lui sont propres : l'identifiant et le mot de
   * passe sont ceux de l'envoi. C'est la même boîte, et deux mots de passe à
   * tenir à jour pour une seule boîte finiraient par ne plus s'accorder.
   */
  imapServeur: string;
  imapPort: number;
};

export const SMTP_PAR_DEFAUT: ReglagesSmtp = {
  imapServeur: '',
  imapPort: 993,
  serveur: '',
  port: 465,
  chiffrement: 'tls',
  identifiant: '',
  motDePasse: null,
  expediteurNom: 'Kevin Machy',
  expediteurEmail: '',
  reponseEmail: '',
  destinataire: '',
  accuseActif: true,
  accuseObjet: 'Votre message est bien arrivé',
  accuseTexte:
    'Bonjour,\n\nVotre message m’est bien parvenu. Je vous réponds sous deux jours ouvrés.\n\nÀ très vite,\nKevin Machy',
};

const CLE = 'smtp';

export async function lireSmtp(): Promise<ReglagesSmtp> {
  const l = await ligne<{ valeur: Partial<ReglagesSmtp> }>(
    'SELECT valeur FROM reglages WHERE cle = ?',
    [CLE],
  );
  const enregistre: Record<string, unknown> = { ...(jsonDeLaBase(l?.valeur) ?? {}) };

  // Les vestiges du service d'envoi (le chemin choisi, sa clé chiffrée) sont
  // ignorés ici et disparaissent au prochain enregistrement.
  delete enregistre.methode;
  delete enregistre.cleApi;

  return { ...SMTP_PAR_DEFAUT, ...(enregistre as Partial<ReglagesSmtp>) };
}

/**
 * Un mot de passe enregistré **et lisible**.
 *
 * Les deux ne vont plus de soi : celui chiffré du temps de Cloudflare l'a été
 * avec une clé qui n'existe que là-bas. Il est en base, mais le site ne peut
 * plus le lire. Dire « enregistré » à son sujet ferait chercher Kevin ailleurs
 * que là où est la panne : il est à ressaisir.
 */
export function motDePasseLisible(motDePasse: string | null) {
  return Boolean(motDePasse && dechiffrer(motDePasse));
}

/**
 * Ce que le BackOffice a le droit d'afficher.
 *
 * Le mot de passe ne revient jamais, même chiffré : on dit seulement s'il y en
 * a un. Il se remplace, il ne se relit pas.
 */
export async function lireSmtpAffichable() {
  const { motDePasse, ...reste } = await lireSmtp();
  const affichable = { ...reste, motDePasseEnregistre: motDePasseLisible(motDePasse) };
  return {
    ...affichable,
    // Ce que le garde-fou refuserait aujourd'hui peut déjà être en base : il
    // est né après. La page le dit donc d'elle-même, sans attendre qu'on
    // enregistre pour découvrir que rien ne part.
    problemes: verifierSmtp(affichable),
  };
}

/**
 * Ce qu'une configuration e-mail ne peut pas être, en ligne.
 *
 * Le 3 octobre 2026, une demande de photobooth est restée trois jours dans le
 * BackOffice sans que personne le sache : le serveur d'envoi enregistré en
 * production était `localhost:1025`, c'est-à-dire le Mailpit du
 * docker-compose. L'identifiant et la boîte de réception étaient sur
 * `exemple.fr`. La base de production avait été peuplée depuis celle de
 * développement, et ces valeurs n'avaient jamais été refaites.
 *
 * Rien ne les en empêchait. C'est ce que ces contrôles corrigent.
 *
 * Ils refusent seulement ce qui **ne peut pas marcher** — pas ce qui est
 * discutable. Un Worker ne joint jamais `localhost` : la machine qui exécute
 * la requête n'est pas celle qui tient la boîte. Et les domaines réservés par
 * la RFC 2606 ne reçoivent, par construction, aucun courrier. Le reste — un
 * port inhabituel, un chiffrement désactivé — regarde l'hébergeur, pas nous.
 */
const HOTES_LOCAUX = /^(localhost|127(\.\d+){3}|0\.0\.0\.0|\[?::1\]?)$/i;
/**
 * `.test`, `.example`, `.invalid`, `.localhost` (RFC 2606 et 6761), `.local`
 * (mDNS, qui ne sort pas du réseau local), et le `exemple.fr` que ce projet
 * emploie partout comme marque-place.
 *
 * Le `(^|\.)` compte : `smtp.exemple.fr` est le marque-place affiché sous le
 * champ « Serveur SMTP », et une première version ne reconnaissait que
 * `exemple.fr` tout seul — elle laissait donc passer exactement la valeur
 * qu'elle était censée arrêter.
 */
const DOMAINES_RESERVES =
  /(^|\.)(test|example|invalid|localhost|local)$|(^|\.)(exemple\.fr|example\.(com|net|org))$/i;

const domaineDe = (adresse: string) => adresse.split('@')[1]?.trim().toLowerCase() ?? '';

/**
 * Les raisons pour lesquelles cette configuration ne peut pas fonctionner.
 *
 * Rien en développement : `localhost:1025` y est la **bonne** valeur, celle du
 * Mailpit lancé par le docker-compose. Ce qui est cassé en ligne est la
 * configuration normale en local, et un garde-fou qui l'ignorerait rendrait le
 * formulaire inutilisable sur la machine de celui qui développe.
 *
 * Ce n'est donc pas `localhost` qui est fautif en soi : c'est `localhost` sur
 * un Worker, qui n'est pas la machine qui tient la boîte.
 */
export type ReglagesVerifiables = Omit<ReglagesSmtp, 'motDePasse'> & {
  /** Un mot de passe que le site sait relire. Voir `motDePasseLisible`. */
  motDePasseEnregistre: boolean;
};

export function verifierSmtp(
  r: ReglagesVerifiables,
  enLigne = process.env.NODE_ENV === 'production',
): string[] {
  if (!enLigne) return [];

  const problemes: string[] = [];

  // Ce sans quoi `transporteur` renonce. Le dire ici évite de ne l'apprendre
  // qu'au premier message de client resté muet.
  const manquants = [
    !r.serveur.trim() && 'le serveur',
    !r.identifiant.trim() && 'l’identifiant',
    !r.motDePasseEnregistre && 'le mot de passe',
    !r.expediteurEmail.trim() && 'l’adresse d’expédition',
  ].filter(Boolean);
  if (manquants.length) {
    problemes.push(`À renseigner : ${manquants.join(', ')}.`);
  }

  const serveur = r.serveur.trim().toLowerCase();

  if (serveur && HOTES_LOCAUX.test(serveur)) {
    problemes.push(
      `« ${r.serveur} » désigne la machine qui exécute le site, pas un serveur d’envoi. ` +
        'Indiquez celui de votre hébergeur — chez Hostinger, « smtp.hostinger.com ».',
    );
  } else if (serveur && DOMAINES_RESERVES.test(serveur)) {
    problemes.push(`« ${r.serveur} » est un nom d’exemple : aucun serveur ne répond derrière.`);
  }

  for (const [libelle, adresse] of [
    ['L’identifiant', r.identifiant],
    ['L’adresse d’expédition', r.expediteurEmail],
    ['L’adresse de réponse', r.reponseEmail],
    ['La boîte où recevoir les demandes', r.destinataire],
  ] as const) {
    const domaine = domaineDe(adresse);
    if (domaine && DOMAINES_RESERVES.test(domaine)) {
      problemes.push(`${libelle} est sur « ${domaine} », un domaine d’exemple : rien n’y arrive.`);
    }
  }

  return problemes;
}

export async function ecrireSmtp(
  reglages: Omit<ReglagesSmtp, 'motDePasse'> & { motDePasse?: string },
) {
  const actuel = await lireSmtp();

  // Un champ mot de passe laissé vide veut dire « ne change rien », pas
  // « efface ». Sans cela, tout enregistrement des réglages perdrait le mot de
  // passe, puisque le formulaire ne peut pas le réafficher.
  const motDePasse = reglages.motDePasse
    ? chiffrer(reglages.motDePasse)
    : actuel.motDePasse;

  await poserReglage(CLE, { ...reglages, motDePasse });
}

export async function effacerMotDePasseSmtp() {
  const actuel = await lireSmtp();
  await requete('UPDATE reglages SET valeur = ?, modifie_le = now() WHERE cle = ?', [
    JSON.stringify({ ...actuel, motDePasse: null }),
    CLE,
  ]);
}

/** `null` si la configuration est incomplète : on ne devine aucun réglage. */
function transporteur(r: ReglagesSmtp) {
  if (!r.serveur || !r.identifiant || !r.motDePasse || !r.expediteurEmail) return null;

  const motDePasse = dechiffrer(r.motDePasse);
  if (!motDePasse) return null;

  return nodemailer.createTransport({
    host: r.serveur,
    port: r.port,
    // `secure` veut dire TLS dès la connexion, typiquement le port 465.
    // STARTTLS monte en TLS après coup, typiquement le 587.
    secure: r.chiffrement === 'tls',
    requireTLS: r.chiffrement === 'starttls',
    auth: { user: r.identifiant, pass: motDePasse },
    connectionTimeout: 12_000,
    greetingTimeout: 12_000,
  });
}

export type Resultat =
  | { ok: true }
  /**
   * `message` est pour Kevin, `detail` est pour celui qui répare.
   *
   * La traduction en français dit quoi corriger quand la cause est ordinaire —
   * mot de passe, adresse du serveur. Elle ne sert à rien quand elle ne l'est
   * pas : « Échec de la connexion sécurisée » a été affiché trois fois de suite
   * sur deux ports différents sans jamais dire ce que la machine avait vu.
   * Le texte d'origine est donc conservé à côté.
   */
  | { ok: false; message: string; detail?: string };

export type Courriel = {
  /** Une adresse, ou plusieurs séparées par des virgules. */
  a: string;
  objet: string;
  texte: string;
  repondreA?: string;
  /** Copie visible, depuis la boîte mail du BackOffice. */
  cc?: string;
  /** Copie cachée : la trace d'une réponse, dans la boîte de Kevin. */
  copieA?: string;
  /**
   * Le nom affiché comme expéditeur, à la place de celui des réglages.
   *
   * L'adresse reste celle de Kevin (c'est elle qui est autorisée à envoyer).
   * Seul le nom change : une demande du site s'affiche ainsi « Marie Dupont
   * (via le site) » dans la boîte de Kevin, et non « Kevin Machy ».
   */
  nomExpediteur?: string;
  /** Le `Message-ID` du message auquel on répond : rattache la réponse au fil. */
  enReponseA?: string;
  references?: string[];
};

export async function envoyer(courriel: Courriel): Promise<Resultat> {
  const r = await envoyerEtGarder(courriel);
  return r.ok ? { ok: true } : r;
}

/**
 * Envoyer, et rendre le message tel qu'il est parti.
 *
 * Le serveur d'envoi ne range rien dans « Envoyés » : c'est le logiciel de
 * courrier qui le fait, en déposant sa propre copie par IMAP. Pour que la
 * boîte mail du BackOffice se comporte comme celui de Kevin, le message est
 * donc composé ici une seule fois, envoyé, puis rendu octet pour octet — la
 * copie rangée est celle qui est partie, avec le même `Message-ID`.
 */
export async function envoyerEtGarder(
  courriel: Courriel,
): Promise<{ ok: true; brut: Buffer } | { ok: false; message: string; detail?: string }> {
  const r = await lireSmtp();
  const envoyeur = transporteur(r);

  if (!envoyeur) {
    return { ok: false, message: 'Configuration e-mail incomplète. Voir Paramètres → E-mails.' };
  }

  try {
    const noeud = new MailComposer({
      from: { name: courriel.nomExpediteur || r.expediteurNom, address: r.expediteurEmail },
      to: courriel.a,
      cc: courriel.cc || undefined,
      // Absente de la copie rangée, comme dans tout logiciel de courrier ;
      // l'enveloppe, elle, la porte bien.
      bcc: courriel.copieA || undefined,
      subject: courriel.objet,
      text: courriel.texte,
      replyTo: courriel.repondreA || r.reponseEmail || undefined,
      inReplyTo: courriel.enReponseA || undefined,
      references: courriel.references?.length ? courriel.references : undefined,
      date: new Date(),
    }).compile();

    const enveloppe = noeud.getEnvelope();
    const brut = await noeud.build();
    await envoyeur.sendMail({ envelope: enveloppe, raw: brut });
    return { ok: true, brut };
  } catch (erreur) {
    // Le message du serveur SMTP est remonté tel quel : « authentification
    // refusée » ou « nom d'hôte introuvable » disent à Kevin quoi corriger,
    // là où « échec de l'envoi » ne dit rien.
    return { ok: false, message: messageLisible(erreur), detail: detailTechnique(erreur) };
  }
}

/**
 * Ce que la machine a vu, sans interprétation.
 *
 * Rassemble le code, l'étape SMTP où ça a cassé (`command` : `CONN`, `EHLO`,
 * `STARTTLS`, `AUTH`…) et le texte d'origine. C'est `command` qui vaut le
 * détour : il distingue une connexion qui n'aboutit pas d'une poignée de main
 * qui échoue, là où le code seul laisse les deux sous `ESOCKET`.
 */
function detailTechnique(erreur: unknown): string {
  const e = erreur as {
    code?: string;
    command?: string;
    responseCode?: number;
    message?: string;
    cause?: { message?: string };
  };

  return [
    e.code,
    e.command ? `étape ${e.command}` : null,
    e.responseCode ? `réponse ${e.responseCode}` : null,
    e.message,
    e.cause?.message && e.cause.message !== e.message ? `cause : ${e.cause.message}` : null,
  ]
    .filter(Boolean)
    .join(' · ')
    .slice(0, 400);
}

function messageLisible(erreur: unknown): string {
  const e = erreur as { code?: string; responseCode?: number; message?: string };

  /*
   * Le code d'erreur ne survit pas toujours au Worker.
   *
   * Ces traductions se fiaient à `e.code` seul. Sur Cloudflare, une erreur de
   * résolution DNS remonte sans lui : Kevin lisait « queryA ENOTFOUND
   * localhost » là où « Serveur introuvable » lui aurait dit quoi faire.
   * Constaté le 6 octobre 2026, sur un vrai échec.
   *
   * On regarde donc aussi le texte, que `nodejs_compat` laisse passer.
   */
  const texte = e.message ?? '';
  const porte = (...marqueurs: string[]) =>
    marqueurs.some((m) => e.code === m || texte.includes(m));

  if (porte('EAUTH') || e.responseCode === 535) {
    return 'Identifiant ou mot de passe refusé par le serveur.';
  }
  if (porte('ENOTFOUND', 'EAI_AGAIN')) {
    return 'Serveur introuvable. Vérifiez son adresse.';
  }
  if (porte('ETIMEDOUT', 'ECONNECTION', 'ECONNREFUSED')) {
    return 'Pas de réponse du serveur. Vérifiez le port et le chiffrement.';
  }
  if (porte('ESOCKET')) {
    return 'Échec de la connexion sécurisée. Le port et le chiffrement ne vont sans doute pas ensemble.';
  }
  return texte.slice(0, 240) || 'Échec de l’envoi.';
}
