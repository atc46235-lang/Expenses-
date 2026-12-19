import {
  readJsonBody,
  requireAuth,
  round2,
  sanitizeNote,
  todayHK,
} from './_lib.js';

function buildTransferPrompt() {
  const today = todayHK();
  return [
    '你係香港 PayMe / FPS 轉數快 / 銀行轉帳截圖識別專家。呢個帳本只有兩位成員：Anson（黑屁豬）同 Samantha（粉紅齋豬）。',
    '請解析呢張過數／轉帳截圖，只輸出純 JSON（唔好加 markdown code block 或額外文字）。',
    '判斷規則：',
    '1. 轉帳方向（from / to 只能係 "Anson" 或 "Samantha"，且不可相同）：',
    '   - 見到「向 Samantha 付款 / 轉帳給 Samantha / Paid to Samantha / To: Samantha / 收款人 Samantha」→ from="Anson", to="Samantha"。',
    '   - 見到「向 Anson 付款 / 轉帳給 Anson / Paid to Anson / To: Anson / 收款人 Anson」→ from="Samantha", to="Anson"。',
    '   - 見到「收到 Samantha / Received from Samantha / 來自 Samantha」→ from="Samantha", to="Anson"。',
    '   - 見到「收到 Anson / Received from Anson / 來自 Anson」→ from="Anson", to="Samantha"。',
    '   - 如完全睇唔出方向，填 from="" 同 to=""。',
    '2. amount：港幣金額數字（例如 90.00；睇唔到填 0）。',
    `3. date：YYYY-MM-DD（如香港常見 DD/MM/YY 請小心換算；如果截圖冇顯示日期，一律用 ${today}）。`,
    '4. method：識別支付工具，例如 "PayMe"、"FPS 轉數快"、"轉帳" 或 "現金"。',
    '5. note：簡短方式備註，例如 "PayMe 平數" 或 "FPS 轉數快平數"。',
    '6. 嚴格私隱：絕對不可輸出任何銀行戶口號碼、信用卡資料、電話號碼、參考編號、交易編號或持卡人姓氏。',
    '輸出 JSON 格式：',
    '{',
    '  "from": "Anson",',
    '  "to": "Samantha",',
    '  "amount": 90.00,',
    `  "date": "${today}",`,
    '  "method": "PayMe",',
    '  "note": "PayMe 平數"',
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

function normalizeParsedTransfer(raw) {
  let from = String(raw.from || '').trim();
  let to = String(raw.to || '').trim();
  if (from !== 'Anson' && from !== 'Samantha') from = '';
  if (to !== 'Anson' && to !== 'Samantha') to = '';
  if (from && !to) to = from === 'Anson' ? 'Samantha' : 'Anson';
  if (!from && to) from = to === 'Anson' ? 'Samantha' : 'Anson';
  if (from && to && from === to) {
    to = from === 'Anson' ? 'Samantha' : 'Anson';
  }

  const amount = Math.max(0, round2(raw.amount));
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.date || '').trim())
    ? String(raw.date).trim()
    : todayHK();

  const rawMethod = String(raw.method || '').trim();
  let note = sanitizeNote(raw.note || '');
  if (!note) {
    if (/payme/i.test(rawMethod)) note = 'PayMe 平數';
    else if (/fps|轉數快/i.test(rawMethod)) note = 'FPS 轉數快平數';
    else if (/現金|cash/i.test(rawMethod)) note = '現金平數';
    else note = '轉帳平數';
  }

  return { from, to, amount, date, method: rawMethod, note };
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
                { text: buildTransferPrompt() },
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
  throw lastErr || new Error('Gemini 識別過數截圖失敗');
}

async function callSingleOpenRouterModel(model, dataUrl, apiKey, signal) {
  const shortName = model.split('/').pop().replace(':free', '');
  const isMandatoryReasoning = /reasoning/i.test(model);
  const bodyObj = {
    model,
    temperature: 0.1,
    max_tokens: isMandatoryReasoning ? 2000 : 1024,
    reasoning: isMandatoryReasoning ? { effort: 'minimal', exclude: true } : { enabled: false },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: buildTransferPrompt() },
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
          max_tokens: 1024,
          thinking: { type: 'disabled' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'image_url', image_url: { url: dataUrl } },
                { type: 'text', text: buildTransferPrompt() },
              ],
            },
          ],
        }),
      });
      const text = await res.text();
      if (!res.ok) {
        lastErr = new Error(`Z.AI (${res.status}): ${text.slice(0, 140)}`);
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
  throw lastErr || new Error('Z.AI 識別過數截圖失敗');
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
      return res.status(400).json({ ok: false, message: '圖片格式不正確，請重新揀選過數截圖' });
    }
    const mimeType = m[1];
    const base64Data = m[2];

    const zaiKey = String(process.env.ZAI_API_KEY || '').trim();
    const geminiKey = String(process.env.GEMINI_API_KEY || '').trim();
    const openRouterKey = String(process.env.OPENROUTER_API_KEY || '').trim();

    if (!zaiKey && !geminiKey && !openRouterKey) {
      return res.status(400).json({
        ok: false,
        message: '未設定 AI API Key，請手動填寫金額。',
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
      throw lastErr || new Error('AI 識別過數截圖暫時繁忙，請過幾秒再試或手動輸入');
    }

    const normalized = normalizeParsedTransfer(result.parsed);
    return res.status(200).json({ ok: true, data: normalized, model: result.modelUsed });
  } catch (err) {
    return res.status(500).json({ ok: false, message: err.message || 'AI 識別過數截圖失敗' });
  }
}
