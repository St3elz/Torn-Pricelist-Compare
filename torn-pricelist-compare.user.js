// ==UserScript==
// @name         Torn Pricelist Compare
// @namespace    torn-pricelist-compare
// @version      1.2.2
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
 * - No Torn pages are scraped, no in-game actions are performed, nothing is clicked
 *   or filled in automatically. Only the address of the current page is read, to
 *   suggest the player ID when a profile is open.
 * - Every request is triggered by a click. There is no background polling.
 * - The API key (Public access is enough) stays local and is sent only to api.torn.com.
 */

(function () {
  'use strict';

  if (window.top !== window.self) return;
  if (/sid=attack/i.test(location.search)) return; // stay out of the way during attacks
  if (document.getElementById('tplv-host')) return;

  // ---------------------------------------------------------------- Constants

  var NAME = 'Torn Pricelist Compare';
  var VERSION = '1.2.2';       // keep in sync with @version
  var AUTHOR = 'St3elz';
  var CHANGELOG = [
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
    current: store.get('current', null),         // player ID of the open list
    filter: Object.assign({}, DEFAULT_FILTER, store.get('filter', {})),
    limit: PAGE,
    showFilters: false,                          // only relevant on narrow screens
    source: store.get('source', 'w3b'),          // market values from: w3b | torn
    basis: store.get('basis', 'market'),         // market | avg | low (avg and low: TornW3B only)
    w3b: store.get('w3b', null),                 // {t, rows:[[id,name,market,bazaarAvg,bazaarLow]]}
    market: store.get('market', null),           // Torn items {t, rows:[[id,name,type,value]]}
    lists: store.get('lists', {}),               // id -> {t, rows:[[id,name,price,bulkQty,bulkPrice]]}
    favs: store.get('favs', []),                 // [{id,name}]
    hist: store.get('hist', []),                 // [{id,name,t}]
    itemFavs: store.get('itemFavs', []),
    terms: store.get('terms', []),
    own: store.get('own', { mode: 'w3b', id: null, name: '', text: '' })
  };
  var marketMap = null;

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
  function norm(s) { return String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }

  // Amount from user input: "830,000" "10k" "13.4m"
  function parseAmount(text) {
    var m = /^\s*\$?\s*([\d.,\s]+?)\s*([kmb])?\s*$/i.exec(String(text || ''));
    if (!m) return null;
    var num = m[1].replace(/\s/g, '').replace(/,(?=\d{3}(?!\d))/g, ''); // thousands separators
    var mult = m[2] ? { k: 1e3, m: 1e6, b: 1e9 }[m[2].toLowerCase()] : 1;
    var value = m[2] ? parseFloat(num.replace(',', '.')) : parseInt(num.replace(/[.,]/g, ''), 10);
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

  var stamps = store.get('stamps', []);
  function budget() {
    var now = Date.now();
    stamps = stamps.filter(function (t) { return now - t < MIN; });
    if (stamps.length >= MAX_PER_MIN) throw new Error('Too many requests in a short time. Please wait a minute.');
    stamps.push(now);
    store.set('stamps', stamps);
  }

  function isPdaKey() { return /^[A-Za-z0-9]{16}$/.test(PDA_KEY); }
  function getKey() { return store.get('key', '') || (isPdaKey() ? PDA_KEY : ''); }

  var TORN_ERRORS = {
    1: 'No API key has been saved.',
    2: 'The API key is invalid. Please enter it again in Settings.',
    5: 'The Torn API request limit has been reached. Please wait a minute.',
    6: 'This player ID does not exist.',
    8: 'Torn has temporarily blocked your IP address from the API. Please try again later.',
    9: 'The Torn API is currently disabled. Please try again later.',
    10: 'The key is blocked because its owner is in federal jail.',
    13: 'The key is temporarily disabled due to inactivity.',
    16: 'The access level of this key is too low. At least Public is required.',
    18: 'The key is paused. You can reactivate it in your Torn settings.'
  };

  async function tornApi(path) {
    var key = getKey();
    if (!key) throw new Error(TORN_ERRORS[1]);
    // Never resend a rejected key, repeated use can lead to an IP ban.
    if (store.get('badKey', '') === key) throw new Error(TORN_ERRORS[2]);
    if (Date.now() < store.get('pauseUntil', 0)) throw new Error(TORN_ERRORS[5]);
    budget();
    var res = await httpGet('https://api.torn.com/v2/' + path + (path.indexOf('?') < 0 ? '?' : '&') + 'comment=PriceComp',
      { Authorization: 'ApiKey ' + key, Accept: 'application/json' });
    var data;
    try { data = JSON.parse(res.text); } catch (e) { throw new Error('The Torn API returned an unreadable response (status ' + res.status + ').'); }
    if (data && data.error) {
      var code = data.error.code;
      if (code === 2) store.set('badKey', key);
      if (code === 5 || code === 8) store.set('pauseUntil', Date.now() + (code === 8 ? 5 : 1) * MIN);
      throw new Error(TORN_ERRORS[code] || 'Torn API error ' + code + ': ' + data.error.error);
    }
    return data;
  }

  async function fetchMarket() {
    var data = await tornApi('torn/items');
    var rows = (Array.isArray(data.items) ? data.items : []).map(function (i) {
      return [i.id, i.name, i.type || 'Other', (i.value && i.value.market_price) || 0];
    });
    if (!rows.length) throw new Error('The Torn API returned no items.');
    S.market = { t: Date.now(), rows: rows };
    marketMap = null;
    store.set('market', S.market);
  }

  async function fetchPlayer(id) {
    var data = await tornApi('user' + (id ? '/' + id : '') + '?selections=basic');
    var p = data.profile || data.basic || data;
    return { id: p.id || p.player_id, name: p.name || '' };
  }

  async function w3bApi(path, notFound) {
    budget();
    var res = await httpGet('https://weav3r.dev/api/' + path, { Accept: 'application/json' });
    if (res.status === 404 && notFound) throw new Error(notFound);
    if (res.status === 429) throw new Error('TornW3B is limiting requests right now. Please wait a minute.');
    var data;
    try { data = JSON.parse(res.text); } catch (e) { data = null; }
    if (res.status !== 200 || !data) throw new Error('TornW3B is currently unavailable (status ' + res.status + ').');
    return data;
  }

  async function fetchW3bMarket() {
    var data = await w3bApi('marketplace');
    var rows = (Array.isArray(data.items) ? data.items : []).map(function (i) {
      return [i.item_id, i.item_name, i.market_price || 0, i.bazaar_average || 0, i.lowest_price || 0];
    });
    if (!rows.length) throw new Error('TornW3B returned no market values.');
    S.w3b = { t: Date.now(), rows: rows };
    marketMap = null;
    store.set('w3b', S.w3b);
  }

  async function fetchList(id) {
    var data = await w3bApi('pricelist/' + id, 'Player ' + id + ' has no public pricelist on TornW3B.');
    if (!Array.isArray(data)) throw new Error('TornW3B returned an unexpected response.');
    // A price of 0 means the item is listed but not being bought.
    var rows = data.filter(function (i) { return i.buyPrice > 0; }).map(function (i) {
      return [i.itemId, i.name, i.buyPrice, i.bulkThreshold || 0, i.bulkBuyPrice || 0];
    });
    if (!rows.length) throw new Error('The pricelist of player ' + id + ' is empty or not public.');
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

  async function run(task) {
    if (S.busy) return;
    S.busy = true; S.msg = null; render();
    try { await task(); }
    catch (e) { S.msg = { type: 'err', text: e.message || String(e) }; }
    S.busy = false; render();
  }

  function values() { return S.source === 'torn' ? S.market : S.w3b; }

  // Market values may be missing: the list is then shown without percentages.
  async function ensureMarket(force) {
    var torn = S.source === 'torn';
    try {
      if (torn) { if (stale(S.market, MARKET_TTL, force)) await fetchMarket(); }
      else if (stale(S.w3b, LIST_TTL, force)) await fetchW3bMarket();
    } catch (e) {
      S.msg = {
        type: 'warn',
        text: (values() ? 'Market values are out of date (loaded ' + ago(values().t) + '). ' : 'No market values, so no percentages. ') + e.message
      };
      return;
    }
    // TornW3B has no item categories. With a key they come from Torn, about once a week.
    if (!torn && getKey() && stale(S.market, TYPES_TTL, false)) {
      try { await fetchMarket(); }
      catch (e) { if (!S.market) S.msg = { type: 'warn', text: 'Item categories could not be loaded. ' + e.message }; }
    }
  }
  async function ensureOwn(force) {
    if (S.own.mode === 'text') {
      if (!S.own.text.trim()) throw new Error('Your own list is still empty. Fill it in under My list.');
      return;
    }
    if (!S.own.id) throw new Error('You have not set up your own list yet. You can do that under My list.');
    if (stale(S.lists[S.own.id], LIST_TTL, force)) await fetchList(S.own.id);
  }

  function openList(id, force) {
    return run(async function () {
      S.tab = 'list';
      if (stale(S.lists[id], LIST_TTL, force)) await fetchList(id);
      if (S.current !== id) S.limit = PAGE;
      S.current = id;
      store.set('current', id);
      await ensureMarket(force);
      var name = knownName(id);
      if (!name && getKey()) {
        try { name = (await fetchPlayer(id)).name; } catch (e) { /* the name is optional */ }
      }
      S.hist = [{ id: id, name: name, t: Date.now() }].concat(S.hist.filter(function (h) { return h.id !== id; })).slice(0, MAX_HISTORY);
      store.set('hist', S.hist);
      if (S.compare) {
        try { await ensureOwn(force); }
        catch (e) { setCompare(false); S.msg = { type: 'warn', text: e.message }; }
      }
    });
  }

  function setCompare(on) {
    S.compare = on;
    store.set('compare', on);
    if (!on) {
      S.filter.rel = 'all';
      if (/^diff/.test(S.filter.sort)) S.filter.sort = 'pctDesc';
      store.set('filter', S.filter);
    }
  }

  function toggleFavList(id) {
    var has = S.favs.some(function (f) { return f.id === id; });
    S.favs = has ? S.favs.filter(function (f) { return f.id !== id; }) : S.favs.concat([{ id: id, name: knownName(id) }]);
    store.set('favs', S.favs);
  }

  function rememberTerm(term) {
    term = term.trim();
    if (term.length < 2) return;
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
        if (set[k] || !parts.every(function (p) { return p && p[k]; })) return;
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
      var m = /^\s*(.+?)[\s;:=]+\$?([\d.,]+)\s*(%|[kmb])?\s*$/i.exec(line);
      var isPct = m && m[3] === '%';
      var amount = m ? (isPct ? parsePercent(m[2]) : parseAmount(m[2] + (m[3] || ''))) : null;
      if (amount === null || amount <= 0) { errors.push('Line ' + (index + 1) + ': no price recognised'); return; }
      var name = norm(m[1]);
      if (byName.has(name)) itemRules.push([byName.get(name), amount, isPct]);
      else if (byType.has(name) && isPct) byType.get(name).forEach(function (id) { typeRules.push([id, amount, true]); });
      else errors.push('Line ' + (index + 1) + ': ' + m[1].trim() + ' not found');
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
    '.terms{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px;font-size:13px;color:var(--mute)}',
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
    '}'
  ].join('\n');

  var host = document.createElement('div');
  host.id = 'tplv-host';
  var shadow = host.attachShadow({ mode: 'open' });
  shadow.innerHTML = '<style>' + CSS + '</style><div class="root">' +
    '<button class="fab" type="button" aria-label="Open Pricelist Compare" title="Pricelist Compare">%</button>' +
    '<section class="panel" role="dialog" aria-label="Pricelist Compare" hidden></section></div>';
  // Keep Torn's keyboard shortcuts from firing while typing
  ['keydown', 'keyup', 'keypress'].forEach(function (type) {
    host.addEventListener(type, function (e) { e.stopPropagation(); });
  });
  document.body.appendChild(host);

  var fab = shadow.querySelector('.fab');
  var panel = shadow.querySelector('.panel');
  function $(sel) { return panel.querySelector(sel); }

  var TABS = [['list', 'Compare'], ['saved', 'Saved'], ['own', 'My list'], ['settings', 'Settings']];

  function render() {
    fab.hidden = S.open;
    panel.hidden = !S.open;
    if (!S.open) return;
    var oldBody = $('.body');
    var sameTab = panel.dataset.tab === S.tab;
    var scroll = oldBody && sameTab ? oldBody.scrollTop : 0;
    var typed = $('#lid') ? $('#lid').value : '';
    panel.dataset.tab = S.tab;
    panel.innerHTML =
      '<div class="head"><h1>Pricelist Compare</h1><button class="icon info' + (S.tab === 'info' ? ' act' : '') + '" data-a="info" aria-expanded="' + (S.tab === 'info') + '" aria-label="Info" title="Info"><span>i</span></button><button class="icon" data-a="close" aria-label="Close">✕</button></div>' +
      '<div class="tabs" role="tablist">' + TABS.map(function (t) {
        return '<button role="tab" data-a="tab" data-v="' + t[0] + '" aria-selected="' + (S.tab === t[0]) + '">' + t[1] + '</button>';
      }).join('') + '</div><div class="body">' +
      { list: viewList, saved: viewSaved, own: viewOwn, settings: viewSettings, info: viewInfo }[S.tab]() + '</div>';
    if ($('#lid') && typed && sameTab) $('#lid').value = typed;
    if (S.tab === 'list') renderRows();
    $('.body').scrollTop = scroll;
  }

  function msgHtml() {
    var text = S.busy ? 'Loading data …' : S.msg && S.msg.text;
    if (!text) return '';
    return '<div class="msg ' + (S.busy ? 'ok' : S.msg.type) + '" role="status">' + esc(text) + '</div>';
  }

  function star(on, action, id, what) {
    return '<button class="icon' + (on ? ' on' : '') + '" data-a="' + action + '" data-v="' + id + '" aria-pressed="' + on + '" aria-label="' +
      esc(what) + (on ? ': remove from favourites' : ': add to favourites') + '">' + (on ? '★' : '☆') + '</button>';
  }

  var BASES = { market: 'Market value', avg: 'Bazaar average', low: 'Lowest bazaar' };
  function basisLabel() { return S.source === 'torn' ? BASES.market : BASES[S.basis] || BASES.market; }

  function viewList() {
    var dis = S.busy ? ' disabled' : '';
    var profile = profileIdFromUrl();
    var html = '<form class="bar" data-f="open"><input class="grow" style="width:auto" id="lid" type="text" autocomplete="off" aria-label="Pricelist" placeholder="Player ID or pricelist link">' +
      '<button class="btn main" type="submit"' + dis + '>Load</button>' +
      (profile ? '<button class="btn" type="button" data-a="open" data-v="' + profile + '"' + dis + '>Open profile [' + profile + ']</button>' : '') +
      '</form>' + msgHtml();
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
      '<label class="f">Buy from %<input data-k="min" type="text" inputmode="decimal" value="' + esc(f.min) + '"></label>' +
      '<label class="f">Buy up to %<input data-k="max" type="text" inputmode="decimal" value="' + esc(f.max) + '"></label>' +
      '<label class="f">Min. value<input data-k="minMv" type="text" placeholder="e.g. 10k" value="' + esc(f.minMv) + '"></label></div>';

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

  function renderRows() {
    var box = $('#rows');
    if (!box) return;
    var rows = applyFilter(buildRows()), cmp = S.compare, base = basisLabel();
    var pcts = rows.map(function (r) { return r.pct; }).filter(function (v) { return v !== null; });
    var count = function (rel) { return rows.filter(function (r) { return r.rel === rel; }).length; };
    var html = '<div class="sum"><span><b>' + rows.length + '</b> items</span>' +
      (pcts.length ? '<span>Median buy <b>' + pct(median(pcts)) + '</b></span><span>At 100% or more: <b>' + pcts.filter(function (v) { return v >= 100; }).length + '</b></span>' : '') +
      (cmp ? '<span>Other list pays more: <b>' + count('more') + '</b></span><span>I pay more: <b>' + count('less') + '</b></span>' : '') + '</div>';
    if (!rows.length) { box.innerHTML = html + '<p class="empty">No items match these filters.</p>'; return; }
    html += '<div class="t th' + (cmp ? ' cmp' : '') + '"><span></span><span>Item</span><span>' + base + '</span><span>Buy price</span><span>Buy %</span>' +
      (cmp ? '<span>My price</span><span>My %</span><span>Difference</span>' : '') + '</div>';
    html += rows.slice(0, S.limit).map(function (r) {
      var bulk = r.bulkQty && r.bulkPrice ? ' · from ' + r.bulkQty + ' pcs ' + money(r.bulkPrice) + (r.mv ? ' (' + pct(r.bulkPrice / r.mv * 100) + ')' : '') : '';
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
      '<button class="go" data-a="open" data-v="' + e.id + '"' + (S.busy ? ' disabled' : '') + '>' + esc(e.name || label(e.id)) + '<small>[' + e.id + ']' + (e.t ? ' · ' + ago(e.t) : '') + '</small></button>' +
      (removeAction ? '<button class="icon" data-a="' + removeAction + '" data-v="' + e.id + '" aria-label="' + esc(label(e.id)) + ': remove">✕</button>' : '') + '</div>';
  }

  function viewSaved() {
    return msgHtml() + '<h3>Favourites</h3>' +
      (S.favs.length ? S.favs.map(function (e) { return entry(e, ''); }).join('') : '<p class="sub">Tap the star on a pricelist to keep it here.</p>') +
      '<h3>History</h3>' +
      (S.hist.length ? S.hist.map(function (e) { return entry(e, 'delHist'); }).join('') + '<button class="btn more" data-a="clearHist">Clear history</button>'
        : '<p class="sub">Pricelists you load appear here automatically.</p>');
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
      '<textarea id="otext" aria-label="My prices" spellcheck="false" placeholder="Plushie 102%&#10;Flower 101%&#10;Xanax 830000&#10;Feathery Hotel Coupon 13.4m">' + esc(o.text) + '</textarea>' +
      '<div class="bar" style="margin-top:8px"><button class="btn main" data-a="saveText"' + dis + '>Save</button></div>';
  }

  function viewSettings() {
    var own = store.get('key', '');
    var status = own ? 'Your own key is saved (ends in ' + esc(own.slice(-3)) + ').' : isPdaKey() ? 'The key from Torn PDA is being used.' : 'No key saved. ' + (S.source === 'torn' ? 'Torn as the source of market values needs one.' : 'The script works without one. A key adds item categories and player names.');
    var tos = [
      ['Data storage', 'Only locally on this device: settings, history, favourites and cached prices'],
      ['Data sharing', 'None. TornW3B (weav3r.dev) receives requests for market values and for the player ID of a pricelist, never your key.'],
      ['Purpose of use', 'Fetch item categories and market values, show player names for pricelists, detect your own player ID'],
      ['Key storage and sharing', 'Only locally on this device, sent exclusively to api.torn.com'],
      ['Key access level', 'Public (torn: items, user: basic)']
    ];
    return '<h3>Source of market values</h3><div class="row2" style="margin-top:0">' +
      '<label class="check"><input type="radio" name="src" data-s="w3b"' + (S.source === 'w3b' ? ' checked' : '') + (S.busy ? ' disabled' : '') + '>TornW3B (no key needed, includes bazaar prices)</label>' +
      '<label class="check"><input type="radio" name="src" data-s="torn"' + (S.source === 'torn' ? ' checked' : '') + (S.busy ? ' disabled' : '') + '>Torn API (key needed)</label></div>' +
      '<h3>Torn API key</h3><p>' + status + '</p>' + msgHtml() +
      '<form class="bar" data-f="key"><input class="grow secret" style="width:auto" id="key" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-bwignore maxlength="16" aria-label="API key" placeholder="16-character key">' +
      '<button class="btn main" type="submit">Save</button>' + (own ? '<button class="btn" type="button" data-a="delKey">Delete</button>' : '') + '</form>' +
      '<p class="sub" style="margin-top:10px"><a href="https://www.torn.com/preferences.php#tab=api" target="_blank" rel="noopener">Create a key in Torn</a>. A Public key is enough.</p>' +
      '<h3>How your key is used</h3><table class="tos">' + tos.map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td></tr>'; }).join('') + '</table>' +
      '<p class="sub" style="margin-top:10px">Pricelists and bazaar prices are provided by TornW3B: <a href="https://weav3r.dev/terms-of-service" target="_blank" rel="noopener">Terms of Service</a>, <a href="https://weav3r.dev/privacy-policy" target="_blank" rel="noopener">Privacy Policy</a></p>' +
      '<h3>Requests</h3><p>The script only requests data when you trigger it yourself. It performs no in-game actions and does not scrape Torn pages.</p>';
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
    tab: function (v) { S.tab = v; S.msg = null; render(); },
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
      var id = Number(v), i = S.itemFavs.indexOf(id);
      if (i >= 0) S.itemFavs.splice(i, 1); else S.itemFavs.push(id);
      store.set('itemFavs', S.itemFavs);
      renderRows();
    },
    delHist: function (v) { S.hist = S.hist.filter(function (h) { return h.id !== Number(v); }); store.set('hist', S.hist); render(); },
    clearHist: function () { S.hist = []; store.set('hist', []); render(); },
    delKey: function () { store.set('key', ''); S.msg = { type: 'ok', text: 'Key deleted.' }; render(); },
    ownAuto: function () {
      run(async function () { var me = await fetchPlayer(null); await setOwnId(me.id, me.name); });
    },
    saveText: function () {
      var text = $('#otext').value;
      run(async function () {
        S.own.text = text; store.set('own', S.own);
        await ensureMarket(false);
        if (!values()) return; // keep the notice from ensureMarket
        var res = parseOwnText(text);
        S.msg = {
          type: res.errors.length || res.partial ? 'warn' : 'ok',
          text: res.prices.size + ' items saved.' + (res.errors.length ? ' ' + res.errors.slice(0, 5).join('. ') + (res.errors.length > 5 ? ' and ' + (res.errors.length - 5) + ' more.' : '.') : '') +
            (res.partial ? ' Without a Torn API key, Plushie and Flower only cover the museum set items.' : '')
        };
      });
    }
  };

  async function setOwnId(id, name) {
    if (!id) throw new Error('The player ID could not be determined.');
    if (stale(S.lists[id], LIST_TTL, false)) await fetchList(id);
    S.own.id = id; S.own.name = name || knownName(id); S.own.mode = 'w3b';
    store.set('own', S.own);
    S.msg = { type: 'ok', text: 'Your list is saved (' + S.lists[id].rows.length + ' items).' };
  }
  function saveFilter() { S.limit = PAGE; store.set('filter', S.filter); }

  panel.addEventListener('click', function (e) {
    var el = e.target.closest('[data-a]');
    if (el && !el.disabled) ACTIONS[el.dataset.a](el.dataset.v);
  });

  panel.addEventListener('submit', function (e) {
    e.preventDefault();
    var kind = e.target.dataset.f;
    if (S.busy) return;
    if (kind === 'key') {
      var key = $('#key').value.trim();
      if (!/^[A-Za-z0-9]{16}$/.test(key)) S.msg = { type: 'err', text: 'An API key has exactly 16 letters and digits.' };
      else { store.set('key', key); store.set('badKey', ''); S.msg = { type: 'ok', text: 'Key saved.' }; }
      render();
      return;
    }
    var id = parseListId($(kind === 'own' ? '#oid' : '#lid').value);
    if (!id) { S.msg = { type: 'err', text: 'Please enter a player ID or a link such as weav3r.dev/pricelist/4261472.' }; render(); return; }
    if (kind === 'own') run(function () { return setOwnId(id, ''); });
    else { $('#lid').value = ''; openList(id, false); }
  });

  var typing;
  panel.addEventListener('input', function (e) {
    var el = e.target;
    var key = el.id === 'q' ? 'q' : el.tagName === 'INPUT' ? el.dataset.k : null;
    if (!key) return;
    S.filter[key] = el.value;
    clearTimeout(typing);
    typing = setTimeout(function () { saveFilter(); renderRows(); }, 150);
  });
  panel.addEventListener('change', function (e) {
    var el = e.target;
    if (el.id === 'q') {
      // only remember once the search field is left or confirmed
      rememberTerm(el.value);
      if ($('#terms')) $('#terms').innerHTML = termsHtml();
    } else if (el.tagName === 'SELECT' && el.dataset.k) {
      S.filter[el.dataset.k] = el.value; saveFilter(); renderRows();
    } else if (el.dataset.c === 'fav') {
      S.filter.fav = el.checked; saveFilter(); renderRows();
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
      S.own.mode = el.dataset.m; store.set('own', S.own); S.msg = null; render();
    }
  });
  panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') ACTIONS.close(); });

  function openPanel() {
    S.open = true;
    if (S.source === 'torn' && !getKey() && !S.msg) S.msg = { type: 'warn', text: 'The script needs a Torn API key to calculate percentages (Public access is enough). Add one under Settings, or switch the source to TornW3B there.' };
    render();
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
  placeFab();

  if (typeof GM_registerMenuCommand === 'function') {
    try { GM_registerMenuCommand('Open Pricelist Compare', openPanel); } catch (e) { /* not available everywhere */ }
  }
})();
