import { InteractionResponseType, InteractionType, verifyKey } from 'discord-interactions';
import { getActiveCache, saveActiveCache } from '../lib/storage.js';
import { fetchActiveCodes } from '../lib/scraper.js';
import { buildListEmbed } from '../lib/discord.js';

export async function POST(request) {
  const signature = request.headers.get('x-signature-ed25519');
  const timestamp = request.headers.get('x-signature-timestamp');
  const rawBody = await request.text();

  const isValid =
    signature &&
    timestamp &&
    (await verifyKey(rawBody, signature, timestamp, process.env.DISCORD_PUBLIC_KEY));

  if (!isValid) {
    return new Response('Invalid signature', { status: 401 });
  }

  const interaction = JSON.parse(rawBody);

  // Bắt buộc trả lời PING khi khai báo Endpoint URL trên Discord Developer Portal
  if (interaction.type === InteractionType.PING) {
    return Response.json({ type: InteractionResponseType.PONG });
  }

  if (
    interaction.type === InteractionType.APPLICATION_COMMAND &&
    interaction.data.name === 'codes'
  ) {
    let codes = await getActiveCache();
    if (!codes.length) {
      codes = await fetchActiveCodes();
      await saveActiveCache(codes);
    }

    return Response.json({
      type: InteractionResponseType.CHANNEL_MESSAGE_WITH_SOURCE,
      data: { embeds: [buildListEmbed(codes)] }
    });
  }

  return Response.json({ error: 'Unknown command' }, { status: 400 });
}
