import { listerDossiers, listerMedias, usagesParMedia } from '@/lib/medias';
import { Mediatheque } from './Mediatheque';

export const metadata = { title: 'Médiathèque' };
export const dynamic = 'force-dynamic';

export default async function PageMediatheque() {
  const [medias, dossiers, index] = await Promise.all([
    listerMedias(500),
    listerDossiers(),
    usagesParMedia(),
  ]);

  // Pour l'affichage : le nom de chaque page où l'image apparaît.
  const usages = Object.fromEntries(
    [...index].map(([id, liste]) => [
      id,
      liste.map((u) =>
        u.partout ? 'tout le site (logo du menu)' : `${u.titre}${u.brouillon ? ' (brouillon)' : ''}`,
      ),
    ]),
  );

  return (
    <>
      <div>
        <h1 className="bo-titre">Médiathèque</h1>
        <p className="bo-sous-titre">
          Vos photographies. Chaque image envoyée est redimensionnée en quatre largeurs, et le
          navigateur choisit celle qu’il lui faut.
        </p>
      </div>

      <Mediatheque medias={medias} dossiers={dossiers} usages={usages} />
    </>
  );
}
