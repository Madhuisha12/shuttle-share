import './styles.css';
import 'leaflet/dist/leaflet.css';
import L from 'leaflet';
import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';
import { Share } from '@capacitor/share';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { initializeApp } from 'firebase/app';
import {
  getAuth, onAuthStateChanged, signInWithPopup, signInWithCredential,
  GoogleAuthProvider, signOut, indexedDBLocalPersistence, initializeAuth,
} from 'firebase/auth';
import {
  getFirestore, collection, addDoc, getDocs, getDoc, doc, deleteDoc, query, where,
  orderBy, startAt, endAt, runTransaction, deleteField, Timestamp, serverTimestamp,
} from 'firebase/firestore';
import { geohashForLocation, geohashQueryBounds, distanceBetween } from 'geofire-common';
import { firebaseConfig, PUBLIC_URL, RADIUS_KM } from './config.js';
// Badminton venues bookable on ActiveSG (sport halls + school halls), from activesgcircle.gov.sg.
import VENUES from './venues.json';

const SG_CENTER = [1.3521, 103.8198];
const venueByName = new Map(VENUES.map((v) => [v.name, v]));

// ───────────────────────── setup ─────────────────────────
const isNative = Capacitor.isNativePlatform();
const fbApp = initializeApp(firebaseConfig);
// In the Android WebView, indexedDB persistence avoids popup-related auth code paths.
const auth = isNative ? initializeAuth(fbApp, { persistence: indexedDBLocalPersistence }) : getAuth(fbApp);
const db = getFirestore(fbApp);
const courtsCol = collection(db, 'courts');

if (!isNative && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

const $app = document.getElementById('app');
const state = {
  user: null,
  tab: 'nearby',
  here: null, // { lat, lng }
  openCourtId: new URLSearchParams(location.search).get('court'),
};

// ───────────────────────── helpers ─────────────────────────
const esc = (s = '') => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
}

const fmtDay = (d) => d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const fmtTime = (d) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtKm = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`);

async function getHere(force = false) {
  if (state.here && !force) return state.here;
  try {
    if (isNative) {
      const perm = await Geolocation.requestPermissions();
      if (perm.location === 'denied') throw new Error('denied');
    }
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000 });
    state.here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
    return state.here;
  } catch {
    throw new Error('Location is needed to find courts near you. Please allow location access.');
  }
}

function courtFromSnap(snap) {
  const d = snap.data();
  return {
    id: snap.id,
    ...d,
    start: d.startAt.toDate(),
    end: d.endAt.toDate(),
    playerIds: d.playerIds || [],
    players: d.players || {},
  };
}

function shareUrl(id) {
  const base = isNative ? PUBLIC_URL : location.origin + location.pathname;
  return `${base}?court=${id}`;
}

async function shareCourt(c) {
  const left = c.spots - c.playerIds.length;
  const text = `🏸 I've got a badminton court!\n${c.venue}${c.courtNo ? ' · Court ' + c.courtNo : ''}\n${fmtDay(c.start)}, ${fmtTime(c.start)}–${fmtTime(c.end)}\n${left} spot${left === 1 ? '' : 's'} left — join me:`;
  const url = shareUrl(c.id);
  try {
    if (isNative) return await Share.share({ title: 'Join my badminton game', text, url });
    if (navigator.share) return await navigator.share({ title: 'Join my badminton game', text, url });
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Link copied — paste it in your group chat');
  } catch { /* user cancelled */ }
}

// ───────────────────────── auth ─────────────────────────
async function login() {
  try {
    if (isNative) {
      const res = await FirebaseAuthentication.signInWithGoogle({ skipNativeAuth: true });
      const cred = GoogleAuthProvider.credential(res.credential?.idToken);
      await signInWithCredential(auth, cred);
    } else {
      await signInWithPopup(auth, new GoogleAuthProvider());
    }
  } catch (e) {
    console.error(e);
    toast('Sign-in failed: ' + (e.message || e));
  }
}

async function logout() {
  if (isNative) await FirebaseAuthentication.signOut().catch(() => {});
  await signOut(auth);
}

onAuthStateChanged(auth, (u) => {
  state.user = u;
  render();
});

