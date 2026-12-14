# soi. — check KOL & memecoin

Dán CA để soi narrative, bubble map holder, KOL đang cầm (kèm lãi lỗ), điểm an toàn. Bảng memecoin hot Solana / BSC / Robinhood và luồng lệnh KOL trực tiếp.

## Deploy (Vercel)
1. Import repo này trên https://vercel.com/new
2. Environment Variables: `GMGN_API_KEY` = key lấy từ https://gmgn.ai/ai
3. Deploy

Không có key GMGN trang vẫn chạy bằng DexScreener, GeckoTerminal, GoPlus và RPC công khai.

## Cấu trúc
- `index.html`: giao diện và luồng gọi dữ liệu (DexScreener, GeckoTerminal, GoPlus, GMGN, RPC).
- `js/engine.js`: lõi phân tích holder thuần, không gọi mạng. Gộp ví thành người chơi (union-find qua nguồn tiền 3 bước, chuyển token trực tiếp, pack), mức sập giá 1-(R/(R+q))², điểm 0–100, dự phóng rug, ví phụ KOL. Ý tưởng từ crawlscan và aiagentzoo (MIT).
- `js/exchanges.js`: danh sách ví sàn Solana để không nối ví qua sàn (nguồn aiagentzoo, MIT).
- `api/gmgn.js`: proxy chỉ-đọc tới GMGN OpenAPI cho bản deploy trên Vercel.
