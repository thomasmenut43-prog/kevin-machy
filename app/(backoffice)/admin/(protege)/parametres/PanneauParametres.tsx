'use client';

import { useCallback, useEffect, useState, useTransition } from 'react';
import { Entreprise } from '../../Entreprise';
import { Integrations } from '../../Integrations';
import { actionParametres, type Parametres } from '../reglages/actions';
import { ReglagesEmail } from '../reglages/ReglagesEmail';
import { Comptes, MonMotDePasse } from '../utilisateurs/Comptes';
import { MonProfil } from '../utilisateurs/MonProfil';
import { actionFermerAutresSessions } from '../utilisateurs/actions';
import { ONGLETS, type Onglet } from './onglets';

/**
 * Les paramètres, en page.
 *
 * Ils s'ouvraient dans une fenêtre posée sur l'écran en cours : pour des
 * réglages qu'on ajuste et qu'on referme, l'idée était de garder le contexte.
 * À l'usage, la fenêtre était étroite pour des formulaires longs (les
 * e-mails), défilait dans le défilement, et n'avait pas d'adresse. Thomas a
 * demandé le 30 novembre 2026 « une vraie page, comme un onglet normal ».
 *
 * Chaque onglet a désormais son adresse (`?onglet=emails`) : un lien peut
 * mener droit au bon réglage, et recharger la page n'y fait rien perdre.
 */

export function PanneauParametres({
  donneesInitiales,
  ongletInitial,
}: {
  donneesInitiales: Parametres;
  ongletInitial: Onglet;
}) {
  const [onglet, setOnglet] = useState<Onglet>(ongletInitial);
  const [donnees, setDonnees] = useState<Parametres>(donneesInitiales);
  // Après une action qui revalide la page (créer un compte, changer un rôle),
  // le serveur renvoie des données neuves : elles remplacent celles d'avant,
  // sans quoi la liste resterait figée jusqu'au prochain rechargement.
  useEffect(() => setDonnees(donneesInitiales), [donneesInitiales]);
  const [enCours, demarrer] = useTransition();

  // Relire plutôt que deviner : après un enregistrement, la page redemande au
  // serveur ce qu'il a retenu, et affiche donc ce qui est réellement en base.
  const recharger = useCallback(() => {
    actionParametres().then(setDonnees).catch(() => {});
  }, []);

  const choisir = (o: Onglet) => {
    setOnglet(o);
    // L'adresse suit l'onglet, sans recharger ni ajouter une étape à
    // l'historique : le bouton Retour ramène à l'écran d'avant, pas à
    // l'onglet d'avant.
    window.history.replaceState(null, '', `?onglet=${o}`);
  };

  return (
    <>
      <div className="bo-onglets" role="tablist" aria-label="Sujets de réglages">
        {/* La liste des comptes ne regarde que les administrateurs : un
            éditeur n'a rien à y faire, et l'onglet ne s'affiche pas. */}
        {ONGLETS.filter((o) => o.id !== 'utilisateurs' || donnees.administrateur).map((o) => (
          <button
            key={o.id}
            type="button"
            role="tab"
            aria-selected={onglet === o.id}
            onClick={() => choisir(o.id)}
          >
            {o.libelle}
          </button>
        ))}
      </div>

      <div className="bo-onglet-corps" role="tabpanel">
        {/* La grille du contenu : des cartes côte à côte, autant que la largeur
            en laisse. `data-onglet` sert aux onglets qui se rangent autrement
            (voir backoffice.css). */}
        <div className="bo-onglet-grille" data-onglet={onglet}>
          {onglet === 'utilisateurs' && donnees.administrateur ? (
            <Comptes
              comptes={donnees.comptes}
              moiId={donnees.moiId}
              administrateur={donnees.administrateur}
              monCompte={false}
            />
          ) : onglet === 'entreprise' ? (
            donnees.administrateur ? (
              <Entreprise />
            ) : (
              <p className="bo-aide">
                Ces informations s’affichent sur le site et engagent l’entreprise. Seul un
                administrateur peut les modifier.
              </p>
            )
          ) : onglet === 'integrations' ? (
            donnees.administrateur ? (
              <Integrations />
            ) : (
              <p className="bo-aide">
                Les services extérieurs touchent tout le site. Seul un administrateur peut les
                brancher.
              </p>
            )
          ) : onglet === 'emails' ? (
            donnees.administrateur && donnees.smtp ? (
              <ReglagesEmail reglages={donnees.smtp} onEnregistre={recharger} />
            ) : (
              <p className="bo-aide">
                Ces réglages touchent tout le site. Seul un administrateur peut les modifier.
              </p>
            )
          ) : (
            <>
              <MonProfil profil={donnees.moi} onChange={recharger} />
              <MonMotDePasse
                sessions={donnees.sessions}
                enCours={enCours}
                onFermerAutres={() =>
                  demarrer(async () => {
                    await actionFermerAutresSessions();
                  })
                }
              />
            </>
          )}
        </div>
      </div>
    </>
  );
}
