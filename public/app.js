'use strict';

// ── State ──────────────────────────────────────────────────────────────────
let allTags      = [];
let selectedTags = [];
let fetchedGames = [];
let gameQueue    = []; // shuffled queue — cycles all games before repeating
let rolling      = false;
let currentGame  = null;
let muted        = false;

// ── DOM refs ───────────────────────────────────────────────────────────────
const rollBtn           = document.getElementById('rollBtn');
const rollSub           = document.getElementById('rollSub');
const fetchBtn          = document.getElementById('fetchBtn');
const fetchBtnText      = document.getElementById('fetchBtnText');
const reelStrip         = document.getElementById('reelStrip');
const resultPanel       = document.getElementById('resultPanel');
const statusMsg         = document.getElementById('statusMsg');
const candidateCount    = document.getElementById('candidateCount');
const topbarCount       = document.getElementById('topbarCount');
const tagSearchInput    = document.getElementById('tagSearch');
const tagDropdown       = document.getElementById('tagDropdown');
const selectedTagsEl    = document.getElementById('selectedTags');
const drawer            = document.getElementById('drawer');
const overlay           = document.getElementById('overlay');
const hamburger         = document.getElementById('hamburger');
const closeDrawerBtn    = document.getElementById('closeDrawer');
const statsBar          = document.getElementById('statsBar');
const sideStack         = document.getElementById('sideStack');
const confettiCanvas    = document.getElementById('confettiCanvas');
const cinematicOverlay  = document.getElementById('cinematicOverlay');
const spotlightBox      = document.getElementById('spotlightBox');
const spotlightLabel    = document.getElementById('spotlightLabel');
const spotlightValue    = document.getElementById('spotlightValue');
const muteBtn           = document.getElementById('muteBtn');

// ── Helpers ────────────────────────────────────────────────────────────────
function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Audio ──────────────────────────────────────────────────────────────────
let _audioCtx = null;
let _reelTickTimer = null;

function getAudio() {
  if (!_audioCtx) _audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return _audioCtx;
}

// Synthesised "mechanical click" — short filtered noise burst
function playClick(pitch = 1, vol = 0.35) {
  if (muted) return;
  try {
    const ctx = getAudio();
    const len = Math.floor(ctx.sampleRate * 0.035);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    const decay = ctx.sampleRate * 0.010;
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / decay);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bpf = ctx.createBiquadFilter();
    bpf.type = 'bandpass'; bpf.frequency.value = 700 * pitch; bpf.Q.value = 2.5;
    const g = ctx.createGain(); g.gain.value = vol;
    src.connect(bpf); bpf.connect(g); g.connect(ctx.destination);
    src.start();
  } catch {}
}

// Generic oscillator tone with attack/release envelope
function playTone(freq, type = 'sine', dur = 0.15, vol = 0.3, when = 0) {
  if (muted) return;
  try {
    const ctx = getAudio();
    const t = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.connect(env); env.connect(ctx.destination);
    osc.type = type; osc.frequency.value = freq;
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(vol, t + 0.012);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.start(t); osc.stop(t + dur + 0.05);
  } catch {}
}

// Reel spin ticker — accelerates at start, decelerates to match swivel animation
function startReelTick() {
  stopReelTick();
  const t0 = performance.now();
  function tick() {
    const elapsed = performance.now() - t0;
    if (muted) { if (elapsed < 5300) _reelTickTimer = setTimeout(tick, 100); return; }
    const progress = Math.min(elapsed / 4200, 1);
    // Pitch drops slightly as the reel slows (high = fast, low = slow)
    playClick(1.15 - progress * 0.35, 0.28 + (1 - progress) * 0.12);
    let next;
    if      (elapsed < 4200) next = 55  + progress * 320; // 55 ms → 375 ms
    else if (elapsed < 4750) next = 280;                   // swivel
    else if (elapsed < 5200) next = 420;                   // settle
    else return;
    _reelTickTimer = setTimeout(tick, next);
  }
  tick();
}
function stopReelTick() {
  if (_reelTickTimer) { clearTimeout(_reelTickTimer); _reelTickTimer = null; }
}

