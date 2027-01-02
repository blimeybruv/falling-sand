/**
 * Everyday words for the find box: what someone might type for a material whose name doesn't say it
 * ("dirt", "bird", "TNT"). Checked from the start of the word, after the names themselves (see
 * Palette), so a name never needs listing here.
 */
import { M, MATERIALS, type MaterialId } from '../sim';

const BIRDS = [M.Seagull, M.Crow, M.Owl] as const;
const INSECTS = [M.Ant, M.Bee, M.Termite, M.Firefly] as const;
const ANIMALS = [...BIRDS, ...INSECTS, M.Bat, M.Fish, M.Eel, M.Earthworm, M.Snail, M.GlowWorm, M.CoralPolyp] as const;
const EXPLOSIVES = [M.Gunpowder, M.Dynamite, M.Nitro, M.Hydrogen, M.Fireworks] as const;
const SWEETS = [M.Sugar, M.Caramel, M.Toffee, M.CandyFloss, M.Honey] as const;
const ELECTRICAL = [M.Battery, M.Accumulator, M.Copper, M.SolarCell, M.Dynamo, M.Lightning, M.LeydenJar, M.Conveyor, M.Pump] as const;

const WORDS: Readonly<Record<string, readonly MaterialId[]>> = {
  animal: ANIMALS,
  bird: BIRDS,
  bomb: EXPLOSIVES,
  bug: INSECTS,
  candy: SWEETS,
  cold: [M.Ice, M.Snow, M.Frost, M.DryIce, M.Permafrost],
  creature: ANIMALS,
  delete: [M.Empty],
  dirt: [M.Earth, M.Mud, M.Loam],
  electric: ELECTRICAL,
  explosive: EXPLOSIVES,
  fertilizer: [M.Fertiliser],
  food: [M.Fruit, M.Popcorn, ...SWEETS],
  fuel: [M.Oil, M.Coal, M.Charcoal, M.Peat, M.Alcohol, M.Napalm],
  fungus: [M.Mushroom, M.Yeast],
  human: [M.Spirit],
  insect: INSECTS,
  magma: [M.Lava],
  metal: [M.Iron, M.Steel, M.Copper, M.Tin, M.Bronze, M.Gold, M.Mercury, M.MoltenIron, M.MoltenCopper],
  ocean: [M.SaltWater],
  people: [M.Spirit],
  person: [M.Spirit],
  plant: [M.Seed, M.Grass, M.Flower, M.Moss, M.Vine, M.Cactus, M.Bamboo, M.Seaweed, M.Algae, M.Mushroom],
  rain: [M.Cloud, M.StormCloud],
  rock: [M.Stone, M.Basalt, M.Obsidian, M.Pumice, M.Chalk, M.Gravel],
  sea: [M.SaltWater],
  soda: [M.Fizz],
  soil: [M.Earth, M.Loam, M.Compost, M.Clay, M.Peat],
  sulphur: [M.Sulfur, M.SulfurDioxide, M.Brimstone],
  sweets: SWEETS,
  thunder: [M.Lightning, M.StormCloud],
  tnt: [M.Dynamite, M.Nitro],
  tree: [M.Seed, M.Wood, M.PineCone],
  volcano: [M.VolcanicVent, M.Lava, M.Basalt, M.Fumarole],
  weather: [M.Cloud, M.StormCloud, M.Cirrus, M.Fog, M.Snow, M.Hail, M.Lightning],
  wire: [M.Copper],
};

/** Fewer letters than this match names only: two letters begin too many words. */
const MIN_WORD = 3;

const nameOf = (id: MaterialId): string => (id === M.Empty ? 'eraser' : MATERIALS[id].name.toLowerCase());

/**
 * The materials, of those given, that answer what's typed (trimmed, lower case): by name, or by one
 * of the everyday words; failing both, by a word in their descriptions. A plural is tried as its
 * singular if it finds nothing.
 */
export function findMaterials(typed: string, among: readonly MaterialId[]): Set<MaterialId> {
  const words = new Set<MaterialId>();
  if (typed.length >= MIN_WORD) for (const w in WORDS) if (w.startsWith(typed)) for (const id of WORDS[w]) words.add(id);
  let found = among.filter((id) => words.has(id) || nameOf(id).includes(typed));
  if (found.length === 0 && typed.length > MIN_WORD && typed.endsWith('s')) return findMaterials(typed.slice(0, -1), among);
  if (found.length === 0 && typed.length >= MIN_WORD) {
    found = among.filter((id) => id !== M.Empty && ` ${MATERIALS[id].description?.toLowerCase() ?? ''}`.split(/[^a-z]+/).some((word) => word.startsWith(typed)));
  }
  return new Set(found);
}
