'use strict';

const CONFIG = {
  gnewsApiKey: '',
  productHuntToken: '',
  sources: {
    hackernews: { enabled: true, count: 1 },
    reddit: { enabled: true, count: 1, subs: ['r/conservative', 'r/AmItheAsshole/controversial'] },
    lemmy: { enabled: true, count: 1, instance: 'https://lemmy.world' },
    gnews: { enabled: true, count: 1 },
    devto: { enabled: true, count: 1 },
    producthunt: { enabled: false, count: 1 }
  },
  sharedCacheMs: 60 * 60 * 1000
};

const storage = (typeof chrome !== 'undefined' && chrome.storage)
  ? chrome.storage.sync
  : {
      get: (keys, cb) => {
        if (Array.isArray(keys)) {
          const out = {};
          keys.forEach(k => out[k] = JSON.parse(localStorage.getItem(k) || 'null'));
          cb(out);
        } else {
          const v = JSON.parse(localStorage.getItem(keys) || 'null');
          cb({ [keys]: v });
        }
      },
      set: (obj, cb) => {
        try {
          Object.keys(obj).forEach(k => {
            const value = JSON.stringify(obj[k]);
            if (value.length > 8192) {
              console.warn(`Storage quota exceeded for key ${k}; splitting or skipping`);
              return;
            }
            localStorage.setItem(k, value);
          });
          cb && cb();
        } catch (e) {
          console.error('Storage set error:', e);
        }
      }
    };

function getConfigString() {
  return Object.keys(CONFIG.sources).sort().map(k => {
    const v = CONFIG.sources[k];
    return `${k}:${v.enabled}:${v.count}`;
  }).join(',');
}
let CACHE_KEY = 'cachedNews_' + getConfigString();
let CACHE_TIME_KEY = 'cachedNewsTime_' + getConfigString();
const newsListEl = document.getElementById('news-list');
const newsStatusEl = document.getElementById('news-status');
const refreshBtn = document.getElementById('refresh-news');
const previewCard = document.getElementById('preview-card');
const lightbox = document.getElementById('lightbox');
const lightboxImg = document.getElementById('lightbox-img');
const lightboxCaption = document.getElementById('lightbox-caption');
const lightboxClose = document.getElementById('lightbox-close');

async function safeFetchJson(url, opts = {}) {
  try {
    const res = await fetch(url, opts);
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    return res.json();
  } catch (e) {
    console.error(`Fetch error for ${url}:`, e.message);
    throw e;
  }
}

function makeItem({ title, url, timestamp, source, excerpt, image }) {
  return {
    title: title || '(no title)',
    url: url || '#',
    timestamp: timestamp ? Number(timestamp) : Date.now(),
    source: source || 'unknown',
    excerpt: excerpt || '',
    image: image || null
  };
}

function timeAgoShort(ts) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}

function escapeHtml(str = '') {
  return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

async function getCachedData(cacheKey, cacheTimeKey, cacheDuration, fetchFn) {
  return new Promise((resolve) => {
    storage.get([cacheKey, cacheTimeKey, 'fetchLock'], async (data) => {
      const now = Date.now();
      const hasValidCache = data && data[cacheKey] && data[cacheTimeKey] && (now - data[cacheTimeKey] < cacheDuration);
      if (hasValidCache) {
        resolve(data[cacheKey]);
        return;
      }
      if (data.fetchLock && now - data.fetchLock.timestamp < 30 * 1000) {
        console.log('Fetch locked by another tab; using stale data or waiting');
        resolve(data[cacheKey] || null);
        return;
      }
      storage.set({ fetchLock: { timestamp: now } }, async () => {
        try {
          const fresh = await fetchFn();
          const limited = Array.isArray(fresh) ? fresh.slice(0, 10) : fresh;
          storage.set({ [cacheKey]: limited, [cacheTimeKey]: now, fetchLock: null });
          resolve(limited);
        } catch (err) {
          console.error('Fetch error:', err);
          storage.set({ fetchLock: null });
          resolve(data[cacheKey] || null);
        }
      });
    });
  });
}

async function fetchHackerNews(count = 3) {
  if (!CONFIG.sources.hackernews.enabled) return [];
  try {
    const ids = await safeFetchJson('https://hacker-news.firebaseio.com/v0/topstories.json');
    const top = (Array.isArray(ids) ? ids.slice(0, Math.max(10, count)) : []).slice(0, count);
    const out = [];
    for (const id of top) {
      try {
        const it = await safeFetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`);
        if (it && it.title) {
          out.push(makeItem({
            title: it.title,
            url: it.url || `https://news.ycombinator.com/item?id=${id}`,
            timestamp: it.time ? it.time * 1000 : Date.now(),
            source: 'Hacker News',
            excerpt: it.text || ''
          }));
        }
      } catch (e) {
        console.warn(`HN item ${id} fetch failed:`, e);
      }
    }
    return out;
  } catch (e) {
    console.warn('HN fetch failed:', e);
    return [];
  }
}

