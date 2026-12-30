'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Reveal } from '@/components/Reveal';
import { URL_AVIS } from '@/lib/guichets';
import type { AvisGoogle as Avis, FicheGoogle } from '@/lib/modeles';
import s from './RenduSections.module.css';

/**
 * Les avis de la fiche Google, à la place des avis saisis.
 *
 * Ils sont demandés par le navigateur, et seulement quand le visiteur approche
 * de la section. Les deux points comptent : Google interdit de les garder, donc
 * la page servie figée ne peut pas les contenir (voir `lib/avis-google.ts`) ; et
 * chaque lecture est décomptée, donc on n'en fait pas pour qui s'arrête au
 * héros.
 *
 * `children` porte les avis saisis dans l'éditeur. Ils sont là d'emblée, pour
 * les moteurs de recherche et pour qui n'a pas JavaScript, et ils y restent si
 * Google ne répond pas.
 *
 * ———
 *
 * Ce qui entoure les avis n'est pas décoratif. Google exige la mention « Google
 * Maps », la photo, le nom et le profil de l'auteur, et l'ordre de classement.
 * Le Code de la consommation (D. 111-17) exige la date de publication, et de
 * dire si les avis sont contrôlés.
 */

/**
 * Une seule demande par visite, même si deux pages affichent des avis.
 * Elle vit le temps de l'onglet et n'est écrite nulle part.
 */
let demande: Promise<FicheGoogle | null> | null = null;

const demander = () =>
  (demande ??= fetch(URL_AVIS, { cache: 'no-store' })
    .then((r) => (r.ok ? (r.json() as Promise<{ fiche?: FicheGoogle | null }>) : null))
    .then((d) => d?.fiche ?? null)
    .catch(() => null));

export function AvisGoogle({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fiche, setFiche] = useState<FicheGoogle | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !('IntersectionObserver' in window)) return;

    let monte = true;
    const obs = new IntersectionObserver(
      ([entree]) => {
        if (!entree.isIntersecting) return;
        obs.disconnect();
        demander().then((f) => {
          if (monte) setFiche(f);
        });
      },
      // Assez tôt pour que l'échange soit fait avant que la section n'entre à
      // l'écran : le visiteur ne doit pas voir un avis en remplacer un autre.
      { rootMargin: '900px 0px' },
    );
    obs.observe(el);
    return () => {
      monte = false;
      obs.disconnect();
    };
  }, []);

  if (!fiche?.avis.length) return <div ref={ref}>{children}</div>;

  return (
    <div className={s.avisGoogle}>
      <p className={s.avisBilan}>
        {fiche.note !== null ? (
          <>
            {/* Une seule étoile, et le chiffre : cinq étoiles pleines pour un 4,6
                arrondiraient la note en faveur du studio. */}
            <span className={s.etoiles} aria-hidden="true">
              <Etoile pleine />
            </span>
            <span>{fiche.note.toLocaleString('fr-FR')} sur 5</span>
          </>
        ) : null}
        <span>{fiche.total.toLocaleString('fr-FR')} avis sur</span>
        {/* Imposé tel quel par Google : ni traduit, ni coupé, ni recoloré. */}
        <span className={s.googleMaps} translate="no">
          Google Maps
        </span>
      </p>

      <div className={s.avis}>
        {fiche.avis.map((a, i) => (
          <Reveal key={i} retard={(i % 3) * 100}>
            <UnAvis avis={a} />
          </Reveal>
        ))}
      </div>

      <div className={s.avisPied}>
        {fiche.lien ? (
          <a className="lien" href={fiche.lien} target="_blank" rel="noopener noreferrer">
            Tous les avis
            <span className="lien__fleche" aria-hidden="true">
              ↗
            </span>
          </a>
        ) : null}
        <p>
          Les avis les plus pertinents selon Google, affichés sans tri ni sélection. Google ne
          vérifie pas les avis, mais supprime les faux contenus lorsqu’il les identifie.{' '}
          <a href="https://maps.google.com/help/terms_maps.html" target="_blank" rel="noopener noreferrer">
            Conditions d’utilisation
          </a>{' '}
          et{' '}
          <a href="https://policies.google.com/privacy?hl=fr" target="_blank" rel="noopener noreferrer">
            confidentialité
          </a>{' '}
          de Google Maps.
        </p>
      </div>
    </div>
  );
}

function UnAvis({ avis: a }: { avis: Avis }) {
  const auteur = a.auteur || 'Utilisateur de Google';

  return (
    <figure className={s.avisItem}>
      <Etoiles note={a.note} />
      {a.texte ? (
        <blockquote className={`corps ${s.avisTexte}`} lang={a.langue ?? undefined}>
          {a.texte}
        </blockquote>
      ) : null}
      <figcaption className={s.avisAuteur}>
        {a.photo ? (
          // Décorative : le nom suit juste après.
          <img src={a.photo} alt="" width={40} height={40} />
        ) : (
          <span className={s.avisInitiale} aria-hidden="true">
            {auteur.charAt(0).toUpperCase()}
          </span>
        )}
        <span>
          {a.profil ? (
            <a href={a.profil} target="_blank" rel="noopener noreferrer">
              {auteur}
            </a>
          ) : (
            auteur
          )}
          <span className={s.avisDate}>
            {a.publieLe ? (
              <>
                Publié le <time dateTime={a.publieLe}>{jour(a.publieLe)}</time>
              </>
            ) : null}
            {a.visite ? <> · prestation de {mois(a.visite)}</> : null}
          </span>
        </span>
      </figcaption>
    </figure>
  );
}

const jour = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { dateStyle: 'long', timeZone: 'Europe/Paris' });

const mois = (anneeMois: string) =>
  new Date(`${anneeMois}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });

function Etoiles({ note }: { note: number }) {
  return (
    <span className={s.etoiles} role="img" aria-label={`${note} étoile${note > 1 ? 's' : ''} sur 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Etoile key={n} pleine={n <= note} />
      ))}
    </span>
  );
}

const Etoile = ({ pleine }: { pleine: boolean }) => (
  <svg viewBox="0 0 20 20" data-pleine={pleine ? '' : undefined}>
    <path d="M10 1.6l2.6 5.4 5.9.8-4.3 4.1 1 5.9L10 15l-5.2 2.8 1-5.9L1.5 7.8l5.9-.8z" />
  </svg>
);
