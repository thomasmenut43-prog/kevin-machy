import { actionParametres } from '../reglages/actions';
import { ONGLETS, type Onglet } from './onglets';
import { PanneauParametres } from './PanneauParametres';

export const metadata = { title: 'Paramètres' };
export const dynamic = 'force-dynamic';

export default async function PageParametres({
  searchParams,
}: {
  searchParams: Promise<{ onglet?: string }>;
}) {
  const [{ onglet }, donnees] = await Promise.all([searchParams, actionParametres()]);
  // Un onglet inconnu, ou réservé aux administrateurs, ramène au compte.
  const demande = ONGLETS.find((o) => o.id === onglet)?.id;
  const ongletInitial: Onglet =
    demande && (demande !== 'utilisateurs' || donnees.administrateur) ? demande : 'compte';

  return (
    <>
      <div>
        <h1 className="bo-titre">Paramètres</h1>
        <p className="bo-sous-titre">Les réglages qui valent pour tout le site.</p>
      </div>

      <PanneauParametres donneesInitiales={donnees} ongletInitial={ongletInitial} />
    </>
  );
}
