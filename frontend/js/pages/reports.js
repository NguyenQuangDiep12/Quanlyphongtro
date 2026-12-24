// OWNER financial reports and shared operational room/equipment reports.
import { api, session } from '../api.js';
import { esc, money, date, period, badge, table, card, options, onAction, printDoc, modal, toast } from '../ui.js';

const shortVnd = (value) => {
  const n = Number(value || 0);
  if (Math.abs(n) >= 1e9) return `${(n / 1e9).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tỷ`;
  if (Math.abs(n) >= 1e6) return `${(n / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} tr`;
  return `${n.toLocaleString('vi-VN')} đ`;
};

export default {
  async render(el) {
    const thisYear = new Date().getFullYear();
    let year = thisYear;
    let chart;

    const renderContent = async () => {
      try {
        const requests = session.isOwner()
          ? [api.get(`/reports/revenue?year=${year}`), api.get('/reports/debts'), api.get('/reports/rooms')]
          : [api.get('/reports/rooms')];
        const data = await Promise.all(requests);
        const [rev, debts, rooms] = session.isOwner() ? data : [null, null, data[0]];
        const roomTable = table([
          { label: 'Phòng', render: (r) => `<button class="link-btn" data-action="roomDetails" data-id="${r.id}"><b>${esc(r.room_code)}</b></button>` },
          { label: 'Trạng thái', render: (r) => badge(r.status) },
          { label: 'Giá thuê', render: (r) => money(r.price), cls: 'right' },
          { label: 'Khách thuê', render: (r) => esc(r.tenant_name) || '—' },
          { label: 'Ngày hết hạn', render: (r) => date(r.end_date) || '—' },
          { label: 'Thiết bị đang dùng', render: (r) => `<button class="link-btn" data-action="roomEquipment" data-id="${r.id}">${r.equipment_count}</button>` },
          { label: 'Thiết bị hỏng', render: (r) => `<button class="link-btn ${r.broken_count ? 'text-danger' : ''}" data-action="roomBroken" data-id="${r.id}">${r.broken_count}</button>` },
        ], rooms, { empty: 'Chưa có phòng' });

        let financeHtml = '';
        let financeTables = '';
        if (session.isOwner()) {
          const totals = rev.totals;
          const debtTable = table([
            { label: 'Mã hóa đơn', render: (d) => `<button class="link-btn" data-action="payments" data-id="${d.id}"><b>${esc(d.code)}</b></button>` },
            { label: 'Phòng', key: 'room_code' }, { label: 'Khách thuê', render: (d) => `${esc(d.tenant_name)} · ${esc(d.phone)}` },
            { label: 'Tổng hóa đơn', render: (d) => money(d.total_amount), cls: 'right' },
            { label: 'Đã thanh toán', render: (d) => money(d.paid), cls: 'right' },
            { label: 'Còn phải thu', render: (d) => `<b>${money(d.remaining)}</b>`, cls: 'right' },
            { label: 'Hạn thanh toán', render: (d) => date(d.due_date) },
            { label: 'Trạng thái công nợ', render: (d) => badge(d.receivable_status) },
          ], debts, { empty: 'Không có hóa đơn phải thu' });
          const revenueTable = table([
            { label: 'Tháng', render: (m) => `T${m.month}` },
            { label: 'Phát sinh hóa đơn', render: (m) => money(m.billed), cls: 'right' },
            { label: 'Thực thu', render: (m) => money(m.collected), cls: 'right' },
            { label: 'Cọc thu vào', render: (m) => money(m.deposit), cls: 'right' },
            { label: 'Hoàn cọc', render: (m) => money(m.refund), cls: 'right' },
            { label: 'Chi sửa chữa thực tế', render: (m) => m.maintenance_cost_entries ? money(m.maintenance_cost) : 'Chưa ghi nhận', cls: 'right' },
            { label: 'Thu ròng', render: (m) => `<b>${money(m.net)}</b>`, cls: 'right' },
          ], rev.months, { empty: 'Chưa có dữ liệu' });
          financeTables = { revenueTable, debtTable };
          financeHtml = `
            <div class="grid grid-5">
              <div class="card stat"><div class="label">Tổng phát sinh hóa đơn</div><div class="value">${money(totals.billed)}</div></div>
              <div class="card stat green"><div class="label">Tổng thực thu</div><div class="value">${money(totals.collected)}</div></div>
              <div class="card stat"><div class="label">Tổng cọc thu vào</div><div class="value">${money(totals.deposit)}</div></div>
              <div class="card stat orange"><div class="label">Tổng hoàn cọc</div><div class="value">${money(totals.refund)}</div></div>
                <div class="card stat red"><div class="label">Chi sửa chữa thực tế đã ghi nhận</div><div class="value">${money(totals.maintenance_cost)}</div></div>
              <div class="card stat blue"><div class="label">Thu ròng theo dòng tiền</div><div class="value">${money(totals.net)}</div></div>
            </div>
            ${card(`Dòng tiền và hóa đơn năm ${year}`, `<div class="card-body">
              ${rev.months.every((m) => m.billed === 0 && m.collected === 0 && m.deposit === 0) ? '<div class="empty">Năm này chưa có hóa đơn hoặc khoản thu.</div>' : '<div class="chart-scroll"><div class="chart-inner"><canvas data-revenue-chart aria-label="Biểu đồ phát sinh hóa đơn và thực thu theo tháng"></canvas></div></div>'}
                <p class="muted">Thu ròng = thực thu + cọc thu vào − hoàn cọc − chi sửa chữa thực tế. Chi phí chỉ gồm số thực tế được nhập khi hoàn tất phiếu; phiếu cũ hoặc phiếu hoàn tất chưa có số liệu không được suy từ dự toán. Đây là dòng tiền theo các khoản đang theo dõi, không phải lợi nhuận kế toán.</p>
              ${financeTables.revenueTable}</div>`) }
            ${card(`Công nợ phải thu (${debts.length})`, financeTables.debtTable)}`;
        }

        el.querySelector('[data-error]').innerHTML = '';
        el.querySelector('[data-body]').innerHTML = `${financeHtml}${card('Tình trạng phòng và cơ sở vật chất', roomTable)}`;
        if (chart) { chart.destroy(); chart = null; }
        const canvas = el.querySelector('[data-revenue-chart]');
        if (canvas) {
          if (!window.Chart || !window.ChartDataLabels) {
            canvas.parentElement.innerHTML = '<div class="alert">Không tải được thư viện biểu đồ; bảng số liệu bên dưới vẫn hiển thị đầy đủ.</div>';
          } else {
            chart = new window.Chart(canvas, {
              type: 'bar',
              data: {
                labels: rev.months.map((m) => `T${m.month}`),
                datasets: [
                  { label: 'Phát sinh hóa đơn', data: rev.months.map((m) => m.billed), backgroundColor: '#93c5fd', maxBarThickness: 28 },
                  { label: 'Thực thu', data: rev.months.map((m) => m.collected), backgroundColor: '#2563eb', maxBarThickness: 28 },
                ],
              },
              options: {
                responsive: true, maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                plugins: {
                  legend: { position: 'top' },
                  datalabels: { display: window.matchMedia('(max-width: 640px)').matches ? false : 'auto', anchor: 'end', align: 'end', clamp: true, color: '#374151', font: { size: 10 }, formatter: (v) => Number(v) ? shortVnd(v) : '' },
                  tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${money(ctx.raw)}` } },
                },
                scales: {
                  x: { title: { display: true, text: 'Tháng' } },
                  y: { beginAtZero: true, title: { display: true, text: 'VND' }, ticks: { callback: shortVnd } },
                },
              },
              plugins: [window.ChartDataLabels],
            });
          }
        }
        el.reportHtml = session.isOwner() ? { revenueTable: financeTables.revenueTable, debtTable: financeTables.debtTable, roomTable } : { roomTable };
      } catch (error) {
        if (chart) { chart.destroy(); chart = null; }
        el.querySelector('[data-error]').innerHTML = `<div class="alert red">${esc(error.message || 'Không tải được báo cáo')}</div>`;
        el.querySelector('[data-body]').innerHTML = '';
        el.reportHtml = null;
      }
    };

    el.innerHTML = `
      <div class="toolbar">${session.isOwner() ? `<select data-year>${options([thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: y, text: `Năm ${y}` })), year)}</select>` : ''}
        <span class="spacer"></span><button class="btn" data-action="print">In báo cáo</button></div>
      <div data-error></div><div data-body class="grid"></div>`;
    el.querySelector('[data-year]')?.addEventListener('change', (event) => { year = event.target.value; renderContent(); });
    onAction(el, {
      print: () => {
        if (!el.reportHtml) return toast('Báo cáo chưa tải xong', 'error');
        const body = session.isOwner()
          ? `<h1>BÁO CÁO DÒNG TIỀN NĂM ${year}</h1><h3>1. Hóa đơn và dòng tiền</h3>${el.reportHtml.revenueTable}<h3>2. Công nợ phải thu</h3>${el.reportHtml.debtTable}<h3>3. Tình trạng phòng</h3>${el.reportHtml.roomTable}`
          : `<h1>BÁO CÁO VẬN HÀNH PHÒNG VÀ THIẾT BỊ</h1>${el.reportHtml.roomTable}`;
        printDoc('Báo cáo', body);
      },
      payments: async (id) => {
        const invoice = await api.get(`/invoices/${id}`);
        modal({ title: `Lịch sử thanh toán · ${invoice.code}`, body: table([
          { label: 'Ngày', render: (p) => date(p.paid_at) }, { label: 'Số tiền', render: (p) => money(p.amount), cls: 'right' },
          { label: 'Hình thức', render: (p) => esc(p.method) }, { label: 'Người nhận', key: 'received_by_name' }, { label: 'Ghi chú', key: 'note' },
        ], invoice.payments, { empty: 'Chưa có giao dịch' }) });
      },
      roomDetails: (id) => { location.hash = `#/rooms?open=${id}`; },
      roomEquipment: (id) => showEquipment(id),
      roomBroken: (id) => showEquipment(id, true),
    });
    async function showEquipment(roomId, onlyBroken = false) {
      const rows = await api.get(`/reports/rooms/${roomId}/equipments`);
      const room = await api.get(`/rooms/${roomId}`);
      const shown = onlyBroken ? rows.filter((r) => ['BROKEN', 'UNREPAIRABLE'].includes(r.condition)) : rows;
      const view = modal({ title: `${onlyBroken ? 'Thiết bị hỏng' : 'Thiết bị đang dùng'} · ${room.room_code}`, wide: true, body: table([
        { label: 'Thiết bị', render: (r) => `${esc(r.name)} <small>#${r.id}</small>` },
        { label: 'Tình trạng', render: (r) => badge(r.maintenance_status === 'IN_PROGRESS' ? 'REPAIRING' : r.condition) },
        { label: 'Phiếu sửa chữa', render: (r) => r.maintenance_ticket_id ? `<button class="link-btn" data-action="maintenance" data-id="${r.maintenance_ticket_id}">#${r.maintenance_ticket_id} · ${badge(r.maintenance_status)}</button>` : '—' },
        { label: 'Ngày lắp', render: (r) => date(r.installed_at) },
      ], shown, { empty: 'Không có thiết bị phù hợp' }) });
      onAction(view, { maintenance: () => { view.close(); location.hash = '#/maintenance'; } });
    }
    await renderContent();
  },
};