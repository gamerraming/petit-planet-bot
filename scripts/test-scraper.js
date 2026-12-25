import { fetchCodesBundle } from '../lib/scraper.js';

const { active, expired, all } = await fetchCodesBundle();

console.log(`Tìm thấy ${active.length} mã còn hạn, ${expired.length} mã hết hạn (tổng ${all.length} mã) — sắp xếp mới nhất → cũ nhất:`);
console.table(
  all.map((c) => ({
    code: c.code,
    date: c.dateLabel,
    status: c.expired ? 'Hết hạn' : 'Còn hạn',
    rewards: c.rewards,
    expires: c.expires
  }))
);
