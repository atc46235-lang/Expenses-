import { computeLedger, requireAuth } from './_lib.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, message: 'Method not allowed' });
  }
  const authUser = requireAuth(req, res);
  if (!authUser) return;

  try {
    const ledger = await computeLedger(authUser);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json(ledger);
  } catch (err) {
    return res.status(500).json({ ok: false, message: err.message || '讀取帳本失敗' });
  }
}
