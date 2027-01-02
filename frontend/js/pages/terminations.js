// Trả phòng (Chức năng 3)
import { api, session } from '../api.js';
import { esc, money, date, badge, table, card, modal, field, selectField, options, onAction, toast, confirmBox, todayStr } from '../ui.js';
import { openInvoice, totalText } from './invoices.js';

async function openCreate(reload) {
  const contracts = (await api.get('/contracts?status=ACTIVE')).filter((c) => !c.has_termination);
  if (!contracts.length) return toast('Không có hợp đồng nào đang hiệu lực', 'error');
  const readForm = () => {
    const readings = {};
    m.querySelectorAll('[data-sid]').forEach((row) => {
      readings[row.dataset.sid] = { new_index: row.querySelector('[data-new]').value };
    });
    return readings;
  };
  const m = modal({
    title: 'Tiếp nhận yêu cầu trả phòng', wide: true, submitText: 'Lập hóa đơn tất toán',
    body: `<div class="form-grid">
        ${selectField('contract_id', 'Phòng / hợp đồng', options(contracts.map((c) => ({ value: c.id, text: `${c.room_code} – ${c.tenant_name} (${c.code})` })), '', '-- Chọn --'), { required: true })}
        ${field('move_out_date', 'Ngày trả phòng', { type: 'date', value: todayStr(), required: true })}
      </div>
      <div data-prepare class="muted">Chọn hợp đồng để kiểm tra phòng.</div>`,
    onSubmit: async (d) => {
      const readings = readForm();
      const equipment_checks = [...m.querySelectorAll('[data-check-row]')].map((row) => ({
        room_equipment_id: row.dataset.checkRow,
        condition_at_check: row.querySelector('[data-check-condition]').value,
        notes: row.querySelector('[data-check-notes]').value,
      }));
      const r = await api.post('/terminations', { ...d, readings, equipment_checks });
      toast(`Đã lập hóa đơn tất toán ${r.invoice_code}: ${totalText(r.invoice_total)} – chờ Chủ trọ duyệt`, 'success');
      await reload();
    },
  });
  let request = 0;
  let timer;
  const preview = async () => {
    const out = m.querySelector('[data-preview]');
    if (!out) return;
    const current = ++request;
    const value = (name) => m.querySelector(`[name=${name}]`).value;
    let html;
    try {
      const p = await api.post('/terminations/preview', {
        contract_id: value('contract_id'), move_out_date: value('move_out_date'), readings: readForm(),
        damage_fee: value('damage_fee'), equipment_note: value('equipment_note'),
      });
      html = `<table><thead><tr><th>Khoản</th><th class="right">Thành tiền</th></tr></thead><tbody>
          ${p.lines.map((l) => `<tr><td>${esc(l.description)}</td><td class="right">${money(l.amount)}</td></tr>`).join('')}
        </tbody></table>
        <div class="total-box"><span>${p.total < 0 ? 'Hoàn lại cho khách' : 'Khách cần trả thêm'}</span><span>${money(Math.abs(p.total))}</span></div>`;
    } catch (err) { html = `<div class="alert red">${esc(err.message)}</div>`; }
    if (current === request) out.innerHTML = html;
  };
  m.addEventListener('input', (e) => {
    if (e.target.name === 'contract_id') return;
    clearTimeout(timer);
    timer = setTimeout(preview, 300);
  });
  m.querySelector('[name=contract_id]').addEventListener('change', async (e) => {
    const box = m.querySelector('[data-prepare]');
    if (!e.target.value) return;
    try {
      const p = await api.get(`/terminations/prepare?contract_id=${e.target.value}`);
      box.className = 'stack';
      box.innerHTML = `
        ${p.unpaid_invoices.length ? `<div class="alert red">Khách còn ${p.unpaid_invoices.length} hóa đơn chưa thanh toán (${p.unpaid_invoices.map((i) => esc(i.code)).join(', ')}). Cần thu đủ trước khi trả phòng.</div>` : ''}
        <dl class="info-list"><dt>Tiền cọc sẽ khấu trừ</dt><dd>${money(p.contract.deposit_amount)}</dd></dl>
        <h4>1. Kiểm tra thiết bị trong phòng</h4>
        <table><thead><tr><th>Thiết bị</th><th>Tình trạng hiện tại</th><th>Kết quả kiểm tra</th><th>Ghi chú</th></tr></thead><tbody>
          ${p.equipments.map((x) => `<tr data-check-row="${x.room_equipment_id}"><td>${esc(x.name)} #${x.room_equipment_id}</td><td>${badge(x.condition)}</td>
            <td><select data-check-condition><option value="GOOD" ${x.condition === 'GOOD' ? 'selected' : ''}>Tốt</option><option value="BROKEN" ${x.condition === 'BROKEN' ? 'selected' : ''}>Hỏng</option><option value="UNREPAIRABLE" ${x.condition === 'UNREPAIRABLE' ? 'selected' : ''}>Không thể sửa</option></select></td>
            <td><input data-check-notes maxlength="500" placeholder="Mô tả hư hỏng / ghi chú"></td></tr>`).join('')}
        </tbody></table>
        <div class="form-grid">
          ${field('damage_fee', 'Khoản bồi thường đề xuất (chờ Chủ trọ duyệt)', { type: 'number', value: 0, attrs: 'min="0" step="1000"' })}
          ${field('equipment_note', 'Ghi chú tình trạng CSVC', {})}
        </div>
        <h4>2. Chốt chỉ số điện, nước</h4>
        <table><thead><tr><th>Dịch vụ</th><th>Chỉ số cũ</th><th>Chỉ số chốt *</th></tr></thead><tbody>
          ${p.metered.map((s) => `<tr data-sid="${s.id}"><td>${esc(s.name)} (${esc(s.unit)})</td><td>${s.old_index}</td>
            <td><input data-new type="number" step="0.1" min="${s.old_index}" required value="${s.old_index}" style="width:120px"></td></tr>`).join('')}
        </tbody></table>
        <h4>3. Tạm tính tất toán</h4>
        <div data-preview class="stack"></div>`;
      preview();
    } catch (err) { toast(err.message, 'error'); }
  });
}