async function fetchReddit(count = 3) {
  if (!CONFIG.sources.reddit.enabled) return [];
  const subs = [...new Set(CONFIG.sources.reddit.subs || [])];
  const all = [];
  for (const sub of subs) {
    try {
      const url = `https://old.reddit.com/${sub}.json?limit=${count}`;
      const data = await safeFetchJson(url, { headers: { 'Accept': 'application/json' } });
      const children = data?.data?.children || [];
      for (const c of children.slice(0, count)) {
        const d = c.data;
        all.push(makeItem({
          title: d.title,
          url: `https://old.reddit.com${d.permalink}`,
          timestamp: d.created_utc ? d.created_utc * 1000 : Date.now(),
          source: `Reddit/${sub}`,
          excerpt: d.selftext || ''
        }));
      }
    } catch (e) {
      console.warn(`Reddit fetch failed for ${sub}:`, e);
    }
  }
  return all;
}

async function fetchLemmy(count = 3) {
  if (!CONFIG.sources.lemmy.enabled) return [];
  try {
    const instance = CONFIG.sources.lemmy.instance || 'https://lemmy.world';
    const url = `${instance.replace(/\/$/, '')}/api/v3/post/list?type=All&page=1&limit=${Math.max(10, count)}&sort=Hot`;
    const data = await safeFetchJson(url);
    const posts = data?.posts || [];
    return posts.slice(0, count).map(p => {
      const post = p.post || p;
      const community = p.community?.name || post.community_name || 'lemmy';
      return makeItem({
        title: post.name || post.title || '(lemmy)',
        url: post.url || `${instance}/post/${post.id}`,
        timestamp: post.published ? new Date(post.published).getTime() : Date.now(),
        source: `Lemmy/${community}`,
        excerpt: post.body || ''
      });
    });
  } catch (e) {
    console.warn('Lemmy fetch failed:', e);
    return [];
  }
}

async function fetchGNews(count = 3) {
  if (!CONFIG.sources.gnews.enabled) return [];
  const key = CONFIG.gnewsApiKey;
  if (!key) {
    console.warn('GNews API key not set; skipping Google News');
    return [];
  }
  try {
    const url = `https://gnews.io/api/v4/top-headlines?token=${encodeURIComponent(key)}&lang=en&country=us&max=${count}`;
    const data = await safeFetchJson(url);
    const articles = data?.articles || [];
    return articles.slice(0, count).map(a => makeItem({
      title: a.title,
      url: a.url,
      timestamp: a.publishedAt ? new Date(a.publishedAt).getTime() : Date.now(),
      source: 'Google News',
      excerpt: a.description || a.content || '',
      image: a.image || null
    }));
  } catch (e) {
    console.warn('GNews fetch failed:', e);
    return [];
  }
}

async function fetchDevTo(count = 3) {
  if (!CONFIG.sources.devto.enabled) return [];
  try {
    const url = `https://dev.to/api/articles?per_page=${count}`;
    const data = await safeFetchJson(url);
    return (data || []).slice(0, count).map(a => makeItem({
      title: a.title,
      url: a.url,
      timestamp: a.published_at ? new Date(a.published_at).getTime() : Date.now(),
      source: 'Dev.to',
      excerpt: a.description || a.body_markdown?.slice(0, 300) || '',
      image: a.cover_image || a.social_image || null
    }));
  } catch (e) {
    console.warn('Dev.to fetch failed:', e);
    return [];
  }
}

