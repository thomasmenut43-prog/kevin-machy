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

    const mesurer = () => {
      const haut = Math.round(el.getBoundingClientRect().top + window.scrollY);
      el.style.setProperty('--boite-haut', `${haut}px`);
    };
    mesurer();

    // La boîte change la taille de la zone en changeant la sienne : la mesure
    // suivante retrouve le même haut et s'arrête là, sans boucle.
    const suivi = new ResizeObserver(mesurer);
    suivi.observe(el.closest('main') ?? document.body);
    return () => suivi.disconnect();
  }, []);

  return boite;
}
