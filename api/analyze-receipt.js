import {
  readJsonBody,
  requireAuth,
  round2,
  sanitizeItemNote,
  sanitizeNote,
  sanitizePaymentMethod,
  todayHK,
} from './_lib.js';

function buildPrompt() {
  const today = todayHK();
  return [
    '你係香港超市／家品／餐廳收據及水電煤賬單 OCR 專家。請精準解析呢張收據或賬單相片，並只輸出純 JSON（唔好加 markdown code block 或額外解釋）。',
    '重要規則：',
    `1. 日期統一轉為 YYYY-MM-DD（注意香港收據／賬單常見 DD/MM/YY 或 DD/MM/YYYY，例如 19/11/2026 = 2026-11-19、10/12/26 = 2026-12-10；如果睇唔到日期，用 ${today}）。`,
    '2. 時間用 24 小時制 HH:MM（如 19:32；賬單冇時間就空字串 ""）。',
    '3. 貨幣為港幣 HK$。',
    '4. receiptType：判斷類型，只能填以下三種之一：',
    '   - "utility"：電費單（港燈 HK Electric、中電 CLP）、煤氣單（Towngas）、水費單（水務署）、寬頻／電話費、屋苑管理費、差餉地租等水電煤及屋企賬單。',
    '   - "dining"：餐廳堂食、茶餐廳、酒樓、素食館、咖啡店、外賣、甜品等出街食飯（見到檯號／人數／茶位／茶芥／加一服務費／餐廳名）。',
    '   - "grocery"：超市、街市、日用品、家品、藥房、網購等屋企買嘢。',
    '5. 若為水電煤／電費單（utility）：',
    '   - merchant 填簡潔公司名（如 "港燈 HK Electric"、"中電 CLP"、"中華煤氣 Towngas"、"水務署"）。',
    '   - total 必須填「本期應繳總額 / Please Pay This Amount」（唔好填上期結餘）。',
    '   - items 可以簡潔列出主要項目（如「電費（2026-10-19 至 2026-11-18 · 114 度）」單項等於 total，或者分開基本電費、燃料調整費、特別補貼、結餘調整並確保加總完全等於 total）。',
    '   - note 可記帳單週期及用量（例如 "用電期 2026-10-19 至 2026-11-18（31日 · 114 度）"）。',
    '6. 每項貨品／菜式／收費：originalPrice 係「單價」，discount 係該行總折扣（必須用負數；冇折扣填 0），finalPrice = qty * originalPrice + discount，並確保所有 items 嘅 finalPrice 加總完全等於 total。',
    '7. 嚴格私隱（必須遵守）：絕對不可抽取或輸出任何信用卡／扣帳卡資料（銀行名、卡尾數、Auth Code、TID/MID/RRN）、八達通卡號、會員號、客戶全名、住址（Flat/Floor/Block/House/Estate/屋苑地址）、賬戶號碼（Account Number）、電錶／水錶號碼（Meter Number）或條碼數字。信用卡／自動轉帳（Autopay）付款方式一律留空字串 ""；非卡類只可填 八達通 / 現金 / PayMe / FPS。',
    '輸出 JSON 格式：',
    '{',
    '  "receiptType": "grocery 或 dining 或 utility",',
    '  "merchant": "商戶／餐廳／公用事業名稱",',
    '  "date": "YYYY-MM-DD",',
    '  "time": "HH:MM",',
    '  "total": 159.00,',
    '  "paymentMethod": "僅填非卡類如 八達通 / 現金 / PayMe / FPS；信用卡及自動轉帳留空字串",',
    '  "note": "非敏感備註（例如用電週期及度數；嚴禁含姓名、住址、賬戶號碼或錶號）",',
    '  "items": [',
    '    {',
    '      "name": "貨品／菜式／收費項目名稱",',
    '      "qty": 1,',
    '      "originalPrice": 159.00,',
    '      "discount": 0,',
    '      "finalPrice": 159.00,',
    '      "note": ""',
    '    }',
    '  ]',
    '}',
  ].join('\n');
}

