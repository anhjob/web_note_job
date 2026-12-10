# web_note_job – hướng dẫn nhanh

Tác giả: Vũ Nguyễn Hoàng Anh · 11/2026 · ver 1.0

## Cấu trúc tệp (đặt chung một thư mục)
- `index.html` – giao diện
- `style.css` – kiểu dáng, giao diện màu
- `app.js` – toàn bộ chức năng
- `bootstrap-css.js` – CSS Bootstrap (dùng cho nút Bootstrap)

Cả 4 tệp phải cùng phiên bản. Nếu thấy khung báo đỏ "lệch phiên bản", hãy chép đè đủ 4 tệp rồi bấm Ctrl+F5.

## Chạy offline
Giải nén, mở `index.html` bằng Chrome/Edge/Safari. Không cần Internet, không cần máy chủ.
Dữ liệu lưu trong trình duyệt (localStorage) trên chính máy đó; dùng 🛠 Công cụ → ⬇ Sao lưu để xuất JSON định kỳ,
hoặc ⚙ Cấu hình → chọn file lưu trữ mặc định.

## Chạy online (GitHub Pages)
1. Tạo repository, chép 4 tệp vào thư mục gốc, commit và push.
2. Settings → Pages → Branch `main` / thư mục `/ (root)` → Save.
3. Mở `https://<tên-tài-khoản>.github.io/<tên-repo>/`.
Mỗi trình duyệt/thiết bị có kho dữ liệu riêng; chuyển dữ liệu giữa các máy bằng Sao lưu → Nhập.

## Chức năng chính
- Cột trái: ＋ tạo ghi chú, 🛠 Công cụ (Chọn để xóa, Thùng rác, Sao lưu, Nhập, Nhật ký), ⚙ Cấu hình, 🎨 Giao diện (16 theme), ℹ Giới thiệu; tìm kiếm, lọc chủ đề.
- Soạn thảo: soạn bằng mã HTML; nút nổi Aa (kéo thả được; hoặc kéo bằng thanh ⠿ trên bảng; Alt+mũi tên; nhấp đúp để về góc cũ) mở nhóm nút thẻ (H1, H2, B, I, bảng, ảnh…), 🎨 Nền, 🕒 Ngày (lịch chọn ngày hoàn thành).
- Ô Mã HTML: phím **Tab** chèn 3 dấu cách (bôi đen thì thay đoạn bôi đen; Ctrl+Z hoàn tác được). Muốn rời khỏi ô bằng bàn phím: **Shift+Tab**.
- Danh sách ghi chú bên trái: mỗi ghi chú có nút ▲ ▼ (44×28 px) để chuyển lên/xuống trong nhóm chủ đề; thứ tự được giữ và đưa vào sao lưu.
- Nút 💾 Lưu (cạnh nhóm Xuất): mờ khi không có thay đổi, sáng khi có thay đổi chưa lưu; Ctrl+S cũng lưu.
- Tab 🏷 Quản lý chủ đề (bên phải Lịch làm việc): tạo, ✏ sửa tên, ẩn/hiện, 🗑 xóa chủ đề.
- Ô soạn thảo tô nền các thẻ HTML (<...>) và chú thích.
- Tab 📅 Lịch làm việc hiện số việc chưa xong sắp đến hạn; số ngày đặt ở ⚙ Cấu hình (mặc định 3).
- ⚙ Cấu hình → "Nút trong popup định dạng": ẩn/hiện nút, tự định nghĩa nút (HTML/Bootstrap), Xuất/Nhập JSON.
- 🛠 Công cụ → **Sao lưu**: một tệp JSON chứa toàn bộ dữ liệu. **Nhập / phục hồi**: *Phục hồi* (thay thế toàn bộ) hoặc *Gộp ghi chú*. Tệp sao lưu kiểu cũ vẫn nhập được.
- Xem trước: nút nổi 📑 Mục lục (kéo thả được, nhấp đúp để về mép phải); xuất .html / PDF.
- Tab 📅 Lịch làm việc: bảng công việc (No., Nội dung, Ngày hoàn thành, Đã hoàn thành, Ghi chú, Ngày ghi chú), sắp xếp theo cột, bấm Nội dung để đến đoạn trong ghi chú.
- Thùng rác (khôi phục/xóa vĩnh viễn), Nhật ký theo tuần, popup kéo/đổi cỡ/phóng to, hỗ trợ Apple Pencil.

## Giới hạn
Đã bỏ chức năng Markdown. Tên dự án: web_note_job; khóa dữ liệu trình duyệt vẫn là `ghichu-html.*`.
Sao lưu KHÔNG gồm "file lưu trữ mặc định" (quyền truy cập file gắn với máy/trình duyệt).
Nút ▲ ▼ chỉ di chuyển trong cùng một nhóm chủ đề.
Chỉ kiểm thử bằng Chromium giả lập; Safari/iPad chưa được thử trên thiết bị thật.

## Bàn phím ảo ⌨
- Nút tròn ⌨ nổi trên màn hình (mặc định góc trái dưới). Kéo để di chuyển (vị trí được nhớ), nhấp đúp để đưa về mặc định, Alt+mũi tên để nhích (giữ Shift nhích xa hơn).
- Bấm ⌨ để mở/đóng bàn phím (Esc cũng đóng). Bàn phím gõ vào ô đang được chọn (ô soạn thảo, tiêu đề, ô tìm kiếm…). Nếu chưa chọn ô nào, mặc định gõ vào ô soạn thảo.
- Ba lớp phím: ABC (⇧ một lần, bấm đúp ⇧ để khóa chữ hoa), Tiếng Việt (chữ có dấu gõ trực tiếp, không cần Telex), 123 / HTML (ký hiệu và mẫu thẻ như <p></p>, <div class="">; con trỏ tự đặt vào trong thẻ).
- ⇥ Tab chèn 3 dấu cách; ◀ ▲ ▼ ▶ Home End di chuyển con trỏ; ⌫ giữ để xóa liên tục.
- "🚫 BP hệ thống" (thử nghiệm): đặt inputmode="none" để thiết bị cảm ứng không bật bàn phím hệ thống khi chạm vào ô nhập. Có thể không có tác dụng trên một số trình duyệt/thiết bị.

## Nút nổi 🅱 Bootstrap
- Nhóm "Bootstrap" không còn nằm trong bảng Aa mà là nút tròn 🅱 riêng, mặc định ngay bên trái nút Aa.
- Kéo để di chuyển (vị trí được nhớ), nhấp đúp để về chỗ cũ, Alt+mũi tên để nhích (giữ Shift nhích xa hơn).
- Bấm 🅱 để mở menu chèn thành phần Bootstrap; menu tự canh để không tràn màn hình. Esc hoặc bấm ra ngoài để đóng.
