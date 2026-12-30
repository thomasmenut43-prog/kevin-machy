import { headers } from 'next/headers';
import { estRobot } from '@/lib/audience';
import { ficheDuSite } from '@/lib/avis-google';

/**
 * Le guichet des avis Google.
 *
 * Chaque passage ici interroge Google, et Google compte. D'où trois retenues,
 * de la moins chère à la plus sûre : les robots n'ont rien, un même visiteur ne
 * peut pas insister, et le plafond mensuel de `lib/avis-google` arrête tout le
 * reste.
 *
 * La réponse est la même dans tous les cas, `{ fiche: null }` : la page garde
 * alors les avis saisis à la main, et le visiteur ne voit aucune panne.
 */

const PAR_HEURE = 20;

// En mémoire, comme celui du formulaire de contact. L'adresse n'est pas écrite.
let passages = new Map<string, number>();
let heure = 0;

function insiste(ip: string) {
  const courante = Math.floor(Date.now() / 3_600_000);
  // On repart d'une feuille blanche à chaque heure : la liste ne grossit pas.
  if (courante !== heure) {
    heure = courante;
    passages = new Map();
  }
  const n = (passages.get(ip) ?? 0) + 1;
  passages.set(ip, n);
  return n > PAR_HEURE;
}

export async function GET() {
  const entetes = await headers();
  // Sans adresse, on ne limite pas : tous les visiteurs partageraient le même
  // compte, et le plafond mensuel tient de toute façon.
  const ip = (entetes.get('x-forwarded-for') ?? '').split(',')[0].trim();
  const retenu = estRobot(entetes.get('user-agent') ?? '') || (ip !== '' && insiste(ip));

  const fiche = retenu ? null : await ficheDuSite().catch(() => null);

  // `no-store` n'est pas une précaution : garder un avis, même une minute,
  // sortirait des conditions de Google. Voir `lib/avis-google`.
  return Response.json({ fiche }, { headers: { 'Cache-Control': 'no-store' } });
}
