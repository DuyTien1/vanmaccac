# Hướng Dẫn Triển Khai Vân Mặc Các (1 Database Supabase Dùng Chung)

## Bước 1: Khởi tạo bảng trên Supabase (dùng chung 1 project với web lấy nguồn)
1. Mở [Supabase](https://supabase.com/) và chọn **cùng 1 Project** đang chứa bảng `chapter_raw`.
2. Vào **SQL Editor → New Query**, dán toàn bộ nội dung file `supabase/shared_schema.sql` và bấm **Run** (nếu dùng database mới hoàn toàn chưa có `chapter_raw` thì dùng `supabase/schema.sql`).
3. Vào **Project Settings → Data API** & **API Keys** để lấy:
   - `Project URL` → `VITE_SUPABASE_URL`
   - `anon public` (hoặc Publishable key) → `VITE_SUPABASE_ANON_KEY`
   - `service_role` (hoặc Secret key) → `SUPABASE_SERVICE_ROLE_KEY`

## Bước 2: Biến môi trường trên Vercel / Server
Trong mục **Environment Variables**, chỉ cần khai báo các biến cho đúng 1 database duy nhất:
- `VITE_SUPABASE_URL` = Project URL của Supabase
- `VITE_SUPABASE_ANON_KEY` = `anon public` key của Supabase
- `SUPABASE_SERVICE_ROLE_KEY` = `service_role` key (lưu API Key AI mã hóa & đồng bộ qua server)
- `API_KEY_ENCRYPTION_SECRET` = chuỗi bí mật tự tạo ≥ 16 ký tự (mã hóa AES-256-GCM cho API Key AI)
- `ADMIN_PASSWORD` = mật khẩu đăng nhập Admin của website
- *(Tùy chọn)* `DATABASE_URL` = PostgreSQL Connection String nếu muốn server ghi truyện trực tiếp qua PostgreSQL

## Bước 3: Sử dụng không cần đăng nhập Supabase
1. Mở website → đăng nhập **Admin** (`ADMIN_PASSWORD`) để mở khóa dịch AI và quản lý truyện.
2. Vào **Tàng Kinh Các → Đồng Bộ Đám Mây**: hệ thống tự kết nối tới database duy nhất đó mà không cần đăng nhập tài khoản Supabase.
3. Vào **Cấu Hình AI**: các API Key Gemini / XingchiAPI bạn thêm vào sẽ được mã hóa và lưu trực tiếp vào bảng `public.ai_provider_keys` trên database.
