// Sửa chữa thiết bị (Chức năng 2)
import { api, session } from '../api.js';
import { esc, money, date, badge, table, card, modal, field, selectField, options, onAction, toast, confirmBox } from '../ui.js';

export default {
  async render(el) {
    let status = '';
    const { approval_limit: limit } = await api.get('/maintenance/config');
    const load = async () => {
      const rows = await api.get(`/maintenance${status ? '?status=' + status : ''}`);
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Ngày', render: (r) => date(r.created_at) },
        { label: 'Phòng', render: (r) => `<b>${esc(r.room_code)}</b>` },
        { label: 'Thiết bị', render: (r) => esc(r.equipment_name) || '—' },
        { label: 'Nguồn', render: (r) => badge(r.source) },
        { label: 'Nội dung', key: 'description' },
        { label: 'Chi phí', render: (r) => money(r.cost), cls: 'right' },
        { label: 'Trạng thái', render: (r) => badge(r.status) },
        { label: 'Người lập', key: 'created_by_name' },
      ], rows, {
        empty: 'Chưa có phiếu sửa chữa',
        actions: (r) => [
          r.status === 'PENDING_APPROVAL' && session.isOwner()
            ? `<button class="btn btn-sm btn-success" data-action="approve" data-id="${r.id}">Duyệt</button>
               <button class="btn btn-sm btn-danger" data-action="reject" data-id="${r.id}">Từ chối</button>` : '',
          r.status === 'APPROVED' ? `<button class="btn btn-sm btn-primary" data-action="complete" data-id="${r.id}">Hoàn thành</button>` : '',
        ].join(''),
      });
    };

    el.innerHTML = `
      <div class="toolbar">
        <select data-status>${options(['PENDING_APPROVAL', 'APPROVED', 'DONE', 'REJECTED'], '', 'Tất cả trạng thái')}</select>
        <span class="spacer"></span>
        <button class="btn btn-primary" data-action="create">+ Lập phiếu sửa chữa</button>
      </div>
      <div class="alert">Chi phí trên ${money(limit)} cần Chủ trọ duyệt trước khi sửa. Khi hoàn thành, hệ thống tự trừ vật tư trong kho và cập nhật tình trạng thiết bị.</div>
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
            ${field('cost', 'Chi phí dự kiến (đ)', { type: 'number', value: 0, attrs: 'min="0" step="1000"' })}
            ${field('used_from_stock', 'Số lượng lấy từ kho để thay', { type: 'number', value: 0, attrs: 'min="0"' })}
            <label class="full">Nội dung hư hỏng / sửa chữa *<textarea name="description" rows="2" required></textarea></label>
          </div>`,
          onSubmit: async (d) => {
            const r = await api.post('/maintenance', d);
            toast(r.status === 'PENDING_APPROVAL' ? 'Đã lập phiếu, chờ Chủ trọ duyệt chi phí' : 'Đã lập phiếu sửa chữa', 'success');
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
      approve: async (id) => { await api.post(`/maintenance/${id}/approve`); toast('Đã duyệt', 'success'); await load(); },
      reject: async (id) => {
        if (!(await confirmBox('Từ chối phiếu sửa chữa này?', 'Từ chối'))) return;
        await api.post(`/maintenance/${id}/reject`); await load();
      },
      complete: async (id) => {
        if (!(await confirmBox('Xác nhận đã sửa xong? Vật tư sẽ được trừ khỏi kho.'))) return;
        await api.post(`/maintenance/${id}/complete`); toast('Đã hoàn thành sửa chữa', 'success'); await load();
      },
    });
    await load();
  },
};
