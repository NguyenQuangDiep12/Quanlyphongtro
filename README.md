# Hệ thống quản lý phòng trọ

Ứng dụng web quản lý nhà trọ cho **Chủ trọ** và **Nhân viên**. Ứng dụng bao trọn 5 chức năng nghiệp vụ trong báo cáo phân tích thiết kế:

1. **Tiếp nhận khách thuê**: hồ sơ khách, phiếu đăng ký và đặt cọc, hợp đồng (Chủ trọ duyệt, ký).
2. **Sửa chữa thiết bị**: kiểm tra định kỳ hoặc khách báo hỏng. Phiếu sửa chữa vượt hạn mức chi phí phải chờ Chủ trọ duyệt. Khi hoàn thành, hệ thống tự trừ vật tư trong kho.
3. **Trả phòng**: kiểm tra CSVC, chốt chỉ số, lập hóa đơn tất toán có khấu trừ cọc, Chủ trọ duyệt, hoàn cọc, lập biên bản kết thúc hợp đồng.
4. **Báo cáo**: doanh thu theo tháng, công nợ, tình trạng phòng và CSVC, có in báo cáo.
5. **Thanh toán định kỳ**: Chủ trọ quy định bảng giá. Nhân viên ghi chỉ số điện nước, lập hóa đơn, xác nhận thanh toán (hỗ trợ trả từng phần) và in hóa đơn.

## Công nghệ

| Lớp | Công nghệ |
|---|---|
| Frontend | HTML5, CSS3, JavaScript thuần (ES6 modules), Fetch API |
| Backend | Node.js 22 + Express 5, REST API trả JSON |
| Database | MySQL 8.0 (local) / TiDB Cloud (deploy), truy vấn SQL thuần bằng `mysql2` |
| Bảo mật | Băm mật khẩu `scrypt` và token ký HMAC-SHA256, dùng module `crypto` có sẵn của Node, không thêm thư viện |

Dependency duy nhất: `express`, `mysql2`.

## Cấu trúc thư mục

```
Quanlyphongtro/
├── backend/
│   ├── database/
│   │   ├── schema.sql        # 14 bảng, ràng buộc, chỉ mục
│   │   └── init-db.js        # tạo database + nạp dữ liệu mẫu
│   ├── src/
│   │   ├── app.js            # Express app, gắn route, xử lý lỗi
│   │   ├── server.js         # điểm khởi động
│   │   ├── config.js         # đọc biến môi trường
│   │   ├── db.js             # pool mysql2, transaction
│   │   ├── middleware/auth.js  # xác thực token, phân quyền OWNER/STAFF
│   │   ├── services/billing.js # tính hóa đơn, chỉ số, trạng thái thanh toán
│   │   ├── utils/            # security (scrypt, token), http (lỗi, kiểm tra dữ liệu)
│   │   └── routes/           # 12 nhóm API
│   ├── tests/smoke-test.js   # 36 ca kiểm thử luồng nghiệp vụ
│   ├── .env.example
│   └── package.json
├── frontend/
│   ├── index.html
│   ├── css/style.css
│   └── js/ (app.js, api.js, ui.js, config.js, pages/*.js)
├── docs/
│   ├── HUONG-DAN-DEPLOY.md   # Render + TiDB Cloud
│   ├── luu-do/               # lưu đồ 3 tác nhân (.drawio, .svg)
│   └── bieu-mau/             # ảnh các biểu mẫu hành chính
└── render.yaml               # Render Blueprint
```

## Chạy trên máy (local)

Yêu cầu: Node.js ≥ 22.9 và MySQL 8.0 đang chạy.

```powershell
cd C:\Quanlyphongtro\backend
npm install
copy .env.example .env      # rồi điền DB_PASSWORD, TOKEN_SECRET
npm run db:init             # tạo database phongtro_db + dữ liệu mẫu
npm start                   # http://localhost:3000
```

Mở <http://localhost:3000> và đăng nhập bằng tài khoản mẫu:

| Tài khoản | Mật khẩu | Vai trò |
|---|---|---|
| `chutro` | `123456` | Chủ trọ: toàn quyền, duyệt hợp đồng/chi phí/tất toán, sửa bảng giá, quản lý nhân viên |
| `nhanvien1` | `123456` | Nhân viên: tiếp nhận khách, lập hợp đồng, hóa đơn, thu tiền, sửa chữa, trả phòng |