// Jackpot: ascending arpeggio C5→E5→G5→C6 with shimmer overtones
function playJackpot() {
  if (muted) return;
  [523, 659, 784, 1047].forEach((freq, i) => {
    playTone(freq,       'sine',     0.5,  0.45, i * 0.13);
    playTone(freq * 2,   'sine',     0.25, 0.15, i * 0.13 + 0.06); // octave shimmer
    playTone(freq * 1.5, 'triangle', 0.18, 0.10, i * 0.13 + 0.03); // fifth overtone
  });
}

// Spotlight pop — quick ascending frequency sweep
function playReveal() {
  if (muted) return;
  try {
    const ctx = getAudio();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.connect(env); env.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(1400, t + 0.11);
    env.gain.setValueAtTime(0.28, t);
    env.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
    osc.start(t); osc.stop(t + 0.32);
  } catch {}
}

// Chip landing — soft thud
function playChipLand() {
  if (muted) return;
  playTone(180, 'triangle', 0.07, 0.18);
  playClick(0.45, 0.18);
}

// Firework boom — low thump + high sparkle cluster
function playFirework() {
  if (muted) return;
  try {
    const ctx = getAudio();
    // Low boom
    const blen = Math.floor(ctx.sampleRate * 0.28);
    const bbuf = ctx.createBuffer(1, blen, ctx.sampleRate);
    const bd   = bbuf.getChannelData(0);
    const bdec = ctx.sampleRate * 0.055;
    for (let i = 0; i < blen; i++) bd[i] = (Math.random() * 2 - 1) * Math.exp(-i / bdec);
    const bsrc = ctx.createBufferSource(); bsrc.buffer = bbuf;
    const lpf  = ctx.createBiquadFilter(); lpf.type = 'lowpass'; lpf.frequency.value = 280;
    const bg   = ctx.createGain(); bg.gain.value = 0.55;
    bsrc.connect(lpf); lpf.connect(bg); bg.connect(ctx.destination);
    bsrc.start();
  } catch {}
  // Sparkle tones
  for (let i = 0; i < 5; i++) {
    playTone(1800 + Math.random() * 2800, 'sine', 0.14, 0.07, Math.random() * 0.18);
  }
}

// Mute toggle
muteBtn.addEventListener('click', () => {
  muted = !muted;
  muteBtn.textContent = muted ? '🔇' : '🔊';
  muteBtn.classList.toggle('muted', muted);
});

// ── Drawer ─────────────────────────────────────────────────────────────────
function openDrawer()   { drawer.classList.add('open');    overlay.classList.remove('hidden'); }
function closeDrawerFn(){ drawer.classList.remove('open'); overlay.classList.add('hidden'); }
hamburger.addEventListener('click', openDrawer);
closeDrawerBtn.addEventListener('click', closeDrawerFn);
overlay.addEventListener('click', closeDrawerFn);

// ── Init ───────────────────────────────────────────────────────────────────
async function init() {
  try {
    const data = await fetch('/api/tags').then(r => r.json());
    data.forEach(g => g.tags.forEach(t => allTags.push({ ...t, category: g.category })));
    buildTagDropdown('');
  } catch { setStatus('Could not load tag list', 'error'); }

  fetchBtn.addEventListener('click', onFetch);
  rollBtn.addEventListener('click', onRoll);

  tagSearchInput.addEventListener('focus', () => {
    tagDropdown.classList.remove('hidden');
    buildTagDropdown(tagSearchInput.value);
  });
  tagSearchInput.addEventListener('input', () => buildTagDropdown(tagSearchInput.value));
  document.addEventListener('click', e => {
    if (!e.target.closest('.tag-search-wrap')) tagDropdown.classList.add('hidden');
  });

  resultPanel.querySelectorAll('.verdict-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!currentGame) return;
      resultPanel.querySelectorAll('.verdict-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      localStorage.setItem(`verdict_${currentGame.appid}`, btn.dataset.verdict);
    });
  });

  const filterEls = '#minprice,#maxprice,#dateMonths,#minScore,#minReviews,#deckCompat,#earlyAccess';
  document.querySelectorAll(filterEls).forEach(el =>
    el.addEventListener('change', invalidateCache));
  document.querySelectorAll('input[name="tagMode"]').forEach(el =>
    el.addEventListener('change', invalidateCache));
}

