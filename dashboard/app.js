// app.js — the radar page: sort, filter, detail view and model sandbox.
// The data arrives as window.RADAR from ../data.js (written by main.ts).
// No network is used anywhere on this page.

(function () {
  'use strict';

  var DATA = window.RADAR;
  var metaEl = document.getElementById('meta');
  if (!DATA || !DATA.rows) {
    metaEl.textContent = 'The dashboard data did not load.';
    return;
  }

  var BASE_DEFAULT = 0.3;
  var GROWTH_DEFAULT = 0.6;

  var state = {
    q: '',
    cat: '',
    chain: '',
    watch: false,
    mode: 'radar',
    sortKey: 'rank',
    sortDir: 1,
    base: BASE_DEFAULT,
    growthW: GROWTH_DEFAULT,
  };

  // ------------------------------------------------------------ formatting

  function money(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }

  function exactMoney(n) {
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function pct(change) {
    if (change === null || change === undefined) return { text: '—', cls: 'flat' };
    var sign = change > 0 ? '+' : change < 0 ? '−' : '';
    return { text: sign + Math.abs(change).toFixed(1) + '%', cls: change > 0 ? 'up' : change < 0 ? 'down' : 'flat' };
  }

  function ageLabel(days) {
    if (!days) return 'new';
    if (days < 365) return days + 'd';
    return (days / 365).toFixed(1) + 'y';
  }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // ------------------------------------------------------------ the model

  function growthFactor(change) {
    var c = change === null || change === undefined ? 0 : change;
    c = Math.min(100, Math.max(-50, c));
    return 1 + (c / 100) * state.growthW;
  }

  function maturityFactor(ageDays) {
    return 0.75 + 0.25 * Math.sqrt(Math.min(ageDays, 1825) / 1825);
  }

  function breadthFactor(chainCount) {
    return 1 + 0.02 * Math.min(Math.max(chainCount - 1, 0), 5);
  }

  function modelValue(row) {
    return Math.round(
      row.tvl_usd * state.base * growthFactor(row.change_7d) *
      maturityFactor(row.age_days) * breadthFactor(row.chain_count),
    );
  }

  /** All rows re-valued under the current sandbox settings, in rank order. */
  function rankedRows() {
    var scored = DATA.rows.map(function (r) {
      return { row: r, value: modelValue(r) };
    });
    scored.sort(function (a, b) {
      return b.value - a.value || b.row.tvl_usd - a.row.tvl_usd ||
        (a.row.slug < b.row.slug ? -1 : 1);
    });
    // Keep values strictly decreasing so the ranking stays a ranking.
    var prev = Infinity;
    scored.forEach(function (s) {
      s.value = Math.min(s.value, prev - 1);
      prev = s.value;
    });
    scored.forEach(function (s, i) { s.rank = i + 1; });
    return scored;
  }

  // ------------------------------------------------------------ filtering

  function matches(scored) {
    var r = scored.row;
    if (state.q) {
      var hay = (r.name + ' ' + r.slug).toLowerCase();
      if (hay.indexOf(state.q.toLowerCase()) === -1) return false;
    }
    if (state.cat && r.category !== state.cat) return false;
    if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
    if (state.watch && !r.watchlist) return false;
    return true;
  }

  function sortScored(list) {
    var key = state.sortKey;
    var dir = state.sortDir;
    var get = {
      rank: function (s) { return s.rank; },
      name: function (s) { return s.row.name.toLowerCase(); },
      category: function (s) { return (s.row.category || '').toLowerCase(); },
      chains: function (s) { return s.row.chain_count; },
      tvl: function (s) { return s.row.tvl_usd; },
      change: function (s) { return s.row.change_7d === null ? -Infinity : s.row.change_7d; },
      age: function (s) { return s.row.age_days; },
      value: function (s) { return s.value; },
    }[key];
    list.sort(function (a, b) {
      var va = get(a), vb = get(b);
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.rank - b.rank;
    });
    return list;
  }

  // ------------------------------------------------------------ rendering

  var rowsEl = document.getElementById('rows');
  var countEl = document.getElementById('count');
  var stripEl = document.getElementById('topstrip');
  var boardEl = document.getElementById('board');
  var liveEl = document.getElementById('live');

  function renderTop(scored) {
    var top = scored.slice(0, 10);
    var max = top.length ? top[0].value : 1;
    stripEl.innerHTML = top.map(function (s, i) {
      var width = Math.max(6, Math.round((s.value / max) * 100));
      return '<div class="bar"><div class="place">#' + (i + 1) + '</div>' +
        '<div class="who">' + esc(s.row.name) + '</div>' +
        '<div class="val">' + money(s.value) + '</div>' +
        '<div class="fill" style="width:' + width + '%"></div></div>';
    }).join('');
  }

  function renderTable() {
    var scored = rankedRows();
    renderTop(scored);
    var shown = sortScored(scored.filter(matches));
    rowsEl.innerHTML = shown.map(function (s) {
      var r = s.row;
      var ch = pct(r.change_7d);
      var chainText = r.chains.slice(0, 3).join(', ') +
        (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '');
      return '<tr data-slug="' + esc(r.slug) + '">' +
        '<td class="num">' + s.rank + '</td>' +
        '<td>' + esc(r.name) + (r.watchlist ? '<span class="tag">WATCH</span>' : '') + '</td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(chainText) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num ' + ch.cls + '">' + ch.text + '</td>' +
        '<td class="num">' + ageLabel(r.age_days) + '</td>' +
        '<td class="num"><strong>' + money(s.value) + '</strong></td>' +
        '</tr>';
    }).join('');
    countEl.textContent = shown.length + ' of ' + scored.length +
      ' ranked protocols shown · snapshot ' + DATA.asOf +
      ' · floor ' + money(DATA.floorUsd) + ' · watchlist ' + DATA.watchlistSize;
    markSortedHeader();
  }

  function renderLive() {
    var q = state.q.toLowerCase();
    var list = DATA.live.filter(function (t) {
      return !q || (t.name + ' ' + t.slug).toLowerCase().indexOf(q) !== -1;
    });
    document.getElementById('liveRows').innerHTML = list.map(function (t) {
      return '<tr><td>' + esc(t.name) + '</td>' +
        '<td>' + esc(t.category || '—') + '</td>' +
        '<td>' + esc(t.symbol || '—') + '</td>' +
        '<td class="num">' + money(t.mcap_usd) + '</td>' +
        '<td class="num">' + money(t.tvl_usd) + '</td></tr>';
    }).join('');
  }

  // ------------------------------------------------------------ detail view

  var dialog = document.getElementById('detail');
  var detailBody = document.getElementById('detailBody');

  function openDetail(slug) {
    var found = rankedRows().filter(function (s) { return s.row.slug === slug; })[0];
    if (!found) return;
    var r = found.row;
    var g = growthFactor(r.change_7d);
    var m = maturityFactor(r.age_days);
    var b = breadthFactor(r.chain_count);
    var where = r.watchlist
      ? 'On the snapshot’s watchlist: at or above the ' + money(DATA.floorUsd) +
        ' floor, no token recorded, and not a wrapped, staked or bridged product of a token that already trades.'
      : 'A below-floor find: under the ' + money(DATA.floorUsd) +
        ' floor, no token recorded — the kind of protocol this radar exists to catch early.';
    detailBody.innerHTML =
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="sub">#' + found.rank + ' · ' + esc(r.category || 'Uncategorized') +
      ' · ' + esc(r.chains.join(', ')) + ' · tracked ' + ageLabel(r.age_days) +
      (r.watchlist ? ' · <span class="tag">WATCH</span>' : '') + '</p>' +
      '<h3>How the value is made</h3>' +
      '<table class="breakdown"><tbody>' +
      '<tr><td>TVL</td><td>' + exactMoney(r.tvl_usd) + '</td></tr>' +
      '<tr><td>Base multiple</td><td>× ' + state.base.toFixed(2) + '</td></tr>' +
      '<tr><td>Growth — 7d ' + pct(r.change_7d).text + '</td><td>× ' + g.toFixed(3) + '</td></tr>' +
      '<tr><td>Maturity — ' + ageLabel(r.age_days) + ' with no token</td><td>× ' + m.toFixed(3) + '</td></tr>' +
      '<tr><td>Breadth — ' + r.chain_count + ' chain' + (r.chain_count === 1 ? '' : 's') + '</td><td>× ' + b.toFixed(2) + '</td></tr>' +
      '<tr><td><strong>Implied value</strong></td><td><strong>' + exactMoney(found.value) + '</strong></td></tr>' +
      '</tbody></table>' +
      '<p class="verdict">' + esc(where) + '</p>' +
      '<h3>How to farm it</h3>' +
      '<ol>' + r.farm_steps.map(function (s) {
        return '<li>' + esc(s) + '</li>';
      }).join('') + '</ol>';
    if (typeof dialog.showModal === 'function') dialog.showModal();
  }

  rowsEl.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });

  dialog.addEventListener('click', function (e) {
    if (e.target === dialog) dialog.close();
  });

  // ------------------------------------------------------------ controls

  var catSel = document.getElementById('cat');
  var chainSel = document.getElementById('chain');

  function fillSelect(sel, values) {
    values.forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = v;
      opt.textContent = v;
      sel.appendChild(opt);
    });
  }

  var categories = [];
  var chains = [];
  DATA.rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) === -1) categories.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
  });
  fillSelect(catSel, categories.sort());
  fillSelect(chainSel, chains.sort());

  // A #category=Name link opens the page already filtered.
  var hash = (location.hash || '').replace(/^#/, '');
  if (hash.indexOf('category=') === 0) {
    var wanted = decodeURIComponent(hash.slice('category='.length));
    if (categories.indexOf(wanted) !== -1) {
      state.cat = wanted;
      catSel.value = wanted;
    }
  }

  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value;
    state.mode === 'radar' ? renderTable() : renderLive();
  });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; renderTable(); });
  chainSel.addEventListener('change', function (e) { state.chain = e.target.value; renderTable(); });
  document.getElementById('watch').addEventListener('change', function (e) {
    state.watch = e.target.checked;
    renderTable();
  });
  document.getElementById('mode').addEventListener('change', function (e) {
    state.mode = e.target.value;
    var radar = state.mode === 'radar';
    boardEl.hidden = !radar;
    liveEl.hidden = radar;
    if (radar) renderTable(); else renderLive();
  });

  var baseRange = document.getElementById('baseRange');
  var growthRange = document.getElementById('growthRange');
  var baseVal = document.getElementById('baseVal');
  var growthVal = document.getElementById('growthVal');

  function syncSandboxLabels() {
    baseVal.textContent = state.base.toFixed(2) + '×';
    growthVal.textContent = state.growthW.toFixed(2);
  }
  baseRange.addEventListener('input', function (e) {
    state.base = parseFloat(e.target.value);
    syncSandboxLabels();
    renderTable();
  });
  growthRange.addEventListener('input', function (e) {
    state.growthW = parseFloat(e.target.value);
    syncSandboxLabels();
    renderTable();
  });
  document.getElementById('resetModel').addEventListener('click', function () {
    state.base = BASE_DEFAULT;
    state.growthW = GROWTH_DEFAULT;
    baseRange.value = String(BASE_DEFAULT);
    growthRange.value = String(GROWTH_DEFAULT);
    syncSandboxLabels();
    renderTable();
  });

  // ------------------------------------------------------------ sorting

  var headLabels = {};
  document.querySelectorAll('th[data-sort]').forEach(function (th) {
    headLabels[th.getAttribute('data-sort')] = th.textContent;
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (state.sortKey === key) {
        state.sortDir = -state.sortDir;
      } else {
        state.sortKey = key;
        state.sortDir = 1;
      }
      renderTable();
    });
  });

  function markSortedHeader() {
    document.querySelectorAll('th[data-sort]').forEach(function (th) {
      var key = th.getAttribute('data-sort');
      var arrow = key === state.sortKey ? (state.sortDir === 1 ? ' ↑' : ' ↓') : '';
      th.textContent = headLabels[key] + arrow;
      th.classList.toggle('sorted', key === state.sortKey);
    });
  }

  // ------------------------------------------------------------ init

  metaEl.textContent = DATA.rows.length + ' protocols ranked · ' +
    DATA.watchlistSize + ' on the watchlist · snapshot ' + DATA.asOf +
    ' · click any row for its model breakdown and farm plan.';
  syncSandboxLabels();
  renderTable();
})();
