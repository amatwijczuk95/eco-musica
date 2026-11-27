/* Eco: reproductor de música con búsqueda en YouTube.
 * Usa la API oficial de YouTube (Data API v3 para buscar, IFrame Player API para reproducir).
 * El reproductor de YouTube siempre queda visible (como portada), tal como piden sus términos. */
(() => {
  'use strict';
  const VERSION = '6';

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
    queue: [], index: -1, shuffle: false, repeat: 'off', // off | all | one
    order: [],
    current: null,
    playing: false,
    openList: null,
  };
  const save = () => { store.set('liked', state.liked); store.set('recent', state.recent); store.set('playlists', state.playlists); };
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
    const items = state.recent.slice(0, 8);
    $('#recent-empty').classList.toggle('hidden', items.length > 0);
    $('#recent-grid').innerHTML = items.map((t, i) => `<button class="grid-item" data-i="${i}"><img src="${esc(t.thumb)}" alt=""><span>${esc(t.title)}</span></button>`).join('');
    $$('#recent-grid .grid-item').forEach((b) => b.addEventListener('click', () => playList(state.recent, +b.dataset.i)));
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

  async function search(q) {
    const status = $('#search-status');
    if (!state.key) { status.textContent = 'Primero configurá tu clave de YouTube (ícono de ajustes en Inicio).'; openKeySheet(); return; }
    store.set('searches', [q, ...store.get('searches', []).filter((h) => h.toLowerCase() !== q.toLowerCase())].slice(0, 20));
    status.textContent = 'Buscando…';
    $('#search-results').innerHTML = '';
    try {
      const p = new URLSearchParams({ part: 'snippet', type: 'video', videoCategoryId: '10', videoEmbeddable: 'true', maxResults: '25', q, key: state.key, safeSearch: 'none' });
      const r = await fetch('https://www.googleapis.com/youtube/v3/search?' + p);
      const data = await r.json();
      if (!r.ok) throw apiError(data, r.status);
      const items = (data.items || []).filter((it) => it.id?.videoId);
      lastResults = items.map((it) => ({
        id: it.id.videoId,
        title: cleanTitle(it.snippet.title),
        artist: cleanArtist(it.snippet.channelTitle),
        thumb: it.snippet.thumbnails?.high?.url || it.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${it.id.videoId}/hqdefault.jpg`,
        dur: 0,
      }));
      // Duraciones (cuesta 1 unidad de cuota)
      if (lastResults.length) {
        const pv = new URLSearchParams({ part: 'contentDetails', id: lastResults.map((t) => t.id).join(','), key: state.key });
        fetch('https://www.googleapis.com/youtube/v3/videos?' + pv).then((r) => r.json()).then((d) => {
          const map = Object.fromEntries((d.items || []).map((v) => [v.id, isoDur(v.contentDetails?.duration)]));
          lastResults.forEach((t) => { t.dur = map[t.id] || 0; });
          renderTracks($('#search-results'), lastResults);
        }).catch(() => {});
      }
      status.textContent = lastResults.length ? '' : 'Sin resultados.';
      renderTracks($('#search-results'), lastResults);
    } catch (err) {
      status.textContent = explainError(err);
    }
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
        <div class="meta"><p class="t">${esc(t.title)}</p><p class="a">${esc(t.artist)}${t.dur ? ' · ' + fmt(t.dur) : ''}</p></div>
        <button class="icon-btn more" aria-label="Más opciones"><svg viewBox="0 0 24 24"><path d="M12 8a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm0 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm0 6a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/></svg></button>
      </li>`).join('');
    $$('.track', ul).forEach((li) => {
      const i = +li.dataset.i;
      li.addEventListener('click', (e) => { if (e.target.closest('.more')) return; playList(tracks, i); });
      $('.more', li).addEventListener('click', () => trackMenu(tracks[i], ctx));
    });
  }
  const refreshPlayingMarks = () => $$('.track').forEach((li) => {
    li.classList.toggle('playing', !!state.current && $('.t', li).textContent === state.current.title);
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
      ${ctx?.playlistId ? '<button class="opt" data-a="rm">🗑️ Quitar de esta playlist</button>' : ''}
    `, (s) => $$('.opt', s).forEach((b) => b.addEventListener('click', () => {
      const a = b.dataset.a;
      if (a === 'like') toggleLike(t);
      if (a === 'next') { addToQueue(t, true); toast('Sonará a continuación'); }
      if (a === 'queue') { addToQueue(t, false); toast('Agregada a la cola'); }
      if (a === 'pl') return choosePlaylist(t);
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
  $('#btn-new-playlist').addEventListener('click', () => newPlaylist());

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
  $('#btn-settings').addEventListener('click', openKeySheet);
  $('#btn-banner-key').addEventListener('click', openKeySheet);

  // ---------- Biblioteca ----------
  function renderLibrary() {
    const rows = [
      { key: 'liked', name: 'Me gusta', sub: `Playlist · ${state.liked.length} canciones`, cover: '<div class="lib-cover liked"><svg viewBox="0 0 24 24"><path d="M12 21 10.6 19.7C5.4 15 2 11.9 2 8.1 2 5 4.4 2.6 7.5 2.6c1.7 0 3.4.8 4.5 2.1 1.1-1.3 2.8-2.1 4.5-2.1C19.6 2.6 22 5 22 8.1c0 3.8-3.4 6.9-8.6 11.6z"/></svg></div>' },
      { key: 'recent', name: 'Recientes', sub: `${state.recent.length} canciones`, cover: '<div class="lib-cover"><svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 10.4 3.5 2.1-.8 1.3L11 13V7h2z"/></svg></div>' },
      ...state.playlists.map((p) => ({ key: 'pl:' + p.id, name: p.name, sub: `Playlist · ${p.tracks.length} canciones`,
        cover: `<div class="lib-cover">${p.tracks[0] ? `<img src="${esc(p.tracks[0].thumb)}" alt="">` : '<svg viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>'}</div>` })),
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
    $('#list-meta').textContent = `${d.tracks.length} canciones`;
    const cover = $('#list-cover');
    cover.className = 'list-cover' + (key === 'liked' ? ' lib-cover liked' : '');
    cover.innerHTML = key === 'liked' ? '<svg viewBox="0 0 24 24"><path d="M12 21 10.6 19.7C5.4 15 2 11.9 2 8.1 2 5 4.4 2.6 7.5 2.6c1.7 0 3.4.8 4.5 2.1 1.1-1.3 2.8-2.1 4.5-2.1C19.6 2.6 22 5 22 8.1c0 3.8-3.4 6.9-8.6 11.6z"/></svg>'
      : d.tracks[0] ? `<img src="${esc(d.tracks[0].thumb)}" alt="">` : '';
    $('#btn-list-delete').classList.toggle('hidden', !d.playlistId);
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
  $('#btn-queue').addEventListener('click', () => {
    const upcoming = state.order.slice(state.index + 1).map((qi) => state.queue[qi]);
    openSheet(`<h3>A continuación</h3>${upcoming.length ? '' : '<p>No hay más canciones en la cola.</p>'}<ul class="track-list" id="q-list"></ul>`, () => {
      const ul = $('#q-list');
      ul.innerHTML = upcoming.map((t, k) => `<li class="track" data-k="${k}"><img class="thumb" src="${esc(t.thumb)}" alt=""><div class="meta"><p class="t">${esc(t.title)}</p><p class="a">${esc(t.artist)}</p></div></li>`).join('');
      $$('.track', ul).forEach((li) => li.addEventListener('click', () => { state.index += +li.dataset.k + 1; playCurrent(); closeSheet(); }));
    });
  });

  // ---------- Reproductor de YouTube ----------
  let player = null, playerReady = false, pendingId = null;
  window.onYouTubeIframeAPIReady = () => {
    player = new YT.Player('yt-player', {
      width: '100%', height: '100%',
      playerVars: { playsinline: 1, controls: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, fs: 0, disablekb: 1, origin: location.origin },
      events: {
        onReady: () => { playerReady = true; if (pendingId) { player.loadVideoById(pendingId); pendingId = null; } },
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
    state.recent = [t, ...state.recent.filter((x) => x.id !== t.id)].slice(0, 50); save();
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
  $('#mini-open').addEventListener('click', () => setExpanded(true));
  $('#btn-collapse').addEventListener('click', () => setExpanded(false));
  // deslizar hacia abajo para cerrar
  let ty = null;
  $('#player-sheet').addEventListener('touchstart', (e) => { ty = e.touches[0].clientY; }, { passive: true });
  $('#player-sheet').addEventListener('touchend', (e) => { if (ty != null && e.changedTouches[0].clientY - ty > 90 && !e.target.closest('.progress')) setExpanded(false); ty = null; });

  // iOS en modo app a veces deja la ventana más corta que la pantalla y queda un hueco abajo.
  // Medimos ese hueco y estiramos la barra inferior para taparlo.
  function fixBottomGap() {
    const standalone = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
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

  renderHome();
})();
