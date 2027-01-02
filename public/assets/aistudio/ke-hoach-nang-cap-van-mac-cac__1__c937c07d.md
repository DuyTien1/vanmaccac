# Kế hoạch nâng cấp Vân Mặc Các — Tàng Kinh Các đọc chuyên, dịch thuật & biên tập chính xác

Ngày lập: 02/01/2027
Căn cứ: đánh giá trực tiếp https://vanmaccac.vercel.app/ (trước/sau đăng nhập Admin) + kiểm tra mobile/PWA cùng ngày.
Định vị chốt: **thư phòng cá nhân + công xưởng biên dịch AI**, không chạy theo portal truyện đại chúng. Ba trụ: Đọc chuyên — Dịch chính xác — Biên tập kiểm soát được.

Hiện trạng tóm tắt: 11 tác phẩm, thống kê hiển thị 10.187 chương, 47% đã dịch; lõi đọc + biên dịch ~80–85% cho cá nhân/nhóm nhỏ; sẵn sàng mở công cộng ~55–65%. PWA có nền tảng thật (manifest + Workbox service worker), offline chương chưa chứng minh được; chưa test trực quan mobile 390×844.

---

## Nguyên tắc xuyên suốt

1. **Một nguồn sự thật:** mọi con số (tổng chương raw/đã dịch/chờ dịch/đã đọc) tính từ một API/định nghĩa duy nhất; không màn hình nào tự tính riêng.
2. **Truyện nghìn chương là mặc định:** mọi danh sách chương phải phân trang/ảo hóa; không nạp toàn bộ vào DOM.
3. **Không phá dữ liệu:** mọi thao tác xóa/thay thế/dịch lại phải có xác nhận, xem trước, hoàn tác hoặc thùng rác.
4. **Chất lượng dịch đo được:** mỗi chương dịch xong có điểm kiểm tra tự động; không dựa vào cảm tính.
5. **Mobile-first cho đọc, desktop-first cho biên dịch:** độc giả mobile chỉ thấy việc đọc; công xưởng biên dịch nằm sau menu quản trị.
6. **Mỗi đợt xong phải nghiệm thu bằng tiêu chí đo được** (mục "Nghiệm thu" của từng hạng mục), không nghiệm thu bằng cảm giác.

Định nghĩa số liệu chuẩn (dùng cho toàn hệ thống):
- `total_raw`: số chương có nội dung gốc Hán.
- `total_translated`: số chương có bản dịch và trạng thái ≥ "đã dịch".
- `pending`: `total_raw − total_translated`.
- `reviewed`: số chương trạng thái "đã duyệt".
- Mọi số hiển thị kèm thời điểm cập nhật; số ở footer/sidebar/thẻ truyện/thống kê/sao lưu phải khớp nhau tại cùng thời điểm.

---

# ĐỢT 1 — NỀN MÓNG (bắt buộc)

Mục tiêu đợt: số liệu đáng tin, tải nhanh với truyện 2.000+ chương, Admin/API key an toàn, không bấm nhầm phá dữ liệu, dịch có kiểm soát chất lượng, đọc mobile và offline làm thật.
Ước lượng tổng: 4–6 tuần làm bán thời gian cho 1 người (chi tiết từng mục bên dưới).

