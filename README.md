# Imposter online

Game Imposter mỗi người một điện thoại. Một người tạo phòng, những người khác vào bằng mã 4 chữ hoặc quét QR. Thảo luận và vote diễn ra ngoài đời; chủ phòng ghi ai bị loại, người bị loại tự gõ từ đoán trên máy mình, app lo chia thẻ và tính thắng thua.

- `index.html`: bản online, mỗi người một máy (một file, không cần build).
- `local.html`: bản chơi trên một máy, chuyền tay để xem thẻ. Không cần mạng hay Redis.
- `api/room.js`: API duy nhất. Server giữ toàn bộ vai trò và từ khóa; mỗi máy chỉ nhận thẻ của chính mình.
- `data/bank.json`: bộ từ khóa dùng chung cho cả hai bản, mỗi dòng `[chủ đề, từ 1, từ 2, gợi ý Classic, nhóm, chỉ Classic (1/0)]`. Nhóm là Đời thường, Giới trẻ, Người thật hoặc 18+.

## Đưa lên Vercel

1. Vào [vercel.com/new](https://vercel.com/new), chọn **Import** repo này. Framework Preset: **Other**. Không cần lệnh build. Bấm **Deploy**.
2. Trong project vừa tạo, mở tab **Storage** → **Create Database** → chọn **Upstash for Redis** (gói Free). Primary Region: **Singapore (ap-southeast-1)**, để trống Read Regions (API đã được đặt chạy ở Singapore `sin1` trong `vercel.json`). Rồi **Connect** vào project này.
   Vercel tự thêm biến môi trường `KV_REST_API_URL` và `KV_REST_API_TOKEN`.
3. Mở tab **Deployments** → bấm **Redeploy** bản mới nhất để API nhận biến môi trường.
4. Mở link `…vercel.app`, tạo phòng. Nếu vẫn thấy cảnh báo "chưa kết nối Redis", kiểm tra lại bước 2–3.

Không có Redis, API vẫn chạy nhưng lưu phòng trong bộ nhớ tạm của server, phòng có thể mất bất cứ lúc nào. Chỉ dùng để thử.

Phòng tự hết hạn sau 6 giờ không có thay đổi.

## Chạy thử trên máy

```bash
npm i -g vercel
vercel dev
```

## Luật đã cài

- Mode **Classic** (Imposter biết vai, nhận một từ gợi ý) và **Unaware Imposter** (hai từ gần nhau, nhóm thiểu số không biết mình là Imposter).
- **Mr. White**: phe độc lập, không có từ khóa, luôn được đoán từ khóa khi bị vote ra; thắng nếu đoán đúng hoặc sống tới hai người cuối.
- Imposter được đoán từ khóa khi bị vote ra: bật/tắt.
- Popup khi bị loại: công khai vai trò, hoặc giữ kín (chỉ dùng được khi không ai được đoán).
- Dân thường luôn phải đông hơn Imposter lúc bắt đầu.
- Vote: công khai (chốt xong thấy ai vote ai), ẩn danh (chỉ thấy số phiếu), hoặc ngoài đời (chủ phòng ghi). Hòa phiếu: vote lại giữa những người hòa, hoặc bỏ qua vòng đó.
- Thẻ luôn hiện chủ đề kèm từ khóa hoặc gợi ý (Mr. White không có).
- Gói 18+ và Người thật mặc định tắt, chủ phòng bật trong phần Luật. Ván Unaware tự bỏ các cặp "chỉ Classic" (hai từ gần như cùng nghĩa).
- Bàn chơi luôn hiện tổng số mỗi vai; số còn lại chỉ hiện khi ván công khai vai trò người bị loại.
- Imposter thắng khi số Imposter còn sống ≥ số Dân thường còn sống; Dân thường thắng khi hết Imposter.
