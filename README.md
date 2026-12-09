# 🍻 Bar Tab

Counts how much you drink and spend on a night out. It installs on your iPhone's Home Screen like an app, with no App Store and nothing to pay for.

- **One-tap logging:** tap a drink and it's saved at the price you paid last time at that bar. **Undo** and **Edit** appear on the confirmation.
- **Rounds:** log several drinks at once, mark each as yours or a friend's, and name the friend.
- **Tonight:** a progress ring against your drink limit, spend against your budget, water count, and "last drink 35 min ago".
- **Limit:** a full-screen stop page with a one-tap link to lock your card in your bank's app.
- **Morning recap:** drinks, spend, who you bought rounds for, and a timeline. Tap any entry to edit it.
- **Trends:** drinks and spend per week, monthly totals, averages per night out, and your priciest night.
- **Works offline**, and has light and dark mode.

All data stays on your phone. Nothing is sent anywhere. Use **Settings → Export backup** now and then.

## Install on your iPhone

1. Open **https://senthil-as.github.io/Bar-tab/** in **Safari**.
2. Tap **Share** (□↑), then **Add to Home Screen**, then **Add**.
3. Open **Bar Tab** from your Home Screen. It runs full screen.

**Already logged nights in Safari?** The Home Screen app keeps its own data. In Safari, go to **Settings → Export backup → Save to Files**. Then in the Home Screen app, go to **Settings → Import backup** and pick that file.

## Using it on a night out

1. Tap **📍 Where are you?** and pick or type the bar. Bars are remembered.
2. When you order, tap the drink under **Quick add**. The first time you have a drink at a bar, tap **Add price** on the confirmation. After that it fills in by itself.
3. Buying a round? Tap **👥 Round**, tap each drink, switch some to **Friend**, and pick who.
4. Tap **💧 Water** when you have one.
5. Next morning, open **Recap**.

## Hosting (GitHub Pages)

Repo **Settings → Pages → Deploy from a branch → main / (root)**. Changes go live about a minute after merging. The app picks up updates the next time it's opened with signal.

## Optional: card-tap Shortcut

An iOS Wallet automation can open `?log=1&amount=…&merchant=…` when you pay with Apple Pay. This only works with the **Safari** version, because Shortcuts opens links in Safari, not in Home Screen apps. See **Settings → Optional: card-tap Shortcut** in the app.

## Files

Plain HTML, CSS and JS with no build step: `index.html`, `style.css`, `app.js`, `sw.js` (offline cache), `manifest.webmanifest` and the icons. To run it locally: `python3 -m http.server`, then open http://localhost:8000.
