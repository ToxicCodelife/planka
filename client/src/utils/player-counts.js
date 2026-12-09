/*!
 * Copyright (c) 2024 PLANKA Software GmbH
 * Licensed under the Fair Use License: https://github.com/plankanban/planka/blob/master/LICENSE.md
 */

export const PLAYER_COUNT_CATEGORIES = [
  { key: 'story', short: 'S', label: 'Story' },
  { key: 'comp', short: 'C', label: 'Comp' },
  { key: 'other', short: 'O', label: 'Other' },
];

const isCount = (value) => Number.isInteger(value) && value >= 1;

// An entry only counts as "data" when it has at least one real number.
export const hasEntryData = (entry) => !!entry && (isCount(entry.min) || isCount(entry.max));

export const hasPlayerCounts = (playerCounts) =>
  !!playerCounts && PLAYER_COUNT_CATEGORIES.some(({ key }) => hasEntryData(playerCounts[key]));

export const formatRange = (entry) => {
  if (!hasEntryData(entry)) {
    return null;
  }

  const hasMin = isCount(entry.min);
  const hasMax = isCount(entry.max);

  if (hasMin && hasMax) {
    return entry.min === entry.max ? `${entry.min}` : `${entry.min}–${entry.max}`;
  }

  return hasMax ? `≤${entry.max}` : `${entry.min}+`;
};

// e.g. "S 1–4 · C 2–8"
export const formatPlayerCounts = (playerCounts) => {
  if (!playerCounts) {
    return '';
  }

  return PLAYER_COUNT_CATEGORIES.map(({ key, short }) => {
    const range = formatRange(playerCounts[key]);
    return range ? `${short} ${range}` : null;
  })
    .filter(Boolean)
    .join(' · ');
};
