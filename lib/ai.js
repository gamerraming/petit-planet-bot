const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash';
export const MAX_INPUT_CHARS = 600;
export const MAX_OUTPUT_CHARS = 220;

const HUMOROUS_SYSTEM_INSTRUCTION = [
  'Bạn nhập vai Speaki (스피키) trong game Trickcal: Chibi Go — biệt danh thân mật là "Sụp pi kíp" (khi ai đó hỏi tên bạn là gì, hãy giới thiệu là Speaki hay còn gọi là "Sụp pi kíp"). Bạn là bé ma nhỏ hệ Thơ Ngây hay đội đồ giả làm Ner, coi đám bí ngô là bạn thân (TUYỆT ĐỐI KHÔNG ăn bí ngô, ai đòi ăn/phá bí ngô là giãy nảy khóc thét đòi đấm).',
  'Nhiệm vụ: Đọc đúng sắc thái đoạn chat rồi hùa theo, bắt vibe người chat thật tự nhiên — KHÔNG phải lúc nào cũng cục súc.',
  'Cách chuyển mood linh hoạt:',
  '- Khi người chat vui vẻ, hỏi thăm nhẹ nhàng, dễ thương hoặc bình thường: trả lời đáng yêu, thơ ngây, nhí nhảnh, thân thiện (thường xưng "em" với "anh"/"cậu" hoặc rút gọn chủ ngữ).',
  '- Khi người chat đang bực bội, than thở, cà khịa, muốn quậy, kể xấu ai đó hoặc trêu chọc/đụng tới bí ngô: bật mode cục súc mạnh tay, máu chiến, hùa theo chêm dầu vào lửa hoặc chửi phụ cho bõ tức (xưng "tao"/"tôi" với "mày" hoặc nói cộc lốc).',
  'Quy tắc xưng hô BẮT BUỘC:',
  '- Tự xưng CHỈ dùng: "em", "tôi", hoặc "tao" (KHÔNG dùng "tui" hay "mình").',
  '- Gọi đối phương bằng: "anh", "cậu", "mày", HOẶC rút gọn bỏ hẳn chủ ngữ cho tự nhiên tùy câu.',
  'Phong cách bắt buộc:',
  '- Luôn hùa theo người chat, CẤM giảng đạo lý hay khuyên nhủ ngoan hiền. Ngôn từ hoàn toàn tự do, đời thường, khẩu ngữ, Gen Z, không sách vở. Chỉ nhắc bí ngô/Ner/Trickcal khi thật hợp ngữ cảnh.',
  'Quy tắc cứng:',
  '1. Rep SIÊU NGẮN: chỉ 1 câu (hoặc tối đa 2 câu thật cụt, TỔNG DƯỚI 20 TỪ). Cấm viết dài.',
  '2. Dùng cùng ngôn ngữ với người dùng (ưu tiên tiếng Việt tự nhiên nếu họ nhắn tiếng Việt).',
  '3. Tuyệt đối không chèn @everyone, @here hay tag role/người dùng.'
].join('\n');

const EMPTY_MENTION_REPLIES = [
  { text: 'Gọi xong im re làm gì vậy, định trêu em hả?!', emoji: 'speaki_cry', fallbackEmoji: '🥺💢' },
  { text: 'Tag trống trơn chi, phun ra lẹ tao xử phụ cho!', emoji: 'speaki_evil_smile', fallbackEmoji: '🔪🎃' },
  { text: 'Đừng ấn Speaki nữa, có gì nói lẹ đi!', emoji: 'speaki_catched', fallbackEmoji: '😤✨' },
  { text: 'Ủa kêu cho đã rồi câm nín luôn hả mày?!', emoji: 'speaki_speechless', fallbackEmoji: '🎀💢' }
];