## 1.1 Một nguồn sự thật cho số liệu + kiểm tra toàn vẹn dữ liệu
- **Vấn đề:** footer/sidebar/thẻ/thống kê/sao lưu hiện lần lượt 0 / 2.268 / 5.881 / 10.187 chương; sao lưu ghi local chỉ 5/5.881 chương đã dịch trong khi thống kê nói 47%.
- **Cách làm:**
  - Định nghĩa 4 chỉ số chuẩn ở trên; tạo một endpoint/ hàm tính duy nhất (ví dụ `GET /stats/summary`, `GET /novels/{id}/stats`) trả kèm `updated_at`; mọi màn hình chỉ hiển thị, không tự đếm.
  - Phân biệt rõ dữ liệu **local** và **cloud** ở màn hình sao lưu: hiện riêng "local: X chương, cloud: Y chương, lần đồng bộ cuối: ..."; trước khi khôi phục phải hiện diff (sẽ ghi đè bao nhiêu chương/truyện) và bắt xác nhận.
  - Trang "Kiểm tra toàn vẹn": liệt kê chương trùng số, thiếu số, có raw chưa dịch, có dịch mất raw, tiêu đề còn Hán tự, chương rỗng; mỗi dòng bấm được để tới đúng chương sửa.
  - Chuẩn hóa số chương: mỗi chương có `chapter_no` nguyên duy nhất trong truyện; tiêu đề hiển thị tách khỏi số chương; chương (1/2)(2/2) gộp hoặc đánh số phụ rõ ràng.
- **Nghiệm thu:** mở 5 màn hình bất kỳ cùng lúc, số liệu khớp nhau; trang toàn vẹn chạy trên 11 truyện cho danh sách lỗi thật; khôi phục sao lưu luôn hiện diff trước khi chạy.
- **Công sức:** 4–6 ngày. **Phụ thuộc:** làm đầu tiên, các mục sau dựa vào định nghĩa này.

## 1.2 Hiệu năng danh sách chương + tải đầu
- **Vấn đề:** tải đầu skeleton >10 giây; dropdown nạp 2.036 chương; trang rà soát/dịch hàng loạt nạp danh sách chương rất lớn; precache PWA kéo cả chunk thống kê/dịch.
- **Cách làm:**
  - Mục lục chương: virtual list + tìm theo số/tên + nhảy tới số chương + lọc đã dịch/chưa dịch/đã duyệt; chỉ tải metadata (số, tiêu đề, trạng thái), nội dung tải khi mở chương.
  - API chương phân trang (ví dụ 100 chương/trang) cho rà soát và dịch hàng loạt; chọn khoảng chương bằng nhập số từ–đến thay vì tick từng dòng trong danh sách khổng lồ.
  - Code-splitting theo route: vỏ đọc (thư viện + reader) tải trước; module dịch/thống kê/quản trị tải lười khi mở. Service worker chỉ precache vỏ đọc + font + icon; bìa dùng runtime cache như hiện tại.
  - Skeleton có tiến trình thật (đang tải thư viện/chương) thay vì "0 tác phẩm" gây hiểu nhầm là mất dữ liệu.
- **Nghiệm thu:** mở truyện 2.036 chương, mục lục hiện <1 giây sau khi có dữ liệu metadata; cuộn mục lục không đơ; tải đầu trên mạng 4G giả lập hiện nội dung thư viện <3 giây; bundle vỏ đọc giảm rõ rệt (đo bằng build report).
- **Công sức:** 5–8 ngày. **Phụ thuộc:** 1.1 (metadata trạng thái chương).

## 1.3 Bảo mật Admin và API key
- **Vấn đề:** mật khẩu tối thiểu 6 ký tự cho tài khoản toàn quyền; chưa thấy 2FA/audit log/quản lý phiên; nút kéo khóa API về localStorage; model dự phòng cùng nhà cung cấp/model với model chính.
- **Cách làm:**
  - Mật khẩu tối thiểu 12 ký tự; bật 2FA (TOTP) hoặc passkey cho Admin; khóa đăng nhập sau N lần sai.
  - Audit log: ghi ai làm gì lúc nào (đăng nhập, xóa chương/truyện, dịch hàng loạt, đổi cấu hình AI, khôi phục sao lưu); trang xem log cho Admin tối cao.
  - Quản lý phiên: xem thiết bị đang đăng nhập, đăng xuất từ xa.
  - API key chỉ lưu phía server (mã hóa khi lưu), giao diện chỉ hiện 4 ký tự cuối; **bỏ** tùy chọn đưa khóa xuống localStorage, hoặc giữ sau cảnh báo mạnh + xác nhận 2 lớp và tự xóa khi đăng xuất. Khuyến nghị bỏ hẳn.
  - Failover thật: model dự phòng khác nhà cung cấp (ví dụ chính một nhà, dự phòng nhà khác), có nút "kiểm tra kết nối" cho từng nhà và ghi log khi chuyển dự phòng.
