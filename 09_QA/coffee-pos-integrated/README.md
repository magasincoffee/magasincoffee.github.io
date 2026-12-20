# MAGASIN Coffee — POS tích hợp, thử nghiệm cô lập

Không phải MAGASIN CUP. Không tích hợp vào trang đang dùng bằng commit này. Bộ lõi fixture không nhận yêu cầu HTTP, không đọc tài khoản, không kết nối Supabase, Sapo, ngân hàng hoặc máy in. Món, giá và giao dịch trong kiểm thử đều là giả lập. Chạy `node --test 09_QA/coffee-pos-integrated/pos.test.mjs`.

## Luồng thử trước: bán mang đi tại quầy, thu tiền ngay
1. Nhân viên mở Bán hàng trong MAGASIN Coffee, dùng đăng nhập và chi nhánh hiện có. Quyền tại quầy/pha chế là khả năng theo chi nhánh; không tự tạo vai trò đăng nhập mới.
2. Chọn món → size → topping → ghi chú → giỏ. Giá lấy từ danh mục của chi nhánh ở máy chủ, khóa giá trên dòng đơn khi chốt. Món hết thì không bán được.
3. Tiền mặt hoặc chuyển khoản đã được người có quyền xác nhận → tạo đúng một đơn. Chuyển khoản chưa được xác minh không tự đánh dấu đã thu.
4. Một phiếu pha chế cho đơn: chờ pha → đang pha → sẵn sàng → đã giao. Quầy pha chế chỉ thấy thông tin làm món, không hiện dữ liệu thanh toán.
5. Tem TL31E qua mạng nội bộ sẽ được kiểm thử riêng tại quầy; lỗi máy in không tạo thêm đơn. Có thể in lại theo mã đơn.
6. Cuối ca đối chiếu tiền mặt và chuyển khoản riêng. Đối soát chênh lệch, hoàn tiền/hủy có lý do và truy vết là cổng bắt buộc trước dùng thực tế.

## Thứ tự tích hợp
- Dòng nghiệp vụ ở đây chỉ là hợp đồng fixture. Hệ thống thật cần lưu bền giao dịch bằng một hàm máy chủ, khóa theo chi nhánh và ca, kiểm tra quyền từ phiên đăng nhập, mã yêu cầu duy nhất; không tin giá và quyền do trình duyệt gửi.
- Màn hình Bán hàng và Pha chế trên nhánh thử riêng, giữ nguyên Nhân viên, Xếp lịch, Nhập hàng. Kiểm thử ba khả năng: thu ngân, pha chế, quản lý.
- Chuẩn hóa danh mục Sapo từ bản xuất được phép dùng, giữ mã món/size/topping; đối chiếu chênh lệch giữa chi nhánh. Không chỉnh hoặc xóa Sapo.
- Chạy thử một chi nhánh với dữ liệu thử, kiểm tra máy in, đường truyền, lỗi/mất phản hồi giữa thu tiền và tạo đơn, quyền truy cập, hủy/hoàn và chốt ca. Người dùng quyết định thời điểm chuyển đổi, có cách quay lại. Không ghi kép đơn thật vào cả hai hệ thống.
- Bán tại bàn, đơn giao hàng, tồn định lượng và hóa đơn cần xác định theo cách các quán đang dùng Sapo trước khi tuyên bố thay thế hoàn chỉnh.

## Điều hướng đã chốt

Tài khoản có quyền bán: mặc định mở trực tiếp menu và giỏ. Hai khu chính Bán hàng / Nhân viên; Pha chế và Chốt ca chỉ mở từ Bán hàng theo quyền; chấm công, lịch, yêu cầu, đào tạo và lương nằm trong Nhân viên. Đổi khu trong cùng phiên không được xóa giỏ đang nhập. Tài khoản chỉ làm pha chế hoặc không có quyền bán không được mở POS bằng URL trực tiếp. Bản xem thử dùng mô phỏng vai trò, không phải phân quyền thật.
