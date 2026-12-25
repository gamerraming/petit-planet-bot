import http from 'node:http';
import { pathToFileURL } from 'node:url';
import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import {
  buildEmptyMentionReply,
  DEFAULT_FALLBACK_MODEL,
  DEFAULT_GEMINI_MODEL,
  generateHumorousReply,
  hasExplicitBotMention,
  stripBotMention
} from '../lib/ai.js';
import { checkAndConsumeAiQuota } from '../lib/storage.js';

function parseAllowedChannelIds(raw) {
  if (!raw) return null;
  const ids = raw
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  return ids.length ? new Set(ids) : null;
}

function getPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function isChannelAllowed(channel, allowedSet) {
  if (!allowedSet || allowedSet.size === 0) return true;
  if (!channel) return false;
  if (allowedSet.has(channel.id)) return true;
  if (channel.parentId && allowedSet.has(channel.parentId)) return true;
  return false;
}

export async function resolveReplyContext(message, botId) {
  if (!message.reference?.messageId) return null;

  try {
    const referenced = await message.fetchReference();
    if (!referenced || !referenced.content) return null;

    return {
      isBotAuthor: referenced.author?.id === botId,
      authorName: referenced.member?.displayName || referenced.author?.username || 'Ai đó',
      content: referenced.content
    };
  } catch {
    return null;
  }
}

export function createChatBotClient(options = {}) {
  const allowedChannels = parseAllowedChannelIds(
    options.allowedChannelIds ?? process.env.AI_ALLOWED_CHANNEL_IDS
  );
  const cooldownSec = getPositiveInt(options.cooldownSec ?? process.env.AI_COOLDOWN_SEC, 10);
  const dailyLimit = getPositiveInt(options.dailyLimit ?? process.env.AI_DAILY_LIMIT, 300);
  const allowReplyToBot = (options.allowReplyToBot ?? process.env.AI_REPLY_TO_BOT ?? '1') !== '0';

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages
    ],
    partials: [Partials.Channel]
  });

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`🤖 Petit Planet AI Chat Worker đã online: ${readyClient.user.tag}`);
    console.log(
      `   - Model: ${process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL} (fallback: ${process.env.GEMINI_FALLBACK_MODEL || DEFAULT_FALLBACK_MODEL})`
    );
    console.log(
      `   - Kênh cho phép: ${allowedChannels ? [...allowedChannels].join(', ') : 'Tất cả kênh bot truy cập được'}`
    );
    console.log(`   - Giới hạn: cooldown ${cooldownSec}s/user, tối đa ${dailyLimit} lượt/ngày`);
  });

  client.on(Events.MessageCreate, async (message) => {
    try {
      if (!client.user) return;
      if (message.author?.bot || message.system) return;

      const botId = client.user.id;
      const isDm = !message.guildId;

      if (!isDm && !isChannelAllowed(message.channel, allowedChannels)) {
        return;
      }

      const explicitlyMentioned = hasExplicitBotMention(message.content, botId);
      const replyContext = message.reference?.messageId
        ? await resolveReplyContext(message, botId)
        : null;
      const isDirectReplyToBot = Boolean(allowReplyToBot && replyContext?.isBotAuthor);

      if (!isDm && !explicitlyMentioned && !isDirectReplyToBot) {
        return;
      }

      const cleanedText = stripBotMention(message.content, botId);

      // Nếu chỉ tag bot mà không kèm nội dung -> trả lời vui ngay, không tốn quota Gemini
      if (!cleanedText) {
        await message.reply({
          content: buildEmptyMentionReply(),
          allowedMentions: { parse: [], repliedUser: true }
        });
        return;
      }

      const quota = await checkAndConsumeAiQuota(message.author.id, {
        cooldownSec,
        dailyLimit
      });

      if (!quota.allowed) {
        const notice =
          quota.reason === 'cooldown'
            ? `Từ từ thôi ba ơi, dí tui quá tui thở hông kịp á, chờ ${quota.retryAfterSec}s rồi gọi tiếp nha! 🥺💢`
            : 'Hôm nay tui sập nguồn rồi hông nói nổi nữa đâu (hết lượt AI miễn phí), mai kiếm tui sau nha~ 😴✨';

        await message.reply({
          content: notice,
          allowedMentions: { parse: [], repliedUser: true }
        });
        return;
      }

      if (typeof message.channel?.sendTyping === 'function') {
        await message.channel.sendTyping().catch(() => {});
      }

      const authorName =
        message.member?.displayName || message.author?.globalName || message.author?.username;

      const { text } = await generateHumorousReply({
        message: cleanedText,
        authorName,
        replyContext: replyContext
          ? { authorName: replyContext.authorName, content: replyContext.content }
          : null
      });

      await message.reply({
        content: text,
        allowedMentions: { parse: [], repliedUser: true }
      });
    } catch (err) {
      console.error('[chat-bot] Lỗi xử lý tin nhắn:', err);

      let fallbackReply =
        'Ủa não tui tự dưng đứng hình rùi, mấy giây nữa tag lại giùm cái nha trời ơi! 🪐🥺';

      if (err?.code === 'RATE_LIMITED') {
        fallbackReply =
          'Gọi gì mà đông như trẩy hội làm tui chóng mặt quá nè, đứng chờ xíu đi rùi tui rep~ 🌸💢';
      } else if (err?.code === 'MISSING_API_KEY') {
        fallbackReply = 'Chủ bot quên lắp pin `GEMINI_API_KEY` mà bắt tui làm việc là sao zậy trời! 🔋🥺';
      }

      await message
        .reply({
          content: fallbackReply,
          allowedMentions: { parse: [], repliedUser: true }
        })
        .catch(() => {});
    }
  });

  return client;
}

function startHealthServerIfNeeded(client) {
  const explicitPort = process.env.AI_HEALTH_PORT;
  const isCloudHost = Boolean(
    process.env.RENDER ||
      process.env.KOYEB_PUBLIC_DOMAIN ||
      process.env.FLY_APP_NAME ||
      process.env.RAILWAY_ENVIRONMENT ||
      process.env.SPACE_ID
  );

  const portRaw = explicitPort || (isCloudHost ? process.env.PORT || '8080' : '');
  if (!portRaw) return null;

  const port = Number(portRaw);
  if (!Number.isFinite(port) || port <= 0) return null;

  const server = http.createServer((req, res) => {
    const urlPath = (req.url || '/').split('?')[0];
    if (urlPath === '/' || urlPath === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'petit-planet-ai-chat-worker',
          ready: client.isReady(),
          bot: client.user?.tag || null
        })
      );
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  server.listen(port, () => {
    console.log(`🩺 Health check server đang chạy tại cổng ${port} (/health)`);
  });

  return server;
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    console.error('❌ Thiếu biến môi trường DISCORD_BOT_TOKEN.');
    process.exit(1);
  }
  if (!process.env.GEMINI_API_KEY) {
    console.warn('⚠️  Chưa thấy GEMINI_API_KEY trong môi trường — bot sẽ báo thiếu pin khi được tag.');
  }

  const client = createChatBotClient();
  const healthServer = startHealthServerIfNeeded(client);

  const shutdown = async (signal) => {
    console.log(`\n🛑 Nhận tín hiệu ${signal}, đang tắt AI Chat Worker...`);
    if (healthServer) {
      healthServer.close();
    }
    await client.destroy();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  client.login(token).catch((err) => {
    console.error('❌ Không thể đăng nhập Discord Gateway:', err);
    process.exit(1);
  });
}
