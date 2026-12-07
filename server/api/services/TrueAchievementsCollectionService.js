/* eslint-disable no-console */
// eslint-disable-next-line import/no-extraneous-dependencies
const axios = require('axios');
// eslint-disable-next-line import/no-extraneous-dependencies
const puppeteerCore = require('puppeteer-core');
// eslint-disable-next-line import/no-extraneous-dependencies
const { addExtra } = require('puppeteer-extra');
// eslint-disable-next-line import/no-extraneous-dependencies
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
// eslint-disable-next-line import/no-extraneous-dependencies
const cheerio = require('cheerio');
const fsPromises = require('fs').promises;
const path = require('path');

const puppeteerExtra = addExtra(puppeteerCore);
puppeteerExtra.use(StealthPlugin());

// Same approach as IgdbService's TrueAchievements lookup: Cloudflare's
// interactive managed challenge blocks plain HTTP requests and vanilla
// headless Chromium alike, so this reuses the exact same stealth-plugin
// setup that's already proven to get through for the per-game pages.
const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

// Where debug HTML dumps go when a page comes back with zero games matched
// -- written to disk instead of dumped to the console because the
// gamecollection page's content area is deep in the markup (the first
// couple thousand chars are always header/nav boilerplate), so a short
// console snippet wasn't enough to diagnose it.
const DEBUG_DIR =
  process.env.TA_DEBUG_DIR ||
  (typeof sails !== 'undefined' && sails.config.custom ? sails.config.custom.taDebugDir : null) ||
  path.join(require('os').tmpdir(), 'ta-debug');

// TrueAchievements gamer URLs use a literal "+" for spaces in the gamertag
// (e.g. "Das Chocobo" -> ".../gamer/Das+Chocobo"), not %20.
function toTaSlug(username) {
  return encodeURIComponent(String(username || '').trim()).replace(/%20/g, '+');
}

function guessPlatformFromText(text) {
  if (/xbox\s*360/i.test(text)) {
    return '360';
  }

  if (/xbox\s*(one|series)/i.test(text)) {
    return 'oneOrSeries';
  }

  return null;
}

// Walks up from a game link to the nearest container that plausibly holds
// that row's platform text (table row, list item, or a div wrapping both),
// and guesses the platform from whatever text is in it. Unverified against
// the live markup -- if this keeps returning UNKNOWN in the dry-run output,
// it needs tuning from real logs.
function guessRowPlatform($, anchorEl) {
  let node = $(anchorEl);

  for (let depth = 0; depth < 6; depth += 1) {
    const guess = guessPlatformFromText(node.text());

    if (guess) {
      return guess;
    }

    const tagName = node.prop('tagName');
    if (tagName && /^(TR|LI)$/i.test(tagName)) {
      // Reached a natural row boundary with no platform match inside it --
      // climbing further risks picking up a neighboring row's platform.
      break;
    }

    const parent = node.parent();
    if (parent.length === 0) {
      break;
    }

    node = parent;
  }

  return null;
}

// TA renders some game links as relative ("/game/...") and others -- notably
// the wishlist rows -- as absolute ("https://www.trueachievements.com/game/...").
// Only links inside a wishlist ROW ("wl-head" is the title block of each row).
// The same page also has sidebar lists of unrelated games (class "coveritem"),
// which were being read as if they were on the person's wishlist.
const GAME_LINK_SELECTOR =
  '.wl-head a[href^="/game/"], .wl-head a[href*="trueachievements.com/game/"]';

