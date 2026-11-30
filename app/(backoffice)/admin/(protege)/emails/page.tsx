import { redirect } from 'next/navigation';

/**
 * La boîte mail a rejoint l'onglet Messages (30 novembre 2026). Cette adresse
 * reste pour les favoris et l'historique du navigateur : elle y mène.
 */
export default function PageBoiteMail() {
  redirect('/admin/messages/');
}
