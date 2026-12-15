(() => {
  'use strict';

  const STORAGE_KEY = 'anson_samantha_ledger_key_v1';
  const DATA_URL = './data.enc.json';

  const state = {
    data: null,
    passphrase: '',
    activeTab: 'receipts',
    receiptPayerFilter: 'all',
    receiptSearch: '',
    itemFilter: 'all',
    itemSearch: '',
    openReceiptIds: new Set(),
    photoUrlCache: new Map(),
    photoPending: new Set(),
  };

  // DOM references
  const els = {
    loadingView: document.getElementById('loading-view'),
    lockView: document.getElementById('lock-view'),
    appView: document.getElementById('app-view'),

    unlockForm: document.getElementById('unlock-form'),
    passphraseInput: document.getElementById('passphrase-input'),
    togglePasswordBtn: document.getElementById('toggle-password-btn'),
    eyeOpen: document.getElementById('eye-icon-open'),
    eyeClosed: document.getElementById('eye-icon-closed'),
    rememberCheckbox: document.getElementById('remember-checkbox'),
    unlockError: document.getElementById('unlock-error'),
    unlockSubmitBtn: document.getElementById('unlock-submit-btn'),

    syncedAtLabel: document.getElementById('synced-at-label'),
    refreshBtn: document.getElementById('refresh-btn'),
    lockBtn: document.getElementById('lock-btn'),

    settlementCard: document.getElementById('settlement-card'),
    settlementBadge: document.getElementById('settlement-badge'),
    copyAmountBtn: document.getElementById('copy-amount-btn'),
    settlementHeadline: document.getElementById('settlement-headline'),
    settlementAmount: document.getElementById('settlement-amount'),
    settlementSubtext: document.getElementById('settlement-subtext'),
    kpiTotalSpent: document.getElementById('kpi-total-spent'),
    kpiHalfEach: document.getElementById('kpi-half-each'),
    kpiCounts: document.getElementById('kpi-counts'),

    ratioAnsonLabel: document.getElementById('ratio-anson-label'),
    ratioSamanthaLabel: document.getElementById('ratio-samantha-label'),
    ratioAnsonBar: document.getElementById('ratio-anson-bar'),
    ratioSamanthaBar: document.getElementById('ratio-samantha-bar'),

    ansonNetPill: document.getElementById('anson-net-pill'),
    ansonPaid: document.getElementById('anson-paid'),
    ansonShare: document.getElementById('anson-share'),
    ansonTransfers: document.getElementById('anson-transfers'),

    samanthaNetPill: document.getElementById('samantha-net-pill'),
    samanthaPaid: document.getElementById('samantha-paid'),
    samanthaShare: document.getElementById('samantha-share'),
    samanthaTransfers: document.getElementById('samantha-transfers'),

    tabButtons: Array.from(document.querySelectorAll('.tab-btn')),
    panels: {
      receipts: document.getElementById('panel-receipts'),
      items: document.getElementById('panel-items'),
      transfers: document.getElementById('panel-transfers'),
    },
    countReceipts: document.getElementById('count-receipts'),
    countItems: document.getElementById('count-items'),
    countTransfers: document.getElementById('count-transfers'),

    receiptSearch: document.getElementById('receipt-search'),
    receiptPayerChips: Array.from(document.querySelectorAll('[data-receipt-payer]')),
    receiptsList: document.getElementById('receipts-list'),

    itemSearch: document.getElementById('item-search'),
    itemFilterChips: Array.from(document.querySelectorAll('[data-item-filter]')),
    itemsSummaryBar: document.getElementById('items-summary-bar'),
    itemsList: document.getElementById('items-list'),

    transfersSummaryBar: document.getElementById('transfers-summary-bar'),
    transfersList: document.getElementById('transfers-list'),

    lightbox: document.getElementById('photo-lightbox'),
    lightboxImg: document.getElementById('lightbox-img'),
    lightboxCaption: document.getElementById('lightbox-caption'),
    lightboxClose: document.getElementById('lightbox-close'),

    toast: document.getElementById('toast'),
  };

  let toastTimer = null;

  function showToast(message) {
    els.toast.textContent = message;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      els.toast.classList.add('hidden');
    }, 2400);
  }

  function formatHKD(value) {
    const num = Number(value) || 0;
    const abs = Math.abs(num).toLocaleString('en-HK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return num < 0 ? `-HK$${abs}` : `HK$${abs}`;
  }

  function formatCompactDollar(value) {
    const num = Number(value) || 0;
    return `$${num.toLocaleString('en-HK', {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    })}`;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function base64ToBytes(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function fetchEncryptedEnvelope() {
    const res = await fetch(`${DATA_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`無法讀取加密檔案 (HTTP ${res.status})`);
    }
    const envelope = await res.json();
    if (!envelope || !envelope.salt || !envelope.iv || !envelope.ct) {
      throw new Error('加密檔案格式不正確');
    }
    return envelope;
  }

  async function decryptEnvelope(envelope, passphrase) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error('呢個瀏覽器唔支援 Web Crypto 安全解密，請用 HTTPS 開啟。');
    }
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );

    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: base64ToBytes(envelope.salt),
        iterations: Number(envelope.iterations) || 200000,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );

    const decryptedBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(envelope.iv),
        tagLength: 128,
      },
      aesKey,
      base64ToBytes(envelope.ct)
    );

    const jsonText = new TextDecoder().decode(decryptedBuf);
    return JSON.parse(jsonText);
  }

  async function decryptBinaryEnvelope(envelope, passphrase) {
    const enc = new TextEncoder();
    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      enc.encode(passphrase),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    );
    const aesKey = await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: base64ToBytes(envelope.salt),
        iterations: Number(envelope.iterations) || 200000,
        hash: 'SHA-256',
      },
      keyMaterial,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const decryptedBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(envelope.iv),
        tagLength: 128,
      },
      aesKey,
      base64ToBytes(envelope.ct)
    );
    return new Blob([decryptedBuf], { type: envelope.mime || 'image/jpeg' });
  }

  function clearPhotoCache() {
    for (const url of state.photoUrlCache.values()) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    state.photoUrlCache.clear();
    state.photoPending.clear();
  }

  async function loadEncryptedPhoto(photoPath) {
    if (!photoPath || !state.passphrase) return;
    if (state.photoUrlCache.has(photoPath) || state.photoPending.has(photoPath)) return;
    state.photoPending.add(photoPath);
    try {
      const res = await fetch(`./${photoPath}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const env = await res.json();
      const blob = await decryptBinaryEnvelope(env, state.passphrase);
      const url = URL.createObjectURL(blob);
      state.photoUrlCache.set(photoPath, url);
      document
        .querySelectorAll(`.receipt-photo-btn[data-photo-path="${CSS.escape(photoPath)}"]`)
        .forEach((btn) => {
          btn.innerHTML = `<img src="${url}" alt="貨品相片" loading="lazy" />`;
        });
    } catch {
      document
        .querySelectorAll(`.receipt-photo-btn[data-photo-path="${CSS.escape(photoPath)}"]`)
        .forEach((btn) => {
          btn.innerHTML = `<span class="photo-loading">相片載入失敗</span>`;
        });
    } finally {
      state.photoPending.delete(photoPath);
    }
  }

  function openLightbox(url, caption) {
    if (!url || !els.lightbox) return;
    els.lightboxImg.src = url;
    els.lightboxCaption.textContent = caption || '';
    els.lightbox.classList.remove('hidden');
  }

  function closeLightbox() {
    if (!els.lightbox) return;
    els.lightbox.classList.add('hidden');
    els.lightboxImg.src = '';
  }

  function showView(viewName) {
    els.loadingView.classList.toggle('hidden', viewName !== 'loading');
    els.lockView.classList.toggle('hidden', viewName !== 'lock');
    els.appView.classList.toggle('hidden', viewName !== 'app');
  }

  function showUnlockError(msg) {
    els.unlockError.textContent = msg;
    els.unlockError.classList.remove('hidden');
  }

  function clearUnlockError() {
    els.unlockError.textContent = '';
    els.unlockError.classList.add('hidden');
  }

  function getSavedPassphrase() {
    try {
      return localStorage.getItem(STORAGE_KEY) || '';
    } catch {
      return '';
    }
  }

  function savePassphrase(pass) {
    try {
      localStorage.setItem(STORAGE_KEY, pass);
    } catch {
      // Ignore storage quota / private mode issues
    }
  }

  function clearSavedPassphrase() {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function renderAll() {
    const { meta, summary, receipts, items, transfers } = state.data;

    // Header
    els.syncedAtLabel.textContent = meta?.syncedAt ? `更新：${meta.syncedAt}` : '已同步';

    // Settlement Hero
    const isPending = summary.settlementStatus === 'pending' && summary.owesAmount > 0;
    els.settlementCard.classList.toggle('is-pending', isPending);
    els.settlementCard.classList.toggle('is-settled', !isPending);

    if (isPending) {
      els.settlementBadge.textContent = '待平數 · 50/50';
      els.settlementHeadline.textContent = `${summary.owesFrom} 需轉帳俾 ${summary.owesTo}`;
      els.settlementAmount.textContent = formatHKD(summary.owesAmount);
      els.settlementSubtext.textContent = `PayMe / FPS 轉帳後即清數`;
      els.copyAmountBtn.classList.remove('hidden');
    } else {
      els.settlementBadge.textContent = '已清數 · 50/50';
      els.settlementHeadline.textContent = '最新結算餘額';
      els.settlementAmount.textContent = 'HK$0.00';
      els.settlementSubtext.textContent = 'Anson 同 Samantha 目前互不相欠';
      els.copyAmountBtn.classList.add('hidden');
    }

    els.kpiTotalSpent.textContent = formatHKD(summary.totalSpent);
    els.kpiHalfEach.textContent = formatHKD(summary.halfEach);
    els.kpiCounts.textContent = `${summary.totalReceipts} 單 · ${summary.totalItems} 件`;

    // Member ratio & breakdown
    const anson = summary.members.Anson;
    const samantha = summary.members.Samantha;
    const totalPaid = (anson.paid || 0) + (samantha.paid || 0);
    const ansonPct = totalPaid > 0 ? Math.round((anson.paid / totalPaid) * 100) : 50;
    const samanthaPct = totalPaid > 0 ? 100 - ansonPct : 50;

    els.ratioAnsonLabel.textContent = `Anson ${ansonPct}%`;
    els.ratioSamanthaLabel.textContent = `Samantha ${samanthaPct}%`;
    els.ratioAnsonBar.style.width = `${ansonPct}%`;
    els.ratioSamanthaBar.style.width = `${samanthaPct}%`;

    renderMemberTile(anson, els.ansonNetPill, els.ansonPaid, els.ansonShare, els.ansonTransfers);
    renderMemberTile(samantha, els.samanthaNetPill, els.samanthaPaid, els.samanthaShare, els.samanthaTransfers);

    // Tab counts
    els.countReceipts.textContent = String(receipts.length);
    els.countItems.textContent = String(items.length);
    els.countTransfers.textContent = String(transfers.length);

    renderReceipts();
    renderItems();
    renderTransfers();
  }

  function renderMemberTile(member, netPill, paidEl, shareEl, transfersEl) {
    paidEl.textContent = formatHKD(member.paid);
    shareEl.textContent = formatHKD(member.share);
    transfersEl.textContent = `${formatCompactDollar(member.transferredOut)} / ${formatCompactDollar(member.transferredIn)}`;

    netPill.classList.remove('is-positive', 'is-negative');
    if (member.net > 0.005) {
      netPill.textContent = `應收 +${formatCompactDollar(member.net)}`;
      netPill.classList.add('is-positive');
    } else if (member.net < -0.005) {
      netPill.textContent = `應付 -${formatCompactDollar(Math.abs(member.net))}`;
      netPill.classList.add('is-negative');
    } else {
      netPill.textContent = '已清數';
    }
  }

  function renderReceipts() {
    const query = state.receiptSearch.trim().toLowerCase();
    const payerFilter = state.receiptPayerFilter;

    const filtered = state.data.receipts.filter((r) => {
      if (payerFilter !== 'all' && r.payer !== payerFilter) return false;
      if (!query) return true;
      const haystack = [
        r.id,
        r.date,
        r.merchant,
        r.summary,
        r.note,
        ...(r.items || []).map((it) => it.name),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(query);
    });

    if (filtered.length === 0) {
      els.receiptsList.innerHTML = `<div class="empty-state">搵唔到符合條件嘅消費紀錄</div>`;
      return;
    }

    els.receiptsList.innerHTML = filtered
      .map((r) => {
        const isOpen = state.openReceiptIds.has(r.id);
        const payerClass = r.payer === 'Samantha' ? 'is-samantha' : 'is-anson';
        const itemsHtml = (r.items || [])
          .map((item) => {
            const hasDiscount = item.discount < 0;
            const qtyText = item.qty > 1 ? `×${item.qty}` : '';
            const subParts = [];
            if (qtyText) subParts.push(`<span>數量 ${qtyText}</span>`);
            if (hasDiscount) {
              subParts.push(`<span class="discount-tag">省 ${formatHKD(Math.abs(item.discount))}</span>`);
            }
            if (item.note) subParts.push(`<span>${escapeHtml(item.note)}</span>`);

            return `
              <li class="detail-item">
                <div class="detail-item-main">
                  <div class="detail-item-name">${escapeHtml(item.name)}</div>
                  ${subParts.length ? `<div class="detail-item-sub">${subParts.join('')}</div>` : ''}
                </div>
                <div class="detail-item-price num">
                  ${hasDiscount ? `<span class="orig-price">${formatHKD(item.originalPrice * item.qty)}</span>` : ''}
                  <span class="final-price">${formatHKD(item.finalPrice)}</span>
                </div>
              </li>
            `;
          })
          .join('');

        const metaNotes = [];
        if (r.paymentMethod) metaNotes.push(`付款方式：${escapeHtml(r.paymentMethod)}`);
        if (r.note) metaNotes.push(`備註：${escapeHtml(r.note)}`);

        const photos = Array.isArray(r.photos) ? r.photos : [];
        const photosHtml = photos.length
          ? `<div class="receipt-photos">${photos
              .map((p) => {
                const cachedUrl = state.photoUrlCache.get(p);
                const caption = `${r.id} · ${r.merchant} (${r.date})`;
                return `<button type="button" class="receipt-photo-btn" data-photo-path="${escapeHtml(p)}" data-photo-caption="${escapeHtml(caption)}" aria-label="放大查看相片">${
                  cachedUrl
                    ? `<img src="${cachedUrl}" alt="貨品相片" loading="lazy" />`
                    : `<span class="photo-loading">解密相片中…</span>`
                }</button>`;
              })
              .join('')}</div>`
          : '';

        return `
          <article class="receipt-card ${isOpen ? 'is-open' : ''}" data-receipt-id="${escapeHtml(r.id)}">
            <button type="button" class="receipt-trigger" aria-expanded="${isOpen ? 'true' : 'false'}">
              <div class="receipt-meta-row">
                <span class="receipt-id-badge num">${escapeHtml(r.id)}</span>
                <span class="num">${escapeHtml(r.date)}${r.time ? ` · ${escapeHtml(r.time)}` : ''}</span>
                <span class="payer-badge ${payerClass}">${escapeHtml(r.payer)} 俾</span>
              </div>
              <div class="receipt-main-row">
                <h3 class="receipt-merchant">${escapeHtml(r.merchant)}</h3>
                <div class="receipt-amounts num">
                  <span class="receipt-total">${formatHKD(r.total)}</span>
                  <span class="receipt-half">每人 ${formatHKD(r.half)}</span>
                </div>
              </div>
              ${r.summary ? `<p class="receipt-preview">${escapeHtml(r.summary)}</p>` : ''}
              <div class="receipt-foot-row">
                <span>共 ${r.itemCount} 件貨品${photos.length ? `<span class="photo-pill">📷 ${photos.length} 張相</span>` : ''}</span>
                <span class="expand-hint">
                  ${isOpen ? '收起明細' : '查看明細'}
                  <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="6 9 12 15 18 9"/>
                  </svg>
                </span>
              </div>
            </button>
            <div class="receipt-detail ${isOpen ? '' : 'hidden'}">
              ${photosHtml}
              <ul class="detail-item-list">${itemsHtml || '<li class="detail-item-sub">暫無逐項明細</li>'}</ul>
              ${metaNotes.length ? `<div class="receipt-extra-note">${metaNotes.map((n) => `<span>${n}</span>`).join('')}</div>` : ''}
            </div>
          </article>
        `;
      })
      .join('');

    // Lazily decrypt photos for currently expanded receipts
    filtered.forEach((r) => {
      if (state.openReceiptIds.has(r.id) && Array.isArray(r.photos)) {
        r.photos.forEach((p) => loadEncryptedPhoto(p));
      }
    });
  }

  function renderItems() {
    const query = state.itemSearch.trim().toLowerCase();
    const filter = state.itemFilter;

    // Show newest items first
    const allItems = [...state.data.items].reverse();
    const filtered = allItems.filter((item) => {
      if (filter === 'discounted' && !(item.discount < 0)) return false;
      if ((filter === 'Anson' || filter === 'Samantha') && item.payer !== filter) return false;
      if (!query) return true;
      const haystack = `${item.name} ${item.merchant} ${item.receiptId} ${item.note}`.toLowerCase();
      return haystack.includes(query);
    });

    const totalAmount = filtered.reduce((sum, it) => sum + (it.finalPrice || 0), 0);
    const totalSaved = filtered.reduce((sum, it) => sum + (it.discount < 0 ? Math.abs(it.discount) : 0), 0);

    els.itemsSummaryBar.innerHTML = `
      <span>顯示 <strong class="num">${filtered.length}</strong> 件貨品</span>
      <span>合計 <strong class="num">${formatHKD(totalAmount)}</strong></span>
      ${totalSaved > 0 ? `<span class="anson-text">共省 <strong class="num">${formatHKD(totalSaved)}</strong></span>` : ''}
    `;

    if (filtered.length === 0) {
      els.itemsList.innerHTML = `<div class="empty-state" style="border:none;">搵唔到符合條件嘅貨品</div>`;
      return;
    }

    els.itemsList.innerHTML = filtered
      .map((item) => {
        const hasDiscount = item.discount < 0;
        const payerClass = item.payer === 'Samantha' ? 'is-samantha' : 'is-anson';
        return `
          <div class="flat-item-row">
            <div class="detail-item-main">
              <div class="detail-item-name">${escapeHtml(item.name)}</div>
              <div class="detail-item-sub">
                <span>${escapeHtml(item.merchant)}</span>
                <span class="num">${escapeHtml(item.date)}</span>
                <span class="payer-badge ${payerClass}" style="margin-left:0;">${escapeHtml(item.payer)}</span>
                ${hasDiscount ? `<span class="discount-tag">省 ${formatHKD(Math.abs(item.discount))}</span>` : ''}
                ${item.note ? `<span>${escapeHtml(item.note)}</span>` : ''}
              </div>
            </div>
            <div class="detail-item-price num">
              ${hasDiscount ? `<span class="orig-price">${formatHKD(item.originalPrice * item.qty)}</span>` : ''}
              <span class="final-price">${formatHKD(item.finalPrice)}</span>
            </div>
          </div>
        `;
      })
      .join('');
  }

  function renderTransfers() {
    const transfers = state.data.transfers || [];
    const totalTransferred = transfers.reduce((sum, t) => sum + (t.amount || 0), 0);

    els.transfersSummaryBar.innerHTML = `
      <span>共 <strong class="num">${transfers.length}</strong> 筆平數轉帳</span>
      <span>累計 <strong class="num">${formatHKD(totalTransferred)}</strong></span>
    `;

    if (transfers.length === 0) {
      els.transfersList.innerHTML = `<div class="empty-state">暫時未有平數轉帳紀錄</div>`;
      return;
    }

    els.transfersList.innerHTML = transfers
      .map((t) => {
        const fromClass = t.from === 'Samantha' ? 'samantha-text' : 'anson-text';
        const toClass = t.to === 'Samantha' ? 'samantha-text' : 'anson-text';
        return `
          <article class="transfer-card">
            <div>
              <div class="transfer-flow">
                <span class="${fromClass}">${escapeHtml(t.from)}</span>
                <span class="transfer-arrow" aria-hidden="true">→</span>
                <span class="${toClass}">${escapeHtml(t.to)}</span>
              </div>
              <p class="transfer-meta num">
                ${escapeHtml(t.date)}${t.note ? ` · ${escapeHtml(t.note)}` : ''}
              </p>
            </div>
            <div class="transfer-amount num">${formatHKD(t.amount)}</div>
          </article>
        `;
      })
      .join('');
  }

  function setActiveTab(tabName) {
    state.activeTab = tabName;
    els.tabButtons.forEach((btn) => {
      const isSelected = btn.dataset.tab === tabName;
      btn.classList.toggle('active', isSelected);
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
    });
    Object.entries(els.panels).forEach(([name, panel]) => {
      panel.classList.toggle('hidden', name !== tabName);
    });
  }

  async function unlockWithPassphrase(passphrase, { remember = true, silent = false } = {}) {
    const envelope = await fetchEncryptedEnvelope();
    const decrypted = await decryptEnvelope(envelope, passphrase);

    state.data = decrypted;
    state.passphrase = passphrase;

    // Expand the most recent receipt by default for immediate utility
    if (state.openReceiptIds.size === 0 && decrypted.receipts?.length > 0) {
      state.openReceiptIds.add(decrypted.receipts[0].id);
    }

    if (remember) {
      savePassphrase(passphrase);
    } else {
      clearSavedPassphrase();
    }

    renderAll();
    showView('app');
    if (!silent) {
      showToast('已成功解密並載入最新帳本');
    }
  }

  function bindEvents() {
    // Toggle password visibility
    els.togglePasswordBtn.addEventListener('click', () => {
      const isHidden = els.passphraseInput.type === 'password';
      els.passphraseInput.type = isHidden ? 'text' : 'password';
      els.eyeOpen.classList.toggle('hidden', isHidden);
      els.eyeClosed.classList.toggle('hidden', !isHidden);
      els.togglePasswordBtn.setAttribute('aria-pressed', isHidden ? 'true' : 'false');
    });

    // Unlock form submit
    els.unlockForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      clearUnlockError();
      const pass = els.passphraseInput.value;
      if (!pass) {
        showUnlockError('請先輸入密碼。');
        els.passphraseInput.focus();
        return;
      }

      els.unlockSubmitBtn.disabled = true;
      els.unlockSubmitBtn.querySelector('.btn-label').textContent = '解密中…';
      try {
        await unlockWithPassphrase(pass, { remember: els.rememberCheckbox.checked });
        els.passphraseInput.value = '';
      } catch (err) {
        const msg = err?.name === 'OperationError'
          ? '密碼唔啱，請再試一次。'
          : (err?.message || '解密失敗，請再試一次。');
        showUnlockError(msg);
      } finally {
        els.unlockSubmitBtn.disabled = false;
        els.unlockSubmitBtn.querySelector('.btn-label').textContent = '解鎖查看帳本';
      }
    });

    // Refresh button
    els.refreshBtn.addEventListener('click', async () => {
      if (!state.passphrase) return;
      els.refreshBtn.classList.add('spinning');
      els.refreshBtn.disabled = true;
      try {
        await unlockWithPassphrase(state.passphrase, {
          remember: Boolean(getSavedPassphrase()),
          silent: true,
        });
        showToast('已更新至最新帳本資料');
      } catch {
        showToast('重新載入失敗，請檢查網絡或重新解鎖');
      } finally {
        els.refreshBtn.classList.remove('spinning');
        els.refreshBtn.disabled = false;
      }
    });

    // Lock button
    els.lockBtn.addEventListener('click', () => {
      state.data = null;
      state.passphrase = '';
      state.openReceiptIds.clear();
      clearPhotoCache();
      closeLightbox();
      clearSavedPassphrase();
      clearUnlockError();
      els.passphraseInput.value = '';
      showView('lock');
      showToast('已鎖定並清除本機密碼');
    });

    // Lightbox close handlers
    if (els.lightboxClose) {
      els.lightboxClose.addEventListener('click', closeLightbox);
    }
    if (els.lightbox) {
      els.lightbox.addEventListener('click', (e) => {
        if (e.target === els.lightbox) closeLightbox();
      });
    }
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeLightbox();
    });

    // Copy pending settlement amount
    els.copyAmountBtn.addEventListener('click', async () => {
      if (!state.data?.summary?.owesAmount) return;
      const amtText = state.data.summary.owesAmount.toFixed(2);
      try {
        await navigator.clipboard.writeText(amtText);
        showToast(`已複製金額 ${amtText}`);
      } catch {
        showToast(`請轉帳 HK$${amtText}`);
      }
    });

    // Tabs
    els.tabButtons.forEach((btn) => {
      btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
    });

    // Receipt search & filters
    els.receiptSearch.addEventListener('input', (e) => {
      state.receiptSearch = e.target.value;
      renderReceipts();
    });

    els.receiptPayerChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        state.receiptPayerFilter = chip.dataset.receiptPayer;
        els.receiptPayerChips.forEach((c) => c.classList.toggle('active', c === chip));
        renderReceipts();
      });
    });

    // Expand / collapse receipt cards & open photo lightbox (delegated)
    els.receiptsList.addEventListener('click', (e) => {
      const photoBtn = e.target.closest('.receipt-photo-btn');
      if (photoBtn) {
        const photoPath = photoBtn.dataset.photoPath;
        const caption = photoBtn.dataset.photoCaption || '';
        const url = state.photoUrlCache.get(photoPath);
        if (url) {
          openLightbox(url, caption);
        } else {
          loadEncryptedPhoto(photoPath);
        }
        return;
      }

      const trigger = e.target.closest('.receipt-trigger');
      if (!trigger) return;
      const card = trigger.closest('.receipt-card');
      const id = card?.dataset.receiptId;
      if (!id) return;
      if (state.openReceiptIds.has(id)) {
        state.openReceiptIds.delete(id);
      } else {
        state.openReceiptIds.add(id);
      }
      renderReceipts();
    });

    // Item search & filters
    els.itemSearch.addEventListener('input', (e) => {
      state.itemSearch = e.target.value;
      renderItems();
    });

    els.itemFilterChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        state.itemFilter = chip.dataset.itemFilter;
        els.itemFilterChips.forEach((c) => c.classList.toggle('active', c === chip));
        renderItems();
      });
    });
  }

  async function init() {
    bindEvents();
    const saved = getSavedPassphrase();
    if (!saved) {
      showView('lock');
      return;
    }

    showView('loading');
    try {
      await unlockWithPassphrase(saved, { remember: true, silent: true });
    } catch {
      clearSavedPassphrase();
      showView('lock');
      showUnlockError('已儲存嘅密碼未能解密最新資料，請重新輸入密碼。');
    }
  }

  init();
})();
