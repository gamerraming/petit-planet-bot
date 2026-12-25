const DISCORD_API = 'https://discord.com/api/v10';

export const PAGE_SIZE = 10;

export function buildSingleCodePayload(item, roleId) {
  const fields = [
    { name: '🎁 Phần thưởng', value: item.rewards, inline: false },
    { name: '⏳ Hết hạn', value: item.expires, inline: true }
  ];

  if (item.dateLabel) {
    fields.push({ name: '📅 Ngày thêm', value: item.dateLabel, inline: true });
  }

  return {
    content: roleId ? `<@&${roleId}> Có mã quà Petit Planet mới!` : '🎁 Có mã quà Petit Planet mới!',
    embeds: [
      {
        title: `Mã quà mới: ${item.code}`,
        url: item.redeemUrl,
        color: 0x57f287,
        fields,
        footer: { text: 'Nguồn: gameta.gg • Nhấn nút bên dưới để tự điền mã' },
        timestamp: new Date().toISOString()
      }
    ],
    components: [
      {
        type: 1, // Action Row
        components: [
          {
            type: 2, // Button
            style: 5, // Link Button
            label: `Đổi nhanh ${item.code}`,
            url: item.redeemUrl
          }
        ]
      }
    ]
  };
}

function formatCodeLine(item, index) {
  const dateTag = item.dateLabel ? ` • \`${item.dateLabel}\`` : '';

  if (item.expired) {
    return `${index}. ~~\`${item.code}\`~~ *(Hết hạn)*${dateTag}\n   ${item.rewards}\n   *Đã hết hạn: ${item.expires}*`;
  }

  return `${index}. **[${item.code}](${item.redeemUrl})**${dateTag}\n   ${item.rewards}\n   *Hết hạn: ${item.expires}*`;
}

export function buildPaginationComponents(mode, page, totalPages) {
  if (totalPages <= 1) return [];

  return [
    {
      type: 1, // Action Row
      components: [
        {
          type: 2, // Button
          style: 2, // Secondary
          label: '◀️ Trang trước',
          custom_id: `codes_page:${mode}:${Math.max(1, page - 1)}`,
          disabled: page <= 1
        },
        {
          type: 2, // Button
          style: 2, // Secondary
          label: `Trang ${page}/${totalPages}`,
          custom_id: `codes_page:info:${mode}:${page}`,
          disabled: true
        },
        {
          type: 2, // Button
          style: 1, // Primary
          label: 'Trang sau ▶️',
          custom_id: `codes_page:${mode}:${Math.min(totalPages, page + 1)}`,
          disabled: page >= totalPages
        }
      ]
    }
  ];
}

export function buildPaginatedCodesPayload(
  codes,
  { mode = 'active', page = 1, pageSize = PAGE_SIZE, content } = {}
) {
  const isAll = mode === 'all';
  const total = codes.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, Number(page) || 1), totalPages);

  if (!total) {
    const payload = {
      embeds: [
        {
          title: isAll
            ? '📚 Tất cả mã quà Petit Planet'
            : '📋 Mã quà Petit Planet còn hạn sử dụng',
          description: 'Hiện chưa có mã nào khả dụng.',
          color: 0x5865f2
        }
      ],
      components: []
    };
    if (content) payload.content = content;
    return payload;
  }

  const startIndex = (safePage - 1) * pageSize;
  const pageItems = codes.slice(startIndex, startIndex + pageSize);
  const lines = pageItems.map((item, idx) => formatCodeLine(item, startIndex + idx + 1));

  const activeCount = codes.filter((c) => !c.expired).length;
  const expiredCount = total - activeCount;

  const title = isAll
    ? `📚 Tất cả mã quà Petit Planet (${total} mã • ${activeCount} còn hạn, ${expiredCount} hết hạn)`
    : `📋 Mã quà Petit Planet còn hạn (${total} mã)`;

  const embed = {
    title,
    description: lines.join('\n\n').slice(0, 4000),
    color: isAll ? 0x5865f2 : 0x57f287,
    footer: {
      text: `Trang ${safePage}/${totalPages} (${pageItems.length}/${total} mã) • Mới nhất → Cũ nhất • Nhấn vào tên mã để đổi nhanh`
    },
    timestamp: new Date().toISOString()
  };

  const payload = {
    embeds: [embed],
    components: buildPaginationComponents(mode, safePage, totalPages)
  };
  if (content) payload.content = content;
  return payload;
}

export function buildListEmbed(codes, options = {}) {
  return buildPaginatedCodesPayload(codes, options).embeds[0];
}

async function postMessage(channelId, payload) {
  return fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
}

async function unarchiveThread(channelId) {
  const res = await fetch(`${DISCORD_API}/channels/${channelId}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ archived: false })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Không thể mở lại thread ${channelId} (${res.status}): ${errText}`);
  }
}

export async function sendChannelMessage(channelId, payload) {
  if (!process.env.DISCORD_BOT_TOKEN) {
    throw new Error('Thiếu biến môi trường DISCORD_BOT_TOKEN');
  }
  if (!channelId) {
    throw new Error('Thiếu biến môi trường DISCORD_CHANNEL_ID');
  }

  let res = await postMessage(channelId, payload);

  if (!res.ok) {
    const errText = await res.text();

    // Nếu kênh đích là Thread/Forum post bị tự động lưu trữ (code 50083), tự mở lại rồi gửi lại
    if (res.status === 400 && errText.includes('50083')) {
      await unarchiveThread(channelId);
      res = await postMessage(channelId, payload);
      if (res.ok) return;
      const retryErr = await res.text();
      throw new Error(`Discord API lỗi ${res.status} sau khi mở lại thread: ${retryErr}`);
    }

    throw new Error(`Discord API lỗi ${res.status}: ${errText}`);
  }
}
