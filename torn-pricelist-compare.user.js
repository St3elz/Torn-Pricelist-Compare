// ==UserScript==
// @name         Torn Pricelist Compare
// @namespace    torn-pricelist-compare
// @version      1.9.0
// @description  Compares public TornW3B pricelists with Torn market values (buy price in %) and with your own pricelist. Desktop and Torn PDA.
// @author       St3elz
// @license      MIT
// @homepageURL  https://github.com/st3elz/Torn-Pricelist-Compare
// @updateURL    https://raw.githubusercontent.com/st3elz/Torn-Pricelist-Compare/main/torn-pricelist-compare.user.js
// @downloadURL  https://raw.githubusercontent.com/st3elz/Torn-Pricelist-Compare/main/torn-pricelist-compare.user.js
// @match        https://www.torn.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      api.torn.com
// @connect      weav3r.dev
// @run-at       document-end
// @noframes
// ==/UserScript==

/*
 * RULE COMPLIANCE
 * - Data comes only from the official Torn API (api.torn.com) and the public
 *   TornW3B API (weav3r.dev). No non-API requests are made to Torn.
 * - No Torn pages are scraped, no in-game actions are performed and nothing is clicked
 *   or submitted. The address of the current page is read to suggest the player ID when
 *   a profile is open. After a click on Start trade, the title field of the trade page
 *   that this click opened is filled in. The user checks it and starts the trade.
 * - Every request is triggered by a click. There is no background polling.
 * - The API key (Public access, Minimal for your item stock) stays local and is sent only to api.torn.com.
 */

