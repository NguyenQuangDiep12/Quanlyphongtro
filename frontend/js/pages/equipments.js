// Kho thiết bị
import { api, session } from '../api.js';
import { table, card, modal, field, selectField, options, onAction, toast, esc, money, date, SHOW_DISPOSAL } from '../ui.js';

export default {
  async render(el) {
    const load = async () => {
      const rows = await api.get('/equipments');
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Thiết bị', render: (r) => `<b>${esc(r.name)}</b>` },
        { label: 'Đơn vị', key: 'unit' },
        { label: 'Tồn kho', render: (r) => `<b>${r.stock_quantity}</b>`, cls: 'right' },
        { label: 'Đang lắp ở phòng', key: 'in_rooms', cls: 'right' },
        { label: 'Không sửa được', key: 'unrepairable', cls: 'right' },
        { label: 'Đã tháo', key: 'removed', cls: 'right' },
        ...(SHOW_DISPOSAL ? [{ label: 'Đã thanh lý', key: 'disposed', cls: 'right' }] : []),
        { label: 'Đang hỏng', render: (r) => (r.broken ? `<span class="badge red">${r.broken}</span>` : '0'), cls: 'right' },
        { label: 'Đang sửa', key: 'repairing', cls: 'right' },
      ], rows, {
        actions: (r) => `
          <button class="btn btn-sm btn-success" data-action="stock" data-id="${r.id}">Nhập / xuất kho</button>
          ${SHOW_DISPOSAL ? `<button class="btn btn-sm" data-action="disposals" data-id="${r.id}">Thanh lý</button>` : ''}
          <button class="btn btn-sm" data-action="edit" data-id="${r.id}">Sửa</button>`,
      });
      el.rows = rows;
    };

    el.innerHTML = `
      <div class="toolbar"><span class="spacer"></span><button class="btn btn-primary" data-action="create">+ Thêm thiết bị</button></div>
      ${card('Kho thiết bị', '<div data-list></div>')}`;

    const form = (r = {}) => `<div class="form-grid">
      ${field('name', 'Tên thiết bị', { value: r.name, required: true })}
      ${field('unit', 'Đơn vị tính', { value: r.unit || 'cái', required: true })}
      ${r.id ? '' : field('stock_quantity', 'Số lượng nhập ban đầu', { type: 'number', value: 0, attrs: 'min="0"' })}
    </div>`;

    const openDisposals = async (equipmentId) => {
      const all = await api.get('/equipments/disposals');
      const rows = all.filter((item) => String(item.equipment_id) === String(equipmentId));
      const candidates = (await api.get('/equipments/removed')).filter((item) => String(item.equipment_id) === String(equipmentId));
      const view = modal({
        title: `Lịch sử thanh lý thiết bị ${el.rows.find((item) => String(item.id) === String(equipmentId)).name}`,
        wide: true,
        body: `<h4>Thiết bị đã tháo, chờ thanh lý</h4>${table([
          { label: 'Phòng', key: 'room_code' }, { label: 'Số lượng', key: 'quantity' }, { label: 'Lý do không thể sửa', key: 'unrepairable_reason' },
        ], candidates, { empty: 'Không có thiết bị đang chờ thanh lý', actions: (item) => session.isOwner() ? `<button class="btn btn-sm" data-action="createDisposal" data-id="${item.room_equipment_id}">Lập phiếu</button>` : '' })}
        <h4>Lịch sử phiếu thanh lý</h4>${table([
          { label: 'Phòng', key: 'room_code' }, { label: 'Số lượng', key: 'quantity' }, { label: 'Hình thức', key: 'disposal_type' },
          { label: 'Ngày', render: (item) => date(item.disposal_date) }, { label: 'Lý do', key: 'reason' },
          { label: 'Giá trị thu hồi', render: (item) => item.disposal_value == null ? '—' : money(item.disposal_value) },
          { label: 'Trạng thái', key: 'status' }, { label: 'Người duyệt', render: (item) => esc(item.approved_by_name) || '—' },
        ], rows, { empty: 'Chưa có phiếu thanh lý', actions: (item) => item.status === 'PENDING_APPROVAL' && session.isOwner() ? `<button class="btn btn-sm btn-success" data-action="approveDisposal" data-id="${item.id}">Duyệt</button>` : '' })}`,
      });
      onAction(view, {
        createDisposal: (roomEquipmentId) => modal({
          title: 'Lập phiếu thanh lý',
          body: `<input type="hidden" name="room_equipment_id" value="${roomEquipmentId}"><div class="form-grid">
            ${selectField('disposal_type', 'Hình thức thanh lý', options(['SOLD', 'SCRAPPED', 'DISCARDED']), { required: true })}
            ${field('disposal_date', 'Ngày thanh lý', { type: 'date', required: true, value: new Date().toISOString().slice(0, 10) })}
            ${field('disposal_value', 'Giá trị thu hồi (đ)', { type: 'number', attrs: 'min="0" step="1000"' })}
            <label class="full">Lý do *<textarea name="reason" maxlength="500" required></textarea></label>
            <label class="full">Ghi chú<textarea name="note" maxlength="500"></textarea></label></div>`,
          onSubmit: async (data) => { await api.post('/equipments/disposals', data); toast('Đã lập phiếu thanh lý, chờ OWNER duyệt', 'success'); view.close(); await load(); await openDisposals(equipmentId); },
        }),
        approveDisposal: async (disposalId) => { await api.post(`/equipments/disposals/${disposalId}/approve`); toast('Đã duyệt thanh lý', 'success'); view.close(); await load(); await openDisposals(equipmentId); },
      });
    };

    onAction(el, {
      create: () => modal({
        title: 'Thêm thiết bị', body: form(),
        onSubmit: async (d) => { await api.post('/equipments', d); toast('Đã thêm thiết bị', 'success'); await load(); },
      }),
      edit: (id) => {
        const r = el.rows.find((x) => String(x.id) === id);
        modal({ title: 'Sửa thiết bị', body: form(r), onSubmit: async (d) => { await api.put(`/equipments/${id}`, d); await load(); } });
      },
      stock: (id) => {
        const r = el.rows.find((x) => String(x.id) === id);
        modal({
          title: `Nhập / xuất kho: ${r.name}`,
          body: `<p>Tồn kho hiện tại: <b>${r.stock_quantity} ${esc(r.unit)}</b></p>
            ${field('delta', 'Số lượng thay đổi', { type: 'number', required: true, hint: 'số dương = nhập thêm, số âm = xuất hủy' })}`,
          onSubmit: async (d) => { await api.patch(`/equipments/${id}/stock`, d); toast('Đã cập nhật kho', 'success'); await load(); },
        });
      },
      disposals: (id) => openDisposals(id),
    });
    await load();
  },
};
