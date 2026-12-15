/* Eco: reproductor de música con búsqueda en YouTube.
 * Usa la API oficial de YouTube (Data API v3 para buscar, IFrame Player API para reproducir).
 * El reproductor de YouTube siempre queda visible (como portada), tal como piden sus términos. */
(() => {
  'use strict';
  const VERSION = '12';

  // ---------- Utilidades ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const store = {
    get(k, d) { try { const v = localStorage.getItem('eco:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { localStorage.setItem('eco:' + k, JSON.stringify(v)); },
  };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const decode = (s) => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
  const fmt = (sec) => { sec = Math.max(0, Math.floor(sec || 0)); const m = Math.floor(sec / 60), s = sec % 60; return `${m}:${String(s).padStart(2, '0')}`; };
  const isoDur = (iso) => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
  const fmtLong = (sec) => { const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60); return h ? `${h} h ${m} min` : `${m} min`; };
  const cs = (n) => `${n} ${n === 1 ? 'canción' : 'canciones'}`;
  const uid = () => Math.random().toString(36).slice(2, 10);
  let toastTimer;
  const toast = (msg) => { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2200); };

  const cleanTitle = (t) => decode(t)
    .replace(/\s*[\(\[](official|oficial|video|lyric|lyrics|letra|audio|hd|4k|visualizer|music video|videoclip)[^\)\]]*[\)\]]/gi, '')
    .replace(/\s{2,}/g, ' ').trim();
  const cleanArtist = (c) => decode(c).replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();

  // ---------- Estado ----------
  const state = {
    key: store.get('apiKey', ''),
    liked: store.get('liked', []),
    recent: store.get('recent', []),
    playlists: store.get('playlists', []),
    plays: store.get('plays', {}),
    queue: [], index: -1, shuffle: false, repeat: 'off', // off | all | one
    order: [],
    current: null,
    playing: false,
    openList: null,
  };
  const save = () => { store.set('liked', state.liked); store.set('recent', state.recent); store.set('playlists', state.playlists); store.set('plays', state.plays); };
  const isLiked = (id) => state.liked.some((t) => t.id === id);

  // ---------- Navegación ----------
  let lastTab = 'home';
  function show(view) {
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
    if (['home', 'search', 'library'].includes(view)) {
      lastTab = view;
      $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
    }
    window.scrollTo(0, 0);
    if (view === 'home') renderHome();
    if (view === 'library') renderLibrary();
    if (view === 'search') setTimeout(() => !$('#search-results').children.length && $('#search-input').focus(), 50);
  }
  $$('.tab').forEach((t) => t.addEventListener('click', () => show(t.dataset.view)));
  $('#btn-back').addEventListener('click', () => show(lastTab));

  // ---------- Inicio ----------
  const QUICK = ['Éxitos en español', 'Rock nacional', 'Cumbia', 'Reggaetón', 'Lo-fi para estudiar', 'Pop 2026', 'Jazz', 'Electrónica'];
  $('#quick-chips').innerHTML = QUICK.map((q) => `<button class="chip">${esc(q)}</button>`).join('');
  $$('#quick-chips .chip').forEach((c) => c.addEventListener('click', () => { show('search'); runSearch(c.textContent); }));

  function renderHome() {
    const h = new Date().getHours();
    $('#greeting').textContent = h < 6 ? 'Buenas noches' : h < 13 ? 'Buen día' : h < 20 ? 'Buenas tardes' : 'Buenas noches';
    $('#key-banner').classList.toggle('hidden', !!state.key);
    // Tus playlists
    const pls = [{ key: 'liked', name: 'Me gusta', n: state.liked.length }, ...state.playlists.map((p) => ({ key: 'pl:' + p.id, name: p.name, n: p.tracks.length, tracks: p.tracks }))]
      .filter((p) => p.n > 0);
    $('#sec-playlists').classList.toggle('hidden', !pls.length);
    $('#home-playlists').innerHTML = pls.map((p) => `<button class="card" data-k="${esc(p.key)}">${coverHtml(p.key === 'liked' ? 'liked' : p.tracks)}<p>${esc(p.name)}</p><small>${cs(p.n)}</small></button>`).join('');
    $$('#home-playlists .card').forEach((b) => b.addEventListener('click', () => openList(b.dataset.k)));
    // Más escuchadas
    const top = topTracks(10);
    $('#sec-top').classList.toggle('hidden', top.length < 3);
    $('#home-top').innerHTML = top.map((t, i) => `<button class="card" data-i="${i}"><div class="cv"><img src="${esc(t.thumb)}" alt="" loading="lazy"></div><p>${esc(t.title)}</p><small>${esc(t.artist)}</small></button>`).join('');
    $$('#home-top .card').forEach((b) => b.addEventListener('click', () => playList(top, +b.dataset.i)));
    const items = state.recent.slice(0, 8);
    $('#recent-empty').classList.toggle('hidden', items.length > 0);
    $('#recent-grid').innerHTML = items.map((t, i) => `<button class="grid-item" data-i="${i}"><img src="${esc(t.thumb)}" alt=""><span>${esc(t.title)}</span></button>`).join('');
    $$('#recent-grid .grid-item').forEach((b) => b.addEventListener('click', () => playList(state.recent, +b.dataset.i)));
  }

  const HEART = '<svg viewBox="0 0 24 24"><path d="M12 21 10.6 19.7C5.4 15 2 11.9 2 8.1 2 5 4.4 2.6 7.5 2.6c1.7 0 3.4.8 4.5 2.1 1.1-1.3 2.8-2.1 4.5-2.1C19.6 2.6 22 5 22 8.1c0 3.8-3.4 6.9-8.6 11.6z"/></svg>';
  const NOTE = '<svg viewBox="0 0 24 24"><path d="M12 3v10.6A4 4 0 1 0 14 17V7h4V3z"/></svg>';
  function coverHtml(src) {
    if (src === 'liked') return `<div class="cv liked">${HEART}</div>`;
    const imgs = [...new Set((src || []).map((t) => t.thumb))].slice(0, 4);
    if (imgs.length >= 4) return `<div class="cv mosaic">${imgs.map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join('')}</div>`;
    return `<div class="cv">${imgs[0] ? `<img src="${esc(imgs[0])}" alt="" loading="lazy">` : NOTE}</div>`;
  }
  function topTracks(n) {
    return Object.values(state.plays).filter((p) => p.n >= 2).sort((a, b) => b.n - a.n).slice(0, n).map((p) => p.t);
  }

  // ---------- Búsqueda (YouTube Data API v3) ----------
  let lastResults = [];
  $('#search-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#search-input').value.trim(); if (q) runSearch(q); });
  function runSearch(q) { $('#search-input').value = q; $('#search-input').blur(); hideSuggest(); search(q); }

  // ---------- Sugerencias mientras escribís ----------
  // Mezcla tus búsquedas anteriores con las sugerencias de YouTube (no gastan cuota de la API).
  const ICON_HIST = '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4 3.5 2.1-.8 1.3L11 13V7h2z"/></svg>';
  const ICON_SRCH = '<svg viewBox="0 0 24 24"><path d="M10 4a6 6 0 1 0 3.9 10.6l4.8 4.8 1.4-1.4-4.8-4.8A6 6 0 0 0 10 4zm0 2a4 4 0 1 1 0 8 4 4 0 0 1 0-8z"/></svg>';
  const ICON_FILL = '<svg viewBox="0 0 24 24"><path d="M7 7h8.6L6.3 16.3l1.4 1.4L17 8.4V17h2V5H7z"/></svg>';
  let sugTimer, sugSeq = 0, sugItems = [], sugSel = -1;
  const hideSuggest = () => { $('#suggest').classList.add('hidden'); sugSel = -1; };
  const histMatches = (q) => store.get('searches', []).filter((h) => !q || h.toLowerCase().startsWith(q.toLowerCase())).slice(0, q ? 3 : 6);
  function renderSuggest(q, remote) {
    const hist = histMatches(q);
    const seen = new Set(hist.map((h) => h.toLowerCase()));
    sugItems = [...hist.map((t) => ({ t, h: 1 })), ...remote.filter((t) => !seen.has(t.toLowerCase())).map((t) => ({ t }))].slice(0, 8);
    const ul = $('#suggest');
    if (!sugItems.length) return hideSuggest();
    const ql = q.toLowerCase();
    ul.innerHTML = sugItems.map((it, i) => {
      const lbl = q && it.t.toLowerCase().startsWith(ql) ? esc(it.t.slice(0, q.length)) + '<b>' + esc(it.t.slice(q.length)) + '</b>' : esc(it.t);
      return `<li data-i="${i}" class="${i === sugSel ? 'sel' : ''}">${it.h ? ICON_HIST : ICON_SRCH}<span>${lbl}</span><button class="icon-btn fill" aria-label="Completar">${ICON_FILL}</button></li>`;
    }).join('');
    ul.classList.remove('hidden');
    $$('li', ul).forEach((li) => {
      const it = sugItems[+li.dataset.i];
      li.addEventListener('pointerdown', (e) => e.preventDefault()); // que no se cierre el teclado antes del toque
      li.addEventListener('click', (e) => {
        if (e.target.closest('.fill')) { const inp = $('#search-input'); inp.value = it.t + ' '; inp.focus(); return fetchSuggest(); }
        runSearch(it.t);
      });
    });
  }
  function fetchSuggest() {
    const q = $('#search-input').value.trim();
    clearTimeout(sugTimer);
    if (!q) return renderSuggest('', []);
    renderSuggest(q, sugItems.filter((it) => !it.h && it.t.toLowerCase().startsWith(q.toLowerCase())).map((it) => it.t));
    sugTimer = setTimeout(() => {
      const id = ++sugSeq, cb = '__ecoSug' + id, s = document.createElement('script');
      const done = () => { delete window[cb]; s.remove(); };
      window[cb] = (data) => {
        done();
        if (id !== sugSeq || $('#search-input').value.trim() !== q) return; // respuesta vieja
        const list = (data?.[1] || []).map((x) => (Array.isArray(x) ? x[0] : x)).filter(Boolean);
        renderSuggest(q, list);
      };
      s.onerror = done;
      s.src = 'https://suggestqueries.google.com/complete/search?client=youtube&ds=yt&hl=es&gl=AR&ie=utf-8&oe=utf-8&q=' + encodeURIComponent(q) + '&callback=' + cb;
      document.head.appendChild(s);
    }, 120);
  }
  const inp = $('#search-input');
  inp.addEventListener('input', () => { sugSel = -1; fetchSuggest(); });
  inp.addEventListener('focus', fetchSuggest);
  inp.addEventListener('blur', () => setTimeout(hideSuggest, 150));
  inp.addEventListener('keydown', (e) => {
    if (!sugItems.length || $('#suggest').classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); sugSel = (sugSel + (e.key === 'ArrowDown' ? 1 : -1) + sugItems.length + 1) % (sugItems.length + 1) - 0;
      if (sugSel === sugItems.length) sugSel = -1;
      $$('#suggest li').forEach((li, i) => li.classList.toggle('sel', i === sugSel));
    } else if (e.key === 'Enter' && sugSel >= 0) { e.preventDefault(); runSearch(sugItems[sugSel].t); }
    else if (e.key === 'Escape') hideSuggest();
  });

  // Filtro de búsqueda: "todo" (lo más relevante, con un empujón a lo reciente) o "nuevas" (último año).
  let searchMode = store.get('searchMode', 'todo');
  const markMode = () => $$('#search-modes .chip').forEach((c) => c.classList.toggle('on', c.dataset.m === searchMode));
  markMode();
  $$('#search-modes .chip').forEach((c) => c.addEventListener('click', () => {
    searchMode = c.dataset.m; store.set('searchMode', searchMode); markMode();
    const q = $('#search-input').value.trim(); if (q) search(q);
  }));

  // Reordena: respeta el orden de YouTube pero sube lo reciente y lo que tiene muchas vistas.
  function rerank(tracks) {
    const now = Date.now();
    const scored = tracks.map((t, i) => {
      const ageY = t.pub ? (now - Date.parse(t.pub)) / (365 * 864e5) : 10;
      const fresh = ageY < 0.5 ? 8 : ageY < 1 ? 6 : ageY < 2 ? 4 : ageY < 4 ? 2 : 0;
      const pop = t.views ? Math.min(Math.log10(t.views + 1), 9) : 0; // 0..9
      return { t, s: (tracks.length - i) + fresh + pop * 0.8 };
    });
    return scored.sort((a, b) => b.s - a.s).map((x) => x.t);
  }

  async function search(q) {
    const status = $('#search-status');
    if (!state.key) { status.textContent = 'Primero configurá tu clave de YouTube (ícono de ajustes en Inicio).'; openKeySheet(); return; }
    store.set('searches', [q, ...store.get('searches', []).filter((h) => h.toLowerCase() !== q.toLowerCase())].slice(0, 20));
    const mode = searchMode;
    const ckey = mode + ':' + q.toLowerCase();
    const cache = store.get('cache', {});
    const hit = cache[ckey];
    if (hit && Date.now() - hit.at < 6 * 3600e3) { // 6 h: no gasta cuota
      lastResults = hit.items; status.textContent = ''; renderTracks($('#search-results'), lastResults); return;
    }
    status.textContent = '';
    $('#search-results').innerHTML = Array.from({ length: 8 }, () => '<li class="track skel"><div class="thumb"></div><div class="meta"><div class="bar" style="width:70%"></div><div class="bar" style="width:40%"></div></div></li>').join('');
    if (!navigator.onLine) { $('#search-results').innerHTML = ''; status.textContent = 'Sin conexión a internet.'; return; }
    try {
      // Sin filtro de categoría "Música": muchos lanzamientos nuevos vienen en otras categorías y quedaban afuera.
      const params = { part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: '30', q, key: state.key, safeSearch: 'none', regionCode: 'AR', relevanceLanguage: 'es' };
      if (mode === 'nuevas') params.publishedAfter = new Date(Date.now() - 365 * 864e5).toISOString().replace(/\.\d+Z$/, 'Z');
      const r = await fetch('https://www.googleapis.com/youtube/v3/search?' + new URLSearchParams(params));
      const data = await r.json();
      if (!r.ok) throw apiError(data, r.status);
      const items = (data.items || []).filter((it) => it.id?.videoId && it.snippet?.liveBroadcastContent !== 'upcoming');
      let tracks = items.map((it) => ({
        id: it.id.videoId,
        title: cleanTitle(it.snippet.title),
        artist: cleanArtist(it.snippet.channelTitle),
        thumb: it.snippet.thumbnails?.high?.url || it.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${it.id.videoId}/hqdefault.jpg`,
        pub: it.snippet.publishedAt || '',
        dur: 0,
      }));
      // Duración y vistas (1 unidad de cuota). Saca Shorts y videos muy cortos.
      if (tracks.length) {
        try {
          const pv = new URLSearchParams({ part: 'contentDetails,statistics', id: tracks.map((t) => t.id).join(','), key: state.key });
          const d = await (await fetch('https://www.googleapis.com/youtube/v3/videos?' + pv)).json();
          const map = Object.fromEntries((d.items || []).map((v) => [v.id, v]));
          tracks.forEach((t) => { const v = map[t.id]; t.dur = isoDur(v?.contentDetails?.duration); t.views = +(v?.statistics?.viewCount || 0); });
          const ok = tracks.filter((t) => !t.dur || t.dur >= 70);
          if (ok.length >= 5) tracks = ok;
        } catch {}
      }
      lastResults = rerank(tracks).slice(0, 25).map(({ views, ...t }) => t);
      saveCache(ckey, lastResults);
      status.textContent = lastResults.length ? '' : (mode === 'nuevas' ? 'Sin resultados del último año. Probá con “Todo”.' : 'Sin resultados.');
      renderTracks($('#search-results'), lastResults);
    } catch (err) {
      $('#search-results').innerHTML = '';
      status.textContent = explainError(err);
    }
  }
  function saveCache(q, items) {
    const cache = store.get('cache', {});
    cache[q] = { at: Date.now(), items };
    const keys = Object.keys(cache).sort((a, b) => cache[b].at - cache[a].at);
    keys.slice(40).forEach((k) => delete cache[k]);
    store.set('cache', cache);
  }

  function apiError(data, status) {
    const e = data?.error || {};
    const err = new Error(e.message || 'Error ' + status);
    err.reason = e.errors?.[0]?.reason || e.details?.find?.((d) => d.reason)?.reason || e.status || '';
    return err;
  }
  function explainError(err) {
    const m = (err.reason + ' ' + err.message).toLowerCase();
    const raw = ` (Google dice: “${err.message}”)`;
    if (/quota/.test(m)) return 'Se agotó la cuota diaria de búsquedas de tu clave. Se renueva a la medianoche de EE. UU. (2 o 3 AM en Argentina).';
    if (/referer|referrer/.test(m)) return 'Tu clave tiene una restricción de sitio web que no coincide. En Google Cloud, en la clave, revisá que diga exactamente https://amatwijczuk95.github.io/* y esperá 5 minutos.' + raw;
    if (/accessnotconfigured|has not been used|disabled|service_disabled/.test(m)) return 'La YouTube Data API v3 no está habilitada en el proyecto de esa clave. Habilitala en Google Cloud y esperá unos minutos.' + raw;
    if (/api_key_service_blocked|blocked/.test(m)) return 'La clave no tiene permiso para YouTube Data API v3. En “Restricciones de API” de la clave, marcá YouTube Data API v3.' + raw;
    if (/keyinvalid|api key not valid|api_key_invalid|badrequest/.test(m)) return 'La clave no es válida. Copiala de nuevo desde Google Cloud (empieza con “AIza”) y pegala en Ajustes.' + raw;
    if (err instanceof TypeError) return 'No hay conexión con YouTube. Revisá tu internet.';
    return 'No se pudo buscar.' + raw;
  }
  async function testKey(key) {
    try {
      const r = await fetch('https://www.googleapis.com/youtube/v3/videos?' + new URLSearchParams({ part: 'id', id: 'jNQXAC9IVRw', key }));
      const d = await r.json();
      if (!r.ok) throw apiError(d, r.status);
      return null;
    } catch (err) { return explainError(err); }
  }

  // ---------- Listas de canciones ----------
  function renderTracks(ul, tracks, ctx) {
    ul.innerHTML = tracks.map((t, i) => `
      <li class="track ${state.current?.id === t.id ? 'playing' : ''}" data-i="${i}">
        <img class="thumb" src="${esc(t.thumb)}" alt="" loading="lazy">
        <div class="meta"><p class="t"><span class="eq"><i></i><i></i><i></i></span>${esc(t.title)}</p><p class="a">${esc(t.artist)}${t.dur ? ' · ' + fmt(t.dur) : ''}${t.pub ? ' · ' + t.pub.slice(0, 4) : ''}</p></div>
        <button class="icon-btn more" aria-label="Más opciones"><svg viewBox="0 0 24 24"><path d="M12 8a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm0 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm0 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/></svg></button>
      </li>`).join('');
    $$('.track', ul).forEach((li) => {
      const i = +li.dataset.i;
      li.addEventListener('click', (e) => { if (e.target.closest('.more')) return; playList(tracks, i); });
      $('.more', li).addEventListener('click', () => trackMenu(tracks[i], ctx));
    });
  }
  const refreshPlayingMarks = () => $$('.track').forEach((li) => {
    const t = $('.t', li); if (!t) return;
    li.classList.toggle('playing', !!state.current && t.textContent === state.current.title);
  });

  // ---------- Hoja de acciones ----------
  function openSheet(html, onMount) {
    $('#sheet').innerHTML = html; $('#sheet').classList.remove('hidden'); $('#overlay').classList.remove('hidden');
    onMount && onMount($('#sheet'));
  }
  function closeSheet() { $('#sheet').classList.add('hidden'); $('#overlay').classList.add('hidden'); }
  $('#overlay').addEventListener('click', closeSheet);

  function trackMenu(t, ctx) {
    const liked = isLiked(t.id);
    openSheet(`
      <h3>${esc(t.title)}</h3>
      <button class="opt" data-a="like">${liked ? '💔 Quitar de Me gusta' : '❤️ Agregar a Me gusta'}</button>
      <button class="opt" data-a="next">⏭️ Reproducir a continuación</button>
      <button class="opt" data-a="queue">➕ Agregar a la cola</button>
      <button class="opt" data-a="pl">📁 Agregar a playlist</button>
      <button class="opt" data-a="artist">🎤 Más de ${esc(t.artist)}</button>
      <button class="opt" data-a="share">📤 Compartir</button>
      <button class="opt" data-a="yt">▶️ Abrir en YouTube</button>
      ${ctx?.playlistId ? '<button class="opt" data-a="rm">🗑️ Quitar de esta playlist</button>' : ''}
    `, (s) => $$('.opt', s).forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.a;
      if (a === 'like') toggleLike(t);
      if (a === 'next') { addToQueue(t, true); toast('Sonará a continuación'); }
      if (a === 'queue') { addToQueue(t, false); toast('Agregada a la cola'); }
      if (a === 'pl') return choosePlaylist(t);
      if (a === 'artist') { closeSheet(); setExpanded(false); show('search'); return runSearch(t.artist); }
      if (a === 'share') { closeSheet(); return shareTrack(t); }
      if (a === 'yt') { closeSheet(); player?.pauseVideo?.(); return void window.open('https://www.youtube.com/watch?v=' + t.id, '_blank'); }
      if (a === 'rm') { const pl = state.playlists.find((p) => p.id === ctx.playlistId); pl.tracks = pl.tracks.filter((x) => x.id !== t.id); save(); openList('pl:' + pl.id); }
      closeSheet();
    })));
  }

  function choosePlaylist(t) {
    openSheet(`
      <h3>Agregar a playlist</h3>
      <button class="opt" data-new="1">➕ Nueva playlist</button>
      ${state.playlists.map((p) => `<button class="opt" data-id="${p.id}">🎵 ${esc(p.name)}</button>`).join('')}
    `, (s) => $$('.opt', s).forEach((b) => b.addEventListener('click', () => {
      if (b.dataset.new) return newPlaylist(t);
      const pl = state.playlists.find((p) => p.id === b.dataset.id);
      if (!pl.tracks.some((x) => x.id === t.id)) pl.tracks.push(t);
      save(); closeSheet(); toast('Agregada a ' + pl.name);
    })));
  }

  function newPlaylist(t) {
    openSheet(`
      <h3>Nueva playlist</h3>
      <input type="text" id="pl-name" placeholder="Mi playlist" maxlength="60">
      <div class="row"><button class="pill ghost" data-x>Cancelar</button><button class="pill" data-ok>Crear</button></div>
    `, (s) => {
      $('#pl-name').focus();
      $('[data-x]', s).onclick = closeSheet;
      $('[data-ok]', s).onclick = () => {
        const name = $('#pl-name').value.trim() || 'Mi playlist #' + (state.playlists.length + 1);
        state.playlists.push({ id: uid(), name, tracks: t ? [t] : [] });
        save(); closeSheet(); toast('Playlist creada'); if ($('#view-library').classList.contains('active')) renderLibrary();
      };
    });
  }
  $('#btn-new-playlist').addEventListener('click', () => openSheet(`
      <h3>Agregar a tu biblioteca</h3>
      <button class="opt" data-a="new">➕ Crear playlist vacía</button>
      <button class="opt" data-a="yt">📥 Importar playlist de YouTube</button>
    `, (s) => {
      $('[data-a=new]', s).onclick = () => newPlaylist();
      $('[data-a=yt]', s).onclick = importSheet;
    }));

  // ---------- Importar playlist de YouTube ----------
  function importSheet() {
    openSheet(`
      <h3>Importar playlist de YouTube</h3>
      <p>En YouTube, abrí la playlist, tocá Compartir → Copiar enlace y pegalo acá. Tiene que ser pública o no listada.</p>
      <input type="text" id="imp-url" placeholder="https://youtube.com/playlist?list=…" autocapitalize="off" autocomplete="off" spellcheck="false">
      <p id="imp-msg"></p>
      <div class="row"><button class="pill ghost" data-x>Cancelar</button><button class="pill accent" data-ok>Importar</button></div>
    `, (s) => {
      $('[data-x]', s).onclick = closeSheet;
      $('[data-ok]', s).onclick = async () => {
        const raw = $('#imp-url').value.trim();
        const m = /[?&]list=([\w-]+)/.exec(raw) || /^(PL|OL|RD|UU|FL)[\w-]+$/.exec(raw);
        const msg = $('#imp-msg'), btn = $('[data-ok]', s);
        if (!m) { msg.textContent = 'No encuentro el código de la playlist en ese enlace.'; return; }
        if (!state.key) { msg.textContent = 'Primero configurá tu clave de YouTube en Ajustes.'; return; }
        const listId = m[1] || m[0];
        btn.disabled = true; btn.textContent = 'Importando…'; msg.textContent = '';
        try {
          const meta = await api('playlists', { part: 'snippet', id: listId });
          const name = meta.items?.[0]?.snippet?.title || 'Playlist importada';
          const tracks = []; let page = '';
          do {
            const d = await api('playlistItems', { part: 'snippet', playlistId: listId, maxResults: '50', pageToken: page });
            for (const it of d.items || []) {
              const sn = it.snippet, id = sn?.resourceId?.videoId;
              if (!id || /^(private|deleted) video$/i.test(sn.title)) continue;
              tracks.push({ id, title: cleanTitle(sn.title), artist: cleanArtist(sn.videoOwnerChannelTitle || sn.channelTitle || ''), thumb: sn.thumbnails?.high?.url || sn.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, dur: 0 });
            }
            page = d.nextPageToken || '';
            msg.textContent = `Llevo ${cs(tracks.length)}…`;
          } while (page && tracks.length < 500);
          if (!tracks.length) throw new Error('La playlist está vacía o es privada.');
          const pl = { id: uid(), name, tracks };
          state.playlists.unshift(pl); save(); closeSheet();
          toast(`Importadas ${cs(tracks.length)}`); openList('pl:' + pl.id);
        } catch (err) {
          btn.disabled = false; btn.textContent = 'Importar';
          msg.textContent = /playlistNotFound|not.?found/i.test(err.reason + err.message) ? 'No encontré esa playlist. Fijate que sea pública o no listada.' : explainError(err);
        }
      };
    });
  }
  async function api(endpoint, params) {
    const p = new URLSearchParams({ ...params, key: state.key });
    if (!params.pageToken) p.delete('pageToken');
    const r = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?` + p);
    const d = await r.json();
    if (!r.ok) throw apiError(d, r.status);
    return d;
  }

  async function shareTrack(t) {
    const url = 'https://youtu.be/' + t.id;
    try {
      if (navigator.share) await navigator.share({ title: t.title, text: `${t.title} · ${t.artist}`, url });
      else { await navigator.clipboard.writeText(url); toast('Enlace copiado'); }
    } catch {}
  }

  function toggleLike(t) {
    if (isLiked(t.id)) { state.liked = state.liked.filter((x) => x.id !== t.id); toast('Quitada de Me gusta'); }
    else { state.liked.unshift(t); toast('Agregada a Me gusta'); }
    save(); updateLikeBtn();
    if (state.openList === 'liked') openList('liked');
  }

  // ---------- Ajustes / clave ----------
  function openKeySheet() {
    openSheet(`
      <h3>Clave de la API de YouTube</h3>
      <p>Eco busca con la API oficial de YouTube. La clave es gratis y queda guardada solo en este dispositivo.</p>
      <ol>
        <li>Entrá a <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">Google Cloud Console</a> y creá un proyecto.</li>
        <li>Activá “YouTube Data API v3”.</li>
        <li>En “Credenciales”, creá una “Clave de API” y pegala acá.</li>
      </ol>
      <label for="key-input">Clave</label>
      <input type="password" id="key-input" value="${esc(state.key)}" placeholder="AIza…" autocomplete="off" autocapitalize="off" spellcheck="false">
      <div class="row">${state.key ? '<button class="pill ghost" data-del>Borrar</button>' : ''}<button class="pill" data-ok>Guardar</button></div>
      <p id="key-msg" style="color:var(--accent)"></p>
      <p class="small">Versión ${VERSION}. Cada búsqueda gasta 101 de las 10.000 unidades diarias gratis (unas 95 búsquedas por día).</p>
    `, (s) => {
      $('[data-ok]', s).onclick = async () => {
        const key = $('#key-input').value.replace(/\s+/g, '');
        if (!key) return;
        const btn = $('[data-ok]', s), msg = $('#key-msg');
        btn.disabled = true; btn.textContent = 'Probando…'; msg.textContent = '';
        const problem = await testKey(key);
        state.key = key; store.set('apiKey', key); renderHome();
        btn.disabled = false; btn.textContent = 'Guardar';
        if (problem) { msg.textContent = '⚠️ Guardada, pero no funciona todavía: ' + problem; msg.style.color = 'var(--accent)'; }
        else { closeSheet(); toast('Clave guardada y funcionando ✓'); }
      };
      const d = $('[data-del]', s); if (d) d.onclick = () => { state.key = ''; store.set('apiKey', ''); closeSheet(); renderHome(); };
    });
  }
  function openSettings() {
    const bytes = JSON.stringify(localStorage).length;
    openSheet(`
      <h3>Ajustes</h3>
      <p class="set-title">YouTube</p>
      <div class="set-group">
        <button class="opt" data-a="key">🔑 Clave de la API<small>${state.key ? 'Configurada' : 'Sin configurar'}</small></button>
      </div>
      <p class="set-title">Tus datos</p>
      <div class="set-group">
        <button class="opt" data-a="export">📤 Exportar copia de seguridad<small>Para pasar tu biblioteca a otro navegador o teléfono</small></button>
        <button class="opt" data-a="import">📥 Restaurar copia de seguridad</button>
        <button class="opt" data-a="cache">🧹 Borrar historial de búsquedas</button>
      </div>
      <p class="small">Eco · versión ${VERSION} · ${state.liked.length} me gusta · ${state.playlists.length} playlists · ${(bytes / 1024).toFixed(0)} KB usados</p>
    `, (s) => {
      $('[data-a=key]', s).onclick = openKeySheet;
      $('[data-a=export]', s).onclick = exportBackup;
      $('[data-a=import]', s).onclick = importBackup;
      $('[data-a=cache]', s).onclick = () => { store.set('searches', []); store.set('cache', {}); toast('Historial borrado'); closeSheet(); };
    });
  }

  // ---------- Copia de seguridad ----------
  const b64e = (str) => btoa(unescape(encodeURIComponent(str)));
  const b64d = (str) => decodeURIComponent(escape(atob(str)));
  function backupCode() {
    return 'ECO1:' + b64e(JSON.stringify({ v: 1, at: Date.now(), apiKey: state.key, liked: state.liked, playlists: state.playlists, recent: state.recent, plays: state.plays }));
  }
  function exportBackup() {
    const code = backupCode();
    openSheet(`
      <h3>Exportar copia de seguridad</h3>
      <p>Incluye tus Me gusta, playlists, recientes y tu clave. Copiá el código y pegalo en “Restaurar copia de seguridad” desde el otro navegador.</p>
      <textarea readonly id="bk-code">${esc(code)}</textarea>
      <div class="row"><button class="pill ghost" data-share>Compartir</button><button class="pill accent" data-copy>Copiar código</button></div>
    `, (s) => {
      $('[data-copy]', s).onclick = async () => {
        try { await navigator.clipboard.writeText(code); toast('Código copiado'); }
        catch { const ta = $('#bk-code'); ta.focus(); ta.select(); document.execCommand('copy'); toast('Código copiado'); }
      };
      $('[data-share]', s).onclick = async () => { try { await navigator.share({ title: 'Copia de seguridad de Eco', text: code }); } catch {} };
      if (!navigator.share) $('[data-share]', s).remove();
    });
  }
  function importBackup() {
    openSheet(`
      <h3>Restaurar copia de seguridad</h3>
      <p>Pegá el código que exportaste. Se suma a lo que ya tenés, sin borrar nada.</p>
      <textarea id="bk-in" placeholder="ECO1:…" autocapitalize="off" spellcheck="false"></textarea>
      <p id="bk-msg" style="color:var(--accent)"></p>
      <div class="row"><button class="pill ghost" data-paste>Pegar</button><button class="pill accent" data-ok>Restaurar</button></div>
    `, (s) => {
      $('[data-paste]', s).onclick = async () => { try { $('#bk-in').value = await navigator.clipboard.readText(); } catch { $('#bk-in').focus(); } };
      $('[data-ok]', s).onclick = () => {
        try {
          const raw = $('#bk-in').value.trim().replace(/\s+/g, '');
          if (!raw.startsWith('ECO1:')) throw new Error();
          const d = JSON.parse(b64d(raw.slice(5)));
          const byId = (a, b) => [...a, ...b.filter((x) => !a.some((y) => y.id === x.id))];
          state.liked = byId(state.liked, d.liked || []);
          state.recent = byId(state.recent, d.recent || []).slice(0, 50);
          for (const p of d.playlists || []) {
            const same = state.playlists.find((x) => x.id === p.id);
            if (same) same.tracks = byId(same.tracks, p.tracks || []); else state.playlists.push(p);
          }
          for (const [id, p] of Object.entries(d.plays || {})) {
            if (!state.plays[id] || state.plays[id].n < p.n) state.plays[id] = p;
          }
          if (d.apiKey && !state.key) { state.key = d.apiKey; store.set('apiKey', d.apiKey); }
          save(); closeSheet(); renderHome(); toast('Copia restaurada ✓');
        } catch { $('#bk-msg').textContent = 'Ese código no es válido. Copialo completo, empieza con ECO1:'; }
      };
    });
  }

  $('#btn-settings').addEventListener('click', openSettings);
  $('#btn-banner-key').addEventListener('click', openKeySheet);

  // ---------- Biblioteca ----------
  function renderLibrary() {
    const rows = [
      { key: 'liked', name: 'Me gusta', sub: `Playlist · ${cs(state.liked.length)}`, cover: '<div class="lib-cover liked"><svg viewBox="0 0 24 24"><path d="M12 21 10.6 19.7C5.4 15 2 11.9 2 8.1 2 5 4.4 2.6 7.5 2.6c1.7 0 3.4.8 4.5 2.1 1.1-1.3 2.8-2.1 4.5-2.1C19.6 2.6 22 5 22 8.1c0 3.8-3.4 6.9-8.6 11.6z"/></svg></div>' },
      { key: 'recent', name: 'Recientes', sub: `${cs(state.recent.length)}`, cover: '<div class="lib-cover"><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4 3.5 2.1-.8 1.3L11 13V7h2z"/></svg></div>' },
      ...state.playlists.map((p) => ({ key: 'pl:' + p.id, name: p.name, sub: `Playlist · ${cs(p.tracks.length)}`,
        cover: coverHtml(p.tracks).replace('class="cv', 'class="lib-cover cv') })),
    ];
    $('#lib-list').innerHTML = rows.map((r) => `<li><button class="lib-item" data-k="${esc(r.key)}">${r.cover}<div><p class="t">${esc(r.name)}</p><p class="a">${esc(r.sub)}</p></div></button></li>`).join('');
    $$('#lib-list .lib-item').forEach((b) => b.addEventListener('click', () => openList(b.dataset.k)));
  }

  function listData(key) {
    if (key === 'liked') return { title: 'Me gusta', tracks: state.liked, cover: $('.lib-cover.liked')?.innerHTML || '' };
    if (key === 'recent') return { title: 'Recientes', tracks: state.recent };
    const pl = state.playlists.find((p) => 'pl:' + p.id === key);
    return pl ? { title: pl.name, tracks: pl.tracks, playlistId: pl.id } : null;
  }

  function openList(key) {
    const d = listData(key); if (!d) return show('library');
    state.openList = key;
    $('#list-title').textContent = d.title;
    $('#list-meta').textContent = `${cs(d.tracks.length)}`;
    const cover = $('#list-cover');
    cover.className = 'list-cover' + (key === 'liked' ? ' lib-cover liked' : '');
    cover.innerHTML = key === 'liked' ? '<svg viewBox="0 0 24 24"><path d="M12 21 10.6 19.7C5.4 15 2 11.9 2 8.1 2 5 4.4 2.6 7.5 2.6c1.7 0 3.4.8 4.5 2.1 1.1-1.3 2.8-2.1 4.5-2.1C19.6 2.6 22 5 22 8.1c0 3.8-3.4 6.9-8.6 11.6z"/></svg>'
      : coverHtml(d.tracks).replace(/^<div class="cv[^"]*">|<\/div>$/g, '');
    if (key !== 'liked' && new Set(d.tracks.map((t) => t.thumb)).size >= 4) cover.classList.add('mosaic');
    $('#btn-list-delete').classList.toggle('hidden', !d.playlistId);
    $('#btn-list-rename').classList.toggle('hidden', !d.playlistId);
    $('#list-meta').textContent = `${cs(d.tracks.length)}` + (d.tracks.some((t) => t.dur) ? ' · ' + fmtLong(d.tracks.reduce((a, t) => a + (t.dur || 0), 0)) : '');
    $('#btn-list-rename').onclick = () => {
      const pl = state.playlists.find((p) => p.id === d.playlistId);
      openSheet(`<h3>Renombrar playlist</h3><input type="text" id="rn" maxlength="60" value="${esc(pl.name)}"><div class="row"><button class="pill ghost" data-x>Cancelar</button><button class="pill accent" data-ok>Guardar</button></div>`, (s) => {
        $('#rn').focus(); $('[data-x]', s).onclick = closeSheet;
        $('[data-ok]', s).onclick = () => { pl.name = $('#rn').value.trim() || pl.name; save(); closeSheet(); openList(key); };
      });
    };
    $('#btn-list-play').onclick = () => d.tracks.length && (setShuffle(false), playList(d.tracks, 0));
    $('#btn-list-shuffle').onclick = () => d.tracks.length && (setShuffle(true), playList(d.tracks, Math.floor(Math.random() * d.tracks.length)));
    $('#btn-list-delete').onclick = () => {
      openSheet(`<h3>¿Borrar “${esc(d.title)}”?</h3><div class="row"><button class="pill ghost" data-x>Cancelar</button><button class="pill" data-ok>Borrar</button></div>`, (s) => {
        $('[data-x]', s).onclick = closeSheet;
        $('[data-ok]', s).onclick = () => { state.playlists = state.playlists.filter((p) => p.id !== d.playlistId); save(); closeSheet(); show('library'); };
      });
    };
    renderTracks($('#list-tracks'), d.tracks, { playlistId: d.playlistId });
    show('list');
  }

  // ---------- Cola ----------
  function buildOrder(startAt) {
    const n = state.queue.length;
    state.order = [...Array(n).keys()];
    if (state.shuffle) {
      const rest = state.order.filter((i) => i !== startAt);
      for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
      state.order = [startAt, ...rest];
    }
  }
  function playList(tracks, i) {
    state.queue = tracks.map((t) => ({ ...t }));
    buildOrder(i);
    state.index = state.order.indexOf(i);
    playCurrent();
  }
  function addToQueue(t, next) {
    if (!state.current) return playList([t], 0);
    state.queue.push({ ...t });
    const qi = state.queue.length - 1;
    if (next) state.order.splice(state.index + 1, 0, qi); else state.order.push(qi);
  }
  const currentTrack = () => state.queue[state.order[state.index]];
  function next(auto) {
    if (auto && sleepEndOfTrack) { setSleep(0); state.playing = false; updatePlayState(); toast('Temporizador: música pausada'); return; }
    if (state.repeat === 'one' && auto) return seekTo(0), player.playVideo();
    if (state.index < state.order.length - 1) state.index++;
    else if (state.repeat === 'all' || !auto) state.index = 0;
    else { state.playing = false; updatePlayState(); return; }
    playCurrent();
  }
  function prev() {
    if (player && player.getCurrentTime && player.getCurrentTime() > 3) return seekTo(0);
    state.index = state.index > 0 ? state.index - 1 : (state.repeat === 'all' ? state.order.length - 1 : 0);
    playCurrent();
  }
  function setShuffle(on) {
    state.shuffle = on; $('#btn-shuffle').classList.toggle('on', on);
    if (state.queue.length) { const cur = state.order[state.index]; buildOrder(cur); state.index = 0; }
  }
  $('#btn-shuffle').addEventListener('click', () => { setShuffle(!state.shuffle); toast(state.shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado'); });
  $('#btn-repeat').addEventListener('click', () => {
    state.repeat = { off: 'all', all: 'one', one: 'off' }[state.repeat];
    const b = $('#btn-repeat'); b.classList.toggle('on', state.repeat !== 'off');
    b.style.position = 'relative'; b.dataset.one = state.repeat === 'one' ? '1' : '';
    toast({ off: 'Repetir desactivado', all: 'Repetir todo', one: 'Repetir esta canción' }[state.repeat]);
  });
  $('#btn-queue').addEventListener('click', openQueue);
  function openQueue() {
    const upcoming = state.order.slice(state.index + 1).map((qi) => state.queue[qi]);
    const c = state.current;
    const X = '<svg viewBox="0 0 24 24"><path d="M6.4 5 5 6.4 10.6 12 5 17.6 6.4 19l5.6-5.6 5.6 5.6 1.4-1.4-5.6-5.6L19 6.4 17.6 5 12 10.6z"/></svg>';
    openSheet(`
      ${c ? `<p class="set-title">Sonando ahora</p><div class="track q-now"><img class="thumb" src="${esc(c.thumb)}" alt=""><div class="meta"><p class="t">${esc(c.title)}</p><p class="a">${esc(c.artist)}</p></div></div>` : ''}
      <div style="display:flex;align-items:center;justify-content:space-between"><p class="set-title">A continuación · ${upcoming.length}</p>${upcoming.length ? '<button class="pill ghost" data-clear style="padding:4px 12px;font-size:12px;margin-top:12px">Vaciar</button>' : ''}</div>
      ${upcoming.length ? '' : '<p>No hay más canciones en la cola.</p>'}
      <ul class="track-list" id="q-list">${upcoming.map((t, k) => `<li class="q-item" data-k="${k}"><div class="track"><img class="thumb" src="${esc(t.thumb)}" alt="" loading="lazy"><div class="meta"><p class="t">${esc(t.title)}</p><p class="a">${esc(t.artist)}</p></div></div><button class="icon-btn" data-rm aria-label="Quitar">${X}</button></li>`).join('')}</ul>
    `, (s) => {
      $$('.q-item', s).forEach((li) => {
        const k = +li.dataset.k;
        $('.track', li).addEventListener('click', () => { state.index += k + 1; playCurrent(); closeSheet(); });
        $('[data-rm]', li).addEventListener('click', () => { state.order.splice(state.index + 1 + k, 1); saveSession(); openQueue(); });
      });
      const cl = $('[data-clear]', s); if (cl) cl.onclick = () => { state.order.splice(state.index + 1); saveSession(); openQueue(); };
    });
  }

  // ---------- Temporizador ----------
  let sleepTimer = null, sleepAt = 0, sleepEndOfTrack = false, sleepTick = null;
  function setSleep(min) {
    clearTimeout(sleepTimer); clearInterval(sleepTick); sleepEndOfTrack = false; sleepAt = 0;
    if (min === 'end') sleepEndOfTrack = true;
    else if (min > 0) {
      sleepAt = Date.now() + min * 60e3;
      sleepTimer = setTimeout(() => { player?.pauseVideo(); setSleep(0); toast('Temporizador: música pausada'); }, min * 60e3);
      sleepTick = setInterval(updateSleepLabel, 15e3);
    }
    updateSleepLabel();
  }
  function updateSleepLabel() {
    const on = sleepEndOfTrack || sleepAt > 0;
    $('#btn-timer').classList.toggle('on', on);
    $('#timer-label').textContent = sleepEndOfTrack ? 'Al terminar' : sleepAt ? Math.max(1, Math.round((sleepAt - Date.now()) / 60e3)) + ' min' : 'Temporizador';
  }
  $('#btn-timer').addEventListener('click', () => {
    const opts = [[15, '15 minutos'], [30, '30 minutos'], [45, '45 minutos'], [60, '1 hora'], [90, '1 h 30 min'], ['end', 'Al terminar esta canción']];
    openSheet(`<h3>Apagar la música en…</h3>${opts.map(([v, l]) => `<button class="opt" data-v="${v}">⏱️ ${l}</button>`).join('')}${sleepAt || sleepEndOfTrack ? '<button class="opt" data-v="0">✖️ Desactivar temporizador</button>' : ''}`, (s) => {
      $$('.opt', s).forEach((b) => b.onclick = () => {
        const v = b.dataset.v; setSleep(v === 'end' ? 'end' : +v); closeSheet();
        toast(v === '0' ? 'Temporizador desactivado' : 'Temporizador activado');
      });
    });
  });
  $('#btn-addpl').addEventListener('click', () => state.current && choosePlaylist(state.current));
  $('#btn-share').addEventListener('click', () => state.current && shareTrack(state.current));

  // ---------- Reproductor de YouTube ----------
  let player = null, playerReady = false, pendingId = null;
  // Sesión: retomar la última canción y la cola al volver a abrir
  function saveSession() {
    if (!state.current) return;
    let pos = 0; try { pos = player?.getCurrentTime?.() || 0; } catch {}
    store.set('session', { queue: state.queue, order: state.order, index: state.index, pos, shuffle: state.shuffle, repeat: state.repeat });
  }
  setInterval(() => state.playing && saveSession(), 5000);
  addEventListener('pagehide', saveSession);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveSession());
  let resumeAt = 0;
  function restoreSession() {
    const ss = store.get('session', null);
    if (!ss || !ss.queue?.length) return;
    state.queue = ss.queue; state.order = ss.order; state.index = ss.index;
    state.shuffle = !!ss.shuffle; $('#btn-shuffle').classList.toggle('on', state.shuffle);
    state.repeat = ss.repeat || 'off'; $('#btn-repeat').classList.toggle('on', state.repeat !== 'off'); $('#btn-repeat').dataset.one = state.repeat === 'one' ? '1' : '';
    const t = currentTrack(); if (!t) return;
    state.current = t; resumeAt = ss.pos || 0;
    pendingCue = t.id;
    showTrackUI(t);
  }
  let pendingCue = null;
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player('yt-player', {
      width: '100%', height: '100%',
      playerVars: { playsinline: 1, controls: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, fs: 0, disablekb: 1, origin: location.origin },
      events: {
        onReady: () => {
          playerReady = true;
          if (pendingId) { player.loadVideoById(pendingId); pendingId = null; }
          else if (pendingCue) { player.cueVideoById(pendingCue, resumeAt); pendingCue = null; }
        },
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.PLAYING) { state.playing = true; updatePlayState(); }
          if (e.data === YT.PlayerState.PAUSED) { state.playing = false; updatePlayState(); }
          if (e.data === YT.PlayerState.ENDED) next(true);
        },
        onError: (e) => { toast(e.data === 101 || e.data === 150 ? 'Esta canción no permite reproducirse fuera de YouTube. Paso a la siguiente.' : 'No se pudo reproducir. Paso a la siguiente.'); setTimeout(() => next(true), 1200); },
      },
    });
  };
  const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);

  function playCurrent() {
    const t = currentTrack(); if (!t) return;
    state.current = t;
    if (playerReady) player.loadVideoById(t.id); else pendingId = t.id;
    // recientes
    state.recent = [t, ...state.recent.filter((x) => x.id !== t.id)].slice(0, 50);
    const pc = state.plays[t.id] || { t, n: 0 }; pc.n++; pc.t = t; state.plays[t.id] = pc;
    const ids = Object.keys(state.plays); if (ids.length > 300) ids.sort((a, b) => state.plays[a].n - state.plays[b].n).slice(0, ids.length - 300).forEach((k) => delete state.plays[k]);
    save(); saveSession();
    pendingCue = null;
    showTrackUI(t);
  }
  function showTrackUI(t) {
    $('#mini').classList.remove('hidden');
    $('#np-title').textContent = $('#mini-title').textContent = t.title;
    $('#np-artist').textContent = $('#mini-artist').textContent = t.artist;
    updateLikeBtn(); refreshPlayingMarks(); setMediaSession(t); tintFrom(t.thumb);
    placePlayer();
  }
  function togglePlay() {
    if (!player || !state.current) return;
    state.playing ? player.pauseVideo() : player.playVideo();
  }
  function seekTo(sec) { player && player.seekTo(sec, true); }
  function updatePlayState() {
    [$('#btn-play'), $('#mini-play')].forEach((b) => b.classList.toggle('is-playing', state.playing));
    document.body.classList.toggle('paused', !state.playing);
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state.playing ? 'playing' : 'paused';
  }
  function updateLikeBtn() { $('#btn-like').classList.toggle('on', !!state.current && isLiked(state.current.id)); }

  $('#btn-play').addEventListener('click', togglePlay);
  $('#mini-play').addEventListener('click', togglePlay);
  $('#btn-next').addEventListener('click', () => next(false));
  $('#mini-next').addEventListener('click', () => next(false));
  $('#btn-prev').addEventListener('click', prev);
  $('#btn-like').addEventListener('click', () => state.current && toggleLike(state.current));

  // progreso
  const seek = $('#seek'); let seeking = false;
  seek.addEventListener('input', () => { seeking = true; const d = player?.getDuration?.() || 0; $('#t-cur').textContent = fmt(d * seek.value / 1000); seek.style.setProperty('--p', seek.value / 10 + '%'); });
  seek.addEventListener('change', () => { const d = player?.getDuration?.() || 0; seekTo(d * seek.value / 1000); seeking = false; });
  setInterval(() => {
    if (!playerReady || !state.current || !player.getDuration) return;
    const d = player.getDuration() || 0, c = player.getCurrentTime() || 0, p = d ? c / d : 0;
    $('#mini-bar').style.width = p * 100 + '%';
    if (!seeking) { seek.value = Math.round(p * 1000); seek.style.setProperty('--p', p * 100 + '%'); $('#t-cur').textContent = fmt(c); }
    $('#t-dur').textContent = fmt(d);
    if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && d) {
      try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: 1 }); } catch {}
    }
  }, 500);

  // Controles en pantalla bloqueada / centro de control (donde el sistema lo permita)
  function setMediaSession(t) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: 'Eco', artwork: [{ src: t.thumb, sizes: '480x360', type: 'image/jpeg' }] });
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => player.playVideo());
    ms.setActionHandler('pause', () => player.pauseVideo());
    ms.setActionHandler('nexttrack', () => next(false));
    ms.setActionHandler('previoustrack', prev);
    try { ms.setActionHandler('seekto', (e) => seekTo(e.seekTime)); } catch {}
  }

  // Color de fondo según la portada
  function tintFrom(url) {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 8; const x = c.getContext('2d');
        x.drawImage(img, 0, 0, 8, 8); const d = x.getImageData(0, 0, 8, 8).data; let r = 0, g = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
        const n = d.length / 4, k = 0.6; r = r / n * k; g = g / n * k; b = b / n * k;
        $('#player-sheet').style.setProperty('--np-color', `rgb(${r | 0},${g | 0},${b | 0})`);
        $('#mini').style.background = `linear-gradient(90deg, rgb(${r * .8 | 0},${g * .8 | 0},${b * .8 | 0}), #22222c)`;
      } catch {}
    };
    img.src = url;
  }

  // ---------- Hoja del reproductor y posición del video ----------
  let expanded = false;
  function setExpanded(on) {
    expanded = on;
    $('#player-sheet').classList.toggle('collapsed', !on);
    $('#player-sheet').setAttribute('aria-hidden', String(!on));
    placePlayer();
  }
  function placePlayer() {
    const w = $('#yt-wrap');
    if (!state.current) { w.className = 'off'; return; }
    if (expanded) {
      const r = $('#art-slot').getBoundingClientRect();
      const off = $('#player-sheet').getBoundingClientRect().top; // descuenta la animación de entrada
      w.className = 'expanded';
      Object.assign(w.style, { left: r.left + 'px', top: r.top - off + 'px', width: r.width + 'px', height: r.height + 'px', bottom: '' });
    } else {
      const r = $('#mini').getBoundingClientRect();
      w.className = 'mini';
      const h = r.height - 8, wd = Math.round(h * 16 / 9);
      Object.assign(w.style, { left: r.left + 4 + 'px', top: r.top + 4 + 'px', width: wd + 'px', height: h + 'px', bottom: '' });
      $('#mini').style.paddingLeft = wd + 14 + 'px';
    }
  }
  // Esperar a que termine la animación de la hoja para medir bien
  $('#player-sheet').addEventListener('transitionend', placePlayer);
  window.addEventListener('resize', placePlayer);
  window.addEventListener('orientationchange', () => setTimeout(placePlayer, 300));
  $('#mini-open').addEventListener('click', () => { if (!miniSwiped) setExpanded(true); });
  let mx = null, miniSwiped = false;
  $('#mini').addEventListener('touchstart', (e) => { mx = e.touches[0].clientX; miniSwiped = false; }, { passive: true });
  $('#mini').addEventListener('touchmove', (e) => { if (mx == null) return; const dx = e.touches[0].clientX - mx; if (Math.abs(dx) > 10) $('#mini').style.transform = `translateX(${dx * 0.4}px)`; }, { passive: true });
  $('#mini').addEventListener('touchend', (e) => {
    if (mx == null) return;
    const dx = e.changedTouches[0].clientX - mx; mx = null; $('#mini').style.transform = '';
    if (Math.abs(dx) > 70) { miniSwiped = true; dx < 0 ? next(false) : prev(); setTimeout(() => { miniSwiped = false; }, 400); }
  });
  $('#btn-collapse').addEventListener('click', () => setExpanded(false));
  // deslizar hacia abajo para cerrar
  let ty = null;
  $('#player-sheet').addEventListener('touchstart', (e) => { ty = e.touches[0].clientY; }, { passive: true });
  $('#player-sheet').addEventListener('touchend', (e) => { if (ty != null && e.changedTouches[0].clientY - ty > 90 && !e.target.closest('.progress')) setExpanded(false); ty = null; });

  // iOS en modo app a veces deja la ventana más corta que la pantalla y queda un hueco abajo.
  // Medimos ese hueco y estiramos la barra inferior para taparlo.
  function fixBottomGap() {
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
    document.documentElement.classList.toggle('in-browser', !standalone);
    const portrait = innerHeight > innerWidth;
    let gap = 0;
    if (standalone && portrait) {
      const screenH = Math.max(screen.height, screen.width);
      const d = screenH - innerHeight;
      if (d > 0 && d < 140) gap = d;
    }
    document.documentElement.style.setProperty('--gap', gap + 'px');
    placePlayer();
  }
  fixBottomGap();
  addEventListener('resize', fixBottomGap);
  addEventListener('orientationchange', () => setTimeout(fixBottomGap, 300));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && setTimeout(fixBottomGap, 100));

  // ---------- PWA ----------
  if ('serviceWorker' in navigator) {
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController && !reloaded && !state.playing) { reloaded = true; location.reload(); } });
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    }).catch(() => {}));
  }

  restoreSession();
  updatePlayState();
  renderHome();
})();