// Shared by both the axios path and the Puppeteer path -- parses whatever
// HTML it's handed and pulls out { name, slug, platformGuess } for every
// distinct /game/<slug> link found.
function extractGamesFromHtml(html) {
  const $ = cheerio.load(html);

  const seenSlugs = new Set();
  const games = [];
  let candidateCount = 0;

  $(GAME_LINK_SELECTOR).each((_, el) => {
    candidateCount += 1;

    const href = $(el).attr('href') || '';

    // Matches "/game/<slug>" with anything after it too (TA's own game
    // links elsewhere point to "/game/<slug>/achievements", so collection
    // and wishlist rows likely do the same) -- just take the slug itself.
    // Also accepts the absolute form, and keeps DLC paths distinct
    // ("/game/House-Flipper/dlc/Farm" is not the base game).
    const slugMatch = /^(?:https?:\/\/(?:www\.)?trueachievements\.com)?\/game\/([^/?#]+)(\/dlc\/[^/?#]+)?/i.exec(
      href,
    );
    if (!slugMatch) {
      return;
    }

    const slug = slugMatch[1] + (slugMatch[2] || '');
    const name = $(el).text().trim();

    if (!name || seenSlugs.has(slug)) {
      return;
    }

    seenSlugs.add(slug);

    games.push({
      name,
      slug,
      platformGuess: guessRowPlatform($, el),
    });
  });

  return { games, candidateCount };
}

// The wishlist page renders its game list into the initial DOM shortly
// after load -- a plain waitForSelector is enough there (confirmed working).
// The gamecollection/games pages have repeatedly come back with NO /game/
// links at all even after that same wait, a network-idle wait, and a forced
// reload (all ruled out across several dry runs) -- the resulting page is a
// near byte-identical ~94KB shell every time, cut off mid-container with no
// game rows and no XHR/fetch request for game data ever firing. This scroll
// loop is kept as a last-ditch fallback in case a given account's page
// genuinely is scroll-lazy-loaded, but the axios-first attempt in
// fetchGamerPageGames below is the real fix attempt.
async function waitForGamesWithScroll(page, debugLabel, username) {
  const quickHit = await page
    .waitForSelector(GAME_LINK_SELECTOR, { timeout: 8000 })
    .then(() => true)
    .catch(() => false);

  if (quickHit) {
    return true;
  }

  console.log(
    `[TrueAchievements:${debugLabel}] No /game/ links within 8s for "${username}" -- trying scroll-triggered lazy-load as a fallback.`,
  );

  for (let attempt = 0; attempt < 8; attempt += 1) {
    // eslint-disable-next-line no-await-in-loop
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 1200);
    });

    // eslint-disable-next-line no-await-in-loop
    const found = await page.$(GAME_LINK_SELECTOR);
    if (found) {
      console.log(
        `[TrueAchievements:${debugLabel}] Game links appeared for "${username}" after ${attempt + 1} scroll step(s).`,
      );
      return true;
    }
  }

  return false;
}

async function writeDebugHtml(debugLabel, username, html) {
  try {
    await fsPromises.mkdir(DEBUG_DIR, { recursive: true });
    const safeName = `${debugLabel}-${String(username).replace(/[^a-z0-9]/gi, '_')}.html`;
    const filePath = path.join(DEBUG_DIR, safeName);
    await fsPromises.writeFile(filePath, html, 'utf8');
    return filePath;
  } catch (err) {
    console.warn(`[TrueAchievements:${debugLabel}] Failed to write debug HTML to disk: ${err.message}`);
    return null;
  }
}