function invalidateCache() {
  fetchedGames = [];
  gameQueue    = [];
  updateCount(0);
  setRollEnabled(false);
  statsBar.classList.add('hidden');
  sideStack.innerHTML = '';
  sideStack.classList.add('hidden');
}

// Returns the next game from the shuffled queue, refilling when exhausted
function nextGame() {
  if (gameQueue.length === 0) {
    gameQueue = [...fetchedGames].sort(() => Math.random() - 0.5);
  }
  return gameQueue.shift();
}

// ── Tag UI ─────────────────────────────────────────────────────────────────
function buildTagDropdown(query) {
  tagDropdown.innerHTML = '';
  const q = query.toLowerCase();
  const byCategory = {};
  allTags.forEach(t => {
    if (q && !t.name.toLowerCase().includes(q)) return;
    if (!byCategory[t.category]) byCategory[t.category] = [];
    byCategory[t.category].push(t);
  });
  const cats = Object.keys(byCategory);
  if (!cats.length) {
    tagDropdown.innerHTML = '<div class="tag-option" style="color:var(--muted)">No tags found</div>';
    return;
  }
  cats.forEach(cat => {
    const lbl = document.createElement('div');
    lbl.className = 'tag-category-label'; lbl.textContent = cat;
    tagDropdown.appendChild(lbl);
    byCategory[cat].forEach(t => {
      const el = document.createElement('div');
      el.className = 'tag-option' + (selectedTags.find(s => s.id === t.id) ? ' selected' : '');
      el.textContent = t.name;
      el.addEventListener('click', () => {
        if (!selectedTags.find(s => s.id === t.id)) {
          selectedTags.push({ name: t.name, id: t.id });
          renderSelectedTags();
          invalidateCache();
        }
        tagSearchInput.value = '';
        tagDropdown.classList.add('hidden');
      });
      tagDropdown.appendChild(el);
    });
  });
}

function renderSelectedTags() {
  selectedTagsEl.innerHTML = '';
  selectedTags.forEach(t => {
    const chip = document.createElement('div');
    chip.className = 'tag-chip';
    chip.innerHTML = `<span>${t.name}</span><span class="tag-chip-remove" data-id="${t.id}">×</span>`;
    chip.querySelector('.tag-chip-remove').addEventListener('click', () => {
      selectedTags = selectedTags.filter(s => s.id !== t.id);
      renderSelectedTags();
      invalidateCache();
    });
    selectedTagsEl.appendChild(chip);
  });
}

// ── Filters ────────────────────────────────────────────────────────────────
function getFilters() {
  return {
    maxprice:    document.getElementById('maxprice').value || '5',
    minprice:    document.getElementById('minprice').value || '0',
    tags:        selectedTags.map(t => t.id).join(','),
    tagMode:     document.querySelector('input[name="tagMode"]:checked').value,
    dateMonths:  document.getElementById('dateMonths').value,
    minScore:    document.getElementById('minScore').value,
    minReviews:  document.getElementById('minReviews').value,
    earlyAccess: document.getElementById('earlyAccess').checked ? 'true' : 'false',
    deckCompat:  document.getElementById('deckCompat').value,
  };
}

