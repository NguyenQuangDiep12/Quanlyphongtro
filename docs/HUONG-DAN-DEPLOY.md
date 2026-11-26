# Hướng dẫn deploy lên Render + TiDB Cloud

Hệ thống sau khi deploy gồm hai phần:

| Thành phần | Dịch vụ | Vai trò |
|---|---|---|
| Cơ sở dữ liệu | **TiDB Cloud Starter** (miễn phí, tương thích MySQL 8.0) | Thay cho MySQL local |
| Backend + Frontend | **Render Web Service** (gói Free) | Chạy Node.js/Express, phục vụ luôn thư mục `frontend` |

```
Trình duyệt ──HTTPS──► Render (Express: /api/* + file tĩnh frontend) ──TLS:4000──► TiDB Cloud
```

Code **không cần sửa** khi chuyển từ MySQL local sang TiDB. Toàn bộ khác biệt nằm ở biến môi trường:

| Biến | MySQL local | TiDB Cloud |
|---|---|---|
| `DB_HOST` | `localhost` | `gateway01.ap-southeast-1.prod.aws.tidbcloud.com` (lấy từ TiDB) |
| `DB_PORT` | `3306` | `4000` |
| `DB_USER` | `root` | `xxxxxxxx.root` (có tiền tố riêng của cluster) |
| `DB_PASSWORD` | mật khẩu local | mật khẩu TiDB tạo ra |
| `DB_SSL` | `false` | **`true`** (TiDB bắt buộc kết nối TLS) |

---

## Bước 1. Đưa mã nguồn lên GitHub

Render lấy code từ GitHub, nên bạn cần tạo một repository (để chế độ **Private** cũng được).

```powershell
cd C:\Quanlyphongtro
git init
git add .
git commit -m "He thong quan ly phong tro"
git branch -M main
git remote add origin https://github.com/<tai-khoan>/quanlyphongtro.git
git push -u origin main
```

> File `.gitignore` đã loại `node_modules/` và mọi file `.env*` (chỉ giữ `.env.example`), nên **mật khẩu MySQL local không bị đẩy lên GitHub**. Trước khi push, chạy `git status` để chắc chắn không có file `.env` nào trong danh sách.

## Bước 2. Tạo cơ sở dữ liệu trên TiDB Cloud

1. Đăng ký tại <https://tidbcloud.com> (có thể đăng nhập bằng GitHub hoặc Google).
2. Chọn **Create Cluster**, gói **Starter** (miễn phí).
   - **Region**: chọn `Singapore (ap-southeast-1)` cho gần Việt Nam và gần Render Singapore.
   - Đặt tên cluster, ví dụ `quanlyphongtro`, rồi bấm **Create**.
3. Khi cluster ở trạng thái *Active*, bấm **Connect** ở góc phải:
   - **Connect With**: chọn `Node.js` (hoặc `General`).
   - Bấm **Generate Password** để tạo mật khẩu. **Chép lại ngay**, vì TiDB chỉ hiển thị một lần.
   - Ghi lại **Host**, **Port** (`4000`) và **User** (dạng `2abcXYZ.root`).
4. Không cần tạo database bằng tay. Script khởi tạo sẽ tự tạo `phongtro_db`.

## Bước 3. Khởi tạo bảng và dữ liệu mẫu trên TiDB (chạy từ máy bạn)

Tạo file `backend\.env.tidb`. File này đã nằm trong `.gitignore` nên không bị đẩy lên GitHub.

```ini
DB_HOST=gateway01.ap-southeast-1.prod.aws.tidbcloud.com
DB_PORT=4000
DB_USER=2abcXYZ.root
DB_PASSWORD=<mat-khau-TiDB>
DB_NAME=phongtro_db
DB_SSL=true
```

Sau đó chạy:

```powershell
cd C:\Quanlyphongtro\backend
node --env-file=.env.tidb database/init-db.js
```

Kết quả đúng sẽ hiện ra như sau:

```
Kết nối gateway01....tidbcloud.com:4000 thành công.
Đã tạo 14 bảng.
Đã nạp dữ liệu mẫu.
```

> ⚠️ `init-db.js` **xóa và tạo lại toàn bộ bảng**. Chỉ chạy lần đầu. Nếu chạy lại sau khi đã có dữ liệu thật, toàn bộ dữ liệu đó sẽ mất.

Bạn có thể kiểm tra trong TiDB Cloud: **SQL Editor** → chọn `phongtro_db` → `SHOW TABLES;` phải có 14 bảng.

## Bước 4. Tạo Web Service trên Render

### Cách A: dùng Blueprint (nhanh nhất)

Repo đã có sẵn file `render.yaml`.

1. Vào <https://dashboard.render.com> → **New** → **Blueprint** → chọn repo `quanlyphongtro`.
2. Render đọc `render.yaml` và hỏi giá trị cho các biến `sync: false`: `DB_HOST`, `DB_USER`, `DB_PASSWORD`. Điền giá trị lấy từ TiDB.
3. Bấm **Apply**. `TOKEN_SECRET` được Render tự sinh ngẫu nhiên.

### Cách B: tạo thủ công

