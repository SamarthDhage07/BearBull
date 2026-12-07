/**
 * BearBull DBMS Terminal Layer (Classic IIFE script — works over file:// and HTTP)
 * Coordinates Auth, User WebSocket (/ws/user), Trade Ticket, Markets, Wallet,
 * Portfolio, Orders & Transactions, Analytics, and Admin Console.
 */

(function (global) {
  'use strict';

  const API_URL = (window.location.protocol === 'file:') ? 'http://localhost:8000' : window.location.origin;
  const TOKEN_KEY = 'bearbull_jwt_token';

  const state = {
    backendOnline: false,
    dbConnected: false,
    dbStatusMsg: 'Checking...',
    token: null,
    user: null,
    wallet: null,
    stocks: [],
    selectedStockId: null,
    historyInterval: '1D',
    ordersPage: 0,
    txPage: 0,
    walletPage: 0,
    pageSize: 20,
    userWs: null,
    wsReconnectTimer: null,
    ticketSide: 'BUY',
    ticketType: 'LIMIT',
    liveTicketSide: 'BUY',
    liveTicketType: 'MARKET',
    authMode: 'login'
  };

  function safeGetStorage(key) {
    try { return window.localStorage.getItem(key); } catch (_) { return null; }
  }
  function safeSetStorage(key, val) {
    try {
      if (val === null || val === undefined) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, val);
    } catch (_) {}
  }

  function fmtINR(num) {
    const n = Number(num || 0);
    return '₹' + n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtPct(num) {
    const n = Number(num || 0);
    return (n >= 0 ? '+' : '') + n.toFixed(2) + '%';
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function apiFetch(path, opts = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (state.token) {
      headers['Authorization'] = `Bearer ${state.token}`;
    }
    const resp = await fetch(`${API_URL}${path}`, Object.assign({}, opts, { headers }));
    let data = null;
    try { data = await resp.json(); } catch (_) {}
    if (!resp.ok) {
      if (resp.status === 401 && state.token) {
        handleAuthExpired();
      }
      const errMsg = (data && (data.detail || data.message)) || `HTTP ${resp.status}`;
      const err = new Error(errMsg);
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  function handleAuthExpired() {
    state.token = null;
    state.user = null;
    state.wallet = null;
    safeSetStorage(TOKEN_KEY, null);
    closeUserWs();
    renderHeaderUserChip();
    updateAdminVisibility();
  }

  function setMsg(id, msg, isOk) {
    const el = document.getElementById(id);
    if (!el) return;
    if (!msg) {
      el.className = 'db-msg-box';
      el.textContent = '';
      return;
    }
    el.className = 'db-msg-box ' + (isOk ? 'ok' : 'err');
    el.textContent = msg;
  }

  function offlineBannerHtml(screenName) {
    return `
      <div class="db-empty-banner">
        <h3>Backend + MySQL Not Connected</h3>
        <p>
          Connect backend + MySQL to enable <b>${escapeHtml(screenName)}</b>.
          You are currently viewing BearBull in standalone mode — the embedded in-browser simulation continues running locally with zero setup.
        </p>
        <div style="font-size:11px;color:var(--text-muted);">
          Start MySQL + FastAPI with <code>BEARBULL_DB_ENABLED=true uvicorn api:app --port 8000</code>
        </div>
      </div>
    `;
  }

  function authRequiredBannerHtml(screenName) {
    return `
      <div class="db-empty-banner" style="border-color:rgba(0,229,255,0.45);background:rgba(0,229,255,0.06);">
        <h3 style="color:var(--acid-cyan);">Sign In Required</h3>
        <p>Sign in or register a BearBull trader account to access <b>${escapeHtml(screenName)}</b>.</p>
        <button class="btn-obys btn-obys-acid" onclick="window.BearBullDB.openAuthModal('login')">Sign In / Register →</button>
      </div>
    `;
  }

  // ---------------- HEALTH & INITIALIZATION ----------------
  async function checkHealth() {
    const bBadge = document.getElementById('backendBadge');
    const dbBadge = document.getElementById('dbBadge');
    try {
      const hRes = await fetch(`${API_URL}/api/health`);
      state.backendOnline = hRes.ok;
      if (bBadge) {
        bBadge.className = 'status-badge-pill online';
        bBadge.innerHTML = '<span class="status-dot"></span> FASTAPI LIVE';
      }
    } catch (_) {
      state.backendOnline = false;
      state.dbConnected = false;
      if (bBadge) {
        bBadge.className = 'status-badge-pill';
        bBadge.innerHTML = '<span class="status-dot"></span> STANDALONE';
      }
      if (dbBadge) {
        dbBadge.className = 'status-badge-pill';
        dbBadge.innerHTML = '<span class="status-dot"></span> DB: OFF';
      }
      return;
    }

    try {
      const dbRes = await fetch(`${API_URL}/api/db/health`);
      const dbData = await dbRes.json();
      state.dbConnected = !!(dbData && dbData.enabled && dbData.connected);
      state.dbStatusMsg = (dbData && (dbData.message || dbData.status)) || 'unknown';
      if (dbBadge) {
        if (state.dbConnected) {
          dbBadge.className = 'status-badge-pill online';
          dbBadge.innerHTML = '<span class="status-dot"></span> DB: LIVE';
        } else {
          dbBadge.className = 'status-badge-pill warn';
          dbBadge.innerHTML = `<span class="status-dot"></span> DB: ${dbData.enabled ? 'DOWN' : 'OFF'}`;
        }
      }
    } catch (_) {
      state.dbConnected = false;
    }
  }

  async function restoreSession() {
    state.token = safeGetStorage(TOKEN_KEY);
    if (!state.token || !state.dbConnected) {
      renderHeaderUserChip();
      updateAdminVisibility();
      return;
    }
    try {
      state.user = await apiFetch('/api/auth/me');
      state.wallet = await apiFetch('/api/wallet');
      connectUserWs();
    } catch (_) {
      handleAuthExpired();
    }
    renderHeaderUserChip();
    updateAdminVisibility();
  }

  function renderHeaderUserChip() {
    const chip = document.getElementById('userAuthChip');
    if (!chip) return;
    if (state.user) {
      const bal = state.wallet ? fmtINR(state.wallet.balance) : '₹—';
      chip.innerHTML = `<span style="color:var(--acid-green);">●</span> ${escapeHtml(state.user.username)} · ${bal}`;
      chip.title = `Signed in as ${state.user.username} (${state.user.role})`;
    } else {
      chip.innerHTML = 'Sign In';
      chip.title = 'Sign in or register trader account';
    }
  }

  function updateAdminVisibility() {
    const isAdmin = !!(state.user && state.user.role === 'ADMIN');
    document.querySelectorAll('.admin-only-nav').forEach(el => {
      el.classList.toggle('db-hidden', !isAdmin);
    });
  }

  // ---------------- USER WEBSOCKET (/ws/user) ----------------
  function connectUserWs() {
    if (!state.token || !state.dbConnected) return;
    closeUserWs();
    const wsBase = API_URL.replace(/^http/, 'ws');
    try {
      const ws = new WebSocket(`${wsBase}/ws/user?token=${encodeURIComponent(state.token)}`);
      state.userWs = ws;
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === 'wallet_update' && msg.data) {
            state.wallet = msg.data;
            renderHeaderUserChip();
            if (isViewActive('view-wallet')) loadWalletView();
          } else if (msg.type === 'order_update') {
            if (isViewActive('view-orders')) loadOrdersView();
            if (isViewActive('view-markets')) loadMarketsView();
          } else if (msg.type === 'portfolio_update') {
            if (isViewActive('view-portfolio')) loadPortfolioView();
          }
        } catch (_) {}
      };
      ws.onclose = () => {
        if (state.token && state.dbConnected) {
          state.wsReconnectTimer = setTimeout(connectUserWs, 3500);
        }
      };
    } catch (_) {}
  }

  function closeUserWs() {
    if (state.wsReconnectTimer) {
      clearTimeout(state.wsReconnectTimer);
      state.wsReconnectTimer = null;
    }
    if (state.userWs) {
      try { state.userWs.close(); } catch (_) {}
      state.userWs = null;
    }
  }

  function isViewActive(id) {
    const el = document.getElementById(id);
    return !!(el && el.classList.contains('active'));
  }

  // ---------------- AUTH MODAL ----------------
  function openAuthModal(mode = 'login') {
    const modal = document.getElementById('authModal');
    if (!modal) return;
    setAuthMode(mode);
    setMsg('authModalMsg', '', true);
    renderAccountBox();
    modal.classList.add('active');
  }

  function closeAuthModal() {
    const modal = document.getElementById('authModal');
    if (modal) modal.classList.remove('active');
  }

  function setAuthMode(mode) {
    state.authMode = mode;
    const regFields = document.getElementById('authEmailRow');
    const submitBtn = document.getElementById('btnAuthSubmit');
    const tLogin = document.getElementById('tabAuthLogin');
    const tReg = document.getElementById('tabAuthRegister');
    if (regFields) regFields.classList.toggle('db-hidden', mode !== 'register');
    if (submitBtn) submitBtn.textContent = mode === 'register' ? 'Create Account →' : 'Sign In →';
    if (tLogin) tLogin.classList.toggle('active-buy', mode === 'login');
    if (tReg) tReg.classList.toggle('active-cyan', mode === 'register');
  }

  function renderAccountBox() {
    const formWrap = document.getElementById('authFormWrap');
    const signedWrap = document.getElementById('authSignedWrap');
    if (!formWrap || !signedWrap) return;
    if (state.user) {
      formWrap.classList.add('db-hidden');
      signedWrap.classList.remove('db-hidden');
      const info = document.getElementById('authSignedInfo');
      if (info) {
        info.innerHTML = `
          <div>User: <b>${escapeHtml(state.user.username)}</b> (${escapeHtml(state.user.role)})</div>
          <div>Email: ${escapeHtml(state.user.email)}</div>
          <div>Wallet Balance: <b style="color:var(--acid-green);">${state.wallet ? fmtINR(state.wallet.balance) : '—'}</b></div>
        `;
      }
    } else {
      formWrap.classList.remove('db-hidden');
      signedWrap.classList.add('db-hidden');
    }
  }

  async function submitAuthForm(e) {
    e.preventDefault();
    if (!state.dbConnected) {
      setMsg('authModalMsg', 'Backend + MySQL must be connected to authenticate.', false);
      return;
    }
    const username = document.getElementById('authUsername').value.trim();
    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;

    try {
      const path = state.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = state.authMode === 'register'
        ? { username, email, password }
        : { username, password };
      const res = await apiFetch(path, { method: 'POST', body: JSON.stringify(body) });
      state.token = res.access_token;
      state.user = res.user;
      safeSetStorage(TOKEN_KEY, state.token);
      state.wallet = await apiFetch('/api/wallet');
      renderHeaderUserChip();
      updateAdminVisibility();
      connectUserWs();
      closeAuthModal();
      refreshActiveDbView();
    } catch (err) {
      setMsg('authModalMsg', err.message, false);
    }
  }

  function logoutUser() {
    handleAuthExpired();
    renderAccountBox();
    closeAuthModal();
    refreshActiveDbView();
  }

  // ---------------- MARKETS DASHBOARD + TRADE TICKET ----------------
  async function loadMarketsView() {
    const container = document.getElementById('marketsContent');
    if (!container) return;
    if (!state.dbConnected) {
      container.innerHTML = offlineBannerHtml('Markets Dashboard');
      return;
    }
    try {
      const [ov, mov, sec] = await Promise.all([
        apiFetch('/api/market/overview'),
        apiFetch('/api/market/movers?limit=4'),
        apiFetch('/api/market/sectors')
      ]);
      state.stocks = ov.items || [];
      if (!state.selectedStockId && state.stocks.length > 0) {
        state.selectedStockId = state.stocks[0].stock_id;
      }
      renderMarketsShell(container, state.stocks, mov, sec.items || []);
      await loadSelectedStockHistory();
      updateTicketEstimates('mkt');
    } catch (err) {
      container.innerHTML = `<div class="db-msg-box err">${escapeHtml(err.message)}</div>`;
    }
  }

  function renderMarketsShell(container, stocks, mov, sectors) {
    const selected = stocks.find(s => s.stock_id === state.selectedStockId) || stocks[0];
    const rowsHtml = stocks.map(s => {
      const chg = Number(s.day_change_pct || 0);
      const cls = chg >= 0 ? 'green' : 'red';
      const activeBorder = s.stock_id === (selected && selected.stock_id) ? 'background:rgba(37,242,132,0.06);' : '';
      return `
        <tr style="cursor:pointer;${activeBorder}" onclick="window.BearBullDB.selectMarketStock(${s.stock_id})">
          <td><b>${escapeHtml(s.ticker)}</b><br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(s.company_name)}</span></td>
          <td><span class="db-pill">${escapeHtml(s.sector_name)}</span></td>
          <td><b>${fmtINR(s.current_price)}</b></td>
          <td><span class="db-pill ${cls}">${fmtPct(chg)}</span></td>
          <td>${Number(s.day_volume || 0).toLocaleString('en-IN')}</td>
          <td><span class="db-pill ${s.price_source === 'ENGINE' ? 'cyan' : ''}">${escapeHtml(s.price_source)}</span></td>
        </tr>
      `;
    }).join('');

    const gainersHtml = (mov.gainers || []).map(g => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.05);font-family:var(--font-mono);font-size:12px;">
        <span><b>${escapeHtml(g.ticker)}</b> · ${fmtINR(g.current_price)}</span>
        <span style="color:var(--acid-green);">${fmtPct(g.day_change_pct)}</span>
      </div>
    `).join('');

    const losersHtml = (mov.losers || []).map(l => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.05);font-family:var(--font-mono);font-size:12px;">
        <span><b>${escapeHtml(l.ticker)}</b> · ${fmtINR(l.current_price)}</span>
        <span style="color:var(--acid-red);">${fmtPct(l.day_change_pct)}</span>
      </div>
    `).join('');

    const sectorHtml = sectors.map(sec => `
      <div style="display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,0.05);font-family:var(--font-mono);font-size:12px;">
        <span>${escapeHtml(sec.sector_name)} (${sec.stock_count})</span>
        <span style="color:${Number(sec.avg_change_pct) >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${fmtPct(sec.avg_change_pct)}</span>
      </div>
    `).join('');

    container.innerHTML = `
      <div class="db-panel" style="padding:14px 20px;">
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
          <input id="marketSearchInput" class="db-input" style="max-width:340px;" placeholder="Search ticker or company (FULLTEXT)..." oninput="window.BearBullDB.searchMarket(this.value)">
          <span style="font-family:var(--font-mono);font-size:12px;color:var(--text-muted);" id="marketSearchCount">${stocks.length} listed stocks</span>
        </div>
      </div>

      <div class="db-split-2">
        <div>
          <div class="db-panel">
            <div class="db-panel-head">
              <span class="db-panel-title">${selected ? escapeHtml(selected.ticker) + ' — ' + escapeHtml(selected.company_name) : 'Price Chart'}</span>
              <div style="display:flex;gap:8px;">
                <button class="btn-obys" style="padding:5px 12px;font-size:10px;" onclick="window.BearBullDB.setHistoryInterval('1D')">1D</button>
                <button class="btn-obys" style="padding:5px 12px;font-size:10px;" onclick="window.BearBullDB.setHistoryInterval('1M')">1M</button>
                <button class="btn-obys" style="padding:5px 12px;font-size:10px;" onclick="window.BearBullDB.setHistoryInterval('TICK')">TICK</button>
              </div>
            </div>
            <canvas id="marketHistoryCanvas" style="width:100%;height:260px;display:block;"></canvas>
          </div>

          <div class="db-panel">
            <div class="db-panel-head">
              <span class="db-panel-title">Listed Equities (v_market_overview)</span>
            </div>
            <div class="db-table-wrap">
              <table class="db-table">
                <thead>
                  <tr><th>TICKER</th><th>SECTOR</th><th>PRICE</th><th>CHG %</th><th>VOLUME</th><th>SOURCE</th></tr>
                </thead>
                <tbody id="marketStocksBody">${rowsHtml}</tbody>
              </table>
            </div>
          </div>
        </div>

        <div>
          <div class="db-panel">
            <div class="db-panel-head">
              <span class="db-panel-title">Trade Ticket</span>
              <span class="db-pill cyan">${selected ? escapeHtml(selected.ticker) : '—'}</span>
            </div>
            ${buildTradeTicketHtml('mkt', selected)}
          </div>

          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Top Gainers</span></div>
            ${gainersHtml || '<div style="color:var(--text-muted);font-size:12px;">No data</div>'}
          </div>

          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Top Losers</span></div>
            ${losersHtml || '<div style="color:var(--text-muted);font-size:12px;">No data</div>'}
          </div>

          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Sector Performance</span></div>
            ${sectorHtml}
          </div>
        </div>
      </div>
    `;
  }

  function buildTradeTicketHtml(prefix, stock) {
    const isBuy = (prefix === 'live' ? state.liveTicketSide : state.ticketSide) === 'BUY';
    const isLimit = (prefix === 'live' ? state.liveTicketType : state.ticketType) === 'LIMIT';
    const defaultPrice = stock ? Number(stock.current_price).toFixed(2) : '100.00';

    return `
      <div class="db-form-row">
        <label>Side</label>
        <div class="db-seg-group">
          <button type="button" class="db-seg-btn ${isBuy ? 'active-buy' : ''}" onclick="window.BearBullDB.setTicketSide('${prefix}', 'BUY')">BUY</button>
          <button type="button" class="db-seg-btn ${!isBuy ? 'active-sell' : ''}" onclick="window.BearBullDB.setTicketSide('${prefix}', 'SELL')">SELL</button>
        </div>
      </div>
      <div class="db-form-row">
        <label>Order Type</label>
        <div class="db-seg-group">
          <button type="button" class="db-seg-btn ${!isLimit ? 'active-cyan' : ''}" onclick="window.BearBullDB.setTicketType('${prefix}', 'MARKET')">MARKET</button>
          <button type="button" class="db-seg-btn ${isLimit ? 'active-cyan' : ''}" onclick="window.BearBullDB.setTicketType('${prefix}', 'LIMIT')">LIMIT</button>
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="db-form-row">
          <label>Quantity</label>
          <input id="${prefix}Qty" type="number" min="1" step="1" value="5" class="db-input" oninput="window.BearBullDB.updateTicketEstimates('${prefix}')">
        </div>
        <div class="db-form-row">
          <label>TIF</label>
          <select id="${prefix}Tif" class="db-select">
            <option value="DAY">DAY</option>
            <option value="GTC">GTC</option>
            <option value="IOC">IOC</option>
          </select>
        </div>
      </div>
      <div class="db-form-row ${isLimit ? '' : 'db-hidden'}" id="${prefix}LimitWrap">
        <label>Limit Price (₹)</label>
        <input id="${prefix}LimitPrice" type="number" step="0.05" value="${defaultPrice}" class="db-input" oninput="window.BearBullDB.updateTicketEstimates('${prefix}')">
      </div>
      <div style="font-family:var(--font-mono);font-size:11.5px;color:var(--text-muted);margin-bottom:12px;display:flex;justify-content:space-between;">
        <span>Est. Notional: <b id="${prefix}EstNotional" style="color:var(--text-pure);">—</b></span>
        <span>Avail Cash: <b id="${prefix}AvailCash" style="color:var(--acid-green);">${state.wallet ? fmtINR(state.wallet.available_balance) : 'Sign in'}</b></span>
      </div>
      <button type="button" class="btn-obys ${isBuy ? 'btn-obys-acid' : 'btn-obys-primary'}" style="width:100%;" onclick="window.BearBullDB.submitTicketOrder('${prefix}')">
        Submit ${isBuy ? 'BUY' : 'SELL'} Order →
      </button>
      <div id="${prefix}TicketMsg" class="db-msg-box"></div>
    `;
  }

  function updateTicketEstimates(prefix) {
    const qtyEl = document.getElementById(`${prefix}Qty`);
    const limEl = document.getElementById(`${prefix}LimitPrice`);
    const estEl = document.getElementById(`${prefix}EstNotional`);
    const availEl = document.getElementById(`${prefix}AvailCash`);
    if (!qtyEl || !estEl) return;

    const qty = Number(qtyEl.value || 0);
    let stock = null;
    if (prefix === 'live') {
      stock = state.stocks.find(s => s.ticker === 'BBX') || state.stocks[0];
    } else {
      stock = state.stocks.find(s => s.stock_id === state.selectedStockId) || state.stocks[0];
    }
    const isLimit = (prefix === 'live' ? state.liveTicketType : state.ticketType) === 'LIMIT';
    const px = isLimit && limEl ? Number(limEl.value || 0) : (stock ? Number(stock.current_price) : 100);
    estEl.textContent = fmtINR(qty * px);
    if (availEl) {
      availEl.textContent = state.wallet ? fmtINR(state.wallet.available_balance) : 'Sign in';
    }
  }

  function setTicketSide(prefix, side) {
    if (prefix === 'live') state.liveTicketSide = side;
    else state.ticketSide = side;
    if (prefix === 'live') renderLiveMarketTicket();
    else loadMarketsView();
  }

  function setTicketType(prefix, otype) {
    if (prefix === 'live') state.liveTicketType = otype;
    else state.ticketType = otype;
    if (prefix === 'live') renderLiveMarketTicket();
    else loadMarketsView();
  }

  async function submitTicketOrder(prefix) {
    if (!state.dbConnected) {
      setMsg(`${prefix}TicketMsg`, 'Connect backend + MySQL to submit orders.', false);
      return;
    }
    if (!state.token) {
      openAuthModal('login');
      return;
    }
    let stock = null;
    if (prefix === 'live') {
      if (state.stocks.length === 0) {
        const res = await apiFetch('/api/market/stocks');
        state.stocks = res.items || [];
      }
      stock = state.stocks.find(s => s.ticker === 'BBX') || state.stocks[0];
    } else {
      stock = state.stocks.find(s => s.stock_id === state.selectedStockId) || state.stocks[0];
    }
    if (!stock) {
      setMsg(`${prefix}TicketMsg`, 'No stock selected.', false);
      return;
    }

    const side = prefix === 'live' ? state.liveTicketSide : state.ticketSide;
    const otype = prefix === 'live' ? state.liveTicketType : state.ticketType;
    const qty = Number(document.getElementById(`${prefix}Qty`).value);
    const tif = document.getElementById(`${prefix}Tif`).value;
    const limInput = document.getElementById(`${prefix}LimitPrice`);
    const limPrice = otype === 'LIMIT' && limInput ? Number(limInput.value) : null;

    try {
      const ord = await apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({
          stock_id: stock.stock_id,
          side,
          order_type: otype,
          time_in_force: tif,
          quantity: qty,
          limit_price: limPrice
        })
      });
      state.wallet = await apiFetch('/api/wallet');
      renderHeaderUserChip();
      updateTicketEstimates(prefix);
      if (ord.status === 'REJECTED') {
        setMsg(`${prefix}TicketMsg`, `Order #${ord.order_id} REJECTED: ${ord.reject_reason || 'Risk check failed'}`, false);
      } else {
        setMsg(`${prefix}TicketMsg`, `Order #${ord.order_id} ${ord.status} (filled ${ord.filled_quantity}/${ord.quantity})`, true);
      }
    } catch (err) {
      setMsg(`${prefix}TicketMsg`, err.message, false);
    }
  }

  function renderLiveMarketTicket() {
    const wrap = document.getElementById('liveMarketOrderTicket');
    if (!wrap) return;
    if (!state.dbConnected) {
      wrap.innerHTML = `<div style="font-family:var(--font-mono);font-size:12px;color:var(--text-muted);padding:8px 0;">Connect backend + MySQL and sign in to submit real orders to the BBX matching engine.</div>`;
      return;
    }
    const bbx = state.stocks.find(s => s.ticker === 'BBX') || { ticker: 'BBX', current_price: 100.0 };
    wrap.innerHTML = buildTradeTicketHtml('live', bbx);
    updateTicketEstimates('live');
  }

  async function selectMarketStock(stockId) {
    state.selectedStockId = stockId;
    await loadMarketsView();
  }

  async function setHistoryInterval(iv) {
    state.historyInterval = iv;
    await loadSelectedStockHistory();
  }

  async function loadSelectedStockHistory() {
    if (!state.selectedStockId || !state.dbConnected) return;
    try {
      const res = await apiFetch(`/api/market/stocks/${state.selectedStockId}/history?interval=${encodeURIComponent(state.historyInterval)}&limit=90`);
      drawCandles('marketHistoryCanvas', res.items || []);
    } catch (_) {}
  }

  async function searchMarket(query) {
    const tbody = document.getElementById('marketStocksBody');
    const cnt = document.getElementById('marketSearchCount');
    if (!tbody || !state.dbConnected) return;
    try {
      let items = state.stocks;
      if (query && query.trim().length > 0) {
        const res = await apiFetch(`/api/market/search?q=${encodeURIComponent(query.trim())}`);
        items = res.items || [];
      }
      if (cnt) cnt.textContent = `${items.length} matching stocks`;
      tbody.innerHTML = items.map(s => `
        <tr style="cursor:pointer;" onclick="window.BearBullDB.selectMarketStock(${s.stock_id})">
          <td><b>${escapeHtml(s.ticker)}</b><br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(s.company_name)}</span></td>
          <td><span class="db-pill">${escapeHtml(s.sector_name)}</span></td>
          <td><b>${fmtINR(s.current_price)}</b></td>
          <td><span class="db-pill ${Number(s.day_change_pct) >= 0 ? 'green' : 'red'}">${fmtPct(s.day_change_pct)}</span></td>
          <td>${Number(s.day_volume || 0).toLocaleString('en-IN')}</td>
          <td><span class="db-pill ${s.price_source === 'ENGINE' ? 'cyan' : ''}">${escapeHtml(s.price_source)}</span></td>
        </tr>
      `).join('') || '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">No matching stocks</td></tr>';
    } catch (_) {}
  }

  // ---------------- CANVAS HELPERS ----------------
  function drawCandles(canvasId, items) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 600;
    const h = canvas.clientHeight || 260;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!items || items.length < 2) {
      ctx.fillStyle = '#888';
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText('No historical candles yet for this interval.', 16, 40);
      return;
    }

    let minP = Math.min(...items.map(d => Number(d.low)));
    let maxP = Math.max(...items.map(d => Number(d.high)));
    const pad = (maxP - minP) * 0.1 || 1;
    minP -= pad; maxP += pad;

    const gap = w / items.length;
    const cw = Math.max(2, gap * 0.65);

    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (let i = 1; i <= 4; i++) {
      const y = (h / 5) * i;
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
      const lbl = (maxP - (i / 5) * (maxP - minP)).toFixed(2);
      ctx.fillStyle = '#777';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText('₹' + lbl, w - 70, y - 4);
    }

    items.forEach((c, idx) => {
      const x = idx * gap + gap * 0.15;
      const o = Number(c.open), cl = Number(c.close), hi = Number(c.high), lo = Number(c.low);
      const isUp = cl >= o;
      const col = isUp ? '#25f284' : '#ff385c';
      const yO = h - ((o - minP) / (maxP - minP)) * (h - 20) - 10;
      const yC = h - ((cl - minP) / (maxP - minP)) * (h - 20) - 10;
      const yH = h - ((hi - minP) / (maxP - minP)) * (h - 20) - 10;
      const yL = h - ((lo - minP) / (maxP - minP)) * (h - 20) - 10;
      ctx.strokeStyle = col;
      ctx.beginPath(); ctx.moveTo(x + cw / 2, yH); ctx.lineTo(x + cw / 2, yL); ctx.stroke();
      ctx.fillStyle = col;
      ctx.fillRect(x, Math.min(yO, yC), cw, Math.max(2, Math.abs(yC - yO)));
    });
  }

  function drawLineSeries(canvasId, points, valueKey, color) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 500;
    const h = canvas.clientHeight || 220;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!points || points.length === 0) {
      ctx.fillStyle = '#888';
      ctx.font = '12px "JetBrains Mono", monospace';
      ctx.fillText('No snapshot history recorded yet (run EOD in Admin).', 16, 40);
      return;
    }

    const vals = points.map(p => Number(p[valueKey]));
    let minV = Math.min(...vals);
    let maxV = Math.max(...vals);
    const pad = (maxV - minV) * 0.15 || 100;
    minV -= pad; maxV += pad;

    ctx.strokeStyle = color || '#25f284';
    ctx.lineWidth = 2;
    ctx.beginPath();
    points.forEach((p, i) => {
      const x = points.length === 1 ? w / 2 : (i / (points.length - 1)) * (w - 20) + 10;
      const y = h - ((Number(p[valueKey]) - minV) / (maxV - minV)) * (h - 30) - 15;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // ---------------- WALLET SCREEN ----------------
  async function loadWalletView() {
    const container = document.getElementById('walletContent');
    if (!container) return;
    if (!state.dbConnected) { container.innerHTML = offlineBannerHtml('Wallet & Ledger'); return; }
    if (!state.token) { container.innerHTML = authRequiredBannerHtml('Wallet & Ledger'); return; }

    try {
      const offset = state.walletPage * state.pageSize;
      const [w, tx] = await Promise.all([
        apiFetch('/api/wallet'),
        apiFetch(`/api/wallet/transactions?limit=${state.pageSize}&offset=${offset}`)
      ]);
      state.wallet = w;
      renderHeaderUserChip();

      const rows = (tx.items || []).map(r => {
        const amt = Number(r.amount);
        const cls = amt > 0 ? 'green' : (amt < 0 ? 'red' : 'amber');
        return `
          <tr>
            <td>#${r.wtx_id}</td>
            <td><span class="db-pill ${cls}">${escapeHtml(r.txn_type)}</span></td>
            <td style="color:${amt >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${amt >= 0 ? '+' : ''}${fmtINR(amt)}</td>
            <td>${fmtINR(r.balance_after)}</td>
            <td>${escapeHtml(r.description || '—')}</td>
            <td style="color:var(--text-muted);">${new Date(r.created_at + 'Z').toLocaleString()}</td>
          </tr>
        `;
      }).join('');

      container.innerHTML = `
        <div class="db-kpi-grid">
          <div class="db-kpi-card"><div class="db-kpi-label">Total Balance</div><div class="db-kpi-val">${fmtINR(w.balance)}</div></div>
          <div class="db-kpi-card"><div class="db-kpi-label">Available Cash</div><div class="db-kpi-val" style="color:var(--acid-green);">${fmtINR(w.available_balance)}</div></div>
          <div class="db-kpi-card"><div class="db-kpi-label">Reserved in Orders</div><div class="db-kpi-val" style="color:var(--acid-amber);">${fmtINR(w.reserved_balance)}</div></div>
          <div class="db-kpi-card"><div class="db-kpi-label">Currency</div><div class="db-kpi-val">${escapeHtml(w.currency)}</div></div>
        </div>

        <div class="db-split-2">
          <div class="db-panel">
            <div class="db-panel-head">
              <span class="db-panel-title">Wallet Ledger (v_wallet_statement)</span>
              <span style="font-family:var(--font-mono);font-size:11px;color:var(--text-muted);">Total: ${tx.total}</span>
            </div>
            <div class="db-table-wrap">
              <table class="db-table">
                <thead><tr><th>ID</th><th>TYPE</th><th>AMOUNT</th><th>BALANCE AFTER</th><th>DESCRIPTION</th><th>TIME</th></tr></thead>
                <tbody>${rows || '<tr><td colspan="6" style="text-align:center;color:var(--text-muted);">No transactions</td></tr>'}</tbody>
              </table>
            </div>
            <div class="db-pagination">
              <button class="btn-obys" style="padding:6px 12px;" ${state.walletPage <= 0 ? 'disabled' : ''} onclick="window.BearBullDB.pageWallet(-1)">← Prev</button>
              <span>Page ${state.walletPage + 1}</span>
              <button class="btn-obys" style="padding:6px 12px;" ${(offset + state.pageSize >= tx.total) ? 'disabled' : ''} onclick="window.BearBullDB.pageWallet(1)">Next →</button>
            </div>
          </div>

          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Deposit / Withdraw</span></div>
            <div class="db-form-row">
              <label>Amount (₹)</label>
              <input id="walletAmtInput" type="number" min="1" step="100" value="10000" class="db-input">
            </div>
            <div class="db-form-row">
              <label>Note</label>
              <input id="walletDescInput" type="text" placeholder="UPI / NEFT transfer" class="db-input">
            </div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <button class="btn-obys btn-obys-acid" onclick="window.BearBullDB.walletAction('deposit')">+ Deposit</button>
              <button class="btn-obys" onclick="window.BearBullDB.walletAction('withdraw')">- Withdraw</button>
            </div>
            <div id="walletActionMsg" class="db-msg-box"></div>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div class="db-msg-box err" style="display:block;">${escapeHtml(err.message)}</div>`;
    }
  }

  async function walletAction(kind) {
    const amt = Number(document.getElementById('walletAmtInput').value);
    const desc = document.getElementById('walletDescInput').value.trim();
    try {
      await apiFetch(`/api/wallet/${kind}`, {
        method: 'POST',
        body: JSON.stringify({ amount: amt, description: desc || null })
      });
      await loadWalletView();
      setMsg('walletActionMsg', `${kind.toUpperCase()} of ${fmtINR(amt)} completed.`, true);
    } catch (err) {
      setMsg('walletActionMsg', err.message, false);
    }
  }

  function pageWallet(delta) {
    state.walletPage = Math.max(0, state.walletPage + delta);
    loadWalletView();
  }

  // ---------------- PORTFOLIO SCREEN ----------------
  async function loadPortfolioView() {
    const container = document.getElementById('portfolioContent');
    if (!container) return;
    if (!state.dbConnected) { container.innerHTML = offlineBannerHtml('Portfolio & P&L'); return; }
    if (!state.token) { container.innerHTML = authRequiredBannerHtml('Portfolio & P&L'); return; }

    try {
      const [sum, hold, alloc, hist] = await Promise.all([
        apiFetch('/api/portfolio'),
        apiFetch('/api/portfolio/holdings'),
        apiFetch('/api/portfolio/allocation'),
        apiFetch('/api/portfolio/history')
      ]);
      const holdings = hold.items || [];
      const totalPnl = Number(sum.total_pnl || 0);

      const holdRows = holdings.map(h => {
        const upnl = Number(h.unrealized_pnl || 0);
        return `
          <tr>
            <td><b>${escapeHtml(h.ticker)}</b><br><span style="font-size:10px;color:var(--text-muted);">${escapeHtml(h.company_name)}</span></td>
            <td>${Number(h.quantity).toFixed(2)} <span style="color:var(--text-muted);font-size:10px;">(res: ${Number(h.reserved_quantity).toFixed(2)})</span></td>
            <td>${fmtINR(h.avg_buy_price)}</td>
            <td>${fmtINR(h.current_price)}</td>
            <td>${fmtINR(h.market_value)}</td>
            <td style="color:${upnl >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${fmtINR(upnl)} (${fmtPct(h.unrealized_pnl_pct)})</td>
            <td style="color:${Number(h.realized_pnl) >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${fmtINR(h.realized_pnl)}</td>
          </tr>
        `;
      }).join('');

      const allocBars = (alloc.by_sector || []).map(a => `
        <div style="margin-bottom:12px;">
          <div style="display:flex;justify-content:space-between;font-family:var(--font-mono);font-size:12px;margin-bottom:4px;">
            <span>${escapeHtml(a.sector_name)}</span>
            <span>${fmtINR(a.market_value)} (${a.weight_pct}%)</span>
          </div>
          <div style="height:8px;background:#111;border-radius:4px;overflow:hidden;">
            <div style="height:100%;width:${Math.min(100, a.weight_pct)}%;background:var(--acid-cyan);"></div>
          </div>
        </div>
      `).join('');

      container.innerHTML = `
        <div class="db-kpi-grid">
          <div class="db-kpi-card"><div class="db-kpi-label">Total Equity</div><div class="db-kpi-val">${fmtINR(sum.total_equity)}</div></div>
          <div class="db-kpi-card"><div class="db-kpi-label">Holdings Value</div><div class="db-kpi-val" style="color:var(--acid-cyan);">${fmtINR(sum.holdings_market_value)}</div></div>
          <div class="db-kpi-card"><div class="db-kpi-label">Unrealized P&L</div><div class="db-kpi-val" style="color:${Number(sum.unrealized_pnl) >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${fmtINR(sum.unrealized_pnl)}</div></div>
          <div class="db-kpi-card"><div class="db-kpi-label">Total P&L (Realized + Unreal)</div><div class="db-kpi-val" style="color:${totalPnl >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${fmtINR(totalPnl)}</div></div>
        </div>

        <div class="db-panel">
          <div class="db-panel-head"><span class="db-panel-title">Holdings (v_portfolio_holdings)</span></div>
          <div class="db-table-wrap">
            <table class="db-table">
              <thead><tr><th>STOCK</th><th>QTY</th><th>AVG BUY</th><th>LTP</th><th>MKT VALUE</th><th>UNREALIZED P&L</th><th>REALIZED P&L</th></tr></thead>
              <tbody>${holdRows || '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);">No equity holdings yet.</td></tr>'}</tbody>
            </table>
          </div>
        </div>

        <div class="db-split-2">
          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Equity Curve (portfolio_snapshots)</span></div>
            <canvas id="portfolioEquityCanvas" style="width:100%;height:220px;display:block;"></canvas>
          </div>
          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Sector Allocation</span><span class="db-pill">Cash ${alloc.cash_weight_pct}%</span></div>
            ${allocBars || '<div style="color:var(--text-muted);font-family:var(--font-mono);font-size:12px;">100% Cash</div>'}
          </div>
        </div>
      `;
      drawLineSeries('portfolioEquityCanvas', hist.items || [], 'total_value', '#25f284');
    } catch (err) {
      container.innerHTML = `<div class="db-msg-box err" style="display:block;">${escapeHtml(err.message)}</div>`;
    }
  }

  // ---------------- ORDERS & TRANSACTIONS SCREEN ----------------
  async function loadOrdersView() {
    const container = document.getElementById('ordersContent');
    if (!container) return;
    if (!state.dbConnected) { container.innerHTML = offlineBannerHtml('Orders & Transactions'); return; }
    if (!state.token) { container.innerHTML = authRequiredBannerHtml('Orders & Transactions'); return; }

    try {
      const statusFilter = (document.getElementById('ordStatusFilter') || {}).value || '';
      const sideFilter = (document.getElementById('txSideFilter') || {}).value || '';
      const ordUrl = `/api/orders?limit=${state.pageSize}&offset=${state.ordersPage * state.pageSize}${statusFilter ? '&status=' + encodeURIComponent(statusFilter) : ''}`;
      const txUrl = `/api/transactions?limit=${state.pageSize}&offset=${state.txPage * state.pageSize}${sideFilter ? '&side=' + encodeURIComponent(sideFilter) : ''}`;

      const [orders, tx] = await Promise.all([apiFetch(ordUrl), apiFetch(txUrl)]);
      const ordRows = (orders.items || []).map(o => {
        const canCancel = o.status === 'PENDING' || o.status === 'PARTIAL';
        const stCls = o.status === 'FILLED' ? 'green' : (o.status === 'REJECTED' || o.status === 'CANCELLED' ? 'red' : 'amber');
        return `
          <tr>
            <td>#${o.order_id}</td>
            <td><b>${escapeHtml(o.ticker)}</b></td>
            <td><span class="db-pill ${o.side === 'BUY' ? 'green' : 'red'}">${escapeHtml(o.side)}</span> ${escapeHtml(o.order_type)}</td>
            <td>${o.filled_quantity} / ${o.quantity}</td>
            <td>${o.limit_price ? fmtINR(o.limit_price) : 'MKT'}</td>
            <td>${o.avg_fill_price ? fmtINR(o.avg_fill_price) : '—'}</td>
            <td><span class="db-pill ${stCls}">${escapeHtml(o.status)}</span></td>
            <td>${canCancel ? `<button class="btn-obys" style="padding:4px 10px;font-size:10px;" onclick="window.BearBullDB.cancelOrder(${o.order_id})">Cancel</button>` : escapeHtml(o.reject_reason || '—')}</td>
          </tr>
        `;
      }).join('');

      const txRows = (tx.items || []).map(t => `
        <tr>
          <td>#${t.trade_id}</td>
          <td><b>${escapeHtml(t.ticker)}</b></td>
          <td><span class="db-pill ${t.side === 'BUY' ? 'green' : 'red'}">${escapeHtml(t.side)}</span></td>
          <td>${fmtINR(t.price)}</td>
          <td>${Number(t.quantity).toFixed(2)}</td>
          <td>${fmtINR(t.notional)}</td>
          <td style="color:var(--text-muted);">${new Date(t.executed_at + 'Z').toLocaleString()}</td>
        </tr>
      `).join('');

      container.innerHTML = `
        <div class="db-panel">
          <div class="db-panel-head">
            <span class="db-panel-title">Orders (${orders.total})</span>
            <select id="ordStatusFilter" class="db-select" style="width:160px;" onchange="window.BearBullDB.loadOrdersView()">
              <option value="" ${statusFilter === '' ? 'selected' : ''}>All Statuses</option>
              <option value="PENDING" ${statusFilter === 'PENDING' ? 'selected' : ''}>PENDING</option>
              <option value="PARTIAL" ${statusFilter === 'PARTIAL' ? 'selected' : ''}>PARTIAL</option>
              <option value="FILLED" ${statusFilter === 'FILLED' ? 'selected' : ''}>FILLED</option>
              <option value="CANCELLED" ${statusFilter === 'CANCELLED' ? 'selected' : ''}>CANCELLED</option>
              <option value="REJECTED" ${statusFilter === 'REJECTED' ? 'selected' : ''}>REJECTED</option>
            </select>
          </div>
          <div class="db-table-wrap">
            <table class="db-table">
              <thead><tr><th>ID</th><th>STOCK</th><th>SIDE/TYPE</th><th>FILLS</th><th>LIMIT</th><th>AVG FILL</th><th>STATUS</th><th>ACTION / NOTE</th></tr></thead>
              <tbody>${ordRows || '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);">No orders found</td></tr>'}</tbody>
            </table>
          </div>
        </div>

        <div class="db-panel">
          <div class="db-panel-head">
            <span class="db-panel-title">Trade Execution History (v_transaction_history — ${tx.total})</span>
            <select id="txSideFilter" class="db-select" style="width:140px;" onchange="window.BearBullDB.loadOrdersView()">
              <option value="" ${sideFilter === '' ? 'selected' : ''}>All Sides</option>
              <option value="BUY" ${sideFilter === 'BUY' ? 'selected' : ''}>BUY</option>
              <option value="SELL" ${sideFilter === 'SELL' ? 'selected' : ''}>SELL</option>
            </select>
          </div>
          <div class="db-table-wrap">
            <table class="db-table">
              <thead><tr><th>TRADE</th><th>STOCK</th><th>SIDE</th><th>PRICE</th><th>QTY</th><th>NOTIONAL</th><th>EXECUTED</th></tr></thead>
              <tbody>${txRows || '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);">No executed trades yet</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div class="db-msg-box err" style="display:block;">${escapeHtml(err.message)}</div>`;
    }
  }

  async function cancelOrder(orderId) {
    try {
      await apiFetch(`/api/orders/${orderId}`, { method: 'DELETE' });
      state.wallet = await apiFetch('/api/wallet');
      renderHeaderUserChip();
      await loadOrdersView();
    } catch (err) {
      alert(err.message);
    }
  }

  // ---------------- ANALYTICS SCREEN ----------------
  async function loadAnalyticsView() {
    const container = document.getElementById('analyticsContent');
    if (!container) return;
    if (!state.dbConnected) { container.innerHTML = offlineBannerHtml('Analytics & Leaderboards'); return; }

    try {
      const [userLb, agentLb, runs, stocksRes] = await Promise.all([
        apiFetch('/api/analytics/leaderboard?limit=15'),
        apiFetch('/api/analytics/agents?limit=15'),
        apiFetch('/api/runs?limit=20'),
        apiFetch('/api/market/stocks')
      ]);
      state.stocks = stocksRes.items || [];
      const firstSid = state.selectedStockId || (state.stocks[0] && state.stocks[0].stock_id);
      const stockAn = firstSid ? await apiFetch(`/api/analytics/stock/${firstSid}?interval=1D`) : null;

      const userRows = (userLb.items || []).map(u => `
        <tr>
          <td>#${u.rank_pos}</td>
          <td><b>${escapeHtml(u.username)}</b></td>
          <td>${fmtINR(u.total_equity)}</td>
          <td style="color:${Number(u.total_return_pct) >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${fmtPct(u.total_return_pct)}</td>
        </tr>
      `).join('');

      const agentRows = (agentLb.items || []).map(a => `
        <tr>
          <td>#${a.rank_pos}</td>
          <td><b>${escapeHtml(a.display_name)}</b></td>
          <td><span class="db-pill cyan">${escapeHtml(a.archetype)}</span></td>
          <td>${fmtINR(a.equity)}</td>
          <td style="color:${Number(a.unrealized_pnl) >= 0 ? 'var(--acid-green)' : 'var(--acid-red)'};">${fmtINR(a.unrealized_pnl)}</td>
        </tr>
      `).join('');

      const seriesTail = (stockAn && stockAn.series ? stockAn.series.slice(-12).reverse() : []).map(r => `
        <tr>
          <td>${escapeHtml(String(r.bucket_start).slice(0, 10))}</td>
          <td>${fmtINR(r.close)}</td>
          <td>${fmtINR(r.sma_5)}</td>
          <td>${fmtINR(r.sma_20)}</td>
          <td>${Number(r.rolling_volatility_pct || 0).toFixed(2)}%</td>
        </tr>
      `).join('');

      container.innerHTML = `
        <div class="db-split-2">
          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Trader Leaderboard (v_leaderboard_users)</span></div>
            <table class="db-table">
              <thead><tr><th>RANK</th><th>TRADER</th><th>EQUITY</th><th>RETURN</th></tr></thead>
              <tbody>${userRows || '<tr><td colspan="4">No traders yet</td></tr>'}</tbody>
            </table>
          </div>

          <div class="db-panel">
            <div class="db-panel-head">
              <span class="db-panel-title">Agent Leaderboard (v_leaderboard_agents)</span>
              <span class="db-pill">${agentLb.run_id ? 'Run #' + agentLb.run_id : 'No runs yet'}</span>
            </div>
            <table class="db-table">
              <thead><tr><th>RANK</th><th>AGENT</th><th>ARCHETYPE</th><th>EQUITY</th><th>PNL</th></tr></thead>
              <tbody>${agentRows || '<tr><td colspan="5" style="color:var(--text-muted);">Run a backend simulation to populate DB agent snapshots.</td></tr>'}</tbody>
            </table>
          </div>
        </div>

        <div class="db-panel">
          <div class="db-panel-head">
            <span class="db-panel-title">SQL Stock Analytics (sp_stock_analytics + fn_sma) — ${stockAn ? escapeHtml(stockAn.stock.ticker) : ''}</span>
            <div style="font-family:var(--font-mono);font-size:12px;">
              SMA(5): <b style="color:var(--acid-cyan);">${stockAn ? fmtINR(stockAn.sma_5) : '—'}</b> ·
              SMA(20): <b style="color:var(--acid-green);">${stockAn ? fmtINR(stockAn.sma_20) : '—'}</b>
            </div>
          </div>
          <div class="db-table-wrap">
            <table class="db-table">
              <thead><tr><th>DATE</th><th>CLOSE</th><th>SMA(5)</th><th>SMA(20)</th><th>ROLLING VOL %</th></tr></thead>
              <tbody>${seriesTail || '<tr><td colspan="5">No series data</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div class="db-msg-box err" style="display:block;">${escapeHtml(err.message)}</div>`;
    }
  }

  // ---------------- ADMIN SCREEN ----------------
  async function loadAdminView() {
    const container = document.getElementById('adminContent');
    if (!container) return;
    if (!state.dbConnected) { container.innerHTML = offlineBannerHtml('Admin Console'); return; }
    if (!state.token || !state.user || state.user.role !== 'ADMIN') {
      container.innerHTML = `<div class="db-empty-banner"><h3>ADMIN Role Required</h3><p>Sign in with an ADMIN account (e.g. demo <code>admin</code>) to manage listings, dividends, and end-of-day settlement.</p></div>`;
      return;
    }

    try {
      const [sectors, divs, stocksRes] = await Promise.all([
        apiFetch('/api/admin/sectors'),
        apiFetch('/api/admin/dividends'),
        apiFetch('/api/market/stocks')
      ]);
      const secOpts = (sectors.items || []).map(s => `<option value="${s.sector_id}">${escapeHtml(s.name)}</option>`).join('');
      const stockOpts = (stocksRes.items || []).map(s => `<option value="${s.stock_id}">${escapeHtml(s.ticker)} (${fmtINR(s.current_price)})</option>`).join('');
      const divRows = (divs.items || []).map(d => `
        <tr>
          <td>#${d.dividend_id}</td>
          <td><b>${escapeHtml(d.ticker)}</b></td>
          <td>${fmtINR(d.amount_per_share)}</td>
          <td><span class="db-pill ${d.status === 'PAID' ? 'green' : 'amber'}">${escapeHtml(d.status)}</span></td>
          <td>${d.status === 'DECLARED' ? `<button class="btn-obys btn-obys-acid" style="padding:4px 10px;font-size:10px;" onclick="window.BearBullDB.payDividend(${d.dividend_id})">Pay (Cursor)</button>` : escapeHtml(d.paid_on || '—')}</td>
        </tr>
      `).join('');

      container.innerHTML = `
        <div class="db-split-2">
          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Create Listed Company & Stock</span></div>
            <div class="db-form-row"><label>Company Name</label><input id="admCoName" class="db-input" placeholder="Bharati Cloud Corp"></div>
            <div class="db-form-row"><label>Sector</label><select id="admCoSector" class="db-select">${secOpts}</select></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div class="db-form-row"><label>Ticker</label><input id="admStTicker" class="db-input" placeholder="BCLOUD"></div>
              <div class="db-form-row"><label>Initial Price (₹)</label><input id="admStPrice" type="number" value="750" class="db-input"></div>
            </div>
            <button class="btn-obys btn-obys-primary" onclick="window.BearBullDB.adminCreateListing()">Create Company + Stock →</button>
            <div id="admCreateMsg" class="db-msg-box"></div>
          </div>

          <div class="db-panel">
            <div class="db-panel-head"><span class="db-panel-title">Dividends & End-of-Day Settlement</span></div>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div class="db-form-row"><label>Stock</label><select id="admDivStock" class="db-select">${stockOpts}</select></div>
              <div class="db-form-row"><label>Amount / Share (₹)</label><input id="admDivAmt" type="number" step="0.5" value="10" class="db-input"></div>
            </div>
            <div style="display:flex;gap:10px;margin-bottom:14px;flex-wrap:wrap;">
              <button class="btn-obys btn-obys-acid" onclick="window.BearBullDB.declareDividend()">Declare Dividend</button>
              <button class="btn-obys" style="border-color:var(--acid-amber);color:var(--acid-amber);" onclick="window.BearBullDB.triggerEod()">Run End-of-Day (Cursors)</button>
            </div>
            <div id="admOpsMsg" class="db-msg-box"></div>
          </div>
        </div>

        <div class="db-panel">
          <div class="db-panel-head"><span class="db-panel-title">Declared & Paid Dividends</span></div>
          <table class="db-table">
            <thead><tr><th>ID</th><th>TICKER</th><th>AMOUNT/SHARE</th><th>STATUS</th><th>ACTION</th></tr></thead>
            <tbody>${divRows || '<tr><td colspan="5">No dividends declared</td></tr>'}</tbody>
          </table>
        </div>
      `;
    } catch (err) {
      container.innerHTML = `<div class="db-msg-box err" style="display:block;">${escapeHtml(err.message)}</div>`;
    }
  }

  async function adminCreateListing() {
    try {
      const co = await apiFetch('/api/admin/companies', {
        method: 'POST',
        body: JSON.stringify({
          name: document.getElementById('admCoName').value.trim(),
          sector_id: Number(document.getElementById('admCoSector').value)
        })
      });
      const st = await apiFetch('/api/admin/stocks', {
        method: 'POST',
        body: JSON.stringify({
          company_id: co.company_id,
          ticker: document.getElementById('admStTicker').value.trim(),
          initial_price: Number(document.getElementById('admStPrice').value)
        })
      });
      await loadAdminView();
      setMsg('admCreateMsg', `Listed ${st.ticker} (${co.name})`, true);
    } catch (err) {
      setMsg('admCreateMsg', err.message, false);
    }
  }

  async function declareDividend() {
    try {
      const d = await apiFetch('/api/admin/dividends', {
        method: 'POST',
        body: JSON.stringify({
          stock_id: Number(document.getElementById('admDivStock').value),
          amount_per_share: Number(document.getElementById('admDivAmt').value)
        })
      });
      await loadAdminView();
      setMsg('admOpsMsg', `Declared dividend #${d.dividend_id} for ${d.ticker}`, true);
    } catch (err) {
      setMsg('admOpsMsg', err.message, false);
    }
  }

  async function payDividend(divId) {
    try {
      const res = await apiFetch(`/api/admin/dividends/${divId}/pay`, { method: 'POST' });
      await loadAdminView();
      setMsg('admOpsMsg', `Paid dividend #${divId}: ${res.holders_paid} holders credited ${fmtINR(res.total_paid)}`, true);
    } catch (err) {
      setMsg('admOpsMsg', err.message, false);
    }
  }

  async function triggerEod() {
    try {
      const res = await apiFetch('/api/admin/eod', { method: 'POST' });
      setMsg('admOpsMsg', `EOD complete (${res.eod_date}): expired ${res.expired_day_orders} DAY orders, saved ${res.snapshots_taken} snapshots.`, true);
    } catch (err) {
      setMsg('admOpsMsg', err.message, false);
    }
  }

  function refreshActiveDbView() {
    if (isViewActive('view-markets')) loadMarketsView();
    else if (isViewActive('view-wallet')) loadWalletView();
    else if (isViewActive('view-portfolio')) loadPortfolioView();
    else if (isViewActive('view-orders')) loadOrdersView();
    else if (isViewActive('view-analytics')) loadAnalyticsView();
    else if (isViewActive('view-admin')) loadAdminView();
    else if (isViewActive('view-live-market')) renderLiveMarketTicket();
  }

  function onViewSwitch(viewId) {
    if (viewId === 'view-markets') loadMarketsView();
    else if (viewId === 'view-wallet') loadWalletView();
    else if (viewId === 'view-portfolio') loadPortfolioView();
    else if (viewId === 'view-orders') loadOrdersView();
    else if (viewId === 'view-analytics') loadAnalyticsView();
    else if (viewId === 'view-admin') loadAdminView();
    else if (viewId === 'view-live-market') renderLiveMarketTicket();
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const authForm = document.getElementById('authForm');
    if (authForm) authForm.addEventListener('submit', submitAuthForm);

    const authModal = document.getElementById('authModal');
    if (authModal) {
      authModal.addEventListener('click', e => {
        if (e.target === authModal) closeAuthModal();
      });
    }
    window.addEventListener('keydown', e => {
      if (e.key === 'Escape') closeAuthModal();
    });

    if (global.BearBullApp) {
      if (typeof global.BearBullApp.onViewSwitch === 'function') {
        global.BearBullApp.onViewSwitch(onViewSwitch);
      }
      if (typeof global.BearBullApp.registerCommands === 'function') {
        global.BearBullApp.registerCommands([
          { name: '🏛️ Markets Dashboard & Trade Ticket', target: 'view-markets' },
          { name: '💼 Portfolio & P&L Analytics', target: 'view-portfolio' },
          { name: '💳 Wallet & Ledger Statement', target: 'view-wallet' },
          { name: '🧾 Orders & Trade History', target: 'view-orders' },
          { name: '📊 Leaderboards & Stock SQL Analytics', target: 'view-analytics' },
          { name: '🛡️ Admin Console (ADMIN)', target: 'view-admin' },
          { name: '🔐 Sign In / Account Modal', action: () => openAuthModal('login') }
        ]);
      }
    }

    await checkHealth();
    await restoreSession();
    renderLiveMarketTicket();

    setInterval(async () => {
      await checkHealth();
      renderHeaderUserChip();
    }, 15000);
  });

  global.BearBullDB = {
    openAuthModal,
    closeAuthModal,
    setAuthMode,
    logoutUser,
    selectMarketStock,
    setHistoryInterval,
    searchMarket,
    setTicketSide,
    setTicketType,
    updateTicketEstimates,
    submitTicketOrder,
    walletAction,
    pageWallet,
    loadOrdersView,
    cancelOrder,
    adminCreateListing,
    declareDividend,
    payDividend,
    triggerEod
  };
})(window);
