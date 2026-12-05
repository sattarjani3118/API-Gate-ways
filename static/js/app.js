let currentRole = 'student';
let currentUser = null;
let allAdminStudents = [];
let adminStudentsById = {};
let studentPaymentsById = {};
let adminTransactionsById = {};
let modalReceiptsById = {};
let currentStudentData = null;

const API_BASE = window.location.protocol === 'file:' ||
  (['localhost', '127.0.0.1'].includes(window.location.hostname) && window.location.port !== '8080')
  ? 'http://localhost:8080/api'
  : '/api';
const OFFLINE_DB_KEY = 'edupay_offline_db_v1';

function getOfflineDb() {
  try {
    const raw = localStorage.getItem(OFFLINE_DB_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    // ignore storage parse error
  }
  const seed = {
    nextStudentId: 5,
    nextPaymentId: 4,
    students: [
      { id: 1, roll_no: '21B81A0501', full_name: 'Aarav Sharma', email: 'aarav.sharma@example.edu', phone: '9876543210', course: 'B.Tech CSE', year: '3rd Year', tuition_fee: 75000, other_fee: 10000, total_fee: 85000, paid_fee: 50000, pending_fee: 35000, status: 'Partial', due_date: '2026-12-15', password: 'student123' },
      { id: 2, roll_no: '21B81A0502', full_name: 'Priya Patel', email: 'priya.patel@example.edu', phone: '9812345678', course: 'B.Tech IT', year: '3rd Year', tuition_fee: 75000, other_fee: 10000, total_fee: 85000, paid_fee: 85000, pending_fee: 0, status: 'Cleared', due_date: '2026-12-15', password: 'student123' },
      { id: 3, roll_no: '21B81A0503', full_name: 'Rohan Verma', email: 'rohan.verma@example.edu', phone: '9723456789', course: 'B.Tech ECE', year: '2nd Year', tuition_fee: 70000, other_fee: 8000, total_fee: 78000, paid_fee: 20000, pending_fee: 58000, status: 'Partial', due_date: '2026-11-30', password: 'student123' },
      { id: 4, roll_no: '21B81A0504', full_name: 'Sneha Reddy', email: 'sneha.reddy@example.edu', phone: '9934567890', course: 'B.Tech AI & DS', year: '1st Year', tuition_fee: 80000, other_fee: 12000, total_fee: 92000, paid_fee: 0, pending_fee: 92000, status: 'Unpaid', due_date: '2026-11-25', password: 'student123' }
    ],
    payments: [
      { id: 1, student_id: 1, receipt_no: 'REC-0501-01', amount: 50000, payment_date: '2026-09-10', payment_mode: 'UPI / Net Banking', remarks: 'Term 1 Installment' },
      { id: 2, student_id: 2, receipt_no: 'REC-0502-01', amount: 85000, payment_date: '2026-09-10', payment_mode: 'UPI / Net Banking', remarks: 'Term 1 Installment' },
      { id: 3, student_id: 3, receipt_no: 'REC-0503-01', amount: 20000, payment_date: '2026-09-10', payment_mode: 'UPI / Net Banking', remarks: 'Term 1 Installment' }
    ],
    notifications: []
  };
  localStorage.setItem(OFFLINE_DB_KEY, JSON.stringify(seed));
  return seed;
}

function saveOfflineDb(db) {
  localStorage.setItem(OFFLINE_DB_KEY, JSON.stringify(db));
}

function recomputeStudentFees(s) {
  s.tuition_fee = Number(s.tuition_fee) || 0;
  s.other_fee = Number(s.other_fee) || 0;
  s.paid_fee = Number(s.paid_fee) || 0;
  s.total_fee = s.tuition_fee + s.other_fee;
  s.pending_fee = Math.max(0, Number((s.total_fee - s.paid_fee).toFixed(2)));
  s.status = s.pending_fee <= 0.009 ? 'Cleared' : (s.paid_fee > 0 ? 'Partial' : 'Unpaid');
  return s;
}

function generateOfflineReceiptNo(db, prefix) {
  let receiptNo;
  do {
    const suffix = Math.random().toString(36).slice(2, 10).toUpperCase() || Date.now().toString(36).toUpperCase();
    receiptNo = `${prefix}-${suffix}`;
  } while (db.payments.some(payment => payment.receipt_no === receiptNo));
  return receiptNo;
}

function handleOfflineFallback(endpoint, method, body) {
  const db = getOfflineDb();
  const todayStr = new Date().toISOString().split('T')[0];

  if (endpoint === '/login' && method === 'POST') {
    const uname = (body.username || '').trim();
    const pwd = (body.password || '').trim();
    if (uname.toLowerCase() === 'admin' && ['admin@123', 'admin123', 'admin'].includes(pwd)) {
      return { token: 'offline_admin_token', user: { id: 1, username: 'admin', role: 'admin', student_id: null } };
    }
    const st = db.students.find(s => s.roll_no.toLowerCase() === uname.toLowerCase());
    if (st && (pwd === (st.password || 'student123') || ['student123', 'student', 'student@123'].includes(pwd))) {
      return {
        token: `offline_student_${st.id}`,
        user: { id: st.id + 10, username: st.roll_no, role: 'student', student_id: st.id, student_name: st.full_name, roll_no: st.roll_no }
      };
    }
    throw new Error('Invalid username or password.');
  }

  if (endpoint === '/student/dashboard') {
    const sid = currentUser ? currentUser.student_id : 1;
    const st = db.students.find(s => s.id === sid) || db.students[0];
    recomputeStudentFees(st);
    const payments = db.payments.filter(p => p.student_id === st.id).sort((a, b) => b.id - a.id);
    return { student: { ...st }, payments };
  }

  if (endpoint === '/student/pay' && method === 'POST') {
    const sid = (body && body.student_id) || (currentUser ? currentUser.student_id : 1);
    const st = db.students.find(s => s.id === sid);
    if (!st) throw new Error('Student record not found');
    recomputeStudentFees(st);
    const amt = parseFloat(body.amount);
    if (!amt || amt <= 0) throw new Error('Enter a valid payment amount greater than 0.');
    if (st.pending_fee <= 0.009) throw new Error('All your fees are already cleared. Pending due is ₹0.');
    if (amt > st.pending_fee + 0.009) {
      throw new Error(`Payment amount (${formatCurrency(amt)}) cannot exceed your pending due of ${formatCurrency(st.pending_fee)}.`);
    }
    const actual = Math.abs(amt - st.pending_fee) <= 0.009 ? st.pending_fee : Number(amt.toFixed(2));
    st.paid_fee = Number((st.paid_fee + actual).toFixed(2));
    recomputeStudentFees(st);
    const rec = generateOfflineReceiptNo(db, 'ONLINE');
    const mode = (body.payment_mode || 'UPI / QR Code').trim();
    const remarks = (body.remarks || 'Online Fee Settlement').trim();
    db.payments.push({ id: db.nextPaymentId++, student_id: st.id, receipt_no: rec, amount: actual, payment_date: todayStr, payment_mode: mode, remarks });
    db.notifications.unshift({ id: Date.now(), student_id: st.id, title: 'Payment Confirmed', message: `Fee payment of ${formatCurrency(actual)} confirmed. Receipt: ${rec}.`, is_read: 0, created_at: todayStr });
    saveOfflineDb(db);
    return { message: 'Fee payment processed successfully', receipt_no: rec, amount: actual, new_paid: st.paid_fee, new_pending: st.pending_fee, status: st.status, payment_date: todayStr, payment_mode: mode, remarks, full_name: st.full_name, roll_no: st.roll_no, course: st.course, year: st.year };
  }

  if (endpoint === '/student/certificate') {
    const sid = currentUser ? currentUser.student_id : 1;
    const st = db.students.find(s => s.id === sid);
    if (!st) throw new Error('Student record missing');
    recomputeStudentFees(st);
    if (st.pending_fee > 0) throw new Error(`Cannot issue certificate. Outstanding due of ${formatCurrency(st.pending_fee)} is pending.`);
    return { certificate_id: `NODUES-${st.roll_no}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`, student: { ...st }, issue_date: todayStr };
  }

  if (endpoint === '/admin/overview') {
    db.students.forEach(recomputeStudentFees);
    const total_fee = db.students.reduce((a, s) => a + s.total_fee, 0);
    const total_paid = db.students.reduce((a, s) => a + s.paid_fee, 0);
    const total_pending = Math.max(0, total_fee - total_paid);
    const status_counts = db.students.reduce((acc, s) => { acc[s.status] = (acc[s.status] || 0) + 1; return acc; }, {});
    const recent_payments = [...db.payments].sort((a, b) => b.id - a.id).slice(0, 200).map(p => {
      const st = db.students.find(s => s.id === p.student_id) || {};
      return { ...p, full_name: st.full_name || 'Student', roll_no: st.roll_no || '--', course: st.course || '', year: st.year || '' };
    });
    return { total_students: db.students.length, total_fee, total_paid, total_pending, status_counts, recent_payments };
  }

  if (endpoint === '/admin/students' && method === 'GET') {
    return { students: db.students.map(s => ({ ...recomputeStudentFees(s) })).sort((a, b) => b.id - a.id) };
  }

  if (endpoint === '/admin/students' && method === 'POST') {
    const roll = (body.roll_no || '').trim().toUpperCase();
    if (!roll || !body.full_name) throw new Error('Roll Number and Student Name are mandatory');
    if (db.students.some(s => s.roll_no === roll)) throw new Error(`Roll Number ${roll} already exists`);
    const st = recomputeStudentFees({
      id: db.nextStudentId++,
      roll_no: roll,
      full_name: body.full_name.trim(),
      email: (body.email || `${roll.toLowerCase()}@college.edu`).trim(),
      phone: (body.phone || '').trim(),
      course: (body.course || 'B.Tech CSE').trim(),
      year: (body.year || '1st Year').trim(),
      tuition_fee: parseFloat(body.tuition_fee) || 0,
      other_fee: parseFloat(body.other_fee) || 0,
      paid_fee: parseFloat(body.paid_fee) || 0,
      due_date: body.due_date || '',
      password: (body.password || 'student123').trim()
    });
    if (![st.tuition_fee, st.other_fee, st.paid_fee, st.total_fee].every(Number.isFinite) || st.paid_fee > st.total_fee) {
      throw new Error('Amount paid cannot exceed the total student fee.');
    }
    db.students.push(st);
    if (st.paid_fee > 0) {
      db.payments.push({ id: db.nextPaymentId++, student_id: st.id, receipt_no: `REC-${roll.slice(-4)}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`, amount: st.paid_fee, payment_date: todayStr, payment_mode: 'Cash / Desk', remarks: 'Initial Payment' });
    }
    saveOfflineDb(db);
    return { message: 'Student created successfully', student_id: st.id, login_id: roll, password: st.password };
  }

  if (endpoint === '/admin/students/generate-batch' && method === 'POST') {
    const count = Math.max(1, Math.min(5000, parseInt(body.count, 10) || 50));
    const course = (body.course || 'B.Tech CSE').trim();
    const prefix = (body.prefix || '23B81A05').trim().toUpperCase();
    let maxSeq = 0;
    db.students.forEach(s => {
      if (s.roll_no.startsWith(prefix)) {
        const suf = s.roll_no.slice(prefix.length);
        if (/^\d+$/.test(suf)) maxSeq = Math.max(maxSeq, parseInt(suf, 10));
      }
    });
    const fNames = ['Kavya', 'Manish', 'Ananya', 'Vikram', 'Divya', 'Suresh', 'Pooja', 'Arjun', 'Deepika', 'Karthik'];
    const lNames = ['Reddy', 'Sharma', 'Verma', 'Patel', 'Rao', 'Kumar', 'Iyer', 'Nair', 'Mehta', 'Singh'];
    const creds = [];
    for (let i = 1; i <= count; i++) {
      const seq = maxSeq + i;
      const roll = `${prefix}${String(seq).padStart(3, '0')}`;
      const name = `${fNames[seq % fNames.length]} ${lNames[(seq * 3) % lNames.length]}`;
      const tuition = 75000;
      const other = 10000;
      const paid = [0, 25000, 50000, 85000][seq % 4];
      const pwd = `Pass@${roll.slice(-4)}`;
      const st = recomputeStudentFees({ id: db.nextStudentId++, roll_no: roll, full_name: name, email: `${roll.toLowerCase()}@example.edu`, phone: `98765${String(10000 + (seq % 89999))}`, course, year: '1st Year', tuition_fee: tuition, other_fee: other, paid_fee: paid, due_date: '2026-12-31', password: pwd });
      if (st.paid_fee > st.total_fee) throw new Error('Amount paid cannot exceed the total student fee.');
      db.students.push(st);
      if (paid > 0) {
        db.payments.push({ id: db.nextPaymentId++, student_id: st.id, receipt_no: `REC-${roll.slice(-4)}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`, amount: paid, payment_date: todayStr, payment_mode: 'Cash / Desk', remarks: 'Initial Admission Installment' });
      }
      creds.push({ roll_no: roll, full_name: name, course, password: pwd });
    }
    saveOfflineDb(db);
    return { message: `Generated and enrolled ${creds.length} student accounts.`, count: creds.length, credentials: creds };
  }

  if (endpoint === '/admin/students/bulk' && method === 'POST') {
    const list = body.students || [];
    const creds = [];
    list.forEach(item => {
      const roll = String(item.roll_no || '').trim().toUpperCase();
      if (!roll || !item.full_name || db.students.some(s => s.roll_no === roll)) return;
      const pwd = item.password || `Pass@${roll.slice(-4)}`;
      const st = recomputeStudentFees({ id: db.nextStudentId++, roll_no: roll, full_name: item.full_name, email: `${roll.toLowerCase()}@college.edu`, phone: '9876543210', course: item.course || 'B.Tech CSE', year: '1st Year', tuition_fee: item.tuition_fee || 75000, other_fee: item.other_fee || 10000, paid_fee: item.paid_fee || 0, due_date: '2026-12-31', password: pwd });
      if (st.paid_fee > st.total_fee) throw new Error('Amount paid cannot exceed the total student fee.');
      db.students.push(st);
      if (st.paid_fee > 0) {
        db.payments.push({ id: db.nextPaymentId++, student_id: st.id, receipt_no: `REC-${roll.slice(-4)}-${Math.random().toString(16).slice(2, 6).toUpperCase()}`, amount: st.paid_fee, payment_date: todayStr, payment_mode: 'Cash / Desk', remarks: 'Initial Term Payment' });
      }
      creds.push({ roll_no: roll, full_name: st.full_name, course: st.course, password: pwd });
    });
    saveOfflineDb(db);
    return { message: `Successfully enrolled ${creds.length} student(s).`, count: creds.length, credentials: creds };
  }

  if (endpoint.startsWith('/admin/students/') && method === 'PUT') {
    const sid = parseInt(endpoint.split('/').pop(), 10);
    const st = db.students.find(s => s.id === sid);
    if (!st) throw new Error('Student not found');
    const newRoll = (body.roll_no || st.roll_no).trim().toUpperCase();
    if (newRoll !== st.roll_no && db.students.some(s => s.roll_no === newRoll)) {
      throw new Error(`Roll Number ${newRoll} already belongs to another student`);
    }
    st.roll_no = newRoll;
    st.full_name = (body.full_name || st.full_name).trim();
    st.course = (body.course || st.course).trim();
    st.year = (body.year || st.year).trim();
    st.email = (body.email || '').trim();
    st.phone = (body.phone || '').trim();
    st.tuition_fee = parseFloat(body.tuition_fee) || 0;
    st.other_fee = parseFloat(body.other_fee) || 0;
    st.paid_fee = parseFloat(body.paid_fee) || 0;
    st.due_date = (body.due_date || '').trim();
    if (body.password && body.password.trim()) st.password = body.password.trim();
    recomputeStudentFees(st);
    if (![st.tuition_fee, st.other_fee, st.paid_fee, st.total_fee].every(Number.isFinite) || st.paid_fee > st.total_fee) {
      throw new Error('Amount paid cannot exceed the total student fee.');
    }
    saveOfflineDb(db);
    return { message: 'Student updated successfully' };
  }

  if (endpoint.startsWith('/admin/students/') && method === 'DELETE') {
    const sid = parseInt(endpoint.split('/').pop(), 10);
    db.students = db.students.filter(s => s.id !== sid);
    db.payments = db.payments.filter(p => p.student_id !== sid);
    saveOfflineDb(db);
    return { message: 'Student removed successfully' };
  }

  if (endpoint.startsWith('/admin/payments/') && method === 'GET') {
    const sid = parseInt(endpoint.split('/').pop(), 10);
    return { payments: db.payments.filter(p => p.student_id === sid).sort((a, b) => b.id - a.id) };
  }

  if (endpoint === '/admin/payments' && method === 'POST') {
    const st = db.students.find(s => s.id === body.student_id);
    if (!st) throw new Error('Student not found');
    recomputeStudentFees(st);
    const amt = parseFloat(body.amount);
    if (!amt || amt <= 0) throw new Error('Enter a valid positive amount');
    if (st.pending_fee <= 0.009) throw new Error('This student has no pending dues remaining.');
    if (amt > st.pending_fee + 0.009) throw new Error(`Payment amount (${formatCurrency(amt)}) cannot exceed pending due (${formatCurrency(st.pending_fee)}).`);
    const actual = Math.abs(amt - st.pending_fee) <= 0.009 ? st.pending_fee : Number(amt.toFixed(2));
    st.paid_fee = Number((st.paid_fee + actual).toFixed(2));
    recomputeStudentFees(st);
    const requestedReceipt = (body.receipt_no || '').trim();
    if (requestedReceipt && db.payments.some(payment => payment.receipt_no === requestedReceipt)) {
      throw new Error('This receipt number has already been used. Enter a different number.');
    }
    const rec = requestedReceipt || generateOfflineReceiptNo(db, 'REC');
    const mode = (body.payment_mode || 'Online').trim();
    const date = body.payment_date || todayStr;
    const remarks = (body.remarks || 'Fee Payment').trim();
    db.payments.push({ id: db.nextPaymentId++, student_id: st.id, receipt_no: rec, amount: actual, payment_date: date, payment_mode: mode, remarks });
    saveOfflineDb(db);
    return { message: 'Payment logged successfully', receipt_no: rec, amount: actual, payment_date: date, payment_mode: mode, remarks, full_name: st.full_name, roll_no: st.roll_no, course: st.course, year: st.year, new_paid: st.paid_fee, pending_fee: st.pending_fee, status: st.status };
  }

  if (endpoint === '/admin/remind' && method === 'POST') {
    const count = body.student_id ? 1 : db.students.filter(s => recomputeStudentFees(s).pending_fee > 0).length;
    return { message: `Fee reminders sent successfully to ${count} student(s).`, reminded_count: count };
  }

  if (endpoint === '/notifications') {
    return { notifications: db.notifications };
  }
  if (endpoint === '/notifications/read') {
    db.notifications.forEach(n => { n.is_read = 1; });
    saveOfflineDb(db);
    return { message: 'Notifications marked as read' };
  }

  throw new Error('Offline mode: operation unavailable');
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) {
    alert(message);
    return;
  }
  const icons = { success: '✅', error: '⚠️', info: 'ℹ️' };
  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.innerHTML = `<span>${icons[type] || 'ℹ️'}</span><span>${message}</span>`;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('toast-hide');
    setTimeout(() => toast.remove(), 260);
  }, 3600);
}

