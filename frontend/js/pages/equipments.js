// Kho thiết bị
import { api } from '../api.js';
import { table, card, modal, field, onAction, toast, esc } from '../ui.js';

export default {
  async render(el) {
    const load = async () => {
      const rows = await api.get('/equipments');
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Thiết bị', render: (r) => `<b>${esc(r.name)}</b>` },
        { label: 'Đơn vị', key: 'unit' },
        { label: 'Tồn kho', render: (r) => `<b>${r.stock_quantity}</b>`, cls: 'right' },
        { label: 'Đang lắp ở phòng', key: 'in_rooms', cls: 'right' },
        { label: 'Đang hỏng', render: (r) => (r.broken ? `<span class="badge red">${r.broken}</span>` : '0'), cls: 'right' },
      ], rows, {
        actions: (r) => `
          <button class="btn btn-sm btn-success" data-action="stock" data-id="${r.id}">Nhập / xuất kho</button>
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
    });
    await load();
  },
};
