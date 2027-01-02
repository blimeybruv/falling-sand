/**
 * Discovery mode: players start with a few materials and unlock the rest by making them happen in
 * the simulation (fire meets water: steam). Pure logic, so it can be tested; the UI saves progress
 * and shows the results.
 *
 * A material is discovered when World.created shows the simulation has made at least one cell of
 * it. Painting with the brush or loading a scene doesn't count.
 *
 * To make a new material discoverable, give it a way to be created in the sim (usually a Reaction
 * in materials.ts) and add an entry to RECIPES with a hint. The "every material can be discovered"
 * test fails until you do.
 */
import { M, type MaterialId } from './ids';
import { PALETTE } from './materials';

export interface Recipe {
  /** Shown before discovery: a nudge, not the answer. */
  hint: string;
  /** Shown in the journal once discovered. */
  recipe: string;
}

/** Unlocked from the start. */
export const STARTERS: readonly MaterialId[] = [M.Sand, M.Earth, M.Water, M.Fire, M.Stone, M.Seed];

export const RECIPES: Readonly<Partial<Record<MaterialId, Recipe>>> = {
  [M.Smoke]: { hint: 'Everything that burns leaves something behind.', recipe: 'Let a fire burn out.' },
  [M.Steam]: { hint: 'Something hot meets something wet.', recipe: 'Fire meets water.' },
  [M.Wood]: {
    hint: 'Plant something where the ground is damp, or rich.',
    recipe: 'Drop a seed on loam, or on sand near water, and it grows into a tree.',
  },
  [M.Mud]: { hint: 'Wet the earth.', recipe: 'Earth meets water.' },
  [M.Clay]: { hint: "Mud that's been sitting in water.", recipe: 'Mud left in water settles into clay.' },
  [M.Brick]: { hint: 'Bake something sticky.', recipe: 'Fire clay in a kiln: heat it next to a big fire (charcoal is best).' },
  [M.Loam]: {
    hint: 'Three kinds of ground, mixed together.',
    recipe: 'Earth with sand and clay around it. Seeds love it.',
  },
  [M.Grass]: { hint: 'Where the sand meets the water, give it time.', recipe: 'A sandy shore sprouts grass.' },
  [M.Ice]: { hint: "It's cold at the very top.", recipe: 'Steam that rises to the top sometimes freezes.' },
  [M.Oil]: { hint: 'Bury something that grew, and wait.', recipe: 'Wood or leaves buried under sand turn into oil.' },
  [M.Acid]: { hint: 'What falls when smoke meets rain?', recipe: 'Pour water down onto smoke.' },
  [M.Charcoal]: { hint: 'Smother a wood fire.', recipe: 'Pour sand onto burning wood.' },
  [M.Ash]: { hint: "What's left when the fire is out?", recipe: 'Burnt wood, leaves and grass sometimes leave ash.' },
  [M.Glass]: { hint: 'Sand, but much, much hotter.', recipe: 'Melt sand with lava or a charcoal fire.' },
  [M.Obsidian]: { hint: 'Cool lava in a hurry.', recipe: 'Lava meets ice.' },
  [M.Sulfur]: {
    hint: 'Volcanoes leave yellow deposits where lava meets the sea.',
    recipe: 'Lava meets water (now and then).',
  },
  [M.Saltpetre]: { hint: 'Bury fallen leaves in the earth.', recipe: 'Leaves buried in earth, or lightning striking soil.' },
  [M.Salt]: {
    hint: "Boil water away, and look at what's left behind.",
    recipe: 'Boiling water now and then leaves a grain of salt (boiling salt water leaves lots).',
  },
  [M.SaltWater]: { hint: 'Something white dissolves.', recipe: 'Salt meets water.' },
  [M.Cloud]: { hint: 'Lots of steam, gathered up high.', recipe: 'Steam crowding together at the top forms clouds.' },
  [M.Snow]: { hint: 'A cloud somewhere cold.', recipe: 'A cloud near ice snows instead of raining.' },
  [M.Moss]: { hint: 'Grass that grows against stone.', recipe: 'Grass touching stone turns to moss.' },
  [M.Algae]: {
    hint: "Weeds that reach the water's surface.",
    recipe: 'Grass growing up to the surface of water spreads across it as algae.',
  },
  [M.SwampGas]: { hint: 'Something green, rotting underwater.', recipe: 'Drowned grass gives off bubbles of swamp gas.' },
  [M.IronOre]: { hint: 'Volcanoes hide more than sulfur.', recipe: 'Lava meets water (rarely).' },
  [M.Iron]: { hint: 'Smelt it: very hot fuel against rock.', recipe: 'Burning charcoal against iron ore.' },
  [M.Rust]: { hint: 'Leave metal out in the wet.', recipe: 'Iron meets water (salt water is much faster).' },
  [M.Coal]: { hint: 'Bury charcoal and bake it.', recipe: 'Charcoal shut in with no air around it, heated past 200°.' },
  [M.Tar]: { hint: 'Cook oil gently, before it catches.', recipe: 'Oil heated past 150° (but not yet alight) thickens into tar.' },
  [M.Cement]: {
    hint: 'Ash, sand and water, stirred together.',
    recipe: 'Ash with sand and water around it makes wet cement, which sets into stone.',
  },
  [M.Lye]: { hint: 'Soak the leftovers of a fire.', recipe: 'Ash meets water.' },
  [M.Foam]: { hint: 'What do you get from lye and fat?', recipe: 'Lye meets oil: soap foam.' },
  [M.Thermite]: { hint: 'Grind rust with a fuel.', recipe: 'Rust meets charcoal. It takes a very hot flame to light.' },
  [M.Fireworks]: { hint: 'Gunpowder with a pinch of metal salts.', recipe: 'Gunpowder meets salt or rust.' },
  [M.Seagull]: { hint: 'Something in the sea is worth diving for.', recipe: 'A fish near the surface of open water draws a seagull.' },
  [M.Crow]: { hint: 'What comes up when it rains?', recipe: 'An earthworm out on the surface (rain brings them up) draws a crow.' },
  [M.PineCone]: { hint: 'Some trees only let go of their seeds in a fire.', recipe: 'A tree crown burning now and then drops a pine cone.' },
  [M.Mushroom]: { hint: 'Bury wood somewhere dark and damp.', recipe: 'Wood buried in damp ground, or rain on loam in the shade.' },
  [M.Flower]: { hint: 'Grow a tree in the richest soil.', recipe: 'Trees rooted in loam flower.' },
  [M.Dynamite]: { hint: 'Make the touchiest explosive safe to handle.', recipe: 'Nitroglycerin soaked into clay.' },
  [M.CarbonDioxide]: {
    hint: 'What do glowing coals breathe out?',
    recipe: 'Burning charcoal and coal give it off; so does fizz.',
  },
  [M.DryIce]: { hint: 'Freeze a gas.', recipe: 'Carbon dioxide meets ice or snow.' },
  [M.Fizz]: { hint: 'Ash meets something sour.', recipe: 'Ash meets acid.' },
  [M.Pumice]: { hint: 'Bubble a heavy gas through lava.', recipe: 'Lava meets carbon dioxide.' },
  [M.Quicksand]: { hint: 'Sand that has soaked in the sea.', recipe: 'Sand meets salt water.' },
  [M.Hail]: { hint: 'A stormier sort of snow.', recipe: 'Clouds near ice sometimes hail.' },
  [M.Seaweed]: { hint: 'Grass that finds itself in the sea.', recipe: 'Grass meets salt water.' },
  [M.Cactus]: { hint: 'Plant a seed where there is no water at all.', recipe: 'A seed on dry sand, far from water.' },
  [M.Vine]: { hint: 'Grass that finds something to climb.', recipe: 'Grass meets wood.' },
  [M.StainedGlass]: { hint: 'Colour some glass.', recipe: 'Glass meets rust.' },
  [M.Soot]: { hint: 'Look at the ceiling above a fire.', recipe: 'Smoke meeting cold stone, iron or ice leaves soot.' },
  [M.Mercury]: { hint: 'Roast iron ore with something that burns blue.', recipe: 'Burning sulfur against iron ore.' },
  [M.Lightning]: { hint: 'A storm needs a thick enough cloud.', recipe: 'Storm clouds (the dark base of a cloud piled deep) now and then strike lightning.' },
  [M.Hydrogen]: { hint: 'Run electricity through water.', recipe: 'Electrified metal or salt water touching fresh water splits it into hydrogen.' },
  [M.Battery]: { hint: 'Two different things that conduct, in salt water.', recipe: 'Iron and charcoal close together in salt water.' },
  [M.Sap]: { hint: 'Tap a tree.', recipe: 'Wood with iron touching it oozes sap.' },
  [M.Sugar]: { hint: 'Boil the sap.', recipe: 'Sap heated past 120°.' },
  [M.Caramel]: { hint: 'Cook the sugar further.', recipe: 'Sugar heated past 160°.' },
  [M.Alcohol]: {
    hint: 'Sugar, water and something that ferments.',
    recipe: 'Sugar, water and mushroom (yeast) close together.',
  },
  [M.Vinegar]: { hint: 'Leave the alcohol out.', recipe: 'Alcohol with open air above it slowly sours.' },
  [M.Chlorine]: { hint: 'Run electricity through the sea.', recipe: 'Electrified salt water gives off chlorine.' },
  [M.Bleach]: { hint: 'A sharp gas and a slippery liquid.', recipe: 'Chlorine meets lye.' },
  [M.CopperOre]: { hint: 'Lava meets the sea.', recipe: 'Lava meets salt water (rarely).' },
  [M.Copper]: { hint: 'Smelt the green ore.', recipe: 'Burning charcoal against copper ore.' },
  [M.Verdigris]: { hint: 'Leave copper by the sea.', recipe: 'Copper meets salt water or vinegar.' },
  [M.Plasma]: {
    hint: 'Lightning through the lightest gas, or any gas made unbearably hot.',
    recipe: 'Lightning through hydrogen, or smoke or steam heated past 2000°.',
  },
  [M.Fog]: { hint: 'Warm mist meets something frozen.', recipe: 'Steam meets snow or ice, or a clear night over water.' },
  [M.Stalactite]: { hint: 'Let the sea seep into a stone cave.', recipe: 'Salt water under a stone ceiling.' },
  [M.Rubber]: { hint: 'Cure the sap with something yellow.', recipe: 'Sap meets sulfur.' },
  [M.SulfurDioxide]: { hint: 'What does burning sulfur give off?', recipe: 'Burning sulfur.' },
  [M.Pulp]: { hint: 'Soak wood in something slippery.', recipe: 'Wood meets lye.' },
  [M.Paper]: { hint: 'Dry out the pulp.', recipe: 'Pulp heated past 100°.' },
  [M.Ink]: { hint: 'Black powder mixed into an oily liquid.', recipe: 'Soot meets oil.' },
  [M.Fruit]: { hint: 'Wait for the flowers.', recipe: 'Flowers ripen into fruit.' },
  [M.Gold]: { hint: 'Pan the sand with liquid metal.', recipe: 'Mercury picks the odd fleck of gold out of sand.' },
  [M.Bamboo]: { hint: 'Plant a seed in rich soil right beside water.', recipe: 'A seed on loam with water within 2 cells.' },
  [M.Wax]: { hint: 'Crack tar with steam.', recipe: 'Tar meets steam.' },
  [M.Glaze]: { hint: 'Fire salt onto brick.', recipe: 'Salt on brick hotter than 300°.' },
  [M.Ozone]: { hint: "What's left in the air after a lightning strike?", recipe: 'Lightning bolts sometimes leave ozone behind.' },
  [M.IronFilings]: { hint: 'Blow up some iron.', recipe: 'Explosions shatter iron into filings.' },
  [M.Magnet]: { hint: 'Strike iron with lightning.', recipe: 'Lightning touching iron now and then magnetises it.' },
  [M.MoltenGlass]: {
    hint: 'Glass, hotter than lava can make it.',
    recipe: 'Glass heated past 1200° (by thermite or plasma).',
  },
  [M.MoltenIron]: { hint: 'Melt iron down.', recipe: 'Iron past 1500°, or what burning thermite leaves behind.' },
  [M.Steel]: { hint: 'Stir carbon into molten iron.', recipe: 'Molten iron meets charcoal.' },
  [M.Amber]: { hint: 'Leave the sap on the sand for a long time.', recipe: 'Sap touching sand slowly hardens into amber.' },
  [M.SaltCrystal]: { hint: 'Chill the sea.', recipe: 'Salt water touching ice or dry ice grows salt crystals.' },
  [M.Basalt]: { hint: 'Let lava cool in the open air.', recipe: 'Lava open to the air slowly crusts over.' },
  [M.GlassFibre]: { hint: 'Molten glass caught in the wind.', recipe: 'Molten glass at the surface, with the wind blowing.' },
  [M.MoltenCopper]: { hint: 'Melt copper down.', recipe: 'Copper heated past 1100° (thermite or plasma).' },
  [M.Tin]: { hint: 'Lava meets wet earth.', recipe: 'Lava meeting mud now and then leaves tin.' },
  [M.Bronze]: { hint: 'Two metals, melted together.', recipe: 'Molten copper meets tin.' },
  [M.GeyserRock]: { hint: 'Let water seep into volcanic rock.', recipe: 'Basalt meets water.' },
  [M.Slag]: { hint: 'Stir sand into molten metal.', recipe: 'Molten iron meets sand.' },
  [M.Briquette]: { hint: 'Press charcoal with something sticky.', recipe: 'Charcoal meets clay.' },
  [M.Terracotta]: { hint: 'Fire clay, but gently.', recipe: 'Clay kept warm (120–250°) without getting hot enough for brick.' },
  [M.Porcelain]: { hint: 'Fire brick far hotter, with ash.', recipe: 'Brick with ash on it, past 450° (lava will do).' },
  [M.Gravel]: { hint: "Blow up some rock that isn't stone.", recipe: 'Explosions shatter basalt, brick, terracotta or slag into gravel.' },
  [M.Concrete]: { hint: 'Something coarse stirred into cement.', recipe: 'Cement meets gravel.' },
  [M.Peat]: { hint: 'Bury grass under earth.', recipe: 'Grass or moss with earth on top.' },
  [M.Brimstone]: { hint: 'Melt the yellow powder gently.', recipe: 'Sulfur heated past 115° (before it catches fire).' },
  [M.Quartz]: { hint: 'Bury sand deep under great heat.', recipe: 'Sand shut in at 450–640°, just short of melting.' },
  [M.TarSand]: { hint: 'Something black and sticky meets sand.', recipe: 'Tar meets sand.' },
  [M.Bubble]: { hint: 'Foam caught in the wind.', recipe: 'Foam at the surface with the wind blowing.' },
  [M.Honeydew]: { hint: 'Wait under the flowers.', recipe: 'Flowers now and then drip honeydew.' },
  [M.Adobe]: { hint: 'Mix straw into mud.', recipe: 'Mud meets grass.' },
  [M.Quicklime]: { hint: 'Burn the cave rock.', recipe: 'Stalactite heated past 800°.' },
  [M.SlakedLime]: { hint: 'Wet the quicklime (stand back).', recipe: 'Quicklime meets water, and gets very hot.' },
  [M.Mortar]: { hint: 'Lime paste and something gritty.', recipe: 'Slaked lime meets sand.' },
  [M.Frost]: { hint: 'Steam on something far colder than ice.', recipe: 'Steam meets dry ice, or fog settling on ground frozen by a clear night.' },
  [M.Permafrost]: { hint: 'Freeze the ground.', recipe: 'Earth touching ice or dry ice.' },
  [M.Graphite]: { hint: 'Run lightning through charcoal.', recipe: 'Lightning touching charcoal or coal (an arc furnace).' },
  [M.Fulgurite]: { hint: 'Where lightning meets the beach.', recipe: 'Lightning striking sand.' },
  [M.StormCloud]: { hint: 'Let a cloud pile up tall and heavy.', recipe: 'A cloud 20 or more rows deep: its base darkens into storm cloud.' },
  [M.Cirrus]: { hint: 'Let vapour climb higher than the clouds.', recipe: 'Water vapour rising into the upper atmosphere, above the cloud layer.' },
  [M.Accumulator]: { hint: 'Feed a battery from another source of electricity.', recipe: 'Pulses from a solar cell (or another battery) arriving at a battery.' },
  [M.Thermocouple]: { hint: 'Fuse two different metals, then heat one side.', recipe: 'Molten copper setting against iron.' },
  [M.HeatLamp]: { hint: 'Run electricity through carbon in a glass bulb.', recipe: 'Graphite carrying a pulse while touching glass.' },
  [M.Ant]: { hint: 'Spill something sweet on the ground.', recipe: 'Sugar on earth.' },
  [M.Yeast]: { hint: 'Let fruit soak: the bloom on its skin comes alive.', recipe: 'Fruit soaking in water.' },
  [M.CoralPolyp]: { hint: 'Algae on salt water, warmed by the sun.', recipe: 'Algae on salt water above 26° (turn the Sun on).' },
  [M.CoralRock]: { hint: 'What a coral builds.', recipe: 'Coral polyps build it from salt water.' },
  [M.Spring]: { hint: 'Water soaking through gravel, under a stone lid, finds a way up.', recipe: 'Water in gravel with stone above it (an aquifer).' },
  [M.BrineSpring]: { hint: 'The same trap, with salty water.', recipe: 'Salt water in gravel with stone above it.' },
  [M.Gusher]: { hint: 'Oil, and the gas pressure behind it, finding a way out.', recipe: 'Oil reaching a gas vent.' },
  [M.GasVent]: { hint: 'Marsh gas caught under a rock ceiling.', recipe: 'Swamp gas trapped against stone above it.' },
  [M.Fumarole]: { hint: 'Water hissing on hot volcanic rock.', recipe: 'Steam, fresh off the boil, touching basalt.' },
  [M.MudPot]: { hint: 'Clog a steaming vent.', recipe: 'Mud over a fumarole.' },
  [M.VolcanicVent]: { hint: 'Seal lava in beneath stone.', recipe: 'Lava pressing up against stone.' },
  [M.Sinkhole]: { hint: 'Let acid eat its way down through chalk.', recipe: 'Acid eating through chalk.' },
  [M.Toffee]: { hint: 'Let the melted sugar cool and set.', recipe: 'Caramel left to cool below 60°.' },
  [M.CandyFloss]: { hint: 'Spin hot caramel with a breath of air.', recipe: 'Hot caramel caught by the wind.' },
  [M.Popcorn]: { hint: 'Warm seeds gently: hot, but not quite hot enough to burn.', recipe: 'Seeds heated past 180° (they catch fire at 220°).' },
  [M.Icicle]: { hint: 'Water dripping past ice.', recipe: 'Water dripping beside or under ice, into open air.' },
  [M.Fertiliser]: { hint: "What's left of a fire, mixed with a fiery salt.", recipe: 'Ash meets saltpetre.' },
  [M.Compost]: { hint: 'Let something rot the grass down.', recipe: 'Mushroom growing into grass or leaves.' },
  [M.RedPaint]: { hint: 'Grind something rusty into something oily.', recipe: 'Rust meets oil.' },
  [M.Neon]: { hint: 'Trap a wisp of the fourth state of matter against glass.', recipe: 'Plasma touching glass.' },
  [M.Dynamo]: { hint: 'Spin a magnet inside a coil of copper. What could do the spinning?', recipe: 'A magnet touching copper, out in the wind.' },
  [M.SolarCell]: { hint: 'An arc furnace again: this time through the clear crystal, with carbon beside it.', recipe: 'Lightning through quartz touching graphite (how real silicon is made).' },
  [M.Diamond]: { hint: 'Bake graphite fiercely hot.', recipe: 'Graphite past 1600° (burning thermite will do).' },
  [M.SmokeBomb]: { hint: 'Saltpetre and something sweet.', recipe: 'Saltpetre meets sugar.' },
  [M.Sprite]: {
    hint: 'Watch the clear sky high above a big storm.',
    recipe: 'Lightning from a thick cloud with open sky above it sometimes throws up red sprites.',
  },
  [M.Earthworm]: { hint: 'Damp, rich soil.', recipe: 'Loam beside water now and then turns up an earthworm.' },
  [M.Termite]: { hint: 'Rotting wood.', recipe: 'Wood beside mushrooms now and then gets termites.' },
  [M.Sawdust]: { hint: 'What do termites leave of wood?', recipe: 'Termites eating wood leave sawdust.' },
  [M.Fish]: { hint: 'Water rich with algae.', recipe: 'Algae floating on water now and then has a fish beneath it.' },
  [M.Firefly]: { hint: 'Watch over the grass.', recipe: 'Grass with open air above it now and then lets a firefly up.' },
  [M.Bee]: { hint: 'Flowers attract them.', recipe: 'Flowers now and then draw a bee.' },
  [M.Honey]: { hint: 'Bees and honeydew.', recipe: 'Bees turn honeydew into honey.' },
  [M.Snail]: { hint: 'Mossy stone by water.', recipe: 'Moss beside water now and then has a snail on it.' },
  [M.Chalk]: { hint: "What's left of a snail?", recipe: 'Snails leave their shells behind as chalk.' },
  [M.Gunpowder]: { hint: 'Three powders, one bang.', recipe: 'Charcoal with sulfur and saltpetre around it.' },
  [M.Nitro]: { hint: 'Something that eats meets something that burns.', recipe: 'Acid meets oil.' },
  [M.Napalm]: { hint: 'Thicken a fuel with something explosive.', recipe: 'Oil meets gunpowder.' },
  // Anomalies: rare cells where one law of physics goes wrong, made by extreme events.
  [M.ColdSun]: { hint: 'The coldest thing there is, meeting the hottest.', recipe: 'Dry ice touched by plasma.' },
  [M.LiftField]: { hint: 'Lightning, a magnet, and the fourth state of matter.', recipe: 'Lightning striking a magnet wrapped in plasma (lightning through hydrogen makes plasma).' },
  [M.GravityKnot]: { hint: 'The hardest thing, crushed even harder.', recipe: 'A diamond caught in the heart of a blast.' },
  [M.StasisPocket]: { hint: 'Something from high above a storm, reaching the ground.', recipe: 'A red sprite touching stone, earth or sand (build a tower up to where they flash).' },
  [M.ArcNode]: { hint: 'Lightning, carbon and the sea.', recipe: 'Lightning striking graphite under salt water.' },
  [M.PhaseFault]: { hint: 'The fourth state of matter meets the liquid metal.', recipe: 'Plasma touching mercury.' },
  [M.LinkedGate]: { hint: 'Strike a broken insulator.', recipe: 'Lightning striking an arc node.' },
  // Eldritch materials: wrong in a way the senses notice.
  [M.UmbralOoze]: { hint: 'Something dark, shut away from the air in volcanic glass.', recipe: 'Ink sealed in obsidian, with no air around it.' },
  [M.Hush]: { hint: 'A mist that has passed through the dark.', recipe: 'Fog drifting through umbral ooze.' },
  [M.CreepingBloom]: { hint: 'Something that grows in the dark, grown in something darker.', recipe: 'A mushroom beside umbral ooze.' },
  [M.MimicDust]: { hint: 'Sand where the states of matter come loose.', recipe: 'Sand caught in a phase fault.' },
  [M.WrongWater]: { hint: 'Water that has been somewhere it shouldn\'t.', recipe: 'Water that has passed through linked gates.' },
  [M.WatchingStone]: { hint: 'A burnt-out reward, walled in by volcanic glass.', recipe: 'A transmuter burning out walled in by obsidian.' },
  [M.Owl]: { hint: 'A crow keeps hours by day. Who comes for the worms after dark?', recipe: 'An earthworm out on the surface at night.' },
  [M.Bat]: { hint: 'Little lights in the night attract a hunter.', recipe: 'Fireflies out at night.' },
  [M.GlowWorm]: { hint: 'A light that wanders into a damp cave and stays.', recipe: 'A firefly finding its way to a stalactite.' },
  [M.BallLightning]: { hint: 'Lightning, through what an earlier strike left hanging in the air.', recipe: 'Lightning through ozone.' },
  [M.TollingGlass]: { hint: 'Lightning through glass, in a silence.', recipe: 'Lightning striking glass inside hush.' },
  [M.Spirit]: { hint: 'Charge that has balled up dies out somewhere sound can\'t reach, or lost in a murk, and leaves something that isn\'t charge.', recipe: 'Ball lightning dying out inside hush, or deep in fog.' },
  [M.Loosh]: { hint: 'Gather enough spirit and see what comes of it, and how it feels.', recipe: 'Given off by a figure feeling something strongly (a figure emerges from gathered spirit).' },
  [M.DelayCoil]: { hint: 'Wind a wire round something that won\'t carry the current itself, and the pulse takes its time.', recipe: 'Copper touching glass fibre.' },
  [M.Conveyor]: { hint: 'A belt needs rollers: something stretchy over something strong.', recipe: 'Rubber touching steel.' },
  [M.Pump]: { hint: 'An impeller needs a seal to push water uphill.', recipe: 'Rubber touching bronze.' },
  [M.InductionCoil]: { hint: 'Run a current through a magnet that\'s wound with wire.', recipe: 'A magnet carrying a pulse while touching copper.' },
  [M.Bell]: { hint: 'A gong needs a striker, and something to pull it.', recipe: 'Bronze touching a magnet.' },
  [M.NSilicon]: { hint: 'Work a little nitrogen from a nitrate into silicon.', recipe: 'A solar cell touching saltpetre.' },
  [M.Bimetal]: { hint: 'Bond two metals that swell differently, in the heat.', recipe: 'Bronze touching iron at 300° or more.' },
  [M.PressurePlate]: { hint: 'Two metals sprung against each other close a circuit when pressed.', recipe: 'Tin touching steel.' },
  [M.HeatingElement]: { hint: 'Like a heat lamp, but with no glass: carbon, a current, and a stronger metal.', recipe: 'Graphite carrying a pulse while touching steel.' },
  [M.LeydenJar]: { hint: 'The first way to bottle electricity: a jar, lined with foil.', recipe: 'Tin touching glass.' },
  [M.Eel]: { hint: 'Some fish learn to fight lightning with lightning.', recipe: 'A fish shocked in electrified salt water (now and then).' },
  [M.Worldtree]: { hint: 'A cone that opens on the richest ground drops, now and then, something far bigger than a pine.', recipe: 'A pine cone opening on fertiliser (now and then).' },
};