// ───────────────────────── data ─────────────────────────
async function loadNearby() {
  const here = await getHere();
  const center = [here.lat, here.lng];
  const bounds = geohashQueryBounds(center, RADIUS_KM * 1000);
  const snaps = await Promise.all(
    bounds.map(([a, b]) => getDocs(query(courtsCol, orderBy('geohash'), startAt(a), endAt(b))))
  );
  const now = Date.now();
  const seen = new Set();
  const out = [];
  for (const s of snaps) {
    for (const d of s.docs) {
      if (seen.has(d.id)) continue;
      seen.add(d.id);
      const c = courtFromSnap(d);
      c.km = distanceBetween([c.lat, c.lng], center);
      if (c.km <= RADIUS_KM && c.end.getTime() > now) out.push(c);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

async function loadMine() {
  const uid = state.user.uid;
  const [own, joined] = await Promise.all([
    getDocs(query(courtsCol, where('ownerId', '==', uid))),
    getDocs(query(courtsCol, where('playerIds', 'array-contains', uid))),
  ]);
  const now = Date.now();
  const upcoming = (s) => s.docs.map(courtFromSnap).filter((c) => c.end.getTime() > now).sort((a, b) => a.start - b.start);
  return { own: upcoming(own), joined: upcoming(joined) };
}

async function joinCourt(id) {
  const u = state.user;
  const ref = doc(db, 'courts', id);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) throw new Error('This court was removed.');
    const c = snap.data();
    const ids = c.playerIds || [];
    if (c.ownerId === u.uid) throw new Error("It's your court!");
    if (ids.includes(u.uid)) return;
    if (ids.length >= c.spots) throw new Error('Sorry, all spots are taken.');
    tx.update(ref, {
      playerIds: [...ids, u.uid],
      [`players.${u.uid}`]: { name: u.displayName || 'Player', photo: u.photoURL || '' },
    });
  });
}

async function leaveCourt(id) {
  const uid = state.user.uid;
  const ref = doc(db, 'courts', id);
  await runTransaction(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const ids = snap.data().playerIds || [];
    if (!ids.includes(uid)) return;
    tx.update(ref, { playerIds: ids.filter((x) => x !== uid), [`players.${uid}`]: deleteField() });
  });
}

// ───────────────────────── views ─────────────────────────
function render() {
  if (!state.user) return renderLogin();
  $app.innerHTML = `
    <header class="top">
      <div class="brand">🏸 Shuttle Share</div>
      <button class="avatar" id="logout" title="Sign out">
        ${state.user.photoURL ? `<img src="${esc(state.user.photoURL)}" referrerpolicy="no-referrer" alt="">` : '👤'}
      </button>
    </header>
    <main id="view"></main>
    <nav class="tabs">
      ${tabBtn('nearby', '📍', 'Nearby')}
      ${tabBtn('share', '➕', 'Share court')}
      ${tabBtn('mine', '🗓️', 'My games')}
    </nav>`;
  $app.querySelector('#logout').onclick = () => confirm('Sign out?') && logout();
  $app.querySelectorAll('.tabs button').forEach((b) => (b.onclick = () => { state.tab = b.dataset.tab; render(); }));
  const view = $app.querySelector('#view');
  ({ nearby: renderNearby, share: renderShare, mine: renderMine })[state.tab](view);

  if (state.openCourtId) {
    const id = state.openCourtId;
    state.openCourtId = null;
    history.replaceState(null, '', location.pathname);
    openCourt(id);
  }
}

const tabBtn = (id, icon, label) =>
  `<button data-tab="${id}" class="${state.tab === id ? 'active' : ''}"><span>${icon}</span>${label}</button>`;

function renderLogin() {
  $app.innerHTML = `
    <div class="login">
      <img src="./icon.svg" alt="" class="logo">
      <h1>Shuttle Share</h1>
      <p>Won a court in the ballot? Fill the empty spots with players within ${RADIUS_KM} km of you.</p>
      <button class="btn google" id="login">
        <svg viewBox="0 0 48 48" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
        Continue with Google
      </button>
    </div>`;
  $app.querySelector('#login').onclick = login;
}

function courtCard(c) {
  const left = c.spots - c.playerIds.length;
  const mine = c.ownerId === state.user.uid;
  const joined = c.playerIds.includes(state.user.uid);
  const badge = mine ? '<span class="pill own">Your court</span>'
    : joined ? '<span class="pill in">You\'re in</span>'
    : left <= 0 ? '<span class="pill full">Full</span>'
    : `<span class="pill open">${left} spot${left === 1 ? '' : 's'}</span>`;
  return `
    <article class="card" data-id="${c.id}">
      <div class="when">
        <div class="day">${esc(fmtDay(c.start))}</div>
        <div class="time">${esc(fmtTime(c.start))}</div>
      </div>
      <div class="what">
        <div class="venue">${esc(c.venue)}${c.courtNo ? ` · Court ${esc(c.courtNo)}` : ''}</div>
        <div class="meta">until ${esc(fmtTime(c.end))}${c.km != null ? ` · ${fmtKm(c.km)} away` : ''} · by ${esc(c.ownerName)}</div>
      </div>
      ${badge}
    </article>`;
}

