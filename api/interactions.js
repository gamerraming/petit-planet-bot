import { InteractionResponseType, InteractionType, verifyKey } from 'discord-interactions';
import { getCodesCache, saveCodesCache } from '../lib/storage.js';
import { fetchCodesBundle } from '../lib/scraper.js';
import { buildPaginatedCodesPayload, PAGE_SIZE } from '../lib/discord.js';

async function loadCodesBundle() {
  const cached = await getCodesCache();
  if (cached) return cached;

  const fresh = await fetchCodesBundle();
  await saveCodesCache(fresh);
  return fresh;
}

function getPageOption(options) {
  if (!Array.isArray(options)) return 1;
  const found = options.find((opt) => opt.name === 'trang' || opt.name === 'page');
  const parsed = Number(found?.value);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
}

export async function GET() {
  return Response.json({
    ok: true,
    service: 'petit-planet-discord-bot',
    endpoint: '/api/interactions'
  });
}

export async function POST(request) {
  const publicKey = process.env.DISCORD_PUBLIC_KEY;
  if (!publicKey) {
    return new Response('Missing DISCORD_PUBLIC_KEY', { status: 500 });
  }

  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  const rawBody = await request.text();

  let isValid = false;
  try {
    isValid = Boolean(
      signature && timestamp && (await verifyKey(rawBody, signature, timestamp, publicKey))
    );
  } catch (err) {
    console.error('Signature verification error:', err);
    return new Response('Invalid signature', { status: 401 });
  }

  if (!isValid) {
    return new Response('Invalid signature', { status: 401 });
  }

  const interaction = JSON.parse(rawBody);

  // Bắt buộc trả lời PING khi khai báo Endpoint URL trên Discord Developer Portal
  if (interaction.type === InteractionType.PING) {
    return Response.json({ type: InteractionResponseType.PONG });
  }

  // Xử lý lệnh slash: /codes (còn hạn) và /codes-all (tất cả)
  if (interaction.type === InteractionType.APPLICATION_COMMAND) {
    const commandName = interaction.data?.name;

    if (commandName === 'codes' || commandName === 'codes-all') {
      const mode = commandName === 'codes-all' ? 'all' : 'active';
      const page = getPageOption(interaction.data?.options);

      try {
        const bundle = await loadCodesBundle();
        const list = mode === 'all' ? bundle.all : bundle.active;
        const data = buildPaginatedCodesPayload(list, { mode, page, pageSize: PAGE_SIZE });

        return Response.json({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data
        });
      } catch (err) {
        console.error(`Error handling /${commandName}:`, err);
        return Response.json({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: '⚠️ Không thể tải danh sách mã quà lúc này. Vui lòng thử lại sau.',
            flags: 64 // Ephemeral
          }
        });
      }
    }
  }

  // Xử lý bấm nút chuyển trang ◀️ Trang trước / Trang sau ▶️
  if (interaction.type === InteractionType.MESSAGE_COMPONENT) {
    const customId = interaction.data?.custom_id || '';
    const match = customId.match(/^codes_page:(active|all):(\d+)$/);

    if (match) {
      const mode = match[1];
      const page = Number(match[2]);

      try {
        const bundle = await loadCodesBundle();
        const list = mode === 'all' ? bundle.all : bundle.active;
        const data = buildPaginatedCodesPayload(list, { mode, page, pageSize: PAGE_SIZE });

        return Response.json({
          type: InteractionResponseType.UPDATE_MESSAGE,
          data
        });
      } catch (err) {
        console.error('Error handling pagination component:', err);
        return Response.json({
          type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: '⚠️ Không thể chuyển trang lúc này. Vui lòng thử lại sau.',
            flags: 64
          }
        });
      }
    }
  }

  return Response.json({ error: 'Unknown interaction' }, { status: 400 });
}