// ── Stats bar ──────────────────────────────────────────────────────────────
function updateStatsBar() {
  const filters = getFilters();

  const tagsEl = document.getElementById('statsTagsContent');
  if (selectedTags.length === 0) {
    tagsEl.textContent = 'Any';
  } else {
    tagsEl.innerHTML = selectedTags
      .map(t => `<span class="stats-tag-chip">${t.name}</span>`)
      .join('');
  }

  const min = parseFloat(filters.minprice) || 0;
  const max = parseFloat(filters.maxprice) || 5;
  document.getElementById('statsPriceContent').textContent =
    min === 0 ? `FREE → $${max}` : `$${min} → $${max}`;

  const dateEl = document.getElementById('dateMonths');
  document.getElementById('statsReleaseContent').textContent =
    dateEl.options[dateEl.selectedIndex].text;

  statsBar.classList.remove('hidden');
}

// ── Count / state helpers ──────────────────────────────────────────────────
function updateCount(n) {
  if (n > 0) {
    candidateCount.textContent = `${n} candidates loaded`;
    topbarCount.textContent    = `${n} games`;
  } else {
    candidateCount.textContent = '';
    topbarCount.textContent    = '';
  }
}

function setRollEnabled(enabled) {
  rollBtn.disabled = !enabled;
  rollSub.textContent = enabled ? 'FIND MY GAME' : 'FETCH GAMES FIRST';
}

// ── Image preloading ───────────────────────────────────────────────────────
function preloadImages(games) {
  // Preload the thumbnail (= header.jpg) used in the reel for every game.
  // Returns a Promise that resolves once all images have either loaded or errored.
  const urls = games.map(g => g.thumbnailUrl);
  let done = 0;
  return new Promise(resolve => {
    if (urls.length === 0) { resolve(); return; }
    urls.forEach(src => {
      const img = new Image();
      img.onload = img.onerror = () => { if (++done === urls.length) resolve(); };
      img.src = src;
    });
  });
}

// ── Fetch ──────────────────────────────────────────────────────────────────
async function onFetch() {
  fetchBtn.disabled = true;
  fetchBtnText.textContent = 'FETCHING…';
  setStatus('<span class="spinner"></span> Fetching from Steam…', 'loading');
  try {
    const params = new URLSearchParams(getFilters());
    const resp = await fetch(`/api/search?${params}`);
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      throw new Error(err.error || `Server error ${resp.status}`);
    }
    const data = await resp.json();
    fetchedGames = data.games || [];
    if (fetchedGames.length === 0) {
      setStatus('No games matched. Try loosening the filters.', 'error');
      setRollEnabled(false);
    } else {
      updateCount(fetchedGames.length);
      updateStatsBar();
      closeDrawerFn();
      setStatus(`<span class="spinner"></span> Loading artwork… (${fetchedGames.length} games)`, 'loading');
      await preloadImages(fetchedGames);
      setRollEnabled(true);
      setStatus(`${fetchedGames.length} games ready to roll.`, 'success');
    }
  } catch (err) {
    setStatus('Error: ' + err.message, 'error');
    setRollEnabled(false);
  } finally {
    fetchBtn.disabled = false;
    fetchBtnText.textContent = 'FETCH GAMES';
  }
}

// ── Roll ───────────────────────────────────────────────────────────────────
async function onRoll() {
  if (rolling || fetchedGames.length === 0) return;
  rolling = true;
  rollBtn.disabled = true;
  playClick(1.8, 0.4); // button click feedback
  resultPanel.classList.add('hidden');
  // Clear previous cinematic side stack
  sideStack.innerHTML = '';
  sideStack.classList.add('hidden');
  setStatus('', '');

  try {
    const winner = nextGame();
    await animateReel(fetchedGames, winner);
    await cinematicReveal(winner);
  } catch (err) {
    setStatus('Roll error: ' + err.message, 'error');
  } finally {
    rolling = false;
    rollBtn.disabled = false;
  }
}

