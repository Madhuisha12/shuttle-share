# 🏸 Shuttle Share

Won a badminton court in the ballot but need players? Share it. Everyone signed in within **5 km** of the court sees it and can join with one tap.

- **Sign in with Google**
- **Nearby**: upcoming courts within 5 km, sorted by time, with distance
- **Share court**: venue, date, time, how many players you need, and a map pin
- **Join / leave**: spots fill up in real time, so a court can't be overbooked
- **Share link**: send the court to WhatsApp or Telegram from the app
- **My games**: courts you shared and games you joined

## How it's hosted

| Piece | Where | Cost |
|---|---|---|
| Source code | GitHub repo | Free |
| Web app (installable on Android) | GitHub Pages | Free |
| Android APK | Built by GitHub Actions, published in GitHub Releases | Free |
| Google login + database | Firebase (Spark plan) | Free |

GitHub can only host static files. It can't store data or log people in, so the shared database and Google login run on Firebase's free tier. Everything else lives on GitHub.

---

## One-time setup (about 20 minutes)

### 1. Put the code on GitHub
Create a new **public** repo called `shuttle-share` on github.com (public repos get free Pages and Actions), then from this folder:
```bash
git init && git add . && git commit -m "Shuttle Share" && git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/shuttle-share.git
git push -u origin main
```
The first Android build will fail until step 4 is done. That's expected.

### 2. Create a Firebase project
1. Go to <https://console.firebase.google.com>, click **Add project**, and use the free Spark plan.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable**.
3. Still in Authentication: **Settings → Authorized domains → Add domain** `YOUR_USERNAME.github.io`.
4. **Build → Firestore Database → Create database**. Pick the location nearest you and start in **production mode**.
5. In Firestore, open **Rules**, paste in the contents of [`firestore.rules`](firestore.rules), and click **Publish**.

### 3. Connect the web app
1. Firebase **Project settings → General → Your apps → Web (`</>`)**. Register it, then copy the `firebaseConfig` values.
2. Paste them into [`src/config.js`](src/config.js) and set `PUBLIC_URL` to `https://YOUR_USERNAME.github.io/shuttle-share/`.

### 4. Make a signing key (needed for Google login in the APK)
Google only allows sign-in from an APK whose signing key it knows about. Make one key and reuse it for every build:
```bash
keytool -genkeypair -v -keystore debug.keystore -storepass android -alias androiddebugkey -keypass android -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=Android Debug,O=Android,C=US"
```
```bash
keytool -list -v -keystore debug.keystore -storepass android | grep SHA1
```
Copy the SHA1 value. Next, save the key as a GitHub secret. In the repo, go to **Settings → Secrets and variables → Actions → New repository secret**, name it `ANDROID_KEYSTORE_BASE64`, and use this as the value:
```bash
base64 -i debug.keystore | pbcopy
```
(That copies the value to your clipboard on a Mac. On Linux, use `base64 -w0 debug.keystore`.) Keep `debug.keystore` somewhere safe and **don't commit it**.

### 5. Connect the Android app
1. Firebase **Project settings → Your apps → Add app → Android**.
2. Package name: `io.github.shuttleshare`. SHA-1: paste the value from step 4.
3. Download `google-services.json` and put it in `android/app/google-services.json`. This file isn't secret, so commit it.

### 6. Turn on GitHub Pages
Repo **Settings → Pages → Source: GitHub Actions**.

### 7. Push and you're live 🎉
```bash
git add . && git commit -m "Add Firebase config" && git push
```
- **Web app:** `https://YOUR_USERNAME.github.io/shuttle-share/`. Open it in Chrome on Android, then **⋮ → Add to Home screen**.
- **APK:** `https://github.com/YOUR_USERNAME/shuttle-share/releases/latest/download/ShuttleShare.apk`. Open the link on the phone and allow "install unknown apps" for your browser.

Every push to `main` rebuilds both.

---

## Optional extras
- **Auto-delete old courts:** in Google Cloud console → Firestore → **Time-to-live**, add a policy on collection `courts`, field `expireAt`. Courts are then deleted about a day after they finish.
- **App icon:** replace the images in `android/app/src/main/res/mipmap-*` and `public/icon.svg`.
- **Change the radius:** `RADIUS_KM` in `src/config.js`.

## Run it locally
```bash
npm install
npm run dev
```
To make Google sign-in work at `localhost`, add `localhost` to Firebase's authorized domains (it usually is by default).

## Vibe-coding tips
Open this folder in Claude Code and ask for changes in plain English, for example "add a skill level filter" or "send a push notification when someone joins". Push to `main` and GitHub rebuilds the site and the APK.

## Project layout
```
src/main.js            the whole app: login, nearby feed, share form, join/leave
src/styles.css         styling
src/config.js          ← your Firebase config + Pages URL
firestore.rules        database security (paste into Firebase)
android/               Android wrapper (Capacitor) – rarely needs touching
.github/workflows/     deploy-pages.yml (website) + android.yml (APK)
```
