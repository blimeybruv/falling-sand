/** Public surface of the simulation. render/ and ui/ import from here. */
export { M, type MaterialId } from './ids';
export {
  MATERIALS,
  PALETTE,
  MAX_BLAST_RADIUS,
  MAX_CHARGE_CELLS,
  MAX_CHARGE_RADIUS,
  MAX_EXPLOSIONS_PER_FRAME,
  AMBIENT_TEMP,
  CATEGORIES,
  type Category,
  type MaterialDef,
  type Kind,
} from './materials';
export { World, SHADES, SUB, CHARGE_ACTIVE, sunAt, gustAt, seasonAt, seasonName, daylightAt } from './world';
export { addFigure, figureAt, FEELS_COLD, mostSpiritGathered, FIGURE_HEIGHT, GROWN_AT, HUNGRY, MAX_FIGURES, SPIRIT_PER_FIGURE, STARVING, type Figure } from './figures';
export { captureScene, captureSettings, encodeScene, decodeScene, applyScene, applySettings, type Scene, type SceneSettings } from './scene';
export { applySnapshot, captureSnapshot, type Snapshot } from './snapshot';
export { Rng } from './rng';
export { ANOMALY_REWARD, Discovery, NEEDS, RECIPES, REWARD, STARTERS, type Recipe } from './discovery';
export { rasterShape, type Shape } from './shapes';
export { EXAMPLES, type Example } from './examples';
export { GOALS, Goals, type Goal } from './goals';
