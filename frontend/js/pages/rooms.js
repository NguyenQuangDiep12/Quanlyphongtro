// Quản lý phòng trọ và thiết bị trong phòng
import { api, session } from '../api.js';
import { esc, money, num, date, badge, table, card, modal, field, options, onAction, toast, confirmBox } from '../ui.js';

let state = { status: '', q: '' };

function roomForm(r = {}) {
  return `<div class="form-grid">
    ${field('room_code', 'Mã phòng', { value: r.room_code, required: true })}
    ${field('floor', 'Tầng', { type: 'number', value: r.floor ?? 1, required: true, attrs: 'min="0"' })}
    ${field('area', 'Diện tích (m²)', { type: 'number', value: r.area, required: true, attrs: 'min="1" step="0.1"' })}
    ${field('price', 'Giá thuê / tháng (đ)', { type: 'number', value: r.price, required: true, attrs: 'min="0" step="1000"' })}
    ${field('max_occupants', 'Số người tối đa', { type: 'number', value: r.max_occupants ?? 4, required: true, attrs: 'min="1" max="10"' })}
    <label class="full">Mô tả<textarea name="description" rows="2">${esc(r.description)}</textarea></label>
  </div>`;
}

async function openDetail(id, reload) {
  const r = await api.get(`/rooms/${id}`);
  const stock = await api.get('/equipments');
  const owner = session.isOwner();
  const m = modal({
    title: `Phòng ${r.room_code}`,
    wide: true,
    body: `
      <dl class="info-list">
        <dt>Trạng thái</dt><dd>${badge(r.status)}</dd>
        <dt>Tầng / Diện tích</dt><dd>Tầng ${r.floor} · ${num(r.area)} m²</dd>
        <dt>Giá thuê</dt><dd>${money(r.price)} / tháng</dd>
        <dt>Số người tối đa</dt><dd>${r.max_occupants}</dd>
        <dt>Khách đang thuê</dt><dd>${r.current_contract
          ? `${esc(r.current_contract.tenant_name)} (${esc(r.current_contract.tenant_phone)}) – HĐ ${esc(r.current_contract.code)} đến ${date(r.current_contract.end_date)}`
          : '—'}</dd>
        <dt>Mô tả</dt><dd>${esc(r.description) || '—'}</dd>
      </dl>
      <h4>Thiết bị trong phòng</h4>
      <div data-eq>${table([
        { label: 'Thiết bị', key: 'name' },
        { label: 'Số lượng', render: (e) => `${e.quantity} ${esc(e.unit)}` },
        { label: 'Tình trạng', render: (e) => badge(e.condition) },
      ], r.equipments, {
        empty: 'Chưa có thiết bị',
        actions: (e) => `
          <button class="btn btn-sm" data-action="toggle" data-id="${e.id}" data-cond="${e.condition === 'GOOD' ? 'BROKEN' : 'GOOD'}">
            ${e.condition === 'GOOD' ? 'Báo hỏng' : 'Đã tốt'}</button>
          <button class="btn btn-sm btn-danger" data-action="remove" data-id="${e.id}">Tháo</button>`,
      })}</div>
      <div class="toolbar">
        <select data-new-eq>${options(stock.map((e) => ({ value: e.id, text: `${e.name} (kho: ${e.stock_quantity})` })), '', '-- Lắp thêm thiết bị từ kho --')}</select>
        <input type="number" data-new-qty value="1" min="1" style="width:90px;min-width:0">
        <button type="button" class="btn" data-action="add">Lắp vào phòng</button>
      </div>
      <h4>Lịch sử thuê</h4>
      ${table([
        { label: 'Hợp đồng', key: 'code' }, { label: 'Khách thuê', key: 'tenant_name' },
        { label: 'Từ', render: (h) => date(h.start_date) }, { label: 'Đến', render: (h) => date(h.end_date) },
        { label: 'Trạng thái', render: (h) => badge(h.status) },
      ], r.history, { empty: 'Chưa có ai thuê' })}`,
    footer: `
      ${r.status === 'AVAILABLE' ? '<button type="button" class="btn" data-action="maint">Chuyển sang bảo trì</button>' : ''}
      ${r.status === 'MAINTENANCE' ? '<button type="button" class="btn btn-success" data-action="free">Hoàn tất bảo trì</button>' : ''}
      ${owner ? '<button type="button" class="btn" data-action="edit">Sửa thông tin</button>' : ''}
      ${owner ? '<button type="button" class="btn btn-danger" data-action="delete">Xóa phòng</button>' : ''}`,
  });
  const refresh = async () => { m.close(); await reload(); await openDetail(id, reload); };
  onAction(m, {
    toggle: async (eid, btn) => { await api.patch(`/rooms/${id}/equipments/${eid}`, { condition: btn.dataset.cond }); await refresh(); },
    remove: async (eid) => {
      if (!(await confirmBox('Tháo thiết bị này khỏi phòng? Thiết bị còn tốt sẽ được trả về kho.'))) return;
      await api.del(`/rooms/${id}/equipments/${eid}`); await refresh();
    },
    add: async () => {
      const eid = m.querySelector('[data-new-eq]').value;
      if (!eid) return toast('Chọn thiết bị cần lắp', 'error');
      await api.post(`/rooms/${id}/equipments`, { equipment_id: eid, quantity: m.querySelector('[data-new-qty]').value });
      toast('Đã lắp thiết bị', 'success'); await refresh();
    },
    maint: async () => { await api.patch(`/rooms/${id}/status`, { status: 'MAINTENANCE' }); await refresh(); },
    free: async () => { await api.patch(`/rooms/${id}/status`, { status: 'AVAILABLE' }); await refresh(); },
    edit: async () => {
      m.close();
      modal({
        title: `Sửa phòng ${r.room_code}`, body: roomForm(r),
        onSubmit: async (d) => { await api.put(`/rooms/${id}`, d); toast('Đã cập nhật phòng', 'success'); await reload(); },
      });
    },
    delete: async () => {
      if (!(await confirmBox(`Xóa phòng ${r.room_code}?`, 'Xóa'))) return;
      await api.del(`/rooms/${id}`); m.close(); toast('Đã xóa phòng', 'success'); await reload();
    },
  });
}

