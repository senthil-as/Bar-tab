/* Bar Tab — tracks drinks & spend for a night out.
 * All data lives in this browser's localStorage (on your phone only).
 *
 * URL entry points (optional iOS Shortcut):
 *   ?log=1&merchant=<name>&amount=<amount>   → "what did you get?" screen
 *   ?recap=1                                  → last night's recap
 */
(() => {
  'use strict';

  const STORE_KEY = 'bartab.v1';
  const NIGHT_CUTOFF_HOURS = 12; // a "night" runs noon → noon, so 2am counts as last night

  const DRINKS = [
    { id: 'beer',     name: 'Beer',     emo: '🍺' },
    { id: 'wine',     name: 'Wine',     emo: '🍷' },
    { id: 'cocktail', name: 'Cocktail', emo: '🍸' },
    { id: 'shot',     name: 'Shot',     emo: '🥃' },
    { id: 'mixer',    name: 'Spirit & mixer', emo: '🥤' },
    { id: 'cider',    name: 'Cider',    emo: '🍏' },
    { id: 'bubbly',   name: 'Bubbly',   emo: '🥂' },
    { id: 'soft',     name: 'Soft drink', emo: '🧃', alcoholic: false },
    { id: 'other',    name: 'Other',    emo: '❓' },
  ];
  const drinkById = Object.fromEntries(DRINKS.map(d => [d.id, d]));

  const DEFAULT_SETTINGS = {
    currency: guessCurrency(),
    drinkLimit: 5,
    spendLimit: 100,
    waterEveryMin: 20,
    bankUrl: '',
    theme: 'auto',
  };
  const EMPTY = () => ({ entries: [], recentTaps: [], prices: {}, bars: [], friends: [], currentBar: null });

  // ---------- storage ----------
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        return { ...EMPTY(), ...s, settings: { ...DEFAULT_SETTINGS, ...(s.settings || {}) } };
      }
    } catch (e) { /* fall through */ }
    return { ...EMPTY(), settings: { ...DEFAULT_SETTINGS } };
  }
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch (e) { toast('⚠️ Could not save — is Private Browsing on?'); }
  }
  let state = load();

  // ---------- helpers ----------
  function guessCurrency() {
    const lang = (navigator.language || 'en-US').toUpperCase();
    const map = { GB: 'GBP', IE: 'EUR', DE: 'EUR', FR: 'EUR', ES: 'EUR', IT: 'EUR', NL: 'EUR',
      CA: 'CAD', AU: 'AUD', NZ: 'NZD', IN: 'INR', SG: 'SGD', AE: 'AED', US: 'USD' };
    const region = lang.split('-')[1];
    return map[region] || 'USD';
  }
  function money(n, whole) {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency', currency: state.settings.currency,
        ...(whole ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}),
      }).format(n || 0);
    } catch (e) { return (n || 0).toFixed(whole ? 0 : 2); }
  }
  function esc(s) {
    return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  const norm = s => String(s ?? '').trim();
  const same = (a, b) => norm(a).toLowerCase() === norm(b).toLowerCase();

  /** Parses "$12.50", "12,50 €", "1,234.56", "£8". */
  function parseAmount(raw) {
    if (raw == null) return 0;
    let s = String(raw).replace(/[^\d.,-]/g, '');
    const lastDot = s.lastIndexOf('.'), lastComma = s.lastIndexOf(',');
    if (lastDot > -1 && lastComma > -1) {
      const dec = lastDot > lastComma ? '.' : ',';
      const thou = dec === '.' ? ',' : '.';
      s = s.split(thou).join('').replace(dec, '.');
    } else if (lastComma > -1) {
      s = /,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
    }
    const n = parseFloat(s);
    return Number.isFinite(n) ? Math.abs(n) : 0;
  }

  function nightKey(ts) {
    const d = new Date(ts - NIGHT_CUTOFF_HOURS * 3600e3);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const keyDate = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
  function nightLabel(key, short) {
    return keyDate(key).toLocaleDateString(undefined, short
      ? { weekday: 'short', month: 'short', day: 'numeric' }
      : { weekday: 'long', month: 'short', day: 'numeric' });
  }
  function timeOf(ts) {
    return new Date(ts).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }
  function ago(ms) {
    const m = Math.round(ms / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.floor(m / 60), r = m % 60;
    return r ? `${h} hr ${r} min ago` : `${h} hr ago`;
  }

  // ---------- bars, friends, remembered prices ----------
  function touchList(list, name) {
    name = norm(name);
    if (!name) return list;
    return [{ name, last: Date.now() }, ...list.filter(x => !same(x.name, name))].slice(0, 40);
  }
  function priceFor(bar, drink) {
    const p = state.prices || {};
    return p[`${norm(bar).toLowerCase()}|${drink}`] ?? p[`|${drink}`] ?? 0;
  }
  function rememberPrice(bar, drink, cost) {
    if (!(cost > 0)) return;
    state.prices[`${norm(bar).toLowerCase()}|${drink}`] = cost;
    state.prices[`|${drink}`] = cost;
  }
  /** Tonight's bar: what you picked, else where your last drink tonight was. */
  function barNow(s) {
    const c = state.currentBar;
    if (c && c.night === nightKey(Date.now())) return c.name;
    return s?.drinks.at(-1)?.merchant || '';
  }
  function setCurrentBar(name) {
    state.currentBar = { night: nightKey(Date.now()), name: norm(name) };
    if (norm(name)) state.bars = touchList(state.bars, name);
  }

  // ---------- night summary ----------
  function summarize(key) {
    const list = state.entries.filter(e => nightKey(e.ts) === key).sort((a, b) => a.ts - b.ts);
    const drinks = list.filter(e => e.type === 'drink');
    const mine = drinks.filter(e => e.forWhom === 'me');
    const myAlcoholic = mine.filter(e => drinkById[e.drink]?.alcoholic !== false);
    const friends = drinks.filter(e => e.forWhom === 'friend');
    const water = list.filter(e => e.type === 'water');
    const sum = arr => arr.reduce((t, e) => t + (e.cost || 0), 0);
    const byDrink = {};
    for (const e of myAlcoholic) byDrink[e.drink] = (byDrink[e.drink] || 0) + 1;
    const fMap = new Map();
    for (const e of friends) {
      const k = norm(e.friend).toLowerCase();
      const f = fMap.get(k) || { name: norm(e.friend), count: 0, cost: 0 };
      f.count++; f.cost += e.cost || 0;
      fMap.set(k, f);
    }
    const bars = [...new Set(drinks.map(e => e.merchant).filter(Boolean))];
    return {
      key, list, drinks, mine, myAlcoholic, friends, water, bars, byDrink,
      friendsBy: [...fMap.values()].sort((a, b) => b.cost - a.cost),
      myCount: myAlcoholic.length,
      spentMine: sum(mine),
      spentFriends: sum(friends),
      spentTotal: sum(drinks),
      first: list[0]?.ts, last: list.at(-1)?.ts,
      firstDrinkTs: myAlcoholic[0]?.ts,
      lastDrinkTs: myAlcoholic.at(-1)?.ts, lastWaterTs: water.at(-1)?.ts,
    };
  }

  function limitStatus(s) {
    const { drinkLimit, spendLimit } = state.settings;
    const dPct = drinkLimit > 0 ? s.myCount / drinkLimit : 0;
    const sPct = spendLimit > 0 ? s.spentTotal / spendLimit : 0;
    const pct = Math.max(dPct, sPct);
    return { dPct, sPct, pct, over: pct >= 1, near: pct >= 0.8 && pct < 1 };
  }

  function needsWater(s) {
    if (!s.lastDrinkTs) return false;
    const since = Math.max(s.lastDrinkTs, s.lastWaterTs || 0);
    const drinksSinceWater = s.myAlcoholic.filter(e => e.ts > (s.lastWaterTs || 0)).length;
    const minutes = (Date.now() - since) / 60000;
    return drinksSinceWater >= 2 || (drinksSinceWater >= 1 && minutes >= state.settings.waterEveryMin);
  }

  // ---------- UI plumbing ----------
  const $app = document.getElementById('app');
  const $overlay = document.getElementById('overlay');
  const $toast = document.getElementById('toast');
  const $sheet = document.getElementById('sheet');
  let currentView = 'home';
  let toastTimer;

  function toast(msg, actions = [], ms) {
    $toast.innerHTML = `<span class="msg">${esc(msg)}</span>` +
      actions.map((a, i) => `<button data-t="${i}">${esc(a.label)}</button>`).join('');
    $toast.hidden = false;
    $toast.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
      $toast.hidden = true; actions[+b.dataset.t].fn();
    });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $toast.hidden = true; }, ms || (actions.length ? 5000 : 2200));
  }

  function openSheet(html, bind) {
    $sheet.innerHTML = `<div class="sheet-backdrop" data-close></div>
      <div class="sheet" role="dialog" aria-modal="true"><div class="grabber"></div>${html}</div>`;
    $sheet.hidden = false;
    $sheet.querySelectorAll('[data-close]').forEach(b => b.onclick = closeSheet);
    bind?.($sheet.querySelector('.sheet'));
  }
  function closeSheet() { $sheet.hidden = true; $sheet.innerHTML = ''; }

  function setNav(view) {
    document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.go === view));
  }

  function applyTheme() {
    const t = state.settings.theme;
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }

  function go(view, params) {
    const url = new URL(location.href);
    url.search = '';
    if (view !== 'home') url.searchParams.set(view, params?.night || '1');
    history.replaceState(null, '', url);
    closeSheet();
    route();
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-go]');
    if (t) { e.preventDefault(); go(t.dataset.go, t.dataset.night ? { night: t.dataset.night } : undefined); }
    const ed = e.target.closest('[data-edit]');
    if (ed) openEditSheet(ed.dataset.edit);
  });

  const statusCls = p => (p >= 1 ? 'bad' : p >= 0.8 ? 'warn' : '');
  const pageHead = (eyebrow, title, sub) => `
    <header class="page">
      ${eyebrow ? `<p class="eyebrow">${eyebrow}</p>` : ''}
      <h1>${title}</h1>
      ${sub ? `<p class="sub">${sub}</p>` : ''}
    </header>`;

  function ringHtml(pct, center, label) {
    const r = 54, c = 2 * Math.PI * r;
    const off = c * (1 - Math.min(1, Math.max(0, pct)));
    return `<div class="ring ${statusCls(pct)}">
      <svg viewBox="0 0 132 132" aria-hidden="true">
        <circle class="track" cx="66" cy="66" r="${r}" fill="none" stroke-width="12"/>
        <circle class="fill" cx="66" cy="66" r="${r}" fill="none" stroke-width="12" stroke-linecap="round"
          stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${(pct > 0 ? off : c).toFixed(1)}"/>
      </svg>
      <div class="ring-center"><div class="big rounded num">${center}</div><div class="lbl">${label}</div></div>
    </div>`;
  }

  const listOptions = (id, list) =>
    `<datalist id="${id}">${list.map(x => `<option value="${esc(x.name)}"></option>`).join('')}</datalist>`;

  // ---------- Tonight ----------
  function viewHome() {
    currentView = 'home';
    setNav('home');
    const now = Date.now();
    const key = nightKey(now);
    const s = summarize(key);
    const L = limitStatus(s);
    const { drinkLimit, spendLimit } = state.settings;
    const bar = barNow(s);
    const water = needsWater(s);
    // drinks/hr is only meaningful once you've been going a while
    const hrsIn = s.firstDrinkTs ? (now - s.firstDrinkTs) / 3.6e6 : 0;
    const pace = s.lastDrinkTs
      ? `🕒 Last drink ${ago(now - s.lastDrinkTs)}${hrsIn >= 0.5 ? ` · ${(s.myCount / hrsIn).toFixed(1)} drinks/hr` : ''}`
      : '';

    $app.innerHTML = `
      ${pageHead(esc(nightLabel(key)), 'Tonight')}
      <button class="bar-chip" id="barChip"><span class="lbl">📍 ${bar ? esc(bar) : 'Where are you?'}</span><span class="chev">▾</span></button>

      ${L.over ? `<div class="banner bad">🛑 You're at your limit for tonight.</div>`
        : L.near ? `<div class="banner warn">⚠️ Getting close to your limit.</div>` : ''}
      ${water ? `<div class="banner water">💧 Time for a glass of water.</div>` : ''}

      <section class="card hero">
        ${ringHtml(L.dPct, s.myCount, drinkLimit > 0 ? `of ${drinkLimit} drinks` : 'drinks')}
        <div class="hero-side">
          <div class="kv">
            <span class="k">Spent</span>
            <span class="v rounded num">${money(s.spentTotal)}</span>
            ${spendLimit > 0 ? `<div class="meter ${statusCls(L.sPct)}"><div style="width:${Math.min(100, L.sPct * 100)}%"></div></div>
              <span class="of">of ${money(spendLimit)}</span>` : ''}
          </div>
          <div class="kv">
            <span class="k">Water</span>
            <span class="v rounded num">💧 ${s.water.length}</span>
          </div>
        </div>
      </section>
      ${pace ? `<p class="pace">${pace}</p>` : ''}

      <h2>Quick add <span class="hint">1 tap = 1 drink for you</span></h2>
      <div class="drink-grid quick">
        ${DRINKS.map(d => {
          const p = priceFor(bar, d.id);
          return `<button data-quick="${d.id}"><span class="emo">${d.emo}</span><span class="nm">${esc(d.name)}</span>
            <span class="price">${p ? money(p) : 'no price yet'}</span></button>`;
        }).join('')}
      </div>

      <div class="actions">
        <button class="btn water" id="addWater">💧 Water</button>
        <button class="btn" id="addRound">👥 Round</button>
      </div>

      ${s.list.length ? `<h2>Tonight's log <span class="hint">tap to edit</span></h2><div class="card">${timelineHtml(s.list)}</div>` : `
        <div class="card empty">
          <div class="emo">🍸</div>
          <p>Nothing yet tonight. Set your bar, then tap a drink when you order.</p>
        </div>`}
    `;

    $app.querySelectorAll('[data-quick]').forEach(b => b.onclick = () => quickAdd(b.dataset.quick, bar));
    document.getElementById('barChip').onclick = openBarSheet;
    document.getElementById('addWater').onclick = () => {
      const e = { id: uid(), ts: Date.now(), type: 'water' };
      state.entries.push(e);
      save(); viewHome();
      toast('💧 Nice. Water logged.', [{ label: 'Undo', fn: () => removeEntry(e.id) }]);
    };
    document.getElementById('addRound').onclick = () => viewLog({ merchant: bar, amount: 0, manual: true });

    const sig = `${key}|${s.drinks.length}`;
    if (L.over && state.limitDismissed !== sig) showLimitOverlay(s, sig);
  }

  function quickAdd(drinkId, bar) {
    const cost = priceFor(bar, drinkId);
    const e = { id: uid(), ts: Date.now(), type: 'drink', drink: drinkId, forWhom: 'me', cost, merchant: bar || '' };
    state.entries.push(e);
    if (bar) state.bars = touchList(state.bars, bar);
    save();
    viewHome();
    const d = drinkById[drinkId];
    toast(`${d.emo} ${d.name}${cost ? ' · ' + money(cost) : ''}`, [
      { label: 'Undo', fn: () => removeEntry(e.id) },
      { label: cost ? 'Edit' : 'Add price', fn: () => openEditSheet(e.id, !cost) },
    ]);
  }

  function removeEntry(id) {
    state.entries = state.entries.filter(x => x.id !== id);
    save(); route();
    toast('Removed');
  }

  function openBarSheet() {
    const cur = barNow(summarize(nightKey(Date.now())));
    openSheet(`
      <h3>Where are you?</h3>
      <form class="inline-form" id="barForm">
        <input id="barNew" placeholder="Bar name" autocomplete="off" enterkeyhint="done">
        <button class="btn primary" type="submit">Set</button>
      </form>
      ${state.bars.length ? `<h2>Your bars</h2><div class="list">
        ${state.bars.slice(0, 15).map(b => `<button class="list-item ${same(b.name, cur) ? 'on' : ''}" data-bar="${esc(b.name)}">
          <span>📍 ${esc(b.name)}</span><span class="muted small">${nightLabel(nightKey(b.last), true)}</span></button>`).join('')}
      </div>` : `<p class="muted small" style="margin-top:12px">Bars you add are remembered, along with what you paid there.</p>`}
      ${cur ? `<button class="btn ghost" id="barClear">Not at a bar</button>` : ''}
    `, el => {
      const pick = name => { setCurrentBar(name); save(); closeSheet(); viewHome(); };
      el.querySelector('#barForm').onsubmit = ev => {
        ev.preventDefault();
        const v = el.querySelector('#barNew').value;
        if (norm(v)) pick(v);
      };
      el.querySelectorAll('[data-bar]').forEach(b => b.onclick = () => pick(b.dataset.bar));
      const c = el.querySelector('#barClear');
      if (c) c.onclick = () => pick('');
    });
  }

  function timelineHtml(list) {
    return `<ul class="timeline">${list.map(e => {
      if (e.type === 'water') {
        return `<li data-edit="${e.id}" role="button" tabindex="0"><span class="ico water">💧</span>
          <span class="what"><span class="name">Water</span><span class="meta">${timeOf(e.ts)}</span></span>
          <span class="chev">›</span></li>`;
      }
      const d = drinkById[e.drink] || drinkById.other;
      return `<li data-edit="${e.id}" role="button" tabindex="0"><span class="ico">${d.emo}</span>
        <span class="what"><span class="name">${esc(d.name)}</span>${e.forWhom === 'friend' ? `<span class="tag">${esc(norm(e.friend) || 'Friend')}</span>` : ''}
          <span class="meta">${timeOf(e.ts)}${e.merchant ? ' · ' + esc(e.merchant) : ''}</span></span>
        <span class="amt num">${e.cost ? money(e.cost) : '<span class="muted small">no price</span>'}</span>
        <span class="chev">›</span></li>`;
    }).join('')}</ul>`;
  }

  // ---------- edit an entry ----------
  function openEditSheet(id, focusPrice) {
    const e = state.entries.find(x => x.id === id);
    if (!e) return;
    $toast.hidden = true;
    if (e.type === 'water') {
      openSheet(`<h3>💧 Water · ${timeOf(e.ts)}</h3>
        <button class="btn danger" id="eDel">Delete</button>
        <button class="btn ghost" data-close>Cancel</button>`, el => {
        el.querySelector('#eDel').onclick = () => { closeSheet(); removeEntry(id); };
      });
      return;
    }
    let drink = e.drink, who = e.forWhom;
    openSheet(`
      <h3>Edit drink</h3>
      <p class="muted small" style="margin-top:-6px">${timeOf(e.ts)}</p>
      <div class="drink-grid mini">
        ${DRINKS.map(d => `<button data-d="${d.id}" class="${d.id === drink ? 'picked' : ''}"><span class="emo">${d.emo}</span>${esc(d.name)}</button>`).join('')}
      </div>
      <div class="field"><span>Who's it for?</span>
        <div class="seg full accent" role="group">
          <button data-w="me" class="${who === 'me' ? 'on' : ''}">Me</button>
          <button data-w="friend" class="${who === 'friend' ? 'on' : ''}">Friend</button>
        </div>
      </div>
      <label class="field" id="friendField" ${who === 'me' ? 'hidden' : ''}><span>Friend's name (optional)</span>
        <input id="eFriend" list="friendList" autocomplete="off" value="${esc(e.friend || '')}" placeholder="e.g. Sam"></label>
      <label class="field"><span>Price</span>
        <input id="ePrice" inputmode="decimal" value="${e.cost ? e.cost.toFixed(2) : ''}" placeholder="0.00"></label>
      <label class="field"><span>Bar</span>
        <input id="eBar" list="barList" autocomplete="off" value="${esc(e.merchant || '')}" placeholder="Bar name"></label>
      ${listOptions('friendList', state.friends)}${listOptions('barList', state.bars)}
      <button class="btn primary" id="eSave">Save</button>
      <button class="btn danger-ghost" id="eDel">Delete this drink</button>
    `, el => {
      el.querySelectorAll('[data-d]').forEach(b => b.onclick = () => {
        drink = b.dataset.d;
        el.querySelectorAll('[data-d]').forEach(x => x.classList.toggle('picked', x === b));
      });
      el.querySelectorAll('[data-w]').forEach(b => b.onclick = () => {
        who = b.dataset.w;
        el.querySelectorAll('[data-w]').forEach(x => x.classList.toggle('on', x === b));
        el.querySelector('#friendField').hidden = who === 'me';
      });
      el.querySelector('#eDel').onclick = () => { closeSheet(); removeEntry(id); };
      el.querySelector('#eSave').onclick = () => {
        const cost = parseAmount(el.querySelector('#ePrice').value);
        const bar = norm(el.querySelector('#eBar').value);
        const friend = who === 'friend' ? norm(el.querySelector('#eFriend').value) : '';
        Object.assign(e, { drink, forWhom: who, cost, merchant: bar, friend });
        rememberPrice(bar, drink, cost);
        if (bar) state.bars = touchList(state.bars, bar);
        if (friend) state.friends = touchList(state.friends, friend);
        save(); closeSheet(); route();
        toast('Saved ✓');
      };
      if (focusPrice) el.querySelector('#ePrice').focus();
    });
  }

  // ---------- log a round ----------
  function viewLog({ merchant, amount, manual }) {
    currentView = 'log';
    setNav(manual ? 'home' : '');
    const tapKey = `${merchant}|${amount}`;
    const dupe = !manual && state.recentTaps.find(t => t.key === tapKey && Date.now() - t.ts < 3 * 60e3);
    const items = []; // { drink, forWhom, friend }
    let total = amount;
    let totalEdited = !manual; // card taps carry a real total; manual rounds add up remembered prices

    function autoTotal() {
      if (!totalEdited) total = items.reduce((t, it) => t + priceFor(merchant, it.drink), 0);
    }

    function render() {
      autoTotal();
      const each = items.length ? total / items.length : 0;
      const counts = {};
      for (const it of items) counts[it.drink] = (counts[it.drink] || 0) + 1;

      $app.innerHTML = `
        ${pageHead(manual ? 'Drinks for you and friends' : 'New tap', manual ? 'Log a round' : 'What did you get?')}

        ${manual ? `
          <div class="card">
            <label class="field"><span>Where?</span><input id="mMerchant" list="barList" autocomplete="off" placeholder="Bar name (optional)" value="${esc(merchant)}"></label>
            <label class="field"><span>Total for the round</span><input id="mAmount" inputmode="decimal" placeholder="0.00" value="${total ? total.toFixed(2) : ''}"></label>
            ${listOptions('barList', state.bars)}
          </div>` : `
          <div class="card tap-summary">
            <span class="where">📍 ${esc(merchant || 'Card tap')}</span>
            <span class="amt rounded num">${money(amount)}</span>
          </div>`}
        ${dupe ? `<div class="banner warn">You already logged this tap. Only save again if it was a new round.</div>` : ''}

        <h2>Tap each drink in the round</h2>
        <div class="drink-grid">
          ${DRINKS.map(d => `<button data-drink="${d.id}" class="${counts[d.id] ? 'picked' : ''}">
            ${counts[d.id] ? `<span class="badge">${counts[d.id] > 1 ? '×' + counts[d.id] : '✓'}</span>` : ''}
            <span class="emo">${d.emo}</span>${esc(d.name)}</button>`).join('')}
        </div>

        ${items.length ? `
          <h2>Who's it for?</h2>
          <div class="card"><ul class="items">
            ${items.map((it, i) => {
              const d = drinkById[it.drink];
              return `<li>
                <span class="name">${d.emo} ${esc(d.name)}${total ? `<span class="cost num">${money(each)}</span>` : ''}
                  ${it.forWhom === 'friend' ? `<select class="friend-select" data-fr="${i}" aria-label="Which friend">
                    <option value="">Which friend?</option>
                    ${[...new Set([...(it.friend ? [it.friend] : []), ...state.friends.map(f => f.name)])]
                      .map(n => `<option ${same(n, it.friend) ? 'selected' : ''}>${esc(n)}</option>`).join('')}
                    <option value="__new">＋ New name…</option>
                  </select>` : ''}
                </span>
                <div class="seg accent" role="group" aria-label="Who is it for">
                  <button data-who="me" data-i="${i}" class="${it.forWhom === 'me' ? 'on' : ''}">Me</button>
                  <button data-who="friend" data-i="${i}" class="${it.forWhom === 'friend' ? 'on' : ''}">Friend</button>
                </div>
                <button class="x" data-rm="${i}" aria-label="Remove">×</button>
              </li>`;
            }).join('')}
          </ul></div>` : ''}

        <div class="sticky-bar">
          <button class="btn primary" id="saveRound" ${items.length ? '' : 'disabled'}>
            ${items.length ? `Save ${items.length} drink${items.length > 1 ? 's' : ''}${total ? ' · ' + money(total) : ''}` : 'Pick drinks above'}
          </button>
          ${manual
            ? `<button class="btn ghost" data-go="home">Cancel</button>`
            : `<button class="btn ghost" id="notDrinks">Not drinks — ignore this tap</button>`}
        </div>
      `;

      $app.querySelectorAll('[data-drink]').forEach(b => b.onclick = () => {
        syncManual();
        // first drink defaults to me; later ones in the same round default to a friend
        items.push({ drink: b.dataset.drink, forWhom: items.length === 0 ? 'me' : 'friend', friend: '' });
        render();
      });
      $app.querySelectorAll('[data-who]').forEach(b => b.onclick = () => {
        syncManual(); items[+b.dataset.i].forWhom = b.dataset.who; render();
      });
      $app.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
        syncManual(); items.splice(+b.dataset.rm, 1); render();
      });
      $app.querySelectorAll('[data-fr]').forEach(sel => sel.onchange = () => {
        syncManual();
        const it = items[+sel.dataset.fr];
        if (sel.value === '__new') {
          const n = norm(prompt("Friend's name"));
          if (n) it.friend = n;
        } else it.friend = sel.value;
        render();
      });
      if (manual) {
        document.getElementById('mAmount').oninput = e => {
          totalEdited = norm(e.target.value) !== '';
          total = parseAmount(e.target.value);
          const btn = document.getElementById('saveRound');
          if (items.length) btn.textContent = `Save ${items.length} drink${items.length > 1 ? 's' : ''}${total ? ' · ' + money(total) : ''}`;
        };
        document.getElementById('mMerchant').onchange = e => { merchant = norm(e.target.value); render(); };
      }
      document.getElementById('saveRound').onclick = saveRound;
      const nd = document.getElementById('notDrinks');
      if (nd) nd.onclick = () => go('home');
    }

    function syncManual() {
      if (!manual) return;
      merchant = norm(document.getElementById('mMerchant').value);
      if (totalEdited) total = parseAmount(document.getElementById('mAmount').value);
    }

    function saveRound() {
      syncManual();
      autoTotal();
      const ts = Date.now();
      const each = items.length ? total / items.length : 0;
      for (const it of items) {
        state.entries.push({ id: uid(), ts, type: 'drink', drink: it.drink, forWhom: it.forWhom,
          friend: it.forWhom === 'friend' ? norm(it.friend) : '', cost: each, merchant: merchant || '' });
        if (it.forWhom === 'friend' && norm(it.friend)) state.friends = touchList(state.friends, it.friend);
      }
      // learn the price when every drink in the round is the same kind
      if (totalEdited && items.every(it => it.drink === items[0].drink)) rememberPrice(merchant, items[0].drink, each);
      if (merchant) setCurrentBar(merchant);
      if (!manual) state.recentTaps = [...state.recentTaps.filter(t => Date.now() - t.ts < 3600e3), { key: tapKey, ts }];
      save();
      const mine = items.filter(i => i.forWhom === 'me' && drinkById[i.drink].alcoholic !== false).length;
      go('home');
      toast(mine ? '🍻 Logged. Remember some water!' : '🍻 Round logged.');
    }

    render();
  }

  // ---------- limit ----------
  function showLimitOverlay(s, sig) {
    const dismiss = () => { state.limitDismissed = sig; save(); $overlay.hidden = true; };
    const { bankUrl, drinkLimit, spendLimit } = state.settings;
    const reason = s.myCount >= drinkLimit && drinkLimit > 0
      ? `${s.myCount} drinks tonight. Your limit is ${drinkLimit}.`
      : `${money(s.spentTotal)} spent tonight. Your limit is ${money(spendLimit)}.`;
    $overlay.innerHTML = `<div class="inner">
      <div class="big">🛑</div>
      <h1>That's your limit</h1>
      <p class="muted">${esc(reason)}</p>
      <p class="muted small" style="margin:14px 0 24px">Past-you asked present-you to stop here. Lock your card so future-you doesn't have to argue about it.</p>
      ${bankUrl
        ? `<a class="btn danger" href="${esc(bankUrl)}">🔒 Open my bank to lock my card</a>`
        : `<button class="btn danger" data-go="settings">🔒 Set up the "lock card" button</button>`}
      <button class="btn water" id="ovWater">💧 Get a water</button>
      <button class="btn ghost" id="ovDismiss">Dismiss for now</button>
    </div>`;
    $overlay.hidden = false;
    $overlay.querySelector('#ovDismiss').onclick = dismiss;
    $overlay.querySelector('#ovWater').onclick = () => {
      state.entries.push({ id: uid(), ts: Date.now(), type: 'water' });
      dismiss(); route(); toast('💧 Water logged.');
    };
    const sg = $overlay.querySelector('[data-go]');
    if (sg) sg.addEventListener('click', dismiss);
  }

  // ---------- Recap ----------
  function viewRecap(requestedKey) {
    currentView = 'recap';
    setNav('recap');
    const nights = [...new Set(state.entries.map(e => nightKey(e.ts)))].sort().reverse();
    if (!nights.length) {
      $app.innerHTML = `${pageHead('', 'Recap')}
        <div class="card empty"><div class="emo">🌙</div><p>No nights logged yet. Your morning-after summary will show up here.</p></div>`;
      return;
    }
    const key = nights.includes(requestedKey) ? requestedKey : nights[0];
    const s = summarize(key);
    const isTonight = key === nightKey(Date.now()) && new Date().getHours() >= NIGHT_CUTOFF_HOURS;
    const hrs = s.first && s.last ? Math.max(0, (s.last - s.first) / 3600e3) : 0;
    const waterRatio = s.myCount ? s.water.length / s.myCount : 0;
    const L = limitStatus(s);

    const [vCls, verdict] = (() => {
      if (!s.myCount) return ['water', '🌙 A dry night. Your liver says thanks.'];
      if (L.over) return ['warn', '😬 You hit your limit. Easy day today — water, food, rest.'];
      if (waterRatio >= 0.5) return ['water', '👏 Nicely paced — you kept up with water.'];
      return ['water', '💧 Not much water last night. Hydrate this morning.'];
    })();

    const chips = Object.entries(s.byDrink)
      .sort((a, b) => b[1] - a[1])
      .map(([id, n]) => `<span class="chip">${drinkById[id]?.emo || ''} ${n} ${esc(drinkById[id]?.name || id)}</span>`)
      .join('');

    $app.innerHTML = `
      ${pageHead(esc(nightLabel(key)), isTonight ? 'Tonight so far' : 'Good morning ☀️', s.bars.length ? '📍 ' + s.bars.map(esc).join(', ') : '')}

      <div class="banner ${vCls} verdict">${verdict}</div>

      <div class="stats">
        <div class="stat"><div class="num rounded">${s.myCount}</div><div class="lbl">my drinks</div></div>
        <div class="stat"><div class="num rounded">${money(s.spentTotal)}</div><div class="lbl">spent</div></div>
        <div class="stat"><div class="num rounded">${s.water.length}</div><div class="lbl">waters</div></div>
      </div>

      <div class="card">
        ${chips ? `<div class="breakdown">${chips}</div>` : '<p class="muted">No alcoholic drinks for you.</p>'}
        <p class="muted small">
          ${money(s.spentMine)} on your drinks · ${money(s.spentFriends)} on friends
          ${hrs >= 0.25 ? ` · out for ${hrs < 1 ? Math.round(hrs * 60) + ' min' : hrs.toFixed(1) + ' hrs'}` : ''}
        </p>
      </div>

      ${s.friendsBy.length ? `<h2>Rounds for friends</h2>
        <div class="card"><ul class="items">
          ${s.friendsBy.map(f => `<li>
            <span class="name">👤 ${esc(f.name || 'Unnamed friend')}<span class="cost">${f.count} drink${f.count > 1 ? 's' : ''}</span></span>
            <span class="amt num">${money(f.cost)}</span></li>`).join('')}
        </ul></div>` : ''}

      <h2>Timeline <span class="hint">tap to edit</span></h2>
      <div class="card">${timelineHtml(s.list)}</div>

      ${nights.length > 1 ? `<h2>Past nights</h2><div class="history">
        ${nights.slice(0, 20).map(k => {
          const ns = summarize(k);
          return `<button data-go="recap" data-night="${k}" class="${k === key ? 'on' : ''}">
            <span>${esc(nightLabel(k))}</span>
            <span class="muted num">${ns.myCount} 🍺 · ${money(ns.spentTotal)}</span></button>`;
        }).join('')}</div>` : ''}
    `;
  }

  // ---------- Trends ----------
  let trendMetric = 'drinks';
  function weekStart(key) {
    const dt = keyDate(key);
    dt.setDate(dt.getDate() - ((dt.getDay() + 6) % 7)); // Monday
    return dt;
  }

  function barChart(weeks, metric) {
    const vals = weeks.map(w => (metric === 'drinks' ? w.drinks : w.spend));
    const max = Math.max(1, ...vals);
    const W = 320, H = 170, padT = 18, padB = 22, gap = 8, n = vals.length;
    const bw = (W - gap * (n - 1)) / n;
    const bars = vals.map((v, i) => {
      const h = Math.max(v > 0 ? 3 : 0, (v / max) * (H - padT - padB));
      const x = i * (bw + gap), y = H - padB - h;
      const label = weeks[i].start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const val = metric === 'drinks' ? String(v) : money(v, true);
      return `<rect class="bar ${i === n - 1 ? 'cur' : ''}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" rx="5"/>
        ${v > 0 ? `<text class="val" x="${(x + bw / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle">${esc(val)}</text>` : ''}
        <text x="${(x + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(label)}</text>`;
    }).join('');
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${metric === 'drinks' ? 'Drinks' : 'Spend'} per week, last 8 weeks">${bars}</svg>`;
  }

  function viewTrends() {
    currentView = 'trends';
    setNav('trends');
    const nights = [...new Set(state.entries.map(e => nightKey(e.ts)))].sort()
      .map(summarize).filter(s => s.drinks.length);
    if (!nights.length) {
      $app.innerHTML = `${pageHead('', 'Trends')}
        <div class="card empty"><div class="emo">📈</div><p>Log a few nights out and your weekly trends will show up here.</p></div>`;
      return;
    }

    const thisWeek = weekStart(nightKey(Date.now()));
    const weeks = [];
    for (let i = 7; i >= 0; i--) {
      const w = new Date(thisWeek); w.setDate(w.getDate() - 7 * i);
      weeks.push({ start: w, drinks: 0, spend: 0, nights: 0 });
    }
    for (const s of nights) {
      const w = weeks.find(x => x.start.getTime() === weekStart(s.key).getTime());
      if (w) { w.drinks += s.myCount; w.spend += s.spentTotal; w.nights++; }
    }

    const month = nightKey(Date.now()).slice(0, 7);
    const inMonth = nights.filter(s => s.key.startsWith(month));
    const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
    const avgDrinks = sum(nights, s => s.myCount) / nights.length;
    const avgSpend = sum(nights, s => s.spentTotal) / nights.length;

    const drinkCounts = {}, barCounts = {};
    for (const s of nights) {
      for (const [id, n] of Object.entries(s.byDrink)) drinkCounts[id] = (drinkCounts[id] || 0) + n;
      for (const e of s.drinks) if (e.merchant) barCounts[e.merchant] = (barCounts[e.merchant] || 0) + 1;
    }
    const top = obj => Object.entries(obj).sort((a, b) => b[1] - a[1])[0];
    const topDrink = top(drinkCounts), topBar = top(barCounts);
    const priciest = nights.reduce((a, b) => (b.spentTotal > a.spentTotal ? b : a));
    const weekAvg = sum(weeks, w => (trendMetric === 'drinks' ? w.drinks : w.spend)) / weeks.length;

    $app.innerHTML = `
      ${pageHead('', 'Trends')}

      <div class="card chart">
        <div class="chart-head">
          <div><span class="k muted small">Weekly average</span><div class="v rounded num">${trendMetric === 'drinks' ? weekAvg.toFixed(1) + ' drinks' : money(weekAvg, true)}</div></div>
          <div class="seg" role="group" aria-label="Metric">
            <button data-metric="drinks" class="${trendMetric === 'drinks' ? 'on' : ''}">Drinks</button>
            <button data-metric="spend" class="${trendMetric === 'spend' ? 'on' : ''}">Spend</button>
          </div>
        </div>
        ${barChart(weeks, trendMetric)}
      </div>

      <h2>This month</h2>
      <div class="stats">
        <div class="stat"><div class="num rounded">${inMonth.length}</div><div class="lbl">nights out</div></div>
        <div class="stat"><div class="num rounded">${sum(inMonth, s => s.myCount)}</div><div class="lbl">my drinks</div></div>
        <div class="stat"><div class="num rounded">${money(sum(inMonth, s => s.spentTotal), true)}</div><div class="lbl">spent</div></div>
      </div>

      <h2>Per night out</h2>
      <div class="card"><ul class="items">
        <li><span class="name">Average drinks</span><span class="amt num">${avgDrinks.toFixed(1)}</span></li>
        <li><span class="name">Average spend</span><span class="amt num">${money(avgSpend)}</span></li>
        ${topDrink ? `<li><span class="name">Go-to drink</span><span class="amt">${drinkById[topDrink[0]]?.emo || ''} ${esc(drinkById[topDrink[0]]?.name || topDrink[0])}</span></li>` : ''}
        ${topBar ? `<li><span class="name">Most-visited bar</span><span class="amt">${esc(topBar[0])}</span></li>` : ''}
        <li data-go="recap" data-night="${priciest.key}" role="button" tabindex="0"><span class="name">Priciest night<span class="cost">${esc(nightLabel(priciest.key))}</span></span>
          <span class="amt num">${money(priciest.spentTotal)}</span><span class="chev">›</span></li>
      </ul></div>
      <p class="muted small" style="text-align:center">${nights.length} night${nights.length > 1 ? 's' : ''} logged in total</p>
    `;
    $app.querySelectorAll('[data-metric]').forEach(b => b.onclick = () => { trendMetric = b.dataset.metric; viewTrends(); });
  }

  // ---------- Settings ----------
  const isStandalone = () => window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;

  function viewSettings() {
    currentView = 'settings';
    setNav('settings');
    const st = state.settings;
    const base = location.origin + location.pathname;
    const currencies = ['USD', 'GBP', 'EUR', 'CAD', 'AUD', 'NZD', 'INR', 'SGD', 'AED', 'CHF', 'JPY'];
    if (!currencies.includes(st.currency)) currencies.unshift(st.currency);
    const theme = st.theme || 'auto';

    $app.innerHTML = `
      ${pageHead('', 'Settings')}

      <h2>Home Screen app</h2>
      <div class="card small">
        ${isStandalone() ? `
          <p>✅ Bar Tab is installed on your Home Screen.</p>
          <p class="muted">Logged nights in Safari before installing? In Safari, open Bar Tab → Settings → <strong>Export backup</strong> → Save to Files. Then come back here and tap <strong>Import backup</strong>.</p>
        ` : `
          <ol class="steps">
            <li>Tap <strong>Share</strong> <span aria-hidden="true">(□↑)</span> in Safari's toolbar.</li>
            <li>Tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
            <li>Open Bar Tab from your Home Screen. It runs full screen and works offline.</li>
          </ol>
          <p class="muted">The Home Screen app keeps its own data. ${state.entries.length ? `To bring your ${state.entries.length} entries across, tap <strong>Export backup</strong> below first, save it to Files, then <strong>Import</strong> it in the new app.` : ''}</p>
        `}
      </div>

      <h2>Appearance</h2>
      <div class="card">
        <div class="seg full" role="group" aria-label="Theme">
          ${[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, l]) =>
            `<button data-theme-opt="${v}" class="${theme === v ? 'on' : ''}">${l}</button>`).join('')}
        </div>
        <p class="muted small" style="margin-top:10px">Auto follows your iPhone's light/dark setting.</p>
      </div>

      <h2>Limits</h2>
      <div class="card">
        <label class="field"><span>Drink limit per night (your drinks only)</span>
          <input id="sDrinks" type="number" min="0" inputmode="numeric" value="${st.drinkLimit}"></label>
        <label class="field"><span>Spending limit per night (incl. rounds for friends)</span>
          <input id="sSpend" type="number" min="0" inputmode="decimal" value="${st.spendLimit}"></label>
        <label class="field"><span>Water nudge after (minutes)</span>
          <input id="sWater" type="number" min="5" inputmode="numeric" value="${st.waterEveryMin}"></label>
        <label class="field"><span>Currency</span>
          <select id="sCur">${currencies.map(c => `<option ${c === st.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
        <label class="field"><span>"Lock my card" link: your bank's app or card-controls page</span>
          <input id="sBank" type="url" placeholder="https://…" value="${esc(st.bankUrl)}"></label>
        <button class="btn primary" id="saveSettings">Save</button>
      </div>

      <h2>Demo</h2>
      <div class="card small">
        ${demoCount() ? `
          <p>🎬 <strong>${demoCount()} demo entries</strong> loaded. Tonight is left empty so you can log live.</p>
          <button class="btn" id="clearDemo">Clear demo data</button>` : `
          <p class="muted">Fill Recap and Trends with ~6 weeks of sample nights out, for showing the app to someone. Your own entries aren't touched, and you can clear the samples later.</p>
          <button class="btn" id="loadDemo">🎬 Load demo data</button>`}
      </div>

      <h2>Backup</h2>
      <div class="card small">
        <p class="muted">Everything is stored only on this phone. Export a backup now and then, and before deleting the app.</p>
        <div class="row">
          <button class="btn" id="exportData">⬆️ Export backup</button>
          <button class="btn" id="importData">⬇️ Import backup</button>
        </div>
        <input type="file" id="importFile" accept="application/json,.json" hidden>
        <button class="btn danger-ghost" id="wipeData">Erase all data</button>
      </div>

      <details class="card small">
        <summary>Optional: card-tap Shortcut</summary>
        <p class="muted">Only works if you use Bar Tab in Safari, not from the Home Screen, because Shortcuts opens links in Safari.</p>
        <p>In the Shortcuts app: Automation → + → <strong>Wallet</strong> → pick your cards → Run Immediately. Add <strong>URL Encode</strong> (Merchant), <strong>URL Encode</strong> (Amount), then <strong>Open URLs</strong> with:</p>
        <p><code>${esc(base)}?log=1&amount=</code><em>[Amount]</em><code>&merchant=</code><em>[Merchant]</em></p>
        <a class="btn" href="${esc(base)}?log=1&merchant=Test%20Bar&amount=%2414.00">Try a test tap</a>
      </details>
    `;

    $app.querySelectorAll('[data-theme-opt]').forEach(b => b.onclick = () => {
      state.settings = { ...state.settings, theme: b.dataset.themeOpt };
      save(); applyTheme(); viewSettings();
    });
    document.getElementById('saveSettings').onclick = () => {
      const num = (id, d) => { const n = parseFloat(document.getElementById(id).value); return Number.isFinite(n) && n >= 0 ? n : d; };
      state.settings = {
        ...state.settings,
        drinkLimit: num('sDrinks', st.drinkLimit),
        spendLimit: num('sSpend', st.spendLimit),
        waterEveryMin: Math.max(5, num('sWater', st.waterEveryMin)),
        currency: document.getElementById('sCur').value,
        bankUrl: document.getElementById('sBank').value.trim(),
      };
      save(); toast('Saved ✓'); viewSettings();
    };
    document.getElementById('loadDemo')?.addEventListener('click', () => { loadDemo(); viewSettings(); });
    document.getElementById('clearDemo')?.addEventListener('click', () => {
      if (confirm('Remove all demo entries? Your own entries stay.')) { clearDemo(); viewSettings(); }
    });
    document.getElementById('exportData').onclick = exportBackup;
    const fileInput = document.getElementById('importFile');
    document.getElementById('importData').onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      const f = fileInput.files[0];
      fileInput.value = '';
      if (f) importBackup(await f.text());
    };
    document.getElementById('wipeData').onclick = () => {
      if (!confirm('Erase every night you have logged? This cannot be undone. Export a backup first if you might want it.')) return;
      state = { ...EMPTY(), settings: state.settings };
      save(); toast('Erased'); viewSettings();
    };
  }

  async function exportBackup() {
    const text = JSON.stringify({ app: 'bar-tab', exportedAt: new Date().toISOString(), ...state,
      entries: state.entries.filter(e => !e.demo), demoAdded: undefined }, null, 2);
    const name = `bar-tab-backup-${nightKey(Date.now() + NIGHT_CUTOFF_HOURS * 3600e3)}.json`;
    const file = new File([text], name, { type: 'application/json' });
    try {
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: 'Bar Tab backup' }); return; }
    } catch (e) { if (e.name === 'AbortError') return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast('Backup saved');
  }

  function importBackup(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!data || !Array.isArray(data.entries)) { toast("⚠️ That file isn't a Bar Tab backup"); return; }
    const have = new Set(state.entries.map(e => e.id));
    const fresh = data.entries.filter(e => e && typeof e.id === 'string' && typeof e.ts === 'number'
      && (e.type === 'water' || (e.type === 'drink' && drinkById[e.drink])) && !have.has(e.id));
    if (!fresh.length) { toast('Nothing new in that backup'); return; }
    if (!confirm(`Add ${fresh.length} entr${fresh.length === 1 ? 'y' : 'ies'} from this backup? Nothing already here is changed.`)) return;
    const wasEmpty = state.entries.length === 0;
    state.entries.push(...fresh);
    state.prices = { ...(data.prices || {}), ...state.prices };
    for (const b of data.bars || []) if (b?.name && !state.bars.some(x => same(x.name, b.name))) state.bars.push(b);
    for (const f of data.friends || []) if (f?.name && !state.friends.some(x => same(x.name, f.name))) state.friends.push(f);
    if (wasEmpty && data.settings) state.settings = { ...state.settings, ...data.settings };
    save(); applyTheme();
    toast(`✓ Imported ${fresh.length} entr${fresh.length === 1 ? 'y' : 'ies'}`);
    viewSettings();
  }

  // ---------- demo data (for showing the app off) ----------
  const DEMO_BARS = ['The Crown', 'Hops & Co', 'Velvet Room', 'The Anchor'];
  const DEMO_FRIENDS = ['Sam', 'Priya', 'Jordan', 'Alex'];
  const DEMO_PRICES = { beer: 8, wine: 10, cocktail: 14, shot: 6, mixer: 9, cider: 7, bubbly: 12, soft: 4 };
  const demoCount = () => state.entries.filter(e => e.demo).length;

  function loadDemo() {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const pick = arr => arr[Math.floor(rnd() * arr.length)];
    const mineMix = ['beer', 'beer', 'beer', 'wine', 'cocktail', 'cocktail', 'shot', 'mixer', 'cider', 'soft'];
    const today = keyDate(nightKey(Date.now()));
    const added = [];
    for (let d = 1; d <= 42; d++) {
      const day = new Date(today); day.setDate(day.getDate() - d);
      const dow = day.getDay(); // 5 Fri, 6 Sat, 4 Thu
      const chance = dow === 5 || dow === 6 ? 0.75 : dow === 4 ? 0.3 : 0.07;
      if (d !== 1 && rnd() > chance) continue; // always include last night so Recap has a "good morning"
      const bar = pick(DEMO_BARS);
      let t = new Date(day); t.setHours(19 + Math.floor(rnd() * 3), Math.floor(rnd() * 60), 0, 0);
      let ts = t.getTime();
      const step = () => { ts += (22 + rnd() * 30) * 60e3; return ts; };
      const price = id => DEMO_PRICES[id] + (bar === 'Velvet Room' ? 3 : 0) + (rnd() < 0.3 ? 1 : 0);
      const mine = 2 + Math.floor(rnd() * 4) + (rnd() < 0.2 ? 2 : 0);
      for (let i = 0; i < mine; i++) {
        const drink = pick(mineMix);
        added.push({ id: `demo-${d}-${i}`, demo: true, ts: step(), type: 'drink', drink, forWhom: 'me', cost: price(drink), merchant: bar });
        if (i % 2 === 1 && rnd() < 0.7) added.push({ id: `demo-${d}-w${i}`, demo: true, ts: ts + 5 * 60e3, type: 'water' });
        if (rnd() < 0.3) {
          const drink2 = pick(mineMix.slice(0, 7));
          added.push({ id: `demo-${d}-f${i}`, demo: true, ts, type: 'drink', drink: drink2, forWhom: 'friend', friend: pick(DEMO_FRIENDS), cost: price(drink2), merchant: bar });
        }
      }
    }
    const have = new Set(state.entries.map(e => e.id));
    state.entries.push(...added.filter(e => !have.has(e.id)));
    state.demoAdded = {
      bars: DEMO_BARS.filter(b => !state.bars.some(x => same(x.name, b))),
      friends: DEMO_FRIENDS.filter(f => !state.friends.some(x => same(x.name, f))),
    };
    for (const b of [...DEMO_BARS].reverse()) if (state.demoAdded.bars.includes(b)) state.bars.push({ name: b, last: Date.now() - 864e5 });
    for (const f of DEMO_FRIENDS) if (state.demoAdded.friends.includes(f)) state.friends.push({ name: f, last: Date.now() - 864e5 });
    save();
    toast(`✓ Loaded ${added.length} demo entries`);
  }

  function clearDemo() {
    state.entries = state.entries.filter(e => !e.demo);
    const used = (field, name) => state.entries.some(e => same(e[field], name));
    const add = state.demoAdded || { bars: [], friends: [] };
    state.bars = state.bars.filter(b => !(add.bars.includes(b.name) && !used('merchant', b.name)));
    state.friends = state.friends.filter(f => !(add.friends.includes(f.name) && !used('friend', f.name)));
    delete state.demoAdded;
    save();
    toast('Demo data cleared');
  }

  // ---------- router ----------
  function route() {
    $overlay.hidden = true;
    const q = new URLSearchParams(location.search);
    if (q.has('log')) {
      viewLog({ merchant: norm(q.get('merchant')), amount: parseAmount(q.get('amount')), manual: false });
    } else if (q.has('recap')) {
      viewRecap(q.get('recap'));
    } else if (q.has('trends')) {
      viewTrends();
    } else if (q.has('settings')) {
      viewSettings();
    } else {
      viewHome();
    }
  }

  // keep "last drink X min ago" and the water nudge fresh
  const refreshHome = () => {
    if (currentView === 'home' && $sheet.hidden && $overlay.hidden && !document.hidden) viewHome();
  };
  setInterval(refreshHome, 60e3);
  document.addEventListener('visibilitychange', refreshHome);

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  applyTheme();
  route();
})();