export default {
  async render(el, ctx) {
    const load = async () => {
      const rows = await api.get('/terminations');
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Hợp đồng', render: (r) => `<b>${esc(r.contract_code)}</b>` },
        { label: 'Phòng', key: 'room_code' },
        { label: 'Khách thuê', key: 'tenant_name' },
        { label: 'Ngày trả', render: (r) => date(r.move_out_date) },
        { label: 'Bồi thường', render: (r) => money(r.damage_fee), cls: 'right' },
        { label: 'Tất toán', render: (r) => `${totalText(r.invoice_total)}<br>${badge(r.invoice_status)}`, cls: 'right' },
        { label: 'Trạng thái', render: (r) => badge(r.status) },
      ], rows, {
        empty: 'Chưa có yêu cầu trả phòng',
        actions: (r) => [
          `<button class="btn btn-sm" data-action="inspection" data-id="${r.id}">Kết quả kiểm tra</button>`,
          `<button class="btn btn-sm" data-action="invoice" data-id="${r.settlement_invoice_id}">
            ${r.status === 'APPROVED' && r.invoice_status !== 'PAID' ? (r.invoice_total < 0 ? 'Hoàn cọc' : 'Thu tiền') : 'Hóa đơn'}</button>`,
          r.status === 'PENDING_APPROVAL' && session.isOwner()
            ? `<button class="btn btn-sm btn-success" data-action="approve" data-id="${r.id}">Duyệt</button>
               <button class="btn btn-sm btn-danger" data-action="reject" data-id="${r.id}">Từ chối</button>` : '',
          r.status === 'APPROVED' ? `<button class="btn btn-sm btn-primary" data-action="complete" data-id="${r.id}" ${r.invoice_status === 'PAID' ? '' : 'disabled title="Cần thanh toán/hoàn cọc trước"'}>Lập biên bản</button>` : '',
        ].join(''),
      });
    };

    el.innerHTML = `
      <div class="toolbar"><span class="spacer"></span>
        <button class="btn btn-primary" data-action="create">+ Tiếp nhận trả phòng</button></div>
      <div class="alert green">Quy trình: Bước 1, kiểm tra phòng, cơ sở vật chất và chốt chỉ số. Bước 2, lập hóa đơn tất toán và khấu trừ tiền cọc. Bước 3, Chủ trọ duyệt. Bước 4, khách thanh toán phần còn thiếu hoặc nhận lại tiền cọc. Bước 5, lập biên bản kết thúc hợp đồng và chuyển phòng về trạng thái Trống.</div>
      ${card('Yêu cầu trả phòng', '<div data-list></div>')}`;
    const reload = async () => { await load(); ctx.refreshNav(); };

    onAction(el, {
      create: () => openCreate(reload),
      invoice: (id) => openInvoice(id, reload),
      inspection: async (id) => {
        const record = await api.get(`/terminations/${id}`);
        modal({ title: `Kiểm tra tài sản của hợp đồng ${record.contract_code}`, body: table([
          { label: 'Thiết bị', render: (item) => `${esc(item.equipment_name)} #${item.room_equipment_id}` },
          { label: 'Kết quả', render: (item) => badge(item.condition_at_check) },
          { label: 'Ghi chú', key: 'notes' }, { label: 'Người kiểm tra', key: 'checked_by_name' },
          { label: 'Thời điểm', render: (item) => date(item.checked_at) },
        ], record.equipment_checks, { empty: 'Không có kết quả kiểm tra' }) });
      },
      approve: async (id) => { await api.post(`/terminations/${id}/approve`); toast('Đã duyệt tất toán', 'success'); await reload(); },
      reject: async (id) => {
        if (!(await confirmBox('Từ chối hóa đơn tất toán? Nhân viên sẽ phải kiểm tra và lập lại.', 'Từ chối'))) return;
        await api.post(`/terminations/${id}/reject`); await reload();
      },
      complete: async (id) => {
        if (!(await confirmBox('Lập biên bản kết thúc hợp đồng và trả phòng về trạng thái Trống?', 'Lập biên bản'))) return;
        await api.post(`/terminations/${id}/complete`); toast('Đã kết thúc hợp đồng', 'success'); await reload();
      },
    });
    await load();
  },
};
