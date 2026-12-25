const DISCORD_API = 'https://discord.com/api/v10';

export function buildSingleCodePayload(item, roleId) {
  return {
    content: roleId ? `<@&${roleId}> Có mã quà Petit Planet mới!` : '🎁 Có mã quà Petit Planet mới!',
    embeds: [
      {
        title: `Mã quà mới: ${item.code}`,
        url: item.redeemUrl,
        color: 0x57f287,
        fields: [
          { name: '🎁 Phần thưởng', value: item.rewards, inline: false },
          { name: '⏳ Hết hạn', value: item.expires, inline: true }
        ],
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

export function buildListEmbed(codes) {
  if (!codes.length) {
    return {
      title: '📋 Mã quà Petit Planet đang hoạt động',
      description: 'Hiện chưa có mã nào khả dụng.',
      color: 0x5865f2
    };
  }

  const lines = codes.map(
    (c) => `• **[${c.code}](${c.redeemUrl})** — ${c.rewards}\n  *Hết hạn: ${c.expires}*`
  );

  return {
    title: `📋 Mã quà Petit Planet (${codes.length} mã còn hạn)`,
    description: lines.join('\n\n').slice(0, 4000),
    color: 0x5865f2,
    footer: { text: 'Nhấn trực tiếp vào tên mã để mở trang đổi quà đã điền sẵn' },
    timestamp: new Date().toISOString()
  };
}

export async function sendChannelMessage(channelId, payload) {
  const res = await fetch(`${DISCORD_API}/channels/${channelId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Discord API lỗi ${res.status}: ${errText}`);
  }
}
