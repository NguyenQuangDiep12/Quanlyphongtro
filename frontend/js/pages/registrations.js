// Tiếp nhận khách: phiếu đăng ký + đặt cọc, lập hợp đồng (Chức năng 1)
import { api } from '../api.js';
import { esc, money, date, badge, table, card, modal, field, selectField, options, onAction, toast, confirmBox, todayStr, addMonths } from '../ui.js';
import { createTenant } from './tenants.js';

async function openRegistration(reload) {
  const [rooms, tenants] = await Promise.all([api.get('/rooms?status=AVAILABLE'), api.get('/tenants')]);
  if (!rooms.length) return toast('Hiện không còn phòng trống', 'error');
  const roomOpts = rooms.filter((r) => !r.contract_id).map((r) => ({ value: r.id, text: `${r.room_code} – ${money(r.price)} – tối đa ${r.max_occupants} người` }));
  const tenantOpts = (list) => options(list.map((t) => ({ value: t.id, text: `${t.full_name} – ${t.identity_number}` })), '', '-- Chọn khách thuê --');

  const m = modal({
    title: 'Tiếp nhận khách – Lập phiếu đăng ký',
    wide: true,
    body: `
      <div class="alert green">Chỉ lập phiếu khi khách đồng ý thuê và đã đặt cọc. Phiếu lưu số tiền, ngày nhận cọc và nhân viên ghi nhận.</div>
      <div class="form-grid">
        <label class="full">Khách thuê *
          <div class="toolbar"><select name="tenant_id" required style="flex:1">${tenantOpts(tenants)}</select>
          <button type="button" class="btn" data-new-tenant>+ Khách mới</button></div></label>
        ${selectField('room_id', 'Phòng', options(roomOpts, '', '-- Chọn phòng trống --'), { required: true })}
        ${field('num_occupants', 'Số người ở', { type: 'number', value: 1, required: true, attrs: 'min="1"' })}
        ${field('desired_start_date', 'Ngày dự kiến vào ở', { type: 'date', value: todayStr(), required: true })}
        ${field('deposit_amount', 'Số tiền cọc thực nhận (đ)', { type: 'number', value: rooms[0]?.price ?? '', attrs: 'min="0" step="1000"' })}
        ${field('deposit_paid_at', 'Ngày nhận cọc', { type: 'date', value: todayStr(), required: true })}
        <label class="full">Ghi chú<textarea name="note" rows="2"></textarea></label>
      </div>`,
    submitText: 'Lập phiếu đăng ký',
    onSubmit: async (d) => {
      const r = await api.post('/registrations', d);
      toast(`Đã lập phiếu ${r.code}, cọc ${money(r.deposit_amount)}`, 'success');
      await reload();
    },
  });
  m.querySelector('[name=room_id]').addEventListener('change', (event) => {
    const selected = rooms.find((room) => String(room.id) === event.target.value);
    if (selected) m.querySelector('[name=deposit_amount]').value = selected.price;
  });
  m.querySelector('[data-new-tenant]').addEventListener('click', async () => {
    const t = await createTenant();
    if (!t) return;
    const list = await api.get('/tenants');
    const sel = m.querySelector('[name=tenant_id]');
    sel.innerHTML = tenantOpts(list);
    sel.value = t.id;
  });
}

async function openContract(reg, reload) {
  const services = (await api.get('/services')).filter((s) => s.type === 'FIXED' && s.status === 'ACTIVE');
  modal({
    title: `Lập hợp đồng từ phiếu ${reg.code}`,
    body: `
      <dl class="info-list">
        <dt>Khách thuê</dt><dd>${esc(reg.tenant_name)} (${esc(reg.identity_number)})</dd>
        <dt>Phòng</dt><dd>${esc(reg.room_code)} – ${money(reg.room_price)}/tháng</dd>
        <dt>Tiền cọc</dt><dd>${money(reg.deposit_amount)}</dd>
      </dl>
      <div class="form-grid">
        ${field('start_date', 'Ngày bắt đầu', { type: 'date', value: reg.desired_start_date, required: true })}
        ${field('end_date', 'Ngày kết thúc', { type: 'date', value: addMonths(reg.desired_start_date, 12), required: true })}
      </div>
      <label>Dịch vụ đăng ký thêm (tính cố định hằng tháng)
        <div class="check-list">${services.map((s) => `<label><input type="checkbox" name="service_ids" value="${s.id}" data-multi> ${esc(s.name)} (${money(s.unit_price)})</label>`).join('') || '<span class="muted">Không có</span>'}</div>
      </label>
      <p class="muted">Hợp đồng sẽ ở trạng thái <b>Chờ duyệt</b> cho tới khi Chủ trọ duyệt và ký.</p>`,
    submitText: 'Lập hợp đồng',
    onSubmit: async (d) => {
      const c = await api.post('/contracts', { ...d, registration_id: reg.id });
      toast(`Đã lập hợp đồng ${c.code}, chờ Chủ trọ duyệt`, 'success');
      await reload();
    },
  });
}

export default {
  async render(el, ctx) {
    let status = 'PENDING';
    const load = async () => {
      el.rows = await api.get(`/registrations${status ? '?status=' + status : ''}`);
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Mã phiếu', render: (r) => `<b>${esc(r.code)}</b>` },
        { label: 'Ngày lập', render: (r) => date(r.created_at) },
        { label: 'Khách thuê', render: (r) => `${esc(r.tenant_name)}<br><span class="muted">${esc(r.tenant_phone)}</span>` },
        { label: 'Phòng', key: 'room_code' },
        { label: 'Số người', key: 'num_occupants' },
        { label: 'Tiền cọc', render: (r) => money(r.deposit_amount), cls: 'right' },
        { label: 'Ngày nhận cọc', render: (r) => date(r.deposit_paid_at) },
        { label: 'Vào ở', render: (r) => date(r.desired_start_date) },
        { label: 'Trạng thái', render: (r) => badge(r.status) },
      ], el.rows, {
        empty: 'Không có phiếu đăng ký',
        actions: (r) => (r.status === 'PENDING'
          ? `<button class="btn btn-sm btn-primary" data-action="contract" data-id="${r.id}">Lập hợp đồng</button>
             <button class="btn btn-sm btn-danger" data-action="cancel" data-id="${r.id}">Hủy</button>` : ''),
      });
    };

    el.innerHTML = `
      <div class="toolbar">
        <select data-status>${options(['PENDING', 'CONTRACTED', 'CANCELLED'], status, 'Tất cả')}</select>
        <span class="spacer"></span>
        <button class="btn btn-primary" data-action="create">+ Tiếp nhận khách</button>
      </div>
      ${card('Phiếu đăng ký thuê phòng', '<div data-list></div>')}`;
    el.querySelector('[data-status]').addEventListener('change', (e) => { status = e.target.value; load(); });
    const reload = async () => { await load(); ctx.refreshNav(); };

    onAction(el, {
      create: () => openRegistration(reload),
      contract: (id) => openContract(el.rows.find((r) => String(r.id) === id), reload),
      cancel: async (id) => {
        if (!(await confirmBox('Hủy phiếu đăng ký (khách không thuê nữa)?', 'Hủy phiếu'))) return;
        await api.post(`/registrations/${id}/cancel`); await reload();
      },
    });
    await load();
  },
};
