// Échelle affichée (v3), en facteur de la taille réelle. 1 case = 4 m : à 1, un fantassin de 1,85 m mesure 0,46 case.
// Règle : soldats, servants, véhicules et tours restent à moins de 10 % les uns des autres. La lisibilité vient de la caméra, pas de soldats géants.
export const MAN = 1.12;
export const TOWER = 1.1;
export const VEH = {
  drone: 0.75, // 1,6 m d'envergure, hélices comprises : un gros drone d'attaque ; son ombre et sa barre le signalent de loin
  boss_tank: 1,
  boss_heli: 1,
  boss_launcher: 0.95,
  boss_train: 1.05,
  boss_wing: 1.1
};
export const VEH0 = 1.04;
export const vehScale = t => VEH[t] || VEH0;
/**
 * Aéronefs en vue plongeante : ce qui vole paraît au-delà de ce qu'il survole. L'affichage les ramène vers l'objectif de cette part du décalage : l'appareil
 * se voit au-dessus de la chaussée, et son ombre y reste.
 */
export const RASE = 0.65;
/** gabarit d'un type de soldat par rapport au fantassin moyen */
export const BUILD = { eclaireur: 0.98, blinde: 1.06 };
