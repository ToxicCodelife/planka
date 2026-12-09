/*!
 * Shared logic for matching a card's label/member ids against the current
 * board filter selection, according to the active filter mode.
 */

import { FilterModes, PlayerCategoryModes } from '../constants/Enums';

const CATEGORY_KEYS = ['story', 'comp', 'other'];

// True when the card's player cap (in the chosen category, or in any category when the
// category is "any") is exactly the party size, i.e. extra members could not join anyway.
// Cards without player data never match here, so they behave as before.
const matchesPartyCap = (playerCounts, category, partySize) => {
  if (!playerCounts) {
    return false;
  }

  const keys = category === PlayerCategoryModes.ANY ? CATEGORY_KEYS : [category];

  return keys.some((key) => {
    const entry = playerCounts[key];
    return !!entry && Number.isInteger(entry.max) && entry.max === partySize;
  });
};

// itemIds: ids actually present on the card (e.g. its label ids)
// filterIds: ids currently selected in the filter popup
// mode: FilterModes.ANY | FilterModes.AND | FilterModes.ONLY
// options (members filter only): { playerCounts, category } from the card and the board's
// player category button. Only used in ONLY mode.
const matchesIdsByMode = (itemIds, filterIds, mode, options) => {
  if (filterIds.length === 0) {
    return true;
  }

  switch (mode) {
    case FilterModes.AND:
      // Card must have every selected id (it may also have others)
      return filterIds.every((filterId) => itemIds.includes(filterId));
    case FilterModes.ONLY:
      // Card's id set must exactly equal the selected set...
      if (
        itemIds.length === filterIds.length &&
        filterIds.every((filterId) => itemIds.includes(filterId))
      ) {
        return true;
      }

      // ...or every selected id is on the card and the game cannot take more players than
      // the selected party anyway (party size = number of selected members).
      return (
        !!options &&
        !!options.category &&
        options.category !== PlayerCategoryModes.OFF &&
        filterIds.every((filterId) => itemIds.includes(filterId)) &&
        matchesPartyCap(options.playerCounts, options.category, filterIds.length)
      );
    case FilterModes.ANY:
    default:
      // Card must have at least one selected id (native/original behavior)
      return itemIds.some((itemId) => filterIds.includes(itemId));
  }
};

export default matchesIdsByMode;
