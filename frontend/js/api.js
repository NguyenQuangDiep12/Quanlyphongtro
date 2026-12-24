// Khởi động ứng dụng: đăng nhập, menu theo vai trò, điều hướng theo hash (#/rooms...)
import { api, session } from './api.js';
import { esc, toast, modal, field, label } from './ui.js';

import dashboard from './pages/dashboard.js';
import rooms from './pages/rooms.js';
import equipments from './pages/equipments.js';
import maintenance from './pages/maintenance.js';
import tenants from './pages/tenants.js';
import registrations from './pages/registrations.js';
import contracts from './pages/contracts.js';
import invoices from './pages/invoices.js';
import terminations from './pages/terminations.js';
import services from './pages/services.js';
import reports from './pages/reports.js';
import users from './pages/users.js';

// Menu được nhóm theo 5 chức năng nghiệp vụ trong báo cáo
const ROUTES = [
  { group: 'Tổng quan' },
  { path: 'dashboard', text: 'Trang chủ', page: dashboard },
  { group: 'Nhận phòng' },
  { path: 'registrations', text: 'Tiếp nhận khách', page: registrations, count: 'registrations' },
  { path: 'contracts', text: 'Hợp đồng', page: contracts, count: 'contracts' },
  { path: 'tenants', text: 'Khách thuê', page: tenants },
  { group: 'Phòng & CSVC' },
  { path: 'rooms', text: 'Phòng trọ', page: rooms },
  { path: 'maintenance', text: 'Sửa chữa thiết bị', page: maintenance, count: 'maintenance' },
  { path: 'equipments', text: 'Kho thiết bị', page: equipments },
  { group: 'Dịch vụ & thanh toán' },
  { path: 'invoices', text: 'Hóa đơn', page: invoices },
  { path: 'services', text: 'Dịch vụ & bảng giá', page: services },
  { group: 'Trả phòng & báo cáo' },
  { path: 'terminations', text: 'Trả phòng', page: terminations, count: 'terminations' },
  { path: 'reports', text: 'Báo cáo', page: reports },
  { path: 'users', text: 'Nhân viên', page: users, owner: true },
];

const $ = (id) => document.getElementById(id);

function showLogin() {
  $('app-view').hidden = true;
  $('user-box').hidden = true;
  $('menu-toggle').hidden = true;
  $('login-view').hidden = false;
  $('login-form').reset();
}

async function showApp() {
  $('login-view').hidden = true;
  $('app-view').hidden = false;
  $('user-box').hidden = false;
  $('menu-toggle').hidden = false;
  const u = session.user;
  $('user-name').textContent = u.full_name;
  $('user-role').textContent = label(u.role);
  await renderNav();
  route();
}

async function renderNav() {
  let pending = {};
  try { pending = (await api.get('/reports/summary')).pending; } catch { /* bỏ qua */ }
  const current = location.hash.slice(2) || 'dashboard';
  $('nav').innerHTML = ROUTES.filter((r) => !r.owner || session.isOwner()).map((r) => {
    if (r.group) return `<div class="nav-group">${esc(r.group)}</div>`;
    const n = r.count ? pending[r.count] : 0;
    return `<a class="nav-link ${current.startsWith(r.path) ? 'active' : ''}" href="#/${r.path}">
      <span>${esc(r.text)}</span>${n ? `<span class="nav-count">${n}</span>` : ''}</a>`;
  }).join('');
}

async function route() {
  if (!session.token) return showLogin();
  const path = location.hash.slice(2).split('?')[0] || 'dashboard';
  const r = ROUTES.find((x) => x.path === path && (!x.owner || session.isOwner())) || ROUTES[1];
  document.querySelectorAll('.nav-link').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#/${r.path}`));
  $('page-title').textContent = r.text;
  document.title = `${r.text} - Quản lý phòng trọ`;
  $('sidebar').classList.remove('open');
  const el = $('page');
  // Thay phần tử trang để xóa các listener cũ
  const fresh = el.cloneNode(false);
  el.replaceWith(fresh);
  fresh.innerHTML = '<div class="empty">Đang tải...</div>';
  try {
    await r.page.render(fresh, { refreshNav: renderNav });
  } catch (err) {
    fresh.innerHTML = `<div class="alert red">${esc(err.message)}</div>`;
  }
}

// Menu trên màn hình nhỏ nằm ngay dưới thanh tiêu đề, dù tiêu đề cao bao nhiêu
new ResizeObserver(([entry]) => {
  document.documentElement.style.setProperty('--header-h', `${entry.target.offsetHeight}px`);
}).observe(document.querySelector('.app-header'));

// ---- Sự kiện ----
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('login-error').textContent = '';
  try {
    const data = await api.post('/auth/login', { username: f.username.value.trim(), password: f.password.value });
    session.save(data.token, data.user);
    if (!location.hash) location.hash = '#/dashboard';
    showApp();
  } catch (err) {
    $('login-error').textContent = err.message;
  }
});

$('btn-logout').addEventListener('click', () => { session.clear(); showLogin(); });
$('menu-toggle').addEventListener('click', () => $('sidebar').classList.toggle('open'));
$('btn-password').addEventListener('click', () => modal({
  title: 'Đổi mật khẩu',
  body: field('old_password', 'Mật khẩu hiện tại', { type: 'password', required: true })
      + field('new_password', 'Mật khẩu mới', { type: 'password', required: true, attrs: 'minlength="6"', hint: 'ít nhất 6 ký tự' }),
  onSubmit: async (d) => { await api.post('/auth/change-password', d); toast('Đã đổi mật khẩu', 'success'); },
}));

window.addEventListener('hashchange', () => { route(); renderNav(); });
window.addEventListener('auth:logout', () => { toast('Phiên đăng nhập đã hết hạn', 'error'); showLogin(); });

if (session.token) showApp(); else showLogin();