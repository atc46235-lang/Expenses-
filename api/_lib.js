import crypto from 'node:crypto';

export const ALLOWED_MEMBERS = new Set(['Anson', 'Samantha']);
const ALLOWED_PAYMENT_METHODS = new Set(['現金', '八達通', 'PayMe', 'FPS', '轉數快', 'AlipayHK', 'WeChat Pay']);

export function getAppPassword() {
  return String(process.env.APP_PASSWORD || process.env.ANSON_PASSWORD || '').trim();
}

export function getUserPassword(user) {
  if (user === 'Samantha') {
    return String(process.env.SAMANTHA_PASSWORD || process.env.APP_PASSWORD || '').trim();
  }
  return String(process.env.ANSON_PASSWORD || process.env.APP_PASSWORD || '').trim();
}

export function getMemberNick(name) {
  if (name === 'Anson') return '黑屁豬 Anson';
  if (name === 'Samantha') return '粉紅齋豬 Samantha';
  return String(name || '');
}

function timingSafeEqualStr(actual, expected) {
  const a = Buffer.from(String(actual || '').trim(), 'utf8');
  const b = Buffer.from(String(expected || '').trim(), 'utf8');
  if (!a.length || !b.length || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyPassphrase(candidate, user) {
  const actual = String(candidate || '').trim();
  if (!actual) return false;
  if (user && ALLOWED_MEMBERS.has(user)) {
    const expected = getUserPassword(user);
    return timingSafeEqualStr(actual, expected);
  }
  const candidates = [
    getAppPassword(),
    String(process.env.ANSON_PASSWORD || '').trim(),
    String(process.env.SAMANTHA_PASSWORD || '').trim(),
  ].filter(Boolean);
  return candidates.some((exp) => timingSafeEqualStr(actual, exp));
}

export function requireAuth(req, res) {
  const headerPass = req.headers['x-app-password'];
  const rawUser = String(req.headers['x-app-user'] || '').trim();
  const user = ALLOWED_MEMBERS.has(rawUser) ? rawUser : 'Anson';

  if (!getUserPassword(user)) {
    res.status(500).json({ ok: false, message: '伺服器未設定 APP_PASSWORD 環境變數' });
    return false;
  }
  if (!verifyPassphrase(headerPass, user)) {
    res.status(401).json({ ok: false, message: '密碼唔啱或未解鎖' });
    return false;
  }
  return user;
}

export function parseTransferMeta(rawNote) {
  let s = String(rawNote || '').trim();
  let status = 'confirmed';
  let proofPath = '';

  if (/\[PENDING\]/i.test(s)) {
    status = 'pending';
    s = s.replace(/\[PENDING\]\s*/gi, '');
  }
  const pm = s.match(/\[PROOF:([^\]]+)\]/i);
  if (pm) {
    proofPath = pm[1].trim();
    s = s.replace(/\[PROOF:[^\]]+\]\s*/gi, '');
  }
  s = s.replace(/\[CONFIRMED\]\s*/gi, '').trim();
  return { status, proofPath, cleanNote: sanitizeNote(s) || 'PayMe 平數' };
}

export function buildTransferNote({ status, proofPath, cleanNote }) {
  const parts = [];
  if (status === 'pending') parts.push('[PENDING]');
  if (proofPath) parts.push(`[PROOF:${proofPath}]`);
  const safeText = sanitizeNote(cleanNote) || 'PayMe 平數';
  parts.push(safeText);
  return parts.join(' ');
}

