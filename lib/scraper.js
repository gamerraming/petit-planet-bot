import * as cheerio from 'cheerio';

const SOURCE_URL = 'https://gameta.gg/petit-planet/vi/codes/';
const REDEEM_BASE = 'https://planet.hoyoverse.com/en-us/redeem?code=';

const EN_MONTHS = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12
};

function pad2(n) {
  return String(n).padStart(2, '0');
}

function makeUtcPlus8Timestamp(year, month, day, hour = 23, minute = 59) {
  // Chuyển giờ UTC+8 sang UTC ms
  return Date.UTC(year, month - 1, day, hour - 8, minute, 0);
}

/**
 * Parse ngày từ các định dạng của gameta.gg:
 * - "Thêm ngày 24 thg 12, 2026"
 * - "31 Th12 2026, 23:59 (UTC+8)"
 * - "24/12/2026"
 * - "Added Dec 24, 2026"
 */
export function parseVietnameseDate(text) {
  if (!text) return null;
  const normalized = text.replace(/\s+/g, ' ').trim();

  // VD: "Thêm ngày 24 thg 12, 2026" hoặc "24 Th12 2026, 23:59 (UTC+8)"
  const viMatch = normalized.match(
    /(\d{1,2})\s*(?:thg|tháng|th)\s*(\d{1,2})[\s,]+(\d{4})(?:,\s*(\d{1,2}):(\d{2}))?/i
  );
  if (viMatch) {
    const day = Number(viMatch[1]);
    const month = Number(viMatch[2]);
    const year = Number(viMatch[3]);
    const hour = viMatch[4] !== undefined ? Number(viMatch[4]) : 23;
    const minute = viMatch[5] !== undefined ? Number(viMatch[5]) : 59;
    return {
      label: `${pad2(day)}/${pad2(month)}/${year}`,
      dayKey: year * 10000 + month * 100 + day,
      timestamp: makeUtcPlus8Timestamp(year, month, day, hour, minute)
    };
  }

  // VD: "24/12/2026" hoặc "24-12-2026"
  const slashMatch = normalized.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (slashMatch) {
    const day = Number(slashMatch[1]);
    const month = Number(slashMatch[2]);
    const year = Number(slashMatch[3]);
    return {
      label: `${pad2(day)}/${pad2(month)}/${year}`,
      dayKey: year * 10000 + month * 100 + day,
      timestamp: makeUtcPlus8Timestamp(year, month, day)
    };
  }

  // Fallback tiếng Anh: "Dec 24, 2026"
  const enMatch = normalized.match(
    /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2}),?\s+(\d{4})/i
  );
  if (enMatch) {
    const month = EN_MONTHS[enMatch[1].slice(0, 3).toLowerCase()];
    const day = Number(enMatch[2]);
    const year = Number(enMatch[3]);
    return {
      label: `${pad2(day)}/${pad2(month)}/${year}`,
      dayKey: year * 10000 + month * 100 + day,
      timestamp: makeUtcPlus8Timestamp(year, month, day)
    };
  }

  return null;
}

function extractRewards($, cell) {
  let container = cell;
  while (container.children().length === 1 && !container.children().first().is('br')) {
    const child = container.children().first();
    if (child.text().trim() !== container.text().trim()) break;
    container = child;
  }

  const items = container
    .children()
    .map((_, el) => $(el).text().replace(/\s+/g, ' ').trim())
    .get()
    .filter(Boolean);

  const raw = items.length > 1 ? items.join(', ') : cell.text().replace(/\s+/g, ' ').trim();

  return raw.replace(/([×x]\d+)\s*(?=\p{L})/gu, '$1, ') || 'Chưa rõ';
}

function parseTable($, table, { expired }) {
  const results = [];
  let currentAdded = null;

  table.find('tbody tr').each((rowIndex, row) => {
    const tds = $(row).find('td');

    // Dòng tiêu đề ngày gộp cột (VD: "Thêm ngày 24 thg 12, 2026")
    if (tds.length < 3) {
      const parsedHeader = parseVietnameseDate($(row).text());
      if (parsedHeader) {
        currentAdded = parsedHeader;
      }
      return;
    }

    const codeCell = tds.eq(0).clone();
    codeCell.find('span, small, sup').each((__, el) => {
      const label = $(el).text().trim().toLowerCase();
      if (label === 'mới' || label === 'new') $(el).remove();
    });

    const code = codeCell
      .text()
      .trim()
      .replace(/\s*(mới|new)$/i, '')
      .replace(/\s+/g, '');

    if (!/^[A-Z0-9_-]{4,32}$/i.test(code)) return;

    const rewards = extractRewards($, tds.eq(1));
    const expires = tds.eq(2).text().replace(/\s+/g, ' ').trim() || 'Chưa công bố';
    const parsedExpires = parseVietnameseDate(expires);

    const effectiveDate = currentAdded || parsedExpires;

    results.push({
      code,
      rewards,
      expires,
      expired,
      addedDate: currentAdded ? currentAdded.label : null,
      dateLabel: effectiveDate ? effectiveDate.label : null,
      dayKey: effectiveDate ? effectiveDate.dayKey : 0,
      sortTimestamp: effectiveDate ? effectiveDate.timestamp : 0,
      orderIndex: rowIndex,
      redeemUrl: `${REDEEM_BASE}${encodeURIComponent(code)}`
    });
  });

  return results;
}

export function sortCodesNewestFirst(codes) {
  return [...codes].sort((a, b) => {
    // 1. Ưu tiên ngày mới nhất từ trên xuống (theo ngày YYYYMMDD)
    const dayDiff = (b.dayKey || 0) - (a.dayKey || 0);
    if (dayDiff !== 0) return dayDiff;

    // 2. Cùng ngày: mã còn hạn xếp trên mã đã hết hạn
    if (Boolean(a.expired) !== Boolean(b.expired)) {
      return a.expired ? 1 : -1;
    }

    // 3. Tiếp theo theo timestamp chi tiết (mới nhất trước)
    const tsDiff = (b.sortTimestamp || 0) - (a.sortTimestamp || 0);
    if (tsDiff !== 0) return tsDiff;

    // 4. Giữ nguyên thứ tự gốc trên trang nếu cùng ngày
    return (a.orderIndex || 0) - (b.orderIndex || 0);
  });
}

export async function fetchCodesBundle() {
  const res = await fetch(SOURCE_URL, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept-Language': 'vi-VN,vi;q=0.9'
    }
  });

  if (!res.ok) {
    throw new Error(`Không thể tải trang nguồn: HTTP ${res.status}`);
  }

  const html = await res.text();
  const $ = cheerio.load(html);
  const tables = $('table');

  const activeRaw = tables.length > 0 ? parseTable($, tables.eq(0), { expired: false }) : [];
  const expiredRaw = tables.length > 1 ? parseTable($, tables.eq(1), { expired: true }) : [];

  const active = sortCodesNewestFirst(activeRaw);
  const expired = sortCodesNewestFirst(expiredRaw);

  // Tránh trùng mã nếu 1 mã xuất hiện ở cả 2 bảng
  const seen = new Set(active.map((c) => c.code));
  const merged = [...active, ...expired.filter((c) => !seen.has(c.code))];
  const all = sortCodesNewestFirst(merged);

  return { active, expired, all };
}

export async function fetchActiveCodes() {
  const { active } = await fetchCodesBundle();
  return active;
}

export async function fetchAllCodes() {
  const { all } = await fetchCodesBundle();
  return all;
}
