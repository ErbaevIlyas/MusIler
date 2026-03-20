// ─── DB ───────────────────────────────────────────────────────────────────────
const DB_NAME = 'MusicAppDB', DB_VER = 1;
let db;

function openDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = e => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains('favorites'))
        d.createObjectStore('favorites', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('playlists'))
        d.createObjectStore('playlists', { keyPath: 'id' });
    };
    req.onsuccess = e => { db = e.target.result; res(db); };
    req.onerror = () => rej(req.error);
  });
}

function dbGet(store, key) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).get(key);
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

function dbGetAll(store) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readonly');
    const req = tx.objectStore(store).getAll();
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

function dbPut(store, value) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    const req = tx.objectStore(store).put(value);
    req.onsuccess = () => res();
    req.onerror = () => rej(req.error);
  });
}

function dbDelete(store, key) {
  return new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    const req = tx.objectStore(store).delete(key);
    req.onsuccess = () => res();
    req.onerror = () => rej(req.error);
  });
}

// ─── Audio Player ─────────────────────────────────────────────────────────────
const audio = new Audio();
let currentTrack = null;
let queue = [];
let queueIndex = -1;
let isPlaying = false;
let progressInterval = null;
let currentPlaylistId = null;
let repeatMode = 0; // 0=off 1=all 2=one

audio.addEventListener('play', () => {
  isPlaying = true;
  document.getElementById('playPauseBtn').textContent = '⏸';
  startProgress();
});
audio.addEventListener('pause', () => {
  isPlaying = false;
  document.getElementById('playPauseBtn').textContent = '▶';
  stopProgress();
});
audio.addEventListener('ended', () => {
  if (repeatMode === 2) {
    audio.currentTime = 0;
    audio.play();
  } else {
    playNext();
  }
});
audio.addEventListener('error', () => {
  document.getElementById('playerTitle').textContent = '⚠️ Нет превью для этого трека';
});

function playTrack(track, newQueue, idx) {
  if (newQueue) { queue = newQueue; queueIndex = idx; }
  currentTrack = track;
  audio.src = track.preview || '';
  if (track.preview) audio.play();
  updatePlayerUI(track);
  updateFavBtn();
  highlightPlaying();
}

function updatePlayerUI(track) {
  document.getElementById('playerTitle').textContent = track.title;
  document.getElementById('playerChannel').textContent = track.channel;
  document.getElementById('playerThumb').src = track.thumb;
}

function startProgress() {
  stopProgress();
  progressInterval = setInterval(() => {
    if (!audio.duration) return;
    document.getElementById('progressBar').value = (audio.currentTime / audio.duration) * 100;
    document.getElementById('playerTime').textContent =
      `${formatDuration(audio.currentTime * 1000)} / ${formatDuration(audio.duration * 1000)}`;
  }, 300);
}

function stopProgress() {
  if (progressInterval) { clearInterval(progressInterval); progressInterval = null; }
}

function playNext() {
  if (!queue.length) return;
  if (repeatMode === 1) {
    queueIndex = (queueIndex + 1) % queue.length;
  } else {
    if (queueIndex < queue.length - 1) queueIndex++;
    else return;
  }
  playTrack(queue[queueIndex]);
}

function playPrev() {
  if (!queue.length) return;
  queueIndex = (queueIndex - 1 + queue.length) % queue.length;
  playTrack(queue[queueIndex]);
}

function highlightPlaying() {
  document.querySelectorAll('.track-card').forEach(c => {
    c.classList.toggle('playing', c.dataset.id === (currentTrack && currentTrack.id));
  });
}

function updateRepeatBtn() {
  const btn = document.getElementById('repeatBtn');
  const labels = ['🔁', '🔁', '🔂'];
  const titles = ['Повтор выкл', 'Повтор очереди', 'Повтор трека'];
  btn.textContent = labels[repeatMode];
  btn.title = titles[repeatMode];
  btn.style.color = repeatMode > 0 ? 'var(--accent)' : '';
}