export async function sendPushNotification({ toUser, title, body, clickUrl }) {
  const targetUrl = clickUrl || 'https://expenses-inky-tau.vercel.app';
  const ntfyTopic = String(
    toUser === 'Samantha' ? process.env.NTFY_TOPIC_SAMANTHA || '' : process.env.NTFY_TOPIC_ANSON || ''
  ).trim();

  if (ntfyTopic) {
    try {
      await fetch(`https://ntfy.sh/${encodeURIComponent(ntfyTopic)}`, {
        method: 'POST',
        headers: {
          Title: title,
          Priority: 'high',
          Tags: 'pig,money_with_wings',
          Click: targetUrl,
          'Content-Type': 'text/plain; charset=utf-8',
        },
        body,
      });
    } catch {
      // Non-blocking notification
    }
  }

  const tgToken = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const tgChat = String(
    toUser === 'Samantha' ? process.env.TELEGRAM_CHAT_SAMANTHA || '' : process.env.TELEGRAM_CHAT_ANSON || ''
  ).trim();
  if (tgToken && tgChat) {
    try {
      await fetch(`https://api.telegram.org/bot${encodeURIComponent(tgToken)}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: tgChat,
          text: `${title}\n${body}\n${targetUrl}`,
        }),
      });
    } catch {
      // Non-blocking notification
    }
  }
}

export function createPhotoToken(storagePath) {
  const secret = getAppPassword() || String(process.env.SAMANTHA_PASSWORD || '').trim();
  return crypto.createHmac('sha256', secret).update(`photo:${storagePath}`).digest('base64url').slice(0, 32);
}

export function verifyPhotoToken(storagePath, token) {
  const secret = getAppPassword() || String(process.env.SAMANTHA_PASSWORD || '').trim();
  if (!storagePath || !token || !secret) return false;
  const expected = createPhotoToken(storagePath);
  const a = Buffer.from(String(token), 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getSupabaseConfig() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) {
    throw new Error('伺服器未設定 SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY');
  }
  const isJwt = key.startsWith('eyJ');
  const authHeaders = isJwt
    ? { apikey: key, Authorization: `Bearer ${key}` }
    : { apikey: key };
  return { url, key, authHeaders };
}

export async function sbRequest(endpoint, opts = {}) {
  const { url, authHeaders } = getSupabaseConfig();
  const res = await fetch(`${url}${endpoint}`, {
    ...opts,
    headers: { ...authHeaders, ...(opts.headers || {}) },
  });
  if (opts.rawResponse) return res;
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Supabase ${opts.method || 'GET'} ${endpoint} (${res.status}): ${text.slice(0, 260)}`);
  }
  return text ? JSON.parse(text) : null;
}

export function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function sanitizePaymentMethod(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  if (/(visa|master\s*card|master|amex|american\s*express|union\s*pay|jcb|credit|debit|hsb|hsbc|hang\s*seng|citibank|boc|scb|dbs|card|信用卡|簽帳)/i.test(s)) {
    return '';
  }
  if (ALLOWED_PAYMENT_METHODS.has(s)) return s;
  if (/八達通|octopus/i.test(s)) return '八達通';
  if (/payme/i.test(s)) return 'PayMe';
  if (/fps|轉數快/i.test(s)) return 'FPS';
  if (/現金|cash/i.test(s)) return '現金';
  if (/alipay/i.test(s)) return 'AlipayHK';
  if (/wechat/i.test(s)) return 'WeChat Pay';
  return '';
}

export function sanitizeNote(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  return s
    .split(/[；;|]+/)
    .map((p) => p.trim())
    .filter(
      (p) =>
        p &&
        !/(auth|approval|customer|card|visa|master|amex|tid|mid|rrn|aid|batch|trace|yata-fans|會員|信用卡|\+fun|@|account\s*no|account\s*number|meter\s*no|meter\s*number|賬戶號碼|帳戶號碼|戶口號碼|電錶|水錶|flat\s+\d|estate\b|\d{7,})/i.test(
          p
        )
    )
    .join('；');
}

export function sanitizeItemNote(val) {
  const s = String(val ?? '').trim();
  if (!s) return '';
  return s
    .split('/')
    .map((p) => p.trim())
    .filter((p) => p && !/^[\d\s-]+$/.test(p) && !/(auth|card|visa|master|信用卡)/i.test(p))
    .join(' / ');
}

export function todayHK() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function nowHKFormatted() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(new Date())
    .replace(',', '');
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body || '{}');
  const chunks = [];
  for await (const ch of req) chunks.push(ch);
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

