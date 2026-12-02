/*
 * The world's difficulty setting: Normal or Hard (see DIFFICULTY_LEVELS in
 * src/config.js). It belongs to the world, not to the browser, so it rides in
 * the save and, in co-op, the host's world decides for everyone.
 *
 * It is not the ground's difficulty (`difficultyAt` in src/beacons.js), which
 * says how tough the ground a mob arrives on makes it. This is a factor laid
 * over that, read at the moment a hostile spawns or lands a hit, so a change
 * takes hold at once. Whoever must react to a change (the mobs already out,
 * the guests, the save) listens; this layer names none of them.
 */

import { DIFFICULTY_LEVELS, NEW_WORLD_DIFFICULTY } from './config.js';

let current = NEW_WORLD_DIFFICULTY;
const listeners = new Set();

/** Whether a name is one of the difficulty settings. */
export function isDifficulty(name) {
  return Object.prototype.hasOwnProperty.call(DIFFICULTY_LEVELS, name);
}

/** The world's difficulty setting: 'normal' or 'hard'. */
export function worldDifficulty() { return current; }

/** What the menu calls the current setting. */
export function worldDifficultyLabel() { return DIFFICULTY_LEVELS[current].label; }

/**
 * Sets the world's difficulty. An unknown name or the setting already in
 * force changes nothing; otherwise every listener hears `(next, previous)`.
 */
export function setWorldDifficulty(name) {
  if (!isDifficulty(name) || name === current) return false;
  const previous = current;
  current = name;
  for (const listener of listeners) listener(current, previous);
  return true;
}

/**
 * Puts back the setting a world was saved with, as the page boots and before
 * any mob is made. Nobody is told: there is nothing out yet to rescale, and
 * the save it came from already says it.
 */
export function restoreWorldDifficulty(name) {
  if (isDifficulty(name)) current = name;
}

/** The share of a hostile's blow that reaches a walker. */
export function mobDamageFactor() { return DIFFICULTY_LEVELS[current].mobDamage; }

/** The share of its health a hostile spawns with. */
export function mobHealthFactor() { return DIFFICULTY_LEVELS[current].mobHealth; }

/** The health factor of a named setting, for rescaling the mobs already out. */
export function mobHealthFactorOf(name) {
  return isDifficulty(name) ? DIFFICULTY_LEVELS[name].mobHealth : 1;
}

export function onWorldDifficultyChanged(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
