/* eslint-disable no-console */
// db/cleanup-wrong-wishlist.js
//
// Removes "want" memberships that an earlier sync added from the wrong part of
// a TrueAchievements wishlist page (a sidebar of unrelated games). A membership
// is a removal candidate only if ALL of these are true:
//   * its status is still "want"
//   * it was created on or after --since=YYYY-MM-DD (the day of the first sync)
//   * the game is NOT on that person's real wishlist (now read correctly)
//   * the person has NOT played the game (Xbox)
// DRY RUN by default. Add --apply to remove them.
//   node db/cleanup-wrong-wishlist.js --since=2026-12-03
//   node db/cleanup-wrong-wishlist.js --since=2026-12-03 --apply
// Cards left with no members at all are only LISTED, never deleted.

process.env.NODE_ENV = process.env.NODE_ENV || 'production';

const fs = require('fs');
const path = require('path');
const sails = require('sails');
const { normalizeKey } = require('../api/services/GameTitleService');

fs.mkdirSync(path.join(__dirname, '..', '.tmp', 'public', 'preloaded-favicons'), {
  recursive: true,
});

const ARGS = process.argv.slice(2);
const APPLY = ARGS.includes('--apply');
const argValue = (name) => {
  const found = ARGS.find((a) => a.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : null;
};
const SINCE = argValue('since');
const USER_FILTER = argValue('user');

sails.load({ hooks: { grunt: false }, log: { level: 'warn' } }, async (err) => {
  if (err) {
    console.error('Failed to lift Sails app:', err);
    process.exit(1);
  }
  try {
    await run();
  } catch (runErr) {
    console.error('Cleanup failed:', runErr);
  }
  sails.lower(() => process.exit(0));
});

async function run() {
  // eslint-disable-next-line global-require
  const TrueAchievementsCollectionService = require('../api/services/TrueAchievementsCollectionService');
  // eslint-disable-next-line global-require
  const XboxLiveService = require('../api/services/XboxLiveService');

  if (!SINCE || Number.isNaN(Date.parse(SINCE))) {
    throw new Error('Pass --since=YYYY-MM-DD (the day the first sync ran), e.g. --since=2026-12-03');
  }
  const sinceTime = new Date(SINCE).getTime();
  console.log(APPLY ? '*** APPLY MODE ***\n' : '--- DRY RUN (add --apply to remove) ---\n');

  const allUsers = await User.find({});
  const actor =
    allUsers.find((u) => String(u.name).trim().toLowerCase() === 'auto') ||
    allUsers.find((u) => u.role === 'admin');

  let users = allUsers.filter((u) => u.trueAchievementsUsername);
  if (USER_FILTER) {
    users = users.filter((u) => String(u.name).toLowerCase().includes(USER_FILTER.toLowerCase()));
  }

  const touchedCards = new Map(); // cardId -> { card, removed: n }
  let removed = 0;

  // eslint-disable-next-line no-restricted-syntax
  for (const user of users) {
    console.log(`Checking ${user.name} ("${user.trueAchievementsUsername}")...`);

    // eslint-disable-next-line no-await-in-loop
    const wishlist = await TrueAchievementsCollectionService.fetchWishlistGames(user.trueAchievementsUsername);
    const wanted = new Set(wishlist.map((g) => normalizeKey(g.name)));
    let played = [];
    try {
      // eslint-disable-next-line no-await-in-loop
      played = await XboxLiveService.fetchPlayedGames(user.trueAchievementsUsername);
    } catch (e) {
      console.warn(`  Xbox fetch failed (${e.message}) -- skipping ${user.name} to be safe.`);
      // eslint-disable-next-line no-continue
      continue;
    }
    const playedKeys = new Set(played.map((g) => normalizeKey(g.name)));
    console.log(`  real wishlist: ${wanted.size} game(s); played: ${playedKeys.size} game(s)`);

    // eslint-disable-next-line no-await-in-loop
    const memberships = await CardMembership.find({ userId: user.id });
    // eslint-disable-next-line no-restricted-syntax
    for (const membership of memberships) {
      if (membership.status === 'want' && new Date(membership.createdAt).getTime() >= sinceTime) {
        // eslint-disable-next-line no-await-in-loop
        const card = await Card.findOne({ id: membership.cardId });
        const key = card ? normalizeKey(card.name) : null;

        if (card && !wanted.has(key) && !playedKeys.has(key)) {
          console.log(`REMOVE ${user.name} from "${card.name}" (want, added ${String(membership.createdAt).slice(0, 10)}; not on their wishlist)`);

          if (APPLY) {
            // eslint-disable-next-line no-await-in-loop
            const list = await List.findOne({ id: card.listId });
            // eslint-disable-next-line no-await-in-loop
            const board = await Board.findOne({ id: card.boardId });
            // eslint-disable-next-line no-await-in-loop
            const project = await Project.findOne({ id: board.projectId });
            // eslint-disable-next-line no-await-in-loop
            await sails.helpers.cardMemberships.deleteOne.with({
              record: membership,
              user,
              project,
              board,
              list,
              card,
              actorUser: actor,
            });
          }
          removed += 1;
          const entry = touchedCards.get(card.id) || { card, removed: 0 };
          entry.removed += 1;
          touchedCards.set(card.id, entry);
        }
      }
    }
  }

  // Cards that would have no members left.
  const emptied = [];
  // eslint-disable-next-line no-restricted-syntax
  for (const { card, removed: count } of touchedCards.values()) {
    // eslint-disable-next-line no-await-in-loop
    const members = await CardMembership.find({ cardId: card.id });
    const remaining = APPLY ? members.length : members.length - count;
    if (remaining <= 0) {
      emptied.push(card.name);
    }
  }

  console.log('\n================ SUMMARY ================');
  console.log(`${APPLY ? 'Memberships removed' : 'Memberships that WOULD be removed'}: ${removed}`);
  console.log(`Cards left with NO members${APPLY ? '' : ' (after removal)'}: ${emptied.length}`);
  emptied.forEach((n) => console.log(`  - ${n}`));
  console.log(emptied.length ? '\n(Those cards are not deleted -- check them and delete or archive by hand.)' : '');
  console.log(APPLY ? '\nDone.' : '\nThis was a dry run. Re-run with --apply to remove these.');
}