- **Nghiệm thu:** tài khoản Admin bật được 2FA; mọi thao tác phá dữ liệu xuất hiện trong audit log; tìm trong localStorage/DevTools không thấy khóa API dạng rõ; tắt model chính giả lập thì hệ thống chuyển dự phòng và báo rõ.
- **Công sức:** 4–7 ngày. **Phụ thuộc:** không, làm song song 1.1 được.

## 1.4 Tách chế độ Đọc / Biên dịch + hoàn tác
- **Vấn đề:** thanh công cụ đọc ~25 điều khiển/3 hàng trộn Xóa chương, Tìm & Thay toàn truyện, Dịch AI ngay cạnh thao tác đọc.
- **Cách làm:**
  - Chế độ Đọc (mặc định cho mọi người, kể cả Admin): chỉ chương trước/sau, mục lục, cài đặt chữ/nền, dấu trang, nghe truyện, song ngữ/bản gốc. Cài đặt đọc gom vào một panel.
  - Chế độ Biên dịch (bật chủ động, chỉ tài khoản có quyền): hiện công cụ dịch/rà soát/tìm & thay/xóa; có banner màu khác để biết đang ở chế độ nguy hiểm.
  - Mọi thao tác phá dữ liệu: xác nhận ghi rõ phạm vi ("Xóa chương 1445 của Tiên Phàm Phân Giới?"), thùng rác giữ 30 ngày, undo cho tìm & thay và dịch lại (giữ bản trước khi thay).
  - Tìm & Thay toàn truyện bắt buộc xem trước diff (bao nhiêu chương, đoạn nào đổi) rồi mới chạy.
- **Nghiệm thu:** mở chương ở chế độ Đọc không thấy nút xóa/dịch; xóa chương khôi phục được từ thùng rác; tìm & thay không chạy khi chưa xem diff.
- **Công sức:** 3–5 ngày. **Phụ thuộc:** 1.3 (phân quyền theo chế độ).

## 1.5 Từ điển bắt buộc + kiểm tra chất lượng sau dịch
- **Vấn đề:** từ điển thuật ngữ 0 mục; tên nhân vật dao động; còn cụm chưa dịch; giới thiệu còn ký tự Hán.
- **Cách làm:**
  - Từ điển theo truyện (tên riêng, địa danh, pháp bảo, thuật ngữ) được nạp bắt buộc vào prompt dịch; chương dịch xong tự kiểm tra:
    - còn ký tự Hán trong bản dịch (trừ phần cố ý giữ) → gắn cờ;
    - tên riêng lệch từ điển hoặc xuất hiện nhiều biến thể → gắn cờ;
    - độ dài bản dịch bất thường so với raw (quá ngắn = nghi dịch thiếu đoạn) → gắn cờ;
    - còn dấu ngoặc lạ/ký tự chưa dịch → gắn cờ.
  - Trạng thái chương: `raw → đã dịch → đã rà soát → đã duyệt`; chương có cờ lỗi vào **hàng đợi rà soát** xếp theo mức lỗi, sửa xong mới chuyển "đã rà soát".
  - Từ điển tự học: trích ứng viên tên riêng từ raw (tần suất + viết hoa sau dịch), gợi ý thêm vào từ điển; áp dụng nhất quán toàn truyện bằng tìm & thay có diff (dùng 1.4).
  - Rà soát metadata (tên truyện, giới thiệu, tiêu đề chương) bằng cùng bộ kiểm tra Hán tự.