Chạy kiểm thử (server phải đang chạy):

```powershell
npm test
```

> Bộ kiểm thử tạo thêm dữ liệu thử. Chạy `npm run db:init` để đưa dữ liệu về trạng thái mẫu ban đầu.

## Deploy

Xem [docs/HUONG-DAN-DEPLOY.md](docs/HUONG-DAN-DEPLOY.md).

## Danh sách API chính

Mọi API (trừ đăng nhập và health) đều cần header `Authorization: Bearer <token>`.

| Nhóm | Endpoint |
|---|---|
| Xác thực | `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password` |
| Phòng | `GET/POST /api/rooms`, `GET/PUT/DELETE /api/rooms/:id`, `PATCH /api/rooms/:id/status`, `POST/PATCH/DELETE /api/rooms/:id/equipments[/:reId]` |
| Kho thiết bị | `GET/POST /api/equipments`, `PUT /api/equipments/:id`, `PATCH /api/equipments/:id/stock` |
| Sửa chữa | `GET/POST /api/maintenance`, `POST /api/maintenance/:id/(approve|reject|complete)` |
| Khách thuê | `GET/POST /api/tenants`, `GET/PUT/DELETE /api/tenants/:id` |
| Phiếu đăng ký | `GET/POST /api/registrations`, `POST /api/registrations/:id/cancel` |
| Hợp đồng | `GET/POST /api/contracts`, `GET /api/contracts/:id`, `POST /api/contracts/:id/(approve|reject)`, `PUT /api/contracts/:id/extend` |
| Dịch vụ | `GET/POST /api/services`, `PUT /api/services/:id` |
| Hóa đơn | `GET/POST /api/invoices`, `GET /api/invoices/prepare`, `GET /api/invoices/:id`, `POST /api/invoices/:id/payments`, `POST /api/invoices/:id/cancel` |
| Trả phòng | `GET/POST /api/terminations`, `GET /api/terminations/prepare`, `POST /api/terminations/:id/(approve|reject|complete)` |
| Báo cáo | `GET /api/reports/(summary|revenue|debts|rooms)` |
| Nhân viên | `GET/POST /api/users`, `PUT /api/users/:id`, `PATCH /api/users/:id/status`, `POST /api/users/:id/reset-password` |

## Luồng nghiệp vụ workflow hệ thống
# Luồng nghiệp vụ workflow hệ thống

## Luồng 1: Tiếp nhận khách thuê phòng

### 1. Sơ đồ quy trình nghiệp vụ (Flowchart)

#### 1.1. Quy trình nhân viên tiếp nhận khách thuê
![Sơ đồ nhân viên tiếp nhận khách thuê](backend/docs/Workflow/L1/NV_Tiepnhankhach.png)

#### 1.2. Quy trình chủ trọ xác nhận duyệt phiếu hợp đồng thuê trọ
![Sơ đồ chủ trọ xác nhận duyệt phiếu hợp đồng thuê trọ](backend/docs/Workflow/L1/CTXacnhanduyet.png)

---

### 2. Chi tiết từng bước thực hiện

#### Bước 1: Nhân viên tạo thông tin khách thuê mới
![Nhân viên tạo thông tin khách thuê mới](backend/docs/Workflow/L1/ThemThongtinkhachthue.png)

#### Bước 2: Nhân viên tạo phiếu đăng ký thuê phòng & hợp đồng
![Nhân viên tạo phiếu đăng ký thuê phòng](backend/docs/Workflow/L1/Lapphieuthuephongtro.png)

#### Bước 3: Phiếu được tạo chờ chủ trọ duyệt
![Phiếu được tạo chờ chủ trọ duyệt](backend/docs/Workflow/L1/Choduyetphieu.png)

#### Bước 4: Chủ trọ duyệt và ký hợp đồng
![Chủ trọ duyệt và ký hợp đồng](backend/docs/Workflow/L1/Duyetphieuthuephong.png)


## Luồng 2: Lập hóa đơn hàng tháng & Xác nhận thanh toán

