// Hóa đơn và thanh toán (Chức năng 5)
import { api, session } from '../api.js';
import { esc, money, num, date, period, label, badge, table, card, modal, field, selectField, options, onAction, toast, confirmBox, printDoc, todayStr } from '../ui.js';

const currentPeriod = () => todayStr().slice(0, 7);

/** Tổng tiền dễ hiểu: số âm nghĩa là hoàn lại cho khách, không hiện dấu trừ. */
export const totalText = (v) => (Number(v) < 0 ? `Hoàn khách ${money(-v)}` : money(v));

/** Hộp thoại lập hóa đơn hằng tháng: chọn hợp đồng + kỳ -> nhập chỉ số điện nước -> xem trước tổng tiền. */
async function openCreate(reload) {
  const contracts = (await api.get('/contracts?status=ACTIVE')).filter((c) => !c.has_termination);
  if (!contracts.length) return toast('Chưa có hợp đồng nào đang hiệu lực', 'error');
  const m = modal({
    title: 'Lập hóa đơn hằng tháng', wide: true, submitText: 'Lập hóa đơn',
    body: `<div class="form-grid">
        ${selectField('contract_id', 'Hợp đồng', options(contracts.map((c) => ({ value: c.id, text: `${c.room_code} – ${c.tenant_name} (${c.code})` })), '', '-- Chọn phòng / hợp đồng --'), { required: true })}
        ${field('period', 'Kỳ hóa đơn', { type: 'month', value: currentPeriod(), required: true })}
      </div>
      <div data-prepare class="muted">Chọn hợp đồng để nhập chỉ số điện, nước.</div>`,
    onSubmit: async (d) => {
      const readings = {};
      m.querySelectorAll('[data-sid]').forEach((row) => {
        readings[row.dataset.sid] = { new_index: row.querySelector('[data-new]').value };
      });
      const r = await api.post('/invoices', { contract_id: d.contract_id, period: d.period, readings });
      toast(`Đã lập hóa đơn ${r.code}: ${money(r.total)}`, 'success');
      await reload();
    },
  });

  let prep = null;
  const box = m.querySelector('[data-prepare]');
  const recalc = () => {
    if (!prep) return;
    let total = Math.round(prep.rent.quantity * prep.rent.unit_price);
    m.querySelectorAll('[data-sid]').forEach((row) => {
      const used = Math.max(0, Number(row.querySelector('[data-new]').value || 0) - Number(row.querySelector('[data-old]').textContent || 0));
      const amount = used * Number(row.dataset.price);
      row.querySelector('[data-amount]').textContent = money(amount);
      total += amount;
    });
    total += prep.fixed.reduce((s, f) => s + Number(f.unit_price), 0);
    m.querySelector('[data-total]').textContent = money(total);
  };
  const loadPrepare = async () => {
    const cid = m.querySelector('[name=contract_id]').value;
    const per = m.querySelector('[name=period]').value;
    if (!cid || !per) return;
    prep = await api.get(`/invoices/prepare?contract_id=${cid}&period=${per}`);
    box.className = '';
    box.innerHTML = `
      ${prep.existing_invoice ? `<div class="alert red">Kỳ này đã có hóa đơn ${esc(prep.existing_invoice)}.</div>` : ''}
      <table>
        <thead><tr><th>Khoản</th><th>Chỉ số cũ</th><th>Chỉ số mới</th><th>Đơn giá</th><th class="right">Thành tiền</th></tr></thead>
        <tbody>
          <tr><td>${esc(prep.rent.description)}</td><td></td><td></td><td>${money(prep.rent.unit_price)}</td>
              <td class="right">${money(Math.round(prep.rent.quantity * prep.rent.unit_price))}</td></tr>
          ${prep.metered.map((s) => `
            <tr data-sid="${s.id}" data-price="${s.unit_price}">
              <td>${esc(s.name)} (${esc(s.unit)})</td>
              <td><span data-old>${s.old_index}</span></td>
              <td><input data-new type="number" step="0.1" min="0" required style="width:110px" placeholder="Nhập"></td>
              <td>${money(s.unit_price)}</td><td class="right" data-amount>${money(0)}</td>
            </tr>`).join('')}
          ${prep.fixed.map((f) => `<tr><td>${esc(f.name)}</td><td></td><td></td><td>${money(f.unit_price)}</td><td class="right">${money(f.unit_price)}</td></tr>`).join('')}
        </tbody>
      </table>
      <div class="total-box"><span>Tổng cộng</span><span data-total></span></div>`;
    box.querySelectorAll('input').forEach((i) => i.addEventListener('input', recalc));
    recalc();
  };
  m.querySelector('[name=contract_id]').addEventListener('change', () => loadPrepare().catch((e) => toast(e.message, 'error')));
  m.querySelector('[name=period]').addEventListener('change', () => loadPrepare().catch((e) => toast(e.message, 'error')));
}