/**
 * What each recipe is made from, beyond the starters: one way to make it (the easiest, where there
 * are several). A locked material whose needs are all unlocked is "within reach", and the palette
 * shows it first among the locked, so the first hints a new player reads are ones they can act on.
 * Heat counts as a starter (fire, or a fire behind stone, does), and so do the Sun and night.
 * discovery.test.ts checks each list against what that recipe's own test puts on the grid.
 */
export const NEEDS: Readonly<Partial<Record<MaterialId, readonly MaterialId[]>>> = {
  [M.Wood]: [],
  [M.Grass]: [],
  [M.Oil]: [M.Wood],
  [M.Smoke]: [],
  [M.Steam]: [],
  [M.Napalm]: [M.Oil, M.Gunpowder],
  [M.Nitro]: [M.Oil, M.Acid],
  [M.Acid]: [M.Smoke],
  [M.Ice]: [M.Steam],
  [M.Gunpowder]: [M.Charcoal, M.Sulfur, M.Saltpetre],
  [M.Loam]: [M.Clay],
  [M.Clay]: [],
  [M.Charcoal]: [M.Wood],
  [M.Ash]: [M.Wood],
  [M.Mud]: [],
  [M.Brick]: [M.Clay, M.Wood],
  [M.Glass]: [M.Charcoal],
  [M.Obsidian]: [M.Ice, M.Lava],
  [M.Sulfur]: [M.Lava],
  [M.Saltpetre]: [],
  [M.Salt]: [],
  [M.SaltWater]: [M.Salt],
  [M.Cloud]: [M.Steam],
  [M.Snow]: [M.Cloud, M.Ice],
  [M.Moss]: [M.Grass],
  [M.Algae]: [M.Grass],
  [M.SwampGas]: [M.Grass],
  [M.IronOre]: [M.Lava],
  [M.Iron]: [M.IronOre, M.Charcoal],
  [M.Rust]: [M.Iron, M.SaltWater],
  [M.Coal]: [M.Charcoal],
  [M.Tar]: [M.Oil],
  [M.Cement]: [M.Ash],
  [M.Lye]: [M.Ash],
  [M.Foam]: [M.Lye, M.Oil],
  [M.Thermite]: [M.Rust, M.Charcoal],
  [M.Fireworks]: [M.Salt, M.Gunpowder],
  [M.Mushroom]: [M.Wood],
  [M.Flower]: [M.Loam],
  [M.Dynamite]: [M.Clay, M.Nitro],
  [M.CarbonDioxide]: [M.Charcoal],
  [M.DryIce]: [M.Ice, M.CarbonDioxide],
  [M.Fizz]: [M.Acid, M.Ash],
  [M.Pumice]: [M.Lava, M.CarbonDioxide],
  [M.Quicksand]: [M.SaltWater],
  [M.Hail]: [M.Cloud, M.Ice],
  [M.Seaweed]: [M.Grass, M.SaltWater],
  [M.Cactus]: [],
  [M.Vine]: [M.Grass, M.Wood],
  [M.StainedGlass]: [M.Glass, M.Rust],
  [M.Soot]: [M.Smoke],
  [M.Mercury]: [M.IronOre, M.Sulfur],
  [M.Lightning]: [M.Cloud],
  [M.Hydrogen]: [M.Iron, M.Battery],
  [M.Battery]: [M.Iron, M.Charcoal, M.SaltWater],
  [M.Sap]: [M.Wood, M.Iron],
  [M.Sugar]: [M.Sap],
  [M.Caramel]: [M.Sugar],
  [M.Alcohol]: [M.Mushroom, M.Sugar],
  [M.Vinegar]: [M.Alcohol],
  [M.Chlorine]: [M.SaltWater, M.Battery],
  [M.Bleach]: [M.Lye, M.Chlorine],
  [M.CopperOre]: [M.SaltWater, M.Lava],
  [M.Copper]: [M.CopperOre, M.Charcoal],
  [M.Verdigris]: [M.Copper, M.SaltWater],
  [M.Plasma]: [M.Hydrogen, M.Lightning],
  [M.Fog]: [],
  [M.Stalactite]: [M.SaltWater],
  [M.Rubber]: [M.Sap, M.Sulfur],
  [M.SulfurDioxide]: [M.Sulfur],
  [M.Pulp]: [M.Wood, M.Lye],
  [M.Paper]: [M.Pulp],
  [M.Ink]: [M.Oil, M.Soot],
  [M.Fruit]: [M.Flower],
  [M.Gold]: [M.Mercury],
  [M.Bamboo]: [M.Loam],
  [M.Wax]: [M.Tar, M.Steam],
  [M.Glaze]: [M.Brick, M.Salt],
  [M.Ozone]: [M.Lightning],
  [M.IronFilings]: [M.Iron, M.Nitro],
  [M.Magnet]: [M.Iron, M.Lightning],
  [M.MoltenGlass]: [M.Glass, M.Thermite],
  [M.MoltenIron]: [M.Thermite],
  [M.Steel]: [M.Charcoal, M.MoltenIron],
  [M.Amber]: [M.Sap],
  [M.SaltCrystal]: [M.Ice, M.SaltWater],
  [M.Basalt]: [M.Lava],
  [M.GlassFibre]: [M.MoltenGlass],
  [M.MoltenCopper]: [M.Copper, M.Thermite],
  [M.Tin]: [M.Mud, M.Lava],
  [M.Bronze]: [M.Tin, M.MoltenCopper],
  [M.GeyserRock]: [M.Basalt],
  [M.Slag]: [M.MoltenIron],
  [M.Briquette]: [M.Clay, M.Charcoal],
  [M.Terracotta]: [M.Wood, M.Clay],
  [M.Porcelain]: [M.Lava, M.Brick, M.Ash],
  [M.Gravel]: [M.Basalt, M.Nitro],
  [M.Concrete]: [M.Gravel, M.Cement],
  [M.Peat]: [M.Grass],
  [M.Brimstone]: [M.Sulfur],
  [M.Quartz]: [M.Lava],
  [M.TarSand]: [M.Tar],
  [M.Bubble]: [M.Foam],
  [M.Honeydew]: [M.Flower],
  [M.Adobe]: [M.Grass, M.Mud],
  [M.Quicklime]: [M.Charcoal, M.Stalactite],
  [M.SlakedLime]: [M.Quicklime],
  [M.Mortar]: [M.SlakedLime],
  [M.Frost]: [M.DryIce, M.Steam],
  [M.Permafrost]: [M.Ice],
  [M.Graphite]: [M.Charcoal, M.Lightning],
  [M.Diamond]: [M.Graphite, M.Thermite],
  [M.SmokeBomb]: [M.Saltpetre, M.Sugar],
  [M.Sprite]: [M.StormCloud],
  [M.Earthworm]: [M.Loam],
  [M.Termite]: [M.Wood, M.Mushroom],
  [M.Fish]: [M.Algae],
  [M.Firefly]: [M.Grass],
  [M.Bee]: [M.Flower],
  [M.Snail]: [M.Moss],
  [M.Sawdust]: [M.Wood, M.Termite],
  [M.Honey]: [M.Honeydew, M.Bee],
  [M.Chalk]: [M.Snail],
  [M.SolarCell]: [M.Quartz, M.Graphite, M.Lightning],
  [M.Fulgurite]: [M.Lightning],
  [M.Dynamo]: [M.Copper, M.Magnet],
  [M.Toffee]: [M.Caramel],
  [M.CandyFloss]: [M.Caramel],
  [M.Popcorn]: [],
  [M.Icicle]: [M.Ice],
  [M.Fertiliser]: [M.Saltpetre, M.Ash],
  [M.Compost]: [M.Grass, M.Mushroom],
  [M.RedPaint]: [M.Rust, M.Oil],
  [M.Neon]: [M.Glass, M.Plasma],
  [M.Spring]: [M.Gravel],
  [M.BrineSpring]: [M.Gravel, M.SaltWater],
  [M.Gusher]: [M.GasVent, M.Oil],
  [M.GasVent]: [M.SwampGas],
  [M.Fumarole]: [M.Lava, M.Basalt],
  [M.MudPot]: [M.Fumarole, M.Mud],
  [M.VolcanicVent]: [M.Lava],
  [M.Sinkhole]: [M.Chalk, M.Acid],
  [M.Ant]: [M.Sugar],
  [M.Yeast]: [M.Fruit],
  [M.CoralPolyp]: [M.SaltWater, M.Algae],
  [M.CoralRock]: [M.SaltWater, M.CoralPolyp],
  [M.Accumulator]: [M.Copper, M.Battery],
  [M.Thermocouple]: [M.Iron, M.MoltenCopper],
  [M.HeatLamp]: [M.Graphite, M.Glass, M.Battery],
  [M.StormCloud]: [M.Cloud],
  [M.Cirrus]: [],
  [M.Seagull]: [M.Fish],
  [M.Crow]: [M.Loam, M.Earthworm],
  [M.PineCone]: [M.Wood],
  [M.ColdSun]: [M.DryIce, M.Plasma],
  [M.LiftField]: [M.Glass, M.Hydrogen, M.Magnet, M.Lightning],
  [M.GravityKnot]: [M.Dynamite, M.Diamond],
  [M.StasisPocket]: [M.Sprite],
  [M.ArcNode]: [M.SaltWater, M.Graphite, M.Lightning],
  [M.PhaseFault]: [M.Mercury, M.Plasma],
  [M.LinkedGate]: [M.ArcNode, M.Lightning],
  [M.UmbralOoze]: [M.Obsidian, M.Ink],
  [M.Hush]: [M.UmbralOoze, M.Fog],
  [M.CreepingBloom]: [M.Mushroom, M.UmbralOoze],
  [M.MimicDust]: [M.PhaseFault],
  [M.WrongWater]: [M.LinkedGate],
  [M.WatchingStone]: [M.Obsidian, M.Transmuter],
  [M.Worldtree]: [M.Fertiliser, M.PineCone],
  [M.TollingGlass]: [M.Glass, M.Hush, M.Lightning],
  [M.GlowWorm]: [M.Stalactite, M.Firefly],
  [M.BallLightning]: [M.Ozone, M.Lightning],
  [M.Owl]: [M.Loam, M.Earthworm],
  [M.Bat]: [M.Grass, M.Firefly],
  [M.Bell]: [M.Bronze, M.Magnet],
  [M.PressurePlate]: [M.Tin, M.Steel],
  [M.HeatingElement]: [M.Graphite, M.Steel, M.Battery],
  [M.LeydenJar]: [M.Tin, M.Glass],
  [M.Eel]: [M.SaltWater, M.Fish, M.Battery],
  [M.Spirit]: [M.Fog, M.BallLightning],
  [M.Loosh]: [M.Spirit],
  [M.DelayCoil]: [M.Copper, M.GlassFibre],
  [M.Conveyor]: [M.Rubber, M.Steel],
  [M.Pump]: [M.Rubber, M.Bronze],
  [M.InductionCoil]: [M.Battery, M.Copper, M.Magnet],
  [M.NSilicon]: [M.SolarCell, M.Saltpetre],
  [M.Bimetal]: [M.Lava, M.Iron, M.Bronze],
};

