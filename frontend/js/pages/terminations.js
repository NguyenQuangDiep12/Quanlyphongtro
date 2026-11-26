// Trả phòng (Chức năng 3)
import { api, session } from '../api.js';
import { esc, money, date, badge, table, card, modal, field, selectField, options, onAction, toast, confirmBox, todayStr } from '../ui.js';
import { openInvoice } from './invoices.js';

async function openCreate(reload) {
  const contracts = await api.get('/contracts?status=ACTIVE');
  if (!contracts.length) return toast('Không có hợp đồng nào đang hiệu lực', 'error');
  const m = modal({
    title: 'Tiếp nhận yêu cầu trả phòng', wide: true, submitText: 'Lập hóa đơn tất toán',
    body: `<div class="form-grid">
        ${selectField('contract_id', 'Phòng / hợp đồng', options(contracts.map((c) => ({ value: c.id, text: `${c.room_code} – ${c.tenant_name} (${c.code})` })), '', '-- Chọn --'), { required: true })}
        ${field('move_out_date', 'Ngày trả phòng', { type: 'date', value: todayStr(), required: true })}
      </div>
      <div data-prepare class="muted">Chọn hợp đồng để kiểm tra phòng.</div>`,
    onSubmit: async (d) => {
      const readings = {};
      m.querySelectorAll('[data-sid]').forEach((row) => {
        readings[row.dataset.sid] = { new_index: row.querySelector('[data-new]').value };
      });
      const r = await api.post('/terminations', { ...d, readings });
      toast(`Đã lập hóa đơn tất toán ${r.invoice_code}: ${money(r.invoice_total)} – chờ Chủ trọ duyệt`, 'success');
      await reload();
    },
  });
  m.querySelector('[name=contract_id]').addEventListener('change', async (e) => {
    const box = m.querySelector('[data-prepare]');
    if (!e.target.value) return;
    try {
      const p = await api.get(`/terminations/prepare?contract_id=${e.target.value}`);
      box.className = '';
      box.innerHTML = `
        ${p.unpaid_invoices.length ? `<div class="alert red">Khách còn ${p.unpaid_invoices.length} hóa đơn chưa thanh toán (${p.unpaid_invoices.map((i) => esc(i.code)).join(', ')}). Cần thu đủ trước khi trả phòng.</div>` : ''}
        <dl class="info-list"><dt>Tiền cọc sẽ khấu trừ</dt><dd>${money(p.contract.deposit_amount)}</dd></dl>
        <h4>1. Kiểm tra thiết bị trong phòng</h4>
        ${table([{ label: 'Thiết bị', key: 'name' }, { label: 'SL', key: 'quantity' }, { label: 'Tình trạng', render: (x) => badge(x.condition) }], p.equipments)}
        <div class="form-grid">
          ${field('damage_fee', 'Tiền bồi thường hư hỏng (đ)', { type: 'number', value: 0, attrs: 'min="0" step="1000"' })}
          ${field('equipment_note', 'Ghi chú tình trạng CSVC', {})}
        </div>
        <h4>2. Chốt chỉ số điện, nước</h4>
        <table><thead><tr><th>Dịch vụ</th><th>Chỉ số cũ</th><th>Chỉ số chốt *</th></tr></thead><tbody>
          ${p.metered.map((s) => `<tr data-sid="${s.id}"><td>${esc(s.name)} (${esc(s.unit)})</td><td>${s.old_index}</td>
            <td><input data-new type="number" step="0.1" min="${s.old_index}" required value="${s.old_index}" style="width:120px"></td></tr>`).join('')}
        </tbody></table>`;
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
        { label: 'Tất toán', render: (r) => `${money(r.invoice_total)}<br>${badge(r.invoice_status)}`, cls: 'right' },
        { label: 'Trạng thái', render: (r) => badge(r.status) },
      ], rows, {
        empty: 'Chưa có yêu cầu trả phòng',
        actions: (r) => [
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
      <div class="alert green">Quy trình: kiểm tra phòng, CSVC và chốt chỉ số → lập hóa đơn tất toán (khấu trừ tiền cọc) → Chủ trọ duyệt
        → khách thanh toán phần thiếu / nhận lại cọc → lập biên bản kết thúc hợp đồng, phòng trở về trạng thái Trống.</div>
      ${card('Yêu cầu trả phòng', '<div data-list></div>')}`;
    const reload = async () => { await load(); ctx.refreshNav(); };

    onAction(el, {
      create: () => openCreate(reload),
      invoice: (id) => openInvoice(id, reload),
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