// ── Animation ──────────────────────────────────────────────────────────────
function animateReel(games, winner) {
  return new Promise(resolve => {
    reelStrip.innerHTML = '';

    const CARD_H  = 180 + 8; // card height + gap
    const LEADS   = 32;      // cards before winner
    const TRAILS  = 10;      // cards after winner so overshoot shows real art
    const windowH = document.querySelector('.reel-window').clientHeight;

    // Build leading cards
    const pool = [];
    while (pool.length < LEADS) pool.push(...[...games].sort(() => Math.random() - 0.5));

    // Build trailing cards (loop from games list, exclude winner to avoid dupe right after)
    const trailSeed = [...games].filter(g => g.appid !== winner.appid).sort(() => Math.random() - 0.5);
    const trailPool = [];
    while (trailPool.length < TRAILS) trailPool.push(...trailSeed);

    const strip = [...pool.slice(0, LEADS), winner, ...trailPool.slice(0, TRAILS)];
    const winnerIdx = LEADS;

    strip.forEach((game, i) => {
      const card = document.createElement('div');
      card.className = 'reel-card';

      const img = document.createElement('img');
      img.src     = game.thumbnailUrl;
      img.alt     = game.name;
      img.loading = 'eager';
      img.onerror = () => {
        if (img.src !== game.capsuleUrl) {
          img.src = game.capsuleUrl;
        } else {
          img.style.display = 'none';
          const lbl = document.createElement('div');
          lbl.style.cssText = 'padding:10px;font-size:0.7rem;color:#6060A0;text-align:center;display:flex;align-items:center;justify-content:center;height:100%';
          lbl.textContent = game.name;
          card.appendChild(lbl);
        }
      };
      card.appendChild(img);
      reelStrip.appendChild(card);
      if (i === winnerIdx) card.dataset.winner = '1';
    });

    // Target: translate so winner card is centred in the reel window
    const centerY   = windowH / 2;
    const winnerTop = winnerIdx * CARD_H + CARD_H / 2;
    const targetY   = -(winnerTop - centerY);

    // Overshoot 2 card-heights past the winner (continues further up),
    // then rock back to just before it, then settle on exact position.
    const overshootY  = targetY - CARD_H * 2;      // scrolls ~2 cards past winner
    const undershootY = targetY + CARD_H * 0.35;   // rocks back slightly before winner

    reelStrip.style.transition = 'none';
    reelStrip.style.transform  = 'translateY(0)';
    reelStrip.getBoundingClientRect(); // force reflow

    // Start reel tick sound — decelerates in sync with animation
    startReelTick();

    // ── Phase 1: smooth fast-to-slow deceleration, ending just past winner ──
    // cubic-bezier: starts very fast, slows to near-zero by the end
    reelStrip.style.transition = 'transform 4.2s cubic-bezier(0.04, 0.7, 0.1, 1)';
    reelStrip.style.transform  = `translateY(${overshootY}px)`;

    setTimeout(() => {
      // ── Phase 2: swivel — rock back past the winner ──
      reelStrip.style.transition = 'transform 0.55s cubic-bezier(0.25, 0, 0.5, 1)';
      reelStrip.style.transform  = `translateY(${undershootY}px)`;

      setTimeout(() => {
        // ── Phase 3: settle on winner with slight spring ──
        reelStrip.style.transition = 'transform 0.45s cubic-bezier(0.22, 1, 0.36, 1)';
        reelStrip.style.transform  = `translateY(${targetY}px)`;

        setTimeout(() => {
          stopReelTick();
          // Highlight winner + jackpot flash
          const cards = reelStrip.querySelectorAll('.reel-card');
          if (cards[winnerIdx]) cards[winnerIdx].classList.add('is-winner');
          playJackpot();

          const ov = document.createElement('div');
          ov.className = 'jackpot-overlay';
          ov.innerHTML = '<span class="jackpot-text">JACKPOT!</span>';
          document.querySelector('.reel-window').appendChild(ov);
          setTimeout(() => { ov.remove(); resolve(); }, 1200);
        }, 480);
      }, 580);
    }, 4250);
  });
}

