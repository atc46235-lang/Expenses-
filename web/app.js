(() => {
  'use strict';

  const STORAGE_KEY = 'home_expenses_app_pass_v1';
  const state = {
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
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  async function apiFetch(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: {
        'Content-Type': 'application/json',
        'x-app-password': state.password,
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

  function lockApp(errMsg) {
    state.password = '';
    state.data = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('lockScreen').classList.remove('hidden');
    document.getElementById('lockErr').textContent = errMsg || '';
  }

  function unlockScreen() {
    document.getElementById('lockScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
  }

  async function loadLedger(notify) {
    document.getElementById('syncStatus').textContent = '同步中...';
    const { data } = await apiFetch('/api/ledger', { method: 'GET' });
    if (!data.ok) {
      showToast(data.message || '讀取失敗');
      return false;
    }
    state.data = data;
    try {
      localStorage.setItem(STORAGE_KEY, state.password);
    } catch {}
    unlockScreen();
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

  function pigShortName(name) {
    if (name === 'Anson') return '黑豬 Anson';
    if (name === 'Samantha') return '粉紅豬 Samantha';
    return escapeHtml(name);
  }

  function renderReceiptRow(r) {
    const isSam = r.payer === 'Samantha';
    const pCount = (r.photos || []).length;
    return `
      <div class="receipt-item" onclick="window.__app.openDetail('${escapeHtml(r.id)}')">
        <div style="min-width:0;flex:1;">
          <div class="receipt-merchant">${escapeHtml(r.merchant)}</div>
          <div class="receipt-summary">${escapeHtml(r.summary || '（無項目摘要）')}</div>
          <div class="receipt-meta">
            <span class="tag ${isSam ? 'samantha' : ''}">${pigIcon(r.payer)} ${escapeHtml(r.payer)} 俾</span>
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
    return `
      <div class="receipt-item" style="cursor:default;align-items:center;">
        <div style="flex:1;">
          <div class="receipt-merchant" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
            ${pigIcon(t.from)} <span>${escapeHtml(t.from)}</span>
            <span style="color:var(--pink-deep);">→</span>
            ${pigIcon(t.to)} <span>${escapeHtml(t.to)}</span>
          </div>
          <div class="receipt-meta">
            <span>${escapeHtml(t.date)}</span>
            <span>${escapeHtml(t.note || '平數轉帳')}</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <div class="receipt-total num" style="color:var(--green-text);">${fmtHKD(t.amount)}</div>
          ${
            allowDelete
              ? `<button type="button" class="item-del" title="刪除" onclick="window.__app.deleteTransfer(${t.id})">×</button>`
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

    const isSettled = s.settlementStatus !== 'pending';
    document.getElementById('heroCard').classList.toggle('settled', isSettled);
    document.getElementById('heroText').textContent = isSettled ? '兩隻豬仔已經清晒數啦！🎉' : s.settlementText;
    document.getElementById('heroCount').textContent = `共 ${s.totalReceipts} 張單據 · ${s.totalItems} 件貨品`;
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
    document.getElementById('splitPctText').textContent = `黑豬 ${aPct}% · 粉紅豬 ${100 - aPct}%`;

    document.getElementById('ansonPaidMeta').textContent = '已墊支 ' + fmtHKD(anson.paid);
    document.getElementById('samanthaPaidMeta').textContent = '已墊支 ' + fmtHKD(samantha.paid);
    setNetBadge('ansonNetBadge', anson.net);
    setNetBadge('samanthaNetBadge', samantha.net);

    const recentEl = document.getElementById('recentReceiptsList');
    recentEl.innerHTML = d.receipts.length
      ? d.receipts.slice(0, 4).map(renderReceiptRow).join('')
      : '<div class="empty-state">未有消費紀錄，撳下方「影單入數」開始記帳！</div>';

    renderHistory();
    renderSettlePage();
  }

  function renderHistory() {
    const d = state.data;
    if (!d) return;
    const q = (document.getElementById('searchInput').value || '').trim().toLowerCase();
    const pf = state.payerFilter;
    const container = document.getElementById('historyList');
    document.getElementById('payerFilterChips').style.display = state.historySub === 'transfers' ? 'none' : 'flex';

    if (state.historySub === 'receipts') {
      const list = d.receipts.filter((r) => {
        if (pf !== 'ALL' && r.payer !== pf) return false;
        if (!q) return true;
        return (r.id + ' ' + r.merchant + ' ' + r.summary + ' ' + r.note + ' ' + r.date).toLowerCase().includes(q);
      });
      container.innerHTML = list.length
        ? list.map(renderReceiptRow).join('')
        : '<div class="empty-state">搵唔到符合條件嘅消費單據</div>';
    } else if (state.historySub === 'items') {
      const list = d.items.filter((it) => {
          if (pf !== 'ALL' && it.payer !== pf) return false;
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
                <span class="tag ${it.payer === 'Samantha' ? 'samantha' : ''}">${pigIcon(it.payer)} ${escapeHtml(it.payer)}</span>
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
        : '<div class="empty-state">搵唔到符合條件嘅貨品明細</div>';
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
    document.getElementById('detailTitle').textContent = `${r.id} · ${r.merchant}`;

    let html = `
      <div class="detail-kv"><span>日期時間</span><span>${escapeHtml(r.date)} ${escapeHtml(r.time)}</span></div>
      <div class="detail-kv"><span>付款人</span><span>${pigIcon(r.payer)} ${pigShortName(r.payer)}</span></div>
      <div class="detail-kv"><span>總金額 / 每人一半</span><span class="num">${fmtHKD(r.total)} / ${fmtHKD(r.half)}</span></div>
      ${r.paymentMethod ? `<div class="detail-kv"><span>付款方式</span><span>${escapeHtml(r.paymentMethod)}</span></div>` : ''}
      ${r.note ? `<div class="detail-kv"><span>備註</span><span>${escapeHtml(r.note)}</span></div>` : ''}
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

  async function deleteTransfer(id) {
    if (!confirm('確定要刪除呢筆平數轉帳紀錄嗎？')) return;
    const { data } = await apiFetch(`/api/transfer?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!data.ok) return showToast(data.message || '刪除失敗');
    state.data = data;
    renderAll();
    showToast(data.message || '已刪除轉帳紀錄');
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

      if (Array.isArray(d.items) && d.items.length > 0) {
        setEntryMode('items');
        document.getElementById('itemsContainer').innerHTML = '';
        d.items.forEach((it) => addItemRow(it));
        recalcItemsSum(false);
      }
      showToast('✨ AI 讀單完成！請核對後按確定入數');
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
        <input type="text" class="input item-name" placeholder="貨品名稱（如：日本番薯）" value="${escapeHtml(it.name)}" />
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
      <input type="text" class="input item-note" placeholder="優惠備註（可選）" value="${escapeHtml(it.note || '')}" style="margin-top:6px;padding:7px 10px;font-size:12.5px;" />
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

  async function submitExpense(forceDuplicate) {
    const merchant = document.getElementById('inMerchant').value.trim();
    const total = Number(document.getElementById('inTotal').value) || 0;
    if (!merchant) return showToast('請填寫商戶／地點');
    if (total <= 0) return showToast('請輸入有效嘅總金額');

    const photos = [];
    if (state.itemPhotoDataUrl) {
      photos.push({ dataUrl: state.itemPhotoDataUrl, kind: 'item', caption: '貨品實物相' });
    }
    if (state.receiptImgObj && document.getElementById('chkSaveReceipt').checked) {
      const croppedUrl = renderImageToJpeg(state.receiptImgObj, 1080, state.receiptCropPct);
      photos.push({ dataUrl: croppedUrl, kind: 'receipt', caption: '單據相（已裁切）' });
    }

    const items = state.entryMode === 'items' ? collectItems().filter((x) => x.name) : [];
    const payload = {
      merchant,
      date: document.getElementById('inDate').value || todayLocal(),
      time: document.getElementById('inTime').value || '',
      payer: state.payer,
      total,
      summary: state.entryMode === 'quick' ? document.getElementById('inQuickSummary').value.trim() : '',
      items,
      paymentMethod: document.getElementById('inPayMethod').value.trim(),
      note: document.getElementById('inNotes').value.trim(),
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

  function setTransferDir(from, to) {
    state.transferFrom = from;
    state.transferTo = to;
    document.querySelectorAll('#transferDirSeg .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.from === from);
    });
  }

  function fillSuggestedTransfer() {
    const s = state.data?.summary;
    if (!s || s.settlementStatus !== 'pending') return showToast('目前已經清數啦！');
    setTransferDir(s.owesFrom, s.owesTo);
    document.getElementById('xferAmount').value = s.owesAmount.toFixed(2);
    document.getElementById('xferDate').value = todayLocal();
    showToast('已填入建議平數金額');
  }

  async function submitTransfer() {
    const amount = Number(document.getElementById('xferAmount').value) || 0;
    if (amount <= 0) return showToast('請輸入有效金額');
    const btn = document.getElementById('btnSubmitTransfer');
    btn.disabled = true;
    btn.textContent = '儲存中...';
    try {
      const { data } = await apiFetch('/api/transfer', {
        method: 'POST',
        body: JSON.stringify({
          date: document.getElementById('xferDate').value || todayLocal(),
          from: state.transferFrom,
          to: state.transferTo,
          amount,
          note: document.getElementById('xferNote').value.trim(),
        }),
      });
      if (!data.ok) return showToast(data.message || '記錄失敗');
      state.data = data;
      document.getElementById('xferAmount').value = '';
      clearTransferProof();
      renderAll();
      showToast(data.message || '已記錄平數！');
      switchTab('home');
    } catch (e) {
      if (e.message !== 'Unauthorized') showToast('記錄失敗，請重試');
    } finally {
      btn.disabled = false;
      btn.textContent = '記錄轉帳平數 💸';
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
    if (!state.transferProofDataUrl) return showToast('請先揀選過數截圖');
    const btn = document.getElementById('btnAnalyzeTransfer');
    btn.disabled = true;
    btn.textContent = '✨ AI 識別過數截圖中...';
    try {
      const { data } = await apiFetch('/api/analyze-transfer', {
        method: 'POST',
        body: JSON.stringify({ dataUrl: state.transferProofDataUrl }),
      });
      if (!data.ok) {
        showToast(data.message || 'AI 識別過數截圖失敗');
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
      showToast('✨ AI 識別完成！請核對方向同金額，再撳「記錄轉帳平數」');
    } catch (e) {
      if (e.message !== 'Unauthorized') showToast('AI 識別連線失敗，請重試');
    } finally {
      btn.disabled = false;
      btn.textContent = '✨ 重新 AI 識別';
    }
  }

  // ---- Events ----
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
      btn.textContent = '解鎖入去睇數 ✨';
    }
  });

  document.getElementById('btnRefresh').addEventListener('click', () => loadLedger(true));
  document.getElementById('btnLock').addEventListener('click', () => {
    document.getElementById('passInput').value = '';
    lockApp('');
    showToast('已鎖定');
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

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeLightbox();
      closeDetail();
    }
  });

  window.__app = { switchTab, openDetail, closeDetail, openLightbox, closeLightbox, deleteReceipt, deleteTransfer };

  // Init
  document.getElementById('inDate').value = todayLocal();
  document.getElementById('inTime').value = nowTimeLocal();
  document.getElementById('xferDate').value = todayLocal();
  addItemRow();

  let savedPass = '';
  try {
    savedPass = localStorage.getItem(STORAGE_KEY) || '';
  } catch {}
  if (savedPass) {
    state.password = savedPass;
    loadLedger(false).catch(() => {});
  }
})();
