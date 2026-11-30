import { redirect } from 'next/navigation';

/**
 * Les comptes vivent dans la page Paramètres, onglet Utilisateurs, depuis le
 * 30 novembre 2026. L'ancienne adresse y mène.
 */
export default function PageUtilisateurs() {
  redirect('/admin/parametres/?onglet=utilisateurs');
}