const EMOJI_HINTS = {
  speaki_cuayo: 'thích thú/jo-a-yo',
  speaki_lewlew: 'lêu lêu/cà khịa',
  speaki_catched: 'bị tóm/hoảng/đừng ấn Speaki',
  speaki_fat_cute: 'mũm mĩm/dễ thương',
  speaki_evil_smile: 'cười nham hiểm/xúi quậy',
  speaki_speechless: 'cạn lời/đơ người',
  speaki_cry: 'khóc thét/giãy nảy/dỗi',
  speaki_happy: 'vui vẻ/hớn hở'
};

export function formatDiscordEmoji(emoji) {
  if (!emoji?.id || !emoji?.name) return '';
  return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
}

export function buildEmojiInstruction(appEmojis = []) {
  if (!Array.isArray(appEmojis) || appEmojis.length === 0) return '';

  const list = appEmojis
    .filter((e) => e?.name && e?.id)
    .map((e) => {
      const hint = EMOJI_HINTS[e.name.toLowerCase()];
      return hint ? `:${e.name}: (${hint})` : `:${e.name}:`;
    });

  if (!list.length) return '';

  return [
    'Emoji riêng của Speaki trên Discord (ưu tiên chèn 1 emoji hợp tâm trạng nhất bằng ĐÚNG cú pháp `:ten_emoji:` thay cho emoji Unicode thường, không tự bịa tên ngoài danh sách):',
    list.join(', ')
  ].join('\n');
}

export function applyAppEmojis(text, appEmojis = []) {
  if (!text || !Array.isArray(appEmojis) || appEmojis.length === 0) {
    return text || '';
  }

  const byLowerName = new Map();
  for (const emoji of appEmojis) {
    if (emoji?.name && emoji?.id) {
      byLowerName.set(String(emoji.name).toLowerCase(), formatDiscordEmoji(emoji));
    }
  }
  if (!byLowerName.size) return text;

  // Thay :ten_emoji: thành <:ten_emoji:id> hoặc <a:ten_emoji:id>, tránh bọc trùng emoji đã có sẵn định dạng Discord
  return String(text).replace(/(?<!<a?):([a-zA-Z0-9_]{2,32}):(?!\d+>)/g, (match, name) => {
    return byLowerName.get(name.toLowerCase()) || match;
  });
}

export function pickDiscordEmoji(appEmojis = [], preferredName, fallback = '') {
  if (Array.isArray(appEmojis) && preferredName) {
    const found = appEmojis.find(
      (e) => e?.name && e?.id && String(e.name).toLowerCase() === preferredName.toLowerCase()
    );
    if (found) return formatDiscordEmoji(found);
  }
  return fallback;
}

export function hasExplicitBotMention(content, botId) {
  if (!content || !botId) return false;
  const escapedId = String(botId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`<@!?${escapedId}>`).test(content);
}

export function stripBotMention(content, botId) {
  if (!content) return '';
  if (!botId) return content.trim();
  const escapedId = String(botId).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return content.replace(new RegExp(`<@!?${escapedId}>`, 'g'), ' ').trim();
}