function formatCurrency(amount) {
  const num = Number(amount) || 0;
  return '₹' + num.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function getAuthToken() {
  return localStorage.getItem('token') || '';
}

function setAuthSession(token, user) {
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(user));
  currentUser = user;
}

function clearAuthSession() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  currentUser = null;
}

async function apiRequest(endpoint, method = 'GET', body = null) {
  const token = getAuthToken();
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const options = { method, headers };
  if (body) {
    options.body = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${API_BASE}${endpoint}`, options);
  } catch (networkErr) {
    // Only fall back to stateful localStorage store when server is unreachable (e.g. file:// offline mode)
    return handleOfflineFallback(endpoint, method, body);
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    // Static hosting (GitHub Pages / Vercel static) returns HTML 404/405 for /api/*
    return handleOfflineFallback(endpoint, method, body);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Request failed with status ' + res.status);
  }
  return data;
}

async function logout() {
  try {
    await apiRequest('/logout', 'POST');
  } catch (e) {
    // ignore
  }
  clearAuthSession();
  showLoginView();
}

function showLoginView(expired = false) {
  window.location.replace(expired ? 'login.html?expired=1' : 'login.html');
}

function initAppView() {
  const savedUser = localStorage.getItem('user');
  const token = getAuthToken();
  if (!savedUser || !token) {
    showLoginView();
    return;
  }

  try {
    currentUser = JSON.parse(savedUser);
  } catch (e) {
    clearAuthSession();
    showLoginView();
    return;
  }

  document.getElementById('nav-user-info').style.display = 'flex';
  document.getElementById('btn-logout').style.display = 'inline-flex';
  document.getElementById('nav-notif-box').style.display = 'block';

  const displayName = currentUser.student_name || currentUser.username;
  document.getElementById('user-display-name').textContent = displayName;

  const rolePill = document.getElementById('user-role-pill');
  rolePill.textContent = currentUser.role === 'admin' ? 'Administrator' : 'Student';
  rolePill.className = `user-role-tag ${currentUser.role === 'admin' ? 'role-admin' : 'role-student'}`;

  loadNotifications();

  if (currentUser.role === 'admin') {
    document.getElementById('view-student').style.display = 'none';
    document.getElementById('view-admin').style.display = 'block';
    loadAdminOverview();
    loadAdminStudents();
  } else {
    document.getElementById('view-admin').style.display = 'none';
    document.getElementById('view-student').style.display = 'block';
    loadStudentDashboard();
  }
}

/* Student Portal Operations */
async function loadStudentDashboard() {
  try {
    const data = await apiRequest('/student/dashboard');
    const s = data.student;
    currentStudentData = s;

    document.getElementById('st-name').textContent = s.full_name;
    document.getElementById('st-meta').textContent = `Roll No: ${s.roll_no} • ${s.course} • ${s.year}`;
    document.getElementById('st-banner-pending').textContent = formatCurrency(s.pending_fee);

    document.getElementById('st-total-fee').textContent = formatCurrency(s.total_fee);
    document.getElementById('st-paid-fee').textContent = formatCurrency(s.paid_fee);
    document.getElementById('st-pending-fee').textContent = formatCurrency(s.pending_fee);
    document.getElementById('st-due-date').textContent = s.due_date ? `Due date: ${s.due_date}` : 'No due date specified';

    const pct = s.total_fee > 0 ? Math.min(100, Math.round((s.paid_fee / s.total_fee) * 100)) : 100;
    document.getElementById('st-paid-pct').textContent = `${pct}% Cleared`;
    document.getElementById('st-progress-label').textContent = `${pct}% Cleared`;
    document.getElementById('st-progress-fill').style.width = `${pct}%`;

    document.getElementById('st-breakdown-tuition').textContent = `Tuition: ${formatCurrency(s.tuition_fee)}`;
    document.getElementById('st-breakdown-other').textContent = `Other: ${formatCurrency(s.other_fee)}`;
    document.getElementById('st-breakdown-pending').textContent = `Pending: ${formatCurrency(s.pending_fee)}`;

    const statusBadge = document.getElementById('st-status-badge');
    const cls = s.status === 'Cleared' ? 'badge-cleared' : (s.status === 'Partial' ? 'badge-partial' : 'badge-unpaid');
    statusBadge.innerHTML = `<span class="badge ${cls}">${s.status}</span>`;

    const payActionCard = document.getElementById('st-pay-action-card');
    const noDuesCard = document.getElementById('st-nodues-card');

    if (s.pending_fee <= 0) {
      payActionCard.style.display = 'none';
      noDuesCard.style.display = 'block';
    } else {
      payActionCard.style.display = 'block';
      noDuesCard.style.display = 'none';
    }

    renderStudentPayments(data.payments, s);
  } catch (err) {
    if (err.message.includes('401') || err.message.includes('403') || err.message.includes('Unauthorized')) {
      clearAuthSession();
      showLoginView(true);
    } else {
      showToast('Failed to load profile: ' + err.message, 'error');
    }
  }
}

function renderStudentPayments(payments, student) {
  const tbody = document.getElementById('st-payments-tbody');
  document.getElementById('st-payments-count').textContent = `${payments.length} Transaction(s)`;
  studentPaymentsById = {};

  if (!payments || payments.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--slate-500); padding: 1.5rem;">No payment transactions logged yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = payments.map(p => {
    studentPaymentsById[p.id] = {
      ...p,
      full_name: student.full_name,
      roll_no: student.roll_no
    };
    return `
      <tr>
        <td><strong>${p.receipt_no}</strong></td>
        <td>${p.payment_date}</td>
        <td>${p.payment_mode}</td>
        <td>${p.remarks || 'Semester Fee'}</td>
        <td style="color: #059669; font-weight: 700;">${formatCurrency(p.amount)}</td>
        <td>
          <button class="btn btn-secondary btn-sm" onclick="showStudentReceiptById(${p.id})">
            View / Print
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

function showStudentReceiptById(paymentId) {
  const p = studentPaymentsById[paymentId];
  if (p) showReceipt(p);
}

function setStudentPayAmount(amount) {
  const amtInput = document.getElementById('st-pay-amt-input');
  if (!amtInput) return;
  amtInput.value = amount;
  validateStudentPayInput();
}

function validateStudentPayInput() {
  const amtInput = document.getElementById('st-pay-amt-input');
  const msgEl = document.getElementById('st-pay-validation-msg');
  const submitBtn = document.getElementById('btn-confirm-student-pay');
  if (!amtInput || !currentStudentData) return true;

  const pending = Math.max(0, Number(currentStudentData.pending_fee) || 0);
  const val = parseFloat(amtInput.value);

  if (pending <= 0) {
    if (msgEl) {
      msgEl.className = 'input-hint error';
      msgEl.textContent = 'Your fees are already 100% cleared (₹0 pending).';
    }
    if (submitBtn) submitBtn.disabled = true;
    return false;
  }

  if (!amtInput.value || Number.isNaN(val) || val <= 0) {
    if (msgEl) {
      msgEl.className = 'input-hint error';
      msgEl.textContent = `Enter any amount between ₹1 and ${formatCurrency(pending)}.`;
    }
    if (submitBtn) submitBtn.disabled = true;
    return false;
  }

  if (val > pending + 0.009) {
    if (msgEl) {
      msgEl.className = 'input-hint error';
      msgEl.textContent = `⚠️ Amount exceeds your pending due of ${formatCurrency(pending)}. You can only pay up to ${formatCurrency(pending)}.`;
    }
    if (submitBtn) submitBtn.disabled = true;
    return false;
  }

  const remaining = Math.max(0, pending - val);
  if (msgEl) {
    msgEl.className = 'input-hint valid';
    msgEl.textContent = remaining <= 0.009
      ? `✓ Full settlement — your pending due will become ₹0.`
      : `✓ Partial payment — remaining pending due after payment: ${formatCurrency(remaining)}.`;
  }
  if (submitBtn) submitBtn.disabled = false;
  return true;
}

function openStudentPayModal() {
  if (!currentStudentData) return;
  const pending = Math.max(0, Number(currentStudentData.pending_fee) || 0);
  if (pending <= 0) {
    showToast('All your fees are already cleared! Pending balance is ₹0.', 'info');
    return;
  }

  document.getElementById('st-pay-modal-info').innerHTML = `
    <strong>Student:</strong> ${currentStudentData.full_name} (${currentStudentData.roll_no})<br>
    <strong>Current Pending Balance:</strong> ${formatCurrency(pending)}
    <div style="font-size: 0.82rem; color: #0284c7; margin-top: 5px; font-weight: 600;">
      ✓ Pay any amount from ₹1 up to ${formatCurrency(pending)} (overpayment above due is blocked).
    </div>
  `;

  const amtInput = document.getElementById('st-pay-amt-input');
  amtInput.min = '1';
  amtInput.max = String(pending);
  amtInput.value = pending;

  const presetsEl = document.getElementById('st-pay-presets');
  if (presetsEl) {
    const candidates = [
      { label: '25%', val: Math.round(pending * 0.25) },
      { label: '50%', val: Math.round(pending * 0.5) },
      { label: `Full Due (${formatCurrency(pending)})`, val: pending }
    ].filter((item, idx, arr) => item.val >= 1 && item.val <= pending && arr.findIndex(x => x.val === item.val) === idx);

    presetsEl.innerHTML = candidates.map(c =>
      `<button type="button" class="quick-chip-btn" onclick="setStudentPayAmount(${c.val})">${c.label === `Full Due (${formatCurrency(pending)})` ? c.label : `${c.label} (${formatCurrency(c.val)})`}</button>`
    ).join('');
  }

  validateStudentPayInput();
  openModal('modal-student-pay');
}

async function handleStudentSelfPayment(e) {
  e.preventDefault();
  const amtInput = document.getElementById('st-pay-amt-input');
  const amount = parseFloat(amtInput.value);
  const mode = document.getElementById('st-pay-mode-select').value;
  const remarks = document.getElementById('st-pay-notes').value;
  const payBtn = document.getElementById('btn-confirm-student-pay') || e.target.querySelector('button[type="submit"]');
  const originalBtnText = payBtn ? payBtn.innerHTML : 'Pay Securely →';

  const pending = currentStudentData ? Math.max(0, Number(currentStudentData.pending_fee) || 0) : 0;
  if (!amount || amount <= 0) {
    showToast('Please enter a valid payment amount greater than ₹0.', 'error');
    return;
  }
  if (pending <= 0) {
    showToast('All your fees are already cleared.', 'info');
    return;
  }
  if (amount > pending + 0.009) {
    showToast(`Payment cannot exceed your pending due of ${formatCurrency(pending)}.`, 'error');
    validateStudentPayInput();
    return;
  }

  // Visual Verification Step: check that payment is being initiated
  if (payBtn) {
    payBtn.disabled = true;
    payBtn.innerHTML = '🔄 Verifying & Processing Payment...';
  }

  try {
    const res = await apiRequest('/student/pay', 'POST', { amount, payment_mode: mode, remarks });

    if (res && res.receipt_no) {
      if (payBtn) {
        payBtn.innerHTML = '✅ Payment Verified & Confirmed!';
      }

      await new Promise(resolve => setTimeout(resolve, 450));

      closeModal('modal-student-pay');
      await loadStudentDashboard();
      loadNotifications();
      showToast(`Payment of ${formatCurrency(res.amount !== undefined ? res.amount : amount)} confirmed! Receipt ${res.receipt_no} generated.`, 'success');

      // Navigate to the dedicated Payment Completed Success Page
      showPaymentSuccessPage({
        receipt_no: res.receipt_no,
        payment_date: res.payment_date || new Date().toISOString().split('T')[0],
        amount: res.amount !== undefined ? res.amount : amount,
        payment_mode: res.payment_mode || mode,
        remarks: res.remarks || remarks || 'Self Fee Payment',
        full_name: res.full_name || (currentStudentData ? currentStudentData.full_name : 'Student'),
        roll_no: res.roll_no || (currentStudentData ? currentStudentData.roll_no : ''),
        new_pending: res.new_pending
      });
    } else {
      throw new Error((res && res.error) ? res.error : 'Payment confirmation check failed.');
    }
  } catch (err) {
    if (err.message.includes('401') || err.message.includes('Authentication') || err.message.includes('Unauthorized')) {
      showToast('Your login session expired. Please sign in again.', 'error');
      logout();
      return;
    }
    showToast('Payment error: ' + err.message, 'error');
  } finally {
    if (payBtn) {
      payBtn.disabled = false;
      payBtn.innerHTML = originalBtnText;
    }
  }
}

/* Admin Portal Operations */
async function loadAdminOverview() {
  try {
    const data = await apiRequest('/admin/overview');
    document.getElementById('adm-total-students').textContent = data.total_students;
    document.getElementById('adm-total-fee').textContent = formatCurrency(data.total_fee);
    document.getElementById('adm-total-paid').textContent = formatCurrency(data.total_paid);
    document.getElementById('adm-total-pending').textContent = formatCurrency(data.total_pending);

    const rate = data.total_fee > 0 ? Math.round((data.total_paid / data.total_fee) * 100) : 0;
    document.getElementById('adm-collection-rate').textContent = `${rate}% Total Realized`;

    const defaultersCount = (data.status_counts['Partial'] || 0) + (data.status_counts['Unpaid'] || 0);
    document.getElementById('adm-defaulter-count').textContent = `${defaultersCount} students with pending dues`;

    renderAdminTransactions(data.recent_payments || []);
  } catch (err) {
    console.error('Failed to load overview:', err);
    if (err.message.includes('401') || err.message.includes('403') || err.message.includes('Admin credentials')) {
      clearAuthSession();
      showLoginView(true);
    }
  }
}

async function loadAdminStudents() {
  try {
    const data = await apiRequest('/admin/students');
    allAdminStudents = data.students || [];
    adminStudentsById = {};
    allAdminStudents.forEach(s => { adminStudentsById[s.id] = s; });
    syncCourseFilterOptions(allAdminStudents);
    filterAdminStudents();
  } catch (err) {
    console.error('Failed to fetch students:', err);
    if (err.message.includes('401') || err.message.includes('403') || err.message.includes('Admin credentials')) {
      clearAuthSession();
      showLoginView(true);
      return;
    }
    showToast('Failed to load student directory: ' + err.message, 'error');
  }
}

function syncCourseFilterOptions(students) {
  const select = document.getElementById('adm-course-select');
  if (!select) return;
  const previous = select.value || 'all';
  const baseCourses = ['B.Tech CSE', 'B.Tech IT', 'B.Tech ECE', 'B.Tech AI & DS'];
  const unique = new Set(baseCourses);
  students.forEach(s => {
    if (s.course && s.course.trim()) unique.add(s.course.trim());
  });
  select.innerHTML = `<option value="all">All Programs</option>` +
    Array.from(unique).sort().map(c => `<option value="${c}">${c}</option>`).join('');
  if (Array.from(select.options).some(o => o.value === previous)) {
    select.value = previous;
  }
}

function filterAdminStudents() {
  const query = document.getElementById('adm-search-input').value.toLowerCase().trim();
  const status = document.getElementById('adm-status-select').value;
  const course = document.getElementById('adm-course-select') ? document.getElementById('adm-course-select').value : 'all';

  const filtered = allAdminStudents.filter(s => {
    const matchesSearch = !query ||
      s.roll_no.toLowerCase().includes(query) ||
      s.full_name.toLowerCase().includes(query) ||
      s.course.toLowerCase().includes(query);

    const matchesStatus = status === 'all' || s.status === status;
    const matchesCourse = course === 'all' || s.course.toLowerCase() === course.toLowerCase();
    return matchesSearch && matchesStatus && matchesCourse;
  });

  const countBadge = document.getElementById('adm-student-count-badge');
  if (countBadge) {
    countBadge.textContent = filtered.length === allAdminStudents.length
      ? `${allAdminStudents.length} Students`
      : `${filtered.length} of ${allAdminStudents.length} Students`;
  }

  renderAdminStudentsTable(filtered);
  renderAdminDefaultersTable(allAdminStudents.filter(s => s.pending_fee > 0));
}

function renderAdminStudentsTable(students) {
  const tbody = document.getElementById('adm-students-tbody');
  if (students.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--slate-500); padding: 1.5rem;">No matching student records found.</td></tr>`;
    return;
  }

  tbody.innerHTML = students.map(s => {
    const statusClass = s.status === 'Cleared' ? 'badge-cleared' : (s.status === 'Partial' ? 'badge-partial' : 'badge-unpaid');
    const safeRoll = String(s.roll_no).replace(/'/g, "\\'");
    return `
      <tr>
        <td><strong>${s.roll_no}</strong></td>
        <td>${s.full_name}</td>
        <td>${s.course} <span style="color: var(--slate-500); font-size: 0.78rem;">(${s.year})</span></td>
        <td>${formatCurrency(s.total_fee)}</td>
        <td style="color: #059669; font-weight: 600;">${formatCurrency(s.paid_fee)}</td>
        <td style="color: ${s.pending_fee > 0 ? '#dc2626' : '#059669'}; font-weight: 700;">${formatCurrency(s.pending_fee)}</td>
        <td><span class="badge ${statusClass}">${s.status}</span></td>
        <td>${s.due_date || 'N/A'}</td>
        <td>
          <div style="display: flex; gap: 0.35rem; flex-wrap: nowrap;">
            <button class="btn btn-secondary btn-sm" title="Record Payment" onclick="openAddPaymentModal(${s.id})">
              + Pay
            </button>
            <button class="btn btn-secondary btn-sm" title="View & Print Receipts" onclick="openStudentReceiptsModal(${s.id})">
              Receipts
            </button>
            <button class="btn btn-secondary btn-sm" title="Edit Student" onclick="openEditStudentModal(${s.id})">
              Edit
            </button>
            <button class="btn btn-danger btn-sm" title="Delete Student" onclick="deleteStudent(${s.id}, '${safeRoll}')">
              Delete
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function renderAdminDefaultersTable(defaulters) {
  const tbody = document.getElementById('adm-defaulters-tbody');
  if (defaulters.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" style="text-align: center; color: var(--slate-500); padding: 1.5rem;">All students have cleared their fees!</td></tr>`;
    return;
  }

  tbody.innerHTML = defaulters.map(s => {
    const safeName = String(s.full_name).replace(/'/g, "\\'");
    return `
      <tr>
        <td><strong>${s.roll_no}</strong></td>
        <td>${s.full_name}</td>
        <td>${s.course} (${s.year})</td>
        <td>${s.phone || s.email || 'N/A'}</td>
        <td>${formatCurrency(s.total_fee)}</td>
        <td style="color: #059669;">${formatCurrency(s.paid_fee)}</td>
        <td style="color: #dc2626; font-weight: 700;">${formatCurrency(s.pending_fee)}</td>
        <td><span style="color: #b91c1c; font-weight: 600;">${s.due_date || 'Immediate'}</span></td>
        <td>
          <div style="display: flex; gap: 0.35rem;">
            <button class="btn btn-secondary btn-sm" onclick="openAddPaymentModal(${s.id})">
              Collect Fee
            </button>
            <button class="btn btn-primary btn-sm" style="font-size: 0.72rem; padding: 2px 8px;" title="Send Notice" onclick="sendIndividualNotice(${s.id}, '${safeName}')">
              🔔 Remind
            </button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function renderAdminTransactions(transactions) {
  const tbody = document.getElementById('adm-transactions-tbody');
  adminTransactionsById = {};
  if (transactions.length === 0) {
    tbody.innerHTML = `<tr><td colspan="7" style="text-align: center; color: var(--slate-500); padding: 1.5rem;">No payments registered yet.</td></tr>`;
    return;
  }

  tbody.innerHTML = transactions.map(t => {
    adminTransactionsById[t.id] = t;
    return `
      <tr>
        <td><strong>${t.receipt_no}</strong></td>
        <td>${t.full_name}</td>
        <td>${t.roll_no}</td>
        <td>${t.payment_date}</td>
        <td>${t.payment_mode}</td>
        <td style="color: #059669; font-weight: 700;">${formatCurrency(t.amount)}</td>
        <td>
          <button class="btn btn-secondary btn-sm" onclick="showAdminTransactionReceiptById(${t.id})">
            View / Print
          </button>
        </td>
      </tr>
    `;
  }).join('');
}

function showAdminTransactionReceiptById(txId) {
  const t = adminTransactionsById[txId];
  if (t) showReceipt(t);
}

function switchAdminTab(tabName) {
  const tabs = ['students', 'defaulters', 'transactions'];
  tabs.forEach(t => {
    document.getElementById(`tab-adm-${t}`).classList.remove('active');
    document.getElementById(`adm-tab-${t}-content`).style.display = 'none';
  });

  document.getElementById(`tab-adm-${tabName}`).classList.add('active');
  document.getElementById(`adm-tab-${tabName}-content`).style.display = 'block';
}

let lastGeneratedCredentials = [];

function generateRandomStudentPassword() {
  const chars = '0123456789';
  let num = '';
  for (let i = 0; i < 4; i++) {
    num += chars[Math.floor(Math.random() * chars.length)];
  }
  const pwdInput = document.getElementById('add-password');
  if (pwdInput) {
    pwdInput.value = `Pass@${num}`;
  }
}

function openAddStudentModal() {
  generateRandomStudentPassword();
  openModal('modal-add-student');
}

async function handleCreateStudent(e) {
  e.preventDefault();
  const payload = {
    roll_no: document.getElementById('add-roll').value.trim().toUpperCase(),
    full_name: document.getElementById('add-name').value.trim(),
    email: document.getElementById('add-email').value.trim(),
    phone: document.getElementById('add-phone').value.trim(),
    course: document.getElementById('add-course').value.trim(),
    year: document.getElementById('add-year').value.trim(),
    tuition_fee: document.getElementById('add-tuition').value,
    other_fee: document.getElementById('add-other').value,
    paid_fee: document.getElementById('add-paid').value,
    due_date: document.getElementById('add-due-date').value,
    password: document.getElementById('add-password').value.trim() || 'student123'
  };

  try {
    const res = await apiRequest('/admin/students', 'POST', payload);
    closeModal('modal-add-student');
    e.target.reset();
    loadAdminOverview();
    loadAdminStudents();

    showCredentialsModal([{
      roll_no: payload.roll_no,
      full_name: payload.full_name,
      course: payload.course,
      password: payload.password
    }], `Student <strong>${payload.full_name}</strong> has been enrolled. They can immediately log in using the credentials below:`);
  } catch (err) {
    showToast('Failed to add student: ' + err.message, 'error');
  }
}

/* Bulk Enrollment Operations */
function openBulkEnrollModal() {
  openModal('modal-bulk-student');
}

function switchBulkTab(tab) {
  const autoTab = document.getElementById('tab-bulk-auto');
  const pasteTab = document.getElementById('tab-bulk-paste');
  const autoPanel = document.getElementById('bulk-panel-auto');
  const pastePanel = document.getElementById('bulk-panel-paste');

  if (tab === 'auto') {
    autoTab.classList.add('active');
    pasteTab.classList.remove('active');
    autoPanel.style.display = 'block';
    pastePanel.style.display = 'none';
  } else {
    pasteTab.classList.add('active');
    autoTab.classList.remove('active');
    autoPanel.style.display = 'none';
    pastePanel.style.display = 'block';
  }
}

function setBulkCount(val) {
  const input = document.getElementById('bulk-gen-count');
  if (input) input.value = val;
}

async function handleRunBatchGenerator() {
  const count = parseInt(document.getElementById('bulk-gen-count').value, 10);
  const course = document.getElementById('bulk-gen-course').value.trim() || 'B.Tech CSE';
  const prefix = document.getElementById('bulk-gen-prefix').value.trim() || '23B81A05';

  if (!count || count < 1 || count > 5000) {
    showToast('Please enter a student count between 1 and 5000.', 'error');
    return;
  }

  if (!confirm(`Generate and enroll ${count} student accounts in ${course}?`)) return;

  try {
    const res = await apiRequest('/admin/students/generate-batch', 'POST', { count, course, prefix });
    closeModal('modal-bulk-student');
    loadAdminOverview();
    loadAdminStudents();

    showCredentialsModal(res.credentials || [], `Successfully created <strong>${res.count} student profiles</strong> with active portal login accounts.`);
  } catch (err) {
    showToast('Batch generation failed: ' + err.message, 'error');
  }
}

async function handleBulkPasteSubmit() {
  const text = document.getElementById('bulk-paste-text').value.trim();
  if (!text) {
    showToast('Please paste at least one line of student data.', 'error');
    return;
  }

  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  const students = [];

  for (const line of lines) {
    const parts = line.split(',').map(p => p.trim());
    if (parts.length >= 2) {
      students.push({
        roll_no: parts[0],
        full_name: parts[1],
        course: parts[2] || 'B.Tech CSE',
        tuition_fee: parseFloat(parts[3]) || 75000.0,
        other_fee: parseFloat(parts[4]) || 10000.0,
        paid_fee: parseFloat(parts[5]) || 0.0,
        password: parts[6] || `Pass@${parts[0].slice(-4)}`
      });
    }
  }

  if (students.length === 0) {
    showToast('Could not parse any valid student rows.', 'error');
    return;
  }

  try {
    const res = await apiRequest('/admin/students/bulk', 'POST', { students });
    closeModal('modal-bulk-student');
    document.getElementById('bulk-paste-text').value = '';
    loadAdminOverview();
    loadAdminStudents();

    showCredentialsModal(res.credentials || [], `Successfully processed and enrolled <strong>${res.count} students</strong>.`);
  } catch (err) {
    showToast('Bulk import error: ' + err.message, 'error');
  }
}

function showCredentialsModal(credentials, summaryText) {
  lastGeneratedCredentials = credentials;
  document.getElementById('cred-summary-box').innerHTML = summaryText;

  const tbody = document.getElementById('cred-tbody');
  tbody.innerHTML = credentials.map(c => `
    <tr>
      <td><strong>${c.roll_no}</strong></td>
      <td>${c.full_name}</td>
      <td><code style="background: var(--primary-light); padding: 3px 8px; border-radius: 6px; font-weight: 700; color: var(--primary-dark); border: 1px solid #bae6fd;">${c.password}</code></td>
    </tr>
  `).join('');

  openModal('modal-credentials-view');
}

function exportGeneratedCredentialsCSV() {
  if (!lastGeneratedCredentials || lastGeneratedCredentials.length === 0) {
    showToast('No credentials available to export.', 'error');
    return;
  }

  let csv = 'Roll Number (Login ID),Student Name,Course,Generated Password\n';
  for (const c of lastGeneratedCredentials) {
    csv += `"${c.roll_no}","${c.full_name}","${c.course || ''}","${c.password}"\n`;
  }

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `student_login_credentials_${new Date().toISOString().split('T')[0]}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function openAddPaymentModal(studentOrId) {
  const student = typeof studentOrId === 'object' ? studentOrId : adminStudentsById[studentOrId];
  if (!student) return;
  const pending = Math.max(0, Number(student.pending_fee) || 0);
  if (pending <= 0) {
    showToast(`${student.full_name} has already cleared all fees (₹0 pending).`, 'info');
    return;
  }

  document.getElementById('pay-student-id').value = student.id;
  document.getElementById('pay-student-summary').innerHTML = `
    <strong>Student:</strong> ${student.full_name} (${student.roll_no})<br>
    <strong>Total Fee:</strong> ${formatCurrency(student.total_fee)} | <strong>Paid:</strong> ${formatCurrency(student.paid_fee)}<br>
    <strong>Pending Due:</strong> ${formatCurrency(pending)} (Max allowed: ${formatCurrency(pending)})
  `;
  const amtInput = document.getElementById('pay-amount');
  amtInput.min = '1';
  amtInput.max = String(pending);
  amtInput.value = pending;
  document.getElementById('pay-date').value = new Date().toISOString().split('T')[0];
  document.getElementById('pay-receipt').value = '';
  document.getElementById('pay-remarks').value = '';
  openModal('modal-add-payment');
}

async function handleRecordPayment(e) {
  e.preventDefault();
  const student_id = parseInt(document.getElementById('pay-student-id').value, 10);
  const amount = parseFloat(document.getElementById('pay-amount').value);
  const payment_mode = document.getElementById('pay-mode').value;
  const payment_date = document.getElementById('pay-date').value;
  const receipt_no = document.getElementById('pay-receipt').value.trim();
  const remarks = document.getElementById('pay-remarks').value.trim();

  const student = adminStudentsById[student_id];
  if (student && amount > Number(student.pending_fee) + 0.009) {
    showToast(`Payment cannot exceed pending due of ${formatCurrency(student.pending_fee)}.`, 'error');
    return;
  }

  try {
    const res = await apiRequest('/admin/payments', 'POST', {
      student_id,
      amount,
      payment_mode,
      payment_date,
      receipt_no,
      remarks
    });

    closeModal('modal-add-payment');
    showToast(`Payment recorded! Receipt No: ${res.receipt_no}`, 'success');
    loadAdminOverview();
    loadAdminStudents();

    showReceipt({
      receipt_no: res.receipt_no,
      payment_date: res.payment_date || payment_date,
      full_name: res.full_name || (student ? student.full_name : 'Student'),
      roll_no: res.roll_no || (student ? student.roll_no : '--'),
      payment_mode: res.payment_mode || payment_mode,
      amount: res.amount !== undefined ? res.amount : amount,
      remarks: res.remarks || remarks || 'Fee Payment'
    });
  } catch (err) {
    showToast('Failed to record payment: ' + err.message, 'error');
  }
}

async function openStudentReceiptsModal(studentId) {
  const student = adminStudentsById[studentId];
  if (!student) return;
  document.getElementById('adm-receipts-modal-title').textContent = `Receipts — ${student.full_name}`;
  document.getElementById('adm-receipts-summary').innerHTML = `
    <strong>Roll No:</strong> ${student.roll_no} &nbsp;|&nbsp; <strong>Course:</strong> ${student.course} (${student.year})<br>
    <strong>Total Fee:</strong> ${formatCurrency(student.total_fee)} &nbsp;|&nbsp; <strong>Paid:</strong> ${formatCurrency(student.paid_fee)} &nbsp;|&nbsp; <strong>Pending:</strong> ${formatCurrency(student.pending_fee)}
  `;
  const tbody = document.getElementById('adm-student-receipts-tbody');
  tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--slate-500);">Loading receipts...</td></tr>`;
  openModal('modal-student-receipts');

  try {
    const data = await apiRequest(`/admin/payments/${student.id}`);
    const payments = data.payments || [];
    modalReceiptsById = {};
    if (payments.length === 0) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--slate-500); padding: 1.25rem;">No payment receipts recorded for this student yet.</td></tr>`;
      return;
    }
    tbody.innerHTML = payments.map(p => {
      modalReceiptsById[p.id] = { ...p, full_name: student.full_name, roll_no: student.roll_no };
      return `
        <tr>
          <td><strong>${p.receipt_no}</strong></td>
          <td>${p.payment_date}</td>
          <td>${p.payment_mode}</td>
          <td style="color: #059669; font-weight: 700;">${formatCurrency(p.amount)}</td>
          <td>
            <button class="btn btn-secondary btn-sm" onclick="showModalReceiptById(${p.id})">View / Print</button>
          </td>
        </tr>
      `;
    }).join('');
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="5" style="text-align: center; color: var(--danger);">Failed to load receipts: ${err.message}</td></tr>`;
  }
}

function showModalReceiptById(paymentId) {
  const p = modalReceiptsById[paymentId];
  if (p) {
    closeModal('modal-student-receipts');
    showReceipt(p);
  }
}

function openEditStudentModal(studentOrId) {
  const student = typeof studentOrId === 'object' ? studentOrId : adminStudentsById[studentOrId];
  if (!student) return;
  document.getElementById('edit-student-id').value = student.id;
  document.getElementById('edit-roll').value = student.roll_no;
  document.getElementById('edit-name').value = student.full_name;
  document.getElementById('edit-course').value = student.course;
  document.getElementById('edit-year').value = student.year;
  document.getElementById('edit-email').value = student.email || '';
  document.getElementById('edit-phone').value = student.phone || '';
  document.getElementById('edit-tuition').value = student.tuition_fee;
  document.getElementById('edit-other').value = student.other_fee;
  document.getElementById('edit-paid').value = student.paid_fee;
  document.getElementById('edit-due-date').value = student.due_date || '';
  const editPwd = document.getElementById('edit-password');
  if (editPwd) editPwd.value = '';
  openModal('modal-edit-student');
}

async function handleUpdateStudent(e) {
  e.preventDefault();
  const studentId = document.getElementById('edit-student-id').value;
  const editPwdEl = document.getElementById('edit-password');
  const payload = {
    roll_no: document.getElementById('edit-roll').value.trim().toUpperCase(),
    full_name: document.getElementById('edit-name').value.trim(),
    course: document.getElementById('edit-course').value.trim(),
    year: document.getElementById('edit-year').value.trim(),
    email: document.getElementById('edit-email').value.trim(),
    phone: document.getElementById('edit-phone').value.trim(),
    tuition_fee: document.getElementById('edit-tuition').value,
    other_fee: document.getElementById('edit-other').value,
    paid_fee: document.getElementById('edit-paid').value,
    due_date: document.getElementById('edit-due-date').value,
    password: editPwdEl ? editPwdEl.value.trim() : ''
  };

  try {
    await apiRequest(`/admin/students/${studentId}`, 'PUT', payload);
    closeModal('modal-edit-student');
    showToast('Student details updated successfully.', 'success');
    loadAdminOverview();
    loadAdminStudents();
  } catch (err) {
    showToast('Failed to update student: ' + err.message, 'error');
  }
}

async function deleteStudent(studentId, rollNo) {
  if (!confirm(`Are you sure you want to permanently remove student ${rollNo}? This deletes all fee history and portal credentials.`)) {
    return;
  }

  try {
    await apiRequest(`/admin/students/${studentId}`, 'DELETE');
    showToast('Student deleted.', 'info');
    loadAdminOverview();
    loadAdminStudents();
  } catch (err) {
    showToast('Failed to delete student: ' + err.message, 'error');
  }
}

function showReceipt(p) {
  document.getElementById('rcpt-no').textContent = p.receipt_no;
  document.getElementById('rcpt-date').textContent = p.payment_date;
  document.getElementById('rcpt-name').textContent = p.full_name || 'Student';
  document.getElementById('rcpt-roll').textContent = p.roll_no || '--';
  document.getElementById('rcpt-mode').textContent = p.payment_mode;
  document.getElementById('rcpt-amount').textContent = formatCurrency(p.amount);
  document.getElementById('rcpt-remarks').textContent = p.remarks || 'Semester Fee Payment';
  openModal('modal-receipt');
}

/* Dedicated Payment Completed Success Page Handler */
function showPaymentSuccessPage(p) {
  // Hide dashboards and login
  document.getElementById('view-student').style.display = 'none';
  document.getElementById('view-admin').style.display = 'none';

  // Fill in receipt details
  document.getElementById('succ-pay-amount').textContent = formatCurrency(p.amount);
  document.getElementById('succ-pay-mode-badge').textContent = `Settled via ${p.payment_mode || 'UPI / Online'}`;
  document.getElementById('succ-receipt-no').textContent = p.receipt_no;
  document.getElementById('succ-payment-date').textContent = p.payment_date || new Date().toISOString().split('T')[0];
  document.getElementById('succ-student-name').textContent = p.full_name || (currentStudentData ? currentStudentData.full_name : 'Student');
  document.getElementById('succ-roll-no').textContent = p.roll_no || (currentStudentData ? currentStudentData.roll_no : '--');
  document.getElementById('succ-course').textContent = currentStudentData ? `${currentStudentData.course} (${currentStudentData.year})` : 'Academic Course';
  document.getElementById('succ-payment-mode').textContent = p.payment_mode || 'UPI / Online Transfer';
  document.getElementById('succ-remarks').textContent = p.remarks || 'Academic Semester Fee Settlement';

  const pending = p.new_pending !== undefined ? p.new_pending : (currentStudentData ? currentStudentData.pending_fee : 0);
  document.getElementById('succ-remaining-due').textContent = formatCurrency(pending);

  // If pending dues are fully settled, show No-Dues Pass button
  const noduesBtn = document.getElementById('succ-btn-nodues');
  if (pending <= 0) {
    noduesBtn.style.display = 'inline-flex';
  } else {
    noduesBtn.style.display = 'none';
  }

  // Display Dedicated Success Page
  const successSection = document.getElementById('view-payment-success');
  if (successSection) {
    successSection.style.display = 'block';
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function returnToStudentDashboard() {
  const successSection = document.getElementById('view-payment-success');
  if (successSection) {
    successSection.style.display = 'none';
  }
  document.getElementById('view-student').style.display = 'block';
  loadStudentDashboard();
  loadNotifications();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function printSuccessReceipt() {
  window.print();
}

/* Certificate & Reports Operations */
async function openNoDuesModal() {
  try {
    const data = await apiRequest('/student/certificate');
    const s = data.student;
    document.getElementById('cert-id').textContent = data.certificate_id;
    document.getElementById('cert-date').textContent = data.issue_date;
    document.getElementById('cert-name').textContent = s.full_name;
    document.getElementById('cert-roll').textContent = s.roll_no;
    document.getElementById('cert-course').textContent = s.course;
    document.getElementById('cert-year').textContent = s.year;
    document.getElementById('cert-total').textContent = formatCurrency(s.total_fee);
    document.getElementById('cert-paid').textContent = formatCurrency(s.paid_fee);
    openModal('modal-nodues');
  } catch (err) {
    showToast('Unable to load certificate: ' + err.message, 'error');
  }
}

function exportStudentsCSV() {
  const token = getAuthToken();
  const filename = `students_fee_report_${new Date().toISOString().split('T')[0]}.csv`;

  const downloadLocalCsv = () => {
    const rows = [
      ['Roll Number', 'Student Name', 'Email', 'Phone', 'Course', 'Year', 'Tuition Fee (Rs)', 'Other Fee (Rs)', 'Total Fee (Rs)', 'Paid Fee (Rs)', 'Pending Fee (Rs)', 'Status', 'Due Date']
    ];
    allAdminStudents.forEach(s => {
      rows.push([
        s.roll_no, s.full_name, s.email || '', s.phone || '', s.course, s.year,
        s.tuition_fee, s.other_fee, s.total_fee, s.paid_fee, s.pending_fee, s.status, s.due_date || ''
      ]);
    });
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  fetch(`${API_BASE}/admin/export`, {
    headers: { 'Authorization': `Bearer ${token}` }
  })
  .then(res => {
    const ct = res.headers.get('content-type') || '';
    if (!res.ok || !ct.includes('text/csv')) {
      throw new Error('use_local_csv');
    }
    return res.blob();
  })
  .then(blob => {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  })
  .catch(() => downloadLocalCsv());
}

async function broadcastFeeReminders() {
  if (!confirm('Send automated fee reminders to all students with outstanding balances?')) return;
  try {
    const res = await apiRequest('/admin/remind', 'POST', {});
    showToast(res.message, 'success');
    loadNotifications();
  } catch (err) {
    showToast('Failed to send reminders: ' + err.message, 'error');
  }
}

async function sendIndividualNotice(studentId, name) {
  const note = prompt(`Enter custom notice message for ${name} (or leave blank for standard overdue alert):`, '');
  if (note === null) return;
  try {
    const res = await apiRequest('/admin/remind', 'POST', { student_id: studentId, message: note });
    showToast(res.message, 'success');
    loadNotifications();
  } catch (err) {
    showToast('Failed to send notice: ' + err.message, 'error');
  }
}

/* Notifications Center */
async function loadNotifications() {
  try {
    const data = await apiRequest('/notifications');
    const notes = data.notifications || [];
    const badge = document.getElementById('notif-badge');
    const list = document.getElementById('notif-list');

    const unreadCount = notes.filter(n => !n.is_read).length;
    if (unreadCount > 0) {
      badge.textContent = unreadCount;
      badge.style.display = 'grid';
    } else {
      badge.style.display = 'none';
    }

    if (notes.length === 0) {
      list.innerHTML = `<div style="padding: 1.25rem; text-align: center; color: var(--slate-500); font-size: 0.8rem;">No notifications recorded.</div>`;
      return;
    }

    list.innerHTML = notes.map(n => `
      <div class="notif-item ${!n.is_read ? 'unread' : ''}">
        <div class="notif-item-title">${n.title}</div>
        <div class="notif-item-msg">${n.message}</div>
        <div class="notif-item-time">${n.created_at || 'Recently'}</div>
      </div>
    `).join('');
  } catch (err) {
    console.warn('Failed to load notifications:', err);
  }
}

function toggleNotifDropdown() {
  const dropdown = document.getElementById('notif-dropdown');
  dropdown.classList.toggle('active');
}

async function markAllNotificationsRead() {
  try {
    await apiRequest('/notifications/read', 'POST', {});
    loadNotifications();
    toggleNotifDropdown();
  } catch (e) {
    // ignore
  }
}

/* Modal Helper */
function openModal(id) {
  document.getElementById(id).classList.add('active');
}

function closeModal(id) {
  document.getElementById(id).classList.remove('active');
}

window.onclick = function(e) {
  if (e.target.classList.contains('modal-overlay')) {
    e.target.classList.remove('active');
  }
};

/* AI Voice & Text Assistant */
let speechOutputEnabled = true;
let isListening = false;
let speechRecognizer = null;

function initSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    return null;
  }
  const recognizer = new SpeechRecognition();
  recognizer.continuous = false;
  recognizer.interimResults = false;
  recognizer.lang = 'en-US';

  recognizer.onstart = () => {
    isListening = true;
    const micBtn = document.getElementById('btn-ai-mic');
    if (micBtn) micBtn.classList.add('listening');
    const statusText = document.getElementById('ai-status-subtext');
    if (statusText) statusText.textContent = 'Listening... Speak now';
  };

  recognizer.onresult = (event) => {
    const transcript = event.results[0][0].transcript;
    document.getElementById('ai-input-text').value = transcript;
    processAssistantQuery(transcript);
  };

  recognizer.onerror = (event) => {
    console.warn('Speech recognition error:', event.error);
    stopListeningUI();
  };

  recognizer.onend = () => {
    stopListeningUI();
  };

  return recognizer;
}

function stopListeningUI() {
  isListening = false;
  const micBtn = document.getElementById('btn-ai-mic');
  if (micBtn) micBtn.classList.remove('listening');
  const statusText = document.getElementById('ai-status-subtext');
  if (statusText) {
    statusText.textContent = speechOutputEnabled ? 'Voice & text enabled • Ready' : 'Voice muted (Text mode) • Ready';
  }
}

function toggleSpeechRecognition() {
  if (!speechRecognizer) {
    speechRecognizer = initSpeechRecognition();
  }

  if (!speechRecognizer) {
    showToast('Voice input is not supported in this browser. You can type your question in the chat box.', 'info');
    return;
  }

  if (isListening) {
    speechRecognizer.stop();
  } else {
    try {
      speechRecognizer.start();
    } catch (e) {
      speechRecognizer.stop();
    }
  }
}

function toggleSpeechOutput() {
  speechOutputEnabled = !speechOutputEnabled;
  const btn = document.getElementById('btn-toggle-tts');
  const statusText = document.getElementById('ai-status-subtext');

  if (speechOutputEnabled) {
    btn.textContent = '🔊';
    btn.classList.remove('muted');
    if (statusText) statusText.textContent = 'Voice & text enabled • Ready';
  } else {
    btn.textContent = '🔇';
    btn.classList.add('muted');
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (statusText) statusText.textContent = 'Voice muted (Text mode) • Ready';
  }
}

function speakVoice(text) {
  if (!speechOutputEnabled || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();

  // Strip html or special symbols for clean vocalization
  const clean = text.replace(/₹/g, 'Rupees ').replace(/[*_#]/g, '');
  const utterance = new SpeechSynthesisUtterance(clean);
  utterance.rate = 1.0;
  utterance.pitch = 1.0;
  utterance.lang = 'en-US';

  const voices = window.speechSynthesis.getVoices();
  const naturalVoice = voices.find(v => v.lang.startsWith('en') && (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Samantha')));
  if (naturalVoice) {
    utterance.voice = naturalVoice;
  }

  window.speechSynthesis.speak(utterance);
}

function toggleAIChat() {
  const win = document.getElementById('ai-chat-window');
  win.classList.toggle('active');
  if (win.classList.contains('active')) {
    updateAIContext();
    const input = document.getElementById('ai-input-text');
    if (input) input.focus();
  } else {
    if (window.speechSynthesis) window.speechSynthesis.cancel();
  }
}

function updateAIContext() {
  const messagesBox = document.getElementById('ai-messages');
  if (messagesBox.children.length === 0) {
    if (!currentUser) {
      appendAIMessage('bot', 'Hello! I am your Campus Fee Assistant. Please sign in to ask about your student dues or administrative reports.');
    } else if (currentUser.role === 'admin') {
      appendAIMessage('bot', `Hello Administrator! Ask me about total revenue, pending defaulters, or details on any student.`);
    } else {
      appendAIMessage('bot', `Hello ${currentUser.student_name || 'Student'}! You can ask me about your pending fee, payment history, due date, or say "Pay fee".`);
    }
  }

  renderQuickChips();
}

function renderQuickChips() {
  const container = document.getElementById('ai-quick-chips');
  if (!container) return;

  let chips = [];
  if (!currentUser) {
    chips = ['How to login?', 'Contact Accounts Office', 'Help'];
  } else if (currentUser.role === 'admin') {
    chips = ['Collection summary', 'Defaulters list', 'Total students', 'Open Defaulters tab'];
  } else {
    chips = ['What is my pending fee?', 'When is my due date?', 'How much did I pay?', 'Pay my fee now'];
  }

  container.innerHTML = chips.map(chip => `
    <button type="button" class="ai-chip" onclick="processAssistantQuery('${chip.replace(/'/g, "\\'")}')">${chip}</button>
  `).join('');
}

function appendAIMessage(sender, text) {
  const box = document.getElementById('ai-messages');
  const div = document.createElement('div');
  div.className = `ai-message ${sender}`;
  div.innerHTML = text.replace(/\n/g, '<br>');
  box.appendChild(div);
  box.scrollTop = box.scrollHeight;
}

function handleAISend(e) {
  e.preventDefault();
  const input = document.getElementById('ai-input-text');
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  processAssistantQuery(q);
}

function processAssistantQuery(query) {
  appendAIMessage('user', query);
  const q = query.toLowerCase();

  let response = '';

  if (!currentUser) {
    response = 'Please log in to your account. Students can use their Roll Number (e.g. 21B81A0501) and admins can use their administrator credentials.';
    deliverAIResponse(response);
    return;
  }

  if (currentUser.role === 'student') {
    const s = currentStudentData;
    if (!s) {
      deliverAIResponse('Loading your student profile details. Please try again in a moment.');
      return;
    }

    if (q.includes('pending') || q.includes('due') || q.includes('balance') || q.includes('how much fee') || q.includes('owe')) {
      if (s.pending_fee <= 0) {
        response = `Great news! You have no pending dues. Your total fee of ${formatCurrency(s.total_fee)} is fully paid.`;
      } else {
        response = `Your outstanding balance is ${formatCurrency(s.pending_fee)}. ${s.due_date ? `The due date for payment is ${s.due_date}.` : ''} You can clear it using the "Make a Fee Payment" button.`;
      }
    } else if (q.includes('paid') || q.includes('already paid') || q.includes('cleared')) {
      response = `You have paid ${formatCurrency(s.paid_fee)} out of your total prescribed fee of ${formatCurrency(s.total_fee)}.`;
    } else if (q.includes('total') || q.includes('tuition') || q.includes('structure')) {
      response = `Your total prescribed fee is ${formatCurrency(s.total_fee)} (Tuition: ${formatCurrency(s.tuition_fee)}, Other Charges: ${formatCurrency(s.other_fee)}).`;
    } else if (q.includes('receipt') || q.includes('transaction') || q.includes('history')) {
      response = `You can review all verified receipts in the "Payment Receipts" table on your dashboard, and click "View / Print" to generate a physical copy.`;
    } else if (q.includes('certificate') || q.includes('no dues') || q.includes('clearance')) {
      if (s.pending_fee <= 0) {
        response = 'Congratulations! Your fees are completely cleared. Opening your official No-Dues Clearance Certificate now.';
        openNoDuesModal();
      } else {
        response = `You still have an outstanding fee of ${formatCurrency(s.pending_fee)}. Please clear your balance before requesting a No-Dues Certificate.`;
      }
    } else if (q.includes('pay') || q.includes('settle') || q.includes('online')) {
      if (s.pending_fee <= 0) {
        response = 'All your fees are already cleared. No further payment is required!';
      } else {
        response = `Opening the online payment gateway for your outstanding balance of ${formatCurrency(s.pending_fee)}.`;
        openStudentPayModal();
      }
    } else if (q.includes('date') || q.includes('deadline') || q.includes('last date')) {
      response = s.due_date ? `The scheduled fee deadline is ${s.due_date}. Please pay beforehand to avoid penalties.` : 'No strict deadline is recorded on your profile.';
    } else if (q.includes('who am i') || q.includes('profile') || q.includes('details') || q.includes('roll')) {
      response = `You are logged in as ${s.full_name}, Roll Number ${s.roll_no}, enrolled in ${s.course} (${s.year}).`;
    } else if (q.includes('hello') || q.includes('hi') || q.includes('hey')) {
      response = `Hello ${s.full_name}! How can I assist you with your fees today?`;
    } else {
      response = `I can help you check your pending fee, payment history, total fee breakdown, or open the payment screen. What would you like to know?`;
    }
  } else if (currentUser.role === 'admin') {
    if (q.includes('collection') || q.includes('summary') || q.includes('revenue') || q.includes('overview') || q.includes('total fee')) {
      const sumFee = allAdminStudents.reduce((acc, s) => acc + s.total_fee, 0);
      const sumPaid = allAdminStudents.reduce((acc, s) => acc + s.paid_fee, 0);
      const sumPending = allAdminStudents.reduce((acc, s) => acc + s.pending_fee, 0);
      response = `Campus Fee Summary: Total Expected Fee is ${formatCurrency(sumFee)}. Total Collected is ${formatCurrency(sumPaid)}. Outstanding Receivables stand at ${formatCurrency(sumPending)}.`;
    } else if (q.includes('defaulter') || q.includes('pending students') || q.includes('unpaid') || q.includes('due')) {
      const defaulters = allAdminStudents.filter(s => s.pending_fee > 0);
      if (defaulters.length === 0) {
        response = 'All registered students have fully cleared their fees.';
      } else {
        const names = defaulters.slice(0, 3).map(s => `${s.full_name} (${formatCurrency(s.pending_fee)})`).join(', ');
        response = `There are currently ${defaulters.length} students with outstanding fees. Top records include: ${names}.`;
      }
    } else if (q.includes('open defaulters') || q.includes('switch to defaulters')) {
      switchAdminTab('defaulters');
      response = 'Switched to the Pending Fee Defaulters ledger.';
    } else if (q.includes('export') || q.includes('csv') || q.includes('download')) {
      exportStudentsCSV();
      response = 'Exporting and downloading the comprehensive student fee spreadsheet in CSV format.';
    } else if (q.includes('remind') || q.includes('notice') || q.includes('broadcast')) {
      broadcastFeeReminders();
      response = 'Dispatched automated fee notices to students with outstanding balances.';
    } else if (q.includes('student') && (q.includes('count') || q.includes('how many') || q.includes('total'))) {
      response = `There are currently ${allAdminStudents.length} registered students in the system.`;
    } else if (q.includes('find') || q.includes('check') || q.includes('status of') || q.match(/\b\d{2}[a-z0-9]+\b/i)) {
      const target = allAdminStudents.find(s => 
        q.includes(s.roll_no.toLowerCase()) || 
        q.includes(s.full_name.toLowerCase())
      );
      if (target) {
        response = `Student ${target.full_name} (${target.roll_no}): Total Fee is ${formatCurrency(target.total_fee)}, Paid is ${formatCurrency(target.paid_fee)}, Pending Balance is ${formatCurrency(target.pending_fee)} (${target.status}).`;
      } else {
        response = 'Could not find a student matching that name or roll number in the directory.';
      }
    } else if (q.includes('hello') || q.includes('hi') || q.includes('hey')) {
      response = 'Hello Administrator! How can I assist you with fee collections, reports, or student records?';
    } else {
      response = 'You can ask for the collection summary, defaulters list, total student count, or search for a specific student by roll number.';
    }
  }

  deliverAIResponse(response);
}

function deliverAIResponse(text) {
  appendAIMessage('bot', text);
  speakVoice(text);
}

document.addEventListener('DOMContentLoaded', () => {
  const token = getAuthToken();
  const savedUser = localStorage.getItem('user');
  if (token && savedUser) {
    initAppView();
  } else {
    showLoginView();
  }

  // Pre-load available synthesis voices if supported
  if ('speechSynthesis' in window) {
    window.speechSynthesis.onvoiceschanged = () => {
      window.speechSynthesis.getVoices();
    };
  }
});