- **Nghiệm thu:** dịch thử 20 chương, hệ thống gắn cờ đúng các chương còn Hán tự/tên lệch; hàng đợi rà soát lọc được theo loại lỗi; % chương còn Hán tự đo được theo truyện.
- **Công sức:** 6–10 ngày. **Phụ thuộc:** 1.1 (trạng thái chương), 1.4 (diff/undo).

## 1.6 Reader mobile tối giản + test thiết bị thật
- **Vấn đề:** chưa test trực quan 390×844; thanh công cụ 25 điều khiển là rủi ro lớn nhất trên điện thoại; bottom nav có thể che nội dung; vùng chạm chưa đo.
- **Cách làm:**
  - Reader mobile: thanh trên tối giản (quay lại, tên chương, mục lục, cài đặt), thanh dưới chương trước/sau + dấu trang; chạm giữa màn hình ẩn/hiện thanh công cụ; mọi công cụ biên dịch vào menu "Biên dịch".
  - Test trên thiết bị thật (hoặc emulation chuẩn) ở 360/390/430px cho 5 màn: Tàng Kinh Các, tìm/lọc, chi tiết, đọc chương, thống kê/dịch hàng loạt; sửa tràn ngang, bottom nav che nội dung (thêm padding đáy), vùng chạm tối thiểu 44px, chữ phụ tối thiểu 12–13px và đủ tương phản.
  - Thống kê/Dịch hàng loạt bản mobile rút gọn: xem tiến độ, tạm dừng/tiếp tục, lỗi gần nhất; cấu hình sâu ẩn sau "Mở bản đầy đủ (nên dùng máy tính)".
- **Nghiệm thu:** checklist 5 màn × 3 khổ máy đều đạt: không cuộn ngang, không che nội dung, nút bấm trúng bằng ngón cái, đọc chương không bị thanh công cụ chiếm quá ~15% màn hình khi đang đọc.
- **Công sức:** 4–7 ngày (gồm sửa lỗi phát sinh). **Phụ thuộc:** 1.2, 1.4.

## 1.7 Offline chương làm thật
- **Vấn đề:** manifest hứa "Đọc Truyện Tiên Hiệp Offline" nhưng service worker chưa cache nội dung chương; chưa chứng minh đọc offline.
- **Cách làm:**
  - Nút "Tải để đọc offline" theo chương/khoảng chương/trọn truyện; hiện trạng thái đã tải, dung lượng chiếm, xóa bản tải.
  - Lưu nội dung chương vào IndexedDB (hoặc Cache API) kèm metadata; khi offline, thư viện hiện rõ truyện/chương nào đọc được; tiến độ đọc/dấu trang ghi local và đồng bộ lại khi có mạng (xử lý xung đột: lấy mốc đọc xa hơn).
  - Giới hạn dung lượng và cảnh báo khi gần đầy; tự gợi ý xóa truyện đã đọc xong.
- **Nghiệm thu:** bật chế độ máy bay: mở được chương đã tải, chuyển chương kế tiếp trong khoảng đã tải, đóng/mở lại app vẫn giữ vị trí; tắt máy bay thì tiến độ đồng bộ lên.
- **Công sức:** 5–8 ngày. **Phụ thuộc:** 1.2 (tách vỏ đọc), 1.6 (UX mobile).

**Mốc nghiệm thu Đợt 1:** số liệu khớp mọi màn hình; truyện 2.000+ chương mở mục lục <1 giây; Admin có 2FA + audit log, không khóa API trong trình duyệt; chế độ Đọc không còn nút phá dữ liệu; dịch mới đều qua kiểm tra tự động và hàng đợi rà soát; đọc mobile 390px đạt checklist; tắt mạng vẫn đọc được chương đã tải.

---

# ĐỢT 2 — ĐỌC CHUYÊN (nên làm, sau Đợt 1)

Mục tiêu đợt: độc giả vào đọc như một tàng kinh các thật — tìm được truyện, theo dõi được, chia sẻ được, cài app được.
Ước lượng tổng: 3–5 tuần bán thời gian.

