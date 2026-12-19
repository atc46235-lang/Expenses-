import ExcelJS from 'exceljs';
import {
  computeLedger,
  getMemberNick,
  requireAuth,
  round2,
  sanitizeItemNote,
  sanitizeNote,
  sanitizePaymentMethod,
  todayHK,
} from './_lib.js';
import {
  buildColoredColumnChartXml,
  buildHorizontalBarChartXml,
  buildPieChartXml,
  buildStackedColumnChartXml,
  injectChartsIntoXlsx,
} from './_excel-charts.js';

const SUPERMARKET_RE =
  /(\byata\b|一田|don\s*don\s*donki|\bdonki\b|驚安|wellcome|惠康|parknshop|百佳|\bm\s*&\s*s\b|marks\s*&\s*spencer|馬莎|best\s*mart\s*360|優品\s*360|\baeon\b|永旺|city'?super|market\s*place|jasons|\bfusion\b|\btaste\b|\b759\b|阿信屋|mannings|萬寧|watsons|屈臣氏|hktvmall|大生生活|佳宝|佳寶|sogo|崇光|街市|超市|supermarket|grocery|groceries|藥房|pharmacy|muji|無印|ikea|宜家|uny|apita|fresh|新鮮生活|3hreesixty)/i;

const UTILITY_MERCHANT_RE =
  /(港燈|香港電燈|hk\s*electric|hkelectric|hongkong\s*electric|中電|中華電力|\bclp\b|煤氣|中華煤氣|towngas|水務署|水費|電費|煤氣費|寬頻|hkbn|香港寬頻|netvigator|網上行|pccw|hkt|csl|smartone|3hk|管理費|物業管理|差餉|地租|utility|electricity|water\s*bill|gas\s*bill|broadband)/i;

const UTILITY_ITEM_RE =
  /(電費|基本電費|燃料調整費|特別電費補貼|用電|水費|排污費|煤氣費|寬頻費|管理費|差餉|basic\s*charge|fuel\s*clause|electricity\s*subsidy|tariff)/i;

const DINING_MERCHANT_RE =
  /(功德林|素食|齋|餐廳|茶餐廳|冰室|冰廳|酒樓|酒家|小廚|小館|私房菜|飯店|大排檔|茶居|點心|飲茶|拉麵|烏冬|麵家|麵館|車仔麵|雲吞麵|米線|譚仔|三哥|壽司|刺身|居酒屋|燒肉|烤肉|火鍋|打邊爐|放題|串燒|餃子|粥品|糖水|甜品|咖啡|茶室|西餐廳|扒房|海鮮坊|大家樂|大快活|美心|麥當勞|肯德基|薩莉亞|壽司郎|元氣|爭鮮|敏華|翠華|紅茶|太興|稻香|利苑|添好運|海底撈|牛角|溫野菜|一蘭|吉野家|食其家|sukiya|mos\s*burger|five\s*guys|shake\s*shack|pizza|burger|cafe|coffee|bistro|kitchen|restaurant|dining|diner|sushi|ramen|udon|izakaya|grill|noodle|dim\s*sum|vegetarian|vegan|eatery|bakery|foodpanda|keeta|deliveroo|uber\s*eats)/i;

const DINING_ITEM_RE = /(服務費|加一|茶位|茶芥|茶\/水|堂食|煲仔飯|二人餐|套餐|午市|晚市|下午茶餐)/i;

const TYPE_LABELS = {
  grocery: '🛒 買嘢超市',
  dining: '🍽️ 餐廳食飯',
  utility: '⚡ 水電煤單',
};

const CAT_DEFS = [
  { key: 'dining', label: '🍽️ 餐廳・出街食飯', short: '餐廳食飯', color: '#FF8A5B' },
  { key: 'utility', label: '⚡ 水電煤・屋企賬單', short: '水電煤單', color: '#4EA8DE' },
  { key: 'fruit', label: '🍎 生果', short: '生果', color: '#FF7CA3' },
  { key: 'veg', label: '🥬 蔬菜・菇・根莖', short: '蔬菜', color: '#55B889' },
  { key: 'meat', label: '🥩 肉類・海鮮・蛋', short: '肉蛋', color: '#E07A5F' },
  { key: 'drink', label: '🥛 飲品・奶類・零食', short: '飲品零食', color: '#F6BD60' },
  { key: 'other', label: '🧴 日用品・其他', short: '其他', color: '#9D91A6' },
];

const CAT_LABEL_MAP = Object.fromEntries(CAT_DEFS.map((c) => [c.key, c.label]));

function stripSystemTags(note) {
  return String(note || '')
    .replace(/^\s*\[(餐廳用餐|水電煤賬單)\]\s*/gi, '')
    .trim();
}

function isUtilityReceipt(r) {
  if (!r) return false;
  if (/\[水電煤賬單\]/i.test(String(r.note || ''))) return true;
  if (UTILITY_MERCHANT_RE.test(String(r.merchant || ''))) return true;
  const items = Array.isArray(r.items) ? r.items : [];
  return items.some((it) => UTILITY_ITEM_RE.test(`${it.name || ''} ${it.note || ''}`));
}

function isDiningReceipt(r) {
  if (!r || isUtilityReceipt(r)) return false;
  const note = String(r.note || '');
  if (/\[餐廳用餐\]/i.test(note)) return true;
  const merchant = String(r.merchant || '');
  if (SUPERMARKET_RE.test(merchant)) return false;
  if (DINING_MERCHANT_RE.test(merchant)) return true;
  if (/(檯號|入座|茶位|茶芥|加一|堂食|外賣|餐廳)/i.test(note)) return true;
  const items = Array.isArray(r.items) ? r.items : [];
  return items.some((it) => DINING_ITEM_RE.test(`${it.name || ''} ${it.note || ''}`));
}

function getReceiptType(r) {
  if (isUtilityReceipt(r)) return 'utility';
  if (isDiningReceipt(r)) return 'dining';
  return 'grocery';
}

function classifyItem(name, note) {
  const s = `${name || ''} ${note || ''}`.toLowerCase();
  if (
    /(豆乳|豆漿|牛奶|鮮奶|燕麥奶|乳酪|芝士|牛油|奶茶|綠茶|紅茶|茶包|咖啡|果汁|汽水|可樂|梳打|礦泉水|飲品|軟糖|糖果|朱古力|巧克力|餅乾|薯片|麵包|方包|蛋糕|雪糕|雪條|布丁|零食|堅果|杏仁|合桃|gums|candy|chocolate|biscuit|cookie|snack|milk|soy|yogurt|cheese|butter|coffee|tea|juice|soda|water|bread|cake|ice cream)/.test(
      s
    )
  ) {
    return 'drink';
  }
  if (
    /(蜜柑|柑|橘|橙|蘋果|梨|駁梨|桃|水蜜桃|油桃|提子|葡萄|士多啤梨|草莓|藍莓|紅莓|黑莓|桑椹|莓|香蕉|蕉|西瓜|哈密瓜|密瓜|蜜瓜|木瓜|芒果|奇異果|檸檬|青檸|西柚|柚|火龍果|榴槤|車厘子|櫻桃|牛油果|番石榴|石榴|無花果|柿|荔枝|龍眼|菠蘿|鳳梨|楊桃|生果|水果|easy peeler|tangerine|clementine|mandarin|orange|apple|jazz|pear|peach|nectarine|grape|berry|strawberry|blueberry|banana|mango|kiwi|melon|watermelon|lemon|lime|grapefruit|pomelo|cherry|avocado|pineapple|plum|fruit)/.test(
      s
    )
  ) {
    return 'fruit';
  }
  if (
    /(菜|小松菜|生菜|白菜|菜心|芥蘭|菠菜|通菜|莧菜|西洋菜|西蘭花|椰菜|椰菜花|羽衣甘藍|秋葵|苦瓜|青瓜|黃瓜|冬瓜|節瓜|南瓜|絲瓜|勝瓜|蕃茄|番茄|車厘茄|茄子|矮瓜|青椒|紅椒|彩椒|甜椒|辣椒|油雞菌|菇|杏鮑菇|雪白菇|鴻喜菇|金針菇|冬菇|香菇|秀珍菇|雞髀菇|猴頭菇|木耳|番薯|蕃薯|地瓜|薯仔|馬鈴薯|淮山|山藥|長芋|芋頭|蘿蔔|紅蘿蔔|甘筍|白蘿蔔|蓮藕|蒜|薑|蔥|洋蔥|乾蔥|芫荽|西芹|芹菜|粟米|玉米|豆角|四季豆|荷蘭豆|蜜糖豆|毛豆|芽菜|豆腐|豆卜|腐竹|枝竹|筍|蘆筍|komatsuna|goya|nagaimo|garlic|ginger|onion|okra|mushroom|sweet potato|potato|tomato|spinach|broccoli|cauliflower|lettuce|cabbage|carrot|cucumber|eggplant|pepper|asparagus|corn|tofu|radish|daikon|yam|veg)/.test(
      s
    )
  ) {
    return 'veg';
  }
  if (
    /(豬|牛|雞|鴨|鵝|羊|魚|三文魚|吞拿魚|鱈魚|蝦|蟹|帶子|元貝|蜆|青口|魷魚|墨魚|八爪魚|海鮮|肉|豬扒|牛扒|雞扒|雞翼|雞胸|肉丸|魚蛋|香腸|腸仔|火腿|煙肉|午餐肉|蛋|雞蛋|皮蛋|鹹蛋|pork|beef|chicken|duck|lamb|fish|salmon|tuna|shrimp|prawn|crab|scallop|squid|seafood|meat|steak|sausage|ham|bacon|egg)/.test(
      s
    )
  ) {
    return 'meat';
  }
  return 'other';
}

function normalizeMerchantBrand(raw) {
  const s = String(raw || '').trim();
  if (!s) return '未命名商戶';
  const base = s
    .replace(/\s*[\(（][^)）]*[\)）]\s*/g, ' ')
    .replace(/\s*[-–—@]\s*[^-–—@]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  const lc = base.toLowerCase();
  const brandRules = [
    [/\bm\s*&\s*s\b|marks\s*&\s*spencer|馬莎/, 'M&S Marks & Spencer'],
    [/\byata\b|一田/, 'YATA 一田'],
    [/don\s*don\s*donki|\bdonki\b|驚安/, 'DON DON DONKI'],
    [/best\s*mart\s*360|優品\s*360/, '優品360°'],
    [/wellcome|惠康/, '惠康 Wellcome'],
    [/market\s*place|jasons/, 'Market Place'],
    [/parknshop|百佳/, '百佳 PARKnSHOP'],
    [/\bfusion\b/, 'FUSION'],
    [/\btaste\b/, 'TASTE'],
    [/\baeon\b|永旺/, 'AEON'],
    [/city'?super/, "city'super"],
    [/\bsogo\b|崇光/, 'SOGO 崇光'],
    [/\b759\b|阿信屋/, '759 阿信屋'],
    [/mannings|萬寧/, '萬寧 Mannings'],
    [/watsons|屈臣氏/, '屈臣氏 Watsons'],
    [/hktvmall/, 'HKTVmall'],
    [/大生生活|ds\s*groceries/, '大生生活超市'],
    [/佳宝|佳寶|kai\s*bo/, '佳寶食品'],
    [/7-?eleven|7-?11/, '7-Eleven'],
    [/circle\s*k|ok\s*便利/, 'OK 便利店'],
    [/\bmuji\b|無印良品/, 'MUJI 無印良品'],
    [/\bikea\b|宜家/, 'IKEA 宜家家居'],
    [/\buny\b|\bapita\b/, 'UNY / APITA'],
    [/\bfresh\b|新鮮生活/, 'FRESH 新鮮生活'],
    [/\b3hreesixty\b/, '3hreesixty'],
    [/功德林/, '功德林 上海素食'],
    [/譚仔三哥|三哥/, '譚仔三哥'],
    [/譚仔/, '譚仔雲南米線'],
    [/大家樂/, '大家樂'],
    [/大快活/, '大快活'],
    [/壽司郎|sushiro/, '壽司郎'],
    [/元氣壽司|genki/, '元氣壽司'],
    [/薩莉亞|saizeriya/, '薩莉亞'],
    [/敏華冰廳/, '敏華冰廳'],
    [/翠華/, '翠華餐廳'],
    [/太興/, '太興'],
    [/starbucks|星巴克/, 'Starbucks'],
    [/pacific\s*coffee/, 'Pacific Coffee'],
    [/港燈|香港電燈|hk\s*electric|hkelectric|hongkong\s*electric/, '港燈 HK Electric'],
    [/中電|中華電力|\bclp\b/, '中電 CLP'],
    [/煤氣|towngas/, '中華煤氣 Towngas'],
    [/水務署|水費/, '水務署'],
    [/hkbn|香港寬頻/, '香港寬頻 HKBN'],
    [/netvigator|網上行|pccw/, '網上行 Netvigator'],
    [/管理費|物業管理/, '屋苑管理費'],
  ];
  for (const [re, canonical] of brandRules) {
    if (re.test(lc)) return canonical;
  }
  return base || s;
}

function getMondayKey(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return dateStr || '未知';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  const day = dt.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${mm}-${dd}`;
}

const CURRENCY_FMT = '"HK$"#,##0.00;-"HK$"#,##0.00;"HK$"0.00';
const PCT_FMT = '0.0%';
const FONT_NAME = 'Microsoft JhengHei';

const THIN_BORDER = {
  top: { style: 'thin', color: { argb: 'FFEEDCE3' } },
  left: { style: 'thin', color: { argb: 'FFEEDCE3' } },
  bottom: { style: 'thin', color: { argb: 'FFEEDCE3' } },
  right: { style: 'thin', color: { argb: 'FFEEDCE3' } },
};

function styleHeaderRow(row, bgArgb = 'FFEE6B94') {
  row.height = 24;
  row.eachCell((cell) => {
    cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function styleDataRow(row, idx, colAligns = {}) {
  row.height = 21;
  const bg = idx % 2 === 1 ? 'FFFFF9FB' : 'FFFFFFFF';
  row.eachCell({ includeEmpty: true }, (cell, colNum) => {
    cell.font = { name: FONT_NAME, size: 10.5, color: { argb: 'FF2F282C' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } };
    cell.border = THIN_BORDER;
    cell.alignment = {
      vertical: 'middle',
      horizontal: colAligns[colNum] || 'left',
      wrapText: true,
    };
  });
}

function styleTotalRow(row, colAligns = {}) {
  row.height = 24;
  row.eachCell({ includeEmpty: true }, (cell, colNum) => {
    cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF3A3438' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDECF2' } };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FFEE6B94' } },
      bottom: { style: 'double', color: { argb: 'FFEE6B94' } },
      left: THIN_BORDER.left,
      right: THIN_BORDER.right,
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: colAligns[colNum] || 'left',
    };
  });
}

export async function buildWorkbookBuffer(ledger) {
  const wb = new ExcelJS.Workbook();
  wb.creator = '黑屁豬 & 粉紅齋豬 屋企記帳本';
  wb.created = new Date();

  const { summary, meta, receipts, transfers } = ledger;

  // Compute type, category, merchant, and date/week trend breakdowns
  const typeTotals = {
    grocery: { count: 0, total: 0 },
    dining: { count: 0, total: 0 },
    utility: { count: 0, total: 0 },
  };
  const catTotals = Object.fromEntries(CAT_DEFS.map((c) => [c.key, { count: 0, total: 0 }]));
  const merchMap = new Map();
  const payerCount = { Anson: 0, Samantha: 0 };
  const dateSet = new Set();
  const flatExportItems = [];
  const trendRawEntries = [];

  for (const r of receipts) {
    const rtype = getReceiptType(r);
    typeTotals[rtype].count += 1;
    typeTotals[rtype].total = round2(typeTotals[rtype].total + r.total);
    if (r.payer === 'Anson' || r.payer === 'Samantha') payerCount[r.payer] += 1;
    if (r.date) dateSet.add(r.date);

    const brand = normalizeMerchantBrand(r.merchant);
    if (!merchMap.has(brand)) merchMap.set(brand, { name: brand, count: 0, total: 0, rtype });
    const mb = merchMap.get(brand);
    mb.count += 1;
    mb.total = round2(mb.total + r.total);

    if (Array.isArray(r.items) && r.items.length > 0) {
      for (const it of r.items) {
        const catKey = rtype === 'dining' ? 'dining' : rtype === 'utility' ? 'utility' : classifyItem(it.name, it.note);
        catTotals[catKey].count += 1;
        catTotals[catKey].total = round2(catTotals[catKey].total + it.finalPrice);
        trendRawEntries.push({ date: r.date, catKey, amount: round2(it.finalPrice) });
        flatExportItems.push({
          receiptId: r.id,
          date: r.date,
          typeLabel: TYPE_LABELS[rtype],
          merchant: r.merchant,
          payer: getMemberNick(r.payer),
          name: it.name,
          catLabel: CAT_LABEL_MAP[catKey] || '🧴 日用品・其他',
          qty: Number(it.qty) || 1,
          originalPrice: round2(it.originalPrice),
          discount: round2(it.discount),
          finalPrice: round2(it.finalPrice),
          half: round2(it.finalPrice / 2),
          note: sanitizeItemNote(it.note),
        });
      }
    } else {
      const catKey = rtype === 'dining' ? 'dining' : rtype === 'utility' ? 'utility' : classifyItem(r.summary || r.merchant, r.note);
      catTotals[catKey].count += 1;
      catTotals[catKey].total = round2(catTotals[catKey].total + r.total);
      trendRawEntries.push({ date: r.date, catKey, amount: round2(r.total) });
      flatExportItems.push({
        receiptId: r.id,
        date: r.date,
        typeLabel: TYPE_LABELS[rtype],
        merchant: r.merchant,
        payer: getMemberNick(r.payer),
        name: r.summary || r.merchant,
        catLabel: CAT_LABEL_MAP[catKey] || '🧴 日用品・其他',
        qty: 1,
        originalPrice: round2(r.total),
        discount: 0,
        finalPrice: round2(r.total),
        half: round2(r.total / 2),
        note: stripSystemTags(sanitizeNote(r.note)),
      });
    }
  }

  // Span days / weeks for weekly & daily averages
  const sortedDates = Array.from(dateSet).sort();
  let spanDays = 1;
  let rangeText = '暫無紀錄';
  if (sortedDates.length > 0) {
    const d0 = new Date(`${sortedDates[0]}T00:00:00Z`);
    const d1 = new Date(`${sortedDates[sortedDates.length - 1]}T00:00:00Z`);
    spanDays = Math.max(1, Math.round((d1 - d0) / 86400000) + 1);
    const weeksApprox = (spanDays / 7).toFixed(1);
    rangeText = `${sortedDates[0]} 至 ${sortedDates[sortedDates.length - 1]}（共 ${spanDays} 日 · 約 ${weeksApprox} 週）`;
  }
  const spanWeeks = Math.max(1 / 7, spanDays / 7);

  // ==================== SHEET 1: 結算總覽 ====================
  const wsSum = wb.addWorksheet('結算總覽', {
    views: [{ showGridLines: true }],
  });
  wsSum.columns = [
    { width: 24 },
    { width: 18 },
    { width: 18 },
    { width: 16 },
    { width: 16 },
    { width: 24 },
  ];

  wsSum.mergeCells('A1:F1');
  const titleCell = wsSum.getCell('A1');
  titleCell.value = '🐷 黑屁豬 & 粉紅齋豬 屋企共用記帳本 — 總覽報表';
  titleCell.font = { name: FONT_NAME, size: 15, bold: true, color: { argb: 'FF3A3438' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDECF2' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSum.getRow(1).height = 32;

  wsSum.mergeCells('A2:F2');
  const subCell = wsSum.getCell('A2');
  subCell.value = `匯出時間：${meta.syncedAt} ｜ 分帳規則：50 / 50 平分 ｜ 貨幣：港幣 (HK$) ｜ 私隱保護：已自動過濾敏感資料`;
  subCell.font = { name: FONT_NAME, size: 10, color: { argb: 'FF7A6870' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  wsSum.getRow(2).height = 20;

  wsSum.addRow([]);
  const settleHeader = wsSum.addRow(['最新 50/50 結算狀態', summary.settlementText, '', '', '', '']);
  wsSum.mergeCells(`B${settleHeader.number}:F${settleHeader.number}`);
  settleHeader.height = 28;
  settleHeader.getCell(1).font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  settleHeader.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF3A3438' } };
  settleHeader.getCell(1).alignment = { vertical: 'middle', horizontal: 'center' };
  const isSettled = summary.settlementStatus === 'settled';
  settleHeader.getCell(2).font = {
    name: FONT_NAME,
    size: 12.5,
    bold: true,
    color: { argb: isSettled ? 'FF1D7A4F' : 'FFC92A63' },
  };
  settleHeader.getCell(2).fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: isSettled ? 'FFEAF9F1' : 'FFFFF0F5' },
  };
  settleHeader.getCell(2).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  for (let c = 1; c <= 6; c++) settleHeader.getCell(c).border = THIN_BORDER;

  const kpiRow = wsSum.addRow([
    '總消費金額',
    summary.totalSpent,
    '每人應付 (50%)',
    summary.halfEach,
    '單據數 / 明細數',
    `${summary.totalReceipts} 張單 / ${flatExportItems.length} 項`,
  ]);
  kpiRow.height = 24;
  kpiRow.eachCell((cell, colNum) => {
    const isLabel = colNum % 2 === 1;
    cell.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: isLabel ? 'FF7A6870' : 'FF2F282C' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: isLabel ? 'FFFFF6F9' : 'FFFFFFFF' } };
    cell.border = THIN_BORDER;
    cell.alignment = { vertical: 'middle', horizontal: isLabel ? 'center' : colNum === 6 ? 'center' : 'right' };
  });
  kpiRow.getCell(2).numFmt = CURRENCY_FMT;
  kpiRow.getCell(4).numFmt = CURRENCY_FMT;

  if (meta.pendingCount > 0) {
    const pendRow = wsSum.addRow([
      '⏳ 待確認平數轉帳',
      `目前有 ${meta.pendingCount} 筆待收款方確認嘅轉帳（未計入上面結算餘額，詳見「平數轉帳」分頁）`,
    ]);
    wsSum.mergeCells(`B${pendRow.number}:F${pendRow.number}`);
    pendRow.height = 22;
    pendRow.getCell(1).font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FFB45309' } };
    pendRow.getCell(2).font = { name: FONT_NAME, size: 10.5, color: { argb: 'FF92400E' } };
    for (let c = 1; c <= 6; c++) {
      pendRow.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
      pendRow.getCell(c).border = THIN_BORDER;
    }
  }

  wsSum.addRow([]);
  const sec1 = wsSum.addRow(['一、成員墊支及 50/50 結算明細']);
  wsSum.mergeCells(`A${sec1.number}:F${sec1.number}`);
  sec1.getCell(1).font = { name: FONT_NAME, size: 12, bold: true, color: { argb: 'FF3A3438' } };
  sec1.height = 24;

  const memHeader = wsSum.addRow(['成員', '已墊支總額', '每人應付 (50%)', '已轉出平數', '已收到平數', '淨結餘 (+應收 / -應付)']);
  styleHeaderRow(memHeader, 'FF3A3438');

  const memStartRow = memHeader.number + 1;
  [
    ['黑屁豬 Anson', summary.members.Anson],
    ['粉紅齋豬 Samantha', summary.members.Samantha],
  ].forEach(([label, m], i) => {
    const row = wsSum.addRow([label, m.paid, m.share, m.transferredOut, m.transferredIn, m.net]);
    styleDataRow(row, i, { 1: 'left', 2: 'right', 3: 'right', 4: 'right', 5: 'right', 6: 'right' });
    for (let c = 2; c <= 6; c++) row.getCell(c).numFmt = CURRENCY_FMT;
    if (m.net > 0) row.getCell(6).font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FF1D7A4F' } };
    if (m.net < 0) row.getCell(6).font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FFC92A63' } };
  });
  const memEndRow = memStartRow + 1;
  const memTotalRow = wsSum.addRow([
    '合計',
    { formula: `SUM(B${memStartRow}:B${memEndRow})` },
    { formula: `SUM(C${memStartRow}:C${memEndRow})` },
    { formula: `SUM(D${memStartRow}:D${memEndRow})` },
    { formula: `SUM(E${memStartRow}:E${memEndRow})` },
    { formula: `SUM(F${memStartRow}:F${memEndRow})` },
  ]);
  styleTotalRow(memTotalRow, { 1: 'left', 2: 'right', 3: 'right', 4: 'right', 5: 'right', 6: 'right' });
  for (let c = 2; c <= 6; c++) memTotalRow.getCell(c).numFmt = CURRENCY_FMT;

  wsSum.addRow([]);
  const sec2 = wsSum.addRow(['二、按消費類型統計']);
  wsSum.mergeCells(`A${sec2.number}:E${sec2.number}`);
  sec2.getCell(1).font = { name: FONT_NAME, size: 12, bold: true, color: { argb: 'FF3A3438' } };
  sec2.height = 24;

  const typeHeader = wsSum.addRow(['消費類型', '單據數', '總金額', '每人一半 (50%)', '佔總開支']);
  styleHeaderRow(typeHeader, 'FFEE6B94');

  const typeStartRow = typeHeader.number + 1;
  ['grocery', 'dining', 'utility'].forEach((k, i) => {
    const t = typeTotals[k];
    const pct = summary.totalSpent > 0 ? t.total / summary.totalSpent : 0;
    const row = wsSum.addRow([TYPE_LABELS[k], t.count, t.total, round2(t.total / 2), pct]);
    styleDataRow(row, i, { 1: 'left', 2: 'center', 3: 'right', 4: 'right', 5: 'right' });
    row.getCell(3).numFmt = CURRENCY_FMT;
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(5).numFmt = PCT_FMT;
  });
  const typeEndRow = typeStartRow + 2;
  const typeTotalRow = wsSum.addRow([
    '合計',
    { formula: `SUM(B${typeStartRow}:B${typeEndRow})` },
    { formula: `SUM(C${typeStartRow}:C${typeEndRow})` },
    { formula: `SUM(D${typeStartRow}:D${typeEndRow})` },
    summary.totalSpent > 0 ? 1 : 0,
  ]);
  styleTotalRow(typeTotalRow, { 1: 'left', 2: 'center', 3: 'right', 4: 'right', 5: 'right' });
  typeTotalRow.getCell(3).numFmt = CURRENCY_FMT;
  typeTotalRow.getCell(4).numFmt = CURRENCY_FMT;
  typeTotalRow.getCell(5).numFmt = PCT_FMT;

  wsSum.addRow([]);
  const sec3 = wsSum.addRow(['三、按貨品／細項分類統計（詳見「圖表分析報表」分頁睇圖表！）']);
  wsSum.mergeCells(`A${sec3.number}:F${sec3.number}`);
  sec3.getCell(1).font = { name: FONT_NAME, size: 12, bold: true, color: { argb: 'FF3A3438' } };
  sec3.height = 24;

  const catHeader = wsSum.addRow(['細項分類', '項數', '總金額', '每人一半 (50%)', '佔總開支']);
  styleHeaderRow(catHeader, 'FF55B889');

  const catStartRow = catHeader.number + 1;
  CAT_DEFS.forEach((c, i) => {
    const stat = catTotals[c.key];
    const pct = summary.totalSpent > 0 ? stat.total / summary.totalSpent : 0;
    const row = wsSum.addRow([c.label, stat.count, stat.total, round2(stat.total / 2), pct]);
    styleDataRow(row, i, { 1: 'left', 2: 'center', 3: 'right', 4: 'right', 5: 'right' });
    row.getCell(3).numFmt = CURRENCY_FMT;
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(5).numFmt = PCT_FMT;
  });
  const catEndRow = catStartRow + CAT_DEFS.length - 1;
  const catTotalRow = wsSum.addRow([
    '合計',
    { formula: `SUM(B${catStartRow}:B${catEndRow})` },
    { formula: `SUM(C${catStartRow}:C${catEndRow})` },
    { formula: `SUM(D${catStartRow}:D${catEndRow})` },
    summary.totalSpent > 0 ? 1 : 0,
  ]);
  styleTotalRow(catTotalRow, { 1: 'left', 2: 'center', 3: 'right', 4: 'right', 5: 'right' });
  catTotalRow.getCell(3).numFmt = CURRENCY_FMT;
  catTotalRow.getCell(4).numFmt = CURRENCY_FMT;
  catTotalRow.getCell(5).numFmt = PCT_FMT;

  // ==================== SHEET 2: 圖表分析報表 ====================
  const ANALYTICS_SHEET_NAME = '圖表分析報表';
  const wsAna = wb.addWorksheet(ANALYTICS_SHEET_NAME, {
    views: [{ showGridLines: true }],
  });
  wsAna.columns = [
    { width: 22 }, // A
    { width: 14 }, // B
    { width: 14 }, // C
    { width: 14 }, // D
    { width: 14 }, // E
    { width: 14 }, // F
    { width: 3 },  // G (visual gutter between tables & charts)
    { width: 12 }, // H..P chart area
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
  ];

  wsAna.mergeCells('A1:P1');
  const anaTitle = wsAna.getCell('A1');
  anaTitle.value = '📈 黑屁豬 & 粉紅齋豬 — 消費圖表分析報表（即時互動圖表）';
  anaTitle.font = { name: FONT_NAME, size: 15, bold: true, color: { argb: 'FF3A3438' } };
  anaTitle.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDECF2' } };
  anaTitle.alignment = { vertical: 'middle', horizontal: 'center' };
  wsAna.getRow(1).height = 32;

  wsAna.mergeCells('A2:P2');
  const anaSub = wsAna.getCell('A2');
  anaSub.value = `統計期間：${rangeText} ｜ 總開支：HK$${summary.totalSpent.toFixed(2)}（每人 HK$${summary.halfEach.toFixed(2)}）｜ 右側附 4 張自動同步 Excel 圖表`;
  anaSub.font = { name: FONT_NAME, size: 10, color: { argb: 'FF7A6870' } };
  anaSub.alignment = { vertical: 'middle', horizontal: 'center' };
  wsAna.getRow(2).height = 20;

  wsAna.addRow([]);

  // Block 1: 核心消費速覽 (菜+生果 / 餐廳 / 水電煤)
  const aSec0 = wsAna.addRow(['一、核心開支速覽（菜＋生果／餐廳／水電煤）']);
  wsAna.mergeCells(`A${aSec0.number}:F${aSec0.number}`);
  aSec0.getCell(1).font = { name: FONT_NAME, size: 11.5, bold: true, color: { argb: 'FF3A3438' } };
  aSec0.height = 24;

  const focusHead = wsAna.addRow(['重點項目', '總金額', '每人一半', '佔總開支', '平均每週', '每人每日 / 餐均']);
  styleHeaderRow(focusHead, 'FF55B889');

  const fruitTot = catTotals.fruit.total;
  const vegTot = catTotals.veg.total;
  const produceTot = round2(fruitTot + vegTot);
  const diningTot = typeTotals.dining.total;
  const diningCnt = typeTotals.dining.count;
  const utilityTot = typeTotals.utility.total;
  const utilityCnt = typeTotals.utility.count;

  const focusRows = [
    [
      '🥗 屋企菜＋生果合計',
      produceTot,
      round2(produceTot / 2),
      summary.totalSpent > 0 ? produceTot / summary.totalSpent : 0,
      round2(produceTot / spanWeeks),
      `每人日均 HK$${(produceTot / 2 / spanDays).toFixed(2)}`,
    ],
    [
      '  └ 🍎 生果',
      fruitTot,
      round2(fruitTot / 2),
      summary.totalSpent > 0 ? fruitTot / summary.totalSpent : 0,
      round2(fruitTot / spanWeeks),
      `共 ${catTotals.fruit.count} 項`,
    ],
    [
      '  └ 🥬 蔬菜・菇・根莖',
      vegTot,
      round2(vegTot / 2),
      summary.totalSpent > 0 ? vegTot / summary.totalSpent : 0,
      round2(vegTot / spanWeeks),
      `共 ${catTotals.veg.count} 項`,
    ],
    [
      '🍽️ 餐廳・出街食飯',
      diningTot,
      round2(diningTot / 2),
      summary.totalSpent > 0 ? diningTot / summary.totalSpent : 0,
      round2(diningTot / spanWeeks),
      diningCnt > 0 ? `均餐 HK$${(diningTot / diningCnt).toFixed(2)} (${diningCnt}餐)` : '暫無紀錄',
    ],
    [
      '⚡ 水電煤・屋企賬單',
      utilityTot,
      round2(utilityTot / 2),
      summary.totalSpent > 0 ? utilityTot / summary.totalSpent : 0,
      round2(utilityTot / spanWeeks),
      `共 ${utilityCnt} 張賬單`,
    ],
  ];

  focusRows.forEach((vals, i) => {
    const row = wsAna.addRow(vals);
    styleDataRow(row, i, { 1: 'left', 2: 'right', 3: 'right', 4: 'right', 5: 'right', 6: 'center' });
    if (i === 0) {
      row.getCell(1).font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FF1D7A4F' } };
      row.getCell(2).font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FF1D7A4F' } };
    }
    row.getCell(2).numFmt = CURRENCY_FMT;
    row.getCell(3).numFmt = CURRENCY_FMT;
    row.getCell(4).numFmt = PCT_FMT;
    row.getCell(5).numFmt = CURRENCY_FMT;
  });

  // Block 2: 消費分類佔比表 (Source for Chart 1: Pie Chart)
  wsAna.addRow([]);
  const aSec1 = wsAna.addRow(['二、消費分類佔比（對應右方 🍩 圓餅圖）']);
  wsAna.mergeCells(`A${aSec1.number}:F${aSec1.number}`);
  aSec1.getCell(1).font = { name: FONT_NAME, size: 11.5, bold: true, color: { argb: 'FF3A3438' } };
  aSec1.height = 24;

  const pieHead = wsAna.addRow(['分類名稱', '項數', '總金額 (HK$)', '每人一半', '佔總開支', '平均每項']);
  styleHeaderRow(pieHead, 'FFEE6B94');

  let pieCats = CAT_DEFS.map((c) => ({
    ...c,
    count: catTotals[c.key].count,
    total: catTotals[c.key].total,
  }))
    .filter((c) => c.total > 0)
    .sort((a, b) => b.total - a.total);
  if (pieCats.length === 0) {
    pieCats = [{ key: 'other', short: '暫無消費', label: '暫無消費', color: '#9D91A6', count: 0, total: 0 }];
  }

  const pieStartRow = pieHead.number + 1;
  pieCats.forEach((c, i) => {
    const pct = summary.totalSpent > 0 ? c.total / summary.totalSpent : 0;
    const avg = c.count > 0 ? round2(c.total / c.count) : 0;
    const row = wsAna.addRow([c.short, c.count, c.total, round2(c.total / 2), pct, avg]);
    styleDataRow(row, i, { 1: 'left', 2: 'center', 3: 'right', 4: 'right', 5: 'right', 6: 'right' });
    row.getCell(3).numFmt = CURRENCY_FMT;
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(5).numFmt = PCT_FMT;
    row.getCell(6).numFmt = CURRENCY_FMT;
  });
  const pieEndRow = pieStartRow + pieCats.length - 1;
  const pieTotRow = wsAna.addRow([
    '合計',
    { formula: `SUM(B${pieStartRow}:B${pieEndRow})` },
    { formula: `SUM(C${pieStartRow}:C${pieEndRow})` },
    { formula: `SUM(D${pieStartRow}:D${pieEndRow})` },
    summary.totalSpent > 0 ? 1 : 0,
    '',
  ]);
  styleTotalRow(pieTotRow, { 1: 'left', 2: 'center', 3: 'right', 4: 'right', 5: 'right', 6: 'right' });
  pieTotRow.getCell(3).numFmt = CURRENCY_FMT;
  pieTotRow.getCell(4).numFmt = CURRENCY_FMT;
  pieTotRow.getCell(5).numFmt = PCT_FMT;

  // Block 3: 消費趨勢表 (Source for Chart 2: Stacked Column Chart)
  wsAna.addRow([]);
  const useWeeklyTrend = sortedDates.length > 14;
  const trendTitleLabel = useWeeklyTrend ? '三、按週消費趨勢（對應右方 📊 堆疊柱狀圖）' : '三、按日消費趨勢（對應右方 📊 堆疊柱狀圖）';
  const aSec2 = wsAna.addRow([trendTitleLabel]);
  wsAna.mergeCells(`A${aSec2.number}:F${aSec2.number}`);
  aSec2.getCell(1).font = { name: FONT_NAME, size: 11.5, bold: true, color: { argb: 'FF3A3438' } };
  aSec2.height = 24;

  const trendHead = wsAna.addRow([useWeeklyTrend ? '週起始日' : '日期', '🍽️ 餐廳', '⚡ 水電煤', '🍎 生果', '🥬 蔬菜', '🧴 其他']);
  styleHeaderRow(trendHead, 'FF3A3438');

  const bucketMap = new Map();
  for (const e of trendRawEntries) {
    const key = useWeeklyTrend ? getMondayKey(e.date) : e.date || '未知';
    if (!bucketMap.has(key)) bucketMap.set(key, { key, dining: 0, utility: 0, fruit: 0, veg: 0, other: 0 });
    const b = bucketMap.get(key);
    if (e.catKey === 'dining') b.dining = round2(b.dining + e.amount);
    else if (e.catKey === 'utility') b.utility = round2(b.utility + e.amount);
    else if (e.catKey === 'fruit') b.fruit = round2(b.fruit + e.amount);
    else if (e.catKey === 'veg') b.veg = round2(b.veg + e.amount);
    else b.other = round2(b.other + e.amount);
  }
  let trendBuckets = Array.from(bucketMap.values()).sort((a, b) => a.key.localeCompare(b.key));
  if (trendBuckets.length === 0) {
    trendBuckets = [{ key: todayHK(), dining: 0, utility: 0, fruit: 0, veg: 0, other: 0 }];
  }

  const trendStartRow = trendHead.number + 1;
  trendBuckets.forEach((b, i) => {
    const label = useWeeklyTrend ? `${b.key.slice(5)} 週` : b.key.slice(5);
    const row = wsAna.addRow([label, b.dining, b.utility, b.fruit, b.veg, b.other]);
    styleDataRow(row, i, { 1: 'center', 2: 'right', 3: 'right', 4: 'right', 5: 'right', 6: 'right' });
    for (let c = 2; c <= 6; c++) row.getCell(c).numFmt = CURRENCY_FMT;
  });
  const trendEndRow = trendStartRow + trendBuckets.length - 1;
  const trendTotRow = wsAna.addRow([
    '合計',
    { formula: `SUM(B${trendStartRow}:B${trendEndRow})` },
    { formula: `SUM(C${trendStartRow}:C${trendEndRow})` },
    { formula: `SUM(D${trendStartRow}:D${trendEndRow})` },
    { formula: `SUM(E${trendStartRow}:E${trendEndRow})` },
    { formula: `SUM(F${trendStartRow}:F${trendEndRow})` },
  ]);
  styleTotalRow(trendTotRow, { 1: 'center', 2: 'right', 3: 'right', 4: 'right', 5: 'right', 6: 'right' });
  for (let c = 2; c <= 6; c++) trendTotRow.getCell(c).numFmt = CURRENCY_FMT;

  // Block 4: 常去商戶／餐廳排行 (Source for Chart 3: Horizontal Bar Chart)
  wsAna.addRow([]);
  const aSec3 = wsAna.addRow(['四、常去商戶／餐廳排行（已合併各區分店 · 對應右方 🏪 橫條圖）']);
  wsAna.mergeCells(`A${aSec3.number}:F${aSec3.number}`);
  aSec3.getCell(1).font = { name: FONT_NAME, size: 11.5, bold: true, color: { argb: 'FF3A3438' } };
  aSec3.height = 24;

  const merchHead = wsAna.addRow(['商戶 / 餐廳品牌', '主要類型', '次數', '總金額 (HK$)', '佔總開支', '平均每次']);
  styleHeaderRow(merchHead, 'FFEE6B94');

  let topMerchants = Array.from(merchMap.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 10);
  if (topMerchants.length === 0) {
    topMerchants = [{ name: '暫無紀錄', rtype: 'grocery', count: 0, total: 0 }];
  }

  const merchStartRow = merchHead.number + 1;
  topMerchants.forEach((m, i) => {
    const pct = summary.totalSpent > 0 ? m.total / summary.totalSpent : 0;
    const avg = m.count > 0 ? round2(m.total / m.count) : 0;
    const row = wsAna.addRow([m.name, TYPE_LABELS[m.rtype] || '🛒 買嘢超市', m.count, m.total, pct, avg]);
    styleDataRow(row, i, { 1: 'left', 2: 'center', 3: 'center', 4: 'right', 5: 'right', 6: 'right' });
    row.getCell(4).numFmt = CURRENCY_FMT;
    row.getCell(5).numFmt = PCT_FMT;
    row.getCell(6).numFmt = CURRENCY_FMT;
  });
  const merchEndRow = merchStartRow + topMerchants.length - 1;
  const merchTotRow = wsAna.addRow([
    `Top ${topMerchants.length} 合計`,
    '',
    { formula: `SUM(C${merchStartRow}:C${merchEndRow})` },
    { formula: `SUM(D${merchStartRow}:D${merchEndRow})` },
    { formula: `SUM(E${merchStartRow}:E${merchEndRow})` },
    '',
  ]);
  styleTotalRow(merchTotRow, { 1: 'left', 2: 'center', 3: 'center', 4: 'right', 5: 'right', 6: 'right' });
  merchTotRow.getCell(4).numFmt = CURRENCY_FMT;
  merchTotRow.getCell(5).numFmt = PCT_FMT;

  // Block 5: 成員墊支對比 (Source for Chart 4: Piggy Member Comparison Column Chart)
  wsAna.addRow([]);
  const aSec4 = wsAna.addRow(['五、黑屁豬 vs 粉紅齋豬 墊支對比（對應右方 🐷 柱狀圖）']);
  wsAna.mergeCells(`A${aSec4.number}:F${aSec4.number}`);
  aSec4.getCell(1).font = { name: FONT_NAME, size: 11.5, bold: true, color: { argb: 'FF3A3438' } };
  aSec4.height = 24;

  const cmpHead = wsAna.addRow(['成員', '單據數', '已墊支總額 (HK$)', '墊支佔比', '應付一半', '淨結餘']);
  styleHeaderRow(cmpHead, 'FF3A3438');

  const cmpStartRow = cmpHead.number + 1;
  const cmpData = [
    { name: '黑屁豬 Anson', count: payerCount.Anson, m: summary.members.Anson },
    { name: '粉紅齋豬 Samantha', count: payerCount.Samantha, m: summary.members.Samantha },
  ];
  cmpData.forEach((d, i) => {
    const pct = summary.totalSpent > 0 ? d.m.paid / summary.totalSpent : 0;
    const row = wsAna.addRow([d.name, d.count, d.m.paid, pct, d.m.share, d.m.net]);
    styleDataRow(row, i, { 1: 'left', 2: 'center', 3: 'right', 4: 'right', 5: 'right', 6: 'right' });
    row.getCell(3).numFmt = CURRENCY_FMT;
    row.getCell(4).numFmt = PCT_FMT;
    row.getCell(5).numFmt = CURRENCY_FMT;
    row.getCell(6).numFmt = CURRENCY_FMT;
  });
  const cmpEndRow = cmpStartRow + 1;

  // Prepare 4 Native OOXML Charts positioned cleanly on Columns H..P (cols 7..16, 0-based)
  const sn = `'${ANALYTICS_SHEET_NAME}'`;
  const chart1Xml = buildPieChartXml({
    title: '🍩 消費分類佔比（HK$）',
    catFormula: `${sn}!$A$${pieStartRow}:$A$${pieEndRow}`,
    valFormula: `${sn}!$C$${pieStartRow}:$C$${pieEndRow}`,
    labels: pieCats.map((c) => c.short),
    values: pieCats.map((c) => c.total),
    colors: pieCats.map((c) => c.color),
  });

  const trendHeadRowNum = trendHead.number;
  const chart2Xml = buildStackedColumnChartXml({
    title: useWeeklyTrend ? '📊 每週消費趨勢（堆疊分類）' : '📊 每日消費趨勢（堆疊分類）',
    catFormula: `${sn}!$A$${trendStartRow}:$A$${trendEndRow}`,
    labels: trendBuckets.map((b) => (useWeeklyTrend ? `${b.key.slice(5)} 週` : b.key.slice(5))),
    seriesList: [
      {
        name: '🍽️ 餐廳',
        nameFormula: `${sn}!$B$${trendHeadRowNum}`,
        valFormula: `${sn}!$B$${trendStartRow}:$B$${trendEndRow}`,
        values: trendBuckets.map((b) => b.dining),
        color: '#FF8A5B',
      },
      {
        name: '⚡ 水電煤',
        nameFormula: `${sn}!$C$${trendHeadRowNum}`,
        valFormula: `${sn}!$C$${trendStartRow}:$C$${trendEndRow}`,
        values: trendBuckets.map((b) => b.utility),
        color: '#4EA8DE',
      },
      {
        name: '🍎 生果',
        nameFormula: `${sn}!$D$${trendHeadRowNum}`,
        valFormula: `${sn}!$D$${trendStartRow}:$D$${trendEndRow}`,
        values: trendBuckets.map((b) => b.fruit),
        color: '#FF7CA3',
      },
      {
        name: '🥬 蔬菜',
        nameFormula: `${sn}!$E$${trendHeadRowNum}`,
        valFormula: `${sn}!$E$${trendStartRow}:$E$${trendEndRow}`,
        values: trendBuckets.map((b) => b.veg),
        color: '#55B889',
      },
      {
        name: '🧴 其他',
        nameFormula: `${sn}!$F$${trendHeadRowNum}`,
        valFormula: `${sn}!$F$${trendStartRow}:$F$${trendEndRow}`,
        values: trendBuckets.map((b) => b.other),
        color: '#F6BD60',
      },
    ],
  });

  const chart3Xml = buildHorizontalBarChartXml({
    title: '🏪 常去商戶／餐廳消費排行（已合併分店）',
    catFormula: `${sn}!$A$${merchStartRow}:$A$${merchEndRow}`,
    valFormula: `${sn}!$D$${merchStartRow}:$D$${merchEndRow}`,
    labels: topMerchants.map((m) => m.name),
    values: topMerchants.map((m) => m.total),
    color: '#EE6B94',
  });

  const chart4Xml = buildColoredColumnChartXml({
    title: '🐷 黑屁豬 vs 粉紅齋豬 已墊支對比',
    catFormula: `${sn}!$A$${cmpStartRow}:$A$${cmpEndRow}`,
    valFormula: `${sn}!$C$${cmpStartRow}:$C$${cmpEndRow}`,
    labels: cmpData.map((d) => d.name),
    values: cmpData.map((d) => d.m.paid),
    colors: ['#3A3438', '#FF85AB'],
  });

  const analyticsCharts = [
    { xml: chart1Xml, fromCol: 7, fromRow: 3, toCol: 16, toRow: 18 },
    { xml: chart2Xml, fromCol: 7, fromRow: 19, toCol: 16, toRow: 34 },
    { xml: chart3Xml, fromCol: 7, fromRow: 35, toCol: 16, toRow: 50 },
    { xml: chart4Xml, fromCol: 7, fromRow: 51, toCol: 16, toRow: 64 },
  ];

  // ==================== SHEET 3: 帳單總表 ====================
  const wsRec = wb.addWorksheet('帳單總表', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsRec.columns = [
    { header: '單據編號', width: 11 },
    { header: '日期', width: 13 },
    { header: '時間', width: 9 },
    { header: '消費類型', width: 14 },
    { header: '商戶 / 餐廳 / 公用事業', width: 28 },
    { header: '墊支人', width: 20 },
    { header: '項數', width: 8 },
    { header: '總額 (HK$)', width: 14 },
    { header: '每人一半 (HK$)', width: 15 },
    { header: '付款方式', width: 12 },
    { header: '摘要 / 備註', width: 34 },
  ];
  styleHeaderRow(wsRec.getRow(1), 'FFEE6B94');

  const recAligns = {
    1: 'center',
    2: 'center',
    3: 'center',
    4: 'center',
    5: 'left',
    6: 'left',
    7: 'center',
    8: 'right',
    9: 'right',
    10: 'center',
    11: 'left',
  };

  receipts.forEach((r, i) => {
    const rtype = getReceiptType(r);
    const cleanNote = stripSystemTags(sanitizeNote(r.note));
    const summaryAndNote = [r.summary, cleanNote].filter(Boolean).join('｜');
    const row = wsRec.addRow([
      r.id,
      r.date,
      r.time || '',
      TYPE_LABELS[rtype],
      r.merchant,
      getMemberNick(r.payer),
      r.itemCount,
      round2(r.total),
      round2(r.half),
      sanitizePaymentMethod(r.paymentMethod),
      summaryAndNote,
    ]);
    styleDataRow(row, i, recAligns);
    row.getCell(8).numFmt = CURRENCY_FMT;
    row.getCell(9).numFmt = CURRENCY_FMT;
  });

  if (receipts.length > 0) {
    const lastRecRow = receipts.length + 1;
    wsRec.autoFilter = `A1:K${lastRecRow}`;
    const totRow = wsRec.addRow([
      '合計',
      '',
      '',
      '',
      `共 ${receipts.length} 張單據`,
      '',
      { formula: `SUM(G2:G${lastRecRow})` },
      { formula: `SUM(H2:H${lastRecRow})` },
      { formula: `SUM(I2:I${lastRecRow})` },
      '',
      '',
    ]);
    styleTotalRow(totRow, recAligns);
    totRow.getCell(8).numFmt = CURRENCY_FMT;
    totRow.getCell(9).numFmt = CURRENCY_FMT;
  }

  // ==================== SHEET 4: 貨品及明細 ====================
  const wsItems = wb.addWorksheet('貨品及明細', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsItems.columns = [
    { header: '單據編號', width: 11 },
    { header: '日期', width: 13 },
    { header: '消費類型', width: 14 },
    { header: '商戶 / 餐廳', width: 24 },
    { header: '墊支人', width: 20 },
    { header: '貨品 / 項目名稱', width: 32 },
    { header: '細項分類', width: 19 },
    { header: '數量', width: 8 },
    { header: '單價 (HK$)', width: 13 },
    { header: '折扣 (HK$)', width: 13 },
    { header: '實付金額 (HK$)', width: 15 },
    { header: '每人一半 (HK$)', width: 15 },
    { header: '備註', width: 24 },
  ];
  styleHeaderRow(wsItems.getRow(1), 'FF3A3438');

  const itemAligns = {
    1: 'center',
    2: 'center',
    3: 'center',
    4: 'left',
    5: 'left',
    6: 'left',
    7: 'left',
    8: 'center',
    9: 'right',
    10: 'right',
    11: 'right',
    12: 'right',
    13: 'left',
  };

  flatExportItems.forEach((it, i) => {
    const row = wsItems.addRow([
      it.receiptId,
      it.date,
      it.typeLabel,
      it.merchant,
      it.payer,
      it.name,
      it.catLabel,
      it.qty,
      it.originalPrice,
      it.discount,
      it.finalPrice,
      it.half,
      it.note,
    ]);
    styleDataRow(row, i, itemAligns);
    row.getCell(9).numFmt = CURRENCY_FMT;
    row.getCell(10).numFmt = CURRENCY_FMT;
    row.getCell(11).numFmt = CURRENCY_FMT;
    row.getCell(12).numFmt = CURRENCY_FMT;
  });

  if (flatExportItems.length > 0) {
    const lastItemRow = flatExportItems.length + 1;
    wsItems.autoFilter = `A1:M${lastItemRow}`;
    const totRow = wsItems.addRow([
      '合計',
      '',
      '',
      '',
      '',
      `共 ${flatExportItems.length} 項明細`,
      '',
      { formula: `SUM(H2:H${lastItemRow})` },
      '',
      { formula: `SUM(J2:J${lastItemRow})` },
      { formula: `SUM(K2:K${lastItemRow})` },
      { formula: `SUM(L2:L${lastItemRow})` },
      '',
    ]);
    styleTotalRow(totRow, itemAligns);
    totRow.getCell(10).numFmt = CURRENCY_FMT;
    totRow.getCell(11).numFmt = CURRENCY_FMT;
    totRow.getCell(12).numFmt = CURRENCY_FMT;
  }

  // ==================== SHEET 5: 平數轉帳 ====================
  const wsXfer = wb.addWorksheet('平數轉帳', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  wsXfer.columns = [
    { header: '轉帳編號', width: 11 },
    { header: '日期', width: 13 },
    { header: '轉出人', width: 22 },
    { header: '收款人', width: 22 },
    { header: '金額 (HK$)', width: 15 },
    { header: '狀態', width: 14 },
    { header: '方式 / 備註', width: 28 },
  ];
  styleHeaderRow(wsXfer.getRow(1), 'FF55B889');

  const xferAligns = {
    1: 'center',
    2: 'center',
    3: 'left',
    4: 'left',
    5: 'right',
    6: 'center',
    7: 'left',
  };

  transfers.forEach((t, i) => {
    const isPending = t.status === 'pending';
    const row = wsXfer.addRow([
      `T${String(t.id).padStart(3, '0')}`,
      t.date,
      getMemberNick(t.from),
      getMemberNick(t.to),
      round2(t.amount),
      isPending ? '⏳ 待收款方確認' : '✅ 已確認',
      sanitizeNote(t.note),
    ]);
    styleDataRow(row, i, xferAligns);
    row.getCell(5).numFmt = CURRENCY_FMT;
    if (isPending) {
      row.getCell(6).font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FFB45309' } };
      row.getCell(6).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
    } else {
      row.getCell(6).font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FF1D7A4F' } };
    }
  });

  if (transfers.length > 0) {
    const lastXferRow = transfers.length + 1;
    wsXfer.autoFilter = `A1:G${lastXferRow}`;
    const confirmedSum = round2(
      transfers.filter((t) => t.status === 'confirmed').reduce((s, t) => s + t.amount, 0)
    );
    const totRow = wsXfer.addRow([
      '合計',
      '',
      '',
      `已確認轉帳 (${transfers.filter((t) => t.status === 'confirmed').length} 筆)`,
      confirmedSum,
      '',
      '',
    ]);
    styleTotalRow(totRow, xferAligns);
    totRow.getCell(5).numFmt = CURRENCY_FMT;
  }

  const baseArrBuf = await wb.xlsx.writeBuffer();
  // Sheet 2 is '圖表分析報表'
  return injectChartsIntoXlsx(Buffer.from(baseArrBuf), 2, analyticsCharts);
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ ok: false, message: 'Method not allowed' });
  }
  const authUser = requireAuth(req, res);
  if (!authUser) return;

  try {
    const ledger = await computeLedger(authUser);
    const buf = await buildWorkbookBuffer(ledger);
    const dateStr = todayHK();
    const asciiFilename = `home-expenses-${dateStr}.xlsx`;
    const utf8Filename = encodeURIComponent(`豬豬屋企記帳本_${dateStr}.xlsx`);

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${asciiFilename}"; filename*=UTF-8''${utf8Filename}`
    );
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(buf);
  } catch (err) {
    return res.status(500).json({ ok: false, message: err.message || '匯出 Excel 失敗' });
  }
}
