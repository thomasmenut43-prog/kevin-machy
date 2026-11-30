'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, useTransition } from 'react';
import type { ComponentProps } from 'react';
import type { Dossier, Resume } from '@/lib/boite-mail';
import { actionLister, actionOuvrirBoite } from '../emails/actions';
import { BoiteMail } from '../emails/BoiteMail';
import { BoiteMessages } from './BoiteMessages';
import b from './messages.module.css';

/**
 * L'onglet Messages : les demandes du site et la boîte de Kevin, ensemble.
 *
 * Il y avait deux onglets, Messages et Boîte mail, et Thomas les a jugés
 * « sensiblement la même chose » (30 novembre 2026) : les demandes du
 * formulaire arrivent aussi dans la boîte, sous forme de notification. Les
 * deux restent pourtant distincts au fond, et c'est voulu. Une demande est
 * enregistrée en base avant toute notification : si l'envoi tombe en panne,
 * elle n'existe que là, et elle ne doit pas se perdre dans une boîte qui ne
 * l'a jamais reçue.
 *
 * D'où une seule rangée de dossiers : « Demandes du site » d'abord, puis ceux
 * de la boîte. Les demandes s'affichent tout de suite. La boîte, plus lente à
 * ouvrir, arrive ensuite, sans rien bloquer.
 */

type Courrier =
  | { etat: 'chargement' }
  | { etat: 'erreur'; message: string }
  | { etat: 'pret'; dossiers: Dossier[] };

type Liste = { chemin: string; emails: Resume[]; total: number; jeton: number };

const DEMANDES = 'demandes';

export function Messagerie({
  demandes,
  boiteActive,
  moi,
}: {
  demandes: ComponentProps<typeof BoiteMessages>;
  /** La boîte n'est proposée qu'aux administrateurs : c'est le courrier de Kevin. */
  boiteActive: boolean;
  moi: string;
}) {
  const [vue, setVue] = useState<string>(DEMANDES);
  const [courrier, setCourrier] = useState<Courrier>({ etat: 'chargement' });
  const [liste, setListe] = useState<Liste | null>(null);
  const [brouillon, setBrouillon] = useState(false);
  const [enCours, demarrer] = useTransition();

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

  const majDossiers = useCallback(
    (dossiers: Dossier[]) => setCourrier({ etat: 'pret', dossiers }),
    [],
  );

  /** Changer de dossier remonte la boîte : un message en cours d'écriture y serait perdu. */
  const quitterBrouillon = () =>
    !brouillon || window.confirm('Abandonner le message en cours ? Ce que vous avez écrit sera perdu.');

  const ouvrirDossier = (chemin: string) => {
    if (chemin === liste?.chemin) {
      setVue(chemin);
      return;
    }
    if (!quitterBrouillon()) return;
    demarrer(async () => {
      const r = await actionLister(chemin, 0);
      if (!r.ok) {
        setCourrier({ etat: 'erreur', message: r.message });
        setVue(DEMANDES);
        return;
      }
      setBrouillon(false);
      setCourrier({ etat: 'pret', dossiers: r.dossiers });
      setListe({ chemin, emails: r.emails, total: r.total, jeton: Date.now() });
      setVue(chemin);
    });
  };

  return (
    <>
      <div className={b.vues} role="group" aria-label="Dossiers" aria-busy={enCours}>
        <button
          type="button"
          className={b.filtre}
          data-actif={vue === DEMANDES ? '' : undefined}
          onClick={() => setVue(DEMANDES)}
        >
          Demandes du site
          {demandes.nonLus > 0 ? <span className={b.compte}>{demandes.nonLus}</span> : null}
        </button>

        {!boiteActive ? null : courrier.etat === 'pret' ? (
          courrier.dossiers.map((d) => (
            <button
              key={d.chemin}
              type="button"
              className={b.filtre}
              data-actif={vue === d.chemin ? '' : undefined}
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
            Boîte mail indisponible : {courrier.message.replace(/\s*Voir Réglages → E-mails\.?$/, '')}{' '}
            <Link href="/admin/reglages/">Réglages → E-mails</Link>
          </span>
        )}
      </div>

      {/* Les deux restent montés : passer de l'un à l'autre ne perd ni le
          message ouvert, ni une réponse en cours d'écriture. */}
      <div hidden={vue !== DEMANDES}>
        <BoiteMessages {...demandes} />
      </div>

      {liste && courrier.etat === 'pret' ? (
        <div hidden={vue === DEMANDES}>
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
        </div>
      ) : null}
    </>
  );
}