### 1. Sơ đồ quy trình nghiệp vụ (Flowchart)

#### 1.1. Quy trình nhân viên lập phiếu hóa đơn hàng tháng
![Sơ đồ quy trình nhân viên lập hóa đơn hàng tháng](/backend/docs/Workflow/L2/Quytrinhlapphieunv.png)

#### 1.2. Quy trình Admin xác nhận thanh toán hóa đơn
![Sơ đồ quy trình Admin xác nhận thanh toán hóa đơn](/backend/docs/Workflow/L2/Quytrinhduyetphieuad.png)

### 3. Chi tiết từng bước thực hiện

#### Bước 1: Chọn phiếu hợp đồng cần lập hóa đơn & nhập chỉ số điện nước
![Lập hóa đơn hằng tháng](backend/docs/Workflow/L2/Chonphieuhopdong.png)

#### Bước 2: Đối soát thông tin với sổ thu chi hàng tháng
![Đối soát sổ thu chi hàng tháng](backend/docs/Workflow/L2/Doisoatvaghinhanthanhtoan.png)

#### Bước 3: Hoàn thành tạo hóa đơn trên hệ thống
![Danh sách hóa đơn sau khi tạo](backend/docs/Workflow/L2/Hoantatphieuthanhtoan.png)

#### Bước 4: Admin xác nhận thanh toán hóa đơn
![Xác nhận thanh toán hóa đơn](backend/docs/Workflow/L2/Duyetphieuxacnhanthanhtoan.png)


## Luồng 3: Trả phòng, tất toán & kết thúc hợp đồng

### Bước 1: Nhân viên tiếp nhận trả phòng & lập hóa đơn tất toán

**Sơ đồ quy trình**

![Sơ đồ nhân viên kiểm tra phòng và lập hóa đơn tất toán](backend/docs/Workflow/L3/Nhanvienghinhanphongvalaphd.png)

**1.1. Chọn hợp đồng, ngày trả phòng và kiểm tra thiết bị**

![Form kiểm tra thiết bị khi trả phòng](backend/docs/Workflow/L3/Kiemtrasonuoc.png)

**1.2. Chốt chỉ số điện, nước và xem tạm tính tất toán**

![Chốt chỉ số điện nước và tạm tính tất toán](backend/docs/Workflow/L3/Screenshot%202026-12-24%20234125.png)

**1.3. Lập hóa đơn tất toán, yêu cầu chuyển sang trạng thái Chờ duyệt**

![Yêu cầu trả phòng đang chờ duyệt](backend/docs/Workflow/L3/Screenshot%202026-12-24%20234135.png)

---

### Bước 2: Chủ trọ duyệt hoặc từ chối yêu cầu trả phòng

**Sơ đồ quy trình**

![Sơ đồ chủ trọ duyệt hoặc từ chối yêu cầu trả phòng](backend/docs/Workflow/L3/Chutroduyetphieu.png)

**Giao diện Chủ trọ với hai nút Duyệt và Từ chối**

![Chủ trọ duyệt hoặc từ chối yêu cầu trả phòng](backend/docs/Workflow/L3/Screenshot%202026-12-24%20234214.png)

---

### Bước 3: Nhân viên thu / hoàn tiền cọc & lập biên bản kết thúc hợp đồng

**Sơ đồ quy trình**

![Sơ đồ nhân viên thu hoặc hoàn tiền và kết thúc hợp đồng](backend/docs/Workflow/L3/Nhanvienhoanthuketthuchd.png)

**3.1. Danh sách yêu cầu trả phòng đã duyệt**

![Danh sách yêu cầu trả phòng đã duyệt](backend/docs/Workflow/L3/Screenshot%202026-12-24%20234249.png)

**3.2. Xem hóa đơn tất toán và ghi nhận hoàn tiền cọc**

![Hóa đơn tất toán và ghi nhận hoàn tiền cọc](backend/docs/Workflow/L3/Screenshot%202026-12-24%20234300.png)

**3.3. Xác nhận lập biên bản, phòng trở về trạng thái Trống**

![Xác nhận lập biên bản kết thúc hợp đồng](backend/docs/Workflow/L3/Screenshot%202026-12-24%20234310.png)