// Scans the raw HTML for a handful of keywords that would explain an empty
// result without needing to read the whole dump -- printed straight to the
// console alongside the debug-file path.
function scanForHints(html) {
  const hints = [];

  const checks = [
    [/captcha/i, 'mentions "captcha"'],
    [
      /cf-browser-verification|checking your browser|just a moment|challenge-platform|enable javascript and cookies|cf-chl/i,
      'looks like a Cloudflare challenge page',
    ],
    [/sign in|log in|you must be logged in/i, 'mentions signing in / logging in'],
    [/private|not public|has chosen to keep/i, 'mentions a privacy restriction'],
    [/no games (found|match)/i, 'explicitly says no games found/match'],
    [/this gamer('s| has) (achievements|games)/i, "mentions the gamer's achievements/games generically"],
    [/view and filter/i, 'has a "View and Filter" control (collection page UI)'],
    [/data-pt="mygamecollection"/i, 'confirmed on the My Game Collection page'],
    [/data-pt="gamerwishlist"/i, 'confirmed on the Wishlist page'],
    [/data-pt="gamerhome"|data-pt="gamergames"|data-pt="games"/i, 'confirmed on a gamer games/home page'],
    [/404|page not found/i, 'looks like a 404 / not found page'],
  ];

  checks.forEach(([regex, label]) => {
    if (regex.test(html)) {
      hints.push(label);
    }
  });

  return hints;
}

// Tries a plain HTTP GET (no browser at all) before paying for a Chromium
// launch. Several dry runs from this server's own IP showed every XHR/fetch
// request on the /games page is Cloudflare's OWN background check
// (cdn-cgi/trace, the challenge-platform validation POST) and never an
// actual data request -- plus the resulting page is a near-identical ~94KB
// shell regardless of account. That's consistent with Cloudflare treating
// requests from this specific browser fingerprint differently than a plain
// request from this server's own IP (which may have a very different
// reputation than wherever the stealth-Chromium fingerprint gets profiled).
// Mirrors the axios-first/Puppeteer-fallback pattern already used by
// CoOptimusIndex.js and CoOptimusService.js. Returns the games array on
// success, or null if axios didn't get usable data (not an error by
// itself -- the caller falls back to Puppeteer either way).
async function tryAxiosFetch(url, debugLabel, username) {
  try {
    const response = await axios.get(url, {
      headers: {
        'User-Agent': BROWSER_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      timeout: 15000,
      validateStatus: (status) => status < 500,
    });

    if (response.status !== 200 || typeof response.data !== 'string') {
      console.log(
        `[TrueAchievements:${debugLabel}] axios GET for "${username}" got status ${response.status} -- falling back to Puppeteer.`,
      );
      return null;
    }

    const { games, candidateCount } = extractGamesFromHtml(response.data);

    if (games.length === 0) {
      console.log(
        `[TrueAchievements:${debugLabel}] axios GET for "${username}" returned 200 but 0 game links (length ${response.data.length}, raw anchors seen: ${candidateCount}) -- falling back to Puppeteer.`,
      );
      return null;
    }

    console.log(
      `[TrueAchievements:${debugLabel}] axios GET for "${username}" succeeded with ${games.length} game(s) -- skipping Puppeteer entirely.`,
    );
    return games;
  } catch (err) {
    console.log(
      `[TrueAchievements:${debugLabel}] axios GET for "${username}" failed (${err.message}) -- falling back to Puppeteer.`,
    );
    return null;
  }
}

async function fetchGamerPageGames(username, pagePath, debugLabel) {
  const url = `https://www.trueachievements.com/gamer/${toTaSlug(username)}/${pagePath}`;

  const axiosGames = await tryAxiosFetch(url, debugLabel, username);
  if (axiosGames) {
    return axiosGames;
  }

  const executablePath =
    process.env.CHROMIUM_PATH ||
    (sails.config.custom ? sails.config.custom.chromiumPath : null) ||
    '/usr/bin/chromium-browser';

  let browser;
  try {
    browser = await puppeteerExtra.launch({
      executablePath,
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        // Lean flags for running inside Docker: crashpad (the crash reporter)
        // was failing to spawn when the container ran low on processes.
        '--disable-crash-reporter',
        '--disable-breakpad',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--no-zygote',
      ],
    });

    const page = await browser.newPage();
    await page.setUserAgent(BROWSER_UA);

    // The /games and /gamecollection pages both turned out to render an
    // empty "loading" shell with the actual game list fetched in
    // separately by client-side JS afterward (confirmed via a debug HTML
    // dump: the page cut off right after the content container opened,
    // with "loading" text in place of rows). Logging every XHR/fetch
    // request this page makes is the only way to see WHAT it's trying to
    // load and whether that call is failing, slow, or never firing at all.
    page.on('requestfinished', (req) => {
      if (req.resourceType() === 'xhr' || req.resourceType() === 'fetch') {
        const res = req.response();
        console.log(
          `[TrueAchievements:${debugLabel}] XHR ${req.method()} ${req.url()} -> ${
            res ? res.status() : 'no response'
          }`,
        );
      }
    });
    page.on('requestfailed', (req) => {
      if (req.resourceType() === 'xhr' || req.resourceType() === 'fetch') {
        const failure = req.failure();
        console.log(
          `[TrueAchievements:${debugLabel}] XHR FAILED ${req.url()}: ${
            failure ? failure.errorText : 'unknown error'
          }`,
        );
      }
    });

    console.log(`[TrueAchievements:${debugLabel}] Navigating to: ${url}`);

    await page.goto(url, { waitUntil: 'networkidle2', timeout: 25000 });

    // A second, separate network-idle wait -- in case the list's data fetch
    // kicks off just after the initial page-load settles (which goto's own
    // networkidle2 wouldn't catch), this gives it a further window to fire
    // and finish before falling through to the scroll-retry fallback below.
    // Not fatal if this isn't supported by the installed puppeteer-core
    // version or if it times out -- either way just moves on.
    try {
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 10000 });
    } catch (err) {
      /* no further network activity settled within the window -- continue */
    }

    // Ruled out by a dry run: reloading after the initial load didn't
    // change anything (still 0 games, same ~94KB shell), so Cloudflare
    // "unlocking on a follow-up request" wasn't the explanation. Kept as a
    // harmless extra attempt since it's cheap and occasionally still helps
    // with ordinary transient load hiccups.
    try {
      await page.reload({ waitUntil: 'networkidle2', timeout: 25000 });
    } catch (err) {
      /* reload failed -- continue with whatever's already loaded */
    }

    const gotLinks = await waitForGamesWithScroll(page, debugLabel, username);

    if (!gotLinks) {
      console.log(
        `[TrueAchievements:${debugLabel}] Still no /game/ links for "${username}" after scrolling.`,
      );
    }

    // Long lists are often lazy-loaded as you scroll: keep scrolling to the
    // bottom until the number of /game/ links stops growing.
    if (gotLinks) {
      let lastCount = -1;
      let stableRounds = 0;
      for (let step = 0; step < 40 && stableRounds < 3; step += 1) {
        // eslint-disable-next-line no-await-in-loop
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => {
          setTimeout(resolve, 1000);
        });
        // eslint-disable-next-line no-await-in-loop
        const count = await page.$$eval(GAME_LINK_SELECTOR, (els) => els.length);
        if (count === lastCount) {
          stableRounds += 1;
        } else {
          stableRounds = 0;
          lastCount = count;
        }
      }
      console.log(`[TrueAchievements:${debugLabel}] Scrolled to bottom; ${lastCount} game link(s) on page.`);
    }

    // Small settle delay even after links show up -- the list can still be
    // populating additional rows right after the first one appears.
    await new Promise((resolve) => {
      setTimeout(resolve, 1500);
    });

    const html = await page.content();
    const { games, candidateCount } = extractGamesFromHtml(html);

    console.log(
      `[TrueAchievements:${debugLabel}] Parsed ${games.length} game(s) for "${username}": ` +
        `${games.map((g) => g.name).join(' | ') || '(none)'}`,
    );

    if (games.length === 0 || process.env.TA_DEBUG_ALWAYS) {
      const debugFilePath = await writeDebugHtml(debugLabel, username, html);
      const hints = scanForHints(html);

      console.log(
        `[TrueAchievements:${debugLabel}] No game links matched on the page for "${username}" ` +
          `(total HTML length: ${html.length}, raw /game/ anchors seen: ${candidateCount}).`,
      );
      console.log(
        `[TrueAchievements:${debugLabel}] Hints found in the page: ${
          hints.length > 0 ? hints.join('; ') : '(none of the known keywords matched)'
        }`,
      );
      if (debugFilePath) {
        console.log(
          `[TrueAchievements:${debugLabel}] Full page HTML written to: ${debugFilePath} -- ` +
            `open it and search for where this gamer's games should appear (look near ` +
            `"mygamecollection" or any element classed like a game grid/card), then paste ` +
            `back that section so the selector can be tuned to it.`,
        );
      }
    }

    return games;
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}

