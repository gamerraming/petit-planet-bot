import assert from 'node:assert/strict';
import {
  applyAppEmojis,
  buildEmptyMentionReply,
  enforceShortReply,
  generateHumorousReply,
  hasExplicitBotMention,
  sanitizeUserInput,
  stripBotMention
} from '../lib/ai.js';
import { checkAndConsumeAiQuota, resetAiQuotaMemoryForTest } from '../lib/storage.js';
import { createChatBotClient, isChannelAllowed } from '../worker/chat-bot.js';

const BOT_ID = '123456789012345678';

// 1. Kiểm tra nhận diện & lọc tag bot
assert.equal(hasExplicitBotMention(`<@${BOT_ID}> hello`, BOT_ID), true);
assert.equal(hasExplicitBotMention(`<@!${BOT_ID}> hello`, BOT_ID), true);
assert.equal(hasExplicitBotMention('@everyone hello', BOT_ID), false);
assert.equal(hasExplicitBotMention('<@999999999999999999> hello', BOT_ID), false);

assert.equal(
  stripBotMention(`<@${BOT_ID}>   hôm nay tui quay gacha toàn lệch rate`, BOT_ID),
  'hôm nay tui quay gacha toàn lệch rate'
);
assert.equal(stripBotMention(`<@!${BOT_ID}>`, BOT_ID), '');

// 2. Kiểm tra làm sạch input & output (chống ping ảo)
const cleanInput = sanitizeUserInput('  @everyone   chào\n\n\n\nbạn  ');
assert.ok(!cleanInput.includes('@everyone'));
assert.ok(cleanInput.includes('chào'));

const cleanOutput = enforceShortReply('"Chào @here <@&12345>\nDòng hai nè!"');
assert.equal(cleanOutput, 'Chào @\u200bhere [role] Dòng hai nè!');
assert.ok(buildEmptyMentionReply(() => 0).length > 5);

// 2b. Kiểm tra map Application Emojis (tĩnh + động + không bọc trùng)
const mockEmojis = [
  { id: '111', name: 'speaki_cry', animated: false },
  { id: '222', name: 'speaki_cuayo', animated: true }
];
assert.equal(
  applyAppEmojis('Huhu :speaki_cry: thích quá :SPEAKI_CUAYO: :unknown:', mockEmojis),
  'Huhu <:speaki_cry:111> thích quá <a:speaki_cuayo:222> :unknown:'
);
assert.equal(
  applyAppEmojis('Đã có sẵn <:speaki_cry:111> và <a:speaki_cuayo:222>', mockEmojis),
  'Đã có sẵn <:speaki_cry:111> và <a:speaki_cuayo:222>'
);
assert.ok(buildEmptyMentionReply(() => 0, mockEmojis).includes('<:speaki_cry:111>'));

