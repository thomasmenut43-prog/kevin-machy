'use client';

import type React from 'react';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import { encoderImage, ImageIllisible } from '@/lib/encoder-images';
import { LARGEURS } from '@/lib/largeurs-medias';
import { urlMedia, type Dossier, type Media } from '@/lib/modeles';
import {
  actionCompterDossier,
  actionCreerDossierNomLibre,
  actionDeplacerDossier,
  actionDupliquerDossier,
  actionEnvoyer,
  actionRangerPlusieurs,
  actionSupprimerPlusieurs,
  actionMajMedia,
  actionRangerMedia,
  actionRenommerDossier,
  actionSupprimerDossier,
  actionRemplacerMedia,
  actionSupprimerMedia,
  type EtatMedia,
} from './actions';
import m from './mediatheque.module.css';

const VIDE: EtatMedia = {};

/** Combien de vignettes le serveur dessine avant qu'on en demande plus. */
const PAR_FOURNEE = 48;

/** La vue choisie, gardée dans ce navigateur d'une visite à l'autre. */
const CLE_VUE = 'bo_mediatheque_vue';

export function Mediatheque({
  medias,
  dossiers,
  usages,
}: {
  medias: Media[];
  dossiers: Dossier[];
  /** Où sert chaque image : les pages, « (brouillon) » si elle n'y est qu'en préparation. */
  usages: Record<number, string[]>;
}) {
  /*
   * Grille ou liste. La grille montre les photos ; la liste montre ce qu'on
   * en fait : le format et surtout les pages où chacune apparaît, pour savoir
   * avant de supprimer (demandé par Thomas le 30 novembre 2026). Préférence
   * d'affichage : rangée dans ce navigateur seulement.
   */
  const [vue, setVue] = useState<'grille' | 'liste'>('grille');
  useEffect(() => {
    try {
      const gardee = localStorage.getItem(CLE_VUE);
      if (gardee === 'grille' || gardee === 'liste') setVue(gardee);
    } catch {
      // Stockage indisponible (navigation privée) : la grille, par défaut.
    }
  }, []);
  const choisirVue = (v: 'grille' | 'liste') => {
    setVue(v);
    try {
      localStorage.setItem(CLE_VUE, v);
    } catch {
      // Sans stockage, le choix vaut pour cette visite.
    }
  };

  const [ouverte, setOuverte] = useState<Media | null>(null);
  // null : toutes les images. 0 : celles qui ne sont rangées nulle part.
  const [filtre, setFiltre] = useState<number | null>(null);
  const [montrees, setMontrees] = useState(PAR_FOURNEE);
  const [choisies, setChoisies] = useState<Set<number>>(new Set());
  const [aSupprimer, setASupprimer] = useState(false);
  const [ajout, setAjout] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  // Ce qui est en train d'être glissé : l'image saisie, ou toute la sélection
  // si elle en fait partie.
  const glisse = useRef<number[]>([]);

  /*
   * Le clic droit sur une image : la remplacer ou la supprimer, sans passer
   * par la sélection. Demandé par Kevin le 30 novembre 2026.
   *
   * La suppression se confirme dans le menu lui-même, pas dans une boîte du
   * navigateur. Et elle reste refusée pour une image qui sert encore : le
   * serveur le vérifie (`actionSupprimerMedia`), le menu le dit.
   */
  const [menuImage, setMenuImage] = useState<{
    media: Media;
    x: number;
    y: number;
    confirmer?: boolean;
  } | null>(null);
  const choixFichier = useRef<HTMLInputElement>(null);
  const aRemplacerId = useRef<number | null>(null);

  useEffect(() => {
    if (!menuImage) return;
    const fermer = () => setMenuImage(null);
    const touche = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') fermer();
    };
    document.addEventListener('click', fermer);
    document.addEventListener('keydown', touche);
    window.addEventListener('scroll', fermer, true);
    return () => {
      document.removeEventListener('click', fermer);
      document.removeEventListener('keydown', touche);
      window.removeEventListener('scroll', fermer, true);
    };
  }, [menuImage]);

  const ouvrirMenu = (ev: React.MouseEvent, media: Media) => {
    ev.preventDefault();
    // Posé sous le curseur, mais jamais hors de l'écran.
    setMenuImage({
      media,
      x: Math.min(ev.clientX, window.innerWidth - 240),
      y: Math.min(ev.clientY, window.innerHeight - 170),
    });
  };

  /** La photo choisie remplace celle de l'image, sous le même numéro (voir `remplacerMedia`). */
  const remplacer = (fichier: File) => {
    const id = aRemplacerId.current;
    aRemplacerId.current = null;
    if (id === null) return;
    setMessage('Remplacement en cours…');
    demarrer(async () => {
      let image;
      try {
        image = await encoderImage(fichier, LARGEURS);
      } catch (erreur) {
        setMessage(
          erreur instanceof ImageIllisible
            ? 'Ce fichier n’est pas une image lisible : JPEG, PNG, WebP ou AVIF.'
            : 'La photo n’a pas pu être préparée dans le navigateur.',
        );
        return;
      }
      const donnees = new FormData();
      donnees.set('img0.principal', image.principal, '0.webp');
      donnees.set('img0.largeur', String(image.largeur));
      donnees.set('img0.hauteur', String(image.hauteur));
      donnees.set('img0.octets', String(image.octets));
      donnees.set('img0.variantes', image.variantes.map((v) => v.largeur).join(','));
      for (const v of image.variantes) donnees.set(`img0.v${v.largeur}`, v.blob, `0-${v.largeur}.webp`);
      try {
        const r = await actionRemplacerMedia(id, donnees);
        setMessage(r.erreur ?? 'Photo remplacée, partout où elle sert sur le site.');
      } catch {
        setMessage('Le remplacement n’a pas abouti. Réessayez dans un instant.');
      }
    });
  };

  const basculer = (id: number) =>
    setChoisies((avant) => {
      const suite = new Set(avant);
      if (suite.has(id)) suite.delete(id);
      else suite.add(id);
      return suite;
    });

  const ranger = (ids: number[], dossierId: number | null) =>
    demarrer(async () => {
      const r = await actionRangerPlusieurs(ids, dossierId);
      setChoisies(new Set());
      setMessage(
        `${r.deplacees} image${r.deplacees > 1 ? 's' : ''} déplacée${r.deplacees > 1 ? 's' : ''}.`,
      );
    });

  const visibles =
    filtre === null
      ? medias
      : medias.filter((x) => (filtre === 0 ? !x.dossierId : x.dossierId === filtre));

  /*
   * On ne dessine pas tout d'un coup.
   *
   * Cette page est reconstruite entièrement à chaque visite — elle est
   * `force-dynamic`, et pour cause : une médiathèque en cache montrerait l'état
   * d'hier. Avec cent quinze images, elle créait plus de mille éléments, trois
   * fois les autres écrans du BackOffice.
   *
   * Or un Worker gratuit dispose de dix millisecondes de calcul par requête.
   * Kevin a reçu une erreur 1102 — « ressources dépassées » — en ouvrant un
   * onglet, là où la même page s'affichait sans broncher pour quelqu'un
   * d'autre. Ce n'était pas aléatoire : c'était une marge trop fine, et elle
   * se resserre à chaque photographie ajoutée.
   *
   * Quarante-huit vignettes remplissent déjà plus d'un écran. Le reste vient à
   * la demande, rendu par le navigateur du visiteur et non par le Worker.
   */
  const affichees = visibles.slice(0, montrees);

  // Changer de dossier remet le compteur à zéro : sans ça, revenir sur « toutes
  // les images » après avoir tout déplié redessinerait tout.
  useEffect(() => setMontrees(PAR_FOURNEE), [filtre]);
  const aRemplacer = visibles.filter((x) => x.aRemplacer).length;
  const sansDossier = medias.filter((x) => !x.dossierId).length;

  // Le titre de la section dit où l'on regarde : toutes les images, celles
  // laissées de côté, ou le contenu d'un dossier ouvert.
  const titreImages =
    filtre === null
      ? 'Toutes les images'
      : filtre === 0
        ? 'Images non rangées'
        : (dossiers.find((d) => d.id === filtre)?.nom ?? 'Images');

  // Trois aperçus par dossier : de quoi reconnaître son contenu sans l'ouvrir.
  const apercus = new Map<number | null, Media[]>();
  for (const media of medias) {
    const cle = media.dossierId ?? null;
    const liste = apercus.get(cle) ?? [];
    if (liste.length < 3) apercus.set(cle, [...liste, media]);
  }

  return (
    <>

      {/* Le formulaire prenait la moitié de l'écran en permanence pour un geste
          qu'on fait de temps en temps : il s'ouvre maintenant à la demande. */}
      {ajout ? (
        <div
          className="bo-modale-fond"
          onMouseDown={(ev) => {
            if (ev.target === ev.currentTarget) setAjout(false);
          }}
        >
          <div className="bo-modale" role="dialog" aria-modal="true" aria-label="Ajouter des images">
            <div className="bo-modale-tete">
              <div>
                <h2>Ajouter des images</h2>
                <p>Chacune est redimensionnée en quatre largeurs à l&rsquo;envoi.</p>
              </div>
              <button
                type="button"
                className="bo-modale-fermer"
                onClick={() => setAjout(false)}
                title="Fermer"
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
                <span className="visuellement-cache">Fermer</span>
              </button>
            </div>
            <div className="bo-modale-corps">
              <FormulaireEnvoi
                dossiers={dossiers}
                dossierChoisi={filtre}
                onFini={() => setAjout(false)}
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Deux sections nommées plutôt qu'une suite de blocs : on range des
          dossiers, puis on regarde des images. L'action est posée près de ce
          qu'elle ajoute, et non en tête de page où elle flottait seule. */}
      <h2 className={m.sectionTitre}>Dossiers</h2>

      <Dossiers
        dossiers={dossiers}
        filtre={filtre}
        onFiltrer={setFiltre}
        total={medias.length}
        sansDossier={sansDossier}
        apercus={apercus}
        onDeposer={(dossierId) => {
          if (glisse.current.length) ranger(glisse.current, dossierId);
          glisse.current = [];
        }}
      />

      <div className={m.sectionTete}>
        <h2 className={m.sectionTitre}>
          {titreImages}
          <span className={m.compte}>
            {visibles.length} image{visibles.length > 1 ? 's' : ''}
          </span>
        </h2>
        <div className={m.outilsImages}>
          <div className={m.vues} role="group" aria-label="Affichage des images">
            <button
              type="button"
              aria-pressed={vue === 'grille'}
              title="Afficher en grille"
              onClick={() => choisirVue('grille')}
            >
              <IconeGrille />
              <span>Grille</span>
            </button>
            <button
              type="button"
              aria-pressed={vue === 'liste'}
              title="Afficher en liste"
              onClick={() => choisirVue('liste')}
            >
              <IconeListe />
              <span>Liste</span>
            </button>
          </div>
          <button type="button" className="bo-bouton" onClick={() => setAjout(true)}>
            Ajouter des images
          </button>
        </div>
      </div>

      {message ? (
        <p className={m.succes} role="status">
          {message}
        </p>
      ) : null}

      {aRemplacer > 0 ? (
        <p className={m.avertissement}>
          {aRemplacer} image{aRemplacer > 1 ? 's' : ''} d’attente à remplacer avant la mise en
          ligne.
        </p>
      ) : null}

      {visibles.length === 0 ? (
        <p className="bo-aide">
          {medias.length === 0
            ? 'La médiathèque est vide. Déposez vos premières images pour pouvoir les utiliser dans l’éditeur.'
            : 'Ce dossier est vide. Déplacez-y des images depuis leur fiche.'}
        </p>
      ) : vue === 'liste' ? (
        <ul className={m.liste}>
          <li className={m.listeTete} aria-hidden="true">
            <span />
            <span>Image</span>
            <span>Format</span>
            <span>Utilisée sur</span>
          </li>
          {affichees.map((media) => {
            const ou = usages[media.id] ?? [];
            return (
              <li
                key={media.id}
                data-choisie={choisies.has(media.id) ? '' : undefined}
                draggable
                onDragStart={() => {
                  glisse.current = choisies.has(media.id) ? [...choisies] : [media.id];
                }}
                onDragEnd={() => {
                  glisse.current = [];
                }}
                onContextMenu={(ev) => ouvrirMenu(ev, media)}
              >
                <label className={m.cocheLigne}>
                  <input
                    type="checkbox"
                    checked={choisies.has(media.id)}
                    onChange={() => basculer(media.id)}
                  />
                  <span className="visuellement-cache">Sélectionner cette image</span>
                </label>
                <button type="button" className={m.ligne} onClick={() => setOuverte(media)}>
                  <span className={m.ligneImage}>
                    {media.tailles.length ? (
                      <img src={urlMedia(media.tailles[0].fichier)} alt="" loading="lazy" />
                    ) : (
                      <span className={m.enAttente} aria-hidden="true" />
                    )}
                    <span className={m.ligneTexte}>
                      <span className={m.ligneAlt}>{media.alt}</span>
                      {media.aRemplacer ? (
                        <span className={m.ligneMarque}>
                          {media.tailles.length ? 'à remplacer' : 'cadre vide, à remplacer'}
                        </span>
                      ) : null}
                    </span>
                  </span>
                  <span className={m.ligneFormat}>
                    {media.largeur && media.hauteur ? `${media.largeur} × ${media.hauteur}` : '—'}
                  </span>
                  <span className={m.ligneUsage} data-libre={ou.length ? undefined : ''}>
                    {ou.length ? ou.join(', ') : 'Nulle part'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className={m.grille}>
          {affichees.map((media) => (
            <li
              key={media.id}
              data-choisie={choisies.has(media.id) ? '' : undefined}
              draggable
              onDragStart={() => {
                // Glisser une image sélectionnée emporte toute la sélection :
                // c'est ce qu'on attend quand on en a coché douze.
                glisse.current = choisies.has(media.id) ? [...choisies] : [media.id];
              }}
              onDragEnd={() => {
                glisse.current = [];
              }}
              onContextMenu={(ev) => ouvrirMenu(ev, media)}
            >
              <label className={m.coche}>
                <input
                  type="checkbox"
                  checked={choisies.has(media.id)}
                  onChange={() => basculer(media.id)}
                />
                <span className="visuellement-cache">Sélectionner cette image</span>
              </label>

              <button type="button" className={m.vignette} onClick={() => setOuverte(media)}>
                {/* Un emplacement en attente n'a aucun fichier : sa ligne existe
                    pour que le manque se voie, et elle pointe vers un nom qui
                    n'a jamais été écrit. Lui demander une vignette rendait
                    l'icône d'image cassée du navigateur — ce qui donnait à
                    croire que l'image était abîmée, alors qu'elle n'existe pas
                    encore. On dessine le cadre nous-mêmes. */}
                {media.tailles.length ? (
                  <img src={urlMedia(media.tailles[0].fichier)} alt="" loading="lazy" />
                ) : (
                  <span className={m.enAttente} aria-hidden="true" />
                )}
                <span className={m.legende}>{media.alt}</span>
                {media.aRemplacer ? <span className={m.marque}>à remplacer</span> : null}
              </button>
            </li>
          ))}
        </ul>
      )}

      {affichees.length < visibles.length ? (
        <button
          type="button"
          className={`bo-bouton bo-bouton-discret ${m.voirPlus}`}
          onClick={() => setMontrees((n) => n + PAR_FOURNEE)}
        >
          Voir les {Math.min(PAR_FOURNEE, visibles.length - affichees.length)} suivantes
          <span className={m.reste}>
            {affichees.length} sur {visibles.length}
          </span>
        </button>
      ) : null}

      {/* La barre n'apparaît que s'il y a quelque chose à faire : une barre
          vide en permanence occupe l'écran sans rien dire. */}
      {choisies.size ? (
        <div className={m.barreChoix} role="region" aria-label="Images sélectionnées">
          <strong>
            {choisies.size} image{choisies.size > 1 ? 's' : ''} sélectionnée
            {choisies.size > 1 ? 's' : ''}
          </strong>

          {aSupprimer ? (
            <>
              <span className={m.barreAlerte}>
                Supprimer définitivement ? Les fichiers et leurs vignettes partent du serveur.
              </span>
              <button
                type="button"
                className={m.barreDanger}
                disabled={enCours}
                onClick={() =>
                  demarrer(async () => {
                    const r = await actionSupprimerPlusieurs([...choisies]);
                    setChoisies(new Set());
                    setASupprimer(false);
                    setMessage(
                      r.erreur ??
                        `${r.supprimees} image${r.supprimees > 1 ? 's' : ''} supprimée${
                          r.supprimees > 1 ? 's' : ''
                        }.`,
                    );
                  })
                }
              >
                Oui, supprimer
              </button>
              <button type="button" onClick={() => setASupprimer(false)}>
                Annuler
              </button>
            </>
          ) : (
            <>
              <label>
                Déplacer vers
                <select
                  value=""
                  disabled={enCours}
                  onChange={(ev) => {
                    if (ev.target.value === '') return;
                    ranger([...choisies], ev.target.value === '0' ? null : Number(ev.target.value));
                  }}
                >
                  <option value="">Choisir…</option>
                  <option value="0">Aucun dossier</option>
                  {dossiers.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.nom}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className={m.barreDanger} onClick={() => setASupprimer(true)}>
                Supprimer
              </button>
              <button type="button" onClick={() => setChoisies(new Set())}>
                Tout désélectionner
              </button>
            </>
          )}
        </div>
      ) : null}

      {menuImage ? (
        <div
          className={m.menuDossier}
          style={{ top: menuImage.y, left: menuImage.x }}
          role="menu"
          aria-label={`Image : ${menuImage.media.alt}`}
          onClick={(ev) => ev.stopPropagation()}
        >
          {menuImage.confirmer ? (
            <>
              <span className={m.menuNote}>
                Supprimer définitivement cette image ? Ses fichiers partent du serveur.
              </span>
              <button
                type="button"
                role="menuitem"
                className={m.menuDanger}
                disabled={enCours}
                onClick={() => {
                  const id = menuImage.media.id;
                  setMenuImage(null);
                  demarrer(async () => {
                    const r = await actionSupprimerMedia(id);
                    setMessage(
                      r.erreur
                        ? `Image conservée. ${r.erreur} Retirez-la d’abord de ces pages, ou remplacez-la.`
                        : 'Image supprimée.',
                    );
                  });
                }}
              >
                Oui, supprimer
              </button>
              <button type="button" role="menuitem" onClick={() => setMenuImage(null)}>
                Annuler
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  aRemplacerId.current = menuImage.media.id;
                  setMenuImage(null);
                  choixFichier.current?.click();
                }}
              >
                {menuImage.media.aRemplacer ? 'Remplacer l’image d’attente…' : 'Remplacer la photo…'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOuverte(menuImage.media);
                  setMenuImage(null);
                }}
              >
                Ouvrir la fiche
              </button>
              <button
                type="button"
                role="menuitem"
                className={m.menuDanger}
                onClick={() => setMenuImage({ ...menuImage, confirmer: true })}
              >
                Supprimer
              </button>
            </>
          )}
        </div>
      ) : null}

      {/* Le choix du fichier de remplacement, déclenché par le menu. */}
      <input
        ref={choixFichier}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/avif"
        hidden
        onChange={(ev) => {
          const fichier = ev.target.files?.[0];
          ev.target.value = '';
          if (fichier) remplacer(fichier);
          else aRemplacerId.current = null;
        }}
      />

      {ouverte ? (
        <Fiche
          media={ouverte}
          dossiers={dossiers}
          usages={usages[ouverte.id] ?? []}
          onFermer={() => setOuverte(null)}
        />
      ) : null}
    </>
  );
}

/**
 * Le rail des dossiers.
 *
 * Un dossier n'est qu'un filtre : une image rangée reste visible dans « Toutes
 * les images », et supprimer un dossier ne supprime rien. C'est ce qui permet
 * de réorganiser sans risque.
 *//**
 * Les dossiers, comme dans un explorateur de fichiers.
 *
 * Cliquer la chemise entre dedans ; cliquer le nom le renomme sur place ; le
 * clic droit ouvre le menu qui déplace, duplique ou supprime. Un dossier se
 * glisse dans un autre, et les images se glissent dedans : les deux gestes se
 * ressemblent parce qu'ils font la même chose — ranger.
 */
function Dossiers({
  dossiers,
  filtre,
  onFiltrer,
  total,
  sansDossier,
  apercus,
  onDeposer,
}: {
  dossiers: Dossier[];
  filtre: number | null;
  onFiltrer: (v: number | null) => void;
  total: number;
  sansDossier: number;
  apercus: Map<number | null, Media[]>;
  onDeposer: (dossierId: number | null) => void;
}) {
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, demarrer] = useTransition();
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null);
  const [renomme, setRenomme] = useState<number | null>(null);
  const [confirme, setConfirme] = useState<{ id: number; images: number } | null>(null);
  const [survole, setSurvole] = useState<number | null>(null);
  // Le dossier en cours de glissement, s'il y en a un.
  const dossierGlisse = useRef<number | null>(null);

  const courant = dossiers.find((d) => d.id === filtre) ?? null;

  // Le chemin jusqu'à la racine, pour le fil d'Ariane.
  const chemin: Dossier[] = [];
  for (let d = courant; d; d = dossiers.find((x) => x.id === d!.parentId) ?? null) chemin.unshift(d);

  // À la racine on montre les dossiers de premier niveau ; dans un dossier,
  // ses sous-dossiers.
  const parent = filtre && filtre > 0 ? filtre : null;
  const visibles = dossiers.filter((d) => d.parentId === parent);

  // Les descendants d'un dossier ne peuvent pas l'accueillir.
  const descendants = (id: number): number[] => {
    const enfants = dossiers.filter((d) => d.parentId === id);
    return [id, ...enfants.flatMap((e) => descendants(e.id))];
  };

  const fermerMenu = () => setMenu(null);

  useEffect(() => {
    if (!menu) return;
    document.addEventListener('click', fermerMenu);
    return () => document.removeEventListener('click', fermerMenu);
  }, [menu]);

  /**
   * Crée le dossier sur-le-champ, puis ouvre son nom en écriture.
   *
   * Comme dans un explorateur de fichiers : le dossier existe d'abord, avec un
   * nom d'attente tout sélectionné, et on le remplace en tapant. Demander le
   * nom avant de créer oblige à décider avant de voir, et fait perdre le geste
   * à qui voulait juste un dossier de plus.
   */
  const creer = () =>
    demarrer(async () => {
      setErreur(null);
      const r = await actionCreerDossierNomLibre(parent);
      if (r.erreur) return setErreur(r.erreur);
      if (r.id) setRenomme(r.id);
    });

  const renommer = (id: number, valeur: string) =>
    demarrer(async () => {
      setRenomme(null);
      const r = await actionRenommerDossier(id, valeur);
      if (r.erreur) setErreur(r.erreur);
    });

  return (
    <div className={m.dossiers}>
      {/* Le fil d'Ariane remplace le rail dès qu'on est entré quelque part. */}
      {filtre !== null ? (
        <div className={m.chemin}>
          <button type="button" onClick={() => onFiltrer(null)}>
            Toutes les images
          </button>
          {chemin.map((d, i) => (
            <span key={d.id}>
              <span aria-hidden="true">›</span>
              {i === chemin.length - 1 ? (
                <strong>{d.nom}</strong>
              ) : (
                <button type="button" onClick={() => onFiltrer(d.id)}>
                  {d.nom}
                </button>
              )}
            </span>
          ))}
          {filtre === 0 ? (
            <span>
              <span aria-hidden="true">›</span>
              <strong>Non rangées</strong>
            </span>
          ) : null}
        </div>
      ) : null}

      {filtre !== 0 ? (
        <ul className={m.dossiersGrille}>
          {visibles.map((d) => (
            <li
              key={d.id}
              data-survole={survole === d.id ? '' : undefined}
              draggable={renomme !== d.id}
              onDragStart={(ev) => {
                ev.stopPropagation();
                dossierGlisse.current = d.id;
              }}
              onDragEnd={() => {
                dossierGlisse.current = null;
              }}
              onDragOver={(ev) => {
                ev.preventDefault();
                setSurvole(d.id);
              }}
              onDragLeave={() => setSurvole((n) => (n === d.id ? null : n))}
              onDrop={(ev) => {
                ev.preventDefault();
                setSurvole(null);
                const glisse = dossierGlisse.current;
                dossierGlisse.current = null;

                // Un dossier lâché sur un dossier s'y range ; sinon ce sont
                // des images qui arrivent.
                if (glisse && glisse !== d.id) {
                  demarrer(async () => {
                    const r = await actionDeplacerDossier(glisse, d.id);
                    if (r.erreur) setErreur(r.erreur);
                  });
                  return;
                }
                onDeposer(d.id);
              }}
              onContextMenu={(ev) => {
                ev.preventDefault();
                setMenu({ id: d.id, x: ev.clientX, y: ev.clientY });
              }}
            >
              <button
                type="button"
                onClick={() => onFiltrer(d.id)}
                onDoubleClick={() => onFiltrer(d.id)}
              >
                <Chemise apercus={apercus.get(d.id) ?? []} />

                {renomme === d.id ? (
                  <input
                    className={m.renommer}
                    defaultValue={d.nom}
                    maxLength={60}
                    autoFocus
                    // Le nom arrive sélectionné : taper le remplace, comme
                    // partout ailleurs quand on renomme un dossier.
                    onFocus={(ev) => ev.target.select()}
                    onClick={(ev) => ev.stopPropagation()}
                    onBlur={(ev) => renommer(d.id, ev.target.value)}
                    onKeyDown={(ev) => {
                      ev.stopPropagation();
                      if (ev.key === 'Enter') renommer(d.id, (ev.target as HTMLInputElement).value);
                      if (ev.key === 'Escape') setRenomme(null);
                    }}
                  />
                ) : (
                  <strong
                    className={m.nomDossier}
                    title="Cliquer pour renommer"
                    onClick={(ev) => {
                      // Le nom renomme, la chemise ouvre : deux gestes
                      // distincts sur la même tuile, comme dans un
                      // explorateur de fichiers.
                      ev.stopPropagation();
                      setRenomme(d.id);
                    }}
                  >
                    {d.nom}
                  </strong>
                )}

                <span>
                  {d.images} image{d.images > 1 ? 's' : ''}
                </span>
              </button>
            </li>
          ))}

          {sansDossier > 0 && filtre === null && dossiers.length > 0 ? (
            <li
              data-survole={survole === 0 ? '' : undefined}
              onDragOver={(ev) => {
                ev.preventDefault();
                setSurvole(0);
              }}
              onDragLeave={() => setSurvole((n) => (n === 0 ? null : n))}
              onDrop={(ev) => {
                ev.preventDefault();
                setSurvole(null);
                dossierGlisse.current = null;
                onDeposer(null);
              }}
            >
              <button type="button" onClick={() => onFiltrer(0)}>
                <Chemise apercus={apercus.get(null) ?? []} vide />
                <strong>Non rangées</strong>
                <span>
                  {sansDossier} image{sansDossier > 1 ? 's' : ''}
                </span>
              </button>
            </li>
          ) : null}

          <li>
            {/* Pas de classe propre : la tuile emprunte celle des dossiers,
                elle est faite du même bois. */}
            <button type="button" disabled={enCours} onClick={creer}>
              {/* Le « + » occupe la bande d'une chemise : sans elle, son
                  libellé flottait trente pixels plus haut que les noms de
                  dossier, et la rangée paraissait bancale. */}
              <span className={m.bandeIcone}>
                <IconeDossierPlus />
              </span>
              <strong>Nouveau dossier</strong>
              <span>
                {filtre === null
                  ? `${total} image${total > 1 ? 's' : ''} en tout`
                  : `dans ${courant?.nom ?? ''}`}
              </span>
            </button>
          </li>
        </ul>
      ) : null}

      {erreur ? (
        <p className="bo-erreur" role="alert">
          {erreur}
        </p>
      ) : null}

      {/* Le menu du clic droit, posé sous le curseur. */}
      {menu ? (
        <div
          className={m.menuDossier}
          style={{ top: menu.y, left: menu.x }}
          role="menu"
          onClick={(ev) => ev.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setRenomme(menu.id);
              fermerMenu();
            }}
          >
            Renommer
          </button>

          <label>
            Déplacer vers
            <select
              defaultValue=""
              onChange={(ev) => {
                const cible = ev.target.value === 'racine' ? null : Number(ev.target.value);
                const id = menu.id;
                fermerMenu();
                demarrer(async () => {
                  const r = await actionDeplacerDossier(id, cible);
                  if (r.erreur) setErreur(r.erreur);
                });
              }}
            >
              <option value="">Choisir…</option>
              <option value="racine">La racine</option>
              {dossiers
                .filter((d) => !descendants(menu.id).includes(d.id))
                .map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nom}
                  </option>
                ))}
            </select>
          </label>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = menu.id;
              fermerMenu();
              demarrer(async () => {
                const images = await actionCompterDossier(id);
                setConfirme({ id, images });
              });
            }}
          >
            Dupliquer
          </button>

          <button
            type="button"
            role="menuitem"
            className={m.menuDanger}
            onClick={() => {
              const id = menu.id;
              fermerMenu();
              demarrer(async () => {
                await actionSupprimerDossier(id);
                if (filtre === id) onFiltrer(null);
              });
            }}
          >
            Supprimer le dossier
          </button>
        </div>
      ) : null}

      {/* Dupliquer recopie les fichiers : on annonce le prix avant. */}
      {confirme ? (
        <div className={m.dossierActions} role="alertdialog">
          <span>
            Dupliquer ce dossier recopiera {confirme.images} image
            {confirme.images > 1 ? 's' : ''} sur le serveur.
          </span>
          <button
            type="button"
            className="bo-bouton"
            disabled={enCours}
            onClick={() => {
              const id = confirme.id;
              setConfirme(null);
              demarrer(async () => {
                await actionDupliquerDossier(id);
              });
            }}
          >
            Dupliquer
          </button>
          <button type="button" onClick={() => setConfirme(null)}>
            Annuler
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Chemise({ apercus, vide }: { apercus: Media[]; vide?: boolean }) {
  return (
    <span className={m.chemise} data-vide={vide ? '' : undefined} aria-hidden="true">
      <span className={m.chemiseLanguette} />
      <span className={m.chemiseDos} />

      <span className={m.chemisePhotos}>
        {apercus.map((media, i) => (
          <span key={media.id} className={m.chemisePhoto} style={{ '--i': i } as React.CSSProperties}>
            <img src={urlMedia(media.tailles[0]?.fichier ?? media.fichier)} alt="" loading="lazy" />
            <span className={m.chemisePhotoVoile} />
            <span className={m.chemisePhotoNom}>{media.alt}</span>
          </span>
        ))}
      </span>

      <span className={m.chemiseFace} />
      {/* Le reflet du carton : une diagonale claire, qui suit la face. */}
      <span className={m.chemiseReflet} />
    </span>
  );
}

/** Le même, ouvert par une croix : on y range ce qui n'existe pas encore. */
function IconeDossierPlus() {
  return (
    <svg viewBox="0 0 48 40" aria-hidden="true" className={m.dossierIcone}>
      <path
        d="M2 8a3 3 0 0 1 3-3h12l4 5h24a3 3 0 0 1 3 3v22a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3z"
        fill="none"
        stroke="var(--bo-bord)"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeDasharray="4 3"
      />
      <path
        d="M24 17v12M18 23h12"
        stroke="var(--bo-texte-3)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * L'état est passé, plus lu par `useFormStatus`.
 *
 * Le formulaire ne se soumet plus directement : il encode d'abord les images
 * dans le navigateur, et ce temps-là doit se voir. `useFormStatus` ne connaît
 * que l'aller-retour serveur, donc il resterait muet pendant le plus long.
 */
type Progression = { fait: number; total: number };
type Bilan = { envoyees: number; echecs: { nom: string; raison: string }[] };

function BoutonEnvoi({ progression }: { progression: Progression | null }) {
  const libelle = !progression
    ? 'Envoyer'
    : progression.total > 1
      ? `Envoi ${progression.fait + 1} sur ${progression.total}…`
      : 'Envoi…';
  return (
    <button className="bo-bouton" type="submit" disabled={progression !== null}>
      {libelle}
    </button>
  );
}

function FormulaireEnvoi({
  dossiers,
  dossierChoisi,
  onFini,
}: {
  dossiers: Dossier[];
  dossierChoisi: number | null;
  onFini: () => void;
}) {
  const [noms, setNoms] = useState<string[]>([]);
  const [progression, setProgression] = useState<Progression | null>(null);
  const [bilan, setBilan] = useState<Bilan | null>(null);
  const [erreurLocale, setErreurLocale] = useState<string | null>(null);

  // L'envoi entièrement réussi referme la fenêtre : rester devant un
  // formulaire vide ne dit pas si quelque chose est arrivé. S'il reste des
  // refus, elle reste ouverte pour qu'on les lise.
  useEffect(() => {
    if (!bilan?.envoyees || bilan.echecs.length) return;
    const minuteur = setTimeout(onFini, 900);
    return () => clearTimeout(minuteur);
  }, [bilan, onFini]);

  /**
   * Les images sont réduites ici, dans le navigateur, puis envoyées **une par
   * une**.
   *
   * Elles partaient toutes dans un seul formulaire. Pour un photographe, dix
   * photos font vite plusieurs dizaines de mégaoctets : l'envoi dépassait le
   * plafond des actions serveur et la mémoire du Worker, et Next affichait sa
   * page « Recharger » — sans dire quelle photo, ni pourquoi. Constaté le
   * 25 novembre 2026, dix essais de suite.
   *
   * Une photo par requête tient toujours dans les limites, montre où l'on en
   * est, et un refus n'emporte plus les autres : le bilan dit lesquelles sont
   * passées.
   */
  async function soumettre(evenement: React.FormEvent<HTMLFormElement>) {
    evenement.preventDefault();
    if (progression) return;

    const formulaire = evenement.currentTarget;
    const saisie = new FormData(formulaire);
    const fichiers = [...(saisie.getAll('fichiers') as File[])].filter((f) => f.size > 0);
    const alt = String(saisie.get('alt') ?? '').trim();

    if (!fichiers.length) {
      setErreurLocale('Choisissez au moins une image.');
      return;
    }
    // Vérifié ici aussi : sans description, inutile de préparer dix photos
    // pour les voir toutes refusées.
    if (!alt) {
      setErreurLocale('Le texte alternatif est obligatoire : sans lui, ni référencement ni accessibilité.');
      return;
    }

    setErreurLocale(null);
    setBilan(null);

    let envoyees = 0;
    const echecs: Bilan['echecs'] = [];

    for (const [rang, fichier] of fichiers.entries()) {
      setProgression({ fait: rang, total: fichiers.length });

      let image;
      try {
        image = await encoderImage(fichier, LARGEURS);
      } catch (erreur) {
        echecs.push({
          nom: fichier.name,
          raison:
            erreur instanceof ImageIllisible
              ? 'image illisible — JPEG, PNG, WebP ou AVIF'
              : 'préparation impossible dans le navigateur',
        });
        continue;
      }

      const donnees = new FormData();
      donnees.set('alt', alt);
      if (saisie.get('aRemplacer')) donnees.set('aRemplacer', 'on');
      if (saisie.get('dossier')) donnees.set('dossier', String(saisie.get('dossier')));
      donnees.set('numero', String(rang + 1));
      donnees.set('total', String(fichiers.length));
      donnees.set('combien', '1');
      donnees.set('img0.principal', image.principal, '0.webp');
      donnees.set('img0.largeur', String(image.largeur));
      donnees.set('img0.hauteur', String(image.hauteur));
      donnees.set('img0.octets', String(image.octets));
      donnees.set('img0.variantes', image.variantes.map((v) => v.largeur).join(','));
      for (const v of image.variantes) {
        donnees.set(`img0.v${v.largeur}`, v.blob, `0-${v.largeur}.webp`);
      }

      try {
        const r = await actionEnvoyer(VIDE, donnees);
        if (r.erreur) echecs.push({ nom: fichier.name, raison: r.erreur });
        else envoyees += r.envoyees ?? 0;
      } catch {
        // La requête elle-même n'a pas abouti : connexion coupée, serveur
        // tombé. On passe à la suivante plutôt que de tout perdre.
        echecs.push({ nom: fichier.name, raison: 'envoi interrompu — connexion ou serveur' });
      }
    }

    setProgression(null);
    if (envoyees) setNoms([]);
    setBilan({ envoyees, echecs });
  }

  return (
    <form className="bo-form" onSubmit={soumettre}>
      {erreurLocale ? (
        <p className="bo-erreur" role="alert">
          {erreurLocale}
        </p>
      ) : null}

      {bilan?.envoyees ? (
        <p className={m.succes} role="status">
          {bilan.envoyees} image{bilan.envoyees > 1 ? 's' : ''} ajoutée
          {bilan.envoyees > 1 ? 's' : ''}.
        </p>
      ) : null}

      {bilan?.echecs.length ? (
        <div className="bo-erreur" role="alert">
          <p>
            {bilan.echecs.length} image{bilan.echecs.length > 1 ? 's' : ''} non ajoutée
            {bilan.echecs.length > 1 ? 's' : ''} :
          </p>
          <ul>
            {bilan.echecs.map((e, i) => (
              <li key={i}>
                {e.nom} — {e.raison}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="bo-champ">
        <label htmlFor="fichiers">Fichiers</label>
        <input
          id="fichiers"
          name="fichiers"
          type="file"
          accept="image/jpeg,image/png,image/webp,image/avif"
          multiple
          required
          onChange={(ev) => setNoms([...(ev.target.files ?? [])].map((f) => f.name))}
        />
        <p className="bo-aide">
          JPEG, PNG, WebP ou AVIF, quel que soit leur poids. Chaque image est réduite ici,
          dans votre navigateur, puis envoyée une par une.
        </p>
        {noms.length ? (
          <p className="bo-aide">
            {noms.length} fichier{noms.length > 1 ? 's' : ''} : {noms.slice(0, 4).join(', ')}
            {noms.length > 4 ? '…' : ''}
          </p>
        ) : null}
      </div>

      <div className="bo-champ">
        <label htmlFor="alt">Texte alternatif</label>
        <input id="alt" name="alt" type="text" required />
        <p className="bo-aide">
          Décrivez ce qui se passe dans le cadre, jamais « photo de mariage ». Sert aux lecteurs
          d’écran et au référencement. Pour plusieurs images à la fois, il sera numéroté et vous
          pourrez l’affiner ensuite.
        </p>
      </div>

      {dossiers.length ? (
        <div className="bo-champ">
          <label htmlFor="dossier">Dossier</label>
          {/* Le dossier ouvert est proposé d'office : on dépose presque
              toujours des images dans le dossier qu'on regarde. */}
          <select id="dossier" name="dossier" defaultValue={dossierChoisi ?? ''}>
            <option value="">Aucun</option>
            {dossiers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.nom}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <label className={m.bascule}>
        <input type="checkbox" name="aRemplacer" />
        <span>Image d’attente, à remplacer avant la mise en ligne</span>
      </label>

      <BoutonEnvoi progression={progression} />
    </form>
  );
}

function Fiche({
  media,
  dossiers,
  usages,
  onFermer,
}: {
  media: Media;
  dossiers: Dossier[];
  usages: string[];
  onFermer: () => void;
}) {
  const [alt, setAlt] = useState(media.alt);
  const [legende, setLegende] = useState(media.legende ?? '');
  const [dossier, setDossier] = useState<number | null>(media.dossierId ?? null);
  const [message, setMessage] = useState<string | null>(null);
  const [confirme, setConfirme] = useState(false);
  const [enCours, demarrer] = useTransition();

  const enregistrer = () =>
    demarrer(async () => {
      const r = await actionMajMedia(media.id, alt, legende);
      setMessage(r.erreur ?? 'Enregistré.');
    });

  const supprimer = () =>
    demarrer(async () => {
      const r = await actionSupprimerMedia(media.id);
      if (r.erreur) {
        setMessage(r.erreur);
        setConfirme(false);
      } else {
        onFermer();
      }
    });

  return (
    <div className={m.voile} role="dialog" aria-modal="true" aria-label="Détail de l’image">
      <div className={m.fiche}>
        <div className={m.ficheTete}>
          <h2>Image</h2>
          <button type="button" onClick={onFermer} aria-label="Fermer">
            ✕
          </button>
        </div>

        <div className={m.ficheCorps}>
          <img src={urlMedia(media.tailles[1]?.fichier ?? media.fichier)} alt={media.alt} />

          <div className={m.ficheChamps}>
            {message ? (
              <p className={message === 'Enregistré.' ? m.succes : 'bo-erreur'} role="status">
                {message}
              </p>
            ) : null}

            <div className="bo-champ">
              <label htmlFor="fiche-alt">Texte alternatif</label>
              <input id="fiche-alt" type="text" value={alt} onChange={(ev) => setAlt(ev.target.value)} />
            </div>

            <div className="bo-champ">
              <label htmlFor="fiche-dossier">Dossier</label>
              {/* Le rangement prend effet tout de suite : c'est un
                  déplacement, pas une modification à enregistrer. */}
              <select
                id="fiche-dossier"
                value={dossier ?? ''}
                onChange={(ev) => {
                  const cible = ev.target.value ? Number(ev.target.value) : null;
                  setDossier(cible);
                  demarrer(async () => {
                    await actionRangerMedia(media.id, cible);
                    setMessage('Image rangée.');
                  });
                }}
              >
                <option value="">Aucun</option>
                {dossiers.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nom}
                  </option>
                ))}
              </select>
            </div>

            <div className="bo-champ">
              <label htmlFor="fiche-legende">Légende</label>
              <input
                id="fiche-legende"
                type="text"
                value={legende}
                onChange={(ev) => setLegende(ev.target.value)}
              />
              <p className="bo-aide">Facultative. Affichée sous l’image quand la section le prévoit.</p>
            </div>

            <dl className={m.infos}>
              <div>
                <dt>Dimensions</dt>
                <dd>
                  {media.largeur} × {media.hauteur} px
                </dd>
              </div>
              <div>
                <dt>Largeurs produites</dt>
                <dd>{media.tailles.map((t) => t.largeur).join(', ') || 'aucune'}</dd>
              </div>
              <div>
                <dt>Utilisée sur</dt>
                <dd>{usages.length ? usages.join(', ') : 'nulle part'}</dd>
              </div>
            </dl>

            <div className={m.ficheBoutons}>
              <button type="button" className="bo-bouton" onClick={enregistrer} disabled={enCours}>
                {enCours ? 'Enregistrement…' : 'Enregistrer'}
              </button>

              {confirme ? (
                <button type="button" className={m.danger} onClick={supprimer} disabled={enCours}>
                  Confirmer la suppression
                </button>
              ) : (
                <button
                  type="button"
                  className="bo-bouton bo-bouton-discret"
                  onClick={() => setConfirme(true)}
                  disabled={enCours}
                >
                  Supprimer
                </button>
              )}
            </div>

            {confirme ? (
              <p className="bo-aide">
                La suppression est définitive. Elle est refusée si l’image sert dans une page.
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Grille : quatre carrés, du même trait que les icônes du menu. */
function IconeGrille() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

/** Liste : trois lignes, chacune avec sa puce. */
function IconeListe() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 6h12M9 12h12M9 18h12" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="18" r="1" />
    </svg>
  );
}
