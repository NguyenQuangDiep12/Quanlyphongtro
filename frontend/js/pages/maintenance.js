// Sửa chữa thiết bị (Chức năng 2)
import { api, session } from '../api.js';
import { esc, money, date, badge, table, card, modal, field, selectField, options, onAction, toast, confirmBox } from '../ui.js';

export default {
  async render(el) {
    let status = '';
    let tickets = [];
    const load = async () => {
      const rows = tickets = await api.get(`/maintenance${status ? '?status=' + status : ''}`);
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Mã phiếu', render: (r) => `<b>#${r.id}</b>` },
        { label: 'Phòng', render: (r) => `<b>${esc(r.room_code)}</b>` },
        { label: 'Thiết bị', render: (r) => esc(r.equipment_name) || '—' },
        { label: 'Người báo', render: (r) => esc(r.reporter_name || r.created_by_name) || '—' },
        { label: 'Ngày báo', render: (r) => date(r.reported_at || r.created_at) },
        { label: 'Mức độ', render: (r) => r.severity ? badge(r.severity) : '—' },
        { label: 'Nguồn', render: (r) => badge(r.source) },
        { label: 'Mô tả', render: (r) => `${esc(r.description)}${r.rejection_reason ? `<br><small>Lý do từ chối: ${esc(r.rejection_reason)}</small>` : ''}` },
        { label: 'Chi phí', render: (r) => money(r.cost), cls: 'right' },
        { label: 'Chi phí thực tế', render: (r) => r.actual_cost == null ? 'Chưa ghi nhận' : money(r.actual_cost), cls: 'right' },
        { label: 'Trạng thái', render: (r) => badge(r.status) },
        { label: 'Người lập', key: 'created_by_name' },
      ], rows, {
        empty: 'Chưa có phiếu sửa chữa',
        actions: (r) => {
          if (r.status === 'APPROVED') return `<button class="btn btn-sm btn-primary" data-action="complete" data-id="${r.id}">Hoàn thành</button>`;
          if (r.status !== 'PENDING_APPROVAL') return '';
          if (r.rejection_reason) {
            return `<button class="btn btn-sm" data-action="resubmit" data-id="${r.id}">Bổ sung &amp; gửi lại</button>
              <button class="btn btn-sm" data-action="close" data-id="${r.id}">Đóng phiếu</button>`;
          }
          return session.isOwner()
            ? `<button class="btn btn-sm btn-success" data-action="approve" data-id="${r.id}">Duyệt</button>
               <button class="btn btn-sm btn-danger" data-action="reject" data-id="${r.id}">Từ chối</button>` : '';
        },
      });
    };

    el.innerHTML = `
      <div class="toolbar">
        <select data-status>${options(['PENDING_APPROVAL', 'APPROVED', 'DONE'], '', 'Tất cả trạng thái')}</select>
        <span class="spacer"></span>
        <button class="btn btn-primary" data-action="create">+ Lập phiếu sửa chữa</button>
      </div>
      ${card('Phiếu sửa chữa thiết bị', '<div data-list></div>')}`;
    el.querySelector('[data-status]').addEventListener('change', (e) => { status = e.target.value; load(); });

    onAction(el, {
      create: async () => {
        const rooms = await api.get('/rooms');
        const m = modal({
          title: 'Lập phiếu sửa chữa',
          body: `<div class="form-grid">
            ${selectField('room_id', 'Phòng', options(rooms.map((r) => ({ value: r.id, text: r.room_code })), '', '-- Chọn phòng --'), { required: true })}
            ${selectField('equipment_id', 'Thiết bị hỏng', '<option value="">-- Chọn phòng trước --</option>')}
            ${selectField('source', 'Nguồn phát hiện', options(['PERIODIC', 'TENANT_REPORT']), { required: true })}
            <label class="full">Nội dung hư hỏng / sửa chữa *<textarea name="description" rows="2" required></textarea></label>
          </div>`,
          onSubmit: async (d) => {
            await api.post('/maintenance', d);
            toast('Đã lập phiếu, chờ Chủ trọ duyệt', 'success');
            await load();
          },
        });
        m.querySelector('[name=room_id]').addEventListener('change', async (e) => {
          const sel = m.querySelector('[name=equipment_id]');
          if (!e.target.value) { sel.innerHTML = '<option value="">-- Chọn phòng trước --</option>'; return; }
          const room = await api.get(`/rooms/${e.target.value}`);
          sel.innerHTML = options(room.equipments.map((x) => ({ value: x.equipment_id, text: `${x.name} (${x.condition === 'GOOD' ? 'tốt' : 'hỏng'})` })), '', '-- Không chọn --');
        });
      },
      approve: async (id) => {
        const t = tickets.find((x) => String(x.id) === id);
        const { approval_limit: limit } = await api.get('/maintenance/config');
        modal({
          title: `Duyệt phiếu #${id}`,
          body: `<p>Hạn mức tham khảo: <b>${money(limit)}</b></p><div class="form-grid">
            ${field('cost', 'Chi phí dự toán (đ)', { type: 'number', value: t.cost, required: true, attrs: 'min="0" step="1000"' })}
            ${t.equipment_id ? field('used_from_stock', 'Số lượng lấy từ kho để thay', { type: 'number', value: t.used_from_stock, attrs: 'min="0"' }) : ''}</div>`,
          submitText: 'Duyệt',
          onSubmit: async (data) => { await api.post(`/maintenance/${id}/approve`, data); toast('Đã duyệt', 'success'); await load(); },
        });
      },
      resubmit: async (id) => {
        const t = tickets.find((x) => String(x.id) === id);
        modal({
          title: `Bổ sung phiếu #${id}`,
          body: `<p>Lý do bị từ chối: ${esc(t.rejection_reason)}</p><label class="full">Mô tả *<textarea name="description" rows="3" required maxlength="500">${esc(t.description)}</textarea></label>`,
          submitText: 'Gửi lại',
          onSubmit: async (data) => { await api.post(`/maintenance/${id}/resubmit`, data); toast('Đã gửi lại phiếu', 'success'); await load(); },
        });
      },
      close: async (id) => {
        if (!(await confirmBox('Đóng phiếu này? Thiết bị sẽ trở lại trạng thái Tốt, không trừ kho.'))) return;
        await api.post(`/maintenance/${id}/close`); toast('Đã đóng phiếu', 'success'); await load();
      },
      reject: async (id) => {
        const m = modal({ title: `Từ chối phiếu #${id}`, body: '<label class="full">Lý do từ chối *<textarea name="reason" rows="3" required maxlength="500"></textarea></label>', submitText: 'Từ chối', onSubmit: async (data) => { await api.post(`/maintenance/${id}/reject`, data); toast('Đã từ chối phiếu', 'success'); await load(); } });
      },
      complete: async (id) => {
        modal({
          title: `Hoàn thành phiếu #${id}`,
          body: `<p>Chi phí dự kiến: chỉ dùng để duyệt. Nhập chi phí thực tế nếu đã biết; để trống nếu chưa được ghi nhận.</p>${field('actual_cost', 'Chi phí thực tế (đ)', { type: 'number', attrs: 'min="0" step="1000"' })}`,
          submitText: 'Hoàn thành sửa chữa',
          onSubmit: async (data) => { await api.post(`/maintenance/${id}/complete`, data); toast('Đã hoàn thành sửa chữa', 'success'); await load(); },
        });
      },
    });
    await load();
  },
};