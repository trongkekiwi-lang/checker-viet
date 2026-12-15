# soi. — check KOL & memecoin

Dán CA để soi narrative, bubble map holder, KOL đang cầm (kèm lãi lỗ), điểm an toàn. Bảng memecoin hot Solana / BSC / Robinhood và luồng lệnh KOL trực tiếp.

## Deploy (Vercel)
1. Import repo này trên https://vercel.com/new
2. Deploy (key GMGN đã có sẵn trong `js/api.js`, đổi trong nút ⚙ trên trang nếu cần)

Không có key GMGN trang vẫn chạy bằng DexScreener, GeckoTerminal, GoPlus và RPC công khai.

## Cấu trúc
- `index.html`: khung trang. `css/app.css`: giao diện tối.
- `js/util.js`: tiện ích chung (DOM, định dạng số, lưu trữ).
- `js/api.js`: mọi lời gọi mạng. GMGN gọi thẳng từ trình duyệt (GMGN cho phép CORS), có hàng đợi ưu tiên và rate limit đồng bộ theo `X-RateLimit-Remaining`; nếu GMGN khoá key tạm thời, trang tự chuyển sang DexScreener + GoPlus.
- `js/engine.js`: lõi phân tích holder thuần. Gộp ví thành người chơi (nguồn tiền 3 bước, chuyển token, pack), mức sập giá 1-(R/(R+q))², điểm 0–100, dự phóng rug, ví phụ KOL. Ý tưởng từ crawlscan và aiagentzoo (MIT).
- `js/verdict.js`: gộp tín hiệu 6 mảng (hợp đồng, giao dịch, người cầm, dev, cộng đồng, KOL) thành kết luận xanh/vàng/đỏ + 3 lý do.
- `js/report.js`: soi một CA và vẽ báo cáo. `js/share.js`: ảnh chia sẻ 1200×675.
- `js/app.js`: bảng hot, luồng KOL, watchlist, cảnh báo (trình duyệt + Telegram), danh sách KOL.
- `js/exchanges.js`: danh sách ví sàn Solana (nguồn aiagentzoo, MIT).
- `api/gmgn.js`: proxy chỉ-đọc cũ, không còn bắt buộc.

Cảnh báo chỉ chạy khi trang đang mở. Muốn nhận 24/7 cần một server hoặc cron riêng.

## Narrative trên X (tuỳ chọn)
`api/narrative.js` đọc bài trên X về token và tóm tắt narrative. Đặt trong Vercel → Settings → Environment Variables rồi Redeploy:
- `XAI_API_KEY`: key Grok tại https://console.x.ai (nguồn chính, dùng công cụ x_search). Tuỳ chọn `XAI_MODEL` (mặc định `grok-4.7`).
- `TWITTERAPI_IO_KEY`: key tại https://twitterapi.io (dùng khi chưa có hoặc khi Grok lỗi). Có thể dán nhiều key, cách nhau bởi dấu phẩy, web tự xoay vòng.
Kết quả mỗi token được cache 10 phút.

## Gói Thường và Premium ($88/tháng)

Chưa đặt `PREMIUM_SECRET` thì mọi tính năng đều mở (chưa thu phí). Muốn bắt đầu thu phí, vào Vercel → Settings → Environment Variables:

| Biến | Giá trị |
|---|---|
| `PREMIUM_SECRET` | chuỗi ngẫu nhiên dài, giữ bí mật (đổi chuỗi này là mọi token cũ mất hiệu lực) |
| `PAY_WALLET` | ví Solana nhận USDC/SOL |
| `PAY_USD` | giá mỗi tháng, mặc định 88 |
| `PREMIUM_CODES` | không bắt buộc: mã tặng hoặc bán tay, dạng `MA1:30,MA2:7` (mã:số ngày) |

Thanh toán: khách chuyển USDC hoặc SOL tới `PAY_WALLET`, dán mã giao dịch, `/api/pay` đọc giao dịch trên chuỗi và cấp token Premium hết hạn đúng 30 ngày sau giờ giao dịch (chuyển nhiều tháng thì cộng đủ tháng). Không cần cơ sở dữ liệu.

Narrative X đầy đủ được khoá ở server (người dùng thường chỉ nhận bản hé lộ). Các phần khác khoá ở giao diện.
