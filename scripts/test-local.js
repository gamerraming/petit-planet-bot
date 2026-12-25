import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createDevServer } from './dev.js';
import { computeNextSchedule, shouldRunNow } from '../api/cron.js';
import { getCronSchedule, saveCronSchedule } from '../lib/storage.js';

const sendLive = process.argv.includes('--send-live');

function makeEd25519TestKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const spkiDer = publicKey.export({ format: 'der', type: 'spki' });
  const rawPublicKeyHex = spkiDer.subarray(spkiDer.length - 32).toString('hex');
  return { rawPublicKeyHex, privateKey };
}

function signDiscordPayload(privateKey, body) {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = crypto
    .sign(null, Buffer.from(timestamp + body), privateKey)
    .toString('hex');
  return { timestamp, signature };
}

async function postSigned(baseUrl, privateKey, payload) {
  const body = JSON.stringify(payload);
  const { timestamp, signature } = signDiscordPayload(privateKey, body);
  return fetch(`${baseUrl}/api/interactions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-signature-ed25519': signature,
      'x-signature-timestamp': timestamp
    },
    body
  });
}

function countListItems(description = '') {
  return description
    .split('\n')
    .filter((line) => /^\d+\.\s+/.test(line.trim())).length;
}

const server = createDevServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

const originalPublicKey = process.env.DISCORD_PUBLIC_KEY;
let passed = 0;
let total = 0;

async function runStep(name, fn) {
  total++;
  try {
    await fn();
    passed++;
    console.log(`✅ ${name}`);
  } catch (err) {
    console.error(`❌ ${name}`);
    console.error('  ', err.message);
    process.exitCode = 1;
  }
}

try {
  // 1. Health check GET /api/interactions
  await runStep('GET /api/interactions trả 200 OK', async () => {
    const res = await fetch(`${baseUrl}/api/interactions`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
  });

  // 2. Reject invalid signature
  await runStep('POST /api/interactions từ chối chữ ký sai (401)', async () => {
    const res = await fetch(`${baseUrl}/api/interactions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-signature-ed25519': '00'.repeat(64),
        'x-signature-timestamp': '1700000000'
      },
      body: JSON.stringify({ type: 1 })
    });
    assert.equal(res.status, 401);
  });

  const { rawPublicKeyHex, privateKey } = makeEd25519TestKeypair();
  process.env.DISCORD_PUBLIC_KEY = rawPublicKeyHex;

  // 3. PING -> PONG
  await runStep('POST /api/interactions trả PONG khi nhận PING hợp lệ', async () => {
    const res = await postSigned(baseUrl, privateKey, { type: 1 });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.type, 1);
  });

  // 4. Slash command /codes
  await runStep('Lệnh /codes hiển thị tối đa 10 mã/trang (còn hạn, mới nhất trước)', async () => {
    const res = await postSigned(baseUrl, privateKey, {
      type: 2,
      data: { name: 'codes' }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.type, 4);
    const embed = data.data?.embeds?.[0];
    assert.ok(embed?.title?.includes('còn hạn'));
    const count = countListItems(embed.description);
    assert.ok(count >= 1 && count <= 10, `Kỳ vọng 1..10 mã trên trang 1, nhận được ${count}`);
    assert.ok(embed.footer?.text?.includes('Trang 1/'), 'Thiếu thông tin số trang');
    console.log(`   ↳ ${embed.title} | ${embed.footer.text} | items=${count}`);
  });

  // 5. Slash command /codes-all
  await runStep('Lệnh /codes-all hiển thị tối đa 10 mã/trang (tất cả mã)', async () => {
    const res = await postSigned(baseUrl, privateKey, {
      type: 2,
      data: { name: 'codes-all' }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.type, 4);
    const embed = data.data?.embeds?.[0];
    assert.ok(embed?.title?.includes('Tất cả mã quà'));
    const count = countListItems(embed.description);
    assert.ok(count >= 1 && count <= 10, `Kỳ vọng 1..10 mã trên trang 1, nhận được ${count}`);
    assert.ok(embed.description.includes('*(Hết hạn)*'), 'Danh sách all phải có cả mã hết hạn');
    console.log(`   ↳ ${embed.title} | ${embed.footer.text} | items=${count}`);
  });

  // 6. Pagination button click -> page 2
  await runStep('Nút chuyển trang (Trang sau ▶️) cập nhật sang trang 2 đúng chuẩn', async () => {
    const res = await postSigned(baseUrl, privateKey, {
      type: 3,
      data: { custom_id: 'codes_page:all:2' }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.type, 7, 'Phải trả InteractionResponseType.UPDATE_MESSAGE (7)');
    const embed = data.data?.embeds?.[0];
    assert.ok(embed.footer?.text?.includes('Trang 2/'), `Footer không phải trang 2: ${embed.footer?.text}`);
    assert.ok(embed.description.startsWith('11. '), 'Trang 2 phải bắt đầu từ số thứ tự 11.');
    console.log(`   ↳ ${embed.footer.text}`);
  });

  // Khôi phục DISCORD_PUBLIC_KEY thật từ .env
  process.env.DISCORD_PUBLIC_KEY = originalPublicKey;

  // 7. Cron auth check
  await runStep('GET /api/cron từ chối khi thiếu Bearer CRON_SECRET (401)', async () => {
    const res = await fetch(`${baseUrl}/api/cron`);
    assert.equal(res.status, 401);
  });

  // 8. Kiểm tra cơ chế luân phiên 15 phút -> 30 phút -> 15 phút -> 30 phút
  await runStep('Cơ chế lịch luân phiên 15p → 30p → 15p → 30p và bỏ qua khi chưa đến giờ', async () => {
    const t0 = 1_700_000_000_000;
    const s1 = computeNextSchedule(null, t0);
    assert.equal(s1.nextIntervalMinutes, 15);
    assert.equal(shouldRunNow(s1, t0 + 10 * 60_000), false);
    assert.equal(shouldRunNow(s1, t0 + 15 * 60_000), true);

    const s2 = computeNextSchedule(s1, t0 + 15 * 60_000);
    assert.equal(s2.nextIntervalMinutes, 30);
    assert.equal(shouldRunNow(s2, t0 + 30 * 60_000), false);
    assert.equal(shouldRunNow(s2, t0 + 45 * 60_000), true);

    const s3 = computeNextSchedule(s2, t0 + 45 * 60_000);
    assert.equal(s3.nextIntervalMinutes, 15);

    // Kiểm tra HTTP /api/cron trả skipped=true khi chưa tới nextRunAt
    const prevSchedule = await getCronSchedule();
    try {
      await saveCronSchedule({
        lastRunAt: Date.now(),
        intervalIndex: 1,
        nextIntervalMinutes: 30,
        nextRunAt: Date.now() + 20 * 60_000,
        runCount: 2
      });
      const skipRes = await fetch(`${baseUrl}/api/cron`, {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
      });
      assert.equal(skipRes.status, 200);
      const skipData = await skipRes.json();
      assert.equal(skipData.skipped, true);
      assert.equal(skipData.currentWaitMinutes, 30);
      console.log(`   ↳ Khi chưa đến giờ (còn ~${skipData.remainingMinutes}p / chu kỳ 30p): skipped=true`);
    } finally {
      await saveCronSchedule(prevSchedule);
    }
  });

  // 9. Cron dry-run (hoặc gửi thật nếu truyền --send-live)
  if (!sendLive) {
    await runStep('GET /api/cron?dryRun=1 quét mã & tạo payload thành công', async () => {
      const res = await fetch(`${baseUrl}/api/cron?dryRun=1`, {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      assert.ok(data.found > 0, 'Không tìm thấy mã nào từ nguồn');
      console.log(
        `   ↳ Tìm thấy ${data.found} mã còn hạn | Chu kỳ kế tiếp: ${data.nextIntervalMinutes} phút`
      );
    });
  } else {
    await runStep('GET /api/cron?force=1 gửi tin nhắn THẬT lên Discord', async () => {
      const res = await fetch(`${baseUrl}/api/cron?force=1`, {
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` }
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.ok, true);
      console.log(`   ↳ Kết quả gửi thật:`, JSON.stringify(data));
    });
  }

  // 10. Xác minh kết nối bot & kênh đích trên Discord API
  await runStep('Discord API xác minh bot + public key + quyền truy cập kênh đích', async () => {
    const headers = { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` };
    const [appRes, chRes] = await Promise.all([
      fetch('https://discord.com/api/v10/applications/@me', { headers }),
      fetch(`https://discord.com/api/v10/channels/${process.env.DISCORD_CHANNEL_ID}`, { headers })
    ]);
    assert.equal(appRes.status, 200, `Bot token không hợp lệ (${appRes.status})`);
    assert.equal(chRes.status, 200, `Bot không truy cập được kênh (${chRes.status})`);
    const app = await appRes.json();
    const ch = await chRes.json();
    assert.equal(app.id, process.env.DISCORD_APP_ID, 'DISCORD_APP_ID không khớp token');
    assert.equal(app.verify_key, process.env.DISCORD_PUBLIC_KEY, 'DISCORD_PUBLIC_KEY không khớp bot');
    console.log(
      `   ↳ Bot: ${app.name} (${app.id}) | Kênh: #${ch.name} (type=${ch.type}, archived=${Boolean(ch.thread_metadata?.archived)})`
    );
  });
} finally {
  server.close();
}

console.log(`\nHoàn tất: ${passed}/${total} bài test đạt.`);
