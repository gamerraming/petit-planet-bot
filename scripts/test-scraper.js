import { fetchActiveCodes } from '../lib/scraper.js';

const codes = await fetchActiveCodes();
console.log(`Tìm thấy ${codes.length} mã còn hạn:`);
console.table(codes);