(function () {
  'use strict';

  if (window.top !== window.self) return;
  if (/sid=attack/i.test(location.search)) return; // stay out of the way during attacks
  if (document.getElementById('tplv-host')) return;

  // ---------------------------------------------------------------- Constants

  var NAME = 'Torn Pricelist Compare';
  var VERSION = '1.9.0';       // keep in sync with @version
  var AUTHOR = 'St3elz';
  var CHANGELOG = [
    ['1.9.0', ['Sell tab: add whole categories at once', 'Start trade opens in the same tab', 'Up to 100 different items per search']],
    ['1.8.0', ['Start trade fills in the trade title, with your own template']],
    ['1.7.0', ['Sell tab: shows how many of each item you own and fills in the quantity']],
    ['1.6.0', ['Sell tab: pick items from a search instead of typing a list', 'Start a trade directly from a suggestion']],
    ['1.5.0', ['New Sell tab: finds the best buyers for your items and bundles them into few trades']],
    ['1.4.2', ['Saved copies are only removed when TornW3B confirms that the pricelist no longer exists']],
    ['1.4.1', ['Saved copies of pricelists that are no longer public are removed']],
    ['1.4.0', ['Export and import history and favourite pricelists to use them on other devices']],
    ['1.3.0', [
      'Fixed own prices for blood bags (+ and - were mixed up) and for amounts with decimals',
      'Torn PDA: the app key is only used after you agree',
      'Rejected, restricted or paused keys are no longer sent again',
      'Several open Torn tabs no longer overwrite each other',
      'Unsaved own prices are kept, and saved lists open when TornW3B is down',
      'Museum sets can be valued as the sum of their items',
      'Clearer messages and many small fixes'
    ]],
    ['1.2.2', ['The API key field is no longer a password field, input stays hidden']],
    ['1.2.1', ['Automatic updates from GitHub']],
    ['1.2.0', ['Info page with version, author and changelog']],
    ['1.1.2', ['Internal cleanup']],
    ['1.1.1', ['Fixed hard-to-read text in the settings table']],
    ['1.1.0', ['Market values from TornW3B, no API key required', 'Percentages based on market value, bazaar average or lowest bazaar price', 'Torn API remains available as an alternative source']],
    ['1.0.0', ['First version: pricelist comparison, own list, filters, favourites and history']]
  ];

  var MIN = 60000;
  var MARKET_TTL = 60 * MIN;   // refresh market values on load when older
  var LIST_TTL = 5 * MIN;      // refresh TornW3B data on load when older
  var TYPES_TTL = 7 * 24 * 60 * MIN; // item categories hardly ever change
  var COOLDOWN = 30000;        // minimum gap between identical requests
  var MAX_PER_MIN = 20;        // own cap, Torn allows 100 per minute
  var MAX_HISTORY = 25;
  var MAX_TERMS = 10;
  var MAX_CACHED_LISTS = 5;
  var PAGE = 100;
  var DEFAULT_TITLE = '{items} | {total}';
  var MAX_LOT = 100;           // different items per buyer search, one request each
  var OFFERS_TTL = 5 * MIN;    // reuse offers of a search that is repeated or continued
  var STOCK_TTL = 15 * MIN;    // Torn renews the inventory of a category every 15 minutes
  var STOCK_CATS = ['Alcohol', 'Artifact', 'Book', 'Booster', 'Candy', 'Car', 'Clothing', 'Collectible', 'Defensive', 'Drug', 'Energy Drink', 'Enhancer', 'Flower',
    'Jewelry', 'Material', 'Medical', 'Melee', 'Other', 'Plushie', 'Primary', 'Secondary', 'Special', 'Supply Pack', 'Temporary', 'Tool'];
  var LOT_LISTS = 6;           // full pricelists to load for bulk, set and missing prices

  // Torn PDA replaces this placeholder with the key from the app.
  var PDA_KEY = '###PDA-APIKEY###';

  // Museum sets. Used as the sum of their parts where the source has no price for the set.
  var SETS = {
    '-1': [260, 263, 264, 267, 271, 272, 276, 277, 282, 385, 617],
    '-2': [186, 187, 215, 258, 261, 266, 268, 269, 273, 274, 281, 384, 618]
  };
  var SET_INFO = { '-1': ['Flower Set', 'Flower'], '-2': ['Plushie Set', 'Plushie'] };

  // ------------------------------------------------------------------ Storage

  var PREFIX = 'tplv_';
  var store = {
    get: function (key, def) {
      try {
        var raw = typeof GM_getValue === 'function' ? GM_getValue(PREFIX + key, null) : localStorage.getItem(PREFIX + key);
        if (raw === null || raw === undefined) return def;
        var value = JSON.parse(raw);
        return value === null ? def : value;
      } catch (e) { return def; }
    },
    set: function (key, value) {
      try {
        var raw = JSON.stringify(value);
        if (typeof GM_setValue === 'function') GM_setValue(PREFIX + key, raw);
        else localStorage.setItem(PREFIX + key, raw);
      } catch (e) { console.warn('[Pricelist Compare] Saving failed', e); }
    }
  };

  // -------------------------------------------------------------------- State

  var DEFAULT_FILTER = { q: '', type: '', min: '', max: '', minMv: '', fav: false, rel: 'all', sort: 'pctDesc' };

  var S = {
    open: false,
    tab: 'list',
    back: 'list',                                // tab to return to from the info page
    busy: false,
    msg: null,                                   // {type, text}
    compare: store.get('compare', false),
    transfer: '',                                // open section on the Saved tab: '' | export | import
    resume: false,                               // comparison was switched off for lack of own prices
    current: store.get('current', null),         // player ID of the open list
    filter: Object.assign({}, DEFAULT_FILTER, store.get('filter', {})),
    limit: PAGE,
    showFilters: false,                          // only relevant on narrow screens
    source: store.get('source', 'w3b'),          // market values from: w3b | torn
    setSum: store.get('setSum', false),          // value museum sets as the sum of their items
    basis: store.get('basis', 'market'),         // market | avg | low (avg and low: TornW3B only)
    w3b: store.get('w3b', null),                 // {t, rows:[[id,name,market,bazaarAvg,bazaarLow]]}
    market: store.get('market', null),           // Torn items {t, rows:[[id,name,type,value]]}
    lists: store.get('lists', {}),               // id -> {t, rows:[[id,name,price,bulkQty,bulkPrice]]}
    favs: store.get('favs', []),                 // [{id,name}]
    hist: store.get('hist', []),                 // [{id,name,t}]
    itemFavs: store.get('itemFavs', []),
    terms: store.get('terms', []),
    // items: [{id, name, qty, paid}], paid is free text; text is the typed list of version 1.5.0
    sell: Object.assign({ items: [], text: '', minGain: '20k', skipLoss: true, title: DEFAULT_TITLE }, store.get('sell', {})),
    // Own inventory by category: {name: {t: loaded, at: time of Torn's data, n: {itemId: amount}}}
    stock: store.get('stock', {}),
    stockBusy: false,
    stockError: '',
    lotNote: '',                                 // result of adding a category
    pick: '',                                    // item search on the Sell tab
    hi: 0,                                       // highlighted search result
    paste: false,
    sellData: store.get('sellData', null),       // last buyer search, see searchBuyers
    skipped: [],                                 // buyers left out of the suggestions
    sellPick: -1,                                // chosen plan, -1 = recommended
    cancel: false,
    busyText: '',
    own: store.get('own', { mode: 'w3b', id: null, name: '', text: '' })
  };
  var marketMap = null;
  // Starting a trade reloads the page, so come back to the search afterwards
  if (store.get('sellTab', false) && S.sellData && Date.now() - S.sellData.t < 30 * MIN) S.tab = 'sell';

  // Other Torn tabs may have saved something since this one was loaded, so take over the
  // stored state before changing it. Writing back an old copy would undo their changes.
  function sync() {
    ['favs', 'hist', 'itemFavs', 'terms', 'own'].forEach(function (k) { S[k] = store.get(k, S[k]); });
  }
  function syncCaches() {
    ['w3b', 'market'].forEach(function (k) {
      var saved = store.get(k, null);
      if (saved && (!S[k] || saved.t > S[k].t)) { S[k] = saved; marketMap = null; }
    });
    var lists = store.get('lists', {});
    Object.keys(lists).forEach(function (id) {
      if (!S.lists[id] || lists[id].t > S.lists[id].t) S.lists[id] = lists[id];
    });
  }

  // --------------------------------------------------------------------- Helpers

  function esc(v) {
    return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    if (n === null || n === undefined) return '–';
    return (n < 0 ? '-$' : '$') + Math.abs(Math.round(n)).toLocaleString('en-US');
  }
  function signed(n) {
    if (n === null || n === undefined) return '–';
    return n === 0 ? '$0' : (n > 0 ? '+' : '') + money(n);
  }
  function pct(n, digits) {
    if (n === null || n === undefined) return '–';
    return n.toFixed(digits === undefined ? 1 : digits)+ '%';
  }
  function ago(t) {
    var m = Math.floor((Date.now() - t) / MIN);
    if (m < 1) return 'just now';
    if (m < 60) return m + ' min ago';
    if (m < 1440) return Math.floor(m / 60) + ' h ago';
    var d = Math.floor(m / 1440);
    return d + (d === 1 ? ' day ago' : ' days ago');
  }
  function median(values) {
    if (!values.length) return null;
    var a = values.slice().sort(function (x, y) { return x - y; });
    var mid = a.length >> 1;
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
  }
  // Comparable form of a name. Keeps blood types apart (A+ and A-) and ignores accents.
  function norm(s) {
    return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/\+/g, ' plus ').replace(/\b(ab|a|b|o)[-\u2212]\s*$/, '$1 minus')
      .replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // Amount from user input: "830,000" "10k" "13.4m"
  function parseAmount(text) {
    var m = /^\s*\$?\s*([\d.,\s]+?)\s*([kmb])?\s*$/i.exec(String(text || ''));
    if (!m) return null;
    var num = m[1].replace(/\s/g, '').replace(/,(?=\d{3}(?!\d))/g, ''); // thousands separators
    var mult = m[2] ? { k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] : 1;
    var value = m[2] ? parseFloat(num.replace(',', '.')) : parseInt(num.replace(/[.,]\d{1,2}$/, '').replace(/[.,]/g, ''), 10); // drop cents
    return isFinite(value) ? Math.round(value * mult) : null;
  }
  function parsePercent(text) {
    var t = String(text || '').replace('%', '').replace(',', '.').trim();
    if (!t) return null;
    var v = Number(t);
    return isFinite(v) ? v : null;
  }

  // Accepts an ID, a TornW3B link or a Torn profile link
  function parseListId(input) {
    var s = String(input || '').trim();
    var m = /weav3r\.dev\/pricelist\/(\d+)/i.exec(s) || /XID=(\d+)/i.exec(s) || /\[(\d+)\]/.exec(s) || /^(\d+)$/.exec(s);
    if (!m) return null;
    var id = parseInt(m[1], 10);
    return id > 0 && id < 1e9 ? id : null;
  }
  function profileIdFromUrl() {
    if (!/\/profiles\.php/i.test(location.pathname)) return null;
    var m = /XID=(\d+)/i.exec(location.href);
    return m ? parseInt(m[1], 10) : null;
  }

  // ------------------------------------------------------------------ Network

  function httpGet(url, headers) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { finish(reject, new Error('Request timed out. Please try again later.')); }, 30000);
      function finish(fn, value) { if (!done) { done = true; clearTimeout(timer); fn(value); } }
      function ok(r) { finish(resolve, { status: Number(r.status), text: r.responseText }); }
      function fail() { finish(reject, new Error('Network error. Check your connection and try again.')); }

      if (typeof PDA_httpGet === 'function') {
        PDA_httpGet(url, headers || {}).then(ok, fail);
      } else if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({ method: 'GET', url: url, headers: headers || {}, anonymous: true, onload: ok, onerror: fail, ontimeout: fail, onabort: fail });
      } else {
        fetch(url, { headers: headers || {}, credentials: 'omit' }).then(function (r) {
          return r.text().then(function (t) { ok({ status: r.status, responseText: t }); });
        }).catch(fail);
      }
    });
  }

  function sleep(ms) { return new Promise(function (done) { setTimeout(done, ms); }); }

  // Longer searches wait for a free slot instead of failing
  async function waitForSlot(text) {
    for (;;) {
      if (S.cancel) throw new Error('cancelled');
      var now = Date.now();
      var recent = store.get('stamps', []).filter(function (t) { return now - t < MIN; });
      if (recent.length < MAX_PER_MIN) { progress(text); return; }
      var wait = Math.min.apply(null, recent) + MIN - now + 50;
      progress(text + ' Waiting ' + Math.ceil(wait / 1000) + ' s to stay within the request limit.');
      await sleep(Math.min(wait, 1000));
    }
  }

  function budget() {
    var now = Date.now();
    var stamps = store.get('stamps', []).filter(function (t) { return now - t < MIN; });
    if (stamps.length >= MAX_PER_MIN) throw new Error('Too many requests in a short time. Please wait a minute.');
    stamps.push(now);
    store.set('stamps', stamps);
  }

  function isPdaKey() { return /^[A-Za-z0-9]{16}$/.test(PDA_KEY); }
  // The key from Torn PDA is only used once the user has agreed (pdaKey: null = not asked yet)
  function pdaUndecided() { return isPdaKey() && !store.get('key', '') && store.get('pdaKey', null) === null; }
  function getKey() { return store.get('key', '') || (isPdaKey() && store.get('pdaKey', null) === true ? PDA_KEY : ''); }

  var TORN_ERRORS = {
    1: 'No API key has been saved.',
    2: 'The API key is invalid. Please enter it again in Settings.',
    5: 'The Torn API request limit has been reached.',
    6: 'This player ID does not exist.',
    8: 'Torn has temporarily blocked your IP address from the API.',
    9: 'The Torn API is currently disabled. Please try again later.',
    10: 'The key is blocked because its owner is in federal jail.',
    13: 'The key is temporarily disabled due to inactivity.',
    16: 'The access level of this key is too low. At least Public is required.',
    18: 'The key is paused. You can reactivate it in your Torn settings.'
  };

  // Errors after which no further request is sent: [minutes, applies to this key only].
  // 0 minutes = until another key is saved. Repeated requests with bad keys can lead to an IP ban.
  var BLOCKS = { 2: [0, true], 16: [0, true], 10: [5, true], 13: [5, true], 18: [5, true], 5: [1, false], 8: [5, false] };

  function activeBlock(key) {
    var b = store.get('block', null);
    if (!b || (b.key && b.key !== key) || (b.until && Date.now() >= b.until)) return null;
    return b;
  }
  function clearKeyBlock() {
    var b = store.get('block', null);
    if (b && b.key) store.set('block', null);
  }
  function blockText(b) {
    var min = b.until ? Math.max(1, Math.ceil((b.until - Date.now()) / MIN)) : 0;
    return TORN_ERRORS[b.code] + (min ? ' You can try again in ' + min + (min === 1 ? ' minute.' : ' minutes.') : '');
  }

  async function tornApi(path, optional) {
    var key = getKey();
    if (!key) throw new Error(isPdaKey() ? 'Allow the key from Torn PDA under Settings first, or enter your own.' : TORN_ERRORS[1]);
    var blocked = activeBlock(key);
    if (blocked) throw new Error(blockText(blocked));
    budget();
    var res = await httpGet('https://api.torn.com/v2/' + path + (path.indexOf('?') < 0 ? '?' : '&') + 'comment=PriceComp',
      { Authorization: 'ApiKey ' + key, Accept: 'application/json' });
    var data;
    try { data = JSON.parse(res.text); } catch (e) { throw new Error('The Torn API returned an unreadable response (status ' + res.status + ').'); }
    if (data && data.error) {
      var code = data.error.code;
      // A key with too little access for an extra stays usable for everything else
      if (code === 16 && optional) { var low = new Error(TORN_ERRORS[16]); low.lowAccess = true; throw low; }
      if (BLOCKS[code]) {
        var b = { code: code, until: BLOCKS[code][0] ? Date.now() + BLOCKS[code][0] * MIN : 0, key: BLOCKS[code][1] ? key : '' };
        store.set('block', b);
        throw new Error(blockText(b));
      }
      throw new Error(TORN_ERRORS[code] || 'Torn API error ' + code + ': ' + data.error.error);
    }
    return data;
  }

  async function fetchMarket() {
    var data = await tornApi('torn/items');
    var rows = (Array.isArray(data.items) ? data.items : []).map(function (i) {
      return [Number(i.id), String(i.name), String(i.type || 'Other'), Number(i.value && i.value.market_price) || 0, stockCategory(i)];
    });
    if (!rows.length) throw new Error('The Torn API returned no items.');
    S.market = { t: Date.now(), rows: rows };
    marketMap = null;
    store.set('market', S.market);
  }

  // The inventory uses other categories than the item list for weapons and armor
  function stockCategory(i) {
    var cat = i.type === 'Weapon' ? i.details && i.details.category : i.type === 'Armor' ? 'Defensive' : i.type;
    return STOCK_CATS.indexOf(cat) >= 0 ? cat : '';
  }

  async function fetchStock(cat) {
    var amounts = {}, at = 0, offset = 0;
    for (var page = 0; page < 10; page++) {
      // The timestamp only skips the 30 second cache for identical requests
      var data = await tornApi('user/inventory?cat=' + encodeURIComponent(cat) + '&limit=250&offset=' + offset + '&timestamp=' + Math.floor(Date.now() / 1000), true);
      var inv = data.inventory || {}, rows = Array.isArray(inv.items) ? inv.items : [];
      rows.forEach(function (i) {
        if (i.equipped || i.faction_owned) return; // cannot be traded
        amounts[Number(i.id)] = (amounts[Number(i.id)] || 0) + (Number(i.amount) || 0);
      });
      at = Number(inv.timestamp) * 1000 || at;
      offset += rows.length;
      if (!rows.length || !(data._metadata && data._metadata.links && data._metadata.links.next)) break;
    }
    S.stock[cat] = { t: Date.now(), at: at || Date.now(), n: amounts };
    store.set('stock', S.stock);
  }

  async function fetchPlayer(id) {
    var data = await tornApi('user' + (id ? '/' + id : '') + '?selections=basic');
    var p = data.profile || data.basic || data;
    return { id: Number(p.id || p.player_id) || null, name: String(p.name || '') };
  }

  // The owner has taken the list offline, as opposed to TornW3B being unavailable
  function goneError(text) {
    var e = new Error(text);
    e.gone = true;
    return e;
  }
  // A 404 alone proves nothing, it can also be a general error page. Only this answer counts.
  function saysGone(res, data) {
    return res.status === 404 && !!data && /^\s*pricelist not found for this user\b/i.test(String(data.error));
  }

  async function w3bApi(path, notFound) {
    budget();
    var res = await httpGet('https://weav3r.dev/api/' + path, { Accept: 'application/json' });
    if (res.status === 429) throw new Error('TornW3B is limiting requests right now. Please wait a minute.');
    var data;
    try { data = JSON.parse(res.text); } catch (e) { data = null; }
    if (notFound && saysGone(res, data)) throw goneError(notFound);
    if (res.status !== 200 || !data) {
      var err = new Error('TornW3B is currently unavailable (status ' + res.status + ').');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function fetchW3bMarket() {
    var data = await w3bApi('marketplace');
    var rows = (Array.isArray(data.items) ? data.items : []).map(function (i) {
      return [Number(i.item_id), String(i.item_name), Number(i.market_price) || 0, Number(i.bazaar_average) || 0, Number(i.lowest_price) || 0];
    });
    if (!rows.length) throw new Error('TornW3B returned no market values.');
    S.w3b = { t: Date.now(), rows: rows };
    marketMap = null;
    store.set('w3b', S.w3b);
  }

  async function fetchList(id) {
    try { await fetchListRows(id); }
    catch (e) {
      if (e.gone && dropList(id)) e.message += ' The saved copy was removed.';
      throw e;
    }
  }

  // Removes the saved copy of a list that is no longer public. Returns whether there was one.
  function dropList(id) {
    syncCaches();
    if (!S.lists[id]) return false;
    delete S.lists[id];
    store.set('lists', S.lists);
    if (S.current === id) { S.current = null; store.set('current', null); }
    return true;
  }

  async function fetchListRows(id) {
    var data = await w3bApi('pricelist/' + id, 'Player ' + id + ' has no public pricelist on TornW3B.');
    if (!Array.isArray(data)) throw new Error('TornW3B returned an unexpected response.');
    // A price of 0 means the item is listed but not being bought.
    var rows = data.map(function (i) {
      return [Number(i.itemId), String(i.name), Number(i.buyPrice), Number(i.bulkThreshold) || 0, Number(i.bulkBuyPrice) || 0];
    }).filter(function (r) { return r[0] && r[2] > 0; });
    if (!rows.length) throw new Error('TornW3B returned no prices for player ' + id + '.');
    syncCaches();
    S.lists[id] = { t: Date.now(), rows: rows };
    trimLists();
    store.set('lists', S.lists);
  }

  function trimLists() {
    var keep = [String(S.current), String(S.own.id)];
    var ids = Object.keys(S.lists).sort(function (a, b) { return S.lists[b].t - S.lists[a].t; });
    var others = 0;
    ids.forEach(function (id) {
      if (keep.indexOf(id) >= 0) return;
      if (++others > MAX_CACHED_LISTS - 2) delete S.lists[id];
    });
  }

  // Check the age of cached data. force = "Refresh" button.
  function stale(entry, ttl, force) {
    if (!entry) return true;
    var age = Date.now() - entry.t;
    return force ? age > COOLDOWN : age > ttl;
  }

  // -------------------------------------------------------------------- Actions

  function knownName(id) {
    var hit = S.favs.concat(S.hist).filter(function (e) { return e.id === id && e.name; })[0];
    if (hit) return hit.name;
    return S.own.id === id ? S.own.name : '';
  }
  function label(id) { return knownName(id) || 'Player ' + id; }

  // Several notices can come up during one action
  function warn(text) {
    S.msg = { type: 'warn', text: (S.msg && S.msg.type === 'warn' ? S.msg.text + ' ' : '') + text };
  }

  async function run(task) {
    if (S.busy) return;
    S.busy = true; S.msg = null; S.busyText = ''; S.cancel = false; render();
    try { await task(); }
    catch (e) { S.msg = { type: 'err', text: e.message || String(e) }; }
    S.busy = false; render();
  }

  function values() { return S.source === 'torn' ? S.market : S.w3b; }

  // Market values may be missing: the list is then shown without percentages.
  async function ensureMarket(force) {
    var torn = S.source === 'torn';
    syncCaches();
    try {
      if (torn) { if (stale(S.market, MARKET_TTL, force)) await fetchMarket(); }
      else if (stale(S.w3b, LIST_TTL, force)) await fetchW3bMarket();
    } catch (e) {
      warn((values() ? 'Market values are out of date (loaded ' + ago(values().t) + '). ' : 'No market values, so no percentages. ') + e.message);
      return;
    }
    // TornW3B has no item categories. With a key they come from Torn, about once a week.
    // Lists saved before 1.7.0 lack the category for weapons and armor.
    if (!torn && getKey() && (stale(S.market, TYPES_TTL, false) || S.market.rows[0].length < 5)) {
      try { await fetchMarket(); }
      catch (e) { if (!S.market) warn('Item categories could not be loaded. ' + e.message); }
    }
  }
  async function ensureOwn(force) {
    if (S.own.mode === 'text') {
      if (!S.own.text.trim()) throw new Error('Your own list is still empty. Fill it in under My list.');
      if (values() && !ownReady()) throw new Error('None of your own entries match an item. Check them under My list.');
      return;
    }
    if (!S.own.id) throw new Error('You have not set up your own list yet. You can do that under My list.');
    await refreshList(S.own.id, force, 'Your own list');
  }

  // While TornW3B is unavailable a saved copy is still useful. Lists taken offline are gone (see fetchList).
  async function refreshList(id, force, what) {
    syncCaches();
    if (!stale(S.lists[id], LIST_TTL, force)) return;
    try { await fetchList(id); }
    catch (e) {
      if (!S.lists[id]) throw e;
      warn(what + ' could not be refreshed, showing the copy loaded ' + ago(S.lists[id].t) + '. ' + e.message);
    }
  }

  function ownReady() {
    if (S.own.mode === 'text') return parseOwnText(S.own.text).prices.size > 0;
    return !!(S.own.id && S.lists[S.own.id]);
  }
  // A comparison with an empty list would show every item as missing
  function checkCompare() {
    if (!values() || (!S.compare && !S.resume)) return;
    var ready = ownReady();
    if (S.resume && ready) setCompare(true); // switched off below, own list is usable again
    if (ready || !S.compare) return;
    setCompare(false);
    S.resume = true;
    warn('The comparison was switched off because ' + (S.own.mode === 'text' ? 'you have not entered any usable prices yet.' : 'no TornW3B list of your own is loaded.'));
  }

  function openList(id, force) {
    return run(async function () {
      S.tab = 'list'; S.transfer = ''; store.set('sellTab', false);
      var current = force && !stale(S.lists[id], 0, true) && !stale(values(), 0, true);
      await refreshList(id, force, 'This pricelist');
      if (S.current !== id) S.limit = PAGE;
      S.current = id;
      store.set('current', id);
      await ensureMarket(force);
      var name = knownName(id);
      if (!name && getKey()) {
        try { name = (await fetchPlayer(id)).name; } catch (e) { /* the name is optional */ }
      }
      sync();
      S.hist = [{ id: id, name: name, t: Date.now() }].concat(S.hist.filter(function (h) { return h.id !== id; })).slice(0, MAX_HISTORY);
      store.set('hist', S.hist);
      if (S.compare) {
        try { await ensureOwn(force); }
        catch (e) { setCompare(false); warn(e.message); }
      }
      if (current && !S.msg) S.msg = { type: 'ok', text: 'Already up to date. Prices can be refreshed every ' + COOLDOWN / 1000 + ' seconds.' };
    });
  }

  function setCompare(on) {
    S.resume = false;
    S.compare = on;
    store.set('compare', on);
    if (!on) {
      S.filter.rel = 'all';
      if (/^diff/.test(S.filter.sort)) S.filter.sort = 'pctDesc';
      store.set('filter', S.filter);
    }
  }

  function toggleFavList(id) {
    sync();
    var has = S.favs.some(function (f) { return f.id === id; });
    S.favs = has ? S.favs.filter(function (f) { return f.id !== id; }) : S.favs.concat([{ id: id, name: knownName(id) }]);
    store.set('favs', S.favs);
  }

  // Transfer to another device: history and favourite pricelists as one line of text.
  // Encoded so that chat apps do not change quotes or line breaks. Never contains the API key.
  var CODE_PREFIX = 'TPC1.';
  function exportCode() {
    var pack = function (e) { return [e.id, e.name || '', e.t || 0]; };
    var bytes = new TextEncoder().encode(JSON.stringify({ hist: S.hist.map(pack), favs: S.favs.map(pack) }));
    return CODE_PREFIX + btoa(Array.from(bytes, function (b) { return String.fromCharCode(b); }).join(''));
  }

  // Merges with what is already saved. Nothing is removed except history beyond MAX_HISTORY.
  function importCode(text) {
    var code = String(text).replace(/\s+/g, ''), data = null;
    if (!code) throw new Error('Paste the code from your other device first.');
    if (code.indexOf(CODE_PREFIX) === 0) {
      try {
        var raw = atob(code.slice(CODE_PREFIX.length));
        data = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, function (c) { return c.charCodeAt(0); })));
      } catch (e) { data = null; }
    }
    if (!data || !Array.isArray(data.hist) || !Array.isArray(data.favs)) {
      throw new Error('This code is incomplete or was not created by this script. Copy the whole code and try again.');
    }
    var unpack = function (rows) {
      return rows.filter(Array.isArray).map(function (r) {
        return { id: Number(r[0]), name: String(r[1] || '').slice(0, 40), t: Math.min(Number(r[2]) || 0, Date.now()) };
      }).filter(function (e) { return Number.isInteger(e.id) && e.id > 0 && e.id < 1e9; });
    };
    sync();
    var merge = function (own, added) {
      var byId = new Map(own.map(function (e) { return [e.id, Object.assign({}, e)]; }));
      added.forEach(function (e) {
        var known = byId.get(e.id);
        if (!known) { byId.set(e.id, e); return; }
        known.name = known.name || e.name;
        known.t = Math.max(known.t || 0, e.t);
      });
      return Array.from(byId.values());
    };
    var hadHist = S.hist.map(function (e) { return e.id; }), hadFavs = S.favs.length;
    S.hist = merge(S.hist, unpack(data.hist)).sort(function (a, b) { return b.t - a.t; }).slice(0, MAX_HISTORY);
    S.favs = merge(S.favs, unpack(data.favs)).map(function (e) { return { id: e.id, name: e.name }; });
    store.set('hist', S.hist);
    store.set('favs', S.favs);
    return {
      hist: S.hist.filter(function (e) { return hadHist.indexOf(e.id) < 0; }).length,
      favs: S.favs.length - hadFavs
    };
  }

  function rememberTerm(term) {
    term = term.trim();
    if (term.length < 2) return;
    sync();
    S.terms = [term].concat(S.terms.filter(function (t) { return t.toLowerCase() !== term.toLowerCase(); })).slice(0, MAX_TERMS);
    store.set('terms', S.terms);
  }

  // ------------------------------------------------------------------ Calculation

  // id -> {name, type, value: selected price basis, ref: market price, sum: value is a sum of parts}
  function getMarketMap() {
    if (marketMap) return marketMap;
    var torn = S.source === 'torn';
    var col = { market: 2, avg: 3, low: 4 }[S.basis] || 2;
    var map = marketMap = new Map();
    ((S.market && S.market.rows) || []).forEach(function (r) {
      map.set(r[0], { name: r[1], type: r[2], value: torn ? r[3] : 0, ref: torn ? r[3] : 0 });
    });
    if (!torn) ((S.w3b && S.w3b.rows) || []).forEach(function (r) {
      var known = map.get(r[0]);
      map.set(r[0], { name: r[1], type: known ? known.type : 'No category', value: r[col], ref: r[2] });
    });
    Object.keys(SETS).forEach(function (key) {
      var id = Number(key), type = SET_INFO[key][1], own = map.get(id);
      var set = { name: SET_INFO[key][0], type: type, value: own ? own.value : 0, ref: own ? own.ref : 0 };
      var parts = SETS[key].map(function (part) { return map.get(part); });
      // The museum items are known even without categories from Torn
      parts.forEach(function (p) { if (p) p.type = type; });
      ['value', 'ref'].forEach(function (k) {
        if ((set[k] && !S.setSum) || !parts.every(function (p) { return p && p[k]; })) return;
        set[k] = parts.reduce(function (sum, p) { return sum + p[k]; }, 0);
        if (k === 'value') set.sum = true;
      });
      map.set(id, set);
    });
    return map;
  }

  // Own text list: "Xanax 830000", "Xanax; 98%", "Plushie 102%" (whole category)
  function parseOwnText(text) {
    var market = getMarketMap(), byName = new Map(), byType = new Map();
    market.forEach(function (v, id) {
      byName.set(norm(v.name), id);
      var t = norm(v.type);
      if (!byType.has(t)) byType.set(t, []);
      byType.get(t).push(id);
    });
    var prices = new Map(), errors = [], itemRules = [], typeRules = [];
    String(text || '').split(/\r?\n/).forEach(function (line, index) {
      if (!line.trim()) return;
      var no = 'Line ' + (index + 1) + ': ';
      if (byName.has(norm(line))) { errors.push(no + 'price is missing after ' + line.trim()); return; } // "Xbox 360" is a name
      var m = /^\s*(.+?)[\s;:=]+\$?([\d.,]+)\s*(%|[kmb])?\s*$/i.exec(line);
      var isPct = m && m[3] === '%';
      var amount = m ? (isPct ? parsePercent(m[2]) : parseAmount(m[2] + (m[3] || ''))) : null;
      if (amount === null || amount <= 0) { errors.push(no + 'no price recognised'); return; }
      var name = norm(m[1]);
      if (byName.has(name)) itemRules.push([byName.get(name), amount, isPct]);
      else if (byType.has(name) && isPct) byType.get(name).forEach(function (id) { typeRules.push([id, amount, true]); });
      else if (byType.has(name)) errors.push(no + 'categories such as ' + m[1].trim() + ' only work with a percentage');
      else errors.push(no + m[1].trim() + ' not found' + (isPct && !S.market ? ' (categories other than Plushie and Flower need a Torn API key)' : ''));
    });
    typeRules.concat(itemRules).forEach(function (r) {
      if (!r[2]) { prices.set(r[0], r[1]); return; }
      var value = market.get(r[0]).ref; // always the market price, whatever basis is displayed
      if (value) prices.set(r[0], Math.round(value * r[1] / 100));
    });
    return { prices: prices, errors: errors, partial: typeRules.length > 0 && !S.market };
  }

  function ownPrices() {
    if (S.own.mode === 'text') return parseOwnText(S.own.text).prices;
    var entry = S.lists[S.own.id];
    return new Map(((entry && entry.rows) || []).map(function (r) { return [r[0], r[2]]; }));
  }

  function buildRows() {
    var list = S.lists[S.current];
    if (!list) return [];
    var market = getMarketMap();
    var mine = S.compare ? ownPrices() : null;
    var seen = new Set();

    function row(id, name, price, bulkQty, bulkPrice) {
      seen.add(id);
      var m = market.get(id);
      var mv = m && m.value ? m.value : null;
      var my = mine && mine.has(id) ? mine.get(id) : null;
      var both = price !== null && my !== null;
      return {
        id: id, name: name, type: m ? m.type : 'No category', mv: mv, price: price,
        bulkQty: bulkQty, bulkPrice: bulkPrice, sum: !!(m && m.sum),
        pct: mv && price !== null ? price / mv * 100 : null,
        my: my, myPct: mv && my !== null ? my / mv * 100 : null,
        diff: both ? price - my : null,
        rel: !mine ? '' : both ? (price > my ? 'more' : price < my ? 'less' : 'same') : (my === null ? 'onlyHis' : 'onlyMine')
      };
    }

    var rows = list.rows.map(function (r) { return row(r[0], r[1], r[2], r[3], r[4]); });
    if (mine) {
      var ownNames = new Map(S.own.mode === 'w3b' && S.lists[S.own.id] ? S.lists[S.own.id].rows.map(function (r) { return [r[0], r[1]]; }) : []);
      mine.forEach(function (price, id) {
        if (seen.has(id)) return;
        var m = market.get(id);
        rows.push(row(id, m ? m.name : ownNames.get(id) || 'Item ' + id, null, 0, 0));
      });
    }
    return rows;
  }

  // ----------------------------------------------------------------- Find buyers

  // "Panda Plushie 40", "40x Panda Plushie", "Panda Plushie x40 @ 49,000" (price paid per item).
  function parseLot(text) {
    var byName = new Map(), items = [], errors = [];
    getMarketMap().forEach(function (v, id) { if (v.name) byName.set(norm(v.name), id); });
    String(text || '').split(/\r?\n/).forEach(function (line, index) {
      if (!line.trim()) return;
      var no = 'Line ' + (index + 1) + ': ', cost = 0, rest = line.trim();
      var paid = /^(.*?)\s*@\s*(.*)$/.exec(rest);
      if (paid) {
        rest = paid[1]; cost = parseAmount(paid[2]);
        if (!cost) { errors.push(no + 'no price recognised after @'); return; }
      }
      var id = byName.get(norm(rest)), qty = 1;
      if (id === undefined) {
        var back = /^(.+?)(?:\s+x|\s*[\u00d7:;=])?\s*(\d[\d.,]*k?)\s*x?$/i.exec(rest), front = /^(\d[\d.,]*k?)\s*[x\u00d7]?\s+(.+)$/i.exec(rest);
        if (back && byName.has(norm(back[1]))) { id = byName.get(norm(back[1])); qty = parseAmount(back[2]); }
        else if (front && byName.has(norm(front[2]))) { id = byName.get(norm(front[2])); qty = parseAmount(front[1]); }
      }
      if (id === undefined) { errors.push(no + rest + ' not found'); return; }
      if (!qty || qty > 1e7) { errors.push(no + 'no valid quantity'); return; }
      if (id < 0 && !SETS[id]) errors.push(no + rest + ' cannot be searched');
      else items.push({ id: id, qty: qty, paid: cost ? cost.toLocaleString('en-US') : '' });
    });
    return { items: items, errors: errors };
  }

  // Lot for the search. Museum sets are split into their items: TornW3B has no buyer search for sets.
  function buildLot(entries) {
    var market = getMarketMap(), own = ownPrices(), items = new Map();
    var add = function (id, qty, cost) {
      var m = market.get(id), known = items.get(id);
      if (known) { known.qty += qty; if (cost) known.cost = cost; return; }
      items.set(id, { id: id, name: m ? m.name : 'Item ' + id, qty: qty, cost: cost || own.get(id) || 0, mv: m ? m.ref : 0 });
    };
    entries.forEach(function (e) {
      if (!e.qty) return;
      if (SETS[e.id]) SETS[e.id].forEach(function (part) { add(part, e.qty, 0); });
      else add(e.id, e.qty, parseAmount(e.paid) || 0);
    });
    return Array.from(items.values());
  }

  function saveLot() { store.set('sell', S.sell); }
  function lotKey() { return S.sell.items.filter(function (e) { return e.qty; }).map(function (e) { return e.id + ':' + e.qty + ':' + (parseAmount(e.paid) || ''); }).join(); }
  function badPaid(e) { return !!String(e.paid).trim() && !parseAmount(e.paid); }

  // Adds an item or raises the quantity of one that is already listed
  function addToLot(id, qty, paid) {
    var m = getMarketMap().get(id), e = S.sell.items.filter(function (x) { return x.id === id; })[0];
    if (e) { e.qty = followsStock(e) ? qty : e.qty + qty; e.auto = false; if (paid) e.paid = paid; return; }
    if (m) S.sell.items.push({ id: id, name: m.name, qty: qty, paid: paid || '', auto: !qty });
  }

  // ------------------------------------------------------------------ Own stock

  // null = nobody asked yet. Reading the inventory is a use of the key of its own.
  function stockState() {
    if (!getKey()) return 'nokey';
    if (store.get('stockLow', '') === getKey()) return 'low';
    var ok = store.get('stockOk', null);
    return ok === null ? 'ask' : ok ? 'on' : 'off';
  }
  function allowStock() { if (store.get('stockOk', null) === null) store.set('stockOk', true); }
  function clearStock() { S.stock = {}; S.stockError = ''; store.set('stock', {}); store.set('stockLow', ''); }

  function categoryOf(id) {
    if (SETS[id]) return SET_INFO[id][1];
    var row = ((S.market && S.market.rows) || []).filter(function (x) { return x[0] === id; })[0];
    if (!row) return '';
    return row[4] !== undefined ? row[4] : STOCK_CATS.indexOf(row[2]) >= 0 ? row[2] : '';
  }

  // Categories that can be added as a whole: name -> item ids. Needs the item list from Torn.
  function categories() {
    var map = getMarketMap(), cats = new Map();
    ((S.market && S.market.rows) || []).forEach(function (r) {
      var cat = r[4] || r[2], m = map.get(r[0]);
      if (!m || !m.ref) return; // items without a market value are not traded
      if (!cats.has(cat)) cats.set(cat, []);
      cats.get(cat).push(r[0]);
    });
    return cats;
  }

  // With a known stock only the items you own are added, otherwise the whole category
  async function addCategory(cat) {
    if (S.stockBusy) return;
    S.stockError = ''; S.lotNote = '';
    if (stockState() === 'on' && STOCK_CATS.indexOf(cat) >= 0) {
      var s = S.stock[cat], now = Date.now();
      if (!s || (now - s.at >= STOCK_TTL && now - s.t >= MIN)) {
        S.stockBusy = true; renderLot();
        try { await fetchStock(cat); }
        catch (e) {
          if (e.lowAccess) store.set('stockLow', getKey());
          else S.stockError = 'Your stock could not be loaded. ' + e.message;
        }
        S.stockBusy = false;
        if (S.stockError) { renderLot(); return; }
      }
    }
    var ids = categories().get(cat) || [], owned = stockState() === 'on' && S.stock[cat];
    if (owned) ids = ids.filter(function (id) { return owned.n[id] > 0; });
    var fresh = ids.filter(function (id) { return !lotEntry(id); });
    fresh.forEach(function (id) { addToLot(id, 0, ''); });
    S.lotNote = fresh.length ? fresh.length + (fresh.length === 1 ? ' item' : ' items') + ' from ' + cat + ' added' + (owned ? ', only what you own.' : '.')
      : ids.length ? 'All of these items are already on the list.' : 'You own no items from ' + cat + ' that can be sold.';
    fillStock(); renderLot();
    if (S.stockAgain) { S.stockAgain = false; loadStock(false); }
  }

  // Number of an item in the inventory, null = unknown
  function stockOf(id) {
    if (stockState() !== 'on') return null;
    var s = S.stock[categoryOf(id)];
    if (!s) return null;
    if (SETS[id]) return Math.min.apply(null, SETS[id].map(function (part) { return s.n[part] || 0; }));
    return s.n[id] || 0;
  }

  // What is left for one entry after the other entries for the same items (set and single item)
  function stockFor(e) {
    if (stockOf(e.id) === null) return null;
    var free = function (id) {
      var used = 0;
      S.sell.items.forEach(function (x) { if (x !== e && x.qty && (SETS[x.id] ? SETS[x.id].indexOf(id) >= 0 : x.id === id)) used += x.qty; });
      return Math.max(0, stockOf(id) - used);
    };
    return SETS[e.id] ? Math.min.apply(null, SETS[e.id].map(free)) : free(e.id);
  }

  // Entries follow the stock until the quantity is changed by hand
  function followsStock(e) { return e.auto === true || (e.auto === undefined && !e.qty); }
  function fillStock() {
    var open = S.sell.items.filter(function (e) { return followsStock(e) && stockOf(e.id) !== null; });
    open.forEach(function (e) { e.qty = 0; e.auto = true; });
    // Sets first, single items get what is left
    open.sort(function (a, b) { return (SETS[b.id] ? 1 : 0) - (SETS[a.id] ? 1 : 0); }).forEach(function (e) { e.qty = stockFor(e); });
  }

  // One request per category. Only runs after an item was added or on Refresh stock.
  async function loadStock(force) {
    if (stockState() !== 'on' || !S.sell.items.length) { renderLot(); return; }
    if (S.stockBusy) { S.stockAgain = true; return; }
    S.stockBusy = true; S.stockError = '';
    var saved = store.get('stock', {}); // another tab may have newer numbers
    Object.keys(saved).forEach(function (c) { if (!S.stock[c] || saved[c].t > S.stock[c].t) S.stock[c] = saved[c]; });
    renderLot();
    try {
      if (!S.market || S.sell.items.some(function (e) { return e.id > 0 && !categoryOf(e.id); }) && S.market.rows[0].length < 5) await fetchMarket();
      var cats = S.sell.items.map(function (e) { return categoryOf(e.id); }).filter(function (c, n, all) { return c && all.indexOf(c) === n; });
      for (var n = 0; n < cats.length; n++) {
        var s = S.stock[cats[n]], now = Date.now();
        if (s && (force ? now - s.t < COOLDOWN : now - s.at < STOCK_TTL || now - s.t < MIN)) continue;
        await fetchStock(cats[n]);
        fillStock(); renderLot();
      }
    } catch (e) {
      if (e.lowAccess) store.set('stockLow', getKey());
      else S.stockError = 'Your stock could not be loaded. ' + e.message;
    }
    S.stockBusy = false;
    fillStock(); renderLot();
    if (S.stockAgain) { S.stockAgain = false; loadStock(false); }
  }

  // Search results: names that start with the text first, then words that do, then the rest
  function findItems(text) {
    var q = norm(text), hits = [];
    if (!q) return hits;
    getMarketMap().forEach(function (v, id) {
      if (!v.name || (id < 0 && !SETS[id])) return;
      var n = norm(v.name), at = n.indexOf(q);
      if (at < 0) return;
      hits.push({ id: id, name: v.name, type: v.type, mv: v.ref, rank: at === 0 ? 0 : n[at - 1] === ' ' ? 1 : 2 });
    });
    return hits.sort(function (a, b) { return a.rank - b.rank || a.name.localeCompare(b.name); }).slice(0, 8);
  }

  // Lists typed in version 1.5.0 become entries once item names are known
  function migrateLot() {
    if (!S.sell.text || !values()) return;
    parseLot(S.sell.text).items.forEach(function (e) { addToLot(e.id, e.qty, e.paid); });
    S.sell.text = '';
    saveLot();
  }

  // sellData: {t, key, lot, offers: {itemId: {t, rows}}, lists: {playerId: {t, price, sets}}}
  // offers row: [playerId, name, price, rating, lastTrade, lastAction]
  // price: {itemId: [price, bulkQty, bulkPrice]}, sets: {setId: price}
  function saveSell() { store.set('sellData', S.sellData); }

  async function fetchOffers(id) {
    var data = await w3bApi('marketplace/' + id + '/traders?limit=25');
    var seen = {};
    return (Array.isArray(data.traders) ? data.traders : []).map(function (t) {
      return [Number(t.player_id), String(t.player_name || ''), Number(t.price) || 0, Number(t.rating && t.rating.total) || 0, Number(t.last_trade) || 0, Number(t.last_action) || 0];
    }).filter(function (o) {
      if (!o[0] || o[2] <= 0 || seen[o[0]]) return false; // a sponsored buyer can be listed twice
      return (seen[o[0]] = true);
    });
  }

  function searchBuyers() {
    return run(async function () {
      sync(); syncCaches();
      await ensureMarket(false);
      if (!values()) return;
      if (S.own.mode === 'w3b' && S.own.id && !S.lists[S.own.id]) {
        try { await fetchList(S.own.id); } catch (e) { warn('Your own prices could not be loaded, so there is no profit. ' + e.message); }
      }
      migrateLot();
      if (!S.sell.items.length) throw new Error('Add the items you want to sell first.');
      var wrong = S.sell.items.filter(function (e) { return e.qty && badPaid(e); });
      if (wrong.length) throw new Error('The price you paid for ' + wrong[0].name + ' is not a number.');
      var lot = { items: buildLot(S.sell.items) };
      if (!lot.items.length) throw new Error('Enter a quantity for at least one item.');
      if (lot.items.length > MAX_LOT) throw new Error('These are ' + lot.items.length + ' different items. Please search for at most ' + MAX_LOT + ' at a time.');
      var old = S.sellData || {}, now = Date.now(), data = { t: now, key: lotKey(), lot: lot.items, offers: {}, lists: {} };
      lot.items.forEach(function (i) {
        var o = old.offers && old.offers[i.id];
        if (o && now - o.t < OFFERS_TTL) data.offers[i.id] = o;
      });
      S.sellData = data; S.sellPick = -1; S.skipped = [];
      var todo = lot.items.filter(function (i) { return !data.offers[i.id]; });
      try {
        for (var n = 0; n < todo.length; n++) {
          await waitForSlot('Finding buyers: item ' + (n + 1) + ' of ' + todo.length + '.');
          var rows = [];
          try { rows = await fetchOffers(todo[n].id); }
          catch (e) { if (e.status !== 404 && e.status !== 400) throw e; } // nobody can be found for this item
          data.offers[todo[n].id] = { t: Date.now(), rows: rows };
          saveSell();
        }
        // The buyer search has no bulk or set prices and only the top buyers of each item
        var picks = candidates(data);
        for (var c = 0; c < picks.length; c++) {
          await waitForSlot('Checking pricelists: ' + (c + 1) + ' of ' + picks.length + '.');
          try { data.lists[picks[c]] = await fetchLotPrices(picks[c], data.lot); }
          catch (e) { if (!e.gone && e.status !== 404) throw e; }
          saveSell();
        }
      } catch (e) {
        var left = lot.items.filter(function (i) { return !data.offers[i.id]; }).length;
        warn((e.message === 'cancelled' ? 'Search cancelled.' : 'The search stopped early. ' + e.message) +
          (left ? ' ' + left + ' of ' + lot.items.length + ' items were not checked.' : ' Bulk and set prices may be missing.'));
      }
      saveSell();
    });
  }

  async function fetchLotPrices(id, lot) {
    var data = await w3bApi('pricelist/' + id, 'Player ' + id + ' has no public pricelist on TornW3B.');
    if (!Array.isArray(data)) throw new Error('TornW3B returned an unexpected response.');
    var wanted = {}, out = { t: Date.now(), price: {}, sets: {} };
    lot.forEach(function (i) { wanted[i.id] = true; });
    data.forEach(function (i) {
      var item = Number(i.itemId), price = Number(i.buyPrice) || 0;
      if (price <= 0) return;
      if (SETS[item]) out.sets[item] = price;
      else if (wanted[item]) out.price[item] = [price, Number(i.bulkThreshold) || 0, Number(i.bulkBuyPrice) || 0];
    });
    return out;
  }

  // All buyers of a search with their prices for the lot
  function buyers(data) {
    var map = new Map();
    data.lot.forEach(function (i) {
      ((data.offers[i.id] && data.offers[i.id].rows) || []).forEach(function (o) {
        if (o[0] === S.own.id || S.skipped.indexOf(o[0]) >= 0) return;
        var b = map.get(o[0]);
        if (!b) map.set(o[0], b = { id: o[0], name: o[1], rating: o[3], trade: o[4], action: o[5], price: {}, sets: {} });
        b.price[i.id] = [o[2], 0, 0];
      });
    });
    map.forEach(function (b) {
      var l = data.lists[b.id];
      if (l) { b.price = l.price; b.sets = l.sets; }
    });
    return Array.from(map.values());
  }

  function unitPrice(b, item, qty) {
    var p = b.price[item.id];
    if (!p || !qty) return 0;
    var price = p[1] && p[2] && qty >= p[1] ? p[2] : p[0];
    return S.sell.skipLoss && item.cost && price < item.cost ? 0 : price;
  }

  // Best split of the lot for one, two, three and any number of buyers.
  // Every item goes completely to the buyer who pays most, except for complete museum sets.
  function makePlans(data) {
    var lot = data.lot, all = buyers(data);
    var index = new Map(lot.map(function (i, n) { return [i.id, n]; }));
    var groups = Object.keys(SETS).map(function (id) {
      var parts = SETS[id].map(function (p) { return index.get(p); });
      if (parts.some(function (n) { return n === undefined; })) return null;
      var qty = Math.min.apply(null, parts.map(function (n) { return lot[n].qty; }));
      var costs = parts.map(function (n) { return lot[n].cost; });
      return { id: id, parts: parts, qty: qty, cost: costs.every(Boolean) ? costs.reduce(function (a, b) { return a + b; }, 0) : 0 };
    }).filter(Boolean);
    var rest = lot.map(function (i, n) {
      var g = groups.filter(function (x) { return x.parts.indexOf(n) >= 0; })[0];
      return g ? i.qty - g.qty : i.qty;
    });
    all.forEach(function (b) {
      b.full = lot.map(function (i) { return unitPrice(b, i, i.qty) * i.qty; });
      b.rest = lot.map(function (i, n) { return unitPrice(b, i, rest[n]) * rest[n]; });
      b.set = groups.map(function (g) {
        var p = b.sets[g.id] || 0;
        return S.sell.skipLoss && g.cost && p < g.cost ? 0 : p * g.qty;
      });
      b.alone = total([b]);
    });
    all.sort(function (a, b) { return b.alone - a.alone || b.rating - a.rating; });

    function best(key, team, n) {
      var top = 0;
      for (var t = 0; t < team.length; t++) if (team[t][key][n] > top) top = team[t][key][n];
      return top;
    }
    // [value as single items, value with sets] of a museum set group
    function groupValue(team, g, x) {
      var single = 0, bundled = best('set', team, x);
      for (var k = 0; k < g.parts.length; k++) {
        single += best('full', team, g.parts[k]);
        if (bundled) bundled += best('rest', team, g.parts[k]);
      }
      return [single, bundled];
    }
    function total(team) {
      var sum = 0, n;
      for (n = 0; n < lot.length; n++) sum += best('full', team, n);
      for (n = 0; n < groups.length; n++) {
        var v = groupValue(team, groups[n], n);
        if (v[1] > v[0]) sum += v[1] - v[0];
      }
      return sum;
    }

    // Turns a team into trades: buyer -> lines
    function plan(team) {
      var lines = new Map(), sold = {};
      var give = function (key, n, line) {
        var top = best(key, team, n);
        if (!top) return;
        // on equal prices prefer someone who is already part of the plan
        var equal = team.filter(function (b) { return b[key][n] === top; });
        var b = equal.filter(function (e) { return lines.has(e); })[0] || equal[0];
        if (!lines.has(b)) lines.set(b, []);
        line.value = top;
        lines.get(b).push(line);
      };
      var item = function (key, n, qty) {
        if (!qty) return;
        if (best(key, team, n)) sold[lot[n].id] = true;
        give(key, n, { name: lot[n].name, qty: qty, cost: lot[n].cost, mv: lot[n].mv });
      };
      var asSet = {};
      groups.forEach(function (g, x) {
        var v = groupValue(team, g, x);
        if (v[1] <= v[0]) return;
        give('set', x, { name: SET_INFO[g.id][0], qty: g.qty, cost: g.cost, mv: g.parts.reduce(function (a, n) { return a + lot[n].mv; }, 0) });
        g.parts.forEach(function (n) { asSet[n] = true; sold[lot[n].id] = true; });
      });
      lot.forEach(function (i, n) { if (asSet[n]) item('rest', n, rest[n]); else item('full', n, i.qty); });
      var trades = Array.from(lines, function (e) {
        return { buyer: e[0], lines: e[1], value: e[1].reduce(function (a, l) { return a + l.value; }, 0) };
      }).sort(function (a, b) { return b.value - a.value; });
      return {
        trades: trades, value: trades.reduce(function (a, t) { return a + t.value; }, 0),
        unsold: lot.filter(function (i) { return !sold[i.id]; })
      };
    }

    // Buyers worth combining: the strongest overall and the strongest for each item
    function pool(size) {
      var chosen = new Set(all.slice(0, size >> 1));
      lot.forEach(function (i, n) {
        all.slice().sort(function (a, b) { return b.full[n] - a.full[n]; }).slice(0, 3).forEach(function (b) { if (chosen.size < size) chosen.add(b); });
      });
      all.forEach(function (b) { if (b.set.some(Boolean)) chosen.add(b); });
      return Array.from(chosen);
    }

    var found = [];
    if (all.length) found.push(plan([all[0]]));
    [2, 3].forEach(function (count) {
      if (all.length < count) return;
      var p = pool(count === 2 ? 150 : 60), top = 0, team = null;
      for (var a = 0; a < p.length; a++) for (var b = a + 1; b < p.length; b++) {
        if (count === 2) {
          var v2 = total([p[a], p[b]]);
          if (v2 > top) { top = v2; team = [p[a], p[b]]; }
        } else for (var c = b + 1; c < p.length; c++) {
          var v3 = total([p[a], p[b], p[c]]);
          if (v3 > top) { top = v3; team = [p[a], p[b], p[c]]; }
        }
      }
      if (team) found.push(plan(team));
    });
    if (all.length > 3) found.push(plan(all));

    // Keep a plan only if its additional trades bring more money
    var plans = [];
    found.forEach(function (p) {
      var last = plans[plans.length - 1];
      if (p.value && (!last || (p.value > last.value && p.trades.length > last.trades.length))) plans.push(p);
      else if (last && p.value > last.value) plans[plans.length - 1] = p;
    });
    var gain = parseAmount(S.sell.minGain) || 0, pick = 0;
    var score = function (p) { return p.value - gain * (p.trades.length - 1); };
    plans.forEach(function (p, n) { if (score(p) > score(plans[pick])) pick = n; });
    return { plans: plans, pick: pick, buyers: all };
  }

  // Buyers whose full pricelist is worth loading
  function candidates(data) {
    var res = makePlans(data), ids = [];
    var add = function (b) { if (ids.indexOf(b.id) < 0 && ids.length < LOT_LISTS) ids.push(b.id); };
    res.buyers.slice(0, 2).forEach(add);
    res.plans.slice(0, 3).forEach(function (p) { p.trades.forEach(function (t) { add(t.buyer); }); });
    res.buyers.forEach(add);
    return ids;
  }

  // Title for a trade from the template on the Sell tab. The short form is used if Torn's field is too small.
  function tradeTitle(trade, short) {
    var items = trade.lines.map(function (l) { return l.qty.toLocaleString('en-US') + 'x ' + l.name; }).join(', ');
    var pieces = trade.lines.reduce(function (a, l) { return a + l.qty; }, 0);
    var values = {
      items: short ? pieces.toLocaleString('en-US') + ' items' : items,
      total: money(trade.value),
      buyer: trade.buyer.name || 'Player ' + trade.buyer.id
    };
    return S.sell.title.replace(/\{(items|total|buyer)\}/gi, function (m, key) { return values[key.toLowerCase()]; }).replace(/\s+/g, ' ').trim();
  }

  // Remembers the title for the trade page that is about to open
  function rememberTitle(id) {
    if (!S.sellData) return;
    var res = makePlans(S.sellData), plan = res.plans[S.sellPick >= 0 && S.sellPick < res.plans.length ? S.sellPick : res.pick];
    var trade = plan && plan.trades.filter(function (t) { return t.buyer.id === id; })[0];
    var title = trade ? tradeTitle(trade, false) : '';
    store.set('tradeTitle', title ? { id: id, title: title, short: tradeTitle(trade, true), t: Date.now() } : null);
  }

  // On Torn's page for starting a trade: fills in the title once, only for the buyer that was
  // clicked and only if the field is empty. Nothing is submitted.
  var titleWatch = null;
  function fillTradeTitle() {
    if (titleWatch) { titleWatch(); titleWatch = null; }
    if (!/\/trade\.php/i.test(location.pathname) || !/step=start/i.test(location.hash)) return;
    var note = store.get('tradeTitle', null), user = /userID=(\d+)/i.exec(location.hash);
    if (!note || !user || Number(user[1]) !== note.id || Date.now() - note.t > 10 * MIN) return;
    var attempt = function () {
      var box = document.querySelector('.init-trade .inputs textarea, .init-trade textarea, .init-trade input[name*="desc" i], #trade-container textarea[name*="desc" i], #trade-container input[name*="desc" i]');
      if (!box) return false;
      store.set('tradeTitle', null);
      if (box.value.trim()) return true; // never replace text that is already there
      var max = box.maxLength > 0 ? box.maxLength : Infinity;
      var text = note.title.length <= max ? note.title : note.short.slice(0, max);
      // The page may track the field itself, so set the value the way typing does
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value').set.call(box, text);
      ['input', 'change', 'keyup'].forEach(function (type) { box.dispatchEvent(new Event(type, { bubbles: true })); });
      return true;
    };
    if (attempt()) return;
    var observer = new MutationObserver(function () { if (attempt()) titleWatch(); });
    var timer = setTimeout(function () { if (titleWatch) titleWatch(); }, 20000);
    titleWatch = function () { observer.disconnect(); clearTimeout(timer); };
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // Profit of some lines, for the items with a known purchase price
  function profit(lines) {
    var known = lines.filter(function (l) { return l.cost; });
    return {
      value: known.length ? known.reduce(function (a, l) { return a + l.value - l.cost * l.qty; }, 0) : null,
      missing: lines.length - known.length
    };
  }

  var SORTS = {
    pctDesc: ['Buy % high to low', 'pct', -1],
    pctAsc: ['Buy % low to high', 'pct', 1],
    diffDesc: ['Difference high to low', 'diff', -1],
    diffAsc: ['Difference low to high', 'diff', 1],
    priceDesc: ['Buy price high to low', 'price', -1],
    mvDesc: ['Market value high to low', 'mv', -1],
    name: ['Name A to Z', 'name', 1]
  };

  function applyFilter(rows) {
    var f = S.filter, q = norm(f.q);
    var min = parsePercent(f.min), max = parsePercent(f.max), minMv = parseAmount(f.minMv);
    var out = rows.filter(function (r) {
      if (q && norm(r.name).indexOf(q) < 0) return false;
      if (f.type && r.type !== f.type) return false;
      if (min !== null && !(r.pct !== null && r.pct >= min)) return false;
      if (max !== null && !(r.pct !== null && r.pct <= max)) return false;
      if (minMv !== null && !(r.mv !== null && r.mv >= minMv)) return false;
      if (f.fav && S.itemFavs.indexOf(r.id) < 0) return false;
      if (S.compare && f.rel !== 'all' && r.rel !== f.rel) return false;
      return true;
    });
    var s = SORTS[f.sort] || SORTS.pctDesc;
    out.sort(function (a, b) {
      var x = a[s[1]], y = b[s[1]];
      if (x === null || y === null) { if (x !== y) return x === null ? 1 : -1; }
      else if (x !== y) return (typeof x === 'string' ? x.localeCompare(y) : x - y) * s[2];
      return a.name.localeCompare(b.name);
    });
    return out;
  }

  // ------------------------------------------------------------------ Interface

  var CSS = [
    ':host{all:initial}',
    '*{box-sizing:border-box}',
    '.root{--bg:#1d1f21;--panel:#26292c;--line:#3a3f43;--text:#eceeef;--mute:#a4acb2;--acc:#7fb4e6;--good:#83cf8b;--bad:#f0948a;--warn:#e6c067;font:14px/1.4 Arial,Helvetica,sans-serif;color:var(--text)}',
    'button,input,select,textarea{font:inherit;color:inherit}',
    'button{cursor:pointer}',
    '[hidden]{display:none!important}',
    ':focus-visible{outline:2px solid var(--acc);outline-offset:1px}',
    '.fab{position:fixed;z-index:999990;width:44px;height:44px;border-radius:50%;border:1px solid #5a6167;background:#26292c;color:#7fb4e6;font-size:20px;font-weight:700;line-height:1;padding:0;box-shadow:0 2px 8px #0008;touch-action:none;user-select:none;-webkit-user-select:none}',
    '.panel{position:fixed;z-index:999991;top:4vh;left:50%;transform:translateX(-50%);width:min(960px,96vw);height:90vh;display:flex;flex-direction:column;background:var(--bg);border:1px solid var(--line);border-radius:8px;box-shadow:0 8px 40px #000a;overflow:hidden}',
    '.head{display:flex;align-items:center;gap:8px;padding:8px 8px 0 16px}',
    '.head h1{font-size:16px;margin:0;flex:1}',
    '.icon{width:40px;height:40px;border:0;background:none;font-size:20px;color:var(--mute);border-radius:6px;padding:0;flex:none}',
    '.icon:hover{color:var(--text);background:#fff1}',
    '.icon.on{color:var(--warn)}',
    '.info span{display:inline-block;width:20px;height:20px;border:2px solid currentColor;border-radius:50%;font:700 13px/16px Arial,sans-serif;vertical-align:middle}',
    '.info.act{color:var(--acc)}',
    '.log{display:flex;gap:14px;padding:8px 0;border-bottom:1px solid #2c3033}.log b{flex:0 0 44px}.log ul{margin:0;padding-left:18px}',
    '.tabs{display:flex;padding:0 8px;border-bottom:1px solid var(--line);overflow-x:auto}',
    '.tabs button{border:0;background:none;padding:10px;color:var(--mute);border-bottom:2px solid transparent;white-space:nowrap}',
    '.tabs button[aria-selected=true]{color:var(--text);border-color:var(--acc)}',
    '.body{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:12px 16px 24px}',
    '.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}',
    '.grow{flex:1;min-width:180px}',
    'input[type=text],select,textarea{background:#141617;border:1px solid var(--line);border-radius:6px;padding:8px 10px;min-height:40px;width:100%;font-size:16px}',
    'textarea{min-height:200px;resize:vertical;font-family:monospace}',
    '[aria-invalid=true]{border-color:var(--bad)!important}',
    '.panel:focus{outline:none}',
    '.msg .bar{margin-top:8px}.msg+form{margin-top:10px}',
    '::placeholder{color:#858e94;opacity:1}',
    // Hidden input without a password field, so browsers do not offer to save the key as a password
    '.secret{-webkit-text-security:disc}.secret::placeholder{-webkit-text-security:none}',
    '@supports not (-webkit-text-security:disc){.secret:not(:placeholder-shown){color:transparent!important;caret-color:var(--text);text-shadow:0 0 9px var(--text)}.secret::selection{color:transparent}}',
    '.btn{min-height:40px;padding:0 14px;border-radius:6px;border:1px solid var(--line);background:var(--panel)}',
    '.btn:hover{border-color:#6a7278}',
    '.btn.main{background:#2c5f8d;border-color:#2c5f8d;color:#fff}',
    '.btn:disabled{opacity:.5;cursor:default}',
    '.msg{margin:12px 0 0;padding:10px 12px;border-radius:6px;border:1px solid var(--warn);background:#e6c06714}',
    '.msg.err{border-color:var(--bad);background:#f0948a14}',
    '.msg.ok{border-color:var(--good);background:#83cf8b14}',
    '.title{display:flex;align-items:center;gap:4px;margin-top:14px}',
    '.title h2{font-size:18px;margin:0;overflow-wrap:anywhere}',
    '.sub{color:var(--mute);font-size:13px;margin:0}',
    '.filters{display:grid;grid-template-columns:2fr 1.6fr 1fr 1fr 1fr;gap:8px;margin-top:12px}',
    '.f{display:block;font-size:12px;color:var(--mute)}',
    '.f input,.f select{margin-top:3px;color:var(--text)}',
    '.row2{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:end;margin-top:10px}',
    '.row2 .f{min-width:170px}',
    '.check{display:inline-flex;align-items:center;gap:8px;min-height:40px;cursor:pointer}',
    '.check input{width:18px;height:18px;margin:0;accent-color:#5a9bd5}',
    '.terms{min-height:28px;display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px;font-size:13px;color:var(--mute)}',
    '.terms button{border:1px solid var(--line);background:none;border-radius:14px;padding:4px 10px;min-height:28px;color:var(--text)}',
    '.sum{display:flex;flex-wrap:wrap;gap:4px 20px;margin:14px 0 6px;font-size:13px;color:var(--mute)}',
    '.sum b{color:var(--text)}',
    '.t{display:grid;gap:0 10px;align-items:center;font-variant-numeric:tabular-nums;grid-template-columns:32px minmax(140px,1fr) 120px 120px 84px}',
    '.t.cmp{grid-template-columns:32px minmax(130px,1fr) 110px 110px 76px 110px 76px 110px}',
    '.th{position:sticky;top:-12px;background:var(--bg);font-size:12px;color:var(--mute);padding:8px 0;border-bottom:1px solid var(--line);z-index:1}',
    '.th span:nth-child(n+3),.r .n{text-align:right}',
    '.r{padding:5px 0;border-bottom:1px solid #2c3033}',
    '.r .icon{width:32px;height:32px;font-size:16px}',
    '.nm{min-width:0;overflow-wrap:anywhere}',
    '.nm small{display:block;color:var(--mute);font-size:12px}',
    '.good{color:var(--good)}.bad{color:var(--bad)}',
    '.p{font-weight:700}',
    '.sellbar{position:sticky;bottom:-24px;background:var(--bg);padding:10px 0;z-index:1}.sellbar .msg{margin:0 0 10px}',
    '#sugg:not(:empty){border:1px solid var(--line);border-radius:6px;margin-top:4px;background:var(--panel);overflow:hidden}',
    '.hit{display:flex;justify-content:space-between;align-items:center;gap:10px;width:100%;min-height:42px;padding:6px 12px;border:0;border-bottom:1px solid var(--line);background:none;text-align:left}.hit:last-child{border-bottom:0}',
    '.hit small{color:var(--mute)}.hit[aria-selected=true],.hit:hover{background:#7fb4e626}',
    '.lots{margin-top:12px;border-top:1px solid #2c3033}',
    '.lot{display:grid;grid-template-columns:minmax(120px,1fr) 156px 190px 32px;gap:8px 12px;align-items:center;padding:7px 0;border-bottom:1px solid #2c3033}',
    '.lot .icon{width:32px;height:40px;font-size:16px}',
    '.step{display:flex}.step button{width:42px;min-height:40px;border:1px solid var(--line);background:var(--panel);font-size:18px;padding:0;flex:none}.step button:first-child{border-radius:6px 0 0 6px}.step button:last-child{border-radius:0 6px 6px 0}.step button:disabled{color:#5f676d;cursor:default}',
    '.step input{border-radius:0!important;border-left:0!important;border-right:0!important;text-align:center;padding:8px 4px!important}',
    '.paid{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--mute)}.paid span{white-space:nowrap}.paid input{color:var(--text)}',
    '.stockbar{justify-content:space-between;margin-top:12px}.stk{padding:0;font-size:12px}.stk.bad{color:var(--bad)}.lot .nm button{min-height:24px}',
    '.lotsum{justify-content:space-between;margin-top:6px}',
    '.plans{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:10px 0}',
    '.plan{text-align:left;padding:10px 12px;border:1px solid var(--line);border-radius:6px;background:var(--panel);display:flex;flex-direction:column;gap:2px}',
    '.plan[aria-pressed=true]{border-color:var(--acc);box-shadow:inset 0 0 0 1px var(--acc)}',
    '.plan span,.plan small{font-size:12px;color:var(--mute)}.plan em{font-style:normal;color:var(--good)}.plan b{font-size:16px}',
    '.buyer{border:1px solid var(--line);border-radius:6px;padding:10px 12px;margin-top:10px}',
    '.btop{display:flex;justify-content:space-between;gap:12px;padding-bottom:6px}.btop small{color:var(--mute)}',
    '.line{display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-top:1px solid #2c3033;font-variant-numeric:tabular-nums}',
    '.line small{display:block;font-size:12px;color:var(--mute)}.line small.good{color:var(--good)}.line small.bad{color:var(--bad)}.line .n{text-align:right;flex:none;max-width:55%}',
    '#sellres>h3{margin-top:20px}',
    '.buyer .bar{margin-top:8px}a.btn{display:inline-flex;align-items:center;color:var(--text);text-decoration:none}a.btn.main{color:#fff}',
    '.link{border:0;background:none;padding:4px;color:var(--acc);text-decoration:underline}',
    '#xcode,#icode{min-height:96px;font-size:14px;overflow-wrap:anywhere}',
    '.empty{padding:28px 0;color:var(--mute);text-align:center}',
    '.more{width:100%;margin-top:12px}',
    '.ent{display:flex;align-items:center;gap:4px;border-bottom:1px solid #2c3033}',
    '.ent .go{flex:1;text-align:left;border:0;background:none;padding:10px 4px;min-height:44px;overflow-wrap:anywhere}',
    '.ent .go:hover{background:#fff1}',
    '.ent small{color:var(--mute);margin-left:6px}',
    'h3{font-size:15px;margin:20px 0 6px}h3:first-child{margin-top:0}',
    '.body p{margin:6px 0 10px;max-width:70ch}',
    'a{color:var(--acc)}',
    '.tos{color:var(--text);border-collapse:collapse;width:100%;font-size:13px}',
    '.tos th,.tos td{border:1px solid var(--line);padding:7px 9px;text-align:left;vertical-align:top}',
    '.tos th{width:34%;color:var(--mute);font-weight:400}',
    '.onlysmall{display:none}',
    '@media(max-width:700px){',
    '.onlysmall{display:block;margin-left:auto}.filters.shut>:not(.keep),.row2.shut{display:none}',
    '.panel{top:0;left:0;transform:none;width:100vw;height:100vh;height:100dvh;border:0;border-radius:0}',
    '.body{padding:12px 12px 32px}',
    '.tabs button{padding:10px 8px}',
    '.filters{grid-template-columns:1fr 1fr 1fr}.filters .wide{grid-column:1/-1}',
    '.row2 .f{flex:1;min-width:140px}',
    '.th{display:none}',
    '.t,.t.cmp{grid-template-columns:32px 1fr 1fr 1fr;gap:2px 8px;padding:8px 0}',
    '.r .icon{grid-row:1/3}',
    '.nm{grid-column:2/-1}',
    '.r .n{text-align:left;font-size:13px}',
    '.r .n::before{content:attr(data-l);display:block;color:var(--mute);font-size:11px;font-weight:400}',
    '.t.cmp .icon{grid-row:1/4}',
    '.sellbar{bottom:-32px}',
    '.lot{grid-template-columns:minmax(0,1fr) auto}.lot .nm{grid-column:1/-1;grid-row:1;padding-right:40px}.lot .icon{grid-column:2;grid-row:1;justify-self:end}.lot .step{grid-row:2;grid-column:1;width:148px}.lot .paid{grid-row:2;grid-column:2;width:min(46vw,190px)}',
    '}'
  ].join('\n');

  var host = document.createElement('div');
  host.id = 'tplv-host';
  var shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<style>' + CSS + '</style><div class="root">' +
    '<button class="fab" type="button" aria-label="Open Pricelist Compare" title="Pricelist Compare">%</button>' +
    '<section class="panel" role="dialog" aria-label="Pricelist Compare" tabindex="-1" hidden></section></div>';
  // Keep Torn's keyboard shortcuts from firing while typing
  ['keydown', 'keyup', 'keypress'].forEach(function (type) {
    host.addEventListener(type, function (e) { e.stopPropagation(); });
  });
  document.body.appendChild(host);

  var fab = shadow.querySelector('.fab');
  var panel = shadow.querySelector('.panel');
  function $(sel) { return panel.querySelector(sel); }

  var TABS = [['list', 'Compare'], ['sell', 'Sell'], ['saved', 'Saved'], ['own', 'My list'], ['settings', 'Settings']];

  // Rebuilding the view removes the focused element. Put the focus and cursor back afterwards.
  function keepFocus(rebuild) {
    var a = shadow.activeElement, sel = '', range = null;
    if (!a || !panel.contains(a)) { rebuild(); return; }
    if (a.id) sel = '#' + a.id;
    else ['k', 'b', 'c', 'm', 's', 'a', 'v'].forEach(function (d) {
      if (a.dataset[d] !== undefined) sel += '[data-' + d + '="' + quoteAttr(a.dataset[d]) + '"]';
    });
    if (typeof a.selectionStart === 'number') range = [a.selectionStart, a.selectionEnd];
    rebuild();
    if (panel.hidden || (shadow.activeElement && panel.contains(shadow.activeElement))) return;
    var n = sel && $(sel);
    if (n && !n.disabled) {
      n.focus({ preventScroll: true });
      if (range && n.setSelectionRange) n.setSelectionRange(range[0], range[1]);
    }
    if (!shadow.activeElement) panel.focus({ preventScroll: true });
  }
  function quoteAttr(v) { return String(v).replace(/["\\]/g, '\\$&'); }

  function render() { keepFocus(rebuildPanel); }
  function rebuildPanel() {
    fab.hidden = S.open;
    panel.hidden = !S.open;
    if (!S.open) return;
    var oldBody = $('.body');
    var sameTab = panel.dataset.tab === S.tab;
    var scroll = oldBody && sameTab ? oldBody.scrollTop : 0;
    var typed = {};
    ['lid', 'oid', 'key', 'icode', 'lot'].forEach(function (id) { if (sameTab && $('#' + id)) typed[id] = $('#' + id).value; });
    panel.dataset.tab = S.tab;
    panel.innerHTML =
      '<div class="head"><h1>Pricelist Compare</h1><button class="icon info' + (S.tab === 'info' ? ' act' : '') + '" data-a="info" aria-expanded="' + (S.tab === 'info') + '" aria-label="Info" title="Info"><span>i</span></button><button class="icon" data-a="close" aria-label="Close">✕</button></div>' +
      '<div class="tabs" role="tablist">' + TABS.map(function (t) {
        return '<button role="tab" data-a="tab" data-v="' + t[0] + '" aria-selected="' + (S.tab === t[0]) + '">' + t[1] + '</button>';
      }).join('') + '</div><div class="body">' +
      { list: viewList, saved: viewSaved, own: viewOwn, settings: viewSettings, info: viewInfo, sell: viewSell }[S.tab]() + '</div>';
    Object.keys(typed).forEach(function (id) { if ($('#' + id)) $('#' + id).value = typed[id]; });
    if (S.tab === 'list') rebuildRows();
    $('.body').scrollTop = scroll;
  }

  function msgHtml() {
    var text = S.busy ? S.busyText || 'Loading data …' : S.msg && S.msg.text;
    if (!text) return '';
    return '<div class="msg ' + (S.busy ? 'ok' : S.msg.type) + '" role="status">' + esc(text) + '</div>';
  }
  function progress(text) {
    S.busyText = text;
    var box = $('.msg[role=status]');
    if (box) box.textContent = text;
  }

  function star(on, action, id, what) {
    return '<button class="icon' + (on ? ' on' : '') + '" data-a="' + action + '" data-v="' + esc(id) + '" aria-pressed="' + on + '" aria-label="' +
      esc(what) + (on ? ': remove from favourites' : ': add to favourites') + '">' + (on ? '★' : '☆') + '</button>';
  }

  // Filter fields hold free text; anything that is not a number is marked and ignored
  function badFilter(k) {
    var v = S.filter[k];
    return !!String(v).trim() && (k === 'minMv' ? parseAmount(v) : parsePercent(v)) === null;
  }
  function invalid(k) { return badFilter(k) ? ' aria-invalid="true"' : ''; }

  function pdaNotice() {
    if (!pdaUndecided()) return '';
    return '<div class="msg">Torn PDA offers its API key to this script. It adds item categories, player names and the number of items you own, stays on this device and is sent only to api.torn.com. The script also works without it.' +
      '<div class="bar"><button class="btn main" data-a="pdaYes">Use the key</button><button class="btn" data-a="pdaNo">Continue without</button><button class="btn" data-a="tab" data-v="settings">Details</button></div></div>';
  }

  var BASES = { market: 'Market value', avg: 'Bazaar average', low: 'Lowest bazaar' };
  function basisLabel() { return S.source === 'torn' ? BASES.market : BASES[S.basis] || BASES.market; }

  function viewList() {
    var dis = S.busy ? ' disabled' : '';
    var profile = profileIdFromUrl();
    var html = '<form class="bar" data-f="open"><input class="grow" style="width:auto" id="lid" type="text" autocomplete="off" aria-label="Pricelist" placeholder="Player ID or pricelist link">' +
      '<button class="btn main" type="submit"' + dis + '>Load</button>' +
      (profile ? '<button class="btn" type="button" data-a="open" data-v="' + profile + '"' + dis + '>Open profile [' + profile + ']</button>' : '') +
      '</form>' + pdaNotice() + msgHtml();
    var list = S.lists[S.current];
    if (!list) {
      if (S.favs.length || S.hist.length) html += '<h3>Quick select</h3>' + S.favs.concat(S.hist.filter(function (h) {
        return !S.favs.some(function (f) { return f.id === h.id; });
      })).slice(0, 8).map(function (e) { return entry(e, ''); }).join('');
      else html += '<p class="empty">Paste a link to a TornW3B pricelist above and tap Load.</p>';
      return html;
    }
    var f = S.filter, rows = buildRows(), types = {};
    rows.forEach(function (r) { (types[r.type] = types[r.type] || []).push(r); });
    if (f.type && !types[f.type]) f.type = '';
    var isFav = S.favs.some(function (x) { return x.id === S.current; });

    html += '<div class="title"><h2>' + esc(label(S.current)) + '</h2>' + star(isFav, 'favList', S.current, 'List') +
      '<button class="btn" style="margin-left:auto" data-a="refresh"' + dis + '>Refresh</button></div>' +
      '<p class="sub">Prices loaded ' + ago(list.t) + (values() ? ', market values ' + ago(values().t) + ' from ' + (S.source === 'torn' ? 'Torn' : 'TornW3B') : '') +
      ' · <a href="https://weav3r.dev/pricelist/' + S.current + '" target="_blank" rel="noopener">View on TornW3B</a></p>';

    var active = ['type', 'min', 'max', 'minMv'].filter(function (k) { return f[k]; }).length + (f.fav ? 1 : 0) + (S.compare && f.rel !== 'all' ? 1 : 0);
    html += '<div class="row2"><label class="check"><input type="checkbox" data-c="compare"' + (S.compare ? ' checked' : '') + dis + '>Compare with my list</label>' +
      '<button class="btn onlysmall" data-a="filters" aria-expanded="' + S.showFilters + '">Filter' + (active ? ' (' + active + ')' : '') + (S.showFilters ? ' ▴' : ' ▾') + '</button></div>';

    html += '<div class="filters' + (S.showFilters ? '' : ' shut') + '">' +
      '<label class="f wide keep">Search items<input id="q" type="text" autocomplete="off" value="' + esc(f.q) + '"></label>' +
      '<label class="f wide">Category<select data-k="type"><option value="">All categories</option>' +
      Object.keys(types).sort().map(function (t) {
        var m = median(types[t].map(function (r) { return r.pct; }).filter(function (v) { return v !== null; }));
        return '<option value="' + esc(t) + '"' + (f.type === t ? ' selected' : '') + '>' + esc(t) + ' (' + types[t].length + (m !== null ? ', Median ' + pct(m, 0) : '') + ')</option>';
      }).join('') + '</select></label>' +
      '<label class="f">Buy from %<input data-k="min" type="text" inputmode="decimal"' + invalid('min') + ' value="' + esc(f.min) + '"></label>' +
      '<label class="f">Buy up to %<input data-k="max" type="text" inputmode="decimal"' + invalid('max') + ' value="' + esc(f.max) + '"></label>' +
      '<label class="f">Min. value<input data-k="minMv" type="text"' + invalid('minMv') + ' placeholder="e.g. 10k" value="' + esc(f.minMv) + '"></label></div>';

    html += '<div class="terms" id="terms">' + termsHtml() + '</div>';

    html += '<div class="row2' + (S.showFilters ? '' : ' shut') + '"><label class="f">Sort by<select data-k="sort">' + Object.keys(SORTS).filter(function (k) {
      return S.compare || !/^diff/.test(k);
    }).map(function (k) { return '<option value="' + k + '"' + (f.sort === k ? ' selected' : '') + '>' + SORTS[k][0] + '</option>'; }).join('') + '</select></label>' +
      (S.source === 'w3b' ? '<label class="f">Percent based on<select data-b="basis">' + Object.keys(BASES).map(function (k) {
        return '<option value="' + k + '"' + (S.basis === k ? ' selected' : '') + '>' + BASES[k] + '</option>';
      }).join('') + '</select></label>' : '') +
      (S.compare ? '<label class="f">Comparison<select data-k="rel">' + [
        ['all', 'All items'], ['more', 'Other list pays more'], ['less', 'I pay more'], ['same', 'Same price'],
        ['onlyHis', 'Only in the other list'], ['onlyMine', 'Only in my list']
      ].map(function (o) { return '<option value="' + o[0] + '"' + (f.rel === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></label>' : '') +
      '<label class="check"><input type="checkbox" data-c="fav"' + (f.fav ? ' checked' : '') + '>Favourite items only</label>' +
      '<button class="btn" data-a="reset">Reset filters</button></div>';

    return html + '<div id="rows"></div>';
  }

  function termsHtml() {
    if (!S.terms.length) return '';
    return 'Recent searches: ' + S.terms.map(function (t) { return '<button data-a="term" data-v="' + esc(t) + '">' + esc(t) + '</button>'; }).join('') +
      '<button data-a="clearTerms" aria-label="Clear recent searches">✕</button>';
  }

  function renderRows() { keepFocus(rebuildRows); }
  function rebuildRows() {
    var box = $('#rows');
    if (!box) return;
    var rows = applyFilter(buildRows()), cmp = S.compare, base = basisLabel();
    var pcts = rows.map(function (r) { return r.pct; }).filter(function (v) { return v !== null; });
    var count = function (rel) { return rows.filter(function (r) { return r.rel === rel; }).length; };
    var html = '<div class="sum"><span><b>' + rows.length + '</b> items</span>' +
      (pcts.length ? '<span>Median buy <b>' + pct(median(pcts)) + '</b></span><span>At 100% or more: <b>' + pcts.filter(function (v) { return v >= 100; }).length + '</b></span>' : '') +
      (cmp ? '<span>Other list pays more: <b>' + count('more') + '</b></span><span>I pay more: <b>' + count('less') + '</b></span>' : '') +
      (['min', 'max', 'minMv'].some(badFilter) ? '<span class="bad">A filter value is not a number and is ignored</span>' : '') + '</div>';
    if (!rows.length) { box.innerHTML = html + '<p class="empty">No items match these filters.</p>'; return; }
    html += '<div class="t th' + (cmp ? ' cmp' : '') + '"><span></span><span>Item</span><span>' + base + '</span><span>Buy price</span><span>Buy %</span>' +
      (cmp ? '<span>My price</span><span>My %</span><span>Difference</span>' : '') + '</div>';
    html += rows.slice(0, S.limit).map(function (r) {
      var bulk = r.bulkQty && r.bulkPrice ? ' · from ' + esc(r.bulkQty) + ' pcs ' + money(r.bulkPrice) + (r.mv ? ' (' + pct(r.bulkPrice / r.mv * 100) + ')' : '') : '';
      var set = r.sum ? ' · ' + base.toLowerCase() + ' = sum of parts' : '';
      return '<div class="t r' + (cmp ? ' cmp' : '') + '">' + star(S.itemFavs.indexOf(r.id) >= 0, 'favItem', r.id, r.name) +
        '<div class="nm">' + esc(r.name) + '<small>' + esc(r.type) + set + bulk + '</small></div>' +
        '<div class="n" data-l="' + base + '">' + money(r.mv) + '</div><div class="n" data-l="Buy price">' + money(r.price) + '</div>' +
        '<div class="n p' + (r.pct !== null && r.pct >= 100 ? ' good' : '') + '" data-l="Buy %">' + pct(r.pct) + '</div>' +
        (cmp ? '<div class="n" data-l="My price">' + money(r.my) + '</div><div class="n" data-l="My %">' + pct(r.myPct) + '</div>' +
          '<div class="n p' + (r.diff > 0 ? ' good' : r.diff < 0 ? ' bad' : '') + '" data-l="Difference">' + signed(r.diff) + '</div>' : '') + '</div>';
    }).join('');
    if (rows.length > S.limit) html += '<button class="btn more" data-a="more">Show more (' + (rows.length - S.limit) + ')</button>';
    box.innerHTML = html;
  }

  function entry(e, removeAction) {
    var isFav = S.favs.some(function (f) { return f.id === e.id; });
    return '<div class="ent">' + star(isFav, 'favList', e.id, label(e.id)) +
      '<button class="go" data-a="open" data-v="' + esc(e.id) + '"' + (S.busy ? ' disabled' : '') + '>' + esc(e.name || label(e.id)) + '<small>[' + esc(e.id) + ']' + (e.t ? ' · ' + ago(e.t) : '') + '</small></button>' +
      (removeAction ? '<button class="icon" data-a="' + removeAction + '" data-v="' + esc(e.id) + '" aria-label="' + esc(label(e.id)) + ': remove">✕</button>' : '') + '</div>';
  }

  function viewSell() {
    migrateLot();
    var head = '<h3>Find the best buyers</h3>';
    if (!values()) {
      return head + '<p>The script looks up active buyers on TornW3B and bundles your items into as few trades as make sense. Load the item list once to get started.</p>' +
        '<button class="btn main" data-a="loadItems"' + (S.busy ? ' disabled' : '') + '>Load item list</button>' + msgHtml();
    }
    return head + '<div><input id="pick" type="text" role="combobox" aria-expanded="false" aria-controls="sugg" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Add an item" placeholder="Search an item to add, e.g. Panda" value="' + esc(S.pick) + '">' +
      '<div id="sugg" role="listbox" aria-label="Items">' + suggHtml() + '</div></div>' +
      '<div class="terms"><span>Quick add:</span><button data-a="addGroup" data-v="-2">Museum plushies</button><button data-a="addGroup" data-v="-1">Museum flowers</button>' +
      (S.itemFavs.length ? '<button data-a="addGroup" data-v="fav">My favourite items</button>' : '') +
      '<button data-a="togglePaste" aria-expanded="' + S.paste + '">Paste a list</button></div>' +
      (S.paste ? '<div style="margin-top:8px"><textarea id="lot" style="min-height:110px" aria-label="Item list" spellcheck="false" placeholder="Panda Plushie x40&#10;25 Xanax&#10;Peony 60 @ 54,500"></textarea><div class="bar" style="margin-top:8px"><button class="btn" data-a="addPaste">Add to list</button></div></div>' : '') +
      categorySelect() + '<div id="lotrows">' + lotHtml() + '</div>' +
      '<div class="row2"><label class="f">Extra trade must add<input id="gain" type="text"' + (badGain() ? ' aria-invalid="true"' : '') + ' value="' + esc(S.sell.minGain) + '"></label>' +
      '<label class="check"><input type="checkbox" data-c="skipLoss"' + (S.sell.skipLoss ? ' checked' : '') + '>Never sell below my price</label></div>' +
      '<label class="f" style="margin-top:10px">Trade title<input id="ttl" type="text" maxlength="200" placeholder="Empty = do not fill in a title" value="' + esc(S.sell.title) + '"></label>' +
      '<p class="sub" style="margin-top:4px">{items}, {total} and {buyer} are replaced when you tap Start trade.</p>' +
      '<div class="sellbar">' + msgHtml() + '<div class="bar"><button class="btn main" data-a="findBuyers"' + (S.busy ? ' disabled' : '') + '>Find buyers</button>' +
      (S.busy ? '<button class="btn" data-a="cancelSell">Cancel</button>' : '') + '</div></div><div id="sellres">' + (S.busy ? '' : sellResult()) + '</div>';
  }

  function categorySelect() {
    var cats = categories();
    if (!cats.size) return '';
    return '<label class="f" style="margin-top:10px;max-width:340px">Add a whole category<select id="cat"><option value="">Choose a category</option>' +
      Array.from(cats.keys()).sort().map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats.get(c).length + ')</option>'; }).join('') + '</select></label>';
  }

  function suggHtml() {
    if (!S.pick.trim()) return '';
    var hits = findItems(S.pick);
    if (!hits.length) return '<p class="sub" style="padding:10px">No item found.</p>';
    return hits.map(function (h, n) {
      return '<button type="button" class="hit" role="option" id="hit' + n + '" tabindex="-1" data-a="addItem" data-v="' + h.id + '" aria-selected="' + (n === S.hi) + '"><span>' + esc(h.name) + ' <small>' + esc(h.type === 'No category' ? '' : h.type) + '</small></span><small>' + money(h.mv || null) + '</small></button>';
    }).join('');
  }
  function renderSugg() {
    var box = $('#sugg'), input = $('#pick');
    if (!box) return;
    box.innerHTML = suggHtml();
    var on = !!box.querySelector('.hit');
    input.setAttribute('aria-expanded', on);
    if (on) input.setAttribute('aria-activedescendant', 'hit' + S.hi); else input.removeAttribute('aria-activedescendant');
  }

  function stockHtml(e) {
    if (stockState() !== 'on') return '';
    var n = stockFor(e);
    if (n === null) return S.stockBusy ? ' · loading stock …' : categoryOf(e.id) ? '' : ' · stock not available';
    return ' · <button class="link stk' + (e.qty > n ? ' bad' : '') + '" data-a="useStock" data-v="' + e.id + '" title="Use this quantity">' + (e.qty > n ? 'only ' : '') + n.toLocaleString('en-US') + ' in stock</button>';
  }

  // Line above the items: question, problem or age of the stock
  function stockBar() {
    var state = stockState(), btn = function (a, text, main) { return '<button class="btn' + (main ? ' main' : '') + '" data-a="' + a + '">' + text + '</button>'; };
    if (state === 'ask') return '<div class="msg">Show how many of each item you own and fill in the quantity? The script then uses your API key to read your inventory. The numbers stay on this device.<div class="bar">' + btn('stockYes', 'Show my stock', true) + btn('stockNo', 'No, thanks') + '</div></div>';
    if (state === 'low') return '<div class="msg">Your stock cannot be shown because this API key has too little access. It needs Minimal Access or higher.<div class="bar">' + btn('stockRetry', 'Try again') + '<button class="btn" data-a="tab" data-v="settings">Settings</button></div></div>';
    if (state === 'nokey') return '<p class="sub" style="margin-top:10px">Add a Torn API key with Minimal Access under <button class="link" data-a="tab" data-v="settings">Settings</button> to see how many of each item you own.</p>';
    if (state === 'off') return '';
    var times = S.sell.items.map(function (e) { return S.stock[categoryOf(e.id)]; }).filter(Boolean).map(function (x) { return x.at; });
    return (S.stockError ? '<div class="msg err">' + esc(S.stockError) + '</div>' : '') + '<div class="bar stockbar"><span class="sub">' +
      (S.stockBusy ? 'Loading your stock …' : times.length ? 'Your stock from ' + ago(Math.min.apply(null, times)) + '. Torn renews it every 15 minutes.' : 'Your stock is not loaded yet.') +
      '</span><button class="btn" data-a="refreshStock"' + (S.stockBusy ? ' disabled' : '') + '>Refresh stock</button></div>';
  }

  function lotHtml() {
    var items = S.sell.items;
    if (!items.length) return '<p class="empty">No items yet. Search above or use Quick add.</p>' + (S.lotNote ? '<p class="sub" role="status">' + esc(S.lotNote) + '</p>' : '') + (S.stockError ? '<div class="msg err">' + esc(S.stockError) + '</div>' : '') + (S.stockBusy ? '<p class="sub">Loading your stock …</p>' : '');
    var own = ownPrices(), market = getMarketMap(), worth = 0, count = 0;
    var rows = items.map(function (e) {
      var m = market.get(e.id), mv = m ? m.ref : 0, mine = own.get(e.id), name = esc(e.name);
      if (e.qty) { worth += mv * e.qty; count++; }
      return '<div class="lot"><div class="nm">' + name + '<small>' + (mv ? 'market value ' + money(mv) : 'no market value') + (SETS[e.id] ? ' per set' : '') + '<span id="s' + e.id + '">' + stockHtml(e) + '</span></small></div>' +
        '<div class="step"><button data-a="less" data-v="' + e.id + '" aria-label="One less ' + name + '"' + (e.qty ? '' : ' disabled') + '>−</button>' +
        '<input id="q' + e.id + '" type="text" inputmode="numeric" data-q="' + e.id + '" aria-label="Quantity of ' + name + '" placeholder="0" value="' + (e.qty || '') + '">' +
        '<button data-a="moreOf" data-v="' + e.id + '" aria-label="One more ' + name + '">+</button></div>' +
        (SETS[e.id] ? '<span class="paid"></span>' : '<label class="paid"><span>Paid each</span><input id="p' + e.id + '" type="text" data-p="' + e.id + '"' + (badPaid(e) ? ' aria-invalid="true"' : '') + ' aria-label="Price paid for each ' + name + '" placeholder="' + (mine ? mine.toLocaleString('en-US') : 'optional') + '" value="' + esc(e.paid) + '"></label>') +
        '<button class="icon" data-a="dropItem" data-v="' + e.id + '" aria-label="Remove ' + name + '">✕</button></div>';
    }).join('');
    return stockBar() + (S.lotNote ? '<p class="sub" role="status" style="margin-top:8px">' + esc(S.lotNote) + '</p>' : '') + '<div class="lots">' + rows + '</div><div class="bar lotsum"><span class="sub" id="lotsum">' + lotSum(count, worth) + '</span><span>' + (count && count < items.length ? '<button class="link" data-a="dropEmpty">Remove items without a quantity</button> ' : '') + '<button class="link" data-a="clearLot">Remove all</button></span></div>';
  }
  function lotSum(count, worth) { return count + (count === 1 ? ' item' : ' items') + ' with a quantity' + (worth ? ', market value ' + money(worth) : '') + (count > MAX_PER_MIN ? ', search takes about ' + Math.ceil(count / MAX_PER_MIN) + ' min' : ''); }
  function updateLotSum() {
    var market = getMarketMap(), worth = 0, count = 0;
    S.sell.items.forEach(function (e) { var m = market.get(e.id); if (e.qty) { count++; worth += (m ? m.ref : 0) * e.qty; } });
    if ($('#lotsum')) $('#lotsum').textContent = lotSum(count, worth);
    S.sell.items.forEach(function (e) { if ($('#s' + e.id)) $('#s' + e.id).innerHTML = stockHtml(e); });
  }
  // After changes to the list: rows and the hint that the suggestions are out of date
  function renderLot() {
    saveLot();
    keepFocus(function () { if ($('#lotrows')) $('#lotrows').innerHTML = lotHtml(); });
    var a = shadow.activeElement; // a quantity that was just filled in can be typed over
    if (a && a.dataset && a.dataset.q && lotEntry(a.dataset.q) && lotEntry(a.dataset.q).auto) a.select();
    renderSell();
  }
  function lotEntry(v) { return S.sell.items.filter(function (e) { return e.id === Number(v); })[0]; }

  function badGain() { return !!S.sell.minGain.trim() && parseAmount(S.sell.minGain) === null; }
  function renderSell() { keepFocus(function () { if ($('#sellres') && !S.busy) $('#sellres').innerHTML = sellResult(); }); }

  function profitHtml(p) {
    if (p.value === null) return '';
    return '<b class="' + (p.value < 0 ? 'bad' : 'good') + '">' + signed(p.value) + '</b> profit' + (p.missing ? ' (without ' + p.missing + (p.missing === 1 ? ' item' : ' items') + ' that have no price of yours)' : '');
  }

  function sellResult() {
    var data = S.sellData;
    if (!data) return '';
    var res = makePlans(data), skipped = S.skipped.length;
    var html = '<h3>Suggestions</h3><p class="sub">Prices ' + ago(data.t) + ' from TornW3B' + (data.key !== lotKey() ? '. <span class="bad">Your items have changed since then, search again to update.</span>' : '') +
      (skipped ? ' · ' + skipped + (skipped === 1 ? ' buyer' : ' buyers') + ' skipped <button class="link" data-a="unskip">Undo</button>' : '') + '</p>';
    if (!res.plans.length) return html + '<p class="empty">No active buyer pays ' + (S.sell.skipLoss ? 'your price or more' : 'for these items') + ' right now.</p>' + unsoldHtml(data, data.lot, res.buyers);
    var pick = S.sellPick >= 0 && S.sellPick < res.plans.length ? S.sellPick : res.pick;
    html += '<div class="plans" role="group" aria-label="Suggestions">' + res.plans.map(function (p, n) {
      var count = p.trades.length;
      return '<button class="plan" data-a="plan" data-v="' + n + '" aria-pressed="' + (n === pick) + '"><span>' + count + (count === 1 ? ' trade' : ' trades') + (n === res.pick ? ' · <em>recommended</em>' : '') + '</span><b>' + money(p.value) + '</b><small>' +
        (n ? '+' + money(p.value - res.plans[n - 1].value) + ' more' : 'one buyer') + (p.unsold.length ? ', ' + p.unsold.length + ' unsold' : '') + '</small></button>';
    }).join('') + '</div>';
    var plan = res.plans[pick];
    var sum = profitHtml(profit([].concat.apply([], plan.trades.map(function (t) { return t.lines; }))));
    if (sum) html += '<p>' + sum + '</p>';
    html += plan.trades.map(function (t) {
      var b = t.buyer, p = profitHtml(profit(t.lines));
      return '<section class="buyer"><div class="btop"><div><a href="https://www.torn.com/profiles.php?XID=' + esc(b.id) + '" target="_blank" rel="noopener"><b>' + esc(b.name || 'Player ' + b.id) + '</b></a> <small>[' + esc(b.id) + '] · rating ' + (b.rating > 0 ? '+' : '') + esc(b.rating) + (b.action ? ' · active ' + ago(b.action * 1000) : '') + '</small></div><b>' + money(t.value) + '</b></div>' +
        t.lines.map(function (l) {
          var each = l.value / l.qty, gain = l.cost ? l.value - l.cost * l.qty : null;
          return '<div class="line"><div>' + l.qty.toLocaleString('en-US') + ' × ' + esc(l.name) + '<small>' + money(each) + ' each' + (l.mv ? ' · ' + pct(each / l.mv * 100) + ' of market value' : '') + '</small></div>' +
            '<div class="n">' + money(l.value) + (gain !== null ? '<small class="' + (gain < 0 ? 'bad' : 'good') + '">' + signed(gain) + '</small>' : '') + '</div></div>';
        }).join('') + (p && plan.trades.length > 1 && t.lines.length > 1 ? '<p class="sub">' + p + '</p>' : '') +
        '<div class="bar"><a class="btn main" data-a="startTrade" data-v="' + esc(b.id) + '" title="' + esc(S.sell.title.trim() ? 'Trade title: ' + tradeTitle(t, false) : '') + '" href="https://www.torn.com/trade.php#step=start&amp;userID=' + esc(b.id) + '">Start trade</a>' +
        '<button class="btn" data-a="open" data-v="' + esc(b.id) + '">Pricelist</button><button class="btn" data-a="skipBuyer" data-v="' + esc(b.id) + '">Skip this buyer</button></div></section>';
    }).join('');
    return html + unsoldHtml(data, plan.unsold, res.buyers) +
      '<p class="sub" style="margin-top:14px">Buyers may limit quantities or run out of money. Agree on items and prices before you trade.</p>';
  }

  function unsoldHtml(data, items, all) {
    if (!items.length) return '';
    return '<h3>Not sold in this suggestion</h3>' + items.map(function (i) {
      var top = all.reduce(function (a, b) { var p = b.price[i.id]; return Math.max(a, p ? (p[1] && p[2] && i.qty >= p[1] ? p[2] : p[0]) : 0); }, 0);
      var why = !data.offers[i.id] ? 'not checked' : !top ? 'no active buyer found' : S.sell.skipLoss && i.cost > top ? 'best offer ' + money(top) + ', your price ' + money(i.cost) : 'other buyers pay up to ' + money(top);
      return '<div class="line"><div>' + i.qty.toLocaleString('en-US') + ' × ' + esc(i.name) + '</div><div class="n"><small>' + why + '</small></div></div>';
    }).join('');
  }

  function viewSaved() {
    return (S.transfer ? '' : msgHtml()) + '<h3>Favourites</h3>' +
      (S.favs.length ? S.favs.map(function (e) { return entry(e, ''); }).join('') : '<p class="sub">Tap the star on a pricelist to keep it here.</p>') +
      '<h3>History</h3>' +
      (S.hist.length ? S.hist.map(function (e) { return entry(e, 'delHist'); }).join('') + '<button class="btn more" data-a="clearHist">Clear history</button>'
        : '<p class="sub">Pricelists you load appear here automatically.</p>') + viewTransfer();
  }

  function viewTransfer() {
    var empty = !S.hist.length && !S.favs.length;
    var toggle = function (v, text, off) {
      return '<button class="btn" data-a="transfer" data-v="' + v + '" aria-expanded="' + (S.transfer === v) + '"' + (off ? ' disabled' : '') + '>' + text + '</button>';
    };
    var html = '<h3>Use on another device</h3><p>Copy your history and favourite pricelists as a code and paste it on the other device. The code does not contain your API key.</p>' +
      '<div class="bar">' + toggle('export', 'Export', empty) + toggle('import', 'Import') + '</div>';
    if (S.transfer === 'export' && !empty) {
      html += '<div style="margin-top:10px"><textarea id="xcode" readonly aria-label="Export code" spellcheck="false">' + esc(exportCode()) + '</textarea>' +
        '<div class="bar" style="margin-top:8px"><button class="btn main" data-a="copyCode">Copy code</button><span class="sub">' + S.hist.length + ' in history, ' + S.favs.length + ' favourites</span></div></div>';
    }
    if (S.transfer === 'import') {
      html += '<div style="margin-top:10px"><textarea id="icode" aria-label="Import code" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="Paste the code here"></textarea>' +
        '<div class="bar" style="margin-top:8px"><button class="btn main" data-a="importCode">Import</button><span class="sub">Adds to what is already saved here</span></div></div>';
    }
    return html + (S.transfer ? '<div id="tmsg">' + msgHtml() + '</div>' : '');
  }

  function viewOwn() {
    var o = S.own, dis = S.busy ? ' disabled' : '';
    var html = '<h3>Source of my prices</h3><div class="row2" style="margin-top:0">' +
      '<label class="check"><input type="radio" name="mode" data-m="w3b"' + (o.mode === 'w3b' ? ' checked' : '') + '>My TornW3B list</label>' +
      '<label class="check"><input type="radio" name="mode" data-m="text"' + (o.mode === 'text' ? ' checked' : '') + '>Prices I enter myself</label></div>' + msgHtml();
    if (o.mode === 'w3b') {
      return html + '<p>' + (o.id ? 'Saved: <b>' + esc(o.name || 'Player ' + o.id) + '</b> [' + o.id + ']' +
        (S.lists[o.id] ? ', ' + S.lists[o.id].rows.length + ' items, loaded ' + ago(S.lists[o.id].t) : '') : 'No list saved yet.') + '</p>' +
        '<form class="bar" data-f="own"><input class="grow" style="width:auto" id="oid" type="text" autocomplete="off" aria-label="My player ID" placeholder="My player ID or my list link">' +
        '<button class="btn main" type="submit"' + dis + '>Use this list</button><button class="btn" type="button" data-a="ownAuto"' + dis + '>Detect from API key</button></form>' +
        '<p class="sub" style="margin-top:12px">Your list must be public on TornW3B.</p>';
    }
    return html + '<p>One entry per line, as a price or as a percentage of the market value. A category name applies the percentage to the whole category; individual items take priority.</p>' +
      '<textarea id="otext" aria-label="My prices" spellcheck="false" placeholder="Plushie 102%&#10;Flower 101%&#10;Xanax 830000&#10;Feathery Hotel Coupon 13.4m">' + esc(S.draft === undefined ? o.text : S.draft) + '</textarea>' +
      '<div class="bar" style="margin-top:8px"><button class="btn main" data-a="saveText"' + dis + '>Save</button></div>';
  }

  function viewSettings() {
    var own = store.get('key', '');
    var status = own ? 'Your own key is saved (ends in ' + esc(own.slice(-3)) + ').' : getKey() ? 'The key from Torn PDA is being used.' : 'No key saved. ' + (S.source === 'torn' ? 'Torn as the source of market values needs one.' : 'The script works without one. A key adds item categories, player names and your item stock.');
    var block = activeBlock(getKey());
    var tos = [
      ['Data storage', 'Only locally on this device: settings, your API key, your own prices, items you want to sell, amounts of items you own, history, recent searches, favourites and cached prices'],
      ['Data sharing', 'None. TornW3B (weav3r.dev) receives requests for market values, for buyers of the items you search and for the player ID of a pricelist, never your key or quantities.'],
      ['Purpose of use', 'Fetch item categories and market values, show player names for pricelists, detect your own player ID, show how many of each item you own on the Sell tab'],
      ['Key storage and sharing', 'Only locally on this device, sent exclusively to api.torn.com'],
      ['Key access level', 'Public (torn: items, user: basic), Minimal for your item stock (user: inventory)']
    ];
    return '<h3>Source of market values</h3><div class="row2" style="margin-top:0">' +
      '<label class="check"><input type="radio" name="src" data-s="w3b"' + (S.source === 'w3b' ? ' checked' : '') + (S.busy ? ' disabled' : '') + '>TornW3B (no key needed, includes bazaar prices)</label>' +
      '<label class="check"><input type="radio" name="src" data-s="torn"' + (S.source === 'torn' ? ' checked' : '') + (S.busy ? ' disabled' : '') + '>Torn API (key needed)</label></div>' +
      '<label class="check"><input type="checkbox" data-c="setSum"' + (S.setSum || S.source === 'torn' ? ' checked' : '') + (S.source === 'torn' ? ' disabled' : '') + '>Value Flower and Plushie Set as the sum of their items</label>' +
      '<h3>Torn API key</h3><p>' + status + '</p>' +
      (isPdaKey() && !own ? '<label class="check"><input type="checkbox" data-c="pda"' + (getKey() ? ' checked' : '') + '>Use the key from Torn PDA</label>' : '') +
      (block ? '<div class="msg err">' + esc(blockText(block)) + (block.key ? '<div class="bar"><button class="btn" data-a="unblock">I fixed it, allow this key again</button></div>' : '') + '</div>' : '') + msgHtml() +
      '<form class="bar" data-f="key"><input class="grow secret" style="width:auto" id="key" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore maxlength="16" aria-label="API key" placeholder="16-character key">' +
      '<button class="btn main" type="submit">Save</button>' + (own ? '<button class="btn" type="button" data-a="delKey">Delete</button>' : '') + '</form>' +
      '<p class="sub" style="margin-top:10px"><a href="https://www.torn.com/preferences.php#tab=api" target="_blank" rel="noopener">Create a key in Torn</a>. A Public key is enough for prices, Minimal Access also shows how many of each item you own.</p>' +
      (getKey() ? '<label class="check"><input type="checkbox" data-c="stock"' + (store.get('stockOk', null) ? ' checked' : '') + '>Show my item stock on the Sell tab</label>' : '') +
      '<h3>How your key is used</h3><table class="tos">' + tos.map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td></tr>'; }).join('') + '</table>' +
      '<p class="sub" style="margin-top:10px">Pricelists and bazaar prices are provided by TornW3B: <a href="https://weav3r.dev/terms-of-service" target="_blank" rel="noopener">Terms of Service</a>, <a href="https://weav3r.dev/privacy-policy" target="_blank" rel="noopener">Privacy Policy</a></p>' +
      '<h3>Requests</h3><p>The script only requests data when you trigger it yourself. It performs no in-game actions and does not scrape Torn pages. After Start trade it only fills in the title on Torn\'s trade page, you start the trade yourself.</p>';
  }

  function viewInfo() {
    return '<h3>' + NAME + '</h3><table class="tos about"><tr><th scope="row">Version</th><td>' + VERSION + '</td></tr>' +
      '<tr><th scope="row">Author</th><td>' + AUTHOR + '</td></tr><tr><th scope="row">License</th><td>MIT</td></tr>' +
      '<tr><th scope="row">Price data</th><td><a href="https://weav3r.dev" target="_blank" rel="noopener">TornW3B</a> by Weav3r</td></tr></table>' +
      '<h3>Changelog</h3>' + CHANGELOG.map(function (c) {
        return '<div class="log"><b>' + c[0] + '</b><ul>' + c[1].map(function (t) { return '<li>' + t + '</li>'; }).join('') + '</ul></div>';
      }).join('') + '<p class="sub" style="margin-top:16px">Unofficial fan project, not affiliated with Torn or TornW3B.</p>';
  }

  // ------------------------------------------------------------------ Events

  var ACTIONS = {
    close: function () { S.open = false; render(); fab.focus(); },
    tab: function (v) { S.tab = v; S.msg = null; S.transfer = ''; store.set('sellTab', v === 'sell'); render(); },
    findBuyers: async function () {
      saveLot();
      await searchBuyers();
      if (S.open && S.tab === 'sell' && !S.msg && $('#sellres')) $('#sellres').scrollIntoView({ block: 'start' });
    },
    loadItems: function () { run(function () { return ensureMarket(false); }); },
    addItem: function (v) {
      var id = Number(v);
      S.lotNote = '';
      if (!lotEntry(id)) addToLot(id, 0, '');
      S.pick = ''; S.hi = 0;
      if ($('#pick')) $('#pick').value = '';
      fillStock(); renderSugg(); renderLot();
      var q = $('#q' + id);
      if (q) { q.focus(); q.select(); q.scrollIntoView({ block: 'nearest' }); }
      loadStock(false);
    },
    addGroup: function (v) {
      S.lotNote = '';
      (v === 'fav' ? S.itemFavs : SETS[v]).forEach(function (id) {
        if ((id > 0 || SETS[id]) && !lotEntry(id)) addToLot(id, 0, '');
      });
      fillStock(); renderLot(); loadStock(false);
    },
    togglePaste: function () { S.paste = !S.paste; render(); if (S.paste) $('#lot').focus(); },
    addPaste: function () {
      var res = parseLot($('#lot').value);
      res.items.forEach(function (e) { addToLot(e.id, e.qty, e.paid); });
      saveLot();
      S.msg = res.errors.length ? { type: 'warn', text: res.errors.slice(0, 5).join('. ') + '.' } : res.items.length ? null : { type: 'err', text: 'The list is empty.' };
      if (res.items.length && !res.errors.length) { S.paste = false; }
      render(); loadStock(false);
    },
    less: function (v) { var e = lotEntry(v); e.qty = Math.max(0, e.qty - 1); e.auto = false; renderLot(); },
    moreOf: function (v) { var e = lotEntry(v); e.qty++; e.auto = false; renderLot(); },
    useStock: function (v) { var e = lotEntry(v); e.qty = stockFor(e) || 0; e.auto = true; renderLot(); },
    refreshStock: function () { loadStock(true); },
    stockYes: function () { store.set('stockOk', true); loadStock(false); },
    stockNo: function () { store.set('stockOk', false); renderLot(); },
    stockRetry: function () { store.set('stockLow', ''); loadStock(true); },
    dropItem: function (v) { S.sell.items = S.sell.items.filter(function (e) { return e.id !== Number(v); }); renderLot(); },
    clearLot: function () { S.sell.items = []; S.lotNote = ''; renderLot(); },
    dropEmpty: function () { S.sell.items = S.sell.items.filter(function (e) { return e.qty; }); S.lotNote = ''; renderLot(); },
    cancelSell: function () { S.cancel = true; progress('Cancelling …'); },
    plan: function (v) { S.sellPick = Number(v); renderSell(); },
    // The link itself opens the page in this tab. The list and the suggestions are saved for afterwards.
    startTrade: function (v, e) {
      saveLot(); rememberTitle(Number(v));
      if (!e || e.ctrlKey || e.metaKey || e.shiftKey) return; // opened in another tab or window
      store.set('sellTab', true);
      S.open = false; render();
      setTimeout(fillTradeTitle, 50); // already on this buyer's trade page, where nothing reloads
    },
    skipBuyer: function (v) { S.skipped = S.skipped.concat(Number(v)); S.sellPick = -1; renderSell(); },
    unskip: function () { S.skipped = []; S.sellPick = -1; renderSell(); },
    info: function () {
      if (S.tab === 'info') S.tab = S.back;
      else { S.back = S.tab; S.tab = 'info'; }
      render();
    },
    open: function (v) { openList(Number(v), false); },
    refresh: function () { openList(S.current, true); },
    filters: function () { S.showFilters = !S.showFilters; render(); },
    more: function () { S.limit += PAGE; renderRows(); },
    reset: function () { S.filter = Object.assign({}, DEFAULT_FILTER); saveFilter(); render(); },
    term: function (v) { S.filter.q = v; saveFilter(); render(); },
    clearTerms: function () { S.terms = []; store.set('terms', []); render(); },
    favList: function (v) { toggleFavList(Number(v)); render(); },
    favItem: function (v) {
      sync();
      var id = Number(v), i = S.itemFavs.indexOf(id);
      if (i >= 0) S.itemFavs.splice(i, 1); else S.itemFavs.push(id);
      store.set('itemFavs', S.itemFavs);
      renderRows();
    },
    delHist: function (v) { sync(); S.hist = S.hist.filter(function (h) { return h.id !== Number(v); }); store.set('hist', S.hist); render(); },
    clearHist: function () { S.hist = []; store.set('hist', []); render(); },
    transfer: function (v) {
      sync(); S.msg = null; S.transfer = S.transfer === v ? '' : v; render();
      if (S.transfer) showTransfer();
    },
    copyCode: async function () {
      var box = $('#xcode'), ok = false;
      try { await navigator.clipboard.writeText(box.value); ok = true; } catch (e) { /* blocked or missing, e.g. in an app */ }
      if (!ok) {
        box.focus(); box.setSelectionRange(0, box.value.length);
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      }
      S.msg = ok ? { type: 'ok', text: 'Code copied. Paste it under Saved > Import on your other device.' }
        : { type: 'warn', text: 'Copying was blocked. The code is selected, please copy it by hand.' };
      render(); showTransfer();
      if (!ok && $('#xcode')) { $('#xcode').focus({ preventScroll: true }); $('#xcode').setSelectionRange(0, $('#xcode').value.length); }
    },
    importCode: function () {
      try {
        var added = importCode($('#icode').value);
        $('#icode').value = '';
        S.msg = {
          type: 'ok',
          text: added.hist || added.favs ? 'Import finished. Added to history: ' + added.hist + ', added to favourites: ' + added.favs + '.' : 'Import finished. Everything in this code was already saved here.'
        };
      } catch (e) { S.msg = { type: 'err', text: e.message }; }
      render(); showTransfer();
    },
    pdaYes: function () { store.set('pdaKey', true); allowStock(); run(function () { return ensureMarket(false); }); },
    pdaNo: function () { store.set('pdaKey', false); render(); },
    unblock: function () { clearKeyBlock(); S.msg = { type: 'ok', text: 'The key will be used again with your next request.' }; render(); },
    delKey: function () { store.set('key', ''); clearKeyBlock(); clearStock(); S.msg = { type: 'ok', text: 'Key deleted.' }; render(); },
    ownAuto: function () {
      run(async function () { var me = await fetchPlayer(null); await setOwnId(me.id, me.name); });
    },
    saveText: function () {
      var text = $('#otext').value;
      run(async function () {
        sync();
        S.own.mode = 'text'; S.own.text = text; store.set('own', S.own);
        S.draft = undefined;
        await ensureMarket(false);
        if (!values()) return; // keep the notice from ensureMarket
        var res = parseOwnText(text);
        S.msg = {
          type: res.errors.length || res.partial ? 'warn' : 'ok',
          text: res.prices.size + ' items saved.' + (res.errors.length ? ' ' + res.errors.slice(0, 5).join('. ') + (res.errors.length > 5 ? ' and ' + (res.errors.length - 5) + ' more.' : '.') : '') +
            (res.partial ? ' Without a Torn API key, Plushie and Flower only cover the museum set items.' : '')
        };
        checkCompare();
      });
    }
  };

  function showTransfer() { if ($('#tmsg')) $('#tmsg').scrollIntoView({ block: 'end' }); }

  async function setOwnId(id, name) {
    if (!id) throw new Error('The player ID could not be determined.');
    if (stale(S.lists[id], LIST_TTL, false)) await fetchList(id);
    sync();
    S.own.id = id; S.own.name = name || knownName(id); S.own.mode = 'w3b';
    store.set('own', S.own);
    if ($('#oid')) $('#oid').value = '';
    S.msg = { type: 'ok', text: 'Your list is saved (' + S.lists[id].rows.length + ' items).' };
    checkCompare();
  }
  function saveFilter() { S.limit = PAGE; store.set('filter', S.filter); }

  panel.addEventListener('click', function (e) {
    var el = e.target.closest('[data-a]');
    if (el && !el.disabled) ACTIONS[el.dataset.a](el.dataset.v, e);
  });

  panel.addEventListener('submit', function (e) {
    e.preventDefault();
    var kind = e.target.dataset.f;
    if (S.busy) return;
    if (kind === 'key') {
      var key = $('#key').value.trim();
      if (!/^[A-Za-z0-9]{16}$/.test(key)) S.msg = { type: 'err', text: 'An API key has exactly 16 letters and digits.' };
      else { store.set('key', key); clearKeyBlock(); clearStock(); allowStock(); $('#key').value = ''; S.msg = { type: 'ok', text: 'Key saved.' }; }
      render();
      return;
    }
    var id = parseListId($(kind === 'own' ? '#oid' : '#lid').value);
    if (!id) { S.msg = { type: 'err', text: 'Please enter a player ID or a link such as weav3r.dev/pricelist/4261472.' }; render(); return; }
    if (kind === 'own') run(function () { return setOwnId(id, ''); });
    else { $('#lid').value = ''; openList(id, false); }
  });

  // Leaving the search field updates the recent searches. Without this, a click on one of them gets lost.
  panel.addEventListener('mousedown', function (e) { if (e.target.closest('#terms')) e.preventDefault(); });

  // Middle click opens the trade in a new tab
  panel.addEventListener('auxclick', function (e) {
    var el = e.target.closest('[data-a=startTrade]');
    if (el) ACTIONS.startTrade(el.dataset.v);
  });

  var typing;
  panel.addEventListener('input', function (e) {
    var el = e.target;
    if (el.id === 'otext') S.draft = el.value;
    if (el.id === 'pick') { S.pick = el.value; S.hi = 0; renderSugg(); return; }
    if (el.id === 'gain' || el.id === 'ttl' || el.dataset.q || el.dataset.p) {
      if (el.id === 'ttl') S.sell.title = el.value;
      else if (el.id === 'gain') { S.sell.minGain = el.value; S.sellPick = -1; el.setAttribute('aria-invalid', badGain()); }
      else if (el.dataset.q) {
        var qty = parseAmount(el.value) || 0, row = lotEntry(el.dataset.q);
        row.qty = Math.min(qty, 1e7); row.auto = false;
        el.setAttribute('aria-invalid', !!el.value.trim() && !qty && parseAmount(el.value) === null);
        el.parentNode.firstChild.disabled = !row.qty;
        updateLotSum();
      } else {
        var paid = lotEntry(el.dataset.p);
        paid.paid = el.value;
        el.setAttribute('aria-invalid', badPaid(paid));
      }
      clearTimeout(typing);
      typing = setTimeout(function () { saveLot(); renderSell(); }, 250);
      return;
    }
    var key = el.id === 'q' ? 'q' : el.tagName === 'INPUT' ? el.dataset.k : null;
    if (!key) return;
    S.filter[key] = el.value;
    if (key !== 'q') el.setAttribute('aria-invalid', badFilter(key));
    clearTimeout(typing);
    typing = setTimeout(function () { saveFilter(); renderRows(); }, 150);
  });
  panel.addEventListener('change', function (e) {
    var el = e.target;
    if (el.id === 'q') {
      // only remember once the search field is left or confirmed
      rememberTerm(el.value);
      // after a click that may be in progress has landed
      setTimeout(function () { if ($('#terms')) $('#terms').innerHTML = termsHtml(); }, 300);
    } else if (el.id === 'cat') {
      var cat = el.value;
      el.value = '';
      if (cat) addCategory(cat);
    } else if (el.tagName === 'SELECT' && el.dataset.k) {
      S.filter[el.dataset.k] = el.value; saveFilter(); renderRows();
    } else if (el.dataset.c === 'fav') {
      S.filter.fav = el.checked; saveFilter(); renderRows();
    } else if (el.dataset.c === 'skipLoss') {
      S.sell.skipLoss = el.checked; S.sellPick = -1; store.set('sell', S.sell); renderSell();
    } else if (el.dataset.c === 'setSum') {
      S.setSum = el.checked; store.set('setSum', S.setSum); marketMap = null; render();
    } else if (el.dataset.c === 'pda') {
      store.set('pdaKey', el.checked); clearStock(); render();
    } else if (el.dataset.c === 'stock') {
      store.set('stockOk', el.checked); if (!el.checked) clearStock(); render();
    } else if (el.dataset.c === 'compare') {
      if (!el.checked) { setCompare(false); render(); return; }
      run(async function () { await ensureOwn(false); setCompare(true); });
    } else if (el.dataset.b) {
      S.basis = el.value; store.set('basis', S.basis); marketMap = null; render();
    } else if (el.dataset.s) {
      S.source = el.dataset.s; store.set('source', S.source); marketMap = null;
      run(async function () {
        await ensureMarket(false);
        if (!S.msg) S.msg = { type: 'ok', text: 'Market values now come from ' + (S.source === 'torn' ? 'Torn.' : 'TornW3B.') };
      });
    } else if (el.dataset.m) {
      sync();
      S.own.mode = el.dataset.m; store.set('own', S.own); S.msg = null;
      checkCompare();
      render();
    }
  });
  panel.addEventListener('keydown', function (e) {
    var el = e.target;
    if (el.id === 'pick' && S.pick) {
      var hits = findItems(S.pick);
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (hits.length) S.hi = (S.hi + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
        renderSugg();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (hits[S.hi]) ACTIONS.addItem(hits[S.hi].id);
      } else if (e.key === 'Escape') {
        S.pick = ''; el.value = ''; renderSugg();
      }
      if (e.key === 'Escape') return;
    } else if (e.key === 'Enter' && el.dataset && el.dataset.q) {
      $('#pick').focus(); // on to the next item
    }
    if (e.key === 'Escape') ACTIONS.close();
  });

  function openPanel() {
    S.open = true;
    sync(); syncCaches(); checkCompare();
    if (S.source === 'torn' && !getKey() && !S.msg) S.msg = { type: 'warn', text: 'The script needs a Torn API key to calculate percentages (Public access is enough). Add one under Settings, or switch the source to TornW3B there.' };
    render();
    panel.focus({ preventScroll: true }); // so that Escape works right away
  }

  // Draggable button, position saved as a fraction of the window
  var pos = store.get('pos', { x: 1, y: 0.62 }), drag = null, moved = false;
  function placeFab() {
    fab.style.left = Math.round(8 + pos.x * Math.max(0, window.innerWidth - 60)) + 'px';
    fab.style.top = Math.round(8 + pos.y * Math.max(0, window.innerHeight - 60)) + 'px';
  }
  fab.addEventListener('pointerdown', function (e) {
    var r = fab.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY };
    moved = false;
    fab.setPointerCapture(e.pointerId);
  });
  fab.addEventListener('pointermove', function (e) {
    if (!drag) return;
    if (!moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    moved = true;
    var clamp = function (v) { return Math.min(1, Math.max(0, v)); };
    pos = { x: clamp((e.clientX - drag.dx - 8) / Math.max(1, window.innerWidth - 60)), y: clamp((e.clientY - drag.dy - 8) / Math.max(1, window.innerHeight - 60)) };
    placeFab();
  });
  fab.addEventListener('pointerup', function () { drag = null; if (moved) store.set('pos', pos); });
  fab.addEventListener('pointercancel', function () { drag = null; });
  fab.addEventListener('click', function () { if (moved) { moved = false; return; } openPanel(); });
  window.addEventListener('resize', placeFab);
  window.addEventListener('hashchange', fillTradeTitle);
  fillTradeTitle();
  placeFab();

  if (typeof GM_registerMenuCommand === 'function') {
    try { GM_registerMenuCommand('Open Pricelist Compare', openPanel); } catch (e) { /* not available everywhere */ }
  }
})();
