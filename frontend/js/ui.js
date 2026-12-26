// Các hàm giao diện dùng chung: định dạng, bảng, modal, thông báo

/** Thoát ký tự HTML để chống chèn mã (XSS). */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export const money = (v) => `${Number(v || 0).toLocaleString('vi-VN')} đ`;
export const num = (v) => Number(v || 0).toLocaleString('vi-VN');

export function date(v) {
  if (!v) return '';
  const [d, t] = String(v).split(' ');
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}${t ? ' ' + t.slice(0, 5) : ''}`;
}

export const period = (p) => (p ? `${p.slice(5)}/${p.slice(0, 4)}` : '—');

export function todayStr() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function addMonths(dateStr, months) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setMonth(d.getMonth() + months);
  d.setDate(d.getDate() - 1);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// ---- Nhãn trạng thái ----
// Chức năng thanh lý thiết bị không còn dùng: đang ẩn trên giao diện, đổi thành true để bật lại.
export const SHOW_DISPOSAL = false;

const STATUS = {
  AVAILABLE: ['Trống', 'green'], OCCUPIED: ['Đã thuê', 'blue'], MAINTENANCE: ['Bảo trì', 'orange'],
  REPORTED: ['Mới báo', 'red'], IN_PROGRESS: ['Đang sửa', 'blue'], REPAIRING: ['Đang sửa', 'blue'],
  UNREPAIRABLE: ['Không thể sửa', 'red'], REMOVED: ['Đã tháo', 'orange'], DISPOSED: ['Đã thanh lý', ''],
  LOW: ['Thấp', ''], MEDIUM: ['Trung bình', 'orange'], HIGH: ['Cao', 'red'],
  PENDING_APPROVAL: ['Chờ duyệt', 'orange'], ACTIVE: ['Hiệu lực', 'green'], ENDED: ['Đã kết thúc', ''], CANCELLED: ['Đã hủy', 'red'],
  PENDING: ['Chờ lập HĐ', 'orange'], CONTRACTED: ['Đã lập HĐ', 'green'],
    UNPAID: ['Chưa thanh toán', 'red'], PARTIAL: ['Trả một phần', 'orange'], PAID: ['Đã thanh toán', 'green'],
    NOT_DUE: ['Chưa đến hạn', 'blue'], DUE: ['Đến hạn', 'orange'], OVERDUE: ['Quá hạn', 'red'],
  APPROVED: ['Đã duyệt', 'blue'], REJECTED: ['Từ chối', 'red'], DONE: ['Hoàn thành', 'green'], COMPLETED: ['Hoàn tất', 'green'],
  LOCKED: ['Đã khóa', 'red'], INACTIVE: ['Ngừng', ''], GOOD: ['Tốt', 'green'], BROKEN: ['Hỏng', 'red'],
  OWNER: ['Chủ trọ', 'blue'], STAFF: ['Nhân viên', ''],
  METERED: ['Theo chỉ số', 'blue'], FIXED: ['Cố định/tháng', ''],
  MONTHLY: ['Hằng tháng', ''], SETTLEMENT: ['Tất toán', 'orange'],
  PERIODIC: ['Kiểm tra định kỳ', ''], TENANT_REPORT: ['Khách báo hỏng', 'orange'],
  CASH: ['Tiền mặt', ''], BANK_TRANSFER: ['Chuyển khoản', ''],
  MALE: ['Nam', ''], FEMALE: ['Nữ', ''], OTHER: ['Khác', ''],
};
export const label = (s) => (STATUS[s] ? STATUS[s][0] : s || '');
export function badge(s, override) {
  if (!s) return '';
  const [text, color] = STATUS[s] || [s, ''];
  return `<span class="badge ${color}">${esc(override || text)}</span>`;
}

/** Tạo options cho select. items: [{value, text}] hoặc mảng chuỗi. */
export function options(items, selected, placeholder) {
  const head = placeholder !== undefined ? `<option value="">${esc(placeholder)}</option>` : '';
  return head + items.map((it) => {
    const o = typeof it === 'object' ? it : { value: it, text: label(it) };
    return `<option value="${esc(o.value)}" ${String(o.value) === String(selected ?? '') ? 'selected' : ''}>${esc(o.text)}</option>`;
  }).join('');
}

/**
 * Vẽ bảng. columns: [{ label, key?, render?(row), cls? }]
 * actions(row) trả về HTML các nút (gắn data-action, data-id).
 */
export function table(columns, rows, { actions, empty = 'Chưa có dữ liệu', footer } = {}) {
  if (!rows.length) return `<div class="empty">${esc(empty)}</div>`;
  const head = columns.map((c) => `<th class="${c.cls || ''}">${esc(c.label)}</th>`).join('') + (actions ? '<th></th>' : '');
  const body = rows.map((r) => '<tr>' + columns.map((c) => {
    const v = c.render ? c.render(r) : esc(r[c.key]);
    return `<td class="${c.cls || ''}">${v ?? ''}</td>`;
  }).join('') + (actions ? `<td class="actions">${actions(r)}</td>` : '') + '</tr>').join('');
  return `<div class="table-wrap"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody>${footer || ''}</table></div>`;
}

/** Gắn xử lý click cho các nút data-action trong container. */
export function onAction(container, handlers) {
  container.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn || !container.contains(btn)) return;
    const fn = handlers[btn.dataset.action];
    if (!fn) return;
    e.preventDefault();
    btn.disabled = true;
    try {
      await fn(btn.dataset.id, btn);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  });
}

// ---- Thông báo ----
export function toast(message, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  document.getElementById('toast-root').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 5000 : 3000);
}

// ---- Modal ----
/**
 * Mở hộp thoại. body là HTML (thường chứa các input có name).
 * onSubmit(data, modalEl) trả về true/undefined để đóng, false để giữ mở. Ném lỗi -> hiển thị lỗi.
 * Trả về phần tử modal để gắn thêm sự kiện.
 */
export function modal({ title, body, onSubmit, submitText = 'Lưu', wide = false, footer }) {
  const root = document.getElementById('modal-root');
  const wrap = document.createElement('div');
  wrap.className = 'modal-backdrop';
  wrap.innerHTML = `
    <form class="modal ${wide ? 'wide' : ''}" novalidate>
      <div class="modal-header"><h3>${esc(title)}</h3></div>
      <div class="modal-body">${body}<p class="form-error" data-error></p></div>
      <div class="modal-footer">
        ${footer ?? ''}
        <button type="button" class="btn" data-close>${onSubmit ? 'Hủy' : 'Đóng'}</button>
        ${onSubmit ? `<button type="submit" class="btn btn-primary">${esc(submitText)}</button>` : ''}
      </div>
    </form>`;
  root.appendChild(wrap);
  const form = wrap.querySelector('form');
  const close = () => wrap.remove();
  wrap.close = close;
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  wrap.addEventListener('mousedown', (e) => { if (e.target === wrap) close(); });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit) return close();
    const errEl = form.querySelector('[data-error]');
    errEl.textContent = '';
    if (!form.checkValidity()) {
      errEl.textContent = 'Vui lòng nhập đầy đủ và đúng các trường bắt buộc (*)';
      form.reportValidity();
      return;
    }
    const submitBtn = form.querySelector('[type=submit]');
    submitBtn.disabled = true;
    try {
      const keep = await onSubmit(formData(form), wrap);
      if (keep !== false) close();
    } catch (err) {
      errEl.textContent = err.message;
    } finally {
      submitBtn.disabled = false;
    }
  });
  const first = form.querySelector('input:not([type=hidden]):not([disabled]), select, textarea');
  if (first) first.focus();
  return wrap;
}

/** Hộp xác nhận, trả về Promise<boolean>. */
export function confirmBox(message, okText = 'Đồng ý') {
  return new Promise((resolve) => {
    let ok = false;
    const m = modal({
      title: 'Xác nhận', body: `<p>${esc(message)}</p>`, submitText: okText,
      onSubmit: () => { ok = true; },
    });
    new MutationObserver((_, obs) => {
      if (!document.body.contains(m)) { obs.disconnect(); resolve(ok); }
    }).observe(document.getElementById('modal-root'), { childList: true });
  });
}

/** Lấy dữ liệu form: checkbox cùng tên -> mảng; trường trống -> bỏ qua. */
export function formData(form) {
  const data = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') {
      if (el.dataset.multi !== undefined) {
        data[el.name] = data[el.name] || [];
        if (el.checked) data[el.name].push(el.value);
      } else data[el.name] = el.checked;
    } else if (el.value !== '') {
      data[el.name] = el.value;
    }
  }
  return data;
}

/** Ô nhập nhanh. */
export function field(name, text, { type = 'text', value = '', required = false, attrs = '', cls = '', hint = '' } = {}) {
  return `<label class="${cls}">${esc(text)}${required ? ' *' : ''}${hint ? ` <span class="hint">${esc(hint)}</span>` : ''}
    <input name="${name}" type="${type}" value="${esc(value)}" ${required ? 'required' : ''} ${attrs}></label>`;
}

export function selectField(name, text, opts, { required = false, cls = '', attrs = '' } = {}) {
  return `<label class="${cls}">${esc(text)}${required ? ' *' : ''}<select name="${name}" ${required ? 'required' : ''} ${attrs}>${opts}</select></label>`;
}

/** In một tài liệu (hóa đơn, báo cáo) trong cửa sổ riêng. */
export function printDoc(title, bodyHtml) {
  const w = window.open('', '_blank', 'width=820,height=900');
  if (!w) return toast('Trình duyệt đã chặn cửa sổ in', 'error');
  w.document.write(`<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><title>${esc(title)}</title>
    <style>
      body { font-family: "Times New Roman", serif; font-size: 15px; padding: 24px 32px; color: #000; }
      h1 { text-align: center; font-size: 22px; margin: 8px 0 4px; } .center { text-align: center; }
      table { width: 100%; border-collapse: collapse; margin: 12px 0; }
      th, td { border: 1px solid #000; padding: 6px 8px; } th { background: #eee; } .right { text-align: right; }
      .sign { display: flex; justify-content: space-around; margin-top: 40px; text-align: center; }
    </style></head><body>${bodyHtml}</body></html>`);
  w.document.close();
  w.focus();
  w.print();
}

export function card(title, body, tools = '') {
  return `<section class="card"><div class="card-header"><h3>${esc(title)}</h3>${tools}</div>${body}</section>`;
}

/** Gắn tên cột vào từng ô để bảng hiển thị dạng thẻ trên màn hình hẹp (xem style.css). */
function labelCells(root) {
  root.querySelectorAll('table').forEach((t) => {
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    t.querySelectorAll('tbody tr').forEach((tr) => [...tr.cells].forEach((td, i) => {
      if (heads[i] && td.dataset.label !== heads[i]) td.dataset.label = heads[i];
    }));
  });
}
new MutationObserver(() => labelCells(document.body)).observe(document.body, { childList: true, subtree: true });