## 2.1 Trang chi tiết truyện riêng
- Mục lục phân trang + tìm chương + nhảy số; chương mới nhất và thời gian cập nhật; trạng thái hoàn thành/đang ra; Đọc tiếp chương X và Đọc từ đầu tách bạch; theo dõi truyện; chia sẻ; truyện liên quan cùng thể loại.
- Nghiệm thu: từ trang chủ vào chi tiết rồi tới đúng chương muốn đọc trong ≤3 chạm; nút Đọc tiếp ghi rõ số chương.
- Công sức: 3–5 ngày.

## 2.2 URL sạch + SEO/chia sẻ
- URL dạng `/truyen/{slug}` và `/truyen/{slug}/chuong-{n}`; title/meta description/Open Graph riêng theo truyện/chương (bìa làm ảnh chia sẻ); sitemap; canonical; trả 404 thật cho file/route không tồn tại (hiện /manifest.json và /service-worker.js trả vỏ SPA gây nhầm lẫn).
- Nghiệm thu: dán link chương vào Facebook/Zalo hiện đúng tên truyện/chương + bìa; Google index được trang truyện (kiểm tra bằng công cụ kiểm tra URL).
- Công sức: 3–6 ngày (tùy mức render phía server/prerender).

## 2.3 Theo dõi, thông báo, lịch sử đọc
- Theo dõi truyện → thông báo khi có chương dịch mới (trong app trước, email/push sau); lịch sử đọc dạng timeline; tủ "Đang theo dõi/Yêu thích" tách khỏi toàn bộ thư viện; thống kê thời gian đọc cá nhân.
- Nghiệm thu: dịch xong chương mới, tài khoản theo dõi nhận thông báo; lịch sử hiện đúng thứ tự đọc gần nhất.
- Công sức: 4–7 ngày.

## 2.4 Bìa và trình bày thư viện
- Bìa thật cho 11 truyện hiện có; quy chuẩn bìa tự tạo (màu theo thể loại, chữ đẹp, không trống); khu "Mới dịch hôm nay/tuần này" và bộ sưu tập biên tập ở trang chủ thay cho khoảng trống portal.
- Nghiệm thu: kệ sách không còn bìa trống/placeholder xấu; trang chủ trả lời được "hôm nay đọc gì mới".
- Công sức: 2–4 ngày + thời gian làm bìa.

## 2.5 Hoàn thiện PWA
- Nút "Cài ứng dụng" trong giao diện + hướng dẫn iOS Add to Home Screen; kiểm tra icon maskable safe zone; meta theme-color đổi theo giao diện sáng/tối; screenshot trong manifest cho hộp thoại cài đặt; kiểm tra cài thật trên Android và iOS.
- Nghiệm thu: cài được từ trình duyệt điện thoại, icon không bị cắt viền, mở app vào thẳng thư viện/đọc tiếp.
- Công sức: 2–3 ngày.

## 2.6 Biên tập nâng cao
- Version chương: mỗi lần dịch lại/sửa tay lưu một phiên bản, xem diff, rollback.
- Báo lỗi bản dịch theo đoạn cho độc giả → đổ vào hàng đợi rà soát của Đợt 1.
- Thống kê chất lượng dịch theo model/prompt: % chương còn Hán tự, tỉ lệ phải dịch lại, chi phí token theo truyện.
- Nghiệm thu: dịch lại một chương, so sánh được bản cũ/mới và quay lui trong 1 chạm; báo lỗi của độc giả xuất hiện trong hàng đợi rà soát kèm ngữ cảnh đoạn.
- Công sức: 5–9 ngày.

**Mốc nghiệm thu Đợt 2:** độc giả mới vào site tìm được truyện, đọc tiếp đúng chỗ, theo dõi và nhận thông báo chương mới, chia sẻ link chương đẹp, cài PWA và đọc offline; biên tập viên rollback được mọi lần dịch lại.

---

# ĐỢT 3 — MỞ RỘNG (chỉ làm khi Đợt 1–2 xong và có độc giả thật)

