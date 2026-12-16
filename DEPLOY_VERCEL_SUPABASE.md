# Hướng Dẫn Triển Khai Vân Mặc Các lên Vercel & Supabase (Miễn Phí)

## Bước 1: Khởi tạo Database trên Supabase (Free Tier)
1. Đăng nhập [Supabase](https://supabase.com/) và bấm **New Project**.
2. Vào **SQL Editor → New Query**, dán toàn bộ nội dung file `supabase/schema.sql` và bấm **Run** để tạo 6 bảng (`novels`, `chapters`, `glossary_entries`, `novel_profiles`, `reading_progress`, `user_preferences`), bucket `novel-covers` và bật bảo mật **Row Level Security (RLS)**.
3. Vào **Authentication → Providers** để bật **Email** (và **Google** nếu muốn đăng nhập bằng Google).
4. Vào **Project Settings → API** và sao chép:
   - `Project URL` → dùng cho `VITE_SUPABASE_URL`
   - `anon public` key → dùng cho `VITE_SUPABASE_ANON_KEY`

## Bước 2: Triển khai lên Vercel (Free Hobby Plan)
1. Đẩy mã nguồn lên **GitHub** (đã có sẵn `vercel.json` và thư mục `api/`).
2. Vào [Vercel](https://vercel.com/) → **Add New Project** → chọn repository của bạn.
3. Giữ nguyên cấu hình Build (`Framework: Vite`, `Build Command: npm run build`, `Output Directory: dist`).
4. Trong mục **Environment Variables**, thêm các biến sau:
   - `VITE_SUPABASE_URL` = URL project Supabase của bạn
   - `VITE_SUPABASE_ANON_KEY` = `anon public` key của Supabase
   - `GEMINI_API_KEY` = *(tùy chọn)* API Key Gemini dùng chung trên server
   - `XINGCHI_API_KEY` = *(tùy chọn)* API Key XingchiAPI dùng chung trên server
5. Bấm **Deploy**.

## Bước 3: Cấu hình Redirect URL sau khi Deploy
1. Lấy domain Vercel vừa deploy (ví dụ `https://van-mac-cac.vercel.app`).
2. Quay lại **Supabase → Authentication → URL Configuration**:
   - Đặt **Site URL** là `https://van-mac-cac.vercel.app`
   - Thêm `https://van-mac-cac.vercel.app/**` vào **Redirect URLs**

## Bước 4: Đưa truyện & từ điển hiện có từ máy lên Cloud
1. Mở website đã deploy trên Vercel → vào tab **Tàng Kinh Các** → bấm nút **Đám mây**.
2. Đăng nhập tài khoản Supabase.
3. Bấm **Đẩy lên Supabase** (hoặc khôi phục từ file sao lưu `.json` rồi đẩy lên Cloud) để đồng bộ toàn bộ truyện, chương đã dịch và từ điển.
