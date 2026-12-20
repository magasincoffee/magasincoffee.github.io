# Kiểm thử liên vai trò trên môi trường cách ly

Bản tích hợp là **chứng minh luồng**, không phải bản cài đặt cho quán. Workflow `Coffee probation integrated trial (PG17)` tạo cơ sở dữ liệu tên `coffee_probation_qa` trên 127.0.0.1, dựng các hồ sơ giả, chạy kiểm thử SQL, rồi dùng Chromium mở giao diện thật trong một máy chủ loopback. Các truy cập ngoài loopback do trình duyệt thực hiện đều bị chặn.

| Bước | Kiểm thử |
|---|---|
| Chủ cửa hàng | Đọc đủ bốn chi nhánh; chỉ chốt hồ sơ được đề xuất; quyết định và lịch sử còn khi mở trình duyệt mới. |
| Quản lý | Chỉ thấy chi nhánh được giao; giao checklist và người kèm; không chọn được kết quả Đạt khi còn việc chưa xác nhận; gửi đề xuất khi hoàn thành. |
| Nhân viên | Chỉ thấy hồ sơ của mình; gửi từng việc; xem kết quả mà không thấy ghi chú riêng. |
| Người kèm | Xác nhận/yêu cầu làm lại; không còn quyền xem hồ sơ đã kết thúc. |
| Người ngoài phạm vi | Quản lý chi nhánh khác không đọc được hồ sơ/lịch sử; kế toán không được đọc. |

Cầu nối mở `psql` dưới vai trò `authenticated`, cài ID nhân vật giả riêng theo từng yêu cầu, và gọi đúng `public.coffee_probation_v1` qua adapter giao diện. Cầu nối **không phải máy chủ cho môi trường thật**; không dùng cho WebApp hoặc Supabase đang chạy. Bản production cần kiểm thử đăng nhập và quyền dữ liệu thật bằng bộ tài khoản thử, đồng ý riêng trước khi áp dụng lược đồ, gắn điều hướng và mở cho nhân viên sử dụng.
