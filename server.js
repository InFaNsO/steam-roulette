const express = require('express');
const axios = require('axios');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

const STEAM_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
  'Cookie': 'birthtime=0; lastagecheckage=1-0-1990; Steam_Language=english; wants_mature_content=1',
};

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// Parse Steam's release date string to a Date object
function parseReleaseDate(str) {
  if (!str) return null;
  // "May 21, 2026" → works with new Date()
  const d = new Date(str);
  if (!isNaN(d)) return d;
  // "21 May, 2026" fallback
  const m = str.match(/(\d+)\s+(\w+),?\s+(\d{4})/);
  if (m) return new Date(`${m[2]} ${m[1]}, ${m[3]}`);
  return null;
}

// Fetch one page from Steam search, with 1 retry on failure
async function fetchSteamPage(params, start) {
  const url = new URL('https://store.steampowered.com/search/results/');
  Object.entries({ ...params, start, json: 1, infinite: 1 }).forEach(([k, v]) => {
    url.searchParams.set(String(k), String(v));
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await axios.get(url.toString(), { headers: STEAM_HEADERS, timeout: 18000 });
      if (!resp.data || typeof resp.data !== 'object') throw new Error('Non-JSON response from Steam');
      return resp.data;
    } catch (err) {
      if (attempt === 0) {
        console.warn(`Steam fetch failed (attempt 1): ${err.message} — retrying after 1.5s`);
        await sleep(1500);
      } else {
        throw new Error(`Steam fetch failed after retry: ${err.message}`);
      }
    }
  }
}

