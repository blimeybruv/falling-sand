/**
 * Undo snapshots: a scene (materials, pins, figures) plus what a scene file leaves out because it
 * would bloat links and files, but undo must keep, or undoing one stray stroke would put out every
 * fire in the scene and cool everything warm: burn timers, lifetimes (a vent's reservoir, a fire's
 * flicker), colour variation and temperature (in whole degrees), and the ash veil. About 8 bytes a
 * cell. Motion (velocity, charge in flight) starts afresh, as with a scene.
 */
import type { World } from './world';
import { applyScene, captureScene, type Scene } from './scene';

export interface Snapshot {
  scene: Scene;
  shade: Uint8Array;
  life: Int16Array;
  burn: Int16Array;
  /** Temperature, rounded to whole degrees. */
  temp: Int16Array;
  veil: number;
}

export function captureSnapshot(world: World): Snapshot {
  const temp = new Int16Array(world.size);
  const t = world.temp;
  for (let i = 0; i < world.size; i++) temp[i] = Math.round(t[i]);
  return { scene: captureScene(world), shade: world.shade.slice(), life: world.life.slice(), burn: world.burn.slice(), temp, veil: world.veil };
}

/** Put a world back as a snapshot of the same world left it. */
export function applySnapshot(world: World, s: Snapshot): void {
  applyScene(world, s.scene);
  if (s.shade.length !== world.size) return;
  world.shade.set(s.shade);
  world.life.set(s.life);
  world.burn.set(s.burn);
  const t = world.temp;
  for (let i = 0; i < world.size; i++) t[i] = s.temp[i];
  world.veil = s.veil;
}