async function fetchProductHunt(count = 3) {
  if (!CONFIG.sources.producthunt.enabled) return [];
  const token = CONFIG.productHuntToken || '';
  if (token) {
    try {
      const query = `
        { posts(order: VOTES, first: ${count}) {
          edges { node { name tagline discussion_url thumbnail { url } } }
        } }
      `;
      const res = await fetch('https://api.producthunt.com/v2/api/graphql', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ query })
      });
      const json = await res.json();
      const posts = (json?.data?.posts?.edges || []).map(e => e.node);
      return posts.map(p => makeItem({
        title: p.name + (p.tagline ? ` — ${p.tagline}` : ''),
        url: p.discussion_url || 'https://www.producthunt.com',
        timestamp: Date.now(),
        source: 'Product Hunt',
        excerpt: p.tagline || '',
        image: p.thumbnail?.url || null
      })).slice(0, count);
    } catch (e) {
      console.warn('Product Hunt API failed:', e);
    }
  }
  try {
    const rssUrl = encodeURIComponent('https://www.producthunt.com/feed');
    const proxy = `https://api.rss2json.com/v1/api.json?rss_url=${rssUrl}`;
    const data = await safeFetchJson(proxy);
    const items = data?.items || [];
    return items.slice(0, count).map(it => makeItem({
      title: it.title,
      url: it.link,
      timestamp: it.pubDate ? new Date(it.pubDate).getTime() : Date.now(),
      source: 'Product Hunt',
      excerpt: it.contentSnippet || '',
      image: it.enclosure?.link || null
    }));
  } catch (e) {
    console.warn('Product Hunt RSS fallback failed:', e);
    return [];
  }
}

async function fetchAllNews() {
  const proms = [];
  if (CONFIG.sources.hackernews.enabled) proms.push(fetchHackerNews(CONFIG.sources.hackernews.count));
  if (CONFIG.sources.reddit.enabled) proms.push(fetchReddit(CONFIG.sources.reddit.count));
  if (CONFIG.sources.lemmy.enabled) proms.push(fetchLemmy(CONFIG.sources.lemmy.count));
  if (CONFIG.sources.gnews.enabled) proms.push(fetchGNews(CONFIG.sources.gnews.count));
  if (CONFIG.sources.devto.enabled) proms.push(fetchDevTo(CONFIG.sources.devto.count));
  if (CONFIG.sources.producthunt.enabled) proms.push(fetchProductHunt(CONFIG.sources.producthunt.count));
  const results = await Promise.all(proms);
  const flat = results.flat().filter(Boolean);
  const seen = new Set();
  const dedup = [];
  for (const it of flat) {
    const key = it.url || it.title;
    if (!seen.has(key)) {
      seen.add(key);
      dedup.push(it);
    }
  }
  dedup.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
  return dedup;
}

function renderNews(items) {
  newsListEl.innerHTML = '';
  if (!items || items.length === 0) {
    newsListEl.innerHTML = '<li class="muted caption">No news available, see if world ended.</li>';
    newsStatusEl.textContent = 'No items';
    return;
  }
  const displayed = items.slice(0, 10);
  for (const it of displayed) {
    const li = document.createElement('li');
    li.className = 'news-item';
    const left = document.createElement('div');
    left.className = 'news-left';
    if (it.image) {
      const img = document.createElement('img');
      img.className = 'preview-thumb cursor-zoom-in';
      img.loading = 'lazy';
      img.src = it.image;
      img.alt = it.title;
      left.appendChild(img);
    }
    const meta = document.createElement('div');
    meta.className = 'news-meta';
    const tag = document.createElement('div');
    tag.className = 'news-tag';
    tag.textContent = `[${it.source}]`;
    const a = document.createElement('a');
    a.className = 'news-link';
    a.href = it.url;
    a.textContent = it.title;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.addEventListener('mousemove', (ev) => {
      const html = `
        ${it.image ? `<img src="${escapeHtml(it.image)}" class="preview-img">` : ''}
        <div class="title">${escapeHtml(it.title)}</div>
        <div class="snippet">${escapeHtml(it.excerpt || '').slice(0, 600)}</div>
      `;
      showPreview(ev.clientX, ev.clientY, html);
    });
    a.addEventListener('mouseleave', hidePreview);
    a.addEventListener('click', () => hidePreview());
    const timeEl = document.createElement('div');
    timeEl.className = 'item-time';
    timeEl.textContent = timeAgoShort(it.timestamp);
    meta.appendChild(tag);
    meta.appendChild(a);
    left.appendChild(meta);
    li.appendChild(left);
    li.appendChild(timeEl);
    if (it.image) {
      const imgEl = li.querySelector('.preview-thumb');
      imgEl.addEventListener('click', (e) => {
        e.stopPropagation();
        openLightbox(it.image, `${it.title}`);
      });
    }
    newsListEl.appendChild(li);
  }
  newsStatusEl.textContent = `Updated ${new Date().toLocaleTimeString()}`;
}

