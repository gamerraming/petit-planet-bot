# Petit Planet Discord Code Bot (Vercel Serverless)

Bot Discord tự động lấy mã quà Petit Planet từ `gameta.gg` (sắp xếp ngày mới nhất từ trên xuống) và tạo nút đổi nhanh tự động điền mã tại `planet.hoyoverse.com/en-us/redeem?code=...`.

## 1. Cài đặt & chạy test cục bộ
Yêu cầu Node.js >= 20:
```bash
npm install
npm run test:scraper
npm run test:local
npm run dev
```

## 2. Triển khai lên Vercel
1. Đẩy thư mục này lên một repo GitHub.
2. Tạo project mới trên Vercel và import repo vừa tạo.
3. Trong Vercel Dashboard -> **Storage** -> **Marketplace** -> thêm **Upstash Redis** (gói miễn phí).
4. Vào **Settings -> Environment Variables** và thêm các biến theo file `.env.example`:
   - `DISCORD_APP_ID`
   - `DISCORD_PUBLIC_KEY`
   - `DISCORD_BOT_TOKEN`
   - `DISCORD_CHANNEL_ID`
   - `DISCORD_ROLE_ID` *(tùy chọn)*
   - `CRON_SECRET`
5. Redeploy project để nhận biến môi trường mới.

## 3. Đăng ký lệnh `/codes` và `/codes-all`
- `/codes`: xem mã còn thời hạn sử dụng (10 mã/trang, mới nhất → cũ nhất, có nút chuyển trang).
- `/codes-all`: xem toàn bộ mã (còn hạn + hết hạn, 10 mã/trang, mới nhất → cũ nhất, có nút chuyển trang).

1. Tạo file `.env` ở máy tính (copy từ `.env.example`), điền `DISCORD_APP_ID` và `DISCORD_BOT_TOKEN`.
2. Chạy lệnh:
```bash
npm run register
```
3. Vào **Discord Developer Portal -> General Information -> Interactions Endpoint URL**, nhập:
   `https://<domain-vercel-cua-ban>.vercel.app/api/interactions`
   rồi nhấn **Save Changes**.

## 4. Quét tự động luân phiên 15 phút / 30 phút
Endpoint `/api/cron` tích hợp sẵn bộ điều phối luân phiên **1 lần đợi 15 phút → 1 lần đợi 30 phút → 15 phút → 30 phút...** (lưu trạng thái trong Upstash Redis) và tự động gửi thông báo ngay khi phát hiện mã mới.

Gói Vercel Hobby giới hạn Cron tích hợp 1 lần/ngày. Để kích hoạt nhịp **15p / 30p** miễn phí, hãy tạo lịch trên **cron-job.org** gọi mỗi **15 phút** (`*/15 * * * *`):
- URL: `https://<domain-vercel-cua-ban>.vercel.app/api/cron`
- Method: `GET`
- Header: `Authorization: Bearer <CRON_SECRET>`

Khi cần ép quét ngay lập tức (bỏ qua thời gian chờ), thêm `?force=1` vào URL.
Ở máy local, có thể chạy tự động theo đúng nhịp 15p / 30p bằng lệnh:
```bash
npm run dev:auto
```

## 5. Trò chuyện AI miễn phí khi tag `@Bot` (Gemini — phong cách hài hước)
Tính năng này chạy song song theo mô hình **Hybrid** bằng worker Gateway riêng (`worker/chat-bot.js`), giữ nguyên `/codes`, `/codes-all` và `/api/cron` trên Vercel.

### Bước 1: Bật Message Content Intent trên Discord
1. Vào **Discord Developer Portal → Bot → Privileged Gateway Intents**.
2. Bật **MESSAGE CONTENT INTENT** rồi nhấn **Save Changes**.

### Bước 2: Lấy Gemini API Key miễn phí
1. Truy cập `https://aistudio.google.com/apikey` và tạo API key miễn phí.
2. Điền vào `.env` (hoặc biến môi trường trên VPS/host chạy worker):
   - `DISCORD_BOT_TOKEN` (dùng chung token với bot hiện tại)
   - `GEMINI_API_KEY`
   - *(Tùy chọn)* `GEMINI_MODEL` (mặc định `gemini-3.5-flash-lite`), `GEMINI_FALLBACK_MODEL` (`gemini-3.5-flash`), `AI_ALLOWED_CHANNEL_IDS`, `AI_COOLDOWN_SEC` (`10`), `AI_DAILY_LIMIT` (`300`).

### Bước 3: Chạy AI Chat Worker
- Chạy cục bộ (đọc từ file `.env`):
```bash
npm run bot:chat
```
- Chạy trên VPS / Render / Koyeb / Fly.io (đọc từ Environment Variables của host, không cần file `.env`):
```bash
npm run start:chat
```
- Chạy kiểm thử logic AI & quota cục bộ (hoặc thêm `test:ai:live` để gọi thử Gemini thật):
```bash
npm run test:ai
npm run test:ai:live
```
- Khi dùng trên Discord, chỉ cần tag `@Bot <đoạn chat cần phân tích>` (có thể reply một tin nhắn khác rồi tag `@Bot` để bot hiểu thêm ngữ cảnh), bot sẽ phân tích và trả lời hài hước trong 1–2 câu.
