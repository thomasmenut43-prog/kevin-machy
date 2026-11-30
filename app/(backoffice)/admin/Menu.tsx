'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ModaleParametres } from './ModaleParametres';
import { COOKIE_MENU, EVENEMENT_NON_LUS } from './etat-menu';
import { actionNonLusReception } from './(protege)/emails/actions';
import {
  Cadenas,
  Enveloppe,
  Externe,
  Images,
  Pages,
  Reglage,
  Sortie,
  Tableau,
} from './IconesMenu';
import type { Utilisateur } from '@/lib/auth';
import { urlAvatar } from '@/lib/modeles';

type Onglet = {
  href: string;
  libelle: string;
  /** L'icône, seule visible quand le menu est réduit. */
  Signe: (p: { className?: string }) => React.ReactElement;
  /** Présent mais inactif : pose le jalon d'un chantier futur. */
  verrouille?: boolean;
  /** Réservé aux administrateurs. */
  administrateur?: boolean;
  /** Porte la pastille des messages non lus. */
  nonLus?: boolean;
};

const ONGLETS: Onglet[] = [
  { href: '/admin/', libelle: 'Tableau de bord', Signe: Tableau },
  { href: '/admin/pages/', libelle: 'Éditeur de site', Signe: Pages },
  { href: '/admin/medias/', libelle: 'Médiathèque', Signe: Images },
  // Les demandes du site et la boîte mail, réunies le 30 novembre 2026.
  { href: '/admin/messages/', libelle: 'Messages', Signe: Enveloppe, nonLus: true },
  { href: '/admin/boutique/', libelle: 'Boutique', Signe: Cadenas, verrouille: true },
];

/** Une ou deux lettres, faute de photo. */
function initialesDe(u: { prenom: string; nom: string }) {
  return ([u.prenom[0], u.nom[0]].filter(Boolean).join('') || '?').toUpperCase();
}

