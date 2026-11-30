import { utilisateurConnecte } from '@/lib/auth';
import { lireSmtp } from '@/lib/courrier';
import { boiteDeKevin, listerMessages } from '@/lib/messages';
import { Messagerie } from './Messagerie';

export const metadata = { title: 'Messages' };
export const dynamic = 'force-dynamic';

export default async function PageMessages() {
  const [messages, utilisateur, boite, reglages] = await Promise.all([
    listerMessages(),
    utilisateurConnecte(),
    boiteDeKevin(),
    lireSmtp(),
  ]);
  const nonLus = messages.filter((m) => !m.lu).length;
  const administrateur = utilisateur?.role === 'administrateur';
  // L'identifiant de la boîte ne part vers le navigateur que pour un
  // administrateur : un éditeur ne voit pas la boîte, il n'a pas à le connaître.
  const moi = administrateur ? reglages.identifiant || reglages.expediteurEmail : '';

  return (
    <>
      <div>
        <h1 className="bo-titre">Messages</h1>
        <p className="bo-sous-titre">
          Les demandes reçues par le formulaire du site, enregistrées ici avant d’être envoyées
          par e-mail : une panne d’envoi n’en fait perdre aucune.
          {administrateur && moi ? ` Et votre boîte ${moi}, la même que sur votre téléphone.` : ''}
        </p>
      </div>

      <Messagerie
        demandes={{
          messages: messages.map((m) => ({ ...m, creeLe: m.creeLe.toISOString() })),
          nonLus,
          administrateur,
          boite,
        }}
        boiteActive={administrateur}
        moi={moi}
      />
    </>
  );
}
