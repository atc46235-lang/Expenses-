#!/usr/bin/env node
/**
 * Syncs the household ledger from Google Sheets, strips all sensitive/privacy fields,
 * and writes an AES-256-GCM (PBKDF2-HMAC-SHA256, 200,000 iterations) encrypted payload
 * to data.enc.json. Plaintext is never written to disk.
 *
 * Usage:
 *   LEDGER_PASSPHRASE=... node scripts/sync-ledger.mjs --sheet-id <SPREADSHEET_ID>
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const OUTPUT_PATH = path.join(REPO_ROOT, 'data.enc.json');

const ALLOWED_PAYMENT_METHODS = new Set([
  '現金',
  '八達通',
  'PayMe',
  'FPS',
  '轉數快',
  'AlipayHK',
  'WeChat Pay',
  'Cash',
  'Octopus',
]);

const ALLOWED_MEMBERS = new Set(['Anson', 'Samantha']);

function parseArgs(argv) {
  const args = {};
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--sheet-id' && argv[i + 1]) {
      args.sheetId = argv[++i];
    } else if (argv[i] === '--output' && argv[i + 1]) {
      args.output = argv[++i];
    }
  }
  return args;
}

function parseMoney(value) {
  if (typeof value === 'number') return round2(value);
  if (value === null || value === undefined) return 0;
  const cleaned = String(value)
    .replace(/HK\$/gi, '')
    .replace(/\$/g, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return 0;
  const num = Number(cleaned);
  return Number.isFinite(num) ? round2(num) : 0;
}

function parseIntSafe(value) {
  const num = parseInt(String(value ?? '').replace(/,/g, '').trim(), 10);
  return Number.isFinite(num) ? num : 0;
}

function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function normalizeMember(raw) {
  const s = String(raw ?? '').trim();
  if (/^anson$/i.test(s)) return 'Anson';
  if (/^samantha$/i.test(s)) return 'Samantha';
  return ALLOWED_MEMBERS.has(s) ? s : '';
}

function sanitizePaymentMethod(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  // Reject any credit/debit card references outright
  if (/(visa|master\s?card|amex|american\s?express|union\s?pay|jcb|credit|debit|card|信用卡|扣帳卡|銀行卡|銀聯|ae\b|\*{2,}|\d{4})/i.test(s)) {
    return '';
  }
  for (const allowed of ALLOWED_PAYMENT_METHODS) {
    if (allowed.toLowerCase() === s.toLowerCase()) {
      return allowed;
    }
  }
  return '';
}

function sanitizeText(raw, { stripBarcodes = false } = {}) {
  if (raw === null || raw === undefined) return '';
  let text = String(raw).trim();
  if (!text) return '';

  // Remove emails
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/gi, '');

  // Remove Google Sheet URLs or long Sheet-like IDs
  text = text.replace(/https?:\/\/docs\.google\.com\/spreadsheets\/[^\s]+/gi, '');

  // Remove membership IDs (e.g., YATA-Fans, MoneyBack, yuu, Member ID)
  text = text.replace(/(?:YATA-?Fans|MoneyBack|易賞錢|\byuu\b|會員(?:編號|號碼|號|卡號|卡)?|\bMember(?:ship)?\s*(?:ID|No\.?|Number|#)?)\s*[：:=#]?\s*[A-Za-z0-9-]+/gi, '');

  // Remove credit/debit card details, banks, auth/terminal codes (word-bounded so product names like MITCHAN stay intact)
  text = text.replace(/(?:\b(?:Visa|Master\s?Card|AMEX|American\s?Express|Union\s?Pay|JCB|Credit\s*Card|Debit\s*Card)\b|信用卡|扣帳卡|銀聯)(?:\s*[：:-]?\s*[A-Za-z0-9*# -]{0,20})?/gi, '');
  text = text.replace(/(?:\b(?:Auth(?:orization)?|Approval|TID|MID|RRN|AID|TC|Batch|Trace|Card\s*No\.?)\b|尾數|授權碼|卡機編號|持卡人)\s*(?:Code|No\.?|#)?\s*[：:=]\s*[A-Za-z0-9* -]+/gi, '');
  text = text.replace(/(?:\*{2,}|x{2,}|X{2,})\s*\d{4}/g, '');
  text = text.replace(/\b(?:\d[ -]?){13,19}\b/g, '');

  // Optionally strip long numeric product barcodes from item notes for cleaner mobile display
  if (stripBarcodes) {
    text = text.replace(/\b\d{7,20}\b/g, '');
  }

  // Clean up redundant/dangling separators left behind after stripping without mangling words like RED/BLACK
  text = text
    .replace(/\s+[;；/|]+\s+(?=[;；/|]|$)/g, ' ')
    .replace(/([;；])\s*([;；])+/g, '$1')
    .replace(/\s+\/\s*(?=\/|$)/g, '')
    .replace(/^[\s;；/|,:：-]+|[\s;；/|,:：-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text;
}

function readSheetRange(sheetId, range) {
  const out = execFileSync(
    'gsheets',
    ['readonly', 'read', sheetId, range, '--json'],
    { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
  );
  return JSON.parse(out);
}

function encryptPayload(payloadObj, passphrase) {
  const plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const iterations = 200000;
  const key = crypto.pbkdf2Sync(passphrase, salt, iterations, 32, 'sha256');

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  // Concatenate ciphertext + 16-byte auth tag to match Web Crypto API AES-GCM format
  const ctWithTag = Buffer.concat([encrypted, authTag]);

  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ctWithTag.toString('base64'),
  };
}

function verifyDecryption(envelope, passphrase) {
  const salt = Buffer.from(envelope.salt, 'base64');
  const iv = Buffer.from(envelope.iv, 'base64');
  const ctWithTag = Buffer.from(envelope.ct, 'base64');
  const ct = ctWithTag.subarray(0, ctWithTag.length - 16);
  const tag = ctWithTag.subarray(ctWithTag.length - 16);

  const key = crypto.pbkdf2Sync(passphrase, salt, envelope.iterations, 32, 'sha256');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  return JSON.parse(decrypted);
}

function assertNoSensitiveLeaks(payloadObj, sheetId) {
  const serialized = JSON.stringify(payloadObj);
  const checks = [
    { name: 'Google Sheet ID', regex: new RegExp(sheetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
    { name: 'Email address', regex: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/ },
    { name: 'Membership ID', regex: /(YATA-?Fans|M\d{6,}|會員編號|Member\s*ID)/i },
    { name: 'Credit card info', regex: /(visa|mastercard|amex|unionpay|credit\s*card|auth\s*code|approval\s*code|信用卡|扣帳卡)/i },
  ];
  for (const check of checks) {
    if (check.regex.test(serialized)) {
      throw new Error(`Privacy check failed: detected ${check.name} in sanitized payload!`);
    }
  }
}

function main() {
  const args = parseArgs(process.argv);
  const sheetId = args.sheetId || process.env.LEDGER_SHEET_ID;
  const passphrase = process.env.LEDGER_PASSPHRASE;
  const outputPath = args.output ? path.resolve(args.output) : OUTPUT_PATH;

  if (!sheetId) {
    console.error('Error: Provide --sheet-id <SPREADSHEET_ID> or set LEDGER_SHEET_ID.');
    process.exit(1);
  }
  if (!passphrase) {
    console.error('Error: LEDGER_PASSPHRASE environment variable is required.');
    process.exit(1);
  }

  // Read tabs from Google Sheet
  const receiptRows = readSheetRange(sheetId, "'消費紀錄'!A:L");
  const itemRows = readSheetRange(sheetId, "'購物明細'!A:K");
  const transferRows = readSheetRange(sheetId, "'結算轉帳紀錄'!A:E");

  // Parse items (skip header row)
  const items = [];
  for (let i = 1; i < itemRows.length; i++) {
    const r = itemRows[i];
    if (!r || !r[0] || !String(r[4] ?? '').trim()) continue;
    const qty = parseIntSafe(r[5]) || 1;
    const originalPrice = parseMoney(r[6]);
    const discount = parseMoney(r[7]);
    const computedFinal = round2(qty * originalPrice + discount);
    const finalPrice = r[8] !== undefined && String(r[8]).trim() !== '' ? parseMoney(r[8]) : computedFinal;

    items.push({
      receiptId: String(r[0]).trim(),
      date: String(r[1] ?? '').trim(),
      time: String(r[2] ?? '').trim(),
      merchant: sanitizeText(r[3]),
      name: sanitizeText(r[4]),
      qty,
      originalPrice,
      discount,
      finalPrice,
      payer: normalizeMember(r[9]),
      note: sanitizeText(r[10], { stripBarcodes: true }),
    });
  }

  // Group items by receiptId
  const itemsByReceipt = new Map();
  for (const item of items) {
    if (!itemsByReceipt.has(item.receiptId)) {
      itemsByReceipt.set(item.receiptId, []);
    }
    itemsByReceipt.get(item.receiptId).push(item);
  }

  // Discover encrypted grocery/item photos in photos/ directory (e.g. R004_1.enc.json)
  const photosByReceipt = new Map();
  const photosDir = path.join(REPO_ROOT, 'photos');
  if (fs.existsSync(photosDir)) {
    const files = fs.readdirSync(photosDir).sort();
    for (const file of files) {
      const m = file.match(/^(R\d+)_\d+\.enc\.json$/i);
      if (!m) continue;
      const rid = m[1].toUpperCase();
      if (!photosByReceipt.has(rid)) photosByReceipt.set(rid, []);
      photosByReceipt.get(rid).push(`photos/${file}`);
    }
  }

  // Parse receipts (skip header row)
  const receipts = [];
  for (let i = 1; i < receiptRows.length; i++) {
    const r = receiptRows[i];
    if (!r || !String(r[0] ?? '').trim() || !String(r[3] ?? '').trim()) continue;
    const id = String(r[0]).trim();
    const total = parseMoney(r[6]);
    const half = r[8] !== undefined && String(r[8]).trim() !== '' ? parseMoney(r[8]) : round2(total / 2);
    const receiptItems = itemsByReceipt.get(id) || [];

    receipts.push({
      id,
      date: String(r[1] ?? '').trim(),
      time: String(r[2] ?? '').trim(),
      merchant: sanitizeText(r[3]),
      summary: sanitizeText(r[4]),
      itemCount: parseIntSafe(r[5]) || receiptItems.length,
      total,
      payer: normalizeMember(r[7]),
      half,
      paymentMethod: sanitizePaymentMethod(r[9]),
      note: sanitizeText(r[11]),
      items: receiptItems,
      photos: photosByReceipt.get(id.toUpperCase()) || [],
    });
  }

  // Sort receipts newest first (by date desc, time desc, id desc)
  receipts.sort((a, b) => {
    const cmpDate = b.date.localeCompare(a.date);
    if (cmpDate !== 0) return cmpDate;
    const cmpTime = b.time.localeCompare(a.time);
    if (cmpTime !== 0) return cmpTime;
    return b.id.localeCompare(a.id);
  });

  // Parse transfers (skip header row)
  const transfers = [];
  for (let i = 1; i < transferRows.length; i++) {
    const r = transferRows[i];
    if (!r || !String(r[0] ?? '').trim() || !String(r[1] ?? '').trim()) continue;
    transfers.push({
      date: String(r[0]).trim(),
      from: normalizeMember(r[1]),
      to: normalizeMember(r[2]),
      amount: parseMoney(r[3]),
      note: sanitizeText(r[4]),
    });
  }

  transfers.sort((a, b) => b.date.localeCompare(a.date));

  // Compute canonical 50/50 settlement metrics
  const totalReceipts = receipts.length;
  const totalSpent = round2(receipts.reduce((sum, r) => sum + r.total, 0));
  const halfEach = round2(totalSpent / 2);

  const paidBy = { Anson: 0, Samantha: 0 };
  for (const r of receipts) {
    if (r.payer === 'Anson' || r.payer === 'Samantha') {
      paidBy[r.payer] = round2(paidBy[r.payer] + r.total);
    }
  }

  const transferredOut = { Anson: 0, Samantha: 0 };
  const transferredIn = { Anson: 0, Samantha: 0 };
  for (const t of transfers) {
    if (t.from === 'Anson' || t.from === 'Samantha') {
      transferredOut[t.from] = round2(transferredOut[t.from] + t.amount);
    }
    if (t.to === 'Anson' || t.to === 'Samantha') {
      transferredIn[t.to] = round2(transferredIn[t.to] + t.amount);
    }
  }

  // Net balance (+ receivable, - payable)
  // net = paid - share + transferredOut - transferredIn
  const netBalance = {
    Anson: round2(paidBy.Anson - halfEach + transferredOut.Anson - transferredIn.Anson),
    Samantha: round2(paidBy.Samantha - halfEach + transferredOut.Samantha - transferredIn.Samantha),
  };

  // Normalize -0 to 0
  if (Math.abs(netBalance.Anson) < 0.005) netBalance.Anson = 0;
  if (Math.abs(netBalance.Samantha) < 0.005) netBalance.Samantha = 0;

  let settlementStatus = 'settled';
  let settlementText = '已清數 (HK$0.00)';
  let owesFrom = null;
  let owesTo = null;
  let owesAmount = 0;

  if (netBalance.Anson > 0) {
    settlementStatus = 'pending';
    owesFrom = 'Samantha';
    owesTo = 'Anson';
    owesAmount = netBalance.Anson;
    settlementText = `Samantha 需轉帳 HK$${owesAmount.toFixed(2)} 俾 Anson`;
  } else if (netBalance.Samantha > 0) {
    settlementStatus = 'pending';
    owesFrom = 'Anson';
    owesTo = 'Samantha';
    owesAmount = netBalance.Samantha;
    settlementText = `Anson 需轉帳 HK$${owesAmount.toFixed(2)} 俾 Samantha`;
  }

  // Format HKT sync timestamp
  const syncedAt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Hong_Kong',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date()).replace(',', '');

  const payload = {
    meta: {
      title: '屋企共用記帳本',
      members: ['Anson', 'Samantha'],
      currency: 'HK$',
      splitRule: '50/50',
      syncedAt: `${syncedAt} HKT`,
    },
    summary: {
      totalReceipts,
      totalItems: items.length,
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
          net: netBalance.Anson,
        },
        Samantha: {
          paid: paidBy.Samantha,
          share: halfEach,
          transferredOut: transferredOut.Samantha,
          transferredIn: transferredIn.Samantha,
          net: netBalance.Samantha,
        },
      },
    },
    receipts,
    items,
    transfers,
  };

  // Run strict privacy check before encryption
  assertNoSensitiveLeaks(payload, sheetId);

  // Encrypt and write data.enc.json
  const envelope = encryptPayload(payload, passphrase);
  fs.writeFileSync(outputPath, JSON.stringify(envelope, null, 2) + '\n', 'utf8');

  // Round-trip verification
  const verified = verifyDecryption(envelope, passphrase);
  if (
    verified.summary.totalReceipts !== totalReceipts ||
    verified.summary.totalSpent !== totalSpent ||
    verified.transfers.length !== transfers.length
  ) {
    throw new Error('Decryption verification mismatch!');
  }

  console.log(
    JSON.stringify(
      {
        status: 'ok',
        output: path.relative(REPO_ROOT, outputPath),
        syncedAt: payload.meta.syncedAt,
        totalReceipts,
        totalItems: items.length,
        totalTransfers: transfers.length,
        totalSpent,
        halfEach,
        settlementText,
        privacyCheck: 'passed',
        roundTripDecrypt: 'passed',
      },
      null,
      2
    )
  );
}

main();
