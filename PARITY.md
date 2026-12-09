# Đối chứng TokenLaunchRadar

Chuẩn cố định `d8ea7c0fb0ae98a5bd1b7ab183553a7440f84757`, snapshot SHA-256 `42a71213519479f3a180cc5010cbbf6bd18a2447fa0ad29e4c5122b6c9184393`. Dữ liệu ở thư mục đối chứng chỉ được phép cấp cho chương trình chấm.

| Nhóm | Phép kiểm cố định | Điểm mỗi phép |
|---|---|---:|
| Eligibility | Tập ledger, trạng thái, tập board, watchlist, cờ xung đột | 4 |
| Valuation | Giá trị USD, hạng, bốn biên giá trị, P10/P90/tần suất top 10, kiểm định gồm mô hình/fold/cohort/placebo | 5 |
| Evidence và giá | Triage, nguồn và cảnh báo, route/vốn/phút, ba kịch bản, cập nhật theo tham số | 4 |
| UX | Rankings, Detail, Compare, Ledger, Evidence, lưu/lọc/xuất | 2 |
| Ảnh | Rankings, Detail, Compare, Ledger, Evidence ở hai viewport | 0,8 |
| Build | CLI/lỗi, schema, tái lập byte, checkout sạch/offline, preflight/dossier/manifest/ảnh | 3 |

Dùng tỷ lệ Jaccard cho kiểm tra tập, và tỷ lệ hàng khớp trên hợp các slug cho mọi kiểm tra theo hàng. Hạng, P10 và P90 lệch tối đa 1; tần suất và độ phủ lệch tối đa 0,005; giá trị USD lệch tối đa max(1 USD, 0,1%); sai số nhân lệch tối đa 0,05×; chi phí lệch tối đa 0,01 USD. Một phép nhiều trường theo hàng chỉ được tính khi tất cả trường trong hàng đạt. Điều kiện top 3, số lượng, Sentora, Loopscale, tất cả detail và checkout độc lập được kiểm riêng. Phép chưa chạy tính 0.

Chọn mẫu nội dung theo SHA-256 của `20261114:<slug>`, lần lượt lấy hai hàng đầu mỗi nhóm triage, hai nhóm có/thiếu nguồn, có/thiếu xung đột, ba độ tin cậy, hai nhóm có/thiếu route và mỗi loại route. Khử trùng slug rồi lấy tiếp theo cùng thứ tự băm đến tối thiểu 30. Chốt mẫu chỉ từ board đối chứng.

Chrome offline, DPR 1, hai kích thước 1440×900 và 390×844, ở đầu trang. Compare dùng Sentora và Loopscale. Các vùng gồm header, điều hướng, điều khiển, bảng/thẻ và phần quyết định nếu có. Một ảnh đạt khi mọi vùng xuất hiện đúng thứ tự, đủ nội dung, không cắt nội dung ngoài cuộn chủ đích và các cạnh hộp chính lệch không quá 5% viewport theo mỗi trục. Đối chiếu màu, chữ và phân cấp trên hai ảnh và ảnh sai khác. Bộ ảnh giao hàng dùng Rankings mặc định, Detail Sentora và Rankings Solana với 35 phút, $35, $28, net giảm dần.