function htmlDecode(str) {
  return str
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

// Tag ID → name lookup (populated after TAGS is defined at the bottom)
const TAG_ID_MAP = {};

// Parse Steam search results HTML into a game list
function parseItems(html) {
  const games = [];
  const entries = html.split(/(?=<a [^>]*data-ds-appid=)/);
  for (const entry of entries) {
    const appidMatch = entry.match(/data-ds-appid="(\d+)"/);
    if (!appidMatch) continue;
    const appid = appidMatch[1];

    const nameMatch = entry.match(/<span class="title">([^<]+)<\/span>/);
    if (!nameMatch) continue;
    const name = htmlDecode(nameMatch[1].trim());

    const releasedMatch = entry.match(/class="search_released[^"]*">\s*([\w ,]+?)\s*<\/div>/);
    const released = releasedMatch ? releasedMatch[1].trim() : '';

    // Tooltip: "Mostly Positive&lt;br&gt;76% of the 25 user reviews..."
    const reviewMatch = entry.match(/data-tooltip-html="([^"]+)"/);
    let reviewDesc = '', reviewCount = 0;
    if (reviewMatch) {
      const tooltip = htmlDecode(reviewMatch[1]);
      const brIdx = tooltip.indexOf('<br>');
      if (brIdx > -1) reviewDesc = tooltip.substring(0, brIdx).trim();
      const countMatch = tooltip.match(/the ([\d,]+) user review/);
      if (countMatch) reviewCount = parseInt(countMatch[1].replace(/,/g, ''), 10);
    }

    const priceMatch = entry.match(/class="search_price_discount_combined[^"]*"\s+data-price-final="(\d+)"/);
    if (!priceMatch) continue;
    const priceCents = parseInt(priceMatch[1], 10);

    // Grab capsule URL directly from search HTML as fallback thumbnail
    const capsuleSrcMatch = entry.match(/class="search_capsule"[^>]*>[\s\S]*?<img src="([^"]+)"/);
    const searchCapsule = capsuleSrcMatch ? capsuleSrcMatch[1] : '';

    // Extract per-game tag IDs and resolve to names
    const tagidsMatch = entry.match(/data-ds-tagids=["']?\[([^\]"']*)\]/);
    const rawTagIds = tagidsMatch
      ? tagidsMatch[1].split(',').map(s => parseInt(s.trim())).filter(n => !isNaN(n))
      : [];
    const topTagIds = rawTagIds.slice(0, 5); // first 5 positions in Steam's priority order
    const gameTags = rawTagIds.map(id => TAG_ID_MAP[id]).filter(Boolean).slice(0, 8);

    games.push({
      appid, name, released, reviewDesc, reviewCount, priceCents,
      price: priceCents === 0 ? 'Free' : `$${(priceCents / 100).toFixed(2)}`,
      tags: gameTags, topTagIds,
      thumbnailUrl: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`,
      headerUrl:    `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/header.jpg`,
      capsuleUrl:   searchCapsule || `https://cdn.cloudflare.steamstatic.com/steam/apps/${appid}/capsule_616x353.jpg`,
      steamUrl: `https://store.steampowered.com/app/${appid}/`,
    });
  }
  return games;
}

const REVIEW_SCORE_MAP = {
  'Overwhelmingly Positive': 9, 'Very Positive': 8,
  'Mostly Positive': 7, 'Positive': 7,
  'Mixed': 5, 'Mostly Negative': 3,
  'Very Negative': 2, 'Overwhelmingly Negative': 1,
};
function reviewScoreNum(desc) { return REVIEW_SCORE_MAP[desc] || 0; }

app.get('/api/search', async (req, res) => {
  try {
    const {
      maxprice    = '5',
      minprice    = '0',
      tags        = '',
      tagMode     = 'and',
      minScore    = '6',
      earlyAccess = 'false',
      deckCompat  = '0',
      dateMonths  = '24',
      minReviews  = '10',
    } = req.query;

    const steamParams = {
      cc: 'US', l: 'english',
      sort_by: 'Released_DESC',
      count: 100,
      category1: 998, // games only — no DLC / soundtracks
    };

    if (maxprice && maxprice !== 'any') steamParams.maxprice = maxprice;

    let tagIds = tags ? tags.split(',').map(t => t.trim()).filter(Boolean) : [];
    if (earlyAccess === 'false') tagIds = tagIds.filter(t => t !== '-493').concat(['-493']);
    if (deckCompat !== '0') steamParams['deck_compatibility[0]'] = deckCompat;

    let allGames = [];
    const seen = new Set();

    const fetchPages = async (params) => {
      for (let start = 0; start < 300; start += 100) {
        const data = await fetchSteamPage(params, start);
        if (!data || !data.results_html) break;
        const items = parseItems(data.results_html);
        if (items.length === 0) break;
        for (const g of items) {
          if (!seen.has(g.appid)) { seen.add(g.appid); allGames.push(g); }
        }
        if (items.length < 100) break;
        if (allGames.length >= 500) break;
        await sleep(300); // polite delay between pages
      }
    };

    const positiveTags = tagIds.filter(t => !t.startsWith('-'));
    const negativeTags = tagIds.filter(t => t.startsWith('-'));

    if (tagMode === 'or' && positiveTags.length > 1) {
      // Fetch one page per positive tag, merge results
      for (const tag of positiveTags) {
        await fetchPages({ ...steamParams, tags: [...negativeTags, tag].join(',') });
        if (allGames.length >= 500) break;
      }
    } else {
      if (tagIds.length) steamParams.tags = tagIds.join(',');
      await fetchPages(steamParams);
    }

    // Server-side post-filters
    const minPriceNum  = parseFloat(minprice) * 100;
    const minScoreNum  = parseInt(minScore, 10);
    const minReviewsNum = parseInt(minReviews, 10);
    const dateLimit = (dateMonths !== 'any')
      ? new Date(Date.now() - parseInt(dateMonths, 10) * 30 * 24 * 60 * 60 * 1000)
      : null;

    const posTagNums = positiveTags.map(Number);

    const filtered = allGames.filter(g => {
      if (minPriceNum > 0 && g.priceCents > 0 && g.priceCents < minPriceNum) return false;
      if (minScoreNum > 0 && reviewScoreNum(g.reviewDesc) < minScoreNum) return false;
      if (minReviewsNum > 0 && g.reviewCount < minReviewsNum) return false;
      if (dateLimit) {
        const d = parseReleaseDate(g.released);
        if (d && d < dateLimit) return false;
      }
      // Require at least one searched tag to appear in the game's top-5 tags
      if (posTagNums.length > 0 && !posTagNums.some(tid => g.topTagIds.includes(tid))) return false;
      return true;
    });

    res.json({ total: filtered.length, games: filtered });
  } catch (err) {
    console.error('Search error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/tags', (req, res) => { res.json(TAGS); });

app.listen(PORT, () => console.log(`Steam Roulette → http://localhost:${PORT}`));


// ── Tag catalogue ────────────────────────────────────────────────────────────
const TAGS = [
  { category: 'Genre', tags: [
    { name: 'Action', id: 19 }, { name: 'Adventure', id: 21 },
    { name: 'Casual', id: 597 }, { name: 'RPG', id: 122 },
    { name: 'Simulation', id: 599 }, { name: 'Strategy', id: 9 },
    { name: 'Sports', id: 701 }, { name: 'Racing', id: 699 },
    { name: 'Fighting', id: 1743 }, { name: 'Horror', id: 1667 },
    { name: 'Indie', id: 492 }, { name: 'Puzzle', id: 1664 },
  ]},
  { category: 'Roguelike / Dungeon', tags: [
    { name: 'Roguelike', id: 1716 }, { name: 'Roguelite', id: 3959 },
    { name: 'Action Roguelike', id: 42804 }, { name: 'Traditional Roguelike', id: 454187 },
    { name: 'Roguelike Deckbuilder', id: 1091588 }, { name: 'Metroidvania', id: 1628 },
    { name: 'Dungeon Crawler', id: 1720 }, { name: 'Mystery Dungeon', id: 198631 },
    { name: 'Souls-like', id: 29482 }, { name: 'Boss Rush', id: 11095 },
  ]},
  { category: 'Subgenre / Game Type', tags: [
    { name: 'Action RPG', id: 4231 }, { name: 'Action-Adventure', id: 4106 },
    { name: 'CRPG', id: 4474 }, { name: 'JRPG', id: 4434 },
    { name: 'Party-Based RPG', id: 10695 }, { name: 'Strategy RPG', id: 17305 },
    { name: 'Tactical RPG', id: 21725 }, { name: 'Grand Strategy', id: 4364 },
    { name: '4X', id: 1670 }, { name: 'RTS', id: 1676 },
    { name: 'Real Time Tactics', id: 3813 }, { name: 'Tower Defense', id: 1645 },
    { name: 'City Builder', id: 4328 }, { name: 'Colony Sim', id: 220585 },
    { name: 'Management', id: 12472 }, { name: 'God Game', id: 5300 },
    { name: 'MMORPG', id: 1754 }, { name: 'MOBA', id: 1718 },
  ]},
  { category: 'Shooter', tags: [
    { name: 'FPS', id: 1663 }, { name: 'Third-Person Shooter', id: 3814 },
    { name: 'Top-Down Shooter', id: 4637 }, { name: 'Twin Stick Shooter', id: 4758 },
    { name: 'Arena Shooter', id: 5547 }, { name: 'Hero Shooter', id: 620519 },
    { name: 'Looter Shooter', id: 353880 }, { name: 'Boomer Shooter', id: 1023537 },
    { name: 'Extraction Shooter', id: 1199779 }, { name: "Shoot 'Em Up", id: 4255 },
    { name: 'Bullet Hell', id: 4885 }, { name: 'On-Rails Shooter', id: 56690 },
  ]},
  { category: 'Platformer', tags: [
    { name: 'Platformer', id: 1625 }, { name: '2D Platformer', id: 5379 },
    { name: '3D Platformer', id: 5395 }, { name: 'Precision Platformer', id: 3877 },
    { name: 'Puzzle Platformer', id: 5537 }, { name: 'Runner', id: 8666 },
    { name: 'Parkour', id: 4036 }, { name: 'Side Scroller', id: 3798 },
  ]},
  { category: 'Puzzle / Logic', tags: [
    { name: 'Puzzle', id: 1664 }, { name: 'Logic', id: 6129 },
    { name: 'Match 3', id: 1665 }, { name: 'Sokoban', id: 1730 },
    { name: 'Word Game', id: 24003 }, { name: 'Hidden Object', id: 1738 },
    { name: 'Escape Room', id: 769306 }, { name: 'Trivia', id: 10437 },
  ]},
  { category: 'Card / Board / Tabletop', tags: [
    { name: 'Card Game', id: 1666 }, { name: 'Card Battler', id: 791774 },
    { name: 'Deckbuilding', id: 32322 }, { name: 'Trading Card Game', id: 9271 },
    { name: 'Board Game', id: 1770 }, { name: 'Tabletop', id: 17389 },
    { name: 'Auto Battler', id: 1084988 }, { name: 'Chess', id: 4184 },
    { name: 'Dice', id: 7556 }, { name: 'Solitaire', id: 13070 },
  ]},
  { category: 'Survival / Crafting / Open World', tags: [
    { name: 'Survival', id: 1662 }, { name: 'Survival Horror', id: 3978 },
    { name: 'Open World', id: 1695 }, { name: 'Sandbox', id: 3810 },
    { name: 'Crafting', id: 1702 }, { name: 'Building', id: 1643 },
    { name: 'Base Building', id: 7332 }, { name: 'Resource Management', id: 8945 },
    { name: 'Open World Survival Craft', id: 1100689 }, { name: 'Exploration', id: 3834 },
    { name: 'Mining', id: 5981 }, { name: 'Farming Sim', id: 87918 },
    { name: 'Automation', id: 255534 },
  ]},
  { category: 'Multiplayer / Co-op', tags: [
    { name: 'Singleplayer', id: 4182 }, { name: 'Multiplayer', id: 3859 },
    { name: 'Co-op', id: 1685 }, { name: 'Online Co-Op', id: 3843 },
    { name: 'Local Co-Op', id: 3841 }, { name: 'Local Multiplayer', id: 7368 },
    { name: 'PvP', id: 1775 }, { name: 'PvE', id: 6730 },
    { name: 'Battle Royale', id: 176981 }, { name: 'Social Deduction', id: 745697 },
    { name: 'Co-op Campaign', id: 4508 }, { name: '4 Player Local', id: 4840 },
  ]},
  { category: 'Combat / Action', tags: [
    { name: 'Combat', id: 3993 }, { name: 'Hack and Slash', id: 1646 },
    { name: "Beat 'em up", id: 4158 }, { name: 'Stealth', id: 1687 },
    { name: 'Tactical', id: 1708 }, { name: 'Swordplay', id: 4608 },
    { name: 'Martial Arts', id: 6915 }, { name: 'Bullet Time', id: 5796 },
  ]},
  { category: 'Turn-Based', tags: [
    { name: 'Turn-Based', id: 1677 }, { name: 'Turn-Based Strategy', id: 1741 },
    { name: 'Turn-Based Tactics', id: 14139 }, { name: 'Turn-Based Combat', id: 4325 },
    { name: 'Wargame', id: 4684 }, { name: 'Hex Grid', id: 1717 },
  ]},
  { category: 'Setting / Theme', tags: [
    { name: 'Fantasy', id: 1684 }, { name: 'Dark Fantasy', id: 4604 },
    { name: 'Sci-fi', id: 3942 }, { name: 'Cyberpunk', id: 4115 },
    { name: 'Post-apocalyptic', id: 3835 }, { name: 'Dystopian', id: 5030 },
    { name: 'Medieval', id: 4172 }, { name: 'Historical', id: 3987 },
    { name: 'Space', id: 1755 }, { name: 'Futuristic', id: 4295 },
    { name: 'Steampunk', id: 1777 }, { name: 'Mythology', id: 16094 },
    { name: 'Western', id: 1647 }, { name: 'Gothic', id: 3952 },
    { name: 'Supernatural', id: 10808 }, { name: 'Lovecraftian', id: 7432 },
    { name: 'Noir', id: 6052 }, { name: 'Psychedelic', id: 1714 },
    { name: 'Surreal', id: 1710 }, { name: 'World War II', id: 4150 },
  ]},
  { category: 'Visual Style', tags: [
    { name: '2D', id: 3871 }, { name: '3D', id: 4191 },
    { name: 'Pixel Graphics', id: 3964 }, { name: 'Hand-drawn', id: 6815 },
    { name: 'Stylized', id: 4252 }, { name: 'Anime', id: 4085 },
    { name: 'Cartoon', id: 4562 }, { name: 'Colorful', id: 4305 },
    { name: 'Minimalist', id: 4094 }, { name: 'Realistic', id: 4175 },
    { name: 'Retro', id: 4004 }, { name: 'Voxel', id: 1732 },
    { name: 'Isometric', id: 5851 }, { name: 'Comic Book', id: 1751 },
  ]},
  { category: 'Narrative / Story', tags: [
    { name: 'Story Rich', id: 1742 }, { name: 'Narrative', id: 7702 },
    { name: 'Choices Matter', id: 6426 }, { name: 'Multiple Endings', id: 6971 },
    { name: 'Visual Novel', id: 3799 }, { name: 'Interactive Fiction', id: 11014 },
    { name: 'Point & Click', id: 1698 }, { name: 'Dialogue Heavy', id: 42152 },
    { name: 'Investigation', id: 8369 }, { name: 'Mystery', id: 5716 },
    { name: 'Walking Simulator', id: 5900 }, { name: 'FMV', id: 18594 },
  ]},
  { category: 'Player Experience / Feel', tags: [
    { name: 'Relaxing', id: 1654 }, { name: 'Cozy', id: 97376 },
    { name: 'Wholesome', id: 552282 }, { name: 'Atmospheric', id: 4166 },
    { name: 'Difficult', id: 4026 }, { name: 'Fast-Paced', id: 1734 },
    { name: 'Funny', id: 4136 }, { name: 'Dark Humor', id: 5923 },
    { name: 'Emotional', id: 5608 }, { name: 'Perma Death', id: 1759 },
    { name: 'Procedural Generation', id: 5125 }, { name: 'Great Soundtrack', id: 1756 },
  ]},
  { category: 'Platform / Access', tags: [
    { name: 'Early Access', id: 493 }, { name: 'Free to Play', id: 113 },
    { name: 'VR', id: 21978 }, { name: 'Controller', id: 7481 },
    { name: 'Moddable', id: 1669 }, { name: 'Incremental', id: 560542 },
  ]},
];

// Populate lookup — runs synchronously at startup, before any HTTP request can arrive
TAGS.forEach(cat => cat.tags.forEach(t => { TAG_ID_MAP[t.id] = t.name; }));
