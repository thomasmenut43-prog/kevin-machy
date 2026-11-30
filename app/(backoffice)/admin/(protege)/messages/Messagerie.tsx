'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, useTransition } from 'react';
import type { ComponentProps } from 'react';
import type { Dossier, Resume } from '@/lib/boite-mail';
import { actionLister, actionOuvrirBoite } from '../emails/actions';
import { BoiteMail } from '../emails/BoiteMail';
import { EVENEMENT_NON_LUS } from '../../etat-menu';
import { actionRenvoyerNotification } from './actions';
import { BoiteMessages } from './BoiteMessages';
import { useBoiteAEcran } from './hauteur';
import b from './messages.module.css';

/**
 * L'onglet Messages : la boîte de Kevin, et rien d'autre.
 *
 * Il y a eu deux onglets, puis un onglet à deux entrées : « Demandes du site »
 * à côté de la boîte. Thomas a tranché le 30 novembre 2026 : l'onglet Messages
 * est la boîte mail de Kevin, avec tout ce qu'il reçoit et envoie, « il ne
 * faut pas différencier ». C'est juste : une demande du formulaire arrive
 * dans la boîte comme un e-mail, et y répondre écrit directement au visiteur.
 *
 * Il reste un filet, invisible quand tout va bien. Une demande est enregistrée
 * en base avant que son e-mail parte. Si l'envoi échoue (cela s'est produit
 * deux fois fin novembre, le mot de passe ayant changé), elle n'existe que
 * là : un bandeau la signale alors en tête de la boîte, avec de quoi la
 * renvoyer. Et si la boîte elle-même ne répond pas, les demandes reprennent sa
 * place, pour que rien ne se perde.
 *
 * Un éditeur, qui n'a pas accès au courrier de Kevin, ne voit que les demandes.
 */

type Courrier =
  | { etat: 'chargement' }
  | { etat: 'erreur'; message: string }
  | { etat: 'pret'; dossiers: Dossier[] };

type Liste = { chemin: string; emails: Resume[]; total: number; jeton: number };

type Demandes = ComponentProps<typeof BoiteMessages>;

