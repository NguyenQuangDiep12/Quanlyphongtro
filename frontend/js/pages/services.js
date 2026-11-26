// Dịch vụ & bảng giá - Chủ trọ quy định
import { api, session } from '../api.js';
import { esc, money, badge, table, card, modal, field, selectField, options, onAction, toast } from '../ui.js';

export default {
  async render(el) {
    const owner = session.isOwner();
    const form = (s = {}) => `<div class="form-grid">
      ${field('name', 'Tên dịch vụ', { value: s.name, required: true })}
      ${field('unit', 'Đơn vị tính', { value: s.unit, required: true, hint: 'kWh, m3, tháng...' })}
      ${field('unit_price', 'Đơn giá (đ)', { type: 'number', value: s.unit_price, required: true, attrs: 'min="0" step="100"' })}
      ${selectField('type', 'Cách tính', options(['METERED', 'FIXED'], s.type), { required: true })}
      ${selectField('status', 'Trạng thái', options([{ value: 'ACTIVE', text: 'Đang áp dụng' }, { value: 'INACTIVE', text: 'Ngừng' }], s.status || 'ACTIVE'))}
    </div>
    <p class="muted">Thay đổi đơn giá chỉ áp dụng cho hóa đơn lập sau này; hóa đơn cũ giữ nguyên đơn giá đã chốt.</p>`;

    const load = async () => {
      el.rows = await api.get('/services');
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Dịch vụ', render: (s) => `<b>${esc(s.name)}</b>` },
        { label: 'Đơn giá', render: (s) => `${money(s.unit_price)} / ${esc(s.unit)}`, cls: 'right' },
        { label: 'Cách tính', render: (s) => badge(s.type) },
        { label: 'Trạng thái', render: (s) => badge(s.status === 'ACTIVE' ? 'DONE' : 'INACTIVE', s.status === 'ACTIVE' ? 'Đang áp dụng' : 'Ngừng') },
      ], el.rows, { actions: owner ? (s) => `<button class="btn btn-sm" data-action="edit" data-id="${s.id}">Sửa giá</button>` : undefined });
    };

    el.innerHTML = `
      <div class="toolbar"><span class="spacer"></span>
        ${owner ? '<button class="btn btn-primary" data-action="create">+ Thêm dịch vụ</button>' : ''}</div>
      ${card('Bảng giá dịch vụ', '<div data-list></div>')}
      ${owner ? '' : '<p class="muted">Chỉ Chủ trọ được thay đổi bảng giá dịch vụ.</p>'}`;

    onAction(el, {
      create: () => modal({ title: 'Thêm dịch vụ', body: form(), onSubmit: async (d) => { await api.post('/services', d); toast('Đã thêm dịch vụ', 'success'); await load(); } }),
      edit: (id) => modal({
        title: 'Sửa dịch vụ', body: form(el.rows.find((s) => String(s.id) === id)),
        onSubmit: async (d) => { await api.put(`/services/${id}`, d); toast('Đã cập nhật bảng giá', 'success'); await load(); },
      }),
    });
    await load();
  },
};