// ── Confetti + fireworks ───────────────────────────────────────────────────
function runConfetti(duration = 10000) {
  confettiCanvas.classList.remove('hidden');
  confettiCanvas.width  = window.innerWidth;
  confettiCanvas.height = window.innerHeight;
  const ctx = confettiCanvas.getContext('2d');
  const COLORS = ['#00FF87','#FF006E','#3A86FF','#FFBE0B','#FF4444','#FFFFFF','#FF8C00','#AA00FF'];

  // Confetti particles
  const confetti = Array.from({ length: 160 }, () => ({
    x:     Math.random() * confettiCanvas.width,
    y:     -Math.random() * confettiCanvas.height * 0.6,
    vx:    (Math.random() - 0.5) * 3,
    vy:    Math.random() * 4 + 2,
    w:     Math.random() * 12 + 4,
    h:     Math.random() * 6 + 2,
    angle: Math.random() * 360,
    spin:  (Math.random() - 0.5) * 8,
    color: COLORS[Math.floor(Math.random() * COLORS.length)],
    alpha: 1,
  }));

  // Firework particles pool
  const sparks = [];
  const FIREWORK_TIMES = [200, 600, 1100, 1800, 2600, 3600, 5000, 7000];
  let fwIdx = 0;
  const startTime = performance.now();
  const endTime   = startTime + duration;
  let raf;

  function addFirework(now) {
    const cx = confettiCanvas.width  * (0.15 + Math.random() * 0.7);
    const cy = confettiCanvas.height * (0.08 + Math.random() * 0.38);
    const color = COLORS[Math.floor(Math.random() * COLORS.length)];
    const count = 36;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const speed = Math.random() * 7 + 3;
      sparks.push({ x: cx, y: cy,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
        color, alpha: 1, r: Math.random() * 3 + 1.5 });
    }
    playFirework();
  }

  function tick(now) {
    const elapsed = now - startTime;

    while (fwIdx < FIREWORK_TIMES.length && elapsed >= FIREWORK_TIMES[fwIdx]) {
      addFirework(now); fwIdx++;
    }

    ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);

    // Draw confetti
    confetti.forEach(p => {
      p.x += p.vx + Math.sin(elapsed * 0.001 + p.y * 0.01) * 0.5;
      p.y += p.vy;
      p.angle += p.spin;
      if (p.y > confettiCanvas.height + 20) {
        p.y = -20; p.x = Math.random() * confettiCanvas.width;
      }
      if (elapsed > duration - 2000) p.alpha = Math.max(0, p.alpha - 0.008);
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle * Math.PI / 180);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });

    // Draw firework sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];
      s.x  += s.vx; s.y  += s.vy;
      s.vy += 0.09; // gravity
      s.vx *= 0.97; s.vy *= 0.97;
      s.alpha -= 0.016;
      if (s.alpha <= 0) { sparks.splice(i, 1); continue; }
      ctx.save();
      ctx.globalAlpha = s.alpha;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (now < endTime) {
      raf = requestAnimationFrame(tick);
    } else {
      confettiCanvas.classList.add('hidden');
    }
  }

  raf = requestAnimationFrame(tick);
  return () => { cancelAnimationFrame(raf); confettiCanvas.classList.add('hidden'); };
}

