const appId = process.env.DISCORD_APP_ID;
const botToken = process.env.DISCORD_BOT_TOKEN;

if (!appId || !botToken) {
  console.error('Thiếu DISCORD_APP_ID hoặc DISCORD_BOT_TOKEN trong file .env');
  process.exit(1);
}

const url = `https://discord.com/api/v10/applications/${appId}/commands`;

const pageOption = {
  name: 'trang',
  description: 'Số trang muốn xem (mỗi trang 10 mã, mặc định trang 1)',
  type: 4, // INTEGER
  required: false,
  min_value: 1
};

const commands = [
  {
    name: 'codes',
    description: 'Xem mã quà Petit Planet còn thời hạn sử dụng (10 mã/trang, mới nhất trước)',
    options: [pageOption]
  },
  {
    name: 'codes-all',
    description: 'Xem tất cả mã quà Petit Planet (còn hạn & hết hạn, 10 mã/trang, mới nhất trước)',
    options: [pageOption]
  }
];

const res = await fetch(url, {
  method: 'PUT',
  headers: {
    Authorization: `Bot ${botToken}`,
    'Content-Type': 'application/json'
  },
  body: JSON.stringify(commands)
});

const text = await res.text();
console.log(res.status, text);

if (!res.ok) {
  process.exit(1);
}
