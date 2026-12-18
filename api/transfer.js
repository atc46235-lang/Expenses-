import crypto from 'node:crypto';
import {
  ALLOWED_MEMBERS,
  buildTransferNote,
  computeLedger,
  getMemberNick,
  parseTransferMeta,
  readJsonBody,
  requireAuth,
  round2,
  sanitizeNote,
  sbRequest,
  sendPushNotification,
  todayHK,
} from './_lib.js';

async function uploadTransferProof(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,(.+)$/i);
  if (!m) return '';
  const mime = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 4 * 1024 * 1024) return '';
  const rand = crypto.randomBytes(4).toString('hex');
  const storagePath = `transfers/t_${rand}.${ext}`;
  const upRes = await sbRequest(`/storage/v1/object/receipt-photos/${storagePath}`, {
    method: 'POST',
    headers: { 'Content-Type': mime, 'x-upsert': 'true' },
    body: buf,
    rawResponse: true,
  });
  if (!upRes.ok) {
    const t = await upRes.text().catch(() => '');
    throw new Error(`上載入數紙失敗 (${upRes.status}): ${t.slice(0, 140)}`);
  }
  return storagePath;
}

async function deleteProofFile(proofPath) {
  if (!proofPath) return;
  try {
    await sbRequest(`/storage/v1/object/receipt-photos/${proofPath}`, {
      method: 'DELETE',
      rawResponse: true,
    });
  } catch {
    // Ignore missing object
  }
}

export default async function handler(req, res) {
  const authUser = requireAuth(req, res);
  if (!authUser) return;

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '').trim())
        ? String(body.date).trim()
        : todayHK();
      const from = String(body.from || '').trim();
      const to = String(body.to || '').trim();
      const amount = round2(body.amount);
      const cleanNote = sanitizeNote(body.note) || 'PayMe 平數';

      if (!ALLOWED_MEMBERS.has(from) || !ALLOWED_MEMBERS.has(to)) {
        return res.status(400).json({ ok: false, message: '轉帳人同收款人必須係 Anson 或 Samantha' });
      }
      if (from === to) {
        return res.status(400).json({ ok: false, message: '轉帳人同收款人唔可以係同一個人' });
      }
      if (amount <= 0) {
        return res.status(400).json({ ok: false, message: '請輸入有效嘅轉帳金額（大於 HK$0）' });
      }

      let proofPath = '';
      if (body.proofDataUrl) {
        proofPath = await uploadTransferProof(body.proofDataUrl);
      }

      // If the logged-in user is the recipient recording money they already received -> confirmed immediately.
      // If the logged-in user is the sender uploading a payment slip -> pending until recipient confirms!
      const status = authUser === to ? 'confirmed' : 'pending';
      const storedNote = buildTransferNote({ status, proofPath, cleanNote });

      await sbRequest('/rest/v1/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify([{ date, from_member: from, to_member: to, amount, note: storedNote }]),
      });

      if (status === 'pending') {
        await sendPushNotification({
          toUser: to,
          title: `🐷 待你確認平數 · HK$${amount.toFixed(2)}`,
          body: `${getMemberNick(from)} 啱啱上載咗過數平數紀錄（HK$${amount.toFixed(2)} · ${cleanNote}），請入 App 確認收款完成平數！`,
        });
      }

      const ledger = await computeLedger(authUser);
      return res.status(200).json({
        ...ledger,
        createdStatus: status,
        createdTransfer: { date, from, to, amount, note: cleanNote, status },
        message:
          status === 'pending'
            ? `已上載過數紀錄（HK$${amount.toFixed(2)}），等待 ${getMemberNick(to)} 確認收款先會完成平數！`
            : `已確認記錄轉帳：${getMemberNick(from)} → ${getMemberNick(to)} HK$${amount.toFixed(2)}`,
      });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err.message || '記錄轉帳失敗' });
    }
  }

  if (req.method === 'PATCH') {
    try {
      const body = await readJsonBody(req);
      const id = parseInt(body.id ?? req.query?.id, 10);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, message: '無效嘅轉帳編號' });
      }

      const rows = await sbRequest(`/rest/v1/transfers?id=eq.${id}&select=*`);
      const existing = Array.isArray(rows) ? rows[0] : null;
      if (!existing) {
        return res.status(404).json({ ok: false, message: '搵唔到該筆轉帳紀錄' });
      }

      if (authUser !== existing.to_member) {
        return res.status(403).json({
          ok: false,
          message: `需要由收款方（${getMemberNick(existing.to_member)}）登入確認收款，先可以完成平數！`,
        });
      }

      const meta = parseTransferMeta(existing.note);
      if (meta.status === 'confirmed') {
        const ledger = await computeLedger(authUser);
        return res.status(200).json({ ...ledger, message: '呢筆平數早前已經確認咗啦！' });
      }

      const updatedNote = buildTransferNote({
        status: 'confirmed',
        proofPath: meta.proofPath,
        cleanNote: meta.cleanNote,
      });

      await sbRequest(`/rest/v1/transfers?id=eq.${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({ note: updatedNote }),
      });

      const amt = round2(existing.amount);
      await sendPushNotification({
        toUser: existing.from_member,
        title: `✅ 平數已確認 · HK$${amt.toFixed(2)}`,
        body: `${getMemberNick(existing.to_member)} 已確認收到你嘅 HK$${amt.toFixed(2)}（${meta.cleanNote}），平數完成！`,
      });

      const ledger = await computeLedger(authUser);
      return res.status(200).json({
        ...ledger,
        message: `✅ 已確認收到 HK$${amt.toFixed(2)}，平數已完成！`,
      });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err.message || '確認平數失敗' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const id = parseInt(req.query?.id, 10);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, message: '無效嘅轉帳編號' });
      }
      const rows = await sbRequest(`/rest/v1/transfers?id=eq.${id}&select=*`).catch(() => []);
      const existing = Array.isArray(rows) ? rows[0] : null;
      if (existing) {
        const meta = parseTransferMeta(existing.note);
        if (meta.proofPath) await deleteProofFile(meta.proofPath);
      }
      await sbRequest(`/rest/v1/transfers?id=eq.${id}`, { method: 'DELETE' });
      const ledger = await computeLedger(authUser);
      return res.status(200).json({ ...ledger, message: '已刪除／撤回該筆轉帳紀錄' });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err.message || '刪除轉帳失敗' });
    }
  }

  return res.status(405).json({ ok: false, message: 'Method not allowed' });
}