module.exports = {
  // NOTE: this hits /games (the gamer's public played-games / achievement
  // history list), not /gamecollection. A dry run confirmed /gamecollection
  // needs the viewer to be signed in (its page came back with a "sign in /
  // log in" hint and zero game links, even after the scroll-retry above) --
  // it's a manually-curated ownership list behind that wall, not something
  // this anonymous scraper can read. /games is TrueAchievements' actual
  // core feature (every game the gamer has Xbox Live achievement progress
  // on), is public with no sign-in wall. The trade-off: this won't catch a
  // game someone owns but has 0% progress on yet (that's ONLY visible on
  // the sign-in-gated collection page) -- it covers "games they've
  // actually played," which is the main case.
  async fetchOwnedGames(username) {
    return fetchGamerPageGames(username, 'games', 'owned');
  },

  // The wishlist is paged (25 games per page, "?page=N"). Walk the pages until
  // one adds nothing new, with a safety cap.
  async fetchWishlistGames(username) {
    const MAX_PAGES = 30;
    const all = [];
    const seen = new Set();

    for (let pageNumber = 1; pageNumber <= MAX_PAGES; pageNumber += 1) {
      const pagePath = pageNumber === 1 ? 'wishlist' : `wishlist?page=${pageNumber}`;
      // eslint-disable-next-line no-await-in-loop
      const games = await fetchGamerPageGames(username, pagePath, 'wishlist');

      const fresh = games.filter((g) => {
        const key = g.slug || g.name;
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      });

      console.log(
        `[TrueAchievements:wishlist] Page ${pageNumber} for "${username}": ${games.length} game(s), ${fresh.length} new.`,
      );

      if (fresh.length === 0) {
        break;
      }

      all.push(...fresh);

      // A page with fewer than a full page of games is the last one.
      if (games.length < 25) {
        break;
      }

      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => {
        setTimeout(resolve, 2000);
      });
    }

    return all;
  },

  // Exposed for the scan script / future tuning.
  toTaSlug,
  guessPlatformFromText,
};