/** The anomalies' own reward: the transmuter, once every other anomaly has been found. */
export const ANOMALY_REWARD: { material: MaterialId; after: readonly MaterialId[]; recipe: string } = {
  material: M.Transmuter,
  after: [M.ColdSun, M.LiftField, M.GravityKnot, M.StasisPocket, M.ArcNode, M.PhaseFault, M.LinkedGate],
  recipe: 'The reward for finding every other anomaly.',
};

/** Not made by any reaction: awarded once enough other materials have been discovered. */
export const REWARD: { material: MaterialId; after: number; recipe: string } = {
  material: M.Lava,
  after: 10,
  recipe: 'A reward for discovering 10 materials.',
};

export class Discovery {
  readonly unlocked = new Set<MaterialId>();

  /** `saved`: material ids from a previous session (see toJSON). Unknown ids are ignored. */
  constructor(saved: readonly number[] = []) {
    for (const id of STARTERS) this.unlocked.add(id);
    this.merge(saved);
  }

  /** Add materials found elsewhere (an earlier session, another tab). Unknown ids are ignored. */
  merge(saved: readonly number[]): void {
    for (const id of saved) if (PALETTE.some((d) => d.id === id)) this.unlocked.add(id as MaterialId);
  }

  /** The material awarded for discovering enough others. */
  get rewardMaterial(): MaterialId {
    return REWARD.material;
  }

