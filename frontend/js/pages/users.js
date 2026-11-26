// Quản lý nhân viên (chỉ Chủ trọ)
import { api, session } from '../api.js';
import { esc, date, label, badge, table, card, modal, field, selectField, options, onAction, toast, confirmBox } from '../ui.js';

export default {
  async render(el) {
    const form = (u = {}) => `<div class="form-grid">
      ${u.id ? '' : field('username', 'Tên đăng nhập', { required: true, attrs: 'pattern="[a-zA-Z0-9_.]{3,50}"' })}
      ${u.id ? '' : field('password', 'Mật khẩu', { type: 'password', required: true, attrs: 'minlength="6"' })}
      ${field('full_name', 'Họ và tên', { value: u.full_name, required: true })}
      ${field('phone', 'Số điện thoại', { value: u.phone })}
      ${selectField('gender', 'Giới tính', options(['MALE', 'FEMALE', 'OTHER'], u.gender, '--'))}
      ${field('position', 'Chức vụ', { value: u.position || 'Nhân viên' })}
      ${field('hired_date', 'Ngày vào làm', { type: 'date', value: u.hired_date })}
      ${field('address', 'Địa chỉ', { value: u.address, cls: 'full' })}
    </div>`;

    const load = async () => {
      el.rows = await api.get('/users');
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Họ tên', render: (u) => `<b>${esc(u.full_name)}</b>` },
        { label: 'Tên đăng nhập', key: 'username' },
        { label: 'Vai trò', render: (u) => badge(u.role) },
        { label: 'Chức vụ', key: 'position' },
        { label: 'Điện thoại', key: 'phone' },
        { label: 'Giới tính', render: (u) => label(u.gender) },
        { label: 'Ngày vào làm', render: (u) => date(u.hired_date) },
        { label: 'Trạng thái', render: (u) => badge(u.status, u.status === 'ACTIVE' ? 'Hoạt động' : undefined) },
      ], el.rows, {
        actions: (u) => `
          <button class="btn btn-sm" data-action="edit" data-id="${u.id}">Sửa</button>
          <button class="btn btn-sm" data-action="reset" data-id="${u.id}">Đặt lại MK</button>
          ${u.role === 'STAFF' && u.id !== session.user.id ? `<button class="btn btn-sm ${u.status === 'ACTIVE' ? 'btn-danger' : 'btn-success'}" data-action="lock" data-id="${u.id}">
            ${u.status === 'ACTIVE' ? 'Khóa' : 'Mở khóa'}</button>` : ''}`,
      });
    };

    el.innerHTML = `
      <div class="toolbar"><span class="spacer"></span><button class="btn btn-primary" data-action="create">+ Thêm nhân viên</button></div>
      ${card('Tài khoản nhân viên', '<div data-list></div>')}`;

    onAction(el, {
      create: () => modal({ title: 'Thêm nhân viên', body: form(), wide: true, onSubmit: async (d) => { await api.post('/users', d); toast('Đã tạo tài khoản', 'success'); await load(); } }),
      edit: (id) => modal({
        title: 'Sửa thông tin nhân viên', body: form(el.rows.find((u) => String(u.id) === id)), wide: true,
        onSubmit: async (d) => { await api.put(`/users/${id}`, d); toast('Đã cập nhật', 'success'); await load(); },
      }),
      reset: (id) => modal({
        title: 'Đặt lại mật khẩu', body: field('password', 'Mật khẩu mới', { type: 'password', required: true, attrs: 'minlength="6"' }),
        onSubmit: async (d) => { await api.post(`/users/${id}/reset-password`, d); toast('Đã đặt lại mật khẩu', 'success'); },
      }),
      lock: async (id) => {
        const u = el.rows.find((x) => String(x.id) === id);
        const next = u.status === 'ACTIVE' ? 'LOCKED' : 'ACTIVE';
        if (!(await confirmBox(`${next === 'LOCKED' ? 'Khóa' : 'Mở khóa'} tài khoản ${u.username}?`))) return;
        await api.patch(`/users/${id}/status`, { status: next }); await load();
      },
    });
    await load();
  },
};