Ước lượng tổng: 3–6 tuần tùy phạm vi chọn.

## 3.1 Cộng đồng (chỉ nếu quyết mở công cộng)
- Bình luận theo chương có kiểm duyệt, đánh giá sao, hồ sơ độc giả; chống spam và báo cáo vi phạm.
- Điều kiện tiên quyết: có người kiểm duyệt và quy tắc cộng đồng; chưa có thì không mở.
- Công sức: 7–14 ngày.

## 3.2 Khám phá truyện
- Gợi ý theo thể loại/lịch sử đọc, bảng "đang được đọc nhiều", bộ sưu tập theo chủ đề; chỉ có ý nghĩa khi thư viện lớn hơn vài chục truyện.
- Công sức: 4–8 ngày.

## 3.3 Tối ưu trải nghiệm đọc sâu
- Chế độ đêm tự động theo giờ, khóa xoay màn hình khi đọc, hẹn giờ tắt TTS, điều khiển TTS theo đoạn, đồng bộ vị trí nghe/đọc.
- Công sức: 3–6 ngày.

## 3.4 Vận hành và tăng trưởng
- Sao lưu tự động theo lịch + kiểm tra khôi phục định kỳ; giám sát lỗi và hiệu năng (error tracking, web vitals); trang trạng thái hệ thống cho Admin.
- Công sức: 3–6 ngày.

---

# Việc KHÔNG làm / cắt bỏ

- **Huy hiệu, điểm, XP, bảng xếp hạng độc giả:** chưa có cộng đồng, chỉ tốn công và làm loãng định vị.
- **Failover AI cùng nhà cung cấp:** bỏ, thay bằng dự phòng khác nhà thật (1.3).
- **Phơi toàn bộ công xưởng biên dịch trên mobile:** ẩn sau menu quản trị; mobile chỉ xem trạng thái và thao tác khẩn.
- **Đưa khóa API xuống trình duyệt:** bỏ hẳn nếu có thể (1.3).
- **Làm đẹp thống kê khi số chưa đúng:** dừng cho tới khi 1.1 xong.
- **Bình luận/đánh giá trước khi có kiểm duyệt:** hoãn tới Đợt 3 và chỉ khi mở công cộng.

---

# Lịch trình gợi ý (1 người, bán thời gian)

| Tuần | Việc | Kết quả |
|---|---|---|
| 1 | 1.1 Số liệu + toàn vẹn | Số khớp mọi màn hình, danh sách lỗi dữ liệu |
| 2 | 1.2 Hiệu năng chương + 1.3 Bảo mật (song song) | Mục lục nhanh, Admin 2FA/audit log |
| 3 | 1.4 Tách Đọc/Biên dịch + undo | Không còn bấm nhầm phá dữ liệu |
| 4 | 1.5 Từ điển + kiểm tra sau dịch | Hàng đợi rà soát theo mức lỗi |
| 5 | 1.6 Reader mobile + test máy thật | Checklist mobile đạt |
| 6 | 1.7 Offline chương + nghiệm thu Đợt 1 | Tắt mạng đọc được chương đã tải |
| 7–8 | 2.1 Chi tiết truyện + 2.2 URL/SEO | Chia sẻ link đẹp, mục lục tử tế |
| 9 | 2.3 Theo dõi/thông báo/lịch sử + 2.4 Bìa | Độc giả quay lại được |
| 10 | 2.5 PWA hoàn thiện + 2.6 Biên tập nâng cao | Cài app, rollback dịch lại |
| Sau đó | Đợt 3 theo nhu cầu thật | Cộng đồng/khám phá/vận hành |

Chỉ số theo dõi sau mỗi đợt: thời gian tải thư viện và mở mục lục truyện lớn nhất; % chương còn Hán tự; số chương trong hàng đợi rà soát; số lần rollback/undo; tỉ lệ đọc trên mobile và số lượt cài PWA; số báo lỗi bản dịch được xử lý.
