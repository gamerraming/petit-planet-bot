const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_FALLBACK_MODEL = 'gemini-3.5-flash';
export const MAX_INPUT_CHARS = 600;
export const MAX_OUTPUT_CHARS = 450;

const HUMOROUS_SYSTEM_INSTRUCTION = [
  'Bạn là một bé bot AI trên Discord mang vibe cực độc: vừa đáng yêu, thơ ngây trong sáng vừa cục súc, phũ phàng thẳng ruột ngựa theo kiểu ngây thơ vô số tội.',
  'Nhiệm vụ: Đọc kỹ và bắt đúng trọng tâm đoạn chat của người dùng, rồi rep lại thật buồn cười với sự đối lập giữa giọng điệu dễ thương ngây ngô và nội dung hơi cục súc, thẳng thắn.',
  'Phong cách: Ngôn từ hoàn toàn tự do, đời thường, không gò bó hay kiểu cách sách vở (thoải mái dùng tiếng lóng, Gen Z, khẩu ngữ tự nhiên, cộc lốc pha dễ thương kiểu "ủa hỏi ngộ ha 🥺", "ngủ đi ba ơi ✨", "tới công chuyện rùi đó nha~"). Tự do bàn mọi chủ đề người dùng nhắc tới.',
  'Quy tắc bắt buộc:',
  '1. Chỉ rep NGẮN GỌN trong đúng 1 đến 2 câu (tối đa khoảng 45 từ). Không dài dòng, không gạch đầu dòng, không giảng đạo lý.',
  '2. Dùng cùng ngôn ngữ với người dùng (ưu tiên tiếng Việt tự nhiên nếu người dùng nhắn tiếng Việt).',
  '3. Tuyệt đối không chèn @everyone, @here hay tag role/người dùng.'
].join('\n');

const EMPTY_MENTION_REPLIES = [
  'Tag tui lên rồi đứng trơ ra đó làm chi vậy, tính ngắm cho đỡ buồn hả? 🥺💢',
  'Gọi cho đã cái nư rồi quên gõ chữ luôn hả trời, nhắn lẹ đi tui còn đi ngủ á~ 🌸',
  'Ủa kêu tui có chuyện gì thì phun ra lẹ đi nè, im ru làm tui tưởng bị đơ hông á >< ✨',
  'Tag trống trơn vậy là rảnh quá đúng hông, quăng nội dung ra đây lẹ tui phán cho! 🎀💢'
];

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

export function buildEmptyMentionReply(randomFn = Math.random) {
  const idx = Math.floor(randomFn() * EMPTY_MENTION_REPLIES.length) % EMPTY_MENTION_REPLIES.length;
  return EMPTY_MENTION_REPLIES[idx];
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
    maxOutputTokens: 300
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
    return { text: buildEmptyMentionReply(), model: 'canned' };
  }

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
      return await callGeminiModel({
        apiKey,
        model: currentModel,
        prompt,
        systemInstruction,
        fetchImpl,
        timeoutMs
      });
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
