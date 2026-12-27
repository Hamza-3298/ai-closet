# Multi-User Cloudflare + GitHub Auto-Update Setup

## 1. Why Friends Could Not Use It Before
Previously, all accounts, wardrobes, and photos were saved only in local phone storage (`AsyncStorage`), and the Python studio server ran on `localhost:8787`. That meant every phone was isolated.

Now the app supports:
1. **Cloudflare Multi-User Backend (`cloudflare-backend/`)**: Cloudflare Workers + D1 (SQLite database) + R2 (image storage) so you and your friends can each create accounts, sign in from any phone, and store clothes, outfits, and photos in the cloud.
2. **GitHub Auto-Updates (`.github/workflows/ota-update.yml`)**: Every `git push` to `main` runs tests and publishes an Expo Over-The-Air (OTA) update directly to your phone and all your friends' phones.

---

## 2. Deploy the Cloudflare Backend (One-Time Setup)

Run these commands inside `cloudflare-backend/`:

```bash
cd cloudflare-backend
npm install
npx wrangler login

# 1. Create the D1 database and R2 image bucket
npx wrangler d1 create ai-closet-db
npx wrangler r2 bucket create ai-closet-images
```

Copy the `database_id` printed by `wrangler d1 create ai-closet-db` into `cloudflare-backend/wrangler.toml`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`.

Then run the database migration, set your JWT secret, and deploy:

```bash
npx wrangler d1 migrations apply ai-closet-db --remote
npx wrangler secret put JWT_SECRET
npx wrangler deploy
```

Wrangler will print your live URL, for example:
`https://ai-closet-api.<your-subdomain>.workers.dev`

You can test it right away by opening `https://ai-closet-api.<your-subdomain>.workers.dev/health` in your browser.

---

## 3. Connect GitHub + Automatic App Updates to All Phones

1. **Create your own GitHub repo** and push this project to `main`:
   ```bash
   git remote set-url origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
   git push -u origin main
   ```
2. **Link Expo EAS** (one time, from the project root):
   ```bash
   npx eas-cli login
   npx eas-cli init
   npx eas-cli update:configure
   ```
3. **Add GitHub Secrets and Variables** in your GitHub repo (`Settings -> Secrets and variables -> Actions`):
   - **Secret** `EXPO_TOKEN`: Create at expo.dev -> Account Settings -> Access Tokens.
   - **Variable** `EXPO_PUBLIC_CLOUD_API_URL`: Your Cloudflare Worker URL (`https://ai-closet-api.<your-subdomain>.workers.dev`).
   - *(Optional, for auto-deploying backend changes)* **Secrets** `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`.

From now on, every time you `git push` to `main`, GitHub Actions automatically runs tests and pushes the update to every installed app!

---

## 4. How Your Friends Install the App

- **Option A (Fastest for iPhone + Android via EAS Internal Build)**:
  Run `npx eas-cli build --profile preview --platform all` once, then share the install link/QR code with your friends.
- **Option B (TestFlight for iPhone)**:
  Run `npx eas-cli build --profile production --platform ios` and invite friends by email in App Store Connect TestFlight.
- **Option C (Local Expo Go)**:
  Run `npx expo start --tunnel` and share the QR code.

Once installed, each friend opens the app, taps **Create Account**, and gets their own private cloud wardrobe backed by Cloudflare D1 + R2.
