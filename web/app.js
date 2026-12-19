(() => {
  'use strict';

  const STORAGE_KEY = 'home_expenses_app_pass_v1';
  const STORAGE_USER_KEY = 'home_expenses_app_user_v1';
  const state = {
    user: 'Anson',
    password: '',
    data: null,
    payer: 'Anson',
    entryMode: 'items',
    historySub: 'receipts',
    payerFilter: 'ALL',
    transferFrom: 'Samantha',
    transferTo: 'Anson',
    receiptImgObj: null,
    receiptCropPct: 72,
    itemPhotoDataUrl: '',
    transferProofDataUrl: '',
    statsPeriod: '7d',
    trendUnit: 'day',
    selectedCat: '',
    receiptType: 'grocery',
    typeFilter: 'ALL',
    notifiedPendingIds: new Set(),
    pollTimer: null,
  };

  function fmtHKD(n) {
    const val = Number(n) || 0;
    const abs = Math.abs(val).toLocaleString('en-HK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return (val < -0.004 ? '-HK$' : 'HK$') + abs;
  }

  function escapeHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function todayLocal() {
    const d = new Date();
    return (
      d.getFullYear() +
      '-' +
      String(d.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(d.getDate()).padStart(2, '0')
    );
  }

  function nowTimeLocal() {
    const d = new Date();
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2900);
  }

  function selectLoginUser(user) {
    state.user = user === 'Samantha' ? 'Samantha' : 'Anson';
    document.querySelectorAll('#loginUserPicker .login-pick-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.user === state.user);
    });
    const btn = document.getElementById('btnUnlock');
    if (btn && !btn.disabled) {
      btn.textContent = state.user === 'Samantha' ? '以粉紅齋豬身份登入 ✨' : '以黑屁豬身份登入 ✨';
    }
  }

  function setDefaultPayerForUser(user) {
    const target = user === 'Samantha' ? 'Samantha' : 'Anson';
    state.payer = target;
    document.querySelectorAll('#payerSegment .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.payer === target);
    });
  }

  async function apiFetch(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        'x-app-password': state.password,
        'x-app-user': state.user,
        ...(opts.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({ ok: false, message: `HTTP ${res.status}` }));
    if (res.status === 401) {
      lockApp('密碼唔啱，請重新輸入');
      throw new Error('Unauthorized');
    }
    return { status: res.status, data };
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && state.password) {
        loadLedger(false, true).catch(() => {});
      }
    }, 20000);
  }

  function lockApp(errMsg) {
    stopPolling();
    state.password = '';
    state.data = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('lockScreen').classList.remove('hidden');
    document.getElementById('lockErr').textContent = errMsg || '';
    selectLoginUser(state.user);
  }

  function unlockScreen() {
    document.getElementById('lockScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
    const pill = document.getElementById('topbarUserPill');
    if (pill) {
      pill.innerHTML = `${pigIcon(state.user, 'pig-sm')} ${state.user === 'Samantha' ? '粉紅齋豬' : '黑屁豬'}`;
    }
  }

  async function loadLedger(notify, silent) {
    if (!silent) document.getElementById('syncStatus').textContent = '同步中...';
    const { data } = await apiFetch('/api/ledger', { method: 'GET' });
    if (!data.ok) {
      if (!silent) showToast(data.message || '讀取失敗');
      return false;
    }
    const wasLoggedOut = !state.data;
    state.data = data;
    if (data.auth?.user) state.user = data.auth.user;
    try {
      localStorage.setItem(STORAGE_KEY, state.password);
      localStorage.setItem(STORAGE_USER_KEY, state.user);
    } catch {}
    unlockScreen();
    if (wasLoggedOut) {
      setDefaultPayerForUser(state.user);
      setTransferDir(state.user, state.user === 'Anson' ? 'Samantha' : 'Anson');
      startPolling();
    }
    renderAll();
    if (notify) showToast('已同步最新帳本');
    return true;
  }

  function switchTab(tab) {
    document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
    document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.getElementById('page-' + tab).classList.add('active');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setNetBadge(elId, val) {
    const el = document.getElementById(elId);
    el.classList.remove('net-pos', 'net-neg', 'net-zero');
    if (Math.abs(val) < 0.01) {
      el.classList.add('net-zero');
      el.textContent = '已清數';
    } else if (val > 0) {
      el.classList.add('net-pos');
      el.textContent = '應收 +' + fmtHKD(val);
    } else {
      el.classList.add('net-neg');
      el.textContent = '應付 ' + fmtHKD(val);
    }
  }

  function pigId(name) {
    return name === 'Samantha' ? '#pig-pink' : '#pig-black';
  }

  function pigIcon(name, sizeClass = 'pig-sm') {
    return `<svg class="pig-svg ${sizeClass}"><use href="${pigId(name)}"/></svg>`;
  }

  function pigNick(name) {
    if (name === 'Anson') return '黑屁豬';
    if (name === 'Samantha') return '粉紅齋豬';
    return escapeHtml(name);
  }

  function pigShortName(name) {
    if (name === 'Anson') return '黑屁豬 Anson';
    if (name === 'Samantha') return '粉紅齋豬 Samantha';
    return escapeHtml(name);
  }

  function buildWhatsAppNotifyUrl(t) {
    const appUrl = window.location.origin;
    const text = `🐷 ${pigNick(t.from)}啱啱上載咗過數平數紀錄（${fmtHKD(t.amount)} · ${t.note || 'PayMe 平數'}），請撳入「豬豬記帳本」確認收款先會完成平數：${appUrl}`;
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  function renderPendingAlerts() {
    const d = state.data;
    if (!d) return;
    const pending = Array.isArray(d.pendingTransfers)
      ? d.pendingTransfers
      : (d.transfers || []).filter((t) => t.status === 'pending');

    const forMe = pending.filter((t) => t.to === state.user);
    const byMe = pending.filter((t) => t.from === state.user);

    // Update Bell & Bottom Nav badges
    const bellBadge = document.getElementById('bellBadge');
    const navBadge = document.getElementById('navSettleBadge');
    if (bellBadge) {
      bellBadge.textContent = String(forMe.length);
      bellBadge.classList.toggle('hidden', forMe.length === 0);
    }
    if (navBadge) {
      navBadge.textContent = String(forMe.length);
      navBadge.classList.toggle('hidden', forMe.length === 0);
    }

    // Trigger Browser Notification for newly detected pending transfers addressed to current user
    if ('Notification' in window && Notification.permission === 'granted') {
      for (const t of forMe) {
        if (!state.notifiedPendingIds.has(t.id)) {
          state.notifiedPendingIds.add(t.id);
          try {
            new Notification(`🐷 待你確認平數 · ${fmtHKD(t.amount)}`, {
              body: `${pigShortName(t.from)} 上載咗過數紀錄（${t.note || 'PayMe 平數'}），請入 App 確認收款完成平數！`,
              icon: '/icon.svg',
            });
          } catch {}
        }
      }
    }

    let html = '';
    if (forMe.length) {
      html += `
        <section class="pending-card">
          <div class="pending-head">
            <span>🔔 有新入數紙待你確認平數！（${forMe.length} 筆）</span>
            <span>收款確認</span>
          </div>
          ${forMe
            .map(
              (t) => `
            <div class="pending-item-box">
              <div style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:13.5px;">
                ${pigIcon(t.from)} <span>${pigShortName(t.from)}</span>
                <span style="color:var(--pink-deep);">→</span>
                ${pigIcon(t.to)} <span>你</span>
              </div>
              <div class="pending-amt num">${fmtHKD(t.amount)}</div>
              <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(t.date)} · ${escapeHtml(t.note || 'PayMe 平數')}（確認後先會計入平數）</div>
              <div class="pending-actions">
                <button type="button" class="btn-confirm" onclick="window.__app.confirmTransfer(${t.id})">✅ 確認收到，完成平數</button>
                ${
                  t.proofUrl
                    ? `<button type="button" class="btn-proof" onclick="window.__app.openLightbox('${escapeHtml(t.proofUrl)}', '${escapeHtml(pigShortName(t.from) + ' 入數紙 · ' + fmtHKD(t.amount))}')">🖼️ 睇入數紙</button>`
                    : ''
                }
                <button type="button" class="btn-reject" onclick="window.__app.deleteTransfer(${t.id}, true)">❌ 退回</button>
              </div>
            </div>`
            )
            .join('')}
        </section>
      `;
    }

    if (byMe.length) {
      html += `
        <section class="pending-card waiting">
          <div class="pending-head">
            <span>⏳ 等待對方確認收款（${byMe.length} 筆）</span>
            <span>未計入結餘</span>
          </div>
          ${byMe
            .map(
              (t) => `
            <div class="pending-item-box">
              <div style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:13.5px;">
                ${pigIcon(t.from)} <span>你</span>
                <span style="color:var(--pink-deep);">→</span>
                ${pigIcon(t.to)} <span>${pigShortName(t.to)}</span>
              </div>
              <div class="pending-amt num">${fmtHKD(t.amount)}</div>
              <div style="font-size:12px;color:var(--text-muted);">${escapeHtml(t.date)} · ${escapeHtml(t.note || 'PayMe 平數')} · 需由 ${pigNick(t.to)} 登入確認先完成平數</div>
              <div class="pending-actions">
                <a class="btn-whatsapp" href="${buildWhatsAppNotifyUrl(t)}" target="_blank" rel="noopener">📲 WhatsApp 通知 ${pigNick(t.to)} 確認</a>
                ${
                  t.proofUrl
                    ? `<button type="button" class="btn-proof" onclick="window.__app.openLightbox('${escapeHtml(t.proofUrl)}', '${escapeHtml('你嘅入數紙 · ' + fmtHKD(t.amount))}')">🖼️ 睇入數紙</button>`
                    : ''
                }
                <button type="button" class="btn-reject" onclick="window.__app.deleteTransfer(${t.id}, false)">撤回</button>
              </div>
            </div>`
            )
            .join('')}
        </section>
      `;
    }

    ['homePendingBanner', 'settlePendingBanner'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.innerHTML = html;
      el.classList.toggle('hidden', !html);
    });
  }

  function cleanDisplayNote(note) {
    return String(note || '')
      .replace(/^\s*\[(餐廳用餐|水電煤賬單)\]\s*/gi, '')
      .trim();
  }

  const SUPERMARKET_RE =
    /(\byata\b|一田|don\s*don\s*donki|\bdonki\b|驚安|wellcome|惠康|parknshop|百佳|\bm\s*&\s*s\b|marks\s*&\s*spencer|馬莎|best\s*mart\s*360|優品\s*360|\baeon\b|永旺|city'?super|market\s*place|jasons|\bfusion\b|\btaste\b|\b759\b|阿信屋|mannings|萬寧|watsons|屈臣氏|hktvmall|大生生活|佳宝|佳寶|sogo|崇光|街市|超市|supermarket|grocery|groceries|藥房|pharmacy|muji|無印|ikea|宜家|uny|apita|fresh|新鮮生活|3hreesixty)/i;

  const UTILITY_MERCHANT_RE =
    /(港燈|香港電燈|hk\s*electric|hkelectric|hongkong\s*electric|中電|中華電力|\bclp\b|煤氣|中華煤氣|towngas|水務署|水費|電費|煤氣費|寬頻|hkbn|香港寬頻|netvigator|網上行|pccw|hkt|csl|smartone|3hk|管理費|物業管理|差餉|地租|utility|electricity|water\s*bill|gas\s*bill|broadband)/i;

  const UTILITY_ITEM_RE = /(電費|基本電費|燃料調整費|特別電費補貼|用電|水費|排污費|煤氣費|寬頻費|管理費|差餉|basic\s*charge|fuel\s*clause|electricity\s*subsidy|tariff)/i;

  const DINING_MERCHANT_RE =
    /(功德林|素食|齋|餐廳|茶餐廳|冰室|冰廳|酒樓|酒家|小廚|小館|私房菜|飯店|大排檔|茶居|點心|飲茶|拉麵|烏冬|麵家|麵館|車仔麵|雲吞麵|米線|譚仔|三哥|壽司|刺身|居酒屋|燒肉|烤肉|火鍋|打邊爐|放題|串燒|餃子|粥品|糖水|甜品|咖啡|茶室|西餐廳|扒房|海鮮坊|大家樂|大快活|美心|麥當勞|肯德基|薩莉亞|壽司郎|元氣|爭鮮|敏華|翠華|紅茶|太興|稻香|利苑|添好運|海底撈|牛角|溫野菜|一蘭|吉野家|食其家|sukiya|mos\s*burger|five\s*guys|shake\s*shack|pizza|burger|cafe|coffee|bistro|kitchen|restaurant|dining|diner|sushi|ramen|udon|izakaya|grill|noodle|dim\s*sum|vegetarian|vegan|eatery|bakery|foodpanda|keeta|deliveroo|uber\s*eats)/i;

  const DINING_ITEM_RE = /(服務費|加一|茶位|茶芥|茶\/水|堂食|煲仔飯|二人餐|套餐|午市|晚市|下午茶餐)/i;

  function isUtilityReceipt(r) {
    if (!r) return false;
    const note = String(r.note || '');
    if (/\[水電煤賬單\]/i.test(note)) return true;
    const merchant = String(r.merchant || '');
    if (UTILITY_MERCHANT_RE.test(merchant)) return true;
    const items = Array.isArray(r.items) ? r.items : [];
    if (items.some((it) => UTILITY_ITEM_RE.test(String(it.name || '') + ' ' + String(it.note || '')))) {
      return true;
    }
    return false;
  }

  function isDiningReceipt(r) {
    if (!r) return false;
    if (isUtilityReceipt(r)) return false;
    const note = String(r.note || '');
    if (/\[餐廳用餐\]/i.test(note)) return true;
    const merchant = String(r.merchant || '');
    if (SUPERMARKET_RE.test(merchant)) return false;
    if (DINING_MERCHANT_RE.test(merchant)) return true;
    if (/(檯號|入座|茶位|茶芥|加一|堂食|外賣|餐廳)/i.test(note)) return true;
    const items = Array.isArray(r.items) ? r.items : [];
    if (items.some((it) => DINING_ITEM_RE.test(String(it.name || '') + ' ' + String(it.note || '')))) {
      return true;
    }
    return false;
  }

  function getReceiptType(r) {
    if (isUtilityReceipt(r)) return 'utility';
    if (isDiningReceipt(r)) return 'dining';
    return 'grocery';
  }

  function renderTypeBadge(rtype) {
    if (rtype === 'utility') return '<span class="tag utility">⚡ 水電煤</span>';
    if (rtype === 'dining') return '<span class="tag dining">🍽️ 餐廳</span>';
    return '';
  }

  function renderReceiptRow(r) {
    const isSam = r.payer === 'Samantha';
    const rtype = getReceiptType(r);
    const pCount = (r.photos || []).length;
    return `
      <div class="receipt-item" onclick="window.__app.openDetail('${escapeHtml(r.id)}')">
        <div style="min-width:0;flex:1;">
          <div class="receipt-merchant">${escapeHtml(r.merchant)}</div>
          <div class="receipt-summary">${escapeHtml(r.summary || '（無項目摘要）')}</div>
          <div class="receipt-meta">
            <span class="tag ${isSam ? 'samantha' : ''}">${pigIcon(r.payer)} ${pigNick(r.payer)} 俾</span>
            ${renderTypeBadge(rtype)}
            <span>${escapeHtml(r.id)}</span>
            <span>${escapeHtml(r.date)}${r.time ? ' ' + escapeHtml(r.time) : ''}</span>
            ${pCount ? `<span class="tag photo">📷 ${pCount}</span>` : ''}
          </div>
        </div>
        <div class="receipt-right">
          <div class="receipt-total num">${fmtHKD(r.total)}</div>
          <div class="receipt-half num">各 ${fmtHKD(r.half)}</div>
        </div>
      </div>
    `;
  }

  function renderTransferRow(t, allowDelete) {
    const isPending = t.status === 'pending';
    const canConfirm = isPending && t.to === state.user;
    return `
      <div class="receipt-item" style="cursor:default;align-items:center;">
        <div style="flex:1;min-width:0;">
          <div class="receipt-merchant" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            ${pigIcon(t.from)} <span>${pigNick(t.from)}</span>
            <span style="color:var(--pink-deep);">→</span>
            ${pigIcon(t.to)} <span>${pigNick(t.to)}</span>
            <span class="status-pill ${isPending ? 'pending' : 'confirmed'}">${isPending ? '⏳ 待確認' : '✅ 已確認'}</span>
          </div>
          <div class="receipt-meta">
            <span>${escapeHtml(t.date)}</span>
            <span>${escapeHtml(t.note || '平數轉帳')}</span>
            ${
              t.proofUrl
                ? `<button type="button" class="tag photo" style="border:none;cursor:pointer;" onclick="window.__app.openLightbox('${escapeHtml(t.proofUrl)}', '${escapeHtml(pigNick(t.from) + '→' + pigNick(t.to) + ' 入數紙 · ' + fmtHKD(t.amount))}')">🖼️ 睇入數紙</button>`
                : ''
            }
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
          <div class="receipt-total num" style="color:${isPending ? 'var(--amber-text)' : 'var(--green-text)'};">${fmtHKD(t.amount)}</div>
          ${
            canConfirm
              ? `<button type="button" class="btn-confirm" style="min-width:auto;padding:6px 9px;font-size:12px;" onclick="window.__app.confirmTransfer(${t.id})">確認</button>`
              : ''
          }
          ${
            allowDelete
              ? `<button type="button" class="item-del" title="刪除" onclick="window.__app.deleteTransfer(${t.id}, ${isPending && t.to === state.user})">×</button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function renderAll() {
    const d = state.data;
    if (!d) return;
    const s = d.summary;
    const anson = s.members.Anson;
    const samantha = s.members.Samantha;

    document.getElementById('syncStatus').textContent = '即時同步 · ' + (d.meta?.syncedAt || '');
    document.getElementById('aiStatusTag').textContent = d.meta?.aiEnabled ? '✨ AI 讀單就緒' : '手動模式';

    renderPendingAlerts();

    const isSettled = s.settlementStatus !== 'pending';
    document.getElementById('heroCard').classList.toggle('settled', isSettled);
    document.getElementById('heroText').textContent = isSettled ? '兩隻豬仔已經清晒數啦！🎉' : s.settlementText;
    document.getElementById('heroCount').textContent = `共 ${s.totalReceipts} 張單據 · ${s.totalItems} 項紀錄`;
    document.getElementById('btnQuickSettle').classList.toggle('hidden', isSettled);

    const pigScene = document.getElementById('heroPigScene');
    if (pigScene) {
      if (isSettled) {
        pigScene.innerHTML = `
          <span class="pig-actor bounce">${pigIcon('Anson', 'pig-lg')}</span>
          <span class="hero-flow">💖 清數</span>
          <span class="pig-actor bounce">${pigIcon('Samantha', 'pig-lg')}</span>
        `;
      } else if (s.owesFrom === 'Samantha') {
        pigScene.innerHTML = `
          <span class="pig-actor bounce">${pigIcon('Samantha', 'pig-lg')}</span>
          <span class="hero-flow">💸 →</span>
          <span class="pig-actor">${pigIcon('Anson', 'pig-lg')}</span>
        `;
      } else {
        pigScene.innerHTML = `
          <span class="pig-actor bounce">${pigIcon('Anson', 'pig-lg')}</span>
          <span class="hero-flow">💸 →</span>
          <span class="pig-actor">${pigIcon('Samantha', 'pig-lg')}</span>
        `;
      }
    }

    document.getElementById('kpiTotal').textContent = fmtHKD(s.totalSpent);
    document.getElementById('kpiHalf').textContent = fmtHKD(s.halfEach);

    const paidSum = anson.paid + samantha.paid;
    const aPct = paidSum > 0 ? Math.round((anson.paid / paidSum) * 100) : 50;
    document.getElementById('barAnson').style.width = aPct + '%';
    document.getElementById('barSamantha').style.width = 100 - aPct + '%';
    document.getElementById('splitPctText').textContent = `黑屁豬 ${aPct}% · 粉紅齋豬 ${100 - aPct}%`;

    document.getElementById('ansonPaidMeta').textContent = '已墊支 ' + fmtHKD(anson.paid);
    document.getElementById('samanthaPaidMeta').textContent = '已墊支 ' + fmtHKD(samantha.paid);
    setNetBadge('ansonNetBadge', anson.net);
    setNetBadge('samanthaNetBadge', samantha.net);

    const recentEl = document.getElementById('recentReceiptsList');
    recentEl.innerHTML = d.receipts.length
      ? d.receipts.slice(0, 4).map(renderReceiptRow).join('')
      : '<div class="empty-state">未有消費紀錄，撳下方「入數」開始記帳！</div>';

    renderHistory();
    renderSettlePage();
    renderStats();
  }

  function renderHistory() {
    const d = state.data;
    if (!d) return;
    const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
    const pf = state.payerFilter;
    const tf = state.typeFilter;
    const container = document.getElementById('historyList');
    const showFilters = state.historySub !== 'transfers';
    document.getElementById('payerFilterChips').style.display = showFilters ? 'flex' : 'none';
    const typeChipsEl = document.getElementById('typeFilterChips');
    if (typeChipsEl) typeChipsEl.style.display = showFilters ? 'flex' : 'none';

    const receiptTypeMap = new Map((d.receipts || []).map((r) => [r.id, getReceiptType(r)]));

    if (state.historySub === 'receipts') {
      const list = d.receipts.filter((r) => {
        if (pf !== 'ALL' && r.payer !== pf) return false;
        const rt = receiptTypeMap.get(r.id);
        if (tf !== 'ALL' && rt !== tf) return false;
        if (!q) return true;
        return (r.id + ' ' + r.merchant + ' ' + r.summary + ' ' + r.note + ' ' + r.date).toLowerCase().includes(q);
      });
      container.innerHTML = list.length
        ? list.map(renderReceiptRow).join('')
        : '<div class="empty-state">搵唔到符合條件嘅消費單據</div>';
    } else if (state.historySub === 'items') {
      const list = d.items.filter((it) => {
        if (pf !== 'ALL' && it.payer !== pf) return false;
        const rt = receiptTypeMap.get(it.receiptId) || 'grocery';
        if (tf !== 'ALL' && rt !== tf) return false;
        if (!q) return true;
        return (it.receiptId + ' ' + it.merchant + ' ' + it.name + ' ' + it.note + ' ' + it.date)
          .toLowerCase()
          .includes(q);
      });
      container.innerHTML = list.length
        ? list
            .map(
              (it) => `
          <div class="receipt-item" onclick="window.__app.openDetail('${escapeHtml(it.receiptId)}')">
            <div style="min-width:0;flex:1;">
              <div class="receipt-merchant">${escapeHtml(it.name)}</div>
              <div class="receipt-meta">
                <span class="tag ${it.payer === 'Samantha' ? 'samantha' : ''}">${pigIcon(it.payer)} ${pigNick(it.payer)}</span>
                ${renderTypeBadge(receiptTypeMap.get(it.receiptId))}
                <span>${escapeHtml(it.merchant)}</span>
                <span>${escapeHtml(it.date)}${it.time ? ' ' + escapeHtml(it.time) : ''}</span>
                ${it.discount < 0 ? `<span style="color:var(--green-text);font-weight:700;">折 ${fmtHKD(it.discount)}</span>` : ''}
              </div>
            </div>
            <div class="receipt-right">
              <div class="receipt-total num">${fmtHKD(it.finalPrice)}</div>
              <div class="receipt-half num">×${it.qty} (原 ${fmtHKD(it.originalPrice)})</div>
            </div>
          </div>`
            )
            .join('')
        : '<div class="empty-state">搵唔到符合條件嘅貨品／菜式明細</div>';
    } else {
      const list = d.transfers.filter((t) => {
        if (!q) return true;
        return (t.from + ' ' + t.to + ' ' + t.note + ' ' + t.date).toLowerCase().includes(q);
      });
      container.innerHTML = list.length
        ? list.map((t) => renderTransferRow(t, true)).join('')
        : '<div class="empty-state">暫時未有平數紀錄</div>';
    }
  }

  function renderSettlePage() {
    const d = state.data;
    if (!d) return;
    const s = d.summary;
    document.getElementById('settleSuggestText').textContent = s.settlementText;
    document.getElementById('btnFillSuggested').classList.toggle('hidden', s.settlementStatus !== 'pending');
    document.getElementById('settleHistoryList').innerHTML = d.transfers.length
      ? d.transfers.map((t) => renderTransferRow(t, true)).join('')
      : '<div class="empty-state">暫時未有轉帳紀錄</div>';
  }

  function openDetail(receiptId) {
    const r = (state.data?.receipts || []).find((x) => x.id === receiptId);
    if (!r) return;
    const rtype = getReceiptType(r);
    const displayNote = cleanDisplayNote(r.note);
    document.getElementById('detailTitle').textContent = `${r.id} · ${r.merchant}`;

    const typeLabel =
      rtype === 'utility'
        ? '<span class="tag utility">⚡ 水電煤・屋企賬單</span>'
        : rtype === 'dining'
          ? '<span class="tag dining">🍽️ 餐廳 / 出街食飯</span>'
          : '🛒 屋企買嘢 / 超市';

    let html = `
      <div class="detail-kv"><span>消費類型</span><span>${typeLabel}</span></div>
      <div class="detail-kv"><span>日期時間</span><span>${escapeHtml(r.date)} ${escapeHtml(r.time)}</span></div>
      <div class="detail-kv"><span>付款人</span><span>${pigIcon(r.payer)} ${pigShortName(r.payer)}</span></div>
      <div class="detail-kv"><span>總金額 / 每人一半</span><span class="num">${fmtHKD(r.total)} / ${fmtHKD(r.half)}</span></div>
      ${r.paymentMethod ? `<div class="detail-kv"><span>付款方式</span><span>${escapeHtml(r.paymentMethod)}</span></div>` : ''}
      ${displayNote ? `<div class="detail-kv"><span>備註</span><span>${escapeHtml(displayNote)}</span></div>` : ''}
    `;

    if (r.photos && r.photos.length) {
      html += `<div class="photo-grid">${r.photos
        .map(
          (p) => `
        <button type="button" class="photo-thumb" onclick="window.__app.openLightbox('${escapeHtml(p.url)}', '${escapeHtml(r.id + ' · ' + r.merchant + ' · ' + p.caption)}')">
          <img src="${escapeHtml(p.url)}" alt="${escapeHtml(p.caption)}" loading="lazy" />
          <span class="photo-cap">${escapeHtml(p.caption)}</span>
        </button>`
        )
        .join('')}</div>`;
    }

    if (r.items && r.items.length) {
      html += `<div style="margin-top:12px;font-size:13px;font-weight:700;color:var(--text-muted);margin-bottom:4px;">購物明細（共 ${r.items.length} 項）</div>`;
      html += r.items
        .map(
          (it) => `
        <div style="display:flex;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid var(--border);">
          <div>
            <div style="font-weight:600;font-size:14px;">${escapeHtml(it.name)}</div>
            <div style="font-size:12px;color:var(--text-muted);">
              數量 ${it.qty} · 單價 ${fmtHKD(it.originalPrice)}
              ${it.discount < 0 ? ` · <span style="color:var(--green-text);font-weight:700;">折 ${fmtHKD(it.discount)}</span>` : ''}
              ${it.note ? ` · ${escapeHtml(it.note)}` : ''}
            </div>
          </div>
          <div style="font-weight:700;font-size:14px;flex-shrink:0;" class="num">${fmtHKD(it.finalPrice)}</div>
        </div>`
        )
        .join('');
    }

    html += `<button type="button" class="btn-danger-soft" onclick="window.__app.deleteReceipt('${escapeHtml(r.id)}')">🗑️ 刪除此筆消費紀錄 (${escapeHtml(r.id)})</button>`;
    document.getElementById('detailBody').innerHTML = html;
    document.getElementById('detailModal').classList.add('open');
  }

  function closeDetail() {
    document.getElementById('detailModal').classList.remove('open');
  }

  function openLightbox(url, caption) {
    document.getElementById('lightboxImg').src = url;
    document.getElementById('lightboxCaption').textContent = caption || '';
    document.getElementById('photoLightbox').classList.remove('hidden');
  }

  function closeLightbox() {
    document.getElementById('photoLightbox').classList.add('hidden');
    document.getElementById('lightboxImg').src = '';
  }

  async function deleteReceipt(id) {
    if (!confirm(`確定要刪除單據 ${id}（連同明細同相片）嗎？刪除後無法還原。`)) return;
    const { data } = await apiFetch(`/api/expense?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!data.ok) return showToast(data.message || '刪除失敗');
    state.data = data;
    closeDetail();
    renderAll();
    showToast(data.message || `已刪除 ${id}`);
  }

  async function deleteTransfer(id, isReject) {
    const msg = isReject
      ? '確定未收到／要退回呢筆待確認平數紀錄嗎？'
      : '確定要撤回／刪除呢筆平數轉帳紀錄嗎？';
    if (!confirm(msg)) return;
    const { data } = await apiFetch(`/api/transfer?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!data.ok) return showToast(data.message || '操作失敗');
    state.data = data;
    renderAll();
    showToast(isReject ? '已退回該筆待確認平數紀錄' : data.message || '已刪除轉帳紀錄');
  }

  // ---- Client-side Image Compression & Privacy Crop ----
  function loadFileToImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('未能讀取相片'));
        img.src = ev.target.result;
      };
      reader.onerror = () => reject(new Error('讀取檔案失敗'));
      reader.readAsDataURL(file);
    });
  }

  function renderImageToJpeg(img, maxSide, cropTopPct) {
    const keepRatio = Math.max(0.35, Math.min(1, (cropTopPct || 100) / 100));
    const srcW = img.width;
    const srcH = Math.round(img.height * keepRatio);
    let dstW = srcW;
    let dstH = srcH;
    if (dstW > maxSide || dstH > maxSide) {
      if (dstW > dstH) {
        dstH = Math.round((dstH * maxSide) / dstW);
        dstW = maxSide;
      } else {
        dstW = Math.round((dstW * maxSide) / dstH);
        dstH = maxSide;
      }
    }
    const canvas = document.createElement('canvas');
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, srcW, srcH, 0, 0, dstW, dstH);
    return canvas.toDataURL('image/jpeg', 0.80);
  }

  async function onPickReceipt(file) {
    if (!file) return;
    try {
      const img = await loadFileToImage(file);
      state.receiptImgObj = img;
      document.getElementById('receiptPreviewImg').src = renderImageToJpeg(img, 1000, 100);
      document.getElementById('receiptPreviewWrap').classList.remove('hidden');
      updateCropOverlay();
      showToast('已載入收據，可先拉動滑桿裁走底部卡資料，再按 AI 讀單');
    } catch (e) {
      showToast(e.message);
    }
  }

  function updateCropOverlay() {
    const pct = Number(document.getElementById('cropRange').value) || 72;
    state.receiptCropPct = pct;
    const cutPct = 100 - pct;
    const mask = document.getElementById('receiptCropMask');
    mask.style.height = cutPct + '%';
    mask.style.display = cutPct > 2 ? 'flex' : 'none';
    document.getElementById('cropPctLabel').textContent = cutPct > 0 ? `保留上方 ${pct}%（裁走底 ${cutPct}%）` : '保留全圖 100%';
  }

  function clearReceiptImage() {
    state.receiptImgObj = null;
    document.getElementById('receiptPreviewImg').src = '';
    document.getElementById('receiptPreviewWrap').classList.add('hidden');
    document.getElementById('fileReceiptCam').value = '';
    document.getElementById('fileReceiptAlbum').value = '';
  }

  async function onPickItemPhoto(file) {
    if (!file) return;
    try {
      const img = await loadFileToImage(file);
      state.itemPhotoDataUrl = renderImageToJpeg(img, 1080, 100);
      document.getElementById('itemPreviewImg').src = state.itemPhotoDataUrl;
      document.getElementById('itemPreviewWrap').classList.remove('hidden');
      showToast('已載入貨品相片（已自動壓縮並清除定位）');
    } catch (e) {
      showToast(e.message);
    }
  }

  function clearItemPhoto() {
    state.itemPhotoDataUrl = '';
    document.getElementById('itemPreviewImg').src = '';
    document.getElementById('itemPreviewWrap').classList.add('hidden');
    document.getElementById('fileItemCam').value = '';
    document.getElementById('fileItemAlbum').value = '';
  }

  async function analyzeReceiptAI() {
    if (!state.receiptImgObj) return showToast('請先影相或揀選收據相片');
    const btn = document.getElementById('btnAnalyzeAI');
    btn.disabled = true;
    btn.textContent = '✨ AI 識別中（約 3 秒）...';
    try {
      // Send cropped receipt (respecting privacy crop slider!) for AI OCR
      const ocrDataUrl = renderImageToJpeg(state.receiptImgObj, 1280, state.receiptCropPct);
      const { data } = await apiFetch('/api/analyze-receipt', {
        method: 'POST',
        body: JSON.stringify({ dataUrl: ocrDataUrl }),
      });
      if (!data.ok) {
        showToast(data.message || 'AI 讀單失敗');
        return;
      }
      const d = data.data || {};
      if (d.merchant) document.getElementById('inMerchant').value = d.merchant;
      if (d.date) document.getElementById('inDate').value = d.date;
      if (d.time) document.getElementById('inTime').value = d.time;
      if (d.paymentMethod) document.getElementById('inPayMethod').value = d.paymentMethod;
      if (d.note) document.getElementById('inNotes').value = d.note;
      if (d.total) document.getElementById('inTotal').value = Number(d.total).toFixed(2);

      const detectedType =
        d.receiptType === 'utility' || isUtilityReceipt({ merchant: d.merchant, note: d.note, items: d.items })
          ? 'utility'
          : d.receiptType === 'dining' || isDiningReceipt({ merchant: d.merchant, note: d.note, items: d.items })
            ? 'dining'
            : 'grocery';
      setReceiptType(detectedType);

      // Privacy guard: utility bills contain home address & account number at top/bottom, so auto-uncheck saving image
      if (detectedType === 'utility') {
        const chk = document.getElementById('chkSaveReceipt');
        if (chk) chk.checked = false;
      }

      if (Array.isArray(d.items) && d.items.length > 0) {
        setEntryMode('items');
        document.getElementById('itemsContainer').innerHTML = '';
        d.items.forEach((it) => addItemRow(it));
        recalcItemsSum(false);
      }
      showToast(
        detectedType === 'utility'
          ? '⚡ AI 已辨認為水電煤賬單（已自動隱藏住址／戶口並取消儲存原圖）！請核對後入數'
          : detectedType === 'dining'
            ? '✨ AI 讀單完成（已自動辨認為 🍽️ 餐廳食飯）！請核對後按確定入數'
            : '✨ AI 讀單完成！請核對後按確定入數'
      );
    } catch (e) {
      if (e.message !== 'Unauthorized') showToast('AI 讀單連線失敗，請重試');
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ AI 幫豬仔讀單';
    }
  }

  // ---- Dynamic Item Rows ----
  function addItemRow(prefill) {
    const it = prefill || { name: '', qty: 1, originalPrice: '', discount: 0, note: '' };
    const wrap = document.createElement('div');
    wrap.className = 'item-card';
    wrap.innerHTML = `
      <div class="item-card-top">
        <input type="text" class="input item-name" placeholder="貨品／菜式／賬單項目（如：電費 / 煲仔飯）" value="${escapeHtml(it.name)}" />
        <button type="button" class="item-del" title="刪除">×</button>
      </div>
      <div class="item-nums">
        <div>
          <label>數量</label>
          <input type="number" step="1" min="1" class="input num item-qty" value="${it.qty || 1}" />
        </div>
        <div>
          <label>單價</label>
          <input type="number" step="0.01" inputmode="decimal" class="input num item-orig" placeholder="0.00" value="${it.originalPrice !== '' && it.originalPrice !== undefined ? it.originalPrice : ''}" />
        </div>
        <div>
          <label>折扣(負數)</label>
          <input type="number" step="0.01" inputmode="decimal" class="input num item-disc" value="${it.discount || 0}" />
        </div>
        <div>
          <label>實付</label>
          <div class="item-actual num">$0.00</div>
        </div>
      </div>
      <input type="text" class="input item-note" placeholder="優惠／備註（可選）" value="${escapeHtml(it.note || '')}" style="margin-top:6px;padding:7px 10px;font-size:12.5px;" />
    `;
    wrap.querySelector('.item-del').addEventListener('click', () => {
      wrap.remove();
      recalcItemsSum(true);
    });
    wrap.querySelectorAll('.item-qty, .item-orig, .item-disc').forEach((inp) => {
      inp.addEventListener('input', () => recalcItemsSum(true));
    });
    document.getElementById('itemsContainer').appendChild(wrap);
    recalcItemsSum(false);
  }

  function collectItems() {
    const rows = [];
    document.querySelectorAll('#itemsContainer .item-card').forEach((card) => {
      const name = card.querySelector('.item-name').value.trim();
      const qty = Number(card.querySelector('.item-qty').value) || 1;
      const orig = Number(card.querySelector('.item-orig').value) || 0;
      let disc = Number(card.querySelector('.item-disc').value) || 0;
      if (disc > 0) disc = -disc;
      const actual = Math.round((qty * orig + disc) * 100) / 100;
      card.querySelector('.item-actual').textContent = '$' + actual.toFixed(2);
      const note = card.querySelector('.item-note').value.trim();
      if (name || orig > 0) {
        rows.push({ name, qty, originalPrice: orig, discount: disc, finalPrice: actual, note });
      }
    });
    return rows;
  }

  function recalcItemsSum(syncTotal) {
    const rows = collectItems();
    const sum = Math.round(rows.reduce((acc, r) => acc + r.finalPrice, 0) * 100) / 100;
    document.getElementById('itemsSumText').textContent = fmtHKD(sum);
    const totalInput = document.getElementById('inTotal');
    if (syncTotal && state.entryMode === 'items') {
      totalInput.value = sum > 0 ? sum.toFixed(2) : '';
    }
    const typedTotal = Number(totalInput.value) || 0;
    const bar = document.getElementById('itemsSumBar');
    if (typedTotal > 0 && Math.abs(typedTotal - sum) >= 0.01) {
      bar.classList.add('warn');
      bar.firstElementChild.textContent = '留意：明細加總同總額差 ' + fmtHKD(typedTotal - sum);
    } else {
      bar.classList.remove('warn');
      bar.firstElementChild.textContent = '明細自動加總（已吻合）';
    }
  }

  function setEntryMode(mode) {
    state.entryMode = mode;
    document.querySelectorAll('#entryModeSeg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.mode === mode));
    document.getElementById('itemsModeBlock').classList.toggle('hidden', mode !== 'items');
    document.getElementById('quickModeBlock').classList.toggle('hidden', mode !== 'quick');
  }

  function setReceiptType(rtype) {
    state.receiptType = rtype === 'dining' ? 'dining' : rtype === 'utility' ? 'utility' : 'grocery';
    document.querySelectorAll('#receiptTypeSeg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.rtype === state.receiptType));
  }

  async function submitExpense(forceDuplicate) {
    const merchant = document.getElementById('inMerchant').value.trim();
    const total = Number(document.getElementById('inTotal').value) || 0;
    if (!merchant) return showToast('請填寫商戶／餐廳／公用事業名稱');
    if (total <= 0) return showToast('請輸入有效嘅總金額');

    const photos = [];
    if (state.itemPhotoDataUrl) {
      photos.push({ dataUrl: state.itemPhotoDataUrl, kind: 'item', caption: state.receiptType === 'dining' ? '美食實物相' : '貨品實物相' });
    }
    if (state.receiptImgObj && document.getElementById('chkSaveReceipt').checked) {
      const croppedUrl = renderImageToJpeg(state.receiptImgObj, 1080, state.receiptCropPct);
      photos.push({ dataUrl: croppedUrl, kind: 'receipt', caption: '單據相（已裁切）' });
    }

    const items = state.entryMode === 'items' ? collectItems().filter((x) => x.name) : [];
    const rawNote = cleanDisplayNote(document.getElementById('inNotes').value.trim());
    const typePrefix =
      state.receiptType === 'utility' ? '[水電煤賬單]' : state.receiptType === 'dining' ? '[餐廳用餐]' : '';
    const finalNote = typePrefix ? (rawNote ? `${typePrefix} ${rawNote}` : typePrefix) : rawNote;

    const payload = {
      merchant,
      date: document.getElementById('inDate').value || todayLocal(),
      time: document.getElementById('inTime').value || '',
      payer: state.payer,
      total,
      summary: state.entryMode === 'quick' ? document.getElementById('inQuickSummary').value.trim() : '',
      items,
      paymentMethod: document.getElementById('inPayMethod').value.trim(),
      note: finalNote,
      photos,
      forceDuplicate: Boolean(forceDuplicate),
    };

    const btn = document.getElementById('btnSubmitExpense');
    btn.disabled = true;
    btn.textContent = '同步儲存中...';
    try {
      const { data } = await apiFetch('/api/expense', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (data.isDuplicate) {
        if (confirm(data.message)) {
          btn.disabled = false;
          btn.textContent = '確定入數 ✨（即時同步兩部手機）';
          return submitExpense(true);
        }
        return;
      }
      if (!data.ok) return showToast(data.message || '儲存失敗');
      state.data = data;
      resetExpenseForm();
      renderAll();
      showToast(data.message || '已成功入數！');
      switchTab('home');
    } catch (e) {
      if (e.message !== 'Unauthorized') showToast('儲存失敗，請檢查網絡重試');
    } finally {
      btn.disabled = false;
      btn.textContent = '確定入數 ✨（即時同步兩部手機）';
    }
  }

  function resetExpenseForm() {
    clearReceiptImage();
    clearItemPhoto();
    setReceiptType('grocery');
    const chk = document.getElementById('chkSaveReceipt');
    if (chk) chk.checked = true;
    document.getElementById('inMerchant').value = '';
    document.getElementById('inDate').value = todayLocal();
    document.getElementById('inTime').value = nowTimeLocal();
    document.getElementById('inTotal').value = '';
    document.getElementById('inQuickSummary').value = '';
    document.getElementById('inPayMethod').value = '';
    document.getElementById('inNotes').value = '';
    document.getElementById('itemsContainer').innerHTML = '';
    addItemRow();
    recalcItemsSum(false);
  }

  function updateTransferBtnText() {
    const btn = document.getElementById('btnSubmitTransfer');
    if (!btn || btn.disabled) return;
    if (state.transferTo === state.user) {
      btn.textContent = '確認收到並完成平數 ✅';
    } else {
      btn.textContent = `上載入數紙，通知${pigNick(state.transferTo)}確認 🔔`;
    }
  }

  function setTransferDir(from, to) {
    state.transferFrom = from;
    state.transferTo = to;
    document.querySelectorAll('#transferDirSeg .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.from === from);
    });
    updateTransferBtnText();
  }

  function fillSuggestedTransfer() {
    const s = state.data?.summary;
    if (!s || s.settlementStatus !== 'pending') return showToast('目前已經清數啦！');
    setTransferDir(s.owesFrom, s.owesTo);
    document.getElementById('xferAmount').value = s.owesAmount.toFixed(2);
    document.getElementById('xferDate').value = todayLocal();
    showToast('已填入建議平數金額');
  }

  async function confirmTransfer(id) {
    if (!confirm('確認已經收到呢筆過數，正式完成平數嗎？')) return;
    try {
      const { data } = await apiFetch('/api/transfer', {
        method: 'PATCH',
        body: JSON.stringify({ id }),
      });
      if (!data.ok) return showToast(data.message || '確認失敗');
      state.data = data;
      renderAll();
      showToast(data.message || '✅ 已確認收款，平數完成！');
    } catch (e) {
      if (e.message !== 'Unauthorized') showToast('確認失敗，請重試');
    }
  }

  async function submitTransfer() {
    const amount = Number(document.getElementById('xferAmount').value) || 0;
    if (amount <= 0) return showToast('請輸入有效金額');
    const btn = document.getElementById('btnSubmitTransfer');
    btn.disabled = true;
    btn.textContent = '上載並通知中...';
    try {
      const attachProof = Boolean(
        state.transferProofDataUrl && document.getElementById('chkSaveTransferProof')?.checked
      );
      const { data } = await apiFetch('/api/transfer', {
        method: 'POST',
        body: JSON.stringify({
          date: document.getElementById('xferDate').value || todayLocal(),
          from: state.transferFrom,
          to: state.transferTo,
          amount,
          note: document.getElementById('xferNote').value.trim(),
          proofDataUrl: attachProof ? state.transferProofDataUrl : '',
        }),
      });
      if (!data.ok) return showToast(data.message || '記錄失敗');
      state.data = data;
      document.getElementById('xferAmount').value = '';
      clearTransferProof();
      renderAll();
      showToast(data.message || '已上載入數紙，等對方確認！');
      switchTab('home');
    } catch (e) {
      if (e.message !== 'Unauthorized') showToast('記錄失敗，請重試');
    } finally {
      btn.disabled = false;
      updateTransferBtnText();
    }
  }

  async function onPickTransferProof(file) {
    if (!file) return;
    try {
      const img = await loadFileToImage(file);
      state.transferProofDataUrl = renderImageToJpeg(img, 1080, 100);
      document.getElementById('transferProofImg').src = state.transferProofDataUrl;
      document.getElementById('transferProofWrap').classList.remove('hidden');
      await analyzeTransferAI();
    } catch (e) {
      showToast(e.message);
    }
  }

  function clearTransferProof() {
    state.transferProofDataUrl = '';
    const imgEl = document.getElementById('transferProofImg');
    if (imgEl) imgEl.src = '';
    const wrapEl = document.getElementById('transferProofWrap');
    if (wrapEl) wrapEl.classList.add('hidden');
    const fileEl = document.getElementById('fileTransferProof');
    if (fileEl) fileEl.value = '';
  }

  async function analyzeTransferAI() {
    if (!state.transferProofDataUrl) return showToast('請先揀選入數紙截圖');
    const btn = document.getElementById('btnAnalyzeTransfer');
    btn.disabled = true;
    btn.textContent = '✨ AI 識別入數紙中...';
    try {
      const { data } = await apiFetch('/api/analyze-transfer', {
        method: 'POST',
        body: JSON.stringify({ dataUrl: state.transferProofDataUrl }),
      });
      if (!data.ok) {
        showToast(data.message || 'AI 識別入數紙失敗');
        return;
      }
      const d = data.data || {};
      if (d.from && d.to) setTransferDir(d.from, d.to);
      if (d.amount > 0) document.getElementById('xferAmount').value = Number(d.amount).toFixed(2);
      if (d.date) document.getElementById('xferDate').value = d.date;
      if (d.note) {
        document.getElementById('xferNote').value = d.note;
        document.querySelectorAll('#xferMethodChips .chip').forEach((c) => {
          c.classList.toggle('active', c.dataset.val === d.note);
        });
      }
      showToast('✨ AI 識別完成！核對後撳下方掣上載通知對方確認');
    } catch (e) {
      if (e.message !== 'Unauthorized') showToast('AI 識別連線失敗，請重試');
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ 重新 AI 識別';
    }
  }

  // ---- Events ----
  document.querySelectorAll('#loginUserPicker .login-pick-btn').forEach((btn) => {
    btn.addEventListener('click', () => selectLoginUser(btn.dataset.user));
  });

  document.getElementById('btnTogglePass').addEventListener('click', () => {
    const inp = document.getElementById('passInput');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });

  document.getElementById('lockForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pass = document.getElementById('passInput').value.trim();
    if (!pass) return;
    const btn = document.getElementById('btnUnlock');
    btn.disabled = true;
    btn.textContent = '驗證中...';
    document.getElementById('lockErr').textContent = '';
    state.password = pass;
    try {
      await loadLedger(false);
    } catch {
      // handled by apiFetch
    } finally {
      btn.disabled = false;
      selectLoginUser(state.user);
    }
  });

  document.getElementById('btnNotifyBell').addEventListener('click', async () => {
    if ('Notification' in window && Notification.permission === 'default') {
      try {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') showToast('🔔 已開啟瀏覽器即時通知！');
      } catch {}
    }
    const forMe = (state.data?.pendingTransfers || []).filter((t) => t.to === state.user);
    if (forMe.length) {
      switchTab('home');
      showToast(`🔔 有 ${forMe.length} 筆過數等你確認收款！`);
    } else {
      await loadLedger(false);
      const after = (state.data?.pendingTransfers || []).filter((t) => t.to === state.user);
      showToast(after.length ? `🔔 有 ${after.length} 筆過數等你確認收款！` : '目前冇待你確認嘅平數通知 👍');
    }
  });

  document.getElementById('btnRefresh').addEventListener('click', () => loadLedger(true));
  document.getElementById('btnLock').addEventListener('click', () => {
    document.getElementById('passInput').value = '';
    lockApp('');
    showToast('已登出，可切換黑屁豬 / 粉紅齋豬登入');
  });

  document.getElementById('btnQuickSettle').addEventListener('click', () => {
    fillSuggestedTransfer();
    switchTab('settle');
  });
  document.getElementById('btnFillSuggested').addEventListener('click', fillSuggestedTransfer);

  document.getElementById('fileReceiptCam').addEventListener('change', (e) => onPickReceipt(e.target.files[0]));
  document.getElementById('fileReceiptAlbum').addEventListener('change', (e) => onPickReceipt(e.target.files[0]));
  document.getElementById('cropRange').addEventListener('input', updateCropOverlay);
  document.getElementById('btnClearReceipt').addEventListener('click', clearReceiptImage);
  document.getElementById('btnAnalyzeAI').addEventListener('click', analyzeReceiptAI);

  document.getElementById('fileItemCam').addEventListener('change', (e) => onPickItemPhoto(e.target.files[0]));
  document.getElementById('fileItemAlbum').addEventListener('change', (e) => onPickItemPhoto(e.target.files[0]));
  document.getElementById('btnClearItemImg').addEventListener('click', clearItemPhoto);

  document.querySelectorAll('#payerSegment .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.payer = btn.dataset.payer;
      document.querySelectorAll('#payerSegment .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('#entryModeSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setEntryMode(btn.dataset.mode));
  });

  document.getElementById('btnAddItemRow').addEventListener('click', () => addItemRow());
  document.getElementById('inTotal').addEventListener('input', () => recalcItemsSum(false));
  document.querySelectorAll('#payMethodChips .chip').forEach((ch) => {
    ch.addEventListener('click', () => {
      document.getElementById('inPayMethod').value = ch.dataset.val;
    });
  });
  document.getElementById('btnSubmitExpense').addEventListener('click', () => submitExpense(false));

  document.querySelectorAll('#receiptTypeSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setReceiptType(btn.dataset.rtype));
  });

  document.querySelectorAll('#historySubSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.historySub = btn.dataset.sub;
      document.querySelectorAll('#historySubSeg .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderHistory();
    });
  });
  document.querySelectorAll('#payerFilterChips .chip').forEach((ch) => {
    ch.addEventListener('click', () => {
      state.payerFilter = ch.dataset.filter;
      document.querySelectorAll('#payerFilterChips .chip').forEach((c) => c.classList.toggle('active', c === ch));
      renderHistory();
    });
  });
  document.querySelectorAll('#typeFilterChips .chip').forEach((ch) => {
    ch.addEventListener('click', () => {
      state.typeFilter = ch.dataset.tfilter;
      document.querySelectorAll('#typeFilterChips .chip').forEach((c) => c.classList.toggle('active', c === ch));
      renderHistory();
    });
  });
  document.getElementById('searchInput').addEventListener('input', renderHistory);

  document.getElementById('fileTransferProof').addEventListener('change', (e) => onPickTransferProof(e.target.files[0]));
  document.getElementById('btnAnalyzeTransfer').addEventListener('click', analyzeTransferAI);
  document.getElementById('btnClearTransferProof').addEventListener('click', clearTransferProof);

  document.querySelectorAll('#transferDirSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => setTransferDir(btn.dataset.from, btn.dataset.to));
  });
  document.querySelectorAll('#xferMethodChips .chip').forEach((ch) => {
    ch.addEventListener('click', () => {
      document.getElementById('xferNote').value = ch.dataset.val;
      document.querySelectorAll('#xferMethodChips .chip').forEach((c) => c.classList.toggle('active', c === ch));
    });
  });
  document.getElementById('btnSubmitTransfer').addEventListener('click', submitTransfer);

  // ---- Analytics & Charts Engine ----
  const CAT_DEFS = [
    { key: 'dining', label: '🍽️ 餐廳・出街食飯', short: '餐廳食飯', color: '#FF8A5B' },
    { key: 'utility', label: '⚡ 水電煤・屋企賬單', short: '水電煤單', color: '#4EA8DE' },
    { key: 'fruit', label: '🍎 生果', short: '生果', color: '#FF7CA3' },
    { key: 'veg', label: '🥬 蔬菜・菇・根莖', short: '蔬菜', color: '#55B889' },
    { key: 'meat', label: '🥩 肉類・海鮮・蛋', short: '肉蛋', color: '#E07A5F' },
    { key: 'drink', label: '🥛 飲品・奶類・零食', short: '飲品零食', color: '#F6BD60' },
    { key: 'other', label: '🧴 日用品・其他', short: '其他', color: '#9D91A6' },
  ];

  function classifyItem(name, note) {
    const s = (String(name || '') + ' ' + String(note || '')).toLowerCase();
    // 1. Drinks / Dairy / Snacks first (avoids 豆乳 matching 豆 or 果汁 matching 果)
    if (
      /(豆乳|豆漿|牛奶|鮮奶|燕麥奶|乳酪|芝士|牛油|奶茶|綠茶|紅茶|茶包|咖啡|果汁|汽水|可樂|梳打|礦泉水|飲品|軟糖|糖果|朱古力|巧克力|餅乾|薯片|麵包|方包|蛋糕|雪糕|雪條|布丁|零食|堅果|杏仁|合桃|gums|candy|chocolate|biscuit|cookie|snack|milk|soy|yogurt|cheese|butter|coffee|tea|juice|soda|water|bread|cake|ice cream)/.test(
        s
      )
    ) {
      return 'drink';
    }
    // 2. Fruits
    if (
      /(蜜柑|柑|橘|橙|蘋果|梨|駁梨|桃|水蜜桃|油桃|提子|葡萄|士多啤梨|草莓|藍莓|紅莓|黑莓|桑椹|莓|香蕉|蕉|西瓜|哈密瓜|密瓜|蜜瓜|木瓜|芒果|奇異果|檸檬|青檸|西柚|柚|火龍果|榴槤|車厘子|櫻桃|牛油果|番石榴|石榴|無花果|柿|荔枝|龍眼|菠蘿|鳳梨|楊桃|生果|水果|easy peeler|tangerine|clementine|mandarin|orange|apple|jazz|pear|peach|nectarine|grape|berry|strawberry|blueberry|banana|mango|kiwi|melon|watermelon|lemon|lime|grapefruit|pomelo|cherry|avocado|pineapple|plum|fruit)/.test(
        s
      )
    ) {
      return 'fruit';
    }
    // 3. Vegetables / Mushrooms / Roots / Herbs (note: 油雞菌 is a mushroom, checked BEFORE meat!)
    if (
      /(菜|小松菜|生菜|白菜|菜心|芥蘭|菠菜|通菜|莧菜|西洋菜|西蘭花|椰菜|椰菜花|羽衣甘藍|秋葵|苦瓜|青瓜|黃瓜|冬瓜|節瓜|南瓜|絲瓜|勝瓜|蕃茄|番茄|車厘茄|茄子|矮瓜|青椒|紅椒|彩椒|甜椒|辣椒|油雞菌|菇|杏鮑菇|雪白菇|鴻喜菇|金針菇|冬菇|香菇|秀珍菇|雞髀菇|猴頭菇|木耳|番薯|蕃薯|地瓜|薯仔|馬鈴薯|淮山|山藥|長芋|芋頭|蘿蔔|紅蘿蔔|甘筍|白蘿蔔|蓮藕|蒜|薑|蔥|洋蔥|乾蔥|芫荽|西芹|芹菜|粟米|玉米|豆角|四季豆|荷蘭豆|蜜糖豆|毛豆|芽菜|豆腐|豆卜|腐竹|枝竹|筍|蘆筍|komatsuna|goya|nagaimo|garlic|ginger|onion|okra|mushroom|sweet potato|potato|tomato|spinach|broccoli|cauliflower|lettuce|cabbage|carrot|cucumber|eggplant|pepper|asparagus|corn|tofu|radish|daikon|yam|veg)/.test(
        s
      )
    ) {
      return 'veg';
    }
    // 4. Meat / Seafood / Eggs
    if (
      /(豬|牛|雞|鴨|鵝|羊|魚|三文魚|吞拿魚|鱈魚|蝦|蟹|帶子|元貝|蜆|青口|魷魚|墨魚|八爪魚|海鮮|肉|豬扒|牛扒|雞扒|雞翼|雞胸|肉丸|魚蛋|香腸|腸仔|火腿|煙肉|午餐肉|蛋|雞蛋|皮蛋|鹹蛋|pork|beef|chicken|duck|lamb|fish|salmon|tuna|shrimp|prawn|crab|scallop|squid|seafood|meat|steak|sausage|ham|bacon|egg)/.test(
        s
      )
    ) {
      return 'meat';
    }
    return 'other';
  }

  function parseYMD(str) {
    const m = String(str || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function fmtYMD(dt) {
    return (
      dt.getFullYear() +
      '-' +
      String(dt.getMonth() + 1).padStart(2, '0') +
      '-' +
      String(dt.getDate()).padStart(2, '0')
    );
  }

  function getMondayYMD(dateStr) {
    const dt = parseYMD(dateStr);
    if (!dt) return dateStr;
    const day = dt.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    dt.setDate(dt.getDate() + diff);
    return fmtYMD(dt);
  }

  function getStatsData() {
    const receipts = state.data?.receipts || [];
    const todayStr = todayLocal();
    const dates = receipts.map((r) => r.date).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
    const anchorStr = dates.length && dates[dates.length - 1] > todayStr ? dates[dates.length - 1] : todayStr;
    const anchorDt = parseYMD(anchorStr) || new Date();

    let filtered = receipts;
    let startStr = dates[0] || anchorStr;
    let endStr = anchorStr;
    let spanDays = 7;

    if (state.statsPeriod === '7d') {
      const startDt = new Date(anchorDt);
      startDt.setDate(startDt.getDate() - 6);
      startStr = fmtYMD(startDt);
      endStr = anchorStr;
      spanDays = 7;
      filtered = receipts.filter((r) => r.date >= startStr && r.date <= endStr);
    } else if (state.statsPeriod === 'month') {
      const ym = anchorStr.slice(0, 7);
      startStr = ym + '-01';
      endStr = anchorStr;
      const sDt = parseYMD(startStr);
      spanDays = Math.max(1, Math.round((anchorDt - sDt) / 86400000) + 1);
      filtered = receipts.filter((r) => String(r.date || '').startsWith(ym));
    } else {
      if (dates.length) {
        startStr = dates[0];
        endStr = dates[dates.length - 1];
        const sDt = parseYMD(startStr);
        const eDt = parseYMD(endStr);
        spanDays = Math.max(1, Math.round((eDt - sDt) / 86400000) + 1);
      } else {
        spanDays = 1;
      }
    }

    // Whole-receipt grouping for dining & utility bills so they stay cleanly separated from home groceries
    const entries = [];
    const diningReceipts = [];
    const utilityReceipts = [];
    for (const r of filtered) {
      const rtype = getReceiptType(r);
      if (rtype === 'utility') {
        utilityReceipts.push(r);
        entries.push({
          receiptId: r.id,
          date: r.date,
          time: r.time || '',
          merchant: r.merchant,
          payer: r.payer,
          name: r.merchant,
          summary: cleanDisplayNote(r.note) || r.summary || '',
          qty: 1,
          amount: Number(r.total) || 0,
          note: cleanDisplayNote(r.note),
          cat: 'utility',
          isWholeReceipt: true,
        });
        continue;
      }
      if (rtype === 'dining') {
        diningReceipts.push(r);
        entries.push({
          receiptId: r.id,
          date: r.date,
          time: r.time || '',
          merchant: r.merchant,
          payer: r.payer,
          name: r.merchant,
          summary: r.summary || '',
          qty: 1,
          amount: Number(r.total) || 0,
          note: cleanDisplayNote(r.note),
          cat: 'dining',
          isWholeReceipt: true,
        });
        continue;
      }
      if (Array.isArray(r.items) && r.items.length) {
        for (const it of r.items) {
          entries.push({
            receiptId: r.id,
            date: r.date,
            time: r.time || '',
            merchant: r.merchant,
            payer: r.payer,
            name: it.name,
            qty: it.qty,
            amount: Number(it.finalPrice) || 0,
            note: it.note || '',
            cat: classifyItem(it.name, it.note),
          });
        }
      } else {
        entries.push({
          receiptId: r.id,
          date: r.date,
          time: r.time || '',
          merchant: r.merchant,
          payer: r.payer,
          name: r.summary || r.merchant,
          qty: 1,
          amount: Number(r.total) || 0,
          note: r.note || '',
          cat: classifyItem(r.summary || r.merchant, r.note),
        });
      }
    }

    return { filtered, entries, diningReceipts, utilityReceipts, startStr, endStr, spanDays };
  }

  function selectCat(catKey) {
    state.selectedCat = state.selectedCat === catKey ? '' : catKey;
    renderStats();
  }

  function renderStats() {
    if (!state.data) return;
    const { filtered, entries, diningReceipts, utilityReceipts, startStr, endStr, spanDays } = getStatsData();
    const total = Math.round(entries.reduce((s, e) => s + e.amount, 0) * 100) / 100;

    document.getElementById('statsRangeLabel').textContent = `${startStr} 至 ${endStr}（${spanDays} 日 · ${filtered.length} 張單）`;
    document.getElementById('statsRangeTotal').textContent = fmtHKD(total);

    // Group by category
    const byCat = {};
    for (const c of CAT_DEFS) byCat[c.key] = { ...c, amount: 0, items: [] };
    for (const e of entries) {
      const bucket = byCat[e.cat] || byCat.other;
      bucket.amount = Math.round((bucket.amount + e.amount) * 100) / 100;
      bucket.items.push(e);
    }

    const fruitAmt = byCat.fruit.amount;
    const vegAmt = byCat.veg.amount;
    const produceAmt = Math.round((fruitAmt + vegAmt) * 100) / 100;
    const produceShare = total > 0 ? Math.round((produceAmt / total) * 1000) / 10 : 0;
    const weeklyProduce = spanDays <= 7 ? produceAmt : (produceAmt / spanDays) * 7;
    const dailyPerPerson = produceAmt / (Math.max(1, spanDays) * 2);

    document.getElementById('produceShareBadge').textContent = `佔總開支 ${produceShare.toFixed(1)}%`;
    document.getElementById('produceTotalVal').textContent = fmtHKD(produceAmt);
    document.getElementById('produceHalfSub').textContent = `每人一半 ${fmtHKD(produceAmt / 2)}（共 ${byCat.fruit.items.length + byCat.veg.items.length} 項蔬果）`;
    document.getElementById('statFruitVal').textContent = fmtHKD(fruitAmt);
    document.getElementById('statFruitSub').textContent = `每人 ${fmtHKD(fruitAmt / 2)} · ${byCat.fruit.items.length} 項`;
    document.getElementById('statVegVal').textContent = fmtHKD(vegAmt);
    document.getElementById('statVegSub').textContent = `每人 ${fmtHKD(vegAmt / 2)} · ${byCat.veg.items.length} 項`;
    document.getElementById('produceRatesBar').innerHTML = `
      <span>📅 約每週 ${fmtHKD(weeklyProduce)}（每人 ${fmtHKD(weeklyProduce / 2)}）</span>
      <span>🐷 每人每日 ${fmtHKD(dailyPerPerson)}</span>
    `;

    // Dining Out Focus Card
    const diningAmt = byCat.dining.amount;
    const mealCount = diningReceipts.length;
    const diningShare = total > 0 ? Math.round((diningAmt / total) * 1000) / 10 : 0;
    const avgPerMeal = mealCount > 0 ? diningAmt / mealCount : 0;
    const weeklyDining = spanDays <= 7 ? diningAmt : (diningAmt / spanDays) * 7;

    document.getElementById('diningShareBadge').textContent = `佔總開支 ${diningShare.toFixed(1)}%`;
    document.getElementById('diningTotalVal').textContent = fmtHKD(diningAmt);
    document.getElementById('diningHalfSub').textContent = `每人一半 ${fmtHKD(diningAmt / 2)} · 共 ${mealCount} 餐`;
    document.getElementById('diningRatesBar').innerHTML = `
      <span>🍴 平均每餐 ${fmtHKD(avgPerMeal)}（每人 ${fmtHKD(avgPerMeal / 2)}）</span>
      <span>📅 約每週 ${fmtHKD(weeklyDining)}</span>
    `;

    // Utility Bills Focus Card
    const utilAmt = byCat.utility.amount;
    const billCount = utilityReceipts.length;
    const utilShare = total > 0 ? Math.round((utilAmt / total) * 1000) / 10 : 0;
    document.getElementById('utilityShareBadge').textContent = `佔總開支 ${utilShare.toFixed(1)}%`;
    document.getElementById('utilityTotalVal').textContent = fmtHKD(utilAmt);
    document.getElementById('utilityHalfSub').textContent = `每人一半 ${fmtHKD(utilAmt / 2)} · 共 ${billCount} 張賬單`;
    document.getElementById('utilityRatesBar').innerHTML = `
      <span>💡 電費・水費・煤氣・寬頻・管理費</span>
      <span>${billCount > 0 ? '撳入睇明細 →' : '未有呢期賬單'}</span>
    `;

    // Donut Chart
    const activeCats = CAT_DEFS.map((c) => byCat[c.key]).filter((c) => c.amount > 0);
    document.getElementById('donutItemCount').textContent = `${filtered.length} 張單`;
    const r = 44;
    const circ = 2 * Math.PI * r;
    const svg = document.getElementById('donutSvg');
    if (total <= 0) {
      svg.innerHTML = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="#F4E9ED" stroke-width="18" />`;
      document.getElementById('donutCenterLabel').textContent = '暫無紀錄';
      document.getElementById('donutCenterVal').textContent = 'HK$0.00';
      document.getElementById('donutCenterSub').textContent = '0%';
    } else {
      let offset = 0;
      const segs = activeCats.map((c) => {
        const frac = c.amount / total;
        const len = Math.max(frac * circ - 1.5, 1);
        const isSel = state.selectedCat === c.key;
        const dim = state.selectedCat && !isSel ? '0.38' : '1';
        const sw = isSel ? 21 : 17;
        const el = `<circle class="donut-seg" cx="60" cy="60" r="${r}" fill="none" stroke="${c.color}" stroke-width="${sw}" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" stroke-linecap="butt" opacity="${dim}" onclick="window.__app.selectCat('${c.key}')" />`;
        offset += frac * circ;
        return el;
      });
      svg.innerHTML = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="#FAF0F4" stroke-width="17" />` + segs.join('');

      const sel = state.selectedCat && byCat[state.selectedCat]?.amount > 0 ? byCat[state.selectedCat] : null;
      if (sel) {
        const pct = ((sel.amount / total) * 100).toFixed(1) + '%';
        document.getElementById('donutCenterLabel').textContent = sel.short;
        document.getElementById('donutCenterVal').textContent = fmtHKD(sel.amount);
        document.getElementById('donutCenterSub').textContent = pct;
      } else {
        document.getElementById('donutCenterLabel').textContent = '總消費';
        document.getElementById('donutCenterVal').textContent = fmtHKD(total);
        document.getElementById('donutCenterSub').textContent = `每人 ${fmtHKD(total / 2)}`;
      }
    }

    // Category Legend
    const legendEl = document.getElementById('catLegendList');
    if (!activeCats.length) {
      legendEl.innerHTML = '<div class="empty-state" style="padding:12px;">呢段時間未有消費紀錄</div>';
    } else {
      legendEl.innerHTML = activeCats
        .sort((a, b) => b.amount - a.amount)
        .map((c) => {
          const pct = total > 0 ? ((c.amount / total) * 100).toFixed(1) : '0.0';
          const isSel = state.selectedCat === c.key;
          const unitLbl = c.key === 'dining' ? '餐' : c.key === 'utility' ? '張單' : '項';
          return `
            <div class="legend-row ${isSel ? 'active' : ''}" onclick="window.__app.selectCat('${c.key}')">
              <div class="legend-left">
                <span class="legend-dot" style="background:${c.color};"></span>
                <div>
                  <div class="legend-name">${c.label}</div>
                  <div class="legend-cnt">${c.items.length} ${unitLbl} · 每人 ${fmtHKD(c.amount / 2)}</div>
                </div>
              </div>
              <div class="legend-right">
                <div class="legend-amt num">${fmtHKD(c.amount)}</div>
                <div class="legend-pct num">${pct}%</div>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // Category Drilldown
    const drillEl = document.getElementById('catDrilldown');
    const selCatObj = state.selectedCat && byCat[state.selectedCat]?.items.length ? byCat[state.selectedCat] : null;
    if (selCatObj) {
      const unitLbl = selCatObj.key === 'dining' ? '餐' : selCatObj.key === 'utility' ? '張單' : '項';
      drillEl.classList.remove('hidden');
      drillEl.innerHTML = `
        <div class="cat-drill-head">
          <span>${selCatObj.label}明細（${selCatObj.items.length} ${unitLbl}）</span>
          <button type="button" style="border:none;background:none;color:var(--text-muted);font-family:inherit;font-size:12px;font-weight:700;cursor:pointer;" onclick="window.__app.selectCat('')">收起 ×</button>
        </div>
        ${selCatObj.items
          .map(
            (it) => `
          <div class="receipt-item" style="padding:8px 2px;" onclick="window.__app.openDetail('${escapeHtml(it.receiptId)}')">
            <div style="min-width:0;flex:1;">
              <div class="receipt-merchant" style="font-size:13.5px;">${escapeHtml(it.name)}</div>
              ${it.isWholeReceipt && it.summary ? `<div class="receipt-summary" style="font-size:12px;">${escapeHtml(it.summary)}</div>` : ''}
              <div class="receipt-meta" style="margin-top:3px;">
                <span class="tag ${it.payer === 'Samantha' ? 'samantha' : ''}">${pigIcon(it.payer)} ${pigNick(it.payer)}</span>
                ${!it.isWholeReceipt ? `<span>${escapeHtml(it.merchant)}</span>` : ''}
                <span>${escapeHtml(it.date)}${it.time ? ' ' + escapeHtml(it.time) : ''}</span>
              </div>
            </div>
            <div class="receipt-right">
              <div class="receipt-total num" style="font-size:14px;">${fmtHKD(it.amount)}</div>
              ${it.isWholeReceipt ? `<div class="receipt-half num">各 ${fmtHKD(it.amount / 2)}</div>` : ''}
            </div>
          </div>`
          )
          .join('')}
      `;
    } else {
      drillEl.classList.add('hidden');
      drillEl.innerHTML = '';
    }

    // Stacked Trend Chart (uses all receipts for week/month, or filtered 7 days for day)
    renderTrendChart(entries, startStr, endStr);

    // Merchant Ranking (merge different district branches into the same brand)
    function normalizeMerchantBrand(raw) {
      const s = String(raw || '').trim();
      if (!s) return '未命名商戶';
      const base = s
        .replace(/\s*[\(（][^)）]*[\)）]\s*/g, ' ')
        .replace(/\s*[-–—@]\s*[^-–—@]+$/, '')
        .replace(/\s+/g, ' ')
        .trim();
      const lc = base.toLowerCase();
      const brandRules = [
        [/\bm\s*&\s*s\b|marks\s*&\s*spencer|馬莎/, 'M&S Marks & Spencer'],
        [/\byata\b|一田/, 'YATA 一田'],
        [/don\s*don\s*donki|\bdonki\b|驚安/, 'DON DON DONKI'],
        [/best\s*mart\s*360|優品\s*360/, '優品360°'],
        [/wellcome|惠康/, '惠康 Wellcome'],
        [/market\s*place|jasons/, 'Market Place'],
        [/parknshop|百佳/, '百佳 PARKnSHOP'],
        [/\bfusion\b/, 'FUSION'],
        [/\btaste\b/, 'TASTE'],
        [/\baeon\b|永旺/, 'AEON'],
        [/city'?super/, "city'super"],
        [/\bsogo\b|崇光/, 'SOGO 崇光'],
        [/\b759\b|阿信屋/, '759 阿信屋'],
        [/mannings|萬寧/, '萬寧 Mannings'],
        [/watsons|屈臣氏/, '屈臣氏 Watsons'],
        [/hktvmall/, 'HKTVmall'],
        [/大生生活|ds\s*groceries/, '大生生活超市'],
        [/佳宝|佳寶|kai\s*bo/, '佳寶食品'],
        [/7-?eleven|7-?11/, '7-Eleven'],
        [/circle\s*k|ok\s*便利/, 'OK 便利店'],
        [/\bmuji\b|無印良品/, 'MUJI 無印良品'],
        [/\bikea\b|宜家/, 'IKEA 宜家家居'],
        [/\buny\b|\bapita\b/, 'UNY / APITA'],
        [/\bfresh\b|新鮮生活/, 'FRESH 新鮮生活'],
        [/\b3hreesixty\b/, '3hreesixty'],
        [/功德林/, '功德林 上海素食'],
        [/譚仔三哥|三哥/, '譚仔三哥'],
        [/譚仔/, '譚仔雲南米線'],
        [/大家樂/, '大家樂'],
        [/大快活/, '大快活'],
        [/壽司郎|sushiro/, '壽司郎'],
        [/元氣壽司|genki/, '元氣壽司'],
        [/薩莉亞|saizeriya/, '薩莉亞'],
        [/敏華冰廳/, '敏華冰廳'],
        [/翠華/, '翠華餐廳'],
        [/太興/, '太興'],
        [/starbucks|星巴克/, 'Starbucks'],
        [/pacific\s*coffee/, 'Pacific Coffee'],
        [/港燈|香港電燈|hk\s*electric|hkelectric|hongkong\s*electric/, '港燈 HK Electric'],
        [/中電|中華電力|\bclp\b/, '中電 CLP'],
        [/煤氣|towngas/, '中華煤氣 Towngas'],
        [/水務署|水費/, '水務署'],
        [/hkbn|香港寬頻/, '香港寬頻 HKBN'],
        [/netvigator|網上行|pccw/, '網上行 Netvigator'],
        [/管理費|物業管理/, '屋苑管理費'],
      ];
      for (const [re, canonical] of brandRules) {
        if (re.test(lc)) return canonical;
      }
      return base || s;
    }

    const merchMap = new Map();
    for (const r of filtered) {
      const mKey = normalizeMerchantBrand(r.merchant);
      const rtype = getReceiptType(r);
      if (!merchMap.has(mKey)) merchMap.set(mKey, { name: mKey, total: 0, count: 0, rtype });
      const obj = merchMap.get(mKey);
      obj.total = Math.round((obj.total + (Number(r.total) || 0)) * 100) / 100;
      obj.count += 1;
      if (rtype !== 'grocery') obj.rtype = rtype;
    }
    const merchList = Array.from(merchMap.values()).sort((a, b) => b.total - a.total);
    document.getElementById('merchantCountLabel').textContent = `${merchList.length} 間`;
    const maxMerch = merchList.length ? merchList[0].total : 1;
    document.getElementById('merchantRankList').innerHTML = merchList.length
      ? merchList
          .map((m) => {
            const prefix = m.rtype === 'utility' ? '⚡ ' : m.rtype === 'dining' ? '🍽️ ' : '';
            const unit = m.rtype === 'dining' ? '餐' : '單';
            const barCls = m.rtype === 'utility' ? 'utility' : m.rtype === 'dining' ? 'dining' : '';
            return `
          <div class="merchant-row">
            <div class="merchant-top">
              <span class="merchant-name">${prefix}${escapeHtml(m.name)} <span style="font-size:11px;color:var(--text-muted);font-weight:600;">(${m.count}${unit})</span></span>
              <span class="num">${fmtHKD(m.total)}</span>
            </div>
            <div class="merchant-bar-track">
              <div class="merchant-bar-fill ${barCls}" style="width:${Math.max(6, Math.round((m.total / maxMerch) * 100))}%"></div>
            </div>
          </div>`;
          })
          .join('')
      : '<div class="empty-state" style="padding:12px;">暫無商戶紀錄</div>';
  }

  function renderTrendChart(periodEntries, startStr, endStr) {
    const unit = state.trendUnit;
    const allReceipts = state.data?.receipts || [];
    const sourceEntries = [];
    if (unit === 'day' && state.statsPeriod === '7d') {
      sourceEntries.push(...periodEntries);
    } else {
      for (const r of allReceipts) {
        const rtype = getReceiptType(r);
        if (rtype === 'utility' || rtype === 'dining') {
          sourceEntries.push({ date: r.date, amount: Number(r.total) || 0, cat: rtype });
        } else if (Array.isArray(r.items) && r.items.length) {
          for (const it of r.items) {
            sourceEntries.push({ date: r.date, amount: Number(it.finalPrice) || 0, cat: classifyItem(it.name, it.note) });
          }
        } else {
          sourceEntries.push({ date: r.date, amount: Number(r.total) || 0, cat: classifyItem(r.summary || r.merchant, r.note) });
        }
      }
    }

    const mkBucket = (key, label) => ({ key, label, dining: 0, utility: 0, fruit: 0, veg: 0, other: 0 });
    const addEntry = (b, e) => {
      if (e.cat === 'dining') b.dining += e.amount;
      else if (e.cat === 'utility') b.utility += e.amount;
      else if (e.cat === 'fruit') b.fruit += e.amount;
      else if (e.cat === 'veg') b.veg += e.amount;
      else b.other += e.amount;
    };

    const buckets = new Map();
    if (unit === 'day') {
      if (state.statsPeriod === '7d') {
        const sDt = parseYMD(startStr);
        for (let i = 0; i < 7; i++) {
          const dt = new Date(sDt);
          dt.setDate(sDt.getDate() + i);
          const k = fmtYMD(dt);
          buckets.set(k, mkBucket(k, k.slice(5).replace('-', '/')));
        }
      }
      for (const e of sourceEntries) {
        if (!e.date) continue;
        if (!buckets.has(e.date)) buckets.set(e.date, mkBucket(e.date, e.date.slice(5).replace('-', '/')));
        addEntry(buckets.get(e.date), e);
      }
    } else if (unit === 'week') {
      for (const e of sourceEntries) {
        if (!e.date) continue;
        const wk = getMondayYMD(e.date);
        if (!buckets.has(wk)) buckets.set(wk, mkBucket(wk, wk.slice(5).replace('-', '/') + '週'));
        addEntry(buckets.get(wk), e);
      }
    } else {
      for (const e of sourceEntries) {
        if (!e.date) continue;
        const ym = e.date.slice(0, 7);
        if (!buckets.has(ym)) buckets.set(ym, mkBucket(ym, ym.slice(2).replace('-', '/')));
        addEntry(buckets.get(ym), e);
      }
    }

    let list = Array.from(buckets.values()).sort((a, b) => a.key.localeCompare(b.key));
    if (list.length > 8) list = list.slice(-8);

    const chartEl = document.getElementById('trendChart');
    if (!list.length) {
      chartEl.innerHTML = '<div class="empty-state" style="width:100%;padding:16px;">暫無消費趨勢數據</div>';
      return;
    }

    const maxVal = Math.max(1, ...list.map((b) => b.dining + b.utility + b.fruit + b.veg + b.other));
    chartEl.innerHTML = list
      .map((b) => {
        const sum = Math.round((b.dining + b.utility + b.fruit + b.veg + b.other) * 100) / 100;
        const dH = b.dining > 0 ? Math.max(4, Math.round((b.dining / maxVal) * 100)) : 0;
        const uH = b.utility > 0 ? Math.max(4, Math.round((b.utility / maxVal) * 100)) : 0;
        const fH = b.fruit > 0 ? Math.max(4, Math.round((b.fruit / maxVal) * 100)) : 0;
        const vH = b.veg > 0 ? Math.max(4, Math.round((b.veg / maxVal) * 100)) : 0;
        const oH = b.other > 0 ? Math.max(4, Math.round((b.other / maxVal) * 100)) : 0;
        const valText = sum > 0 ? '$' + Math.round(sum) : '$0';
        return `
          <div class="trend-col">
            <div class="trend-val num ${sum <= 0 ? 'zero' : ''}">${valText}</div>
            <div class="trend-track">
              ${dH ? `<div class="trend-seg" style="height:${dH}%;background:#FF8A5B;" title="餐廳 ${fmtHKD(b.dining)}"></div>` : ''}
              ${uH ? `<div class="trend-seg" style="height:${uH}%;background:#4EA8DE;" title="水電煤 ${fmtHKD(b.utility)}"></div>` : ''}
              ${fH ? `<div class="trend-seg" style="height:${fH}%;background:#FF7CA3;" title="生果 ${fmtHKD(b.fruit)}"></div>` : ''}
              ${vH ? `<div class="trend-seg" style="height:${vH}%;background:#55B889;" title="蔬菜 ${fmtHKD(b.veg)}"></div>` : ''}
              ${oH ? `<div class="trend-seg" style="height:${oH}%;background:#F6BD60;" title="其他 ${fmtHKD(b.other)}"></div>` : ''}
            </div>
            <div class="trend-lbl num">${escapeHtml(b.label)}</div>
          </div>
        `;
      })
      .join('');
  }

  document.querySelectorAll('#statsPeriodSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.statsPeriod = btn.dataset.period;
      state.selectedCat = '';
      document.querySelectorAll('#statsPeriodSeg .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      // Auto-pick best trend granularity
      state.trendUnit = state.statsPeriod === '7d' ? 'day' : 'week';
      document.querySelectorAll('#trendUnitSeg .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.unit === state.trendUnit));
      renderStats();
    });
  });

  document.querySelectorAll('#trendUnitSeg .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.trendUnit = btn.dataset.unit;
      document.querySelectorAll('#trendUnitSeg .seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      renderStats();
    });
  });

  document.getElementById('pillFruit').addEventListener('click', () => selectCat('fruit'));
  document.getElementById('pillVeg').addEventListener('click', () => selectCat('veg'));
  document.getElementById('diningHeroCard').addEventListener('click', () => selectCat('dining'));
  document.getElementById('utilityHeroCard').addEventListener('click', () => selectCat('utility'));

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLightbox();
      closeDetail();
    }
  });

  let isExportingExcel = false;
  async function downloadExcel(triggerBtn) {
    if (isExportingExcel) return;
    if (!state.password) {
      showToast('請先登入先可以下載 Excel');
      return;
    }
    isExportingExcel = true;
    const allBtns = [
      document.getElementById('btnExportTop'),
      document.getElementById('btnExportHome'),
      document.getElementById('btnExportHistory'),
      document.getElementById('btnExportStats'),
    ].filter(Boolean);
    const origHtmlMap = new Map();
    allBtns.forEach((b) => {
      b.disabled = true;
      origHtmlMap.set(b, b.innerHTML);
    });
    if (triggerBtn && triggerBtn.id === 'btnExportHome') {
      const strong = triggerBtn.querySelector('strong');
      if (strong) strong.textContent = '⏳ 正在產生 Excel 圖表報表...';
    } else if (triggerBtn && (triggerBtn.id === 'btnExportHistory' || triggerBtn.id === 'btnExportStats')) {
      triggerBtn.textContent = '⏳ 正在產生 Excel 圖表報表...';
    }
    showToast('📊 正在產生 Excel 圖表分析報表...');
    try {
      const res = await fetch('/api/export', {
        method: 'GET',
        headers: {
          'x-app-password': state.password,
          'x-app-user': state.currentUser || 'Anson',
        },
      });
      if (res.status === 401) {
        showToast('密碼已失效，請重新登入');
        return;
      }
      if (!res.ok) {
        let msg = '下載 Excel 失敗';
        try {
          const errJson = await res.json();
          if (errJson && errJson.message) msg = errJson.message;
        } catch {}
        throw new Error(msg);
      }
      const blob = await res.blob();
      const filename = `豬豬屋企記帳本_${todayLocal()}.xlsx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        URL.revokeObjectURL(url);
        a.remove();
      }, 2000);
      showToast('✅ 已下載 Excel 總表（5 個工作表・含 4 張圖表）！');
    } catch (err) {
      showToast('⚠️ ' + (err.message || '下載 Excel 失敗，請重試'));
    } finally {
      isExportingExcel = false;
      allBtns.forEach((b) => {
        b.disabled = false;
        if (origHtmlMap.has(b)) b.innerHTML = origHtmlMap.get(b);
      });
    }
  }

  window.__app = {
    switchTab,
    openDetail,
    closeDetail,
    openLightbox,
    closeLightbox,
    deleteReceipt,
    deleteTransfer,
    confirmTransfer,
    selectCat,
    downloadExcel,
  };

  // Init
  document.getElementById('inDate').value = todayLocal();
  document.getElementById('inTime').value = nowTimeLocal();
  document.getElementById('xferDate').value = todayLocal();
  addItemRow();

  let savedPass = '';
  let savedUser = 'Anson';
  try {
    savedPass = localStorage.getItem(STORAGE_KEY) || '';
    savedUser = localStorage.getItem(STORAGE_USER_KEY) || 'Anson';
  } catch {}
  selectLoginUser(savedUser);
  if (savedPass) {
    state.password = savedPass;
    loadLedger(false).catch(() => {});
  }
})();
