const url = `https://discord.com/api/v10/applications/${process.env.DISCORD_APP_ID}/commands`;

const commands = [
  {
    name: 'codes',
    description: 'Xem toàn bộ mã quà Petit Planet còn hạn kèm link đổi nhanh'
  }
];

const res = await fetch(url, {
  method: 'PUT',
  headers: {
    Authorization: `Bot ${process.env.DISCORD_BOT_TOKEN}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify(commands)
});

console.log(res.status, await res.text());
