# MAGASIN Coffee: thử việc (bản thử cách ly)

Chạy máy chủ tĩnh tại thư mục gốc repo, mở `/09_QA/coffee-probation-ui/`. Mọi hồ sơ, tên và thao tác chỉ là dữ liệu giả trong bộ nhớ trình duyệt, không gửi mạng; tải lại toàn trang để trở về dữ liệu mẫu. Không đổi quyền thật, ca, đơn, menu, lương, Sapo hay Supabase.

- **Quản lý CN 1** giao lộ trình, ngày đánh giá và người kèm; xác nhận thực hành hoặc gửi đề xuất kết quả sau đánh giá.
- **Nhân viên mới** chỉ thấy phiếu của mình; báo hoàn thành từng hạng mục.
- **Người kèm** chỉ thấy hồ sơ được giao; xác nhận/yêu cầu làm lại hạng mục đã gửi.
- **Chủ cửa hàng** lọc theo chi nhánh, ưu tiên hồ sơ quá hạn hoặc đang chờ, xem diễn tiến và ghi nhận quyết định. Quyết định không tự đổi trạng thái hồ sơ nhân sự chính thức hoặc lương.
- **Hiện chưa triển khai** liên kết điều hướng thật, bản đăng nhập thật, mẫu đào tạo quản trị được, hoặc báo cáo vận hành ngoài thử việc.

`probation.mjs` nhận adapter có dạng `rpc(op,payload)`. `rpc-adapter.mjs` dùng phiên Supabase của WebApp khi được đưa vào host đã xác thực như một thay đổi riêng. Backend quyết định actor/quyền; khung thử chỉ dùng `demo.mjs`.
