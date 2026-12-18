import {
  ALLOWED_MEMBERS,
  computeLedger,
  readJsonBody,
  requireAuth,
  round2,
  sanitizeItemNote,
  sanitizeNote,
  sanitizePaymentMethod,
  sbRequest,
  todayHK,
} from './_lib.js';

async function getNextReceiptId() {
  const rows = await sbRequest('/rest/v1/receipts?select=id');
  let maxNum = 0;
  for (const r of rows || []) {
    const m = String(r.id || '').match(/^R(\d+)$/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `R${String(maxNum + 1).padStart(3, '0')}`;
}

export default async function handler(req, res) {
  const authUser = requireAuth(req, res);
  if (!authUser) return;

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const merchant = String(body.merchant || '').trim();
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '').trim())
        ? String(body.date).trim()
        : todayHK();
      const time = /^\d{2}:\d{2}$/.test(String(body.time || '').trim()) ? String(body.time).trim() : '';
      const payer = ALLOWED_MEMBERS.has(body.payer) ? body.payer : 'Anson';
      const paymentMethod = sanitizePaymentMethod(body.paymentMethod);
      const note = sanitizeNote(body.note);

      if (!merchant) {
        return res.status(400).json({ ok: false, message: '請填寫商戶／地點' });
      }

      let items = Array.isArray(body.items)
        ? body.items
            .filter((it) => it && String(it.name || '').trim())
            .map((it, idx) => {
              const qty = Math.max(Number(it.qty) || 1, 0.01);
              const orig = round2(it.originalPrice);
              let disc = round2(it.discount);
              if (disc > 0) disc = -disc;
              const finalPrice = round2(qty * orig + disc);
              return {
                name: String(it.name).trim(),
                qty,
                original_price: orig,
                discount: disc,
                final_price: finalPrice,
                note: sanitizeItemNote(it.note),
                sort_order: idx,
              };
            })
        : [];

      let total = round2(body.total);
      if (items.length > 0) {
        const sum = round2(items.reduce((s, it) => s + it.final_price, 0));
        if (total <= 0) total = sum;
      } else {
        if (total <= 0) {
          return res.status(400).json({ ok: false, message: '請輸入有效嘅總金額（大於 HK$0）' });
        }
        const quickName = String(body.summary || merchant).trim();
        items = [
          {
            name: quickName,
            qty: 1,
            original_price: total,
            discount: 0,
            final_price: total,
            note: '',
            sort_order: 0,
          },
        ];
      }

      // Duplicate check unless forced
      if (!body.forceDuplicate) {
        const existing = await sbRequest(
          `/rest/v1/receipts?select=id,date,merchant,total&date=eq.${encodeURIComponent(date)}`
        );
        const dup = (existing || []).find(
          (r) => r.merchant === merchant && Math.abs(Number(r.total) - total) < 0.01
        );
        if (dup) {
          return res.status(200).json({
            ok: false,
            isDuplicate: true,
            duplicateId: dup.id,
            message: `偵測到疑似重複單據（同現有 ${dup.id}：${dup.date} ${dup.merchant} HK$${Number(dup.total).toFixed(2)}），確定照樣儲存嗎？`,
          });
        }
      }

      const id = await getNextReceiptId();

      // Upload optional sanitized photos (max 4 photos, JPEG/WebP/PNG)
      const uploadedPhotos = [];
      const rawPhotos = Array.isArray(body.photos) ? body.photos.slice(0, 4) : [];
      for (let i = 0; i < rawPhotos.length; i++) {
        const p = rawPhotos[i];
        const m = String(p?.dataUrl || '').match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
        if (!m) continue;
        const mime = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
        const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
        const buf = Buffer.from(m[2], 'base64');
        if (buf.length > 3 * 1024 * 1024) continue; // cap 3MB per photo
        const storagePath = `${id}/${id}_${i + 1}.${ext}`;
        await sbRequest(`/storage/v1/object/receipt-photos/${storagePath}`, {
          method: 'POST',
          headers: { 'Content-Type': mime, 'x-upsert': 'true' },
          body: buf,
        });
        uploadedPhotos.push({
          path: storagePath,
          kind: p.kind === 'receipt' ? 'receipt' : 'item',
          caption: String(p.caption || (p.kind === 'receipt' ? '單據相（已裁切）' : '貨品相片')).slice(0, 40),
        });
      }

      const summaryText =
        String(body.summary || '').trim() ||
        items
          .map((it) => `${it.qty !== 1 ? `${it.qty}x ` : ''}${it.name} ($${it.final_price.toFixed(2)})`)
          .join('、');

      const itemCount = Math.max(
        Math.round(items.reduce((acc, it) => acc + (Number(it.qty) || 1), 0)),
        1
      );

      await sbRequest('/rest/v1/receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify([
          {
            id,
            date,
            time,
            merchant,
            summary: summaryText,
            item_count: itemCount,
            total,
            payer,
            payment_method: paymentMethod,
            note,
            photos: uploadedPhotos,
          },
        ]),
      });

      const itemPayload = items.map((it) => ({ ...it, receipt_id: id }));
      await sbRequest('/rest/v1/receipt_items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify(itemPayload),
      });

      const ledger = await computeLedger(authUser);
      return res.status(200).json({
        ...ledger,
        createdReceiptId: id,
        message: `已儲存 ${id}（${merchant} HK$${total.toFixed(2)}）`,
      });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err.message || '儲存單據失敗' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const id = String(req.query?.id || '').trim().toUpperCase();
      if (!/^R\d+$/.test(id)) {
        return res.status(400).json({ ok: false, message: '單號格式不正確' });
      }
      const existing = await sbRequest(`/rest/v1/receipts?select=id,photos&id=eq.${encodeURIComponent(id)}`);
      const target = existing?.[0];
      if (!target) {
        return res.status(404).json({ ok: false, message: `搵唔到單據 ${id}` });
      }

      // Delete stored photos if any
      const photos = Array.isArray(target.photos) ? target.photos : [];
      for (const p of photos) {
        if (!p?.path) continue;
        try {
          const encoded = p.path
            .split('/')
            .map((s) => encodeURIComponent(s))
            .join('/');
          await sbRequest(`/storage/v1/object/receipt-photos/${encoded}`, { method: 'DELETE' });
        } catch {
          // ignore storage cleanup errors
        }
      }

      await sbRequest(`/rest/v1/receipts?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      const ledger = await computeLedger(authUser);
      return res.status(200).json({ ...ledger, message: `已刪除單據 ${id}` });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err.message || '刪除單據失敗' });
    }
  }

  return res.status(405).json({ ok: false, message: 'Method not allowed' });
}
