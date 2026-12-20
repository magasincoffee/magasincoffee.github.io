# MAGASIN Coffee · kho thử cô lập
Mở index.html qua một máy chủ tĩnh cục bộ (không mở trực tiếp file:///). Giao diện thử có 5 kho, Sữa/Trân châu là nguyên liệu giả; không có quy đổi theo công thức thật. Dữ liệu trong bộ nhớ, không lưu khi tải lại.
1. Chọn Chủ cửa hàng, nhập hai nguyên liệu tại Kho tổng.
2. Chuyển kho tới CN1; đổi vai trò thử sang Quản lý CN1 và xác nhận số tốt/hư. Nhận thiếu được biểu diễn riêng; quản lý CN2 không thấy phiếu CN1.
3. Thử một đơn M hoặc L, chọn số phần Trân châu mỗi ly, xác nhận chuyển pha; cùng mã đơn không trừ tồn hai lần. Hủy trước pha hoàn tồn; hủy sau pha ghi hao hụt, không trừ lại.
4. Kiểm tồn ghi snapshot sổ/đếm/chênh lệch; không tự điều chỉnh. Chủ chọn được kho tổng và CN1–CN4.
Demo không kết nối production. Module rpc-adapter.mjs định nghĩa cách gọi API thử đã xác thực nhưng chưa được cắm vào trang; các hành động quầy trên trang chỉ là giả lập. Thử nghiệm backend và tích hợp thật cần được xác nhận riêng.