// ── Cinematic reveal ───────────────────────────────────────────────────────
async function cinematicReveal(game) {
  // Start confetti + fireworks immediately
  runConfetti(12000);

  await delay(400);

  // Build reveal sequence
  const items = [];
  items.push({ label: 'PRICE',    value: game.price || 'N/A',           color: '#00FF87' });
  items.push({ label: 'RELEASED', value: game.released || '—',          color: '#3A86FF' });

  const tags = (game.tags || []).slice(0, 5);
  tags.forEach(tag => items.push({ label: 'TAG', value: tag,            color: '#FF006E' }));

  items.push({ label: 'REVIEWS',  value: game.reviewDesc || 'No Score', color: '#FFBE0B' });

  // Prepare side stack + overlay
  sideStack.innerHTML = '';
  sideStack.classList.remove('hidden');
  cinematicOverlay.classList.remove('hidden');
  await delay(20);
  cinematicOverlay.classList.add('active');

  for (const item of items) {
    // Set spotlight content + color
    spotlightLabel.textContent = item.label;
    spotlightValue.textContent  = item.value;
    spotlightValue.style.color  = item.color;
    spotlightBox.style.borderColor = item.color;
    spotlightBox.style.boxShadow   =
      `0 0 70px ${item.color}44, 0 0 140px ${item.color}22, 0 30px 60px rgba(0,0,8,0.7)`;

    // Pop in
    spotlightBox.classList.remove('pop-in', 'pop-out');
    void spotlightBox.offsetHeight; // force reflow
    spotlightBox.classList.add('pop-in');
    playReveal();

    await delay(950);

    // Create side chip
    const chip = document.createElement('div');
    chip.className = 'stack-chip';
    chip.style.borderColor = item.color;
    chip.innerHTML =
      `<div class="chip-label">${item.label}</div>` +
      `<div class="chip-value" style="color:${item.color}">${item.value}</div>`;
    sideStack.appendChild(chip);

    // Exit spotlight + enter chip simultaneously
    spotlightBox.classList.remove('pop-in');
    spotlightBox.classList.add('pop-out');
    await delay(80);
    chip.classList.add('in');
    playChipLand();
    await delay(300);
    spotlightBox.classList.remove('pop-out');
  }

  // Dismiss overlay — keep side stack visible
  cinematicOverlay.classList.remove('active');
  await delay(300);
  cinematicOverlay.classList.add('hidden');

  await delay(150);
  showResult(game);
}

// ── Result ─────────────────────────────────────────────────────────────────
function showResult(game) {
  currentGame = game;

  const headerImg = document.getElementById('resultHeaderImg');
  headerImg.src = game.headerUrl;
  headerImg.onerror = () => { headerImg.src = game.capsuleUrl; };

  document.getElementById('resultName').textContent    = game.name;
  document.getElementById('resultPrice').textContent   = game.price;
  document.getElementById('resultDate').textContent    = game.released || '—';
  document.getElementById('resultReviews').textContent =
    game.reviewCount > 0 ? `${game.reviewCount.toLocaleString()} reviews` : '';

  const badge = document.getElementById('resultScore');
  badge.textContent = game.reviewDesc || 'No score';
  badge.className   = 'result-score-badge ' + reviewBadgeClass(game.reviewDesc);

  document.getElementById('steamLink').href = game.steamUrl;

  resultPanel.classList.remove('hidden');

  const saved = localStorage.getItem(`verdict_${game.appid}`);
  resultPanel.querySelectorAll('.verdict-btn').forEach(btn =>
    btn.classList.toggle('active', btn.dataset.verdict === saved));

  setTimeout(() => resultPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 100);
}

function reviewBadgeClass(desc) {
  if (!desc) return 'badge-mixed';
  const l = desc.toLowerCase();
  if (l.includes('positive')) return 'badge-positive';
  if (l.includes('negative')) return 'badge-negative';
  return 'badge-mixed';
}

// ── Status ─────────────────────────────────────────────────────────────────
function setStatus(html, type) {
  statusMsg.innerHTML = html;
  statusMsg.className = 'status-msg' + (type ? ' ' + type : '');
}

// ── Start ──────────────────────────────────────────────────────────────────
init();