function showPreview(x, y, html) {
  previewCard.innerHTML = html;
  previewCard.classList.remove('hidden');
  previewCard.setAttribute('aria-hidden', 'false');
  const cardWidth = 360;
  const cardHeight = 220;
  let left = x + 16;
  let top = y + 16;
  if (left + cardWidth > window.innerWidth) left = window.innerWidth - cardWidth - 16;
  if (top + cardHeight > window.innerHeight) top = window.innerHeight - cardHeight - 16;
  previewCard.style.left = left + 'px';
  previewCard.style.top = top + 'px';
}
function hidePreview() {
  previewCard.classList.add('hidden');
  previewCard.setAttribute('aria-hidden', 'true');
  previewCard.style.left = '';
  previewCard.style.top = '';
}

function openLightbox(src, captionText) {
  lightbox.classList.remove('hidden');
  lightbox.setAttribute('aria-hidden', 'false');
  lightboxImg.src = src;
  lightboxCaption.innerHTML = `<div class="lightbox-caption-text">${escapeHtml(captionText)}</div>`;
}
function closeLightbox() {
  lightbox.classList.add('hidden');
  lightbox.setAttribute('aria-hidden', 'true');
  lightboxImg.src = '';
  lightboxCaption.innerHTML = '';
}
lightbox.addEventListener('click', (e) => {
  if (e.target === lightboxImg) return;
  closeLightbox();
});
lightboxClose.addEventListener('click', closeLightbox);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });

async function updateNews(force = false) {
  CACHE_KEY = 'cachedNews_' + getConfigString();
  CACHE_TIME_KEY = 'cachedNewsTime_' + getConfigString();
  newsStatusEl.textContent = 'Updating...';
  try {
    const payload = await getCachedData(CACHE_KEY, CACHE_TIME_KEY, CONFIG.sharedCacheMs, async () => {
      if (force) {
        const fresh = await fetchAllNews();
        storage.set({ [CACHE_KEY]: fresh.slice(0, 10), [CACHE_TIME_KEY]: Date.now() });
        return fresh;
      }
      return await fetchAllNews();
    });
    renderNews(payload || []);
  } catch (e) {
    console.error('updateNews error:', e);
    newsStatusEl.textContent = 'Update failed';
  }
}

refreshBtn.addEventListener('click', () => updateNews(true));
updateNews(false);

const configModal = document.getElementById('config-modal');
const configOpenBtn = document.getElementById('config-open');
const configCloseBtn = document.getElementById('config-close');
const configSaveBtn = document.getElementById('config-save');
const configCancelBtn = document.getElementById('config-cancel');

function toggleModal(show) {
  configModal.classList.toggle('hidden', !show);
  configModal.setAttribute('aria-hidden', !show);
}

function syncModal() {
  Object.entries(CONFIG.sources).forEach(([key, { enabled, count }]) => {
    const cb = configModal.querySelector(`[data-source="${key}"]`);
    const inp = configModal.querySelector(`[data-count="${key}"]`);
    if (cb) cb.checked = enabled;
    if (inp) inp.value = count;
  });
}

function saveConfig() {
  configModal.querySelectorAll('[data-source]').forEach(cb => {
    const key = cb.dataset.source;
    if (CONFIG.sources[key]) CONFIG.sources[key].enabled = cb.checked;
  });
  configModal.querySelectorAll('[data-count]').forEach(inp => {
    const key = inp.dataset.count;
    if (CONFIG.sources[key]) CONFIG.sources[key].count = Number(inp.value) || 3;
  });
  storage.set({ userConfig: CONFIG });
  updateNews(true);
  toggleModal(false);
}

configOpenBtn.addEventListener('click', () => {
  syncModal();
  toggleModal(true);
});
[configCloseBtn, configCancelBtn].forEach(btn => 
  btn.addEventListener('click', () => toggleModal(false))
);
configSaveBtn.addEventListener('click', saveConfig);

storage.get('userConfig', d => {
  if (d?.userConfig) {
    Object.assign(CONFIG, d.userConfig);
  }
  updateNews(false);
});

const modeToggle = document.getElementById('mode-toggle');
const themeIcon = document.getElementById('theme-icon');

