/**
 * Saving, loading and sharing scenes in the browser. The sim encodes a scene to bytes
 * (src/sim/scene.ts); this module compresses those bytes with the browser's built-in
 * CompressionStream, turns them into URL-safe text, and moves that text to and from
 * localStorage, files and the page URL's #scene= hash. No servers are involved.
 *
 * Text format: one prefix character, then base64url. 'z' = deflate-raw compressed, 'r' = raw.
 */
import { applyScene, applySettings, captureScene, captureSettings, decodeScene, encodeScene, type Scene, type World } from '../sim';

const STORAGE_KEY = 'falling-sand.scene';
/** The scene as it was when the page was last hidden or closed: apart from the save slot. */
const AUTOSAVE_KEY = 'falling-sand.autosave';
const HASH_PREFIX = '#scene=';

async function transform(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const piped = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const s = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

/** The scene to save or share: its materials, pins and figures, and the Wind, Sun, Edges and Collapse settings. */
function sceneToKeep(world: World): Scene {
  const scene = captureScene(world);
  const settings = captureSettings(world);
  if (settings) scene.settings = settings;
  return scene;
}

/** A scene that has opened. `cut`: it came from a bigger grid, and some of it didn't fit. */
export interface Opened {
  cut: boolean;
}

/** Put a loaded scene in the world, settings and all (an older scene, saved without them, gets the defaults). */
function place(world: World, scene: Scene): Opened {
  const cut = applyScene(world, scene);
  applySettings(world, scene.settings);
  return { cut };
}

export async function sceneToText(world: World): Promise<string> {
  const raw = encodeScene(sceneToKeep(world));
  if (typeof CompressionStream !== 'undefined') {
    const packed = await transform(raw, new CompressionStream('deflate-raw'));
    if (packed.length < raw.length) return 'z' + toBase64Url(packed);
  }
  return 'r' + toBase64Url(raw);
}

export async function textToScene(text: string): Promise<Scene> {
  const t = text.trim();
  let bytes: Uint8Array;
  try {
    bytes = fromBase64Url(t.slice(1));
  } catch {
    throw new Error('Not a falling-sand scene');
  }
  if (t[0] === 'z') {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open compressed scenes');
    try {
      bytes = await transform(bytes, new DecompressionStream('deflate-raw'));
    } catch {
      throw new Error('Scene data is corrupt');
    }
  } else if (t[0] !== 'r') {
    throw new Error('Not a falling-sand scene');
  }
  return decodeScene(bytes);
}

/** Save to this browser's localStorage (one slot). Returns true if that replaced an earlier save. */
export async function saveToBrowser(world: World): Promise<boolean> {
  const replaced = localStorage.getItem(STORAGE_KEY) !== null;
  localStorage.setItem(STORAGE_KEY, await sceneToText(world));
  return replaced;
}

/** Load from localStorage. Returns null if nothing is saved. */
export async function loadFromBrowser(world: World): Promise<Opened | null> {
  const text = localStorage.getItem(STORAGE_KEY);
  if (!text) return null;
  return place(world, await textToScene(text));
}

/** Download the scene as a small text file. */
export async function downloadScene(world: World): Promise<void> {
  const blob = new Blob([await sceneToText(world)], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'falling-sand-scene.txt';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function loadFromFile(world: World, file: File): Promise<Opened> {
  return place(world, await textToScene(await file.text()));
}

/**
 * Put the scene in the page URL (without reloading) and return that URL. The link works
 * wherever the game is hosted, because it's built from the current page address.
 */
export async function shareLink(world: World): Promise<string> {
  const hash = HASH_PREFIX + (await sceneToText(world));
  history.replaceState(null, '', hash);
  return location.href;
}

/** If the page was opened with a #scene= link, load it. Returns null if it wasn't. */
export async function loadFromHash(world: World): Promise<Opened | null> {
  if (!location.hash.startsWith(HASH_PREFIX)) return null;
  return place(world, await textToScene(location.hash.slice(HASH_PREFIX.length)));
}

/**
 * Keep the scene for next time: called when the page is hidden or closed, so a reload, a closed tab
 * or a phone browser dropping a background tab doesn't lose it. Synchronous (uncompressed: the
 * browser may not wait for a compression stream as the page goes), and an empty grid is stored as
 * nothing at all. `example`: the grid holds an example scene (stored with an 'x' in place of the
 * 'r', so goals still rest when it comes back).
 */
export function autosave(world: World, example = false): void {
  try {
    if (world.figures.length === 0 && !world.mat.some((m) => m !== 0) && !captureSettings(world)) {
      localStorage.removeItem(AUTOSAVE_KEY);
      return;
    }
    localStorage.setItem(AUTOSAVE_KEY, (example ? 'x' : 'r') + toBase64Url(encodeScene(sceneToKeep(world))));
  } catch {
    // Storage blocked or full: the scene just won't come back.
  }
}

/**
 * Put back the scene autosaved last time, if there is one. Returns null if there was none, or
 * whether it was an example scene (and whether it was cut to fit: see Opened).
 */
export function restoreAutosave(world: World): (Opened & { example: boolean }) | null {
  try {
    const text = localStorage.getItem(AUTOSAVE_KEY);
    if (!text || (text[0] !== 'r' && text[0] !== 'x')) return null;
    return { ...place(world, decodeScene(fromBase64Url(text.slice(1)))), example: text[0] === 'x' };
  } catch {
    return null;
  }
}