export default {
  async render(el) {
    const load = async () => {
      const qs = new URLSearchParams(Object.entries(state).filter(([, v]) => v)).toString();
      const rows = await api.get(`/rooms${qs ? '?' + qs : ''}`);
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Mã phòng', render: (r) => `<b>${esc(r.room_code)}</b>` },
        { label: 'Tầng', key: 'floor' },
        { label: 'Diện tích', render: (r) => `${num(r.area)} m²` },
        { label: 'Giá thuê', render: (r) => money(r.price), cls: 'right' },
        { label: 'Tối đa', render: (r) => `${r.max_occupants} người` },
        { label: 'Trạng thái', render: (r) => badge(r.status) + (r.broken_count ? ` <span class="badge red">${r.broken_count} TB hỏng</span>` : '') },
        { label: 'Khách thuê', render: (r) => esc(r.tenant_name) || '—' },
      ], rows, { actions: (r) => `<button class="btn btn-sm" data-action="view" data-id="${r.id}">Chi tiết</button>` });
    };

    el.innerHTML = `
      <div class="toolbar">
        <input data-q placeholder="Tìm mã phòng..." value="${esc(state.q)}">
        <select data-status>${options(['AVAILABLE', 'OCCUPIED', 'MAINTENANCE'], state.status, 'Tất cả trạng thái')}</select>
        <span class="spacer"></span>
        ${session.isOwner() ? '<button class="btn btn-primary" data-action="create">+ Thêm phòng</button>' : ''}
      </div>
      ${card('Danh sách phòng', '<div data-list></div>')}`;

    el.querySelector('[data-q]').addEventListener('input', (e) => { state.q = e.target.value; load(); });
    el.querySelector('[data-status]').addEventListener('change', (e) => { state.status = e.target.value; load(); });
    onAction(el, {
      view: (id) => openDetail(id, load),
      create: () => modal({
        title: 'Thêm phòng mới', body: roomForm(),
        onSubmit: async (d) => { await api.post('/rooms', d); toast('Đã thêm phòng', 'success'); await load(); },
      }),
    });
    await load();
  },
};