function setThemeIcon(theme) {
  if (theme === 'light') {
    themeIcon.innerHTML = `<path d="M12 3v2m0 14v2m9-9h-2m-14 0H3m15.364-6.364l-1.414 1.414m-12.728 0l-1.414-1.414M18.364 18.364l-1.414-1.414m-12.728 0l-1.414 1.414M12 8a4 4 0 100 8 4 4 0 000-8z" fill="var(--text)" stroke="var(--text)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
  } else {
    themeIcon.innerHTML = `<path d="M21 12.79A9 9 0 0111.21 3 7 7 0 0021 12.79z" fill="none" stroke="var(--text)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
}

function loadTheme() {
  storage.get('uiTheme', (d) => {
    const t = (d && d.uiTheme) ? d.uiTheme : 'dark';
    document.body.classList.toggle('theme-light', t === 'light');
    document.body.classList.toggle('theme-dark', t !== 'light');
    setThemeIcon(t);
    modeToggle.setAttribute('aria-pressed', t === 'light');
  });
}

function toggleTheme() {
  storage.get('uiTheme', (d) => {
    const t = (d && d.uiTheme) === 'light' ? 'dark' : 'light';
    storage.set({ uiTheme: t });
    document.body.classList.toggle('theme-light', t === 'light');
    document.body.classList.toggle('theme-dark', t !== 'light');
    setThemeIcon(t);
    modeToggle.setAttribute('aria-pressed', t === 'light');
  });
}

modeToggle.addEventListener('click', toggleTheme);
loadTheme();

function updateTime() {
  const now = new Date();
  const hh = now.getHours().toString().padStart(2, '0');
  const mm = now.getMinutes().toString().padStart(2, '0');
  const ss = now.getSeconds().toString().padStart(2, '0');
  document.getElementById('time').textContent = `${hh}:${mm}:${ss}`;
  const greetings = {
    0: "Midnight operations underway, Mr. Wray",
    1: "The night is young, Joshua",
    2: "Stealth mode: activated, Josh",
    3: "Dreams in progress, J Dub",
    4: "Early bird systems online, Mr. Wray",
    5: "Coffee not included, Joshua",
    6: "Rise and conquer, Josh",
    7: "Mission briefing ready, J Dub",
    8: "All circuits green, Mr. Wray",
    9: "Level up: morning edition, Joshua",
    10: "Sensors active, Josh",
    11: "Almost lunchtime, J Dub",
    12: "Stardate noon, Mr. Wray",
    13: "Time to shine, Joshua",
    14: "Data flux stable, Josh",
    15: "Coffee refill advised, J Dub",
    16: "Ops status nominal, Mr. Wray",
    17: "Victory lap incoming, Joshua",
    18: "Engage evening mode, Josh",
    19: "Shadows grow long, J Dub",
    20: "Allons-y!, Mr. Wray",
    21: "Nightfall protocols active, Joshua",
    22: "Unexpected anomaly detected, Josh",
    23: "End-of-day report: epic, J Dub"
  };
  document.getElementById('greeting').textContent = greetings[now.getHours()];
}
setInterval(updateTime, 1000);
updateTime();

const WEATHER_DESCRIPTIONS = {
  0: "Vibin clear skies", 1: "Mostly chill skies", 2: "Kinda cloudy, yo", 3: "Totally clouded up",
  45: "Misty mood", 48: "Frosty fog flex", 51: "Light drizzle drip", 53: "Steady drizzle flow",
  55: "Thick drizzle drop", 56: "Icy light drizzle", 57: "Heavy icy drizzle",
  61: "Soft rain sprinkles", 63: "Solid rain pour", 65: "Epic rainstorm",
  66: "Chill freezing rain", 67: "Wild freezing rain", 71: "Gentle snow vibes",
  73: "Moderate snow jam", 75: "Heavy snow blast", 77: "Snow grain sprinkle",
  80: "Light rain shower pop", 81: "Solid rain shower", 82: "Raging rain downpour",
  85: "Soft snow shower", 86: "Heavy snow party", 95: "Thunderstorm banger",
  96: "Thunderstorm with light hail", 99: "Thunderstorm with mad hail"
};

function cToF(c) { return Math.round((c * 9/5) + 32); }

const WEATHER_CACHE_KEY = 'cachedWeather';
const WEATHER_CACHE_TIME_KEY = 'cachedWeatherTime';
const WEATHER_UPDATE_INTERVAL = 60 * 60 * 1000;
const WEATHER_CACHE_DURATION = 120 * 60 * 1000;
const OPENCAGE_API_KEY = 'your-opencage-api-key-here';

async function fetchAndRenderWeather(lat, lon, cityName = '') {
  const weatherEl = document.getElementById('weather');
  weatherEl.textContent = 'Fetching weather...';
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current_weather=true&timezone=auto`;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Weather fetch failed: HTTP ${response.status}`);
    const data = await response.json();
    if (!data.current_weather) throw new Error('Invalid weather API response');
    const tempC = data.current_weather.temperature ?? 'N/A';
    const code = data.current_weather.weathercode;
    const description = WEATHER_DESCRIPTIONS[code] || 'Unknown';
    const tempF = cToF(tempC);
    const weatherData = { text: `${cityName} ${tempF}°F - ${description}`, lat, lon, cityName, timestamp: Date.now() };
    try {
      await new Promise((resolve, reject) => {
        storage.set({ [WEATHER_CACHE_KEY]: weatherData, [WEATHER_CACHE_TIME_KEY]: Date.now() }, () => resolve());
      });
      weatherEl.textContent = weatherData.text;
    } catch (e) {
      weatherEl.textContent = weatherData.text;
    }
  } catch (e) {
    weatherEl.textContent = 'Weather unavailable';
  }
}

