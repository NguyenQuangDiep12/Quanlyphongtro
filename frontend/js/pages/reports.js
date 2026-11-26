// Báo cáo, thống kê (Chức năng 4)
import { api } from '../api.js';
import { esc, money, date, period, badge, table, card, options, onAction, printDoc } from '../ui.js';

export default {
  async render(el) {
    const thisYear = new Date().getFullYear();
    let year = thisYear;

    const load = async () => {
      const [rev, debts, rooms] = await Promise.all([
        api.get(`/reports/revenue?year=${year}`), api.get('/reports/debts'), api.get('/reports/rooms'),
      ]);
      const max = Math.max(1, ...rev.months.map((m) => Math.max(m.billed, m.collected)));
      const total = (k) => rev.months.reduce((s, m) => s + m[k], 0);
      const revenueTable = table([
        { label: 'Tháng', render: (m) => `Tháng ${m.month}` },
        { label: 'Phát sinh (hóa đơn)', render: (m) => money(m.billed), cls: 'right' },
        { label: 'Thực thu', render: (m) => money(m.collected), cls: 'right' },
        { label: 'Hoàn cọc', render: (m) => money(m.refund), cls: 'right' },
        { label: 'Chi sửa chữa', render: (m) => money(m.maintenance_cost), cls: 'right' },
        { label: 'Thu ròng', render: (m) => `<b>${money(m.collected - m.refund - m.maintenance_cost)}</b>`, cls: 'right' },
      ], rev.months, {
        footer: `<tfoot><tr><td>Cả năm</td><td class="right">${money(total('billed'))}</td><td class="right">${money(total('collected'))}</td>
          <td class="right">${money(total('refund'))}</td><td class="right">${money(total('maintenance_cost'))}</td>
          <td class="right">${money(total('collected') - total('refund') - total('maintenance_cost'))}</td></tr></tfoot>`,
      });
      const debtTable = table([
        { label: 'Hóa đơn', key: 'code' }, { label: 'Kỳ', render: (d) => period(d.period) },
        { label: 'Phòng', key: 'room_code' }, { label: 'Khách thuê', render: (d) => `${esc(d.tenant_name)} – ${esc(d.phone)}` },
        { label: 'Hạn trả', render: (d) => date(d.due_date) + (d.overdue_days > 0 ? ` <span class="badge red">quá ${d.overdue_days} ngày</span>` : '') },
        { label: 'Còn nợ', render: (d) => `<b>${money(d.remaining)}</b>`, cls: 'right' },
      ], debts, { empty: 'Không có công nợ' });
      const roomTable = table([
        { label: 'Phòng', key: 'room_code' }, { label: 'Trạng thái', render: (r) => badge(r.status) },
        { label: 'Giá thuê', render: (r) => money(r.price), cls: 'right' }, { label: 'Khách thuê', render: (r) => esc(r.tenant_name) || '—' },
        { label: 'HĐ đến', render: (r) => date(r.end_date) || '—' },
        { label: 'Thiết bị', render: (r) => `${r.equipment_count}${r.broken_count ? ` <span class="badge red">${r.broken_count} hỏng</span>` : ''}` },
      ], rooms);
      el.reportHtml = { revenueTable, debtTable, roomTable };

      el.querySelector('[data-body]').innerHTML = `
        ${card(`Doanh thu năm ${year}`, `<div class="card-body">
          <div class="legend"><span><i style="background:#93c5fd"></i>Phát sinh</span><span><i style="background:var(--primary)"></i>Thực thu</span></div>
          <div class="bar-chart">${rev.months.map((m) => `
            <div class="bar-col" title="Tháng ${m.month}: phát sinh ${money(m.billed)}, thực thu ${money(m.collected)}">
              <div class="bars"><div class="bar billed" style="height:${(m.billed / max) * 100}%"></div>
              <div class="bar collected" style="height:${(m.collected / max) * 100}%"></div></div>
              <span class="bar-label">T${m.month}</span></div>`).join('')}</div>
        </div>${revenueTable}`)}
        ${card(`Công nợ chưa thu (${debts.length})`, debtTable)}
        ${card('Tình trạng phòng và cơ sở vật chất', roomTable)}`;
    };

    el.innerHTML = `
      <div class="toolbar">
        <select data-year>${options([thisYear - 1, thisYear, thisYear + 1].map((y) => ({ value: y, text: `Năm ${y}` })), year)}</select>
        <span class="spacer"></span>
        <button class="btn" data-action="print"> In báo cáo</button>
      </div>
      <div data-body class="grid"></div>`;
    el.querySelector('[data-year]').addEventListener('change', (e) => { year = e.target.value; load(); });
    onAction(el, {
      print: () => printDoc(`Bao cao ${year}`, `<h1>BÁO CÁO TÌNH HÌNH KINH DOANH NHÀ TRỌ NĂM ${year}</h1>
        <p class="center">Ngày lập: ${date(new Date().toISOString().slice(0, 10))}</p>
        <h3>1. Doanh thu theo tháng</h3>${el.reportHtml.revenueTable}
        <h3>2. Công nợ chưa thu</h3>${el.reportHtml.debtTable}
        <h3>3. Tình trạng phòng</h3>${el.reportHtml.roomTable}
        <div class="sign"><div><b>Người lập báo cáo</b></div><div><b>Chủ trọ</b></div></div>`.replace(/<span class="badge[^"]*">([^<]*)<\/span>/g, '$1')),
    });
    await load();
  },
};