export async function computeLedger(currentUser = 'Anson') {
  const [rawReceipts, rawItems, rawTransfers] = await Promise.all([
    sbRequest('/rest/v1/receipts?select=*&order=date.desc,time.desc,id.desc'),
    sbRequest('/rest/v1/receipt_items?select=*&order=sort_order.asc,id.asc'),
    sbRequest('/rest/v1/transfers?select=*&order=date.desc,id.desc'),
  ]);

  const itemsByReceipt = new Map();
  const flatItems = [];

  const receiptMetaMap = new Map();
  for (const r of rawReceipts || []) {
    receiptMetaMap.set(r.id, r);
  }

  for (const it of rawItems || []) {
    const parent = receiptMetaMap.get(it.receipt_id);
    const formatted = {
      id: it.id,
      receiptId: it.receipt_id,
      date: parent?.date || '',
      time: parent?.time || '',
      merchant: parent?.merchant || '',
      payer: parent?.payer || 'Anson',
      name: it.name,
      qty: Number(it.qty) || 1,
      originalPrice: round2(it.original_price),
      discount: round2(it.discount),
      finalPrice: round2(it.final_price),
      note: sanitizeItemNote(it.note),
    };
    if (!itemsByReceipt.has(it.receipt_id)) itemsByReceipt.set(it.receipt_id, []);
    itemsByReceipt.get(it.receipt_id).push(formatted);
    flatItems.push(formatted);
  }

  const receiptNum = (id) => {
    const m = String(id || '').match(/(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  };

  const receipts = (rawReceipts || []).map((r) => {
    const total = round2(r.total);
    const rItems = itemsByReceipt.get(r.id) || [];
    const photos = (Array.isArray(r.photos) ? r.photos : [])
      .filter((p) => p && p.path)
      .map((p) => ({
        path: p.path,
        kind: p.kind || 'item',
        caption: p.caption || '相片',
        url: `/api/photo?path=${encodeURIComponent(p.path)}&token=${encodeURIComponent(createPhotoToken(p.path))}`,
      }));

    return {
      id: r.id,
      date: r.date,
      time: r.time || '',
      merchant: r.merchant,
      summary: r.summary || '',
      itemCount: Number(r.item_count) || rItems.length || 1,
      total,
      half: round2(total / 2),
      payer: r.payer,
      paymentMethod: sanitizePaymentMethod(r.payment_method),
      note: sanitizeNote(r.note),
      items: rItems,
      photos,
    };
  });

  // Strictly sort newest date/time first
  receipts.sort((a, b) => {
    const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dCmp !== 0) return dCmp;
    const tCmp = String(b.time || '').localeCompare(String(a.time || ''));
    if (tCmp !== 0) return tCmp;
    return receiptNum(b.id) - receiptNum(a.id);
  });

  // Build flatItems strictly following newest-first receipts order (preserving item order inside each receipt)
  const orderedFlatItems = [];
  for (const r of receipts) {
    for (const it of r.items) {
      orderedFlatItems.push(it);
    }
  }

  const transfers = (rawTransfers || []).map((t) => {
    const meta = parseTransferMeta(t.note);
    return {
      id: t.id,
      date: t.date,
      from: t.from_member,
      to: t.to_member,
      amount: round2(t.amount),
      note: meta.cleanNote,
      status: meta.status,
      proofPath: meta.proofPath,
      proofUrl: meta.proofPath
        ? `/api/photo?path=${encodeURIComponent(meta.proofPath)}&token=${encodeURIComponent(createPhotoToken(meta.proofPath))}`
        : '',
    };
  });

  transfers.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'pending' ? -1 : 1;
    const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dCmp !== 0) return dCmp;
    return (Number(b.id) || 0) - (Number(a.id) || 0);
  });

  const pendingTransfers = transfers.filter((t) => t.status === 'pending');

  const totalSpent = round2(receipts.reduce((s, r) => s + r.total, 0));
  const halfEach = round2(totalSpent / 2);

  const paidBy = { Anson: 0, Samantha: 0 };
  for (const r of receipts) {
    if (ALLOWED_MEMBERS.has(r.payer)) paidBy[r.payer] = round2(paidBy[r.payer] + r.total);
  }

  // Only CONFIRMED transfers apply to the 50/50 settlement balance!
  const transferredOut = { Anson: 0, Samantha: 0 };
  const transferredIn = { Anson: 0, Samantha: 0 };
  for (const t of transfers) {
    if (t.status !== 'confirmed') continue;
    if (ALLOWED_MEMBERS.has(t.from)) transferredOut[t.from] = round2(transferredOut[t.from] + t.amount);
    if (ALLOWED_MEMBERS.has(t.to)) transferredIn[t.to] = round2(transferredIn[t.to] + t.amount);
  }

  let ansonNet = round2(paidBy.Anson - halfEach + transferredOut.Anson - transferredIn.Anson);
  let samanthaNet = round2(paidBy.Samantha - halfEach + transferredOut.Samantha - transferredIn.Samantha);
  if (Math.abs(ansonNet) < 0.005) ansonNet = 0;
  if (Math.abs(samanthaNet) < 0.005) samanthaNet = 0;

  let settlementStatus = 'settled';
  let settlementText = '已清數 (HK$0.00)';
  let owesFrom = null;
  let owesTo = null;
  let owesAmount = 0;

  if (ansonNet > 0) {
    settlementStatus = 'pending';
    owesFrom = 'Samantha';
    owesTo = 'Anson';
    owesAmount = ansonNet;
    settlementText = `粉紅齋豬 Samantha 需轉帳 HK$${owesAmount.toFixed(2)} 俾黑屁豬 Anson`;
  } else if (samanthaNet > 0) {
    settlementStatus = 'pending';
    owesFrom = 'Anson';
    owesTo = 'Samantha';
    owesAmount = samanthaNet;
    settlementText = `黑屁豬 Anson 需轉帳 HK$${owesAmount.toFixed(2)} 俾粉紅齋豬 Samantha`;
  }

  const activeUser = ALLOWED_MEMBERS.has(currentUser) ? currentUser : 'Anson';
  const pendingForMeCount = pendingTransfers.filter((t) => t.to === activeUser).length;

  return {
    ok: true,
    auth: {
      user: activeUser,
      hasSeparatePasswords: Boolean(String(process.env.SAMANTHA_PASSWORD || '').trim()),
      pushEnabled: Boolean(
        process.env.NTFY_TOPIC_ANSON ||
          process.env.NTFY_TOPIC_SAMANTHA ||
          process.env.TELEGRAM_BOT_TOKEN
      ),
    },
    meta: {
      title: '黑屁豬 & 粉紅齋豬 屋企記帳本',
      members: ['Anson', 'Samantha'],
      currency: 'HK$',
      splitRule: '50/50',
      syncedAt: `${nowHKFormatted()} HKT`,
      aiEnabled: Boolean(process.env.ZAI_API_KEY || process.env.OPENROUTER_API_KEY || process.env.GEMINI_API_KEY),
      pendingCount: pendingTransfers.length,
      pendingForMeCount,
    },
    summary: {
      totalReceipts: receipts.length,
      totalItems: orderedFlatItems.length,
      totalSpent,
      halfEach,
      settlementStatus,
      settlementText,
      owesFrom,
      owesTo,
      owesAmount,
      members: {
        Anson: {
          paid: paidBy.Anson,
          share: halfEach,
          transferredOut: transferredOut.Anson,
          transferredIn: transferredIn.Anson,
          net: ansonNet,
        },
        Samantha: {
          paid: paidBy.Samantha,
          share: halfEach,
          transferredOut: transferredOut.Samantha,
          transferredIn: transferredIn.Samantha,
          net: samanthaNet,
        },
      },
    },
    receipts,
    items: orderedFlatItems,
    transfers,
    pendingTransfers,
  };
}