async function getWeatherFromZip(zipCode) {
  const weatherEl = document.getElementById('weather');
  if (!zipCode || !/^\d{5}$/.test(zipCode)) {
    weatherEl.textContent = 'Invalid zip code';
    return;
  }
  try {
    const url = `https://api.opencagedata.com/geocode/v1/json?q=${zipCode}&key=${OPENCAGE_API_KEY}&limit=1&countrycode=US`;
    const response = await fetch(url);
    if (!response.ok) throw new Error('OpenCage fetch failed');
    const data = await response.json();
    if (!data.results || !data.results[0]) throw new Error('Invalid OpenCage response');
    const { lat, lng } = data.results[0].geometry;
    const cityName = data.results[0].components.city || data.results[0].components.town || zipCode;
    try {
      await new Promise((resolve, reject) => {
        storage.set({ customLocation: { lat, lon: lng, cityName } }, () => resolve());
      });
      await fetchAndRenderWeather(lat, lng, cityName);
    } catch (e) {
      await fetchAndRenderWeather(lat, lng, cityName);
    }
  } catch (e) {
    weatherEl.textContent = 'Weather unavailable';
    await fetchAndRenderWeather(38.91468364051999, -94.39371759078061, '');
  }
}

async function getWeather() {
  storage.get([WEATHER_CACHE_KEY, WEATHER_CACHE_TIME_KEY, 'weatherFetchLock', 'customLocation'], async (data) => {
    const now = Date.now();
    const hasValidCache = data && data[WEATHER_CACHE_KEY] && data[WEATHER_CACHE_TIME_KEY] && (now - data[WEATHER_CACHE_TIME_KEY] < WEATHER_CACHE_DURATION);
    if (hasValidCache) {
      document.getElementById('weather').textContent = data[WEATHER_CACHE_KEY].text;
      return;
    }
    if (data.weatherFetchLock && now - data.weatherFetchLock.timestamp < 30 * 1000) {
      document.getElementById('weather').textContent = data[WEATHER_CACHE_KEY]?.text || 'Weather unavailable';
      return;
    }
    try {
      await new Promise((resolve, reject) => {
        storage.set({ weatherFetchLock: { timestamp: now } }, () => resolve());
      });
      if (data.customLocation) {
        await fetchAndRenderWeather(data.customLocation.lat, data.customLocation.lon, data.customLocation.cityName);
      } else {
        await fetchAndRenderWeather(38.91468364051999, -94.39371759078061, '');
      }
      await new Promise((resolve, reject) => {
        storage.set({ weatherFetchLock: null }, () => resolve());
      });
    } catch (e) {
      document.getElementById('weather').textContent = 'Weather unavailable';
      await new Promise((resolve, reject) => {
        storage.set({ weatherFetchLock: null }, () => resolve());
      });
    }
  });
}

function startWeatherUpdates() {
  getWeather();
  storage.get('weatherIntervalLock', (data) => {
    if (!data.weatherIntervalLock) {
      storage.set({ weatherIntervalLock: true });
      setInterval(getWeather, WEATHER_UPDATE_INTERVAL);
    }
  });
}

const zipInputRow = document.getElementById('zip-input-row');
const toggleZipBtn = document.getElementById('toggle-zip');
const zipInput = document.getElementById('zip-input');
const setZipBtn = document.getElementById('set-zip');

toggleZipBtn.addEventListener('click', () => {
  zipInputRow.classList.toggle('hidden');
  if (!zipInputRow.classList.contains('hidden')) {
    zipInput.focus();
  }
});

setZipBtn.addEventListener('click', () => {
  const zip = zipInput.value.trim();
  if (zip) {
    getWeatherFromZip(zip);
    zipInput.value = '';
    zipInputRow.classList.add('hidden');
  }
});

zipInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    const zip = zipInput.value.trim();
    if (zip) {
      getWeatherFromZip(zip);
      zipInput.value = '';
      zipInputRow.classList.add('hidden');
    }
  }
});

