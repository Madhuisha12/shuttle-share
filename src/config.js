// ─────────────────────────────────────────────────────────────
//  1) Paste your Firebase web config here (Firebase console →
//     Project settings → Your apps → Web app → "Config").
//     These values are NOT secret; security comes from firestore.rules.
// ─────────────────────────────────────────────────────────────
export const firebaseConfig = {
  apiKey: 'PASTE_ME',
  authDomain: 'PASTE_ME.firebaseapp.com',
  projectId: 'PASTE_ME',
  storageBucket: 'PASTE_ME.appspot.com',
  messagingSenderId: 'PASTE_ME',
  appId: 'PASTE_ME',
};

// ─────────────────────────────────────────────────────────────
//  2) Your GitHub Pages address, used for share links sent from
//     the Android app, e.g. 'https://yourname.github.io/shuttle-share/'
// ─────────────────────────────────────────────────────────────
export const PUBLIC_URL = 'https://YOUR_GITHUB_USERNAME.github.io/shuttle-share/';

// How far away people can see your court.
export const RADIUS_KM = 5;
