import * as cheerio from 'cheerio';

const SOURCE_URL = 'https://gameta.gg/petit-planet/vi/codes/';
const REDEEM_BASE = 'https://planet.hoyoverse.com/en-us/redeem?code=';

export async function fetchActiveCodes() {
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
  const activeTable = $('table').first();
  const codes = [];

  activeTable.find('tbody tr').each((_, row) => {
    const tds = $(row).find('td');
    // Bỏ qua các dòng tiêu đề ngày gộp cột (VD: "Thêm ngày 24 thg 12, 2026")
    if (tds.length < 3) return;

    const codeCell = tds.eq(0).clone();
    // Xóa thẻ badge "Mới" / "New" nếu nằm trong thẻ con riêng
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

    const rewards = tds.eq(1).text().replace(/\s+/g, ' ').trim() || 'Chưa rõ';
    const expires = tds.eq(2).text().replace(/\s+/g, ' ').trim() || 'Chưa công bố';

    codes.push({
      code,
      rewards,
      expires,
      redeemUrl: `${REDEEM_BASE}${encodeURIComponent(code)}`
    });
  });

  return codes;
}