startWeatherUpdates();

async function getQuote() {
  try {
    const res = await fetch('https://zenquotes.io/api/random');
    const jd = await res.json();
    const q = jd && jd[0] ? `"${jd[0].q}" - ${jd[0].a}` : 'Quote unavailable';
    document.getElementById('quote').textContent = q;
  } catch (e) {
    document.getElementById('quote').textContent = 'Quote unavailable';
  }
}
getQuote();

async function getFunFact() {
  try {
    const res = await fetch('https://uselessfacts.jsph.pl/random.json?language=en');
    const jd = await res.json();
    document.getElementById('fun-fact').textContent = jd.text || 'Fun fact unavailable';
  } catch (e) {
    document.getElementById('fun-fact').textContent = 'Fun fact unavailable';
  }
}
getFunFact();

const todoListEl = document.getElementById('todo-list');
const todoInputEl = document.getElementById('todo-input');
const addTodoBtn = document.getElementById('add-todo');
const clearTodoBtn = document.getElementById('clear-todo');

function renderTodos(todos) {
  todoListEl.innerHTML = '';
  todos.forEach((todo, index) => {
    const li = document.createElement('li');
    li.className = 'task-list-item flex-row align-center';
    const left = document.createElement('div');
    left.className = 'todo-left flex-1';
    if (todo.isEditing) {
      const input = document.createElement('input');
      input.type = 'text';
      input.value = todo.text;
      input.className = 'todo-edit-input';
      input.addEventListener('blur', () => saveEditedTodo(index, input.value));
      input.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') saveEditedTodo(index, input.value);
      });
      left.appendChild(input);
    } else {
      left.textContent = todo.text;
    }
    const right = document.createElement('div');
    right.className = 'todo-right';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = todo.done;
    checkbox.addEventListener('change', () => toggleTodo(index));
    const editBtn = document.createElement('button');
    editBtn.innerHTML = '✎';
    editBtn.className = 'btn btn-ghost';
    editBtn.addEventListener('click', () => startEditingTodo(index));
    const del = document.createElement('button');
    del.innerHTML = '×';
    del.className = 'btn btn-ghost';
    del.addEventListener('click', () => deleteTodo(index));
    right.appendChild(checkbox);
    right.appendChild(editBtn);
    right.appendChild(del);
    li.appendChild(left);
    li.appendChild(right);
    todoListEl.appendChild(li);
  });
}

function startEditingTodo(index) {
  storage.get('todos', (d) => {
    const todos = d.todos || [];
    if (!todos[index]) return;
    todos[index].isEditing = true;
    saveTodos(todos);
    renderTodos(todos);
  });
}

function saveEditedTodo(index, newText) {
  storage.get('todos', (d) => {
    const todos = d.todos || [];
    if (!todos[index]) return;
    todos[index].text = newText.trim();
    todos[index].isEditing = false;
    if (!todos[index].text) {
      todos.splice(index, 1);
    }
    saveTodos(todos);
    renderTodos(todos);
  });
}

function loadTodos() { storage.get('todos', (d) => renderTodos(d.todos || [])); }
function saveTodos(todos) { storage.set({ todos }); }
function addTodo() {
  const text = todoInputEl.value.trim();
  if (!text) return;
  storage.get('todos', (d) => {
    const todos = d.todos || [];
    todos.push({ text, done: false });
    saveTodos(todos);
    renderTodos(todos);
    todoInputEl.value = '';
  });
}
function toggleTodo(i) {
  storage.get('todos', (d) => {
    const todos = d.todos || [];
    if (!todos[i]) return;
    todos[i].done = !todos[i].done;
    saveTodos(todos);
    renderTodos(todos);
  });
}
function deleteTodo(i) {
  storage.get('todos', (d) => {
    const todos = d.todos || [];
    todos.splice(i, 1);
    saveTodos(todos);
    renderTodos(todos);
  });
}
function clearCompletedTodos() {
  storage.get('todos', (d) => {
    const todos = d.todos || [];
    const remain = todos.filter(t => !t.done);
    saveTodos(remain);
    renderTodos(remain);
  });
}
addTodoBtn.addEventListener('click', addTodo);
clearTodoBtn.addEventListener('click', clearCompletedTodos);
loadTodos();

const linkListEl = document.getElementById('link-list');
const linkNameInputEl = document.getElementById('link-name');
const linkUrlInputEl = document.getElementById('link-url');
const addLinkBtn = document.getElementById('add-link');
const clearLinksBtn = document.getElementById('clear-links');