export function Messagerie({
  demandes,
  boiteActive,
  moi,
}: {
  demandes: Demandes;
  /** La boîte n'est proposée qu'aux administrateurs : c'est le courrier de Kevin. */
  boiteActive: boolean;
  moi: string;
}) {
  const [courrier, setCourrier] = useState<Courrier>({ etat: 'chargement' });
  const [liste, setListe] = useState<Liste | null>(null);
  const [brouillon, setBrouillon] = useState(false);
  const [enCours, demarrer] = useTransition();
  // Les demandes que la boîte n'a jamais reçues. Retirées une à une quand
  // leur e-mail finit par partir.
  const [perdues, setPerdues] = useState(() =>
    demandes.messages.filter((m) => m.envoi === 'echec'),
  );
  const [renvoi, setRenvoi] = useState<{ id: number; ok: boolean } | null>(null);

  useEffect(() => {
    if (!boiteActive) return;
    let abandonne = false;
    actionOuvrirBoite()
      .then((r) => {
        if (abandonne) return;
        if (!r.ok) {
          setCourrier({ etat: 'erreur', message: r.message });
          return;
        }
        setCourrier({ etat: 'pret', dossiers: r.dossiers });
        setListe({ chemin: r.chemin, emails: r.emails, total: r.total, jeton: 0 });
      })
      .catch(() => {
        if (!abandonne) setCourrier({ etat: 'erreur', message: 'La boîte n’a pas pu être ouverte.' });
      });
    return () => {
      abandonne = true;
    };
  }, [boiteActive]);

  // Les non-lus de la réception partent vers la pastille du menu, à chaque
  // changement : lire un message ici la fait baisser aussitôt.
  // Une boîte tombée en panne envoie `null` : la pastille revient au compte
  // des demandes, comme l'écran revient à leur liste, au lieu de garder un
  // chiffre de boîte périmé.
  useEffect(() => {
    if (courrier.etat === 'chargement') return;
    const reception =
      courrier.etat === 'pret' ? courrier.dossiers.find((d) => d.role === 'reception') : null;
    window.dispatchEvent(
      new CustomEvent(EVENEMENT_NON_LUS, {
        detail: courrier.etat === 'pret' ? (reception?.nonLus ?? 0) : null,
      }),
    );
  }, [courrier]);

  const majDossiers = useCallback(
    (dossiers: Dossier[]) => setCourrier({ etat: 'pret', dossiers }),
    [],
  );

  /** Changer de dossier remonte la boîte : un message en cours d'écriture y serait perdu. */
  const quitterBrouillon = () =>
    !brouillon || window.confirm('Abandonner le message en cours ? Ce que vous avez écrit sera perdu.');

  const ouvrirDossier = (chemin: string, forcer = false) => {
    if (chemin === liste?.chemin && !forcer) return;
    if (!forcer && !quitterBrouillon()) return;
    demarrer(async () => {
      const r = await actionLister(chemin, 0);
      if (!r.ok) {
        setCourrier({ etat: 'erreur', message: r.message });
        return;
      }
      setBrouillon(false);
      setCourrier({ etat: 'pret', dossiers: r.dossiers });
      setListe({ chemin, emails: r.emails, total: r.total, jeton: Date.now() });
    });
  };

  const renvoyer = (id: number) =>
    demarrer(async () => {
      setRenvoi(null);
      const ok = await actionRenvoyerNotification(id);
      setRenvoi({ id, ok });
      if (!ok) return;
      setPerdues((p) => p.filter((m) => m.id !== id));
      // L'e-mail vient d'arriver : la réception le montre sans attendre.
      const reception = courrier.etat === 'pret' && courrier.dossiers.find((d) => d.role === 'reception');
      if (reception && liste?.chemin === reception.chemin && !brouillon) {
        ouvrirDossier(reception.chemin, true);
      }
    });

  // Un éditeur : les demandes, comme avant. Le courrier de Kevin ne le regarde pas.
  if (!boiteActive) return <BoiteMessages {...demandes} />;

  const bandeau = perdues.length ? (
    <div className={b.alerte} role="alert">
      <strong>
        {perdues.length === 1
          ? 'Une demande du site n’est jamais arrivée dans votre boîte.'
          : `${perdues.length} demandes du site ne sont jamais arrivées dans votre boîte.`}
      </strong>{' '}
      {perdues.length === 1
        ? 'Elle a bien été enregistrée : renvoyez-la pour la retrouver dans votre réception.'
        : 'Elles ont bien été enregistrées : renvoyez-les pour les retrouver dans votre réception.'}
      <ul className={b.perdues}>
        {perdues.map((m) => (
          <li key={m.id}>
            <span>
              {m.nom}
              {m.projet ? ` · ${m.projet}` : ''} ·{' '}
              {new Date(m.creeLe).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}
            </span>
            <button
              type="button"
              className="bo-bouton bo-bouton-discret"
              disabled={enCours}
              onClick={() => renvoyer(m.id)}
            >
              Renvoyer dans ma boîte
            </button>
            {renvoi?.id === m.id && !renvoi.ok ? (
              <span className={b.perduesEchec}>Toujours pas : vérifiez Paramètres → E-mails.</span>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  ) : null;

  return (
    <>
      {bandeau}

      <div className={b.vues} role="group" aria-label="Dossiers" aria-busy={enCours}>
        {courrier.etat === 'pret' ? (
          courrier.dossiers.map((d) => (
            <button
              key={d.chemin}
              type="button"
              className={b.filtre}
              data-actif={liste?.chemin === d.chemin ? '' : undefined}
              disabled={enCours}
              onClick={() => ouvrirDossier(d.chemin)}
            >
              {d.nom}
              {/* Des envoyés « non lus » ne veulent rien dire pour Kevin. */}
              {d.nonLus > 0 && d.role !== 'envoyes' && d.role !== 'corbeille' ? (
                <span className={b.compte}>{d.nonLus}</span>
              ) : null}
            </button>
          ))
        ) : courrier.etat === 'chargement' ? (
          <span className={b.vuesNote} role="status">
            Ouverture de votre boîte {moi}…
          </span>
        ) : (
          <span className={b.vuesNote} role="status">
            Votre boîte ne répond pas : {courrier.message.replace(/\s*Voir Paramètres → E-mails\.?$/, '')}{' '}
            <Link href="/admin/parametres/?onglet=emails">Paramètres → E-mails</Link>. En attendant, voici les demandes
            reçues par le site.
          </span>
        )}
      </div>

      {courrier.etat === 'pret' && liste ? (
        <BoiteMail
          key={`${liste.chemin}:${liste.jeton}`}
          dossiers={courrier.dossiers}
          chemin={liste.chemin}
          emails={liste.emails}
          total={liste.total}
          moi={moi}
          onDossiers={majDossiers}
          onBrouillon={setBrouillon}
        />
      ) : courrier.etat === 'erreur' ? (
        // La boîte en panne ne doit rien faire perdre : les demandes, telles
        // qu'enregistrées par le site, prennent sa place.
        <BoiteMessages {...demandes} />
      ) : (
        <Attente />
      )}
    </>
  );
}

/** Le cadre vide, le temps que la boîte s'ouvre : déjà à sa taille, pour que rien ne saute. */
function Attente() {
  const boite = useBoiteAEcran<HTMLDivElement>();
  return (
    <div ref={boite} className={b.boite} aria-hidden="true">
      <div className={b.colonne} />
      <p className={b.rienChoisi}>Ouverture de votre boîte…</p>
    </div>
  );
}
