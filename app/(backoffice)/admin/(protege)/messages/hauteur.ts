import { useLayoutEffect, useRef } from 'react';

/**
 * La boîte descend jusqu'au bas de l'écran, quel qu'il soit.
 *
 * Sa hauteur était devinée : l'écran moins 230 px, plafonnée à 820 px. Sur le
 * grand moniteur de Thomas, le plafond laissait un tiers de l'écran vide sous
 * la boîte (30 novembre 2026). Et les 230 px ne valaient que pour un titre
 * sur deux lignes, sans bandeau au-dessus.
 *
 * Plutôt que deviner, on mesure : ce crochet pose sur la boîte la distance qui
 * la sépare du haut de la page (`--boite-haut`), et la feuille de styles en
 * tire le reste de l'écran. La mesure est reprise dès que la zone de contenu
 * change de taille : fenêtre redimensionnée, menu replié ou déplié, bandeau
 * qui apparaît au-dessus.
 */
export function useBoiteAEcran<T extends HTMLElement>() {
  const boite = useRef<T>(null);

  useLayoutEffect(() => {
    const el = boite.current;
    if (!el) return;

    let image = 0;
    const mesurer = () => {
      const haut = `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`;
      // Rien n'est réécrit quand rien n'a bougé : la boîte ne change pas de
      // taille, et ce qui la regarde ne se redéclenche pas.
      if (el.style.getPropertyValue('--boite-haut') !== haut) {
        el.style.setProperty('--boite-haut', haut);
      }
    };
    // Une mesure par image au plus, quel que soit le nombre de signaux reçus.
    const bientot = () => {
      cancelAnimationFrame(image);
      image = requestAnimationFrame(mesurer);
    };
    mesurer();

    const zone = el.closest('main') ?? document.body;

    // La zone change de taille : fenêtre redimensionnée, menu déplié.
    const taille = new ResizeObserver(bientot);
    taille.observe(zone);

    // Ce qui est au-dessus change, sans forcément changer la taille de la
    // zone : elle ne descend jamais sous la hauteur de l'écran. Un bandeau
    // qui disparaît faisait remonter la boîte sans l'allonger, et laissait
    // un vide en bas (relevé à la relecture de la PR #75). On guette donc
    // aussi les ajouts, retraits et changements de texte.
    const contenu = new MutationObserver(bientot);
    contenu.observe(zone, { childList: true, subtree: true, characterData: true });

    return () => {
      cancelAnimationFrame(image);
      taille.disconnect();
      contenu.disconnect();
    };
  }, []);

  return boite;
}