/** Chi tiết hóa đơn + ghi nhận thanh toán. Dùng lại ở trang Trả phòng. */
export async function openInvoice(id, reload) {
  const inv = await api.get(`/invoices/${id}`);
  const totalAmount = Number(inv.total_amount);
  const paidAmount = Number(inv.paid);

  const canPay = !['PAID', 'CANCELLED'].includes(inv.status)
      && paidAmount === 0
      && (inv.type !== 'SETTLEMENT' || inv.termination_status === 'APPROVED')
      && (session.isOwner() || inv.type !== 'MONTHLY'); // hóa đơn tháng: chỉ Chủ trọ duyệt

  const paymentAmount = totalAmount;
const detailTable = (forPrint) => `
    <table>
        <thead>
            <tr>
                <th>STT</th>
                <th>Nội dung</th>
                <th>Số lượng</th>
                <th>Đơn giá</th>
                <th class="right">Thành tiền</th>
            </tr>
        </thead>

        <tbody>
            ${inv.details.map((d, i) => `
                <tr>
                    <td>${i + 1}</td>
                    <td>${esc(d.description.replace(/\s*\(\d+\/\d+\s*ngày\)/i, '').replace('Khấu trừ tiền cọc', 'Trừ tiền cọc khách đã đóng'))}</td>
                    <td>${num(d.quantity)}</td>
                    <td>${money(d.unit_price)}</td>
                    <td class="right">${money(d.amount)}</td>
                </tr>
            `).join('')}
        </tbody>

        <tfoot>
            <tr>
                <td colspan="4">
                    ${inv.type !== 'SETTLEMENT'
                        ? 'TỔNG CỘNG'
                        : totalAmount < 0 ? 'HOÀN LẠI CHO KHÁCH' : 'KHÁCH CẦN TRẢ THÊM'}
                </td>
                <td class="right">${money(Math.abs(totalAmount))}</td>
            </tr>

            ${forPrint ? '' : `
                <tr>
                    <td colspan="4">${totalAmount < 0 ? 'Đã hoàn cho khách' : 'Đã thanh toán'}</td>
                    <td class="right">${money(Math.abs(paidAmount))}</td>
                </tr>
            `}
        </tfoot>
    </table>
`;
  const m = modal({
    title: `Hóa đơn ${inv.code}`, wide: true,
    body: `
      <dl class="info-list">
        <dt>Loại thanh toán / Kỳ thanh toán</dt><dd>${badge(inv.type)} ${inv.period ? period(inv.period) : ''}</dd>
        <dt>Phòng / Khách thuê / SĐT </dt><dd>${esc(inv.room_code)} – ${esc(inv.tenant_name)} (${esc(inv.tenant_phone)})</dd>
        <dt>Ngày lập / Hạn trả</dt><dd>${date(inv.issue_date)} / ${date(inv.due_date)}</dd>
        <dt>Trạng thái</dt><dd>${badge(inv.status)}</dd>
      </dl>
      <div class="table-wrap">${detailTable(false)}</div>
      <h4>Lịch sử thanh toán</h4>
      ${table([
        { label: 'Thời gian', render: (p) => date(p.paid_at) },
        { label: 'Số tiền', render: (p) => totalText(p.amount), cls: 'right' },
        { label: 'Hình thức', render: (p) => label(p.method) },
        { label: 'Người nhận', key: 'received_by_name' }, { label: 'Ghi chú', key: 'note' },
      ], inv.payments, { empty: 'Chưa có thanh toán' })}
      ${inv.termination_status === 'PENDING_APPROVAL' ? '<div class="alert">Chờ Chủ trọ duyệt tất toán, chưa thu tiền hoặc hoàn cọc được.</div>' : ''}
      ${canPay ? `
      <h4>
          ${totalAmount < 0
              ? 'Ghi nhận hoàn tiền cho khách'
              : 'Xác nhận thanh toán'}
      </h4>

      <div class="form-grid">
          ${field('amount', totalAmount < 0 ? 'Số tiền hoàn cho khách (đ)' : 'Số tiền thanh toán một lần (đ)', {
              type: 'number',
              value: Math.abs(paymentAmount),
              required: true,
              attrs: 'readonly'
          })}

          ${selectField(
              'method',
              'Hình thức',
              options(['CASH', 'BANK_TRANSFER'])
          )}

          ${field('note', 'Ghi chú', {
              value: totalAmount < 0 ? 'Hoàn tiền cọc' : ''
          })}
      </div>
      ` : ''}`,
    submitText: totalAmount < 0 ? 'Xác nhận đã hoàn tiền' : 'Xác nhận thanh toán',
    onSubmit: canPay ? async (d) => {
      const r = await api.post(`/invoices/${id}/payments`, { ...d, amount: paymentAmount }); // hệ thống lưu tiền hoàn là số âm
      toast(r.status === 'PAID' ? 'Đã ghi nhận thanh toán đủ' : 'Đã ghi nhận hoàn tiền', 'success');
      if (reload) await reload();
    } : undefined,
    footer: `<button type="button" class="btn" data-action="print"> In hóa đơn</button>
      ${session.isOwner() && inv.type === 'MONTHLY' && Number(inv.paid) === 0 && inv.status !== 'CANCELLED'
        ? '<button type="button" class="btn btn-danger" data-action="cancel">Hủy hóa đơn</button>' : ''}`,
  });
  onAction(m, {
    print: () => printDoc(inv.code, `
      <p class="center"><b>NHÀ TRỌ – HÓA ĐƠN THU TIỀN</b></p>
      <h1>${inv.type === 'SETTLEMENT' ? 'HÓA ĐƠN TẤT TOÁN' : `HÓA ĐƠN THÁNG ${period(inv.period)}`}</h1>
      <p class="center">Số: ${esc(inv.code)} – Ngày lập: ${date(inv.issue_date)}</p>
      <p>Phòng: <b>${esc(inv.room_code)}</b> &nbsp; Khách thuê: <b>${esc(inv.tenant_name)}</b> &nbsp; Hạn thanh toán: ${date(inv.due_date)}</p>
      ${detailTable(true)}
      <div class="sign"><div><b>Khách thuê</b><br><i>(Ký, ghi rõ họ tên)</i></div><div><b>Người lập</b><br><i>(Ký, ghi rõ họ tên)</i></div></div>`),
    cancel: async () => {
      if (!(await confirmBox('Hủy hóa đơn này? Có thể lập lại hóa đơn cho kỳ này sau khi hủy.', 'Hủy hóa đơn'))) return;
      await api.post(`/invoices/${id}/cancel`); m.close(); toast('Đã hủy hóa đơn', 'success'); if (reload) await reload();
    },
  });
}

