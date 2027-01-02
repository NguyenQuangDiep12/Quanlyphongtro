// Hồ sơ khách thuê
import { api } from '../api.js';
import { esc, date, badge, label, table, card, modal, field, selectField, options, onAction, toast, confirmBox } from '../ui.js';

export function tenantForm(t = {}) {
  return `<div class="form-grid">
    ${field('full_name', 'Họ và tên', { value: t.full_name, required: true })}
    ${field('identity_number', 'Số CMND/CCCD', { value: t.identity_number, required: true, attrs: 'pattern="\\d{9}|\\d{12}"', hint: '9 hoặc 12 số' })}
    ${field('phone', 'Số điện thoại', { value: t.phone, required: true, attrs: 'pattern="0\\d{9,10}"' })}
    ${field('date_of_birth', 'Ngày sinh', { type: 'date', value: t.date_of_birth })}
    ${selectField('gender', 'Giới tính', options(['MALE', 'FEMALE', 'OTHER'], t.gender, '--'))}
    ${field('email', 'Email', { type: 'email', value: t.email })}
    ${field('occupation', 'Nghề nghiệp', { value: t.occupation })}
    ${field('hometown', 'Quê quán', { value: t.hometown })}
    ${field('permanent_address', 'Nơi đăng ký thường trú', { value: t.permanent_address, cls: 'full' })}
  </div>`;
}

/** Mở form thêm khách, trả về Promise<khách mới | null>. Dùng lại ở trang Tiếp nhận khách. */
export function createTenant() {
  return new Promise((resolve) => {
    let created = null;
    const m = modal({
      title: 'Thêm khách thuê', body: tenantForm(), wide: true,
      onSubmit: async (d) => { created = await api.post('/tenants', d); toast('Đã thêm khách thuê', 'success'); },
    });
    new MutationObserver((_, obs) => {
      if (!document.body.contains(m)) { obs.disconnect(); resolve(created); }
    }).observe(document.getElementById('modal-root'), { childList: true });
  });
}

export default {
  async render(el) {
    let q = '';
    const load = async () => {
      el.rows = await api.get(`/tenants${q ? '?q=' + encodeURIComponent(q) : ''}`);
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Họ tên', render: (t) => `<b>${esc(t.full_name)}</b>` },
        { label: 'CMND/CCCD', key: 'identity_number' },
        { label: 'Điện thoại', key: 'phone' },
        { label: 'Giới tính', render: (t) => label(t.gender) },
        { label: 'Nghề nghiệp', key: 'occupation' },
        { label: 'Phòng đang thuê', render: (t) => (t.current_room ? badge('OCCUPIED', t.current_room) : '—') },
      ], el.rows, {
        actions: (t) => `
          <button class="btn btn-sm" data-action="view" data-id="${t.id}">Chi tiết</button>
          <button class="btn btn-sm" data-action="edit" data-id="${t.id}">Sửa</button>
          <button class="btn btn-sm btn-danger" data-action="delete" data-id="${t.id}">Xóa</button>`,
      });
    };

    el.innerHTML = `
      <div class="toolbar">
        <input data-q placeholder="Tìm theo tên, CCCD, SĐT...">
        <span class="spacer"></span>
        <button class="btn btn-primary" data-action="create">+ Thêm khách thuê</button>
      </div>
      ${card('Hồ sơ khách thuê', '<div data-list></div>')}`;
    el.querySelector('[data-q]').addEventListener('input', (e) => { q = e.target.value; load(); });

    onAction(el, {
      create: async () => { if (await createTenant()) await load(); },
      edit: (id) => {
        const t = el.rows.find((x) => String(x.id) === id);
        modal({
          title: 'Sửa hồ sơ khách thuê', body: tenantForm(t), wide: true,
          onSubmit: async (d) => { await api.put(`/tenants/${id}`, d); toast('Đã cập nhật', 'success'); await load(); },
        });
      },
      view: async (id) => {
        const t = await api.get(`/tenants/${id}`);
        modal({
          title: t.full_name, wide: true,
          body: `<dl class="info-list">
              <dt>CMND/CCCD</dt><dd>${esc(t.identity_number)}</dd>
              <dt>Ngày sinh</dt><dd>${date(t.date_of_birth) || '—'}</dd>
              <dt>Giới tính</dt><dd>${label(t.gender) || '—'}</dd>
              <dt>Điện thoại / Email</dt><dd>Số điện thoại: ${esc(t.phone)}.${t.email ? ' Email: ' + esc(t.email) + '.' : ''}</dd>
              <dt>Nghề nghiệp</dt><dd>${esc(t.occupation) || '—'}</dd>
              <dt>Quê quán</dt><dd>${esc(t.hometown) || '—'}</dd>
              <dt>Thường trú</dt><dd>${esc(t.permanent_address) || '—'}</dd>
            </dl>
            <h4>Hợp đồng</h4>
            ${table([
              { label: 'Mã HĐ', key: 'code' }, { label: 'Phòng', key: 'room_code' },
              { label: 'Từ', render: (c) => date(c.start_date) }, { label: 'Đến', render: (c) => date(c.end_date) },
              { label: 'Trạng thái', render: (c) => badge(c.status) },
            ], t.contracts, { empty: 'Chưa có hợp đồng' })}`,
        });
      },
      delete: async (id) => {
        if (!(await confirmBox('Xóa hồ sơ khách thuê này?', 'Xóa'))) return;
        await api.del(`/tenants/${id}`); toast('Đã xóa', 'success'); await load();
      },
    });
    await load();
  },
};