// 3. Kiểm tra gọi Gemini với mock fetch + fallback khi model chính trả 429
const calledModels = [];
const mockFetch = async (url, init) => {
  const modelMatch = url.match(/models\/([^:]+):generateContent/);
  const model = modelMatch ? decodeURIComponent(modelMatch[1]) : 'unknown';
  calledModels.push(model);

  assert.equal(init.headers['x-goog-api-key'], 'test-key');
  const parsedBody = JSON.parse(init.body);
  assert.ok(parsedBody.generationConfig.maxOutputTokens >= 120);

  if (calledModels.length === 1) {
    return new Response('quota exceeded', { status: 429 });
  }

  return new Response(
    JSON.stringify({
      candidates: [
        {
          content: {
            parts: [
              { text: 'Suy nghĩ nội bộ...', thought: true },
              {
                text: 'Lệch rate là đặc sản vũ trụ rồi, coi như bạn đang tích nhân phẩm cho banner sau nha!'
              }
            ]
          }
        }
      ]
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );
};

const result = await generateHumorousReply({
  message: 'Hôm nay quay gacha lệch rate nữa rồi buồn quá',
  authorName: 'Minh',
  replyContext: { authorName: 'Lan', content: 'Banner mới đẹp xỉu' },
  apiKey: 'test-key',
  model: 'gemini-3.5-flash-lite',
  fallbackModel: 'gemini-3.5-flash',
  fetchImpl: mockFetch
});

assert.deepEqual(calledModels, ['gemini-3.5-flash-lite', 'gemini-3.5-flash']);
assert.equal(result.model, 'gemini-3.5-flash');
assert.ok(result.text.includes('Lệch rate'));
assert.ok(!result.text.includes('Suy nghĩ nội bộ'));

// 4. Kiểm tra cooldown & daily limit (bộ nhớ tạm khi không dùng Redis)
const prevRedisUrl = process.env.UPSTASH_REDIS_REST_URL;
const prevRedisToken = process.env.UPSTASH_REDIS_REST_TOKEN;
delete process.env.UPSTASH_REDIS_REST_URL;
delete process.env.UPSTASH_REDIS_REST_TOKEN;

try {
  resetAiQuotaMemoryForTest();
  const q1 = await checkAndConsumeAiQuota('user-1', { cooldownSec: 5, dailyLimit: 2 });
  assert.equal(q1.allowed, true);
  assert.equal(q1.remainingToday, 1);

  const q2 = await checkAndConsumeAiQuota('user-1', { cooldownSec: 5, dailyLimit: 2 });
  assert.equal(q2.allowed, false);
  assert.equal(q2.reason, 'cooldown');

  const q3 = await checkAndConsumeAiQuota('user-2', { cooldownSec: 5, dailyLimit: 2 });
  assert.equal(q3.allowed, true);
  assert.equal(q3.remainingToday, 0);

  const q4 = await checkAndConsumeAiQuota('user-3', { cooldownSec: 5, dailyLimit: 2 });
  assert.equal(q4.allowed, false);
  assert.equal(q4.reason, 'daily_limit');
} finally {
  if (prevRedisUrl) process.env.UPSTASH_REDIS_REST_URL = prevRedisUrl;
  if (prevRedisToken) process.env.UPSTASH_REDIS_REST_TOKEN = prevRedisToken;
}

// 5. Kiểm tra worker Discord Gateway (khởi tạo Client & lọc kênh, không cần kết nối mạng)
assert.equal(isChannelAllowed({ id: '111' }, null), true);
assert.equal(isChannelAllowed({ id: '111' }, new Set(['111', '222'])), true);
assert.equal(isChannelAllowed({ id: '999', parentId: '222' }, new Set(['222'])), true);
assert.equal(isChannelAllowed({ id: '333' }, new Set(['111', '222'])), false);

const testClient = createChatBotClient({ allowedChannelIds: '111,222' });
assert.equal(typeof testClient.login, 'function');
await testClient.destroy();

console.log('✅ Tất cả bài test AI, Quota & Chat Worker đều pass!');

// 6. Nếu có GEMINI_API_KEY và truyền --live, gọi thử Gemini thật (kèm Application Emojis nếu có)
if (process.argv.includes('--live')) {
  if (!process.env.GEMINI_API_KEY) {
    console.error('❌ Thiếu GEMINI_API_KEY để chạy --live');
    process.exit(1);
  }

  let liveEmojis = [];
  if (process.env.DISCORD_APP_ID && process.env.DISCORD_BOT_TOKEN) {
    try {
      const res = await fetch(
        `https://discord.com/api/v10/applications/${process.env.DISCORD_APP_ID}/emojis`,
        { headers: { Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}` } }
      );
      if (res.ok) {
        const data = await res.json();
        liveEmojis = (data.items || []).map((e) => ({
          id: e.id,
          name: e.name,
          animated: Boolean(e.animated)
        }));
      }
    } catch {
      // Bỏ qua nếu không tải được emoji khi test
    }
  }

  const sampleText =
    process.argv.slice(process.argv.indexOf('--live') + 1).join(' ').trim() ||
    'Hôm nay làm việc cả ngày mệt quá mà tối vẫn muốn cày game tới sáng';
  const live = await generateHumorousReply({
    message: sampleText,
    authorName: 'Tester',
    appEmojis: liveEmojis
  });
  console.log(`🤖 [${live.model}] (emojis=${liveEmojis.length}) ${live.text}`);
}