// ─── Search via iTunes API ────────────────────────────────────────────────────
async function searchTracks(query) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=30`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Ошибка поиска: ' + res.status);
  const data = await res.json();
  return (data.results || []).map(item => ({
    id: String(item.trackId),
    title: item.trackName,
    channel: item.artistName + ' — ' + item.collectionName,
    thumb: item.artworkUrl100.replace('100x100', '300x300'),
    preview: item.previewUrl || null
  }));
}

// ─── Render Tracks ────────────────────────────────────────────────────────────
async function renderTracks(tracks, container, showRemove = false, playlistId = null) {
  container.innerHTML = '';
  if (!tracks.length) {
    container.innerHTML = '<p style="color:#666;padding:20px 0">Ничего нет</p>';
    return;
  }
  const favs = await dbGetAll('favorites');
  const favIds = new Set(favs.map(f => f.id));

  tracks.forEach((track, i) => {
    const card = document.createElement('div');
    card.className = 'track-card' + (currentTrack && currentTrack.id === track.id ? ' playing' : '');
    card.dataset.id = track.id;

    const isFav = favIds.has(track.id);
    card.innerHTML = `
      <img src="${track.thumb}" alt="" loading="lazy" />
      <div class="track-info">
        <div class="track-title">${escHtml(track.title)}</div>
        <div class="track-channel">${escHtml(track.channel)}</div>
      </div>
      <div class="track-actions">
        <button class="fav-btn ${isFav ? 'active' : ''}" title="Избранное">${isFav ? '❤️' : '🤍'}</button>
        ${showRemove ? `<button class="remove-btn" title="Удалить">🗑️</button>` : ''}
      </div>
    `;

    card.addEventListener('click', e => {
      if (e.target.closest('.track-actions')) return;
      playTrack(track, tracks, i);
    });

    card.querySelector('.fav-btn').addEventListener('click', async e => {
      e.stopPropagation();
      await toggleFavorite(track);
      renderTracks(tracks, container, showRemove, playlistId);
    });

    if (showRemove) {
      card.querySelector('.remove-btn').addEventListener('click', async e => {
        e.stopPropagation();
        if (playlistId !== null) {
          await removeFromPlaylist(playlistId, track.id);
          loadPlaylistTracks(playlistId);
        } else {
          await toggleFavorite(track);
          loadFavorites();
        }
      });
    }

    container.appendChild(card);
  });
}

function escHtml(str) {
  return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

function formatDuration(ms) {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// ─── Favorites ────────────────────────────────────────────────────────────────
async function toggleFavorite(track) {
  const existing = await dbGet('favorites', track.id);
  if (existing) {
    await dbDelete('favorites', track.id);
  } else {
    await dbPut('favorites', track);
  }
  updateFavBtn();
}

async function updateFavBtn() {
  const btn = document.getElementById('favBtn');
  if (!currentTrack) return;
  const fav = await dbGet('favorites', currentTrack.id);
  btn.textContent = fav ? '❤️' : '🤍';
  btn.classList.toggle('active', !!fav);
}

async function loadFavorites() {
  const favs = await dbGetAll('favorites');
  renderTracks(favs, document.getElementById('favoritesResults'), true);
}

// ─── Playlists ────────────────────────────────────────────────────────────────
async function loadPlaylists() {
  const playlists = await dbGetAll('playlists');
  const list = document.getElementById('playlistsList');
  list.innerHTML = '';
  if (!playlists.length) {
    list.innerHTML = '<p style="color:#666;padding:20px 0">Нет плейлистов. Создайте первый!</p>';
    return;
  }
  playlists.forEach(pl => {
    const el = document.createElement('div');
    el.className = 'playlist-item';
    el.innerHTML = `
      <div>
        <div class="playlist-item-name">${escHtml(pl.name)}</div>
        <div class="playlist-item-count">${pl.tracks.length} треков</div>
      </div>
      <button class="playlist-item-del" title="Удалить">🗑️</button>
    `;
    el.addEventListener('click', e => {
      if (e.target.closest('.playlist-item-del')) return;
      loadPlaylistTracks(pl.id);
    });
    el.querySelector('.playlist-item-del').addEventListener('click', async e => {
      e.stopPropagation();
      if (confirm(`Удалить плейлист "${pl.name}"?`)) {
        await dbDelete('playlists', pl.id);
        loadPlaylists();
      }
    });
    list.appendChild(el);
  });
}

async function loadPlaylistTracks(playlistId) {
  currentPlaylistId = playlistId;
  const pl = await dbGet('playlists', playlistId);
  if (!pl) return;
  document.getElementById('playlistsList').classList.add('hidden');
  document.getElementById('playlistTracks').classList.remove('hidden');
  document.getElementById('playlistTitle').textContent = pl.name;
  renderTracks(pl.tracks, document.getElementById('playlistTracksResults'), true, playlistId);
}

async function removeFromPlaylist(playlistId, trackId) {
  const pl = await dbGet('playlists', playlistId);
  if (!pl) return;
  pl.tracks = pl.tracks.filter(t => t.id !== trackId);
  await dbPut('playlists', pl);
}

async function addTrackToPlaylist(playlistId, track) {
  const pl = await dbGet('playlists', playlistId);
  if (!pl) return;
  if (!pl.tracks.find(t => t.id === track.id)) {
    pl.tracks.push(track);
    await dbPut('playlists', pl);
  }
}

async function renderPlaylistDropdown() {
  const dropdown = document.getElementById('playlistDropdown');
  const playlists = await dbGetAll('playlists');
  dropdown.innerHTML = '';
  if (!playlists.length) {
    dropdown.innerHTML = '<button disabled style="color:#666">Нет плейлистов</button>';
  } else {
    playlists.forEach(pl => {
      const btn = document.createElement('button');
      btn.textContent = pl.name;
      btn.addEventListener('click', async () => {
        if (currentTrack) {
          await addTrackToPlaylist(pl.id, currentTrack);
          dropdown.classList.add('hidden');
        }
      });
      dropdown.appendChild(btn);
    });
  }
}



// ─── Offline ──────────────────────────────────────────────────────────────────
function updateOnlineStatus() {
  document.getElementById('offlineBadge').classList.toggle('visible', !navigator.onLine);
  document.getElementById('searchBtn').disabled = !navigator.onLine;
}

// ─── Init ─────────────────────────────────────────────────────────────────────
async function init() {
  await openDB();
  updateOnlineStatus();

  // Register SW
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(console.error);
  }

  // Nav (sidebar + bottom mobile)
  function switchView(viewName) {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.nav-btn-mobile').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));

    document.querySelectorAll(`[data-view="${viewName}"]`).forEach(b => b.classList.add('active'));
    document.getElementById('view-' + viewName).classList.add('active');

    if (viewName === 'favorites') loadFavorites();
    if (viewName === 'playlists') {
      loadPlaylists();
      document.getElementById('playlistsList').classList.remove('hidden');
      document.getElementById('playlistTracks').classList.add('hidden');
    }
  }

  document.querySelectorAll('.nav-btn[data-view]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.querySelectorAll('.nav-btn-mobile[data-view]').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });
  document.getElementById('openSettingsMobile')?.addEventListener('click', () => {
    document.getElementById('settingsModal').classList.remove('hidden');
  });

  // Search
  document.getElementById('searchBtn').addEventListener('click', async () => {
    const q = document.getElementById('searchInput').value.trim();
    if (!q) return;
    const btn = document.getElementById('searchBtn');
    btn.textContent = '...';
    btn.disabled = true;
    try {
      const tracks = await searchTracks(q);
      renderTracks(tracks, document.getElementById('searchResults'));
    } catch (err) {
      document.getElementById('searchResults').innerHTML =
        `<p style="color:#ff6b6b;padding:20px 0">Ошибка: ${err.message}</p>`;
    } finally {
      btn.textContent = 'Найти';
      btn.disabled = false;
    }
  });

  document.getElementById('searchInput').addEventListener('keydown', e => {
    if (e.key === 'Enter') document.getElementById('searchBtn').click();
  });

  // Player controls
  document.getElementById('playPauseBtn').addEventListener('click', () => {
    if (!currentTrack) return;
    if (isPlaying) audio.pause();
    else audio.play();
  });

  document.getElementById('nextBtn').addEventListener('click', playNext);
  document.getElementById('prevBtn').addEventListener('click', playPrev);

  document.getElementById('progressBar').addEventListener('input', e => {
    if (!currentTrack || !audio.duration) return;
    audio.currentTime = (e.target.value / 100) * audio.duration;
  });

  document.getElementById('repeatBtn').addEventListener('click', () => {
    repeatMode = (repeatMode + 1) % 3;
    updateRepeatBtn();
  });

  document.getElementById('favBtn').addEventListener('click', async () => {
    if (!currentTrack) return;
    await toggleFavorite(currentTrack);
  });

  // Playlist dropdown
  document.getElementById('addToPlaylistBtn').addEventListener('click', async e => {
    e.stopPropagation();
    const dropdown = document.getElementById('playlistDropdown');
    if (dropdown.classList.contains('hidden')) {
      await renderPlaylistDropdown();
      dropdown.classList.remove('hidden');
    } else {
      dropdown.classList.add('hidden');
    }
  });

  document.addEventListener('click', () => {
    document.getElementById('playlistDropdown').classList.add('hidden');
  });

  // Settings
  document.getElementById('openSettings').addEventListener('click', () => {
    document.getElementById('settingsModal').classList.remove('hidden');
  });
  document.getElementById('closeSettings').addEventListener('click', () => {
    document.getElementById('settingsModal').classList.add('hidden');
  });

  // Create playlist
  document.getElementById('createPlaylistBtn').addEventListener('click', () => {
    document.getElementById('playlistNameInput').value = '';
    document.getElementById('createPlaylistModal').classList.remove('hidden');
  });

  document.getElementById('savePlaylist').addEventListener('click', async () => {
    const name = document.getElementById('playlistNameInput').value.trim();
    if (!name) return;
    await dbPut('playlists', { id: Date.now().toString(), name, tracks: [] });
    document.getElementById('createPlaylistModal').classList.add('hidden');
    loadPlaylists();
  });

  document.getElementById('closePlaylist').addEventListener('click', () => {
    document.getElementById('createPlaylistModal').classList.add('hidden');
  });

  // Back to playlists
  document.getElementById('backToPlaylists').addEventListener('click', () => {
    currentPlaylistId = null;
    document.getElementById('playlistsList').classList.remove('hidden');
    document.getElementById('playlistTracks').classList.add('hidden');
    loadPlaylists();
  });

  // Online/offline
  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);
}

init();
