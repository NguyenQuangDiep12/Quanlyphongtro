// Kiểm thử nhanh toàn bộ luồng nghiệp vụ qua REST API (chỉ dùng fetch có sẵn của Node).
// Chạy: npm run db:init  rồi  npm start  rồi  node tests/smoke-test.js
const BASE = process.env.API_URL || 'http://localhost:3000/api';
let pass = 0;
let fail = 0;

async function call(token, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✔ ${name}`); } else { fail++; console.log(`  ✘ ${name} ${extra}`); }
}

async function login(username) {
  const r = await call(null, 'POST', '/auth/login', { username, password: '123456' });
  return r.data.token;
}

(async () => {
  console.log('1. Xác thực & phân quyền');
  check('Sai mật khẩu bị từ chối', (await call(null, 'POST', '/auth/login', { username: 'chutro', password: 'x' })).status === 401);
  check('Không có token bị chặn', (await call(null, 'GET', '/rooms')).status === 401);
  const owner = await login('chutro');
  const staff = await login('nhanvien1');
  check('Đăng nhập chủ trọ và nhân viên', owner && staff);
  check('Nhân viên không được sửa bảng giá', (await call(staff, 'PUT', '/services/1', { name: 'Điện', unit: 'kWh', unit_price: 1, type: 'METERED' })).status === 403);
  check('STAFF bị chặn API báo cáo doanh thu', (await call(staff, 'GET', '/reports/revenue')).status === 403);
  check('STAFF bị chặn API công nợ toàn hệ thống', (await call(staff, 'GET', '/reports/debts')).status === 403);
  const staffSummary = (await call(staff, 'GET', '/reports/summary')).data;
  check('Tổng quan STAFF không trả số liệu tài chính', !('debt' in staffSummary) && !('revenue_this_month' in staffSummary));

  console.log('2. Tiếp nhận khách thuê (CN1)');
  const rooms = (await call(staff, 'GET', '/rooms?status=AVAILABLE')).data;
  const room = rooms[0];
  check('Có phòng trống', !!room);
  const tenant = (await call(staff, 'POST', '/tenants', {
    full_name: 'Khách Kiểm Thử', identity_number: String(Date.now()).slice(-12).padStart(12, '0'), phone: '0909999999',
  })).data;
  check('Tạo khách thuê', !!tenant.id, JSON.stringify(tenant));
  check('Trùng CCCD bị từ chối', (await call(staff, 'POST', '/tenants', { full_name: 'X', identity_number: tenant.identity_number, phone: '0909999998' })).status === 409);
  check('Vượt số người tối đa bị từ chối', (await call(staff, 'POST', '/registrations', { tenant_id: tenant.id, room_id: room.id, num_occupants: 9, desired_start_date: '2026-11-15' })).status === 400);
  const reg = (await call(staff, 'POST', '/registrations', { tenant_id: tenant.id, room_id: room.id, num_occupants: 2, desired_start_date: '2026-11-15', end_date: '2027-11-14', service_ids: [3, 4] })).data;
  check('Lập phiếu đăng ký + đặt cọc mặc định 1 tháng', reg.code && reg.deposit_amount === room.price, JSON.stringify(reg));
  check('Lập phiếu là lập luôn hợp đồng chờ duyệt', reg.status === 'CONTRACTED' && reg.contract_status === 'PENDING_APPROVAL', JSON.stringify(reg));
  check('Phiếu lưu luôn dịch vụ đăng ký', !!reg.service_names, JSON.stringify(reg));
  check('Không cho đặt cọc trùng phòng', (await call(staff, 'POST', '/registrations', { tenant_id: tenant.id, room_id: room.id, desired_start_date: '2026-11-15', end_date: '2027-11-14' })).status === 409);
  const contract = (await call(staff, 'GET', '/contracts?status=PENDING_APPROVAL')).data.find((c) => c.registration_id === reg.id);
  check('Hợp đồng chờ duyệt có trong danh sách', !!contract, JSON.stringify(contract));
  check('Nhân viên không được duyệt hợp đồng', (await call(staff, 'POST', `/contracts/${contract.id}/approve`)).status === 403);
  check('Chủ trọ duyệt hợp đồng', (await call(owner, 'POST', `/contracts/${contract.id}/approve`)).status === 200);
  check('Phòng chuyển sang Đã thuê', (await call(staff, 'GET', `/rooms/${room.id}`)).data.status === 'OCCUPIED');

  console.log('3. Thanh toán định kỳ (CN5)');
  const prep = (await call(staff, 'GET', `/invoices/prepare?contract_id=${contract.id}&period=2026-11`)).data;
  check('Gợi ý tiền phòng lẻ ngày tháng đầu', prep.rent && prep.rent.quantity < 1, JSON.stringify(prep.rent));
  const readings = Object.fromEntries(prep.metered.map((s) => [s.id, { old_index: 0, new_index: s.id === 1 ? 50 : 3 }]));
  check('Chỉ số mới nhỏ hơn cũ bị từ chối', (await call(staff, 'POST', '/invoices', { contract_id: contract.id, period: '2026-11', readings: { 1: { old_index: 10, new_index: 5 }, 2: { new_index: 1 } } })).status === 400);
  const inv = (await call(staff, 'POST', '/invoices', { contract_id: contract.id, period: '2026-11', readings })).data;
  const expected = Math.round(prep.rent.quantity * prep.rent.unit_price) + 50 * 3000 + 3 * 10000 + 150000 + 150000;
  check('Lập hóa đơn tháng đúng tổng tiền', inv.total === expected, `${inv.total} != ${expected}`);
  check('Không lập trùng kỳ', (await call(staff, 'POST', '/invoices', { contract_id: contract.id, period: '2026-11', readings })).status === 409);
  check('Thu vượt số nợ bị từ chối', (await call(staff, 'POST', `/invoices/${inv.id}/payments`, { amount: inv.total + 1 })).status === 400);
  check('Thanh toán một phần bị từ chối', (await call(staff, 'POST', `/invoices/${inv.id}/payments`, { amount: 1000000 })).status === 400);
  const p1 = await call(staff, 'POST', `/invoices/${inv.id}/payments`, { amount: inv.total, method: 'BANK_TRANSFER' });
  check('Thanh toán đủ một lần -> PAID', p1.status === 201 && p1.data.status === 'PAID', JSON.stringify(p1.data));
  check('Không ghi nhận giao dịch lần hai', (await call(staff, 'POST', `/invoices/${inv.id}/payments`, { amount: inv.total })).status === 409);

  console.log('4. Trả phòng (CN3)');
  const termPrep = (await call(staff, 'GET', `/terminations/prepare?contract_id=${contract.id}`)).data;
  const equipment_checks = termPrep.equipments.map((e) => ({
    room_equipment_id: e.room_equipment_id, condition_at_check: e.condition,
    notes: e.condition === 'GOOD' ? '' : 'Đã ghi nhận hiện trạng',
  }));
  const tm = (await call(staff, 'POST', '/terminations', {
    contract_id: contract.id, move_out_date: '2026-11-30', damage_fee: 200000, equipment_note: 'Vỡ bóng đèn',
    readings: { 1: { new_index: 60 }, 2: { new_index: 4 } }, equipment_checks,
  })).data;
  const tmExpected = 10 * 3000 + 1 * 10000 + 200000 - room.price;
  check('Lập hóa đơn tất toán (trừ cọc)', tm.invoice_total === tmExpected, `${tm.invoice_total} != ${tmExpected}`);
  check('Chưa duyệt thì chưa hoàn tất được', (await call(staff, 'POST', `/terminations/${tm.id}/complete`)).status === 409);
  check('Chủ trọ duyệt tất toán', (await call(owner, 'POST', `/terminations/${tm.id}/approve`)).status === 200);
  check('Chưa hoàn cọc thì chưa hoàn tất', (await call(staff, 'POST', `/terminations/${tm.id}/complete`)).status === 409);
  check('Ghi nhận hoàn cọc', (await call(staff, 'POST', `/invoices/${tm.settlement_invoice_id}/payments`, { amount: tmExpected, note: 'Hoàn cọc' })).status === 201);
  check('Hoàn tất trả phòng', (await call(staff, 'POST', `/terminations/${tm.id}/complete`)).status === 200);
  check('Phòng trở về Trống', (await call(staff, 'GET', `/rooms/${room.id}`)).data.status === 'AVAILABLE');

  console.log('5. Sửa chữa thiết bị (CN2)');
  const big = (await call(staff, 'POST', '/maintenance', { room_id: room.id, equipment_id: 2, source: 'TENANT_REPORT', description: 'Quạt kêu to', cost: 2000000, used_from_stock: 1 })).data;
  check('Chi phí lớn -> chờ duyệt', big.status === 'PENDING_APPROVAL');
  check('Chưa duyệt không hoàn thành được', (await call(staff, 'POST', `/maintenance/${big.id}/complete`)).status === 409);
  await call(owner, 'POST', `/maintenance/${big.id}/approve`);
  const stockBefore = (await call(staff, 'GET', '/equipments')).data.find((e) => e.id === 2).stock_quantity;
  check('Hoàn thành sửa chữa và ghi chi thực tế', (await call(staff, 'POST', `/maintenance/${big.id}/complete`, { actual_cost: 1800000 })).status === 200);
  const stockAfter = (await call(staff, 'GET', '/equipments')).data.find((e) => e.id === 2).stock_quantity;
  check('Kho thiết bị bị trừ 1', stockAfter === stockBefore - 1);

  console.log('6. Báo cáo (CN4)');
  const sum = (await call(owner, 'GET', '/reports/summary')).data;
  check('Báo cáo tổng quan', sum.rooms && sum.rooms.total >= 12);
  const rev = (await call(owner, 'GET', `/reports/revenue?year=${new Date().getFullYear()}`)).data;
  check('OWNER xem báo cáo dòng tiền đủ 12 tháng', rev.months.length === 12 && rev.totals && Number.isFinite(rev.totals.net));
  check('Báo cáo công nợ', Array.isArray((await call(owner, 'GET', '/reports/debts')).data));

  console.log(`\nKết quả: ${pass} đạt, ${fail} lỗi`);
  process.exit(fail ? 1 : 0);
})();