export function MenuBackOffice({
  utilisateur,
  nomEntreprise,
  nonLus,
  deplieAuDepart,
  deconnexion,
}: {
  utilisateur: Utilisateur;
  /** Le nom réglé dans Paramètres → Mon entreprise, en tête de menu. */
  nomEntreprise: string;
  /** Les demandes que personne n'a encore ouvertes. */
  nonLus: number;
  /** L'état laissé à la dernière visite, relu par le serveur dans le cookie. */
  deplieAuDepart: boolean;
  deconnexion: () => Promise<void>;
}) {
  const chemin = usePathname();

  /**
   * Le menu est déplié ou replié, et il le reste.
   *
   * Il s'ouvrait au passage de la souris. Kevin le voulait fixe (30 novembre
   * 2026) : un menu qui s'ouvre dès qu'on l'effleure en allant vers le bord de
   * l'écran pousse tout le contenu, puis le ramène quand la souris repart.
   * Désormais seul le bouton le change.
   *
   * Le choix est gardé dans un cookie plutôt que dans le navigateur seul : le
   * serveur le lit avant d'envoyer la page, qui arrive donc d'emblée dans le
   * bon état, sans s'ouvrir ou se refermer sous les yeux au chargement.
   */
  const [deplie, setDeplie] = useState(deplieAuDepart);
  const basculer = () => {
    const suivant = !deplie;
    setDeplie(suivant);
    document.cookie = `${COOKIE_MENU}=${suivant ? 'deplie' : 'replie'}; path=/; max-age=31536000; samesite=lax`;
  };

  /*
   * La pastille de l'onglet Messages compte les non-lus de la réception.
   *
   * L'onglet est devenu la boîte de Kevin (30 novembre 2026) : la pastille
   * dit donc ce qui attend dans sa boîte, plus seulement les demandes du
   * site. Le compte est demandé une fois la page affichée, puis tenu à jour
   * par l'onglet Messages lui-même. Un éditeur, qui n'a pas la boîte, garde
   * le compte des demandes ; la boîte injoignable aussi.
   */
  const administrateur = utilisateur.role === 'administrateur';
  const [nonLusBoite, setNonLusBoite] = useState<number | null>(null);
  useEffect(() => {
    if (!administrateur) return;
    let fini = false;
    actionNonLusReception()
      .then((n) => {
        if (!fini && n !== null) setNonLusBoite(n);
      })
      .catch(() => {});
    const suivre = (ev: Event) => setNonLusBoite((ev as CustomEvent<number | null>).detail);
    window.addEventListener(EVENEMENT_NON_LUS, suivre);
    return () => {
      fini = true;
      window.removeEventListener(EVENEMENT_NON_LUS, suivre);
    };
  }, [administrateur]);
  const pastille = administrateur && nonLusBoite !== null ? nonLusBoite : nonLus;

  // Les paramètres ne sont pas une destination : ils s'ouvrent par-dessus.
  const [parametres, setParametres] = useState(false);

  const libelleBascule = deplie ? 'Replier le menu' : 'Déplier le menu';

  return (
    <>
      <aside className="bo-menu" data-ouvert={deplie ? '' : undefined}>
        {/* Le nom et la commande de repli partagent une ligne : deux rangées
            pour deux éléments courts écartaient les onglets pour rien. */}
        <div className="bo-entete-menu">
          <div className="bo-marque">
            <strong>{nomEntreprise}</strong>
          </div>

          <button
            type="button"
            className="bo-reduire"
            onClick={basculer}
            aria-expanded={deplie}
            title={libelleBascule}
          >
            <span aria-hidden="true">{deplie ? '«' : '»'}</span>
            <span className="visuellement-cache">{libelleBascule}</span>
          </button>
        </div>

        <nav aria-label="Sections du BackOffice">
          {ONGLETS.filter((o) => !o.administrateur || utilisateur.role === 'administrateur').map(
            (onglet) =>
              onglet.verrouille ? (
                <span
                  key={onglet.href}
                  className="bo-lien bo-lien-verrouille"
                  title="Boutique — module non activé"
                  aria-disabled="true"
                >
                  <span className="bo-signe">
                    <onglet.Signe />
                  </span>
                  <span className="bo-libelle">{onglet.libelle}</span>
                </span>
              ) : (
                <Link
                  key={onglet.href}
                  className="bo-lien"
                  href={onglet.href}
                  aria-current={estCourant(chemin, onglet.href) ? 'page' : undefined}
                  title={
                    onglet.nonLus && pastille > 0
                      ? `${onglet.libelle} — ${pastille} non lu${pastille > 1 ? 's' : ''}`
                      : onglet.libelle
                  }
                >
                  <span className="bo-signe">
                    <onglet.Signe />
                    {/* Sur l'icône, pas après le libellé : le menu vit replié,
                        et l'icône est alors tout ce qui se voit. */}
                    {onglet.nonLus && pastille > 0 ? (
                      <span className="bo-pastille-menu" aria-hidden="true">
                        {pastille > 9 ? '9+' : pastille}
                      </span>
                    ) : null}
                  </span>
                  <span className="bo-libelle">
                    {onglet.libelle}
                    {onglet.nonLus && pastille > 0 ? (
                      <span className="visuellement-cache">
                        {` — ${pastille} non lu${pastille > 1 ? 's' : ''}`}
                      </span>
                    ) : null}
                  </span>
                </Link>
              ),
          )}
        </nav>

        <div className="bo-pied-menu">
          {/* La pastille reste visible quand le menu est replié : c'est alors le
              seul rappel du compte avec lequel on travaille. */}
          <span className="bo-profil">
            <span className="bo-profil-rond" aria-hidden="true">
              {utilisateur.avatar ? (
                <img src={urlAvatar(utilisateur.avatar, 128)} alt="" />
              ) : (
                initialesDe(utilisateur)
              )}
            </span>
            <span className="bo-libelle">
              {[utilisateur.prenom, utilisateur.nom].filter(Boolean).join(' ')}
              <br />
              {utilisateur.role === 'administrateur' ? 'Administrateur' : 'Éditeur'}
            </span>
          </span>
          <button
            type="button"
            className="bo-lien bo-lien-bouton"
            onClick={() => setParametres(true)}
            title="Paramètres"
          >
            <span className="bo-signe">
              <Reglage />
            </span>
            <span className="bo-libelle">Paramètres</span>
          </button>

          <form action={deconnexion}>
            {/* Le même habillage que les autres onglets : encadré, il portait un
                filet d'un pixel qui décalait son icône de la colonne. */}
            <button className="bo-lien bo-lien-bouton" type="submit" title="Se déconnecter">
              <span className="bo-signe">
                <Sortie />
              </span>
              <span className="bo-libelle">Se déconnecter</span>
            </button>
          </form>
          <Link className="bo-lien" href="/" target="_blank" title="Voir le site">
            <span className="bo-signe">
              <Externe />
            </span>
            <span className="bo-libelle">Voir le site</span>
          </Link>
        </div>
      </aside>
      {/* Hors du menu : il est sombre, et la fenêtre des paramètres, posée
          par-dessus la page, doit garder les couleurs du reste du BackOffice. */}
      {parametres ? <ModaleParametres onFermer={() => setParametres(false)} /> : null}
    </>
  );
}

/** L'accueil ne s'allume que sur lui-même ; les autres onglets couvrent leurs sous-pages. */
function estCourant(chemin: string, href: string) {
  if (href === '/admin/') return chemin === '/admin' || chemin === '/admin/';
  return chemin.startsWith(href.replace(/\/$/, ''));
}