function renderLinks(links) {
  linkListEl.innerHTML = '';
  (links || []).forEach((link, idx) => {
    const li = document.createElement('li');
    li.className = 'links-list-item flex-row align-center';
    const a = document.createElement('a');
    a.href = link.url;
    a.textContent = link.name;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const del = document.createElement('button');
    del.textContent = 'X';
    del.className = 'btn btn-ghost';
    del.addEventListener('click', () => deleteLink(idx));
    li.appendChild(a);
    li.appendChild(del);
    linkListEl.appendChild(li);
  });
}
function loadLinks() { storage.get('links', (d) => renderLinks(d.links || [])); }
function saveLinks(links) { storage.set({ links }); }
function addLink() {
  const name = linkNameInputEl.value.trim(), url = linkUrlInputEl.value.trim();
  if (!name || !url || !/^https?:\/\//i.test(url)) {
    alert('Valid name and URL required (http/https).');
    return;
  }
  storage.get('links', (d) => {
    const links = d.links || [];
    links.push({ name, url });
    saveLinks(links);
    renderLinks(links);
    linkNameInputEl.value = '';
    linkUrlInputEl.value = '';
  });
}
function deleteLink(i) {
  storage.get('links', (d) => {
    const links = d.links || [];
    links.splice(i, 1);
    saveLinks(links);
    renderLinks(links);
  });
}
function clearAllLinks() {
  saveLinks([]);
  renderLinks([]);
}
addLinkBtn.addEventListener('click', addLink);
clearLinksBtn.addEventListener('click', clearAllLinks);
loadLinks();

async function getDailyArt() {
  try {
    const response = await fetch('https://openaccess-api.clevelandart.org/api/artworks/?limit=20&has_image=1&public_domain=1');
    const json = await response.json();
    const artworks = json.data || [];
    if (!artworks.length) {
      document.getElementById('art-content').innerHTML = '<p class="muted caption">Art unavailable</p>';
      return;
    }
    const shuffled = artworks.sort(() => 0.5 - Math.random());
    const selected = shuffled.slice(0, 5).map(a => ({
      title: a.title || 'Untitled',
      artist: a.creators?.[0]?.description || 'Unknown',
      image: a.images?.web?.url || a.images?.thumbnail?.url || '',
      url: a.url || a.api_link || '#'
    }));
    renderArt(selected);
  } catch (e) {
    document.getElementById('art-content').innerHTML = '<p class="muted caption">Art unavailable</p>';
  }
}
function renderArt(artworks) {
  const container = document.getElementById('art-content');
  const first = artworks[0];
  container.innerHTML = `
    <img src="${first.image}" alt="${escapeHtml(first.title)}" class="art-thumb">
    <a href="${first.url}" target="_blank" rel="noopener noreferrer" class="art-link">${escapeHtml(first.title)} — ${escapeHtml(first.artist)}</a>
  `;
  const img = container.querySelector('.art-thumb');
  img.addEventListener('click', () => openLightbox(first.image, `${first.title} — ${first.artist}`));
}
getDailyArt();

document.getElementById('search').addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    const q = e.target.value.trim();
    if (!q) return;
    const engines = [
      `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
      `https://duckduckgo.com/?q=${encodeURIComponent(q)}`
    ];
    window.location.href = engines[Math.floor(Math.random() * engines.length)];
  }
});

document.addEventListener('scroll', hidePreview);
document.addEventListener('click', (e) => {
  if (!e.target.closest('.news-link')) hidePreview();
});

storage.get('userConfig', (d) => {
  if (d && d.userConfig) {
    try {
      Object.assign(CONFIG, d.userConfig);
    } catch (e) {
      console.warn('Invalid stored config');
    }
  }
  CONFIG.gnewsApiKey = CONFIG.gnewsApiKey || CONFIG.gnewsApiKey;
  CONFIG.productHuntToken = CONFIG.productHuntToken || CONFIG.productHuntToken;
});

if (typeof window !== 'undefined') {
  if (!CONFIG.gnewsApiKey && typeof GNEWS_API_KEY !== 'undefined') CONFIG.gnewsApiKey = GNEWS_API_KEY;
  if (!CONFIG.productHuntToken && typeof PRODUCT_HUNT_TOKEN !== 'undefined') CONFIG.productHuntToken = PRODUCT_HUNT_TOKEN;
}

storage.get('userConfig', (d) => {
  if (!d || !d.userConfig) storage.set({ userConfig: CONFIG });
});

window.forceUpdateNews = () => updateNews(true);