export default {
  async render(el) {
    const f = { period: '', status: '', type: '', q: '' };
    const load = async () => {
      const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
      const rows = await api.get(`/invoices${qs ? '?' + qs : ''}`);
      const sum = (k) => rows.filter((r) => r.status !== 'CANCELLED').reduce((s, r) => s + Number(r[k]), 0);
      el.querySelector('[data-list]').innerHTML = table([
        { label: 'Mã HĐ', render: (r) => `<b>${esc(r.code)}</b>` },
        { label: 'Loại', render: (r) => badge(r.type) },
        { label: 'Kỳ', render: (r) => period(r.period) },
        { label: 'Phòng', key: 'room_code' },
        { label: 'Khách thuê', key: 'tenant_name' },
        { label: 'Hạn trả', render: (r) => date(r.due_date) },
        { label: 'Tổng tiền', render: (r) => totalText(r.total_amount), cls: 'right' },
        { label: 'Đã trả', render: (r) => totalText(r.paid), cls: 'right' },
        { label: 'Trạng thái', render: (r) => badge(r.status) },
      ], rows, {
        empty: 'Không có hóa đơn',
        actions: (r) => {
          const canPay = ['UNPAID', 'PARTIAL'].includes(r.status) && (session.isOwner() || r.type !== 'MONTHLY')
            && (r.type !== 'SETTLEMENT' || r.termination_status === 'APPROVED');
          const text = canPay ? (r.type === 'MONTHLY' ? 'Duyệt' : Number(r.total_amount) < 0 ? 'Hoàn cọc' : 'Thu tiền') : 'Xem';
          return `<button class="btn btn-sm ${canPay ? 'btn-primary' : ''}" data-action="view" data-id="${r.id}">${text}</button>`;
        },
        footer: `<tfoot><tr><td colspan="6">Tổng (${rows.length} hóa đơn)</td><td class="right">${money(sum('total_amount'))}</td><td class="right">${money(sum('paid'))}</td><td colspan="2"></td></tr></tfoot>`,
      });
    };

    el.innerHTML = `
      <div class="toolbar">
        <input type="month" data-f="period" title="Kỳ hóa đơn">
        <select data-f="status">${options(['UNPAID', 'PARTIAL', 'PAID', 'CANCELLED'], '', 'Tất cả trạng thái')}</select>
        <select data-f="type">${options(['MONTHLY', 'SETTLEMENT'], '', 'Tất cả loại')}</select>
        <input data-f="q" placeholder="Tìm phòng, khách, mã...">
        <span class="spacer"></span>
        <button class="btn btn-primary" data-action="create">+ Lập hóa đơn tháng</button>
      </div>
      ${card('Hóa đơn', '<div data-list></div>')}`;
    el.querySelectorAll('[data-f]').forEach((i) => i.addEventListener('input', () => { f[i.dataset.f] = i.value; load(); }));
    onAction(el, { create: () => openCreate(load), view: (id) => openInvoice(id, load) });
    await load();
  },
};