import { api, session } from '../api.js';
import { esc, money, date, card, table } from '../ui.js';

export default {
  async render(el) {
    const [s, rooms] = await Promise.all([api.get('/reports/summary'), api.get('/rooms')]);
    const p = s.pending;
    const todo = [
      [p.registrations, 'phiếu đăng ký chờ lập hợp đồng', '#/registrations'],
      [p.contracts, 'hợp đồng chờ Chủ trọ duyệt', '#/contracts'],
      [p.maintenance, 'phiếu sửa chữa chờ duyệt chi phí', '#/maintenance'],
      [p.terminations, 'yêu cầu trả phòng chờ duyệt', '#/terminations'],
    ].filter(([n]) => n > 0);
    if (session.isOwner()) todo.push([s.debt.count, `hóa đơn còn nợ (${money(s.debt.amount)})`, '#/invoices']);

    el.innerHTML = `
      <div class="grid grid-4">
        <div class="card stat"><div class="label">Tổng số phòng</div><div class="value">${s.rooms.total}</div></div>
        <div class="card stat green"><div class="label">Phòng trống</div><div class="value">${s.rooms.available}</div></div>
        <div class="card stat blue"><div class="label">Đang cho thuê</div><div class="value">${s.rooms.occupied}</div></div>
        <div class="card stat orange"><div class="label">Đang bảo trì</div><div class="value">${s.rooms.maintenance}</div></div>
        ${session.isOwner() ? `<div class="card stat green"><div class="label">Thực thu tháng ${s.month.slice(5)}/${s.month.slice(0, 4)}</div><div class="value">${money(s.revenue_this_month)}</div></div>
        <div class="card stat red"><div class="label">Công nợ phải thu</div><div class="value">${money(s.debt.amount)}</div></div>` : ''}
      </div>
      <div class="grid grid-2">
        ${card('Việc cần xử lý', `<div class="card-body">${todo.length
          ? `<ul>${todo.map(([n, t, href]) => `<li><a href="${href}"><b>${n}</b> ${esc(t)}</a></li>`).join('')}</ul>`
          : '<p class="muted">Không có việc tồn đọng</p>'}</div>`)}
        ${card('Hợp đồng sắp hết hạn (30 ngày)', table(
          [{ label: 'Phòng', key: 'room_code' }, { label: 'Khách thuê', key: 'tenant_name' }, { label: 'Hết hạn', render: (r) => date(r.end_date) }],
          s.expiring_contracts, { empty: 'Không có hợp đồng sắp hết hạn' },
        ))}
      </div>
      ${card('Sơ đồ phòng', `<div class="card-body"><div class="room-grid">${rooms.map((r) => `
        <a class="room-tile ${r.status}" href="#/rooms">
          <span class="code">${esc(r.room_code)}</span>
          <span class="sub">${r.tenant_name ? esc(r.tenant_name) : r.status === 'MAINTENANCE' ? 'Đang bảo trì' : 'Còn trống'}</span>
          <span class="sub">${money(r.price)}</span>
        </a>`).join('')}</div></div>`)}
    `;
  },
};
