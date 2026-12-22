// ─────────────────────────────────────────────────────────────
//  1) Paste your Firebase web config here (Firebase console →
//     Project settings → Your apps → Web app → "Config").
//     These values are NOT secret; security comes from firestore.rules.
// ─────────────────────────────────────────────────────────────
export const firebaseConfig = {
  apiKey: 'AIzaSyA4EAehROKDi7-6_0bMylHnNYWPW_mZeA0',
  authDomain: 'shuttle-share.firebaseapp.com',
  projectId: 'shuttle-share',
  storageBucket: 'shuttle-share.firebasestorage.app',
  messagingSenderId: '829767121508',
  appId: '1:829767121508:web:1ac3f004db1410383a7d71',
};

// ─────────────────────────────────────────────────────────────
//  2) Your GitHub Pages address, used for share links sent from
//     the Android app, e.g. 'https://yourname.github.io/shuttle-share/'
// ─────────────────────────────────────────────────────────────
export const PUBLIC_URL = 'https://madhuisha12.github.io/shuttle-share/';

// How far away people can see your court.
export const RADIUS_KM = 5;