function extractJsonObject(rawText) {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```(?:json)?/gi, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI 未能輸出有效 JSON 格式');
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

function normalizeParsedReceipt(raw) {
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .filter((it) => it && String(it.name || '').trim())
    .map((it) => {
      const qty = Math.max(Number(it.qty) || 1, 0.01);
      let orig = round2(it.originalPrice);
      let disc = round2(it.discount);
      if (disc > 0) disc = -disc;
      const explicitFinal = round2(it.finalPrice);
      // Detect if model put line subtotal instead of unit price when qty > 1
      if (qty > 1 && explicitFinal > 0) {
        const asUnit = round2(qty * orig + disc);
        const asSubtotal = round2(orig + disc);
        if (Math.abs(asUnit - explicitFinal) > 0.05 && Math.abs(asSubtotal - explicitFinal) <= 0.05) {
          orig = round2(orig / qty);
        }
      }
      const finalPrice = round2(qty * orig + disc);
      return {
        name: String(it.name).trim(),
        qty,
        originalPrice: orig,
        discount: disc,
        finalPrice,
        note: sanitizeItemNote(it.note),
      };
    });

  const sumItems = round2(items.reduce((s, it) => s + it.finalPrice, 0));
  const total = round2(raw.total) > 0 ? round2(raw.total) : sumItems;
  const rawType = String(raw.receiptType || '').trim().toLowerCase();
  const receiptType = rawType === 'dining' ? 'dining' : rawType === 'utility' ? 'utility' : 'grocery';

  return {
    receiptType,
    merchant: String(raw.merchant || '').trim(),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || '').trim()) ? String(raw.date).trim() : todayHK(),
    time: /^\d{2}:\d{2}$/.test(String(raw.time || '').trim()) ? String(raw.time).trim() : '',
    total,
    paymentMethod: sanitizePaymentMethod(raw.paymentMethod),
    note: sanitizeNote(raw.note),
    items,
  };
}

async function callGeminiDirect(base64Data, mimeType, apiKey) {
  const models = Array.from(
    new Set([process.env.GEMINI_MODEL, 'gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'].filter(Boolean))
  );
  let lastErr = null;
  for (const model of models) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error('timeout')), 14000);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        signal: ac.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: buildPrompt() },
                { inline_data: { mime_type: mimeType, data: base64Data } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`Gemini ${model} (${res.status})`);
      const json = JSON.parse(text);
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) throw new Error(`Gemini ${model}: empty`);
      return { parsed: extractJsonObject(rawText), modelUsed: model };
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Gemini 讀單失敗');
}

async function callSingleOpenRouterModel(model, dataUrl, apiKey, signal) {
  const shortName = model.split('/').pop().replace(':free', '');
  const isMandatoryReasoning = /reasoning/i.test(model);
  const bodyObj = {
    model,
    temperature: 0.1,
    max_tokens: isMandatoryReasoning ? 3200 : 2048,
    reasoning: isMandatoryReasoning ? { effort: 'minimal', exclude: true } : { enabled: false },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildPrompt() },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  };
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
      'HTTP-Referer': 'https://expenses-home.vercel.app',
      'X-Title': 'Home Expenses Ledger',
    },
    body: JSON.stringify(bodyObj),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${shortName}: HTTP ${res.status}`);
  const json = JSON.parse(text);
  const content = json?.choices?.[0]?.message?.content;
  const rawText = Array.isArray(content)
    ? content.map((c) => c.text || '').join('\n')
    : String(content || '');
  if (!rawText) throw new Error(`${shortName}: empty`);
  try {
    return { parsed: extractJsonObject(rawText), modelUsed: json?.model || model };
  } catch {
    throw new Error(`${shortName}: bad JSON`);
  }
}