function bindCards(root) {
  root.querySelectorAll('.card').forEach((el) => (el.onclick = () => openCourt(el.dataset.id)));
}

async function renderNearby(view) {
  view.innerHTML = `<div class="section-head"><h2>Courts within ${RADIUS_KM} km</h2><button class="link" id="refresh">↻ Refresh</button></div><div id="list" class="loading">Finding courts near you…</div>`;
  view.querySelector('#refresh').onclick = async () => { await getHere(true).catch(() => {}); renderNearby(view); };
  const list = view.querySelector('#list');
  try {
    const courts = await loadNearby();
    list.classList.remove('loading');
    list.innerHTML = courts.length
      ? courts.map(courtCard).join('')
      : `<div class="empty">
          <b>No one within ${RADIUS_KM} km has shared a court yet.</b><br>
          Courts appear here when players who won an ActiveSG ballot share their slot in this app.
          Invite your badminton group so there are more courts to join!<br><br>
          Won a court yourself? <button class="link" id="go-share">Share it →</button>
        </div>`;
    bindCards(list);
    const go = list.querySelector('#go-share');
    if (go) go.onclick = () => { state.tab = 'share'; render(); };
  } catch (e) {
    list.classList.remove('loading');
    list.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

async function renderMine(view) {
  view.innerHTML = `<div id="mine" class="loading">Loading…</div>`;
  const box = view.querySelector('#mine');
  try {
    const { own, joined } = await loadMine();
    box.classList.remove('loading');
    box.innerHTML = `
      <h2>Courts I shared</h2>
      ${own.length ? own.map(courtCard).join('') : '<div class="empty small">Nothing yet.</div>'}
      <h2>Games I joined</h2>
      ${joined.length ? joined.map(courtCard).join('') : '<div class="empty small">Nothing yet — check Nearby.</div>'}`;
    bindCards(box);
  } catch (e) {
    box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

function renderShare(view) {
  const today = new Date();
  const iso = new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  view.innerHTML = `
    <h2>Share a court you won</h2>
    <form id="f" class="form">
      <div class="venue-pick">
        <label>Venue<input id="vq" autocomplete="off" placeholder="Search ${VENUES.length} ActiveSG venues…"></label>
        <div id="vlist" class="vlist" hidden></div>
        <div id="vchosen" class="vchosen" hidden></div>
        <input type="hidden" name="venue">
      </div>
      <div id="other-wrap" class="form-sub" hidden>
        <label>Venue name<input id="other-name" maxlength="100" placeholder="e.g. Kampung Admiralty CC"></label>
        <button type="button" class="link" id="back-list">← Pick from the ActiveSG list instead</button>
      </div>
      <label>Court no. <small>(optional)</small><input name="courtNo" maxlength="10" placeholder="e.g. 3"></label>
      <div class="row">
        <label>Date<input type="date" name="date" required min="${iso}" value="${iso}"></label>
      </div>
      <div class="row">
        <label>Start<input type="time" name="start" required value="19:00"></label>
        <label>End<input type="time" name="end" required value="21:00"></label>
      </div>
      <label>Players needed<input type="number" name="spots" min="1" max="20" value="3" required></label>
      <label>Notes <small>(optional)</small><textarea name="notes" maxlength="500" rows="2" placeholder="Level, shuttle type, cost split…"></textarea></label>
      <label>Contact <small>(optional, visible to signed-in players)</small><input name="contact" maxlength="100" placeholder="e.g. WhatsApp number or Telegram @handle"></label>
      <div id="other-loc" hidden>
        <div class="loc-head">Court location: search the address or tap the map</div>
        <div class="search"><input id="q" placeholder="Search address or postal code…"><button type="button" class="btn small" id="qbtn">Search</button></div>
      </div>
      <div id="map" class="map"></div>
      <button class="btn primary" type="submit">Share with players nearby</button>
    </form>`;

  const map = L.map(view.querySelector('#map'), { zoomControl: true }).setView(SG_CENTER, 11);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap',
  }).addTo(map);
  let pin = null;
  let mode = 'list'; // 'list' = ActiveSG venue chosen from the list, 'other' = typed name + map pin
  const setPin = (lat, lng, zoom) => {
    if (pin) pin.setLatLng([lat, lng]);
    else pin = L.circleMarker([lat, lng], { radius: 11, color: '#fff', weight: 3, fillColor: '#0f7b5f', fillOpacity: 1 }).addTo(map);
    map.setView([lat, lng], zoom || map.getZoom());
  };
  map.on('click', (e) => { if (mode === 'other') setPin(e.latlng.lat, e.latlng.lng); });
  setTimeout(() => map.invalidateSize(), 50);

  // ── Venue picker: type to filter; with no text, nearest venues come first ──
  const vq = view.querySelector('#vq');
  const vlist = view.querySelector('#vlist');
  const vchosen = view.querySelector('#vchosen');
  const venueInput = view.querySelector('input[name=venue]');
  const otherWrap = view.querySelector('#other-wrap');
  const otherLoc = view.querySelector('#other-loc');
  const otherName = view.querySelector('#other-name');
  let here = null;
  getHere().then((h) => { here = h; if (!vlist.hidden) showList(); }).catch(() => {});

  const kmTo = (v) => (here ? distanceBetween([v.lat, v.lng], [here.lat, here.lng]) : null);
  const showList = () => {
    const q = vq.value.trim().toLowerCase();
    let items = VENUES.map((v) => ({ v, km: kmTo(v) }));
    if (q) items = items.filter(({ v }) => `${v.name} ${v.address} ${v.region}`.toLowerCase().includes(q));
    items.sort((a, b) => (a.km ?? 0) - (b.km ?? 0) || a.v.name.localeCompare(b.v.name));
    vlist.innerHTML = items.slice(0, 30).map(({ v, km }) => `
        <button type="button" class="vitem" data-name="${esc(v.name)}">
          <b>${esc(v.name)}</b><span>${esc(v.address)}${km != null ? ` · ${fmtKm(km)}` : ''}</span>
        </button>`).join('')
      + (items.length ? '' : '<div class="vnone">No ActiveSG venue matches.</div>')
      + '<button type="button" class="vitem other" data-other="1"><b>My venue isn\'t listed</b><span>e.g. a community club. Type the name and pin it on the map</span></button>';
    vlist.hidden = false;
  };
  const choose = (v) => {
    mode = 'list';
    venueInput.value = v.name;
    vq.parentElement.hidden = true;
    vlist.hidden = true;
    otherWrap.hidden = true;
    otherLoc.hidden = true;
    otherName.required = false;
    vchosen.hidden = false;
    vchosen.innerHTML = `<div><b>${esc(v.name)}</b><span>${esc(v.address)}</span></div><button type="button" class="link" id="vchange">Change</button>`;
    vchosen.querySelector('#vchange').onclick = () => {
      vchosen.hidden = true; vq.parentElement.hidden = false; vq.value = ''; venueInput.value = ''; vq.focus(); showList();
    };
    setPin(v.lat, v.lng, 16);
  };
  const chooseOther = () => {
    mode = 'other';
    venueInput.value = '';
    vlist.hidden = true;
    vq.parentElement.hidden = true;
    otherWrap.hidden = false;
    otherLoc.hidden = false;
    otherName.required = true;
    otherName.value = vq.value.trim();
    otherName.focus();
    if (here) setPin(here.lat, here.lng, 15);
  };
  view.querySelector('#back-list').onclick = () => {
    mode = 'list';
    otherWrap.hidden = true; otherLoc.hidden = true; otherName.required = false;
    vq.parentElement.hidden = false; vq.value = ''; vq.focus(); showList();
  };
  vq.oninput = showList;
  vq.onfocus = showList;
  vlist.onclick = (e) => {
    const b = e.target.closest('.vitem');
    if (!b) return;
    if (b.dataset.other) chooseOther();
    else choose(venueByName.get(b.dataset.name));
  };

  const doSearch = async () => {
    const q = view.querySelector('#q').value.trim();
    if (!q) return;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=sg&q=${encodeURIComponent(q)}`);
      const [hit] = await r.json();
      if (!hit) return toast('No match — try tapping the map instead');
      setPin(+hit.lat, +hit.lon, 16);
    } catch { toast('Search failed — tap the map instead'); }
  };
  view.querySelector('#qbtn').onclick = doSearch;
  view.querySelector('#q').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doSearch(); } };

  view.querySelector('#f').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    f.venue = mode === 'other' ? otherName.value : f.venue;
    if (!f.venue.trim()) { vq.focus(); showList(); return toast('Pick a venue from the list'); }
    if (!pin) return toast('Tap the map to set the court location');
    const start = new Date(`${f.date}T${f.start}`);
    let end = new Date(`${f.date}T${f.end}`);
    if (end <= start) end = new Date(end.getTime() + 86400000); // past midnight
    if (end.getTime() < Date.now()) return toast('That time has already passed');
    const { lat, lng } = pin.getLatLng();
    const btn = e.target.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const u = state.user;
      const ref = await addDoc(courtsCol, {
        ownerId: u.uid,
        ownerName: u.displayName || 'Player',
        ownerPhoto: u.photoURL || '',
        venue: f.venue.trim(),
        courtNo: f.courtNo.trim(),
        notes: f.notes.trim(),
        contact: f.contact.trim(),
        spots: Number(f.spots),
        startAt: Timestamp.fromDate(start),
        endAt: Timestamp.fromDate(end),
        expireAt: Timestamp.fromDate(new Date(end.getTime() + 86400000)),
        lat, lng,
        geohash: geohashForLocation([lat, lng]),
        playerIds: [],
        players: {},
        createdAt: serverTimestamp(),
      });
      toast('Court shared! Players within 5 km can now see it.');
      state.tab = 'mine';
      render();
      openCourt(ref.id);
    } catch (err) {
      console.error(err);
      toast('Could not share: ' + err.message);
      btn.disabled = false;
    }
  };
}

// Bottom sheet with full details + join / leave / share / delete.
async function openCourt(id) {
  const sheet = document.createElement('div');
  sheet.className = 'sheet-wrap';
  sheet.innerHTML = `<div class="sheet"><div class="loading">Loading…</div></div>`;
  document.body.appendChild(sheet);
  const close = () => sheet.remove();
  sheet.onclick = (e) => { if (e.target === sheet) close(); };

  const draw = async () => {
    const snap = await getDoc(doc(db, 'courts', id));
    const box = sheet.querySelector('.sheet');
    if (!snap.exists()) { box.innerHTML = '<div class="empty">This court is no longer available.</div>'; return; }
    const c = courtFromSnap(snap);
    if (state.here) c.km = distanceBetween([c.lat, c.lng], [state.here.lat, state.here.lng]);
    const uid = state.user.uid;
    const mine = c.ownerId === uid;
    const joined = c.playerIds.includes(uid);
    const left = c.spots - c.playerIds.length;
    const past = c.end.getTime() < Date.now();
    const people = [
      { name: c.ownerName + ' (host)', photo: c.ownerPhoto },
      ...c.playerIds.map((p) => c.players[p] || { name: 'Player' }),
    ];
    box.innerHTML = `
      <div class="grab"></div>
      <h2>${esc(c.venue)}${c.courtNo ? ` · Court ${esc(c.courtNo)}` : ''}</h2>
      <p class="big">${esc(fmtDay(c.start))} · ${esc(fmtTime(c.start))}–${esc(fmtTime(c.end))}</p>
      <p class="meta">${c.km != null ? fmtKm(c.km) + ' away · ' : ''}${left > 0 ? `${left} of ${c.spots} spots open` : 'Full'}</p>
      ${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
      ${c.contact ? `<p class="notes">📞 ${esc(c.contact)}</p>` : ''}
      <h3>Players</h3>
      <ul class="people">${people.map((p) => `<li>${p.photo ? `<img src="${esc(p.photo)}" referrerpolicy="no-referrer" alt="">` : '<span class="ph">👤</span>'}${esc(p.name)}</li>`).join('')}</ul>
      <div class="actions">
        ${!mine && !joined && left > 0 && !past ? '<button class="btn primary" id="join">Join this game</button>' : ''}
        ${joined ? '<button class="btn" id="leave">Leave game</button>' : ''}
        <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}">Directions</a>
        ${venueByName.get(c.venue)?.book ? `<a class="btn" target="_blank" rel="noopener" href="${esc(venueByName.get(c.venue).book)}">ActiveSG page</a>` : ''}
        <button class="btn" id="share">Share</button>
        ${mine ? '<button class="btn danger" id="del">Delete</button>' : ''}
        <button class="btn ghost" id="close">Close</button>
      </div>`;
    const on = (sel, fn) => { const b = box.querySelector(sel); if (b) b.onclick = fn; };
    const act = (fn, ok) => async () => {
      try { await fn(); if (ok) toast(ok); await draw(); refreshBehind(); } catch (e) { toast(e.message); }
    };
    on('#join', act(() => joinCourt(id), "You're in! See you on court 🏸"));
    on('#leave', act(() => leaveCourt(id), 'You left the game'));
    on('#share', () => shareCourt(c));
    on('#close', close);
    on('#del', async () => {
      if (!confirm('Delete this court? Joined players will lose it.')) return;
      try { await deleteDoc(doc(db, 'courts', id)); close(); refreshBehind(); toast('Deleted'); } catch (e) { toast(e.message); }
    });
  };
  draw().catch((e) => { sheet.querySelector('.sheet').innerHTML = `<div class="empty">${esc(e.message)}</div>`; });
}

function refreshBehind() {
  if (state.tab !== 'share') render();
}