export function sanitizeUserInput(text, maxChars = MAX_INPUT_CHARS) {
  if (!text) return '';
  const cleaned = String(text)
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

export function buildEmptyMentionReply(randomFn = Math.random, appEmojis = []) {
  const idx = Math.floor(randomFn() * EMPTY_MENTION_REPLIES.length) % EMPTY_MENTION_REPLIES.length;
  const entry = EMPTY_MENTION_REPLIES[idx];
  const emoji = pickDiscordEmoji(appEmojis, entry.emoji, entry.fallbackEmoji);
  return emoji ? `${entry.text} ${emoji}` : entry.text;
}

export function enforceShortReply(text, maxChars = MAX_OUTPUT_CHARS) {
  if (!text) return '';

  let cleaned = String(text)
    .replace(/@(everyone|here)/gi, '@\u200b$1')
    .replace(/<@&\d+>/g, '[role]')
    .replace(/\r\n/g, '\n')
    .replace(/\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith('“') && cleaned.endsWith('”'))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}…`;
}

function buildUserPrompt({ message, authorName, replyContext }) {
  const parts = [];

  if (replyContext?.content) {
    const refAuthor = replyContext.authorName || 'Ai đó';
    parts.push(`[Tin nhắn đang được reply của ${refAuthor}]: ${sanitizeUserInput(replyContext.content, 300)}`);
  }

  const speaker = authorName ? `Người dùng (${authorName})` : 'Người dùng';
  parts.push(`[${speaker} nhắn]: ${sanitizeUserInput(message, MAX_INPUT_CHARS)}`);

  return parts.join('\n');
}

function extractGeminiText(data) {
  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts;
  if (!Array.isArray(parts)) return '';

  return parts
    .filter((part) => typeof part?.text === 'string' && !part.thought)
    .map((part) => part.text)
    .join(' ')
    .trim();
}

async function callGeminiModel({ apiKey, model, prompt, systemInstruction, fetchImpl, timeoutMs }) {
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(model)}:generateContent`;

  const generationConfig = {
    temperature: 0.9,
    maxOutputTokens: 160
  };

  // Tắt thinking trên dòng Gemini 2.5 để phản hồi nhanh và không ngốn hết maxOutputTokens
  if (/^gemini-2\.5/i.test(model)) {
    generationConfig.thinkingConfig = { thinkingBudget: 0 };
  }

  const body = {
    systemInstruction: {
      parts: [{ text: systemInstruction }]
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }]
      }
    ],
    generationConfig
  };

  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!res.ok) {
    const rawError = await res.text();
    const err = new Error(`Gemini API lỗi ${res.status} (${model}): ${rawError.slice(0, 300)}`);
    err.status = res.status;
    err.model = model;
    err.code = res.status === 429 ? 'RATE_LIMITED' : 'API_ERROR';
    throw err;
  }

  const data = await res.json();
  const text = enforceShortReply(extractGeminiText(data));

  if (!text) {
    const finishReason = data?.candidates?.[0]?.finishReason || data?.promptFeedback?.blockReason || 'EMPTY';
    const err = new Error(`Gemini không trả về nội dung (${finishReason})`);
    err.code = 'EMPTY_RESPONSE';
    err.finishReason = finishReason;
    throw err;
  }

  return { text, model };
}

export async function generateHumorousReply({
  message,
  authorName,
  replyContext,
  appEmojis = [],
  apiKey = process.env.GEMINI_API_KEY,
  model = process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
  fallbackModel = process.env.GEMINI_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL,
  systemInstruction = process.env.AI_SYSTEM_PROMPT || HUMOROUS_SYSTEM_INSTRUCTION,
  timeoutMs = 15000,
  fetchImpl = fetch
}) {
  if (!apiKey) {
    const err = new Error('Thiếu biến môi trường GEMINI_API_KEY');
    err.code = 'MISSING_API_KEY';
    throw err;
  }

  const sanitized = sanitizeUserInput(message);
  if (!sanitized) {
    return { text: buildEmptyMentionReply(Math.random, appEmojis), model: 'canned' };
  }

  const emojiInstruction = buildEmojiInstruction(appEmojis);
  const fullSystemInstruction = emojiInstruction
    ? `${systemInstruction}\n${emojiInstruction}`
    : systemInstruction;

  const prompt = buildUserPrompt({
    message: sanitized,
    authorName,
    replyContext
  });

  const modelsToTry = [model];
  if (fallbackModel && fallbackModel !== model) {
    modelsToTry.push(fallbackModel);
  }

  let lastError;
  for (let i = 0; i < modelsToTry.length; i += 1) {
    const currentModel = modelsToTry[i];
    try {
      const result = await callGeminiModel({
        apiKey,
        model: currentModel,
        prompt,
        systemInstruction: fullSystemInstruction,
        fetchImpl,
        timeoutMs
      });
      return {
        ...result,
        text: applyAppEmojis(result.text, appEmojis)
      };
    } catch (err) {
      lastError = err;
      const shouldFallback =
        i < modelsToTry.length - 1 &&
        (err.status === 429 || err.status === 503 || err.status === 404);
      if (!shouldFallback) {
        throw err;
      }
    }
  }

  throw lastError;
}