async function raceOpenRouterWave(models, dataUrl, apiKey, timeoutMs) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(new Error('timeout')), timeoutMs);
  try {
    const winner = await Promise.any(
      models.map((model) => callSingleOpenRouterModel(model, dataUrl, apiKey, ac.signal))
    );
    ac.abort();
    return winner;
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenRouter(dataUrl, apiKey) {
  const wave1 = Array.from(
    new Set(
      [
        process.env.OPENROUTER_MODEL,
        'nvidia/nemotron-3.5-super-vl:free',
        'google/gemma-4-26b-a4b-it:free',
      ].filter(Boolean)
    )
  );
  const wave2 = [
    'google/gemma-4-31b-it:free',
    'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    'openrouter/free',
  ].filter((m) => !wave1.includes(m));

  const startMs = Date.now();
  try {
    return await raceOpenRouterWave(wave1, dataUrl, apiKey, 12000);
  } catch {
    // Brief pause before second wave so free-tier rate limits can recover
    if (Date.now() - startMs < 11000) {
      await new Promise((r) => setTimeout(r, 1200));
    }
    const remaining = Math.max(6000, 24000 - (Date.now() - startMs));
    try {
      return await raceOpenRouterWave(wave2.length ? wave2 : wave1, dataUrl, apiKey, remaining);
    } catch {
      throw new Error('免費 AI 伺服器啱啱塞車（429/503），請過幾秒再撳多次，或手動輸入');
    }
  }
}

async function callZai(dataUrl, apiKey) {
  const model = process.env.ZAI_MODEL || 'glm-4.6v-flash';
  const endpoints = [
    process.env.ZAI_BASE_URL
      ? `${String(process.env.ZAI_BASE_URL).replace(/\/+$/, '')}/chat/completions`
      : 'https://api.z.ai/api/paas/v4/chat/completions',
    'https://open.bigmodel.cn/api/paas/v4/chat/completions',
  ];

  let lastErr = null;
  for (const endpoint of Array.from(new Set(endpoints))) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(new Error('timeout')), 18000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: ac.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          max_tokens: 2048,
          thinking: { type: 'disabled' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image_url', image_url: { url: dataUrl } },
                { type: 'text', text: buildPrompt() },
              ],
            },
          ],
        }),
      });
      const text = await res.text();
      if (!res.ok) {
        lastErr = new Error(`Z.AI (${res.status}): ${text.slice(0, 140)}`);
        // Only try secondary domain if auth/endpoint mismatch (401/403/404)
        if (res.status === 401 || res.status === 403 || res.status === 404) continue;
        throw lastErr;
      }
      const json = JSON.parse(text);
      const content = json?.choices?.[0]?.message?.content;
      const rawText = Array.isArray(content)
        ? content.map((c) => c.text || '').join('\n')
        : String(content || '');
      if (!rawText) throw new Error('Z.AI 未回傳內容');
      return { parsed: extractJsonObject(rawText), modelUsed: json?.model || `zai/${model}` };
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('Z.AI 讀單失敗');
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method not allowed' });
  }
  if (!requireAuth(req, res)) return;

  try {
    const body = await readJsonBody(req);
    const dataUrl = String(body.dataUrl || '').trim();
    const m = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!m) {
      return res.status(400).json({ ok: false, message: '圖片格式不正確，請重新揀選收據相片' });
    }
    const mimeType = m[1];
    const base64Data = m[2];

    const zaiKey = String(process.env.ZAI_API_KEY || '').trim();
    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    const openRouterKey = String(process.env.OPENROUTER_API_KEY || '').trim();

    if (!zaiKey && !geminiKey && !openRouterKey) {
      return res.status(400).json({
        ok: false,
        message: '未設定 ZAI_API_KEY 或 OPENROUTER_API_KEY，請先喺 Vercel 加入 API Key，或直接手動輸入。',
      });
    }

    const providers = [];
    if (zaiKey) providers.push(() => callZai(dataUrl, zaiKey));
    if (geminiKey) providers.push(() => callGeminiDirect(base64Data, mimeType, geminiKey));
    if (openRouterKey) providers.push(() => callOpenRouter(dataUrl, openRouterKey));

    let result = null;
    let lastErr = null;
    for (const runProvider of providers) {
      try {
        result = await runProvider();
        break;
      } catch (err) {
        lastErr = err;
      }
    }
    if (!result) {
      throw lastErr || new Error('AI 讀單暫時繁忙，請過幾秒再試或手動輸入');
    }

    const normalized = normalizeParsedReceipt(result.parsed);
    return res.status(200).json({ ok: true, data: normalized, model: result.modelUsed });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err.message || 'AI 讀單失敗，請重試或手動輸入' });
  }
}
