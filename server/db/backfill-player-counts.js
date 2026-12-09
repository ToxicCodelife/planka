/* eslint-disable no-console, no-await-in-loop */
// db/backfill-player-counts.js
//
// Fills in each card's Players section (Story / Comp / Other, min and max)
// from IGDB, then Co-Optimus for anything IGDB had nothing on.
//
//   - Dry run by default: prints what it WOULD set and changes nothing.
//   - Never touches a value you typed by hand (marked manual in the card).
//   - By default only fills categories that are still empty, so re-running is safe.
//
// Run (inside the container):
//   docker exec planka node db/backfill-player-counts.js            (dry run, all cards)
//   docker exec planka node db/backfill-player-counts.js --apply    (really save)
//
// Options:
//   --apply          save the results (otherwise just print them)
//   --refresh        also replace numbers an earlier run filled in (hand-typed still safe)
//   --limit=N        only look at the first N cards (good for a first test)
//   --only="title"   only cards whose name contains this text
//   --no-coop        skip Co-Optimus (IGDB only; much faster)

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const fs = require('fs');
const path = require('path');
const sails = require('sails');

fs.mkdirSync(path.join(__dirname, '..', '.tmp', 'public', 'preloaded-favicons'), {
  recursive: true,
});

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => {
  const found = args.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3).replace(/^"|"$/g, '') : null;
};

const APPLY = flag('apply');
const REFRESH = flag('refresh');
const NO_COOP = flag('no-coop');
const LIMIT = option('limit') ? parseInt(option('limit'), 10) : null;
const ONLY = option('only');

const DELAY_MS = 350; // IGDB allows about 4 requests a second

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

sails.load({ hooks: { grunt: false }, log: { level: 'warn' } }, async (err) => {
  if (err) {
    console.error('Failed to lift Sails app:', err);
    process.exit(1);
  }

  try {
    await run();
  } catch (runErr) {
    console.error('Backfill failed:', runErr);
  }

  sails.lower(() => process.exit(0));
});

async function run() {
  /* eslint-disable global-require */
  const IgdbService = require('../api/services/IgdbService');
  const PlayerCountService = require('../api/services/PlayerCountService');
  const CoOptimusIndex = require('../api/services/CoOptimusIndex');
  const CoOptimusService = require('../api/services/CoOptimusService');
  const GameTitleService = require('../api/services/GameTitleService');
  /* eslint-enable global-require */

  const clientId =
    process.env.IGDB_CLIENT_ID || (sails.config.custom ? sails.config.custom.igdbClientId : null);
  const clientSecret =
    process.env.IGDB_CLIENT_SECRET ||
    (sails.config.custom ? sails.config.custom.igdbClientSecret : null);

  if (!clientId || !clientSecret) {
    console.error('IGDB credentials are missing from the environment. Nothing done.');
    return;
  }

  const token = await IgdbService.getIgdbToken(clientId, clientSecret);

  let cards = await Card.find({});
  if (ONLY) {
    cards = cards.filter((card) => card.name.toLowerCase().includes(ONLY.toLowerCase()));
  }
  if (LIMIT) {
    cards = cards.slice(0, LIMIT);
  }

  console.log(
    `${APPLY ? 'APPLY' : 'DRY RUN'}: ${cards.length} card(s)` +
      `${REFRESH ? ', refreshing auto-filled values' : ''}${NO_COOP ? ', IGDB only' : ''}.`,
  );

  const stats = { filled: 0, unchanged: 0, nothingFound: 0, igdbMismatch: 0, errors: 0 };

  // Names are looked up without a trailing "(copy)" (left by duplicating a card) and with
  // plain apostrophes.
  const lookupNameOf = (card) =>
    card.name
      .replace(/\s*\(copy\)\s*$/i, '')
      .replace(/[\u2018\u2019]/g, "'")
      .trim();

  // Exact title, or IGDB's title with a ": Subtitle" on the end ("LEGO Batman 2: DC Super
  // Heroes" for a card called "LEGO Batman 2"). Anything looser could be a different game.
  const sameTitle = (igdbName, cardName) => {
    const wanted = GameTitleService.normalizeKey(cardName);

    if (GameTitleService.normalizeKey(igdbName) === wanted) {
      return 'exact';
    }

    const lead = igdbName.split(/\s*[:\u2013\u2014]\s+|\s+-\s+/)[0];
    return GameTitleService.normalizeKey(lead) === wanted ? 'subtitle' : null;
  };

  const processCard = async (card, label) => {
    const existing = card.playerCounts || null;
    const lookupName = lookupNameOf(card);

    // Skip the lookups entirely when there is nothing left that we could fill.
    const canFill = PlayerCountService.CATEGORIES.some((key) => {
      const entry = existing && existing[key];
      if (entry && entry.manual) {
        return false;
      }
      return REFRESH || !PlayerCountService.hasEntryData(entry);
    });

    if (!canFill) {
      stats.unchanged += 1;
      console.log(`${label} -> nothing to fill`);
      return;
    }

    // --- IGDB -------------------------------------------------------------
    let igdbFound = {};
    const game = await IgdbService.searchIgdbGame(lookupName, clientId, token);
    await sleep(DELAY_MS);

    const titleMatch = game ? sameTitle(game.name, lookupName) : null;

    if (titleMatch) {
      if (titleMatch === 'subtitle') {
        console.log(`${label} -> using IGDB's "${game.name}" (same game, longer title)`);
      }
      const rows = await PlayerCountService.fetchIgdbRows(game.id, clientId, token);
      igdbFound = PlayerCountService.computeFromIgdb(rows);
      await sleep(DELAY_MS);
    } else if (game) {
      // A wrong game's numbers would be worse than none, so only exact title matches count.
      stats.igdbMismatch += 1;
      console.log(`${label} -> IGDB matched "${game.name}", not exact, ignoring it`);
    }

    // --- Co-Optimus (only if IGDB gave no co-op category) -------------------
    let coOptimusFound = {};
    if (!NO_COOP && !igdbFound.story && !igdbFound.other) {
      const entry = await CoOptimusIndex.findGameEntry(lookupName);
      if (entry) {
        const info = await CoOptimusService.fetchCoOptimusCoOpInfo(entry.url, lookupName);
        coOptimusFound = PlayerCountService.computeFromCoOptimus(info);
      }
    }

    const found = PlayerCountService.combineSources(igdbFound, coOptimusFound);
    const { next, changedCategories } = PlayerCountService.mergeIntoExisting(
      existing,
      found,
      REFRESH,
    );

    if (changedCategories.length === 0) {
      stats.nothingFound += 1;
      console.log(`${label} -> no player data found`);
      return;
    }

    const summary = changedCategories
      .map((key) => `${key} ${next[key].min}-${next[key].max}`)
      .join(', ');

    if (APPLY) {
      await Card.updateOne({ id: card.id }).set({ playerCounts: next });
    }

    stats.filled += 1;
    console.log(`${label} -> ${summary}`);
  };

  for (let i = 0; i < cards.length; i += 1) {
    const label = `[${i + 1}/${cards.length}] ${cards[i].name}`;

    try {
      await processCard(cards[i], label);
    } catch (cardErr) {
      stats.errors += 1;
      console.warn(`${label} -> failed: ${cardErr.message}`);
    }
  }

  console.log('');
  console.log(
    `Done${APPLY ? '' : ' (dry run, nothing saved)'}: ` +
      `${stats.filled} with numbers, ${stats.nothingFound} with no data found, ` +
      `${stats.unchanged} already complete, ${stats.igdbMismatch} IGDB title mismatches, ` +
      `${stats.errors} errors.`,
  );
}
