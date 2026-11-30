/**
 * Le cookie qui retient si le menu du BackOffice est déplié ou replié.
 *
 * À part du menu, qui s'exécute dans le navigateur : importée depuis un module
 * client, une simple constante n'arrive pas telle quelle dans un composant
 * serveur. L'ossature, qui lit ce cookie avant d'envoyer la page, la prend ici.
 */
export const COOKIE_MENU = 'bo_menu';
