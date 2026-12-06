# Weight Tracker — setup guide

A small web app that stores your weigh-ins and measurements as a CSV file in **your own OneDrive**
and works on your computer, iPad and Android phone. About **20–30 minutes**, done once.

You will:
1. Create a free Azure account (needed to register the app with Microsoft)
2. Register the app with Microsoft → get an **app ID**
3. Put the app on GitHub Pages and paste the app ID in
4. Open it, sign in, import your existing data
5. Add it to the home screen of each device

The address of your app will be: **https://dantefreitas.github.io/weight-tracker/**
(If you pick a different repository name in step 3, replace `weight-tracker` everywhere below.)

---

## 1. Create a free Azure account

Microsoft no longer lets a personal account register apps on its own: the app has to live in a
"directory", and the simple way to get one is a free Azure account.

1. Go to **https://azure.microsoft.com/free** and sign up **with the same Microsoft account as your OneDrive**.
2. Microsoft asks for a phone number and a **credit card to verify your identity**. Registering an app is
   free and is not a paid service; you are not charged unless you later choose to upgrade to pay-as-you-go
   and use paid services. (You never need to create any Azure "resources" for this app.)

> **Privacy tip (optional):** your new directory gets a default name derived from your email
> (something like `yournameoutlook.onmicrosoft.com`), which can appear on the sign-in permission screen.
> To avoid that, create a second directory with a neutral name: in **https://entra.microsoft.com** →
> **Overview → Manage tenants → Create** → *Microsoft Entra ID* → give it a neutral name and domain
> (e.g. `wt83k`). Then switch to that directory before step 2.

## 2. Register the app (get the app ID)

1. Open **https://entra.microsoft.com** → **Applications** → **App registrations** → **New registration**.
2. Fill in:
   - **Name:** `Weight Tracker` *(this is also the name of the folder the app gets in your OneDrive)*
   - **Supported account types:** **Personal Microsoft accounts only**
   - **Redirect URI:** platform **Single-page application (SPA)**, URL
     `https://dantefreitas.github.io/weight-tracker/` *(lowercase, with the trailing slash)*
3. Click **Register**.
4. On the overview page, copy the **Application (client) ID** (looks like `1a2b3c4d-....`). Keep it for step 3.
5. Go to **API permissions** → **Add a permission** → **Microsoft Graph** → **Delegated permissions** →
   search `Files.ReadWrite.AppFolder` → tick it → **Add permissions**.
   You can remove `User.Read` if it is listed (right-click → Remove permission); the app does not need it.

No client secret, no certificate, nothing else is needed.

## 3. Put the app on GitHub Pages

1. Sign in at **https://github.com** as `DanteFreitas`. Recommended first:
   - **Settings → Password and authentication →** turn on **two-factor authentication**.
   - **Settings → Emails →** tick **Keep my email addresses private**.
2. Click **+ → New repository**. Name: `weight-tracker`. Visibility: **Public**. Click **Create repository**.
3. On the empty repository page click **uploading an existing file**. Unzip `weight-tracker-app.zip` on your
   computer, open the unzipped folder, select **everything inside it** (the `css`, `icons`, `js`, `vendor`
   folders and the files) and drag it onto the page. Click **Commit changes**.
4. In the repository, open `js/config.js` → click the **pencil (Edit)** → paste your app ID between the quotes:
   `clientId: "1a2b3c4d-....",` → **Commit changes**.
5. **Settings → Pages →** *Build and deployment*: Source **Deploy from a branch**, Branch **main**, folder
   **/ (root)** → **Save**. After about a minute the page shows *“Your site is live at …”*.

## 4. First start

1. Open **https://dantefreitas.github.io/weight-tracker/** on your computer.
2. **Insert → Settings → Sign in with Microsoft**. Microsoft shows a permission screen: the app asks to
   *“have full access to its own folder”* — that is the only access it gets. Accept.
3. Still in Settings: **Import CSV** → choose `weight-log.csv` (your 30 existing entries) → **Import**.
4. The pill in the top right turns to **Synced ✓**. Your data is now in
   **OneDrive › Apps › Weight Tracker › weight-log.csv** (settings in `settings.json` next to it).

> **Never put `weight-log.csv` in the GitHub repository** — the repository is public.

## 5. Add it to your devices

Open the same address on each device and sign in once:
- **iPad / iPhone (Safari):** Share button → **Add to Home Screen**. Open it from the home screen and sign in
  there (the home-screen app keeps its own sign-in, separate from Safari).
- **Android (Chrome):** ⋮ menu → **Install app** (or **Add to Home screen**).
- **Computer (Chrome/Edge):** install icon in the address bar, or just bookmark it.

---

## Using it

- **Insert:** date & time is pre-filled with “now” (change it to log a past reading). Every field is
  optional, but at least one value is needed. **Undo last entry** removes the last entry you added on that device.
- **Data:** every entry, newest first. Tap ✎ to edit or delete. An orange dot means “saved on this device,
  not synced yet”.
- **Graph:** pick the date range at the top (default 90 days, or *Custom* with your own start/end dates).
  The weight chart shows weigh-ins (dots), the smoothed trend (line), your goal and 1 kg milestones;
  tick *Straight trend line* to add a linear fit for the visible range.
- **Body fat:** there are two fields, *gym* (your gym scale) and *home* (your home scale). The app also
  calculates a **tape estimate** (US Navy formula) from your waist, neck and height, plus your
  **waist-to-height ratio** (below 0.5 is the usual healthy cut-off). Measure your waist at the navel and
  your neck just below the Adam's apple. Neck changes slowly, so the app reuses your latest neck
  measurement. The Graph tab shows all three body-fat sources on one chart, so you can compare them.
- **No internet?** Entries are kept on the device and upload automatically when you're back online.
- **Signed out after a while?** Microsoft limits how long a web app stays signed in. Tap the
  **Sign in** pill; nothing you entered meanwhile is lost.
- **Your data stays usable without the app:** `weight-log.csv` opens in Excel or any spreadsheet. OneDrive
  also keeps previous versions of it (right-click → Version history).

## Privacy summary

- GitHub holds only the app's code (public). It contains no data and no password; the app ID in
  `config.js` is a public identifier.
- Your data goes directly between your device and your OneDrive; it never passes through GitHub.
- The app can only access its own OneDrive folder.
- A copy of your entries is cached in the browser on each device you use, so it works offline.
- Search engines are asked not to list the page (`noindex`).
- Keep 2FA on for GitHub and Microsoft. If the app ever asks for **more** permissions than its own folder,
  don't accept — something has changed.

## Troubleshooting

| Message / problem | Fix |
|---|---|
| `AADSTS50011` redirect URI mismatch | The redirect URI in step 2 must exactly match the address in the browser, lowercase, with the trailing `/`. |
| `AADSTS700016` / app not found | `clientId` in `js/config.js` is wrong or has spaces. |
| “unauthorized_client” or wrong account type | In the app registration → **Authentication**, the account type must include personal Microsoft accounts. |
| Pill says **Local only** | `clientId` is still empty, or the page was loaded before you committed it — reload. |
| Changes to the app don't show up | Close and reopen the app (it updates in the background); on iPad you may need to remove and re-add it from the home screen. |

## Updating the app

Upload the new files to the repository the same way as in step 3 (drag them in and **Commit changes**).
Files with the same name are replaced. **Don't replace `js/config.js`**, since it holds your app ID.
Then close and reopen the app on each device (on iPad, you may need to do it twice).
