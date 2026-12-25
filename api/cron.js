import { fetchActiveCodes } from '../lib/scraper.js';
import { getSentCodes, markCodesAsSent, saveActiveCache } from '../lib/storage.js';
import { buildListEmbed, buildSingleCodePayload, sendChannelMessage } from '../lib/discord.js';

export async function GET(request) {
  const authHeader = request.headers.get('authorization');
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const activeCodes = await fetchActiveCodes();
    await saveActiveCache(activeCodes);

    const sentList = await getSentCodes();
    const sentSet = new Set(sentList);
    const newCodes = activeCodes.filter((item) => !sentSet.has(item.code));

    if (!newCodes.length) {
      return Response.json({ ok: true, found: activeCodes.length, sent: 0 });
    }

    const channelId = process.env.DISCORD_CHANNEL_ID;
    const roleId = process.env.DISCORD_ROLE_ID;

    // Lần chạy đầu tiên (DB trống): gom tất cả vào 1 tin nhắn tổng hợp để tránh spam kênh
    if (sentSet.size === 0 && newCodes.length > 1) {
      await sendChannelMessage(channelId, {
        content: '✨ Khởi tạo Bot Petit Planet! Danh sách mã đang còn hạn:',
        embeds: [buildListEmbed(newCodes)]
      });
    } else {
      for (const item of newCodes) {
        await sendChannelMessage(channelId, buildSingleCodePayload(item, roleId));
      }
    }

    await markCodesAsSent(newCodes.map((c) => c.code));

    return Response.json({
      ok: true,
      found: activeCodes.length,
      sent: newCodes.length,
      codes: newCodes.map((c) => c.code)
    });
  } catch (err) {
    console.error(err);
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
