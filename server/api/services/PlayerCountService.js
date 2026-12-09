/* eslint-disable no-console */
// server/api/services/PlayerCountService.js
//
// Works out how many players a game supports, per play style, so cards can
// carry { story, comp, other } entries of { min, max } (see Card.playerCounts).
//
//   story = campaign co-op        (min 1: you can also play it alone)
//   comp  = competitive / versus  (min 2)
//   other = any other co-op, e.g. horde modes (min 2)
//
// Sources: IGDB multiplayer_modes first, then Co-Optimus for anything IGDB had
// nothing on. TrueAchievements is deliberately NOT used for numbers: its flags
// only say "some achievement needs N players", which is a lower bound, not the
// game's cap, and the filter matches on the cap exactly.
//
// Values a person typed by hand (`manual: true`) are never touched.

const CATEGORIES = ['story', 'comp', 'other'];

const isCount = (value) => Number.isInteger(value) && value >= 1;

const hasEntryData = (entry) => !!entry && (isCount(entry.min) || isCount(entry.max));

const maxOf = (rows, fields) =>
  rows.reduce(
    (best, row) =>
      fields.reduce((inner, field) => {
        const value = row[field];
        return typeof value === 'number' && value > inner ? value : inner;
      }, best),
    0,
  );

// rows: raw IGDB multiplayer_modes rows (one per platform).
// Returns { story?, comp?, other? }.
function computeFromIgdb(rows) {
  const found = {};

  if (!rows || rows.length === 0) {
    return found;
  }

  const coopMax = maxOf(rows, ['onlinecoopmax', 'offlinecoopmax']);
  const versusMax = maxOf(rows, ['onlinemax', 'offlinemax']);
  const anyCampaignCoop = rows.some((row) => row.campaigncoop === true);
  const anyCoop = rows.some(
    (row) => row.campaigncoop === true || row.onlinecoop === true || row.offlinecoop === true,
  );

  if (anyCampaignCoop && coopMax >= 2) {
    found.story = { min: 1, max: coopMax };
  } else if (anyCoop && !anyCampaignCoop && coopMax >= 2) {
    found.other = { min: 2, max: coopMax };
  }

  // IGDB's "online max" often just repeats the co-op number for co-op-only games, so only
  // call it competitive when it is bigger than the co-op number, or there is no co-op at all.
  if (versusMax >= 2 && (!anyCoop || versusMax > coopMax)) {
    found.comp = { min: 2, max: versusMax };
  }

  return found;
}

// info: result of CoOptimusService.fetchCoOptimusCoOpInfo -> { onlineCoop, localCoop,
// comboCoop, extras }. Co-Optimus only knows co-op, so this yields story OR other.
function computeFromCoOptimus(info) {
  const found = {};

  if (!info) {
    return found;
  }

  const counts = [info.onlineCoop, info.localCoop, info.comboCoop]
    .filter((entry) => entry && entry.supported && Number.isInteger(entry.maxPlayers))
    .map((entry) => entry.maxPlayers);

  const coopMax = counts.length > 0 ? Math.max(...counts) : 0;

  if (coopMax < 2) {
    return found;
  }

  const isCampaign = (info.extras || []).some((extra) => /campaign/i.test(extra));

  if (isCampaign) {
    found.story = { min: 1, max: coopMax };
  } else {
    found.other = { min: 2, max: coopMax };
  }

  return found;
}

// Combine the two sources. Co-Optimus is only used when IGDB gave no co-op category at all,
// so the two never disagree about whether a game's co-op is "story" or "other".
function combineSources(igdbFound, coOptimusFound) {
  const combined = { ...igdbFound };

  if (!combined.story && !combined.other) {
    if (coOptimusFound.story) {
      combined.story = coOptimusFound.story;
    }
    if (coOptimusFound.other) {
      combined.other = coOptimusFound.other;
    }
  }

  return combined;
}

// existing: card.playerCounts (may be null). found: { story?, comp?, other? }.
// refresh: also replace values a previous run filled in (never hand-typed ones).
// Returns { next, changedCategories }.
function mergeIntoExisting(existing, found, refresh = false) {
  const next = { ...(existing || {}) };
  const changedCategories = [];

  CATEGORIES.forEach((key) => {
    const current = next[key];

    if (current && current.manual) {
      return;
    }

    if (hasEntryData(current) && !refresh) {
      return;
    }

    if (!found[key]) {
      return;
    }

    if (
      current &&
      current.min === found[key].min &&
      current.max === found[key].max &&
      !current.manual
    ) {
      return;
    }

    next[key] = { min: found[key].min, max: found[key].max };
    changedCategories.push(key);
  });

  return { next, changedCategories };
}

async function fetchIgdbRows(gameId, clientId, token) {
  // eslint-disable-next-line global-require
  const axios = require('axios');

  const request = () =>
    axios({
      url: 'https://api.igdb.com/v4/multiplayer_modes',
      method: 'POST',
      headers: {
        'Client-ID': clientId,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'text/plain',
      },
      data: `fields campaigncoop, lancoop, offlinecoop, offlinecoopmax, offlinemax, onlinecoop, onlinecoopmax, onlinemax; where game = ${gameId}; limit 50;`,
    });

  try {
    return (await request()).data || [];
  } catch (err) {
    if (err.response && err.response.status === 429) {
      await new Promise((resolve) => {
        setTimeout(resolve, 3000);
      });
      return (await request()).data || [];
    }
    throw err;
  }
}

module.exports = {
  CATEGORIES,
  hasEntryData,
  computeFromIgdb,
  computeFromCoOptimus,
  combineSources,
  mergeIntoExisting,
  fetchIgdbRows,
};
