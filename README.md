# Productivity Dice and NP

A small, fast, phone-first web app (installable PWA) that works offline.

Live: https://laud-ai.github.io/productivity-dice-app/

On a phone, open the link and use Add to Home Screen to install it.

## Features

- **Roll**: type a yes or no question, tap Roll d6, and get an answer on this scale: 1 absolutely not, 2 no, 3 no but close, 4 yes but barely, 5 yes, 6 absolutely. The result badge is color-coded (1-2 coral, 3-4 amber, 5-6 green). Every roll is logged with the exact Europe/Lisbon time. You can tag a roll afterwards as followed, rerolled or negotiated (optional, one tap). Recent rolls have a Re-ask button that puts the question back in the input.
- **Lists**: topic lists of tasks or items. Pick a random item from one list, or use "Pick from ALL lists" to pick across every list. "Ask dice" on a picked item opens the Roll tab with "Do: <item>?" prefilled.
- **NP & Insights**: current Noble Phantasm rank, rank chart over time with UP, HOLD and DOWN colors and any unlogged stretches marked, best stretches, what worked on UP days, question chains inferred from roll times, UP-day question-order reflection, and the NP history with filters. "+ Log NP close" saves a new close on this phone; closes logged here can be deleted with a 2-tap Delete.
- **NP history import**: this public build ships with no NP history. The NP tab starts empty until you import a private NP history JSON file (type "np-history-seed") with "Import NP JSON" in the Data section, or the quick link in the empty NP tab. The import is stored on this device only and does not touch rolls, lists or closes logged here.
- **Data**: Download JSON, Download .md, Copy Markdown, Import JSON and Import NP JSON. The JSON backup includes rolls, lists, closes logged here and the imported NP history. Markdown includes dice rolls grouped in chains, topic lists, and NP closes logged on this phone. Import checks the file first and leaves existing data alone if the file is invalid.

- **Paste JSON**: a "Paste JSON" box in the Data section imports the same backup or NP history JSON as the file buttons, for phones where picking a file is awkward.
- **Private GitHub Sync** (optional): connect a private GitHub repo you own with a fine-grained token that has Contents read and write access to that one repo. The app pulls `sync/np.json` (NP history) and syncs `sync/state.json` (rolls, lists and NP closes logged on the phone) both ways: on open, about 1.5 seconds after changes, on "Sync Now", and when the connection comes back. Deletions are remembered so deleted items do not come back. "Disconnect & Clear Token" removes the repo name and token from this device and keeps your local data. The repo name and token are stored only in this device's localStorage under a separate key and are never included in backups or exports. Without a connection the app works locally and offline as usual.

The die and the lists are a practical decision tiebreaker and a self-reflection log. They are not fortune-telling, and the final call is always yours. All data stays in the browser on your device (localStorage). Nothing is sent anywhere.

## Import NP history on a phone

1. Save the private NP JSON file on the phone.
2. Open the app, go to NP & Insights, scroll to Data, tap "Import NP JSON" and pick the file.

## Run locally

```
python3 -m http.server 8080
```

Then open http://localhost:8080/ in a browser.

## Tests

```
node --test tests/logic.test.mjs
```

## Files

- `index.html`, `styles.css`: layout and styling
- `app.js`: UI and localStorage
- `logic.js`: pure logic (scale, d6, Lisbon time, outcome tags, list randomizer, NP stats, chains, Markdown export, import validation, NP history import and sync merging)
- `sync.js`: private GitHub sync through the GitHub Contents API
- `np-seed.js`: empty neutral NP shell (no history is bundled)
- `manifest.webmanifest`, `sw.js`: install and offline cache
- `icon.svg`, `icon-192.png`, `icon-512.png`: app icons
- `.github/workflows/pages.yml`: deploys to GitHub Pages on push to main