  /** Materials in the palette (all of them can be unlocked). */
  get total(): number {
    return PALETTE.length;
  }

  /** Materials discovered by recipe (not counting starters or the reward). */
  get discovered(): number {
    let n = 0;
    for (const id of this.unlocked) if (RECIPES[id]) n++;
    return n;
  }

  isUnlocked(id: MaterialId): boolean {
    return this.unlocked.has(id);
  }

  /** A locked recipe whose ingredients (NEEDS) are all unlocked already. */
  withinReach(id: MaterialId): boolean {
    const needs = NEEDS[id];
    return needs !== undefined && !this.unlocked.has(id) && needs.every((n) => this.unlocked.has(n));
  }

  /** Hint for a locked material, or how it was made for an unlocked one. */
  describe(id: MaterialId): string {
    if (STARTERS.includes(id)) return 'You start with this.';
    if (id === REWARD.material) {
      return this.isUnlocked(id) ? REWARD.recipe : `Discover ${REWARD.after} materials to earn this.`;
    }
    if (id === ANOMALY_REWARD.material) {
      return this.isUnlocked(id) ? ANOMALY_REWARD.recipe : 'Find every other anomaly to earn this.';
    }
    const r = RECIPES[id];
    if (!r) return '';
    return this.isUnlocked(id) ? r.recipe : r.hint;
  }

  /**
   * Check what the simulation has created (World.created) and unlock anything new.
   * Returns the newly unlocked materials, in the order they were unlocked (the rewards last).
   */
  update(created: Uint32Array): MaterialId[] {
    const fresh: MaterialId[] = [];
    for (const def of PALETTE) {
      if (!this.unlocked.has(def.id) && RECIPES[def.id] && created[def.id] > 0) {
        this.unlocked.add(def.id);
        fresh.push(def.id);
      }
    }
    if (!this.unlocked.has(REWARD.material) && this.discovered >= REWARD.after) {
      this.unlocked.add(REWARD.material);
      fresh.push(REWARD.material);
    }
    if (!this.unlocked.has(ANOMALY_REWARD.material) && ANOMALY_REWARD.after.every((id) => this.unlocked.has(id))) {
      this.unlocked.add(ANOMALY_REWARD.material);
      fresh.push(ANOMALY_REWARD.material);
    }
    return fresh;
  }

  /** Forget all discoveries; back to the starters. */
  reset(): void {
    this.unlocked.clear();
    for (const id of STARTERS) this.unlocked.add(id);
  }

  /** Unlocked material ids, for saving. */
  toJSON(): number[] {
    return [...this.unlocked];
  }
}