**New** → **Web Service** → kết nối GitHub → chọn repo, rồi điền:

| Mục | Giá trị |
|---|---|
| Name | `quanlyphongtro` (URL sẽ là `https://quanlyphongtro.onrender.com`) |
| Region | **Singapore** |
| Branch | `main` |
| Root Directory | *để trống* |
| Runtime | `Node` |
| Build Command | `npm install --prefix backend` |
| Start Command | `npm start --prefix backend` |
| Instance Type | `Free` |

Kéo xuống **Environment Variables** và thêm:

| Key | Value |
|---|---|
| `NODE_VERSION` | `22` |
| `DB_HOST` | host TiDB |
| `DB_PORT` | `4000` |
| `DB_USER` | user TiDB (có tiền tố) |
| `DB_PASSWORD` | mật khẩu TiDB |
| `DB_NAME` | `phongtro_db` |
| `DB_SSL` | `true` |
| `TOKEN_SECRET` | một chuỗi ngẫu nhiên dài (bấm **Generate**) |
| `MAINTENANCE_APPROVAL_LIMIT` | `1000000` |

Ở **Advanced** → **Health Check Path**, điền `/api/health`. Cuối cùng bấm **Create Web Service**.

> Không cần đặt biến `PORT`. Render tự cấp, và `config.js` đã đọc `process.env.PORT`.

## Bước 5. Kiểm tra sau khi deploy

1. Ở tab **Logs** trên Render, dòng cuối phải là `Máy chủ đang chạy tại http://localhost:10000` (Render dùng cổng nội bộ 10000).
2. Mở `https://<ten-service>.onrender.com/api/health`. Kết quả phải là:
   ```json
   {"status":"ok","db":"connected"}
   ```
3. Mở `https://<ten-service>.onrender.com`, đăng nhập bằng `chutro / 123456`.
4. **Đổi ngay mật khẩu** của tài khoản `chutro`, `nhanvien1` và `nhanvien2` (nút *Đổi mật khẩu* trên thanh trên cùng, hoặc vào menu *Nhân viên* → *Đặt lại MK*). Đây là mật khẩu mẫu, ai đọc tài liệu này cũng biết.

Bạn cũng có thể chạy bộ kiểm thử với bản đã deploy. Lưu ý là bộ kiểm thử sẽ **tạo thêm dữ liệu thử**:

```powershell
$env:API_URL = "https://<ten-service>.onrender.com/api"; node backend/tests/smoke-test.js
```

## Bước 6. Cập nhật phiên bản mới

```powershell
git add .
git commit -m "Mo ta thay doi"
git push
```

Render tự build và deploy lại sau mỗi lần push lên `main` (*Auto-Deploy*).

Nếu bạn thay đổi cấu trúc bảng **sau khi đã có dữ liệu thật**, đừng chạy lại `init-db.js`. Hãy viết câu `ALTER TABLE ...` rồi chạy trong **SQL Editor** của TiDB.

---

## Lỗi thường gặp

| Hiện tượng | Nguyên nhân & cách xử lý |
|---|---|
| `Connections using insecure transport are prohibited` | Chưa bật TLS. Đặt `DB_SSL=true`. |
| `Access denied for user 'root'` | User TiDB phải có tiền tố, ví dụ `2abcXYZ.root`, không phải `root`. |
| `connect ETIMEDOUT` | Sai `DB_HOST`/`DB_PORT` (TiDB dùng cổng **4000**), hoặc cluster đang tạm dừng. |
| `node: bad option: --env-file-if-exists` | Phiên bản Node quá cũ. Đặt `NODE_VERSION=22` trên Render (cần Node ≥ 22.9). |
| `/api/health` trả `"db": "..."` lỗi | Mở tab *Logs* để xem thông báo chi tiết, kiểm tra lại 6 biến `DB_*`. |
| Lần đầu mở trang mất 30–60 giây | Gói Free của Render tạm ngủ sau 15 phút không có truy cập. Đây là hành vi bình thường. |
| Mã hóa đơn nhảy số (HD00001 → HD30001) | TiDB cấp `AUTO_INCREMENT` theo khối cho từng node. Mã vẫn duy nhất, không ảnh hưởng nghiệp vụ. |
| Nhập số âm vẫn bị chặn dù TiDB bỏ qua `CHECK` | Đúng như thiết kế. Mọi ràng buộc đều được backend kiểm tra lại, `CHECK` trong `schema.sql` chỉ là lớp bảo vệ thêm trên MySQL. |
| Đăng nhập xong bị đăng xuất sau khi deploy lại | `TOKEN_SECRET` đã thay đổi. Hãy giữ cố định giá trị này. |

## (Tùy chọn) Tách frontend thành Static Site riêng

Mặc định backend phục vụ luôn frontend nên chỉ cần một service. Nếu muốn tách riêng:

1. Render → **New** → **Static Site**, *Publish Directory*: `frontend`, *Build Command*: để trống.
2. Sửa `frontend/js/config.js`:
   ```js
   window.API_BASE = 'https://<ten-backend>.onrender.com/api';
   ```
3. Backend đã bật CORS cho `/api`, nên frontend ở domain khác vẫn gọi được.
