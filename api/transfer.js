import {
  ALLOWED_MEMBERS,
  computeLedger,
  readJsonBody,
  requireAuth,
  round2,
  sanitizeNote,
  sbRequest,
  todayHK,
} from './_lib.js';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;

  if (req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(String(body.date || '').trim())
        ? String(body.date).trim()
        : todayHK();
      const from = String(body.from || '').trim();
      const to = String(body.to || '').trim();
      const amount = round2(body.amount);
      const note = sanitizeNote(body.note) || 'PayMe 平數';

      if (!ALLOWED_MEMBERS.has(from) || !ALLOWED_MEMBERS.has(to)) {
        return res.status(400).json({ ok: false, message: '轉帳人同收款人必須係 Anson 或 Samantha' });
      }
      if (from === to) {
        return res.status(400).json({ ok: false, message: '轉帳人同收款人唔可以係同一個人' });
      }
      if (amount <= 0) {
        return res.status(400).json({ ok: false, message: '請輸入有效嘅轉帳金額（大於 HK$0）' });
      }

      await sbRequest('/rest/v1/transfers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify([{ date, from_member: from, to_member: to, amount, note }]),
      });

      const ledger = await computeLedger();
      return res.status(200).json({
        ...ledger,
        message: `已記錄轉帳：${from} → ${to} HK$${amount.toFixed(2)}`,
      });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err.message || '記錄轉帳失敗' });
    }
  }

  if (req.method === 'DELETE') {
    try {
      const id = parseInt(req.query?.id, 10);
      if (!Number.isFinite(id) || id <= 0) {
        return res.status(400).json({ ok: false, message: '無效嘅轉帳編號' });
      }
      await sbRequest(`/rest/v1/transfers?id=eq.${id}`, { method: 'DELETE' });
      const ledger = await computeLedger();
      return res.status(200).json({ ...ledger, message: '已刪除該筆轉帳紀錄' });
    } catch (err) {
      return res.status(500).json({ ok: false, message: err.message || '刪除轉帳失敗' });
    }
  }

  return res.status(405).json({ ok: false, message: 'Method not allowed' });
}
