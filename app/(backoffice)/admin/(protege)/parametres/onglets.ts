/**
 * Les onglets de la page Paramètres.
 *
 * À part du panneau, qui s'exécute dans le navigateur : la page, côté
 * serveur, s'en sert pour valider l'onglet demandé dans l'adresse, et une
 * constante exportée par un module client ne lui arriverait pas telle quelle.
 */
export type Onglet = 'compte' | 'entreprise' | 'utilisateurs' | 'emails' | 'integrations';

export const ONGLETS: { id: Onglet; libelle: string }[] = [
  { id: 'compte', libelle: 'Mon compte' },
  { id: 'entreprise', libelle: 'Mon entreprise' },
  { id: 'utilisateurs', libelle: 'Utilisateurs' },
  { id: 'emails', libelle: 'E-mails' },
  { id: 'integrations', libelle: 'Intégrations' },
];
