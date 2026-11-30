import { redirect } from 'next/navigation';

/**
 * Les réglages d'e-mails vivent dans la page Paramètres, onglet E-mails,
 * depuis le 30 novembre 2026. L'ancienne adresse y mène.
 */
export default function PageReglages() {
  redirect('/admin/parametres/?onglet=emails');
}
