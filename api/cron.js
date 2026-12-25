import { fetchCodesBundle } from '../lib/scraper.js';
import {
  getCronSchedule,
  getSentCodes,
  markCodesAsSent,
  saveCodesCache,
  saveCronSchedule
} from '../lib/storage.js';
import {
  buildPaginatedCodesPayload,
  buildSingleCodePayload,
  PAGE_SIZE,
  sendChannelMessage
} from '../lib/discord.js';

// Cơ chế quét xen kẽ: 1 lần đợi 15 phút -> 1 lần đợi 30 phút -> 15 phút -> 30 phút...
export const SCHEDULE_INTERVALS_MINUTES = [15, 30];
const SCHEDULE_GRACE_MS = 60 * 1000; // Dung sai 1 phút cho độ lệch đồng hồ cron

export function computeNextSchedule(previousSchedule, now = Date.now()) {
  const nextIndex = previousSchedule
    ? ((previousSchedule.intervalIndex ?? 0) + 1) % SCHEDULE_INTERVALS_MINUTES.length
    : 0;
  const nextIntervalMinutes = SCHEDULE_INTERVALS_MINUTES[nextIndex];

  return {
    lastRunAt: now,
    intervalIndex: nextIndex,
    nextIntervalMinutes,
    nextRunAt: now + nextIntervalMinutes * 60 * 1000,
    runCount: (previousSchedule?.runCount || 0) + 1
  };
}

export function shouldRunNow(schedule, now = Date.now()) {
  if (!schedule || typeof schedule.nextRunAt !== 'number') return true;
  return now + SCHEDULE_GRACE_MS >= schedule.nextRunAt;
}

export async function GET(request) {
  const authHeader = request.headers.get('authorization');
  if (process.env.CRON_SECRET && authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const dryRun = url.searchParams.get('dryRun') === '1';
  const force = url.searchParams.get('force') === '1';
  const now = Date.now();

  try {
    const currentSchedule = await getCronSchedule();

    if (!force && !dryRun && !shouldRunNow(currentSchedule, now)) {
      const remainingMs = Math.max(0, currentSchedule.nextRunAt - now);
      return Response.json({
        ok: true,
        skipped: true,
        reason: 'Chưa đến chu kỳ lấy dữ liệu tiếp theo (luân phiên 15p / 30p)',
        currentWaitMinutes: currentSchedule.nextIntervalMinutes,
        remainingMinutes: Math.ceil(remainingMs / 60000),
        nextRunAt: new Date(currentSchedule.nextRunAt).toISOString()
      });
    }

    const bundle = await fetchCodesBundle();
    const activeCodes = bundle.active;

    if (!dryRun) {
      await saveCodesCache(bundle);
    }

    const sentList = await getSentCodes();
    const sentSet = new Set(sentList);
    const newCodes = activeCodes.filter((item) => !sentSet.has(item.code));

    const nextSchedule = computeNextSchedule(currentSchedule, now);

    if (!newCodes.length) {
      if (!dryRun) {
        await saveCronSchedule(nextSchedule);
      }

      return Response.json({
        ok: true,
        dryRun,
        found: activeCodes.length,
        sent: 0,
        nextIntervalMinutes: nextSchedule.nextIntervalMinutes,
        nextRunAt: new Date(nextSchedule.nextRunAt).toISOString()
      });
    }

    const channelId = process.env.DISCORD_CHANNEL_ID;
    const roleId = process.env.DISCORD_ROLE_ID;

    const isInitialBatch = sentSet.size === 0 && newCodes.length > 1;
    const itemsToSend = isInitialBatch
      ? [
          {
            codes: newCodes.map((c) => c.code),
            payload: buildPaginatedCodesPayload(newCodes, {
              mode: 'active',
              page: 1,
              pageSize: PAGE_SIZE,
              content: '✨ Khởi tạo Bot Petit Planet! Danh sách mã đang còn hạn (mới nhất → cũ nhất):'
            })
          }
        ]
      : // Nếu cùng lúc có nhiều mã mới, gửi cũ trước → mới nhất sau để mã mới nhất nằm cuối cùng trong kênh
        [...newCodes].reverse().map((item) => ({
          codes: [item.code],
          payload: buildSingleCodePayload(item, roleId)
        }));

    if (dryRun) {
      return Response.json({
        ok: true,
        dryRun: true,
        channelId,
        found: activeCodes.length,
        totalAll: bundle.all.length,
        wouldSendMessages: itemsToSend.length,
        newCodes: newCodes.map((c) => c.code),
        nextIntervalMinutes: nextSchedule.nextIntervalMinutes,
        nextRunAt: new Date(nextSchedule.nextRunAt).toISOString(),
        preview: itemsToSend[0].payload
      });
    }

    const deliveredCodes = [];
    try {
      for (const entry of itemsToSend) {
        await sendChannelMessage(channelId, entry.payload);
        deliveredCodes.push(...entry.codes);
      }
    } finally {
      if (deliveredCodes.length) {
        await markCodesAsSent(deliveredCodes);
      }
    }

    await saveCronSchedule(nextSchedule);

    return Response.json({
      ok: true,
      found: activeCodes.length,
      sent: deliveredCodes.length,
      codes: deliveredCodes,
      nextIntervalMinutes: nextSchedule.nextIntervalMinutes,
      nextRunAt: new Date(nextSchedule.nextRunAt).toISOString()
    });
  } catch (err) {
    console.error(err);
    return Response.json({ ok: false, error: err.message }, { status: 500 });
  }
}
