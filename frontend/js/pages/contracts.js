// Hợp đồng thuê phòng
import { api, session } from '../api.js';
import { esc, money, date, period, badge, table, card, modal, field, options, onAction, toast, confirmBox } from '../ui.js';

export default {
  async render(el, ctx) {
    let status = '';
    const load = async () => {
      el.rows = await api.get(`/contracts${status ? '?status=' + status : ''}`);
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Mã HĐ', render: (c) => `<b>${esc(c.code)}</b>` },
        { label: 'Phòng', key: 'room_code' },
        { label: 'Khách thuê', key: 'tenant_name' },
        { label: 'Thời hạn', render: (c) => `${date(c.start_date)} → ${date(c.end_date)}` },
        { label: 'Giá thuê', render: (c) => money(c.rent_price), cls: 'right' },
        { label: 'Tiền cọc', render: (c) => money(c.deposit_amount), cls: 'right' },
        { label: 'Trạng thái', render: (c) => badge(c.status) },
      ], el.rows, {
        actions: (c) => `
          ${c.status === 'PENDING_APPROVAL' && session.isOwner()
            ? `<button class="btn btn-sm btn-success" data-action="approve" data-id="${c.id}">Duyệt & ký</button>
               <button class="btn btn-sm btn-danger" data-action="reject" data-id="${c.id}">Từ chối</button>` : ''}
          <button class="btn btn-sm" data-action="view" data-id="${c.id}">Chi tiết</button>`,
      });
    };

    el.innerHTML = `
      <div class="toolbar">
        <select data-status>${options(['PENDING_APPROVAL', 'ACTIVE', 'ENDED', 'CANCELLED'], status, 'Tất cả trạng thái')}</select>
        <span class="spacer"></span>
        <a class="btn btn-primary" href="#/registrations">+ Tiếp nhận khách (lập phiếu & hợp đồng)</a>
      </div>
      ${card('Danh sách hợp đồng', '<div data-list></div>')}`;
    el.querySelector('[data-status]').addEventListener('change', (e) => { status = e.target.value; load(); });
    const reload = async () => { await load(); ctx.refreshNav(); };

    onAction(el, {
      approve: async (id) => {
        if (!(await confirmBox('Duyệt và ký hợp đồng? Phòng sẽ chuyển sang trạng thái Đã thuê.', 'Duyệt & ký'))) return;
        await api.post(`/contracts/${id}/approve`); toast('Hợp đồng đã có hiệu lực', 'success'); await reload();
      },
      reject: async (id) => {
        if (!(await confirmBox('Từ chối hợp đồng này?', 'Từ chối'))) return;
        await api.post(`/contracts/${id}/reject`); await reload();
      },
      view: async (id) => {
        const c = await api.get(`/contracts/${id}`);
        const m = modal({
          title: `Hợp đồng ${c.code}`, wide: true,
          body: `<dl class="info-list">
              <dt>Trạng thái</dt><dd>${badge(c.status)}</dd>
              <dt>Khách thuê</dt><dd>${esc(c.tenant_name)} – CCCD ${esc(c.identity_number)} – ${esc(c.tenant_phone)}</dd>
              <dt>Phòng</dt><dd>${esc(c.room_code)} · ${c.num_occupants} người ở</dd>
              <dt>Thời hạn</dt><dd>${date(c.start_date)} → ${date(c.end_date)}</dd>
              <dt>Giá thuê hiện tại</dt><dd>${money(c.rent_price)}/tháng</dd>
              <dt>Tiền cọc thực nhận</dt><dd>${money(c.deposit_amount)} · ${date(c.deposit_paid_at)} · ${esc(c.deposit_received_by_name) || '—'}</dd>
              <dt>Dịch vụ đăng ký</dt><dd>${c.services.map((s) => esc(s.name)).join(', ') || '—'}</dd>
              <dt>Phiếu đăng ký</dt><dd>${esc(c.registration_code) || '—'}</dd>
              <dt>Người lập / duyệt</dt><dd>${esc(c.created_by_name)} / ${esc(c.approved_by_name) || '—'}</dd>
            </dl>
            <h4>Lịch sử gia hạn</h4>${table([
              { label: 'Thời điểm', render: (x) => date(x.changed_at) },
              { label: 'Hạn cũ → mới', render: (x) => `${date(x.old_end_date)} → ${date(x.new_end_date)}` },
              { label: 'Giá cũ → mới', render: (x) => `${money(x.old_rent_price)} → ${money(x.new_rent_price)}` },
              { label: 'Người thực hiện', key: 'changed_by_name' },
            ], c.extensions, { empty: 'Chưa gia hạn' })}
            <h4>Hóa đơn</h4>
            ${table([
              { label: 'Mã', key: 'code' }, { label: 'Loại', render: (i) => badge(i.type) }, { label: 'Kỳ', render: (i) => period(i.period) },
              { label: 'Tổng', render: (i) => money(i.total_amount), cls: 'right' }, { label: 'Đã trả', render: (i) => money(i.paid), cls: 'right' },
              { label: 'Trạng thái', render: (i) => badge(i.status) },
            ], c.invoices, { empty: 'Chưa có hóa đơn' })}`,
          footer: c.status === 'ACTIVE'
            ? '<button type="button" class="btn" data-action="extend">Gia hạn</button>'
              + (c.termination ? '' : '<a class="btn btn-danger" href="#/terminations">Làm thủ tục trả phòng</a>') : '',
        });
        onAction(m, {
          extend: () => {
            m.close();
            modal({
              title: `Gia hạn hợp đồng ${c.code}`,
              body: `<p>Hạn hiện tại: <b>${date(c.end_date)}</b> · Giá hiện tại: <b>${money(c.rent_price)}</b></p>
                ${field('end_date', 'Ngày kết thúc mới', { type: 'date', required: true })}
                ${field('rent_price', 'Giá thuê mới (đ/tháng)', { type: 'number', attrs: 'min="0" step="1000"', hint: 'Để trống nếu không đổi giá' })}`,
              onSubmit: async (d) => { await api.put(`/contracts/${id}/extend`, d); toast('Đã gia hạn', 'success'); await load(); },
            });
          },
        });
        m.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => m.close()));
      },
    });
    await load();
  },
};