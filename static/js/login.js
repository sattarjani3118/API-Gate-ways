let currentRole = 'student';

const API_BASE = window.location.protocol === 'file:' ||
  (['localhost', '127.0.0.1'].includes(window.location.hostname) && window.location.port !== '8080')
  ? 'http://localhost:8080/api'
  : '/api';
const OFFLINE_DB_KEY = 'edupay_offline_db_v1';

function getOfflineDbForLogin() {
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

function offlineLogin(username, password) {
  const db = getOfflineDbForLogin();
  const uname = username.trim();
  const pwd = password.trim();

  if (uname.toLowerCase() === 'admin' && ['admin@123', 'admin123', 'admin'].includes(pwd)) {
    return {
      token: 'offline_admin_token',
      user: { id: 1, username: 'admin', role: 'admin', student_id: null }
    };
  }

  const st = db.students.find(s => s.roll_no.toLowerCase() === uname.toLowerCase());
  if (st && (pwd === (st.password || 'student123') || ['student123', 'student', 'student@123'].includes(pwd))) {
    return {
      token: `offline_student_${st.id}`,
      user: {
        id: st.id + 10,
        username: st.roll_no,
        role: 'student',
        student_id: st.id,
        student_name: st.full_name,
        roll_no: st.roll_no
      }
    };
  }

  throw new Error('Invalid username or password. Use admin / admin@123 or Roll No / student123.');
}

function setLoginRole(role) {
  currentRole = role;
  const tabStudent = document.getElementById('tab-login-student');
  const tabAdmin = document.getElementById('tab-login-admin');
  const lblUsername = document.getElementById('lbl-username');
  const inputUsername = document.getElementById('login-username');

  if (role === 'admin') {
    tabAdmin.classList.add('active');
    tabStudent.classList.remove('active');
    lblUsername.textContent = 'Admin Username';
    inputUsername.placeholder = 'e.g. admin';
  } else {
    tabStudent.classList.add('active');
    tabAdmin.classList.remove('active');
    lblUsername.textContent = 'Student Roll Number';
    inputUsername.placeholder = 'e.g. 21B81A0501';
  }
}

function togglePasswordVisibility() {
  const pwd = document.getElementById('login-password');
  pwd.type = pwd.type === 'password' ? 'text' : 'password';
}

function quickFill(username, password, role) {
  setLoginRole(role);
  document.getElementById('login-username').value = username;
  document.getElementById('login-password').value = password;
  const errorBox = document.getElementById('login-error');
  if (errorBox) errorBox.style.display = 'none';

  const submitBtn = document.getElementById('btn-login-submit');
  if (submitBtn) {
    submitBtn.classList.add('pulse-glow');
    setTimeout(() => submitBtn.classList.remove('pulse-glow'), 450);
  }
}

async function handleLogin(event) {
  event.preventDefault();
  const errorBox = document.getElementById('login-error');
  const submitBtn = document.getElementById('btn-login-submit');
  errorBox.style.display = 'none';

  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value.trim();

  if (!username || !password) {
    errorBox.textContent = 'Please enter both your User ID and Password.';
    errorBox.style.display = 'block';
    return;
  }

  const origText = submitBtn.innerHTML;
  submitBtn.disabled = true;
  submitBtn.innerHTML = 'Signing in...';

  try {
    let data;
    try {
      const res = await fetch(`${API_BASE}/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        // Static hosting (GitHub Pages / Vercel static) returns HTML 404/405 for /api/*
        data = offlineLogin(username, password);
      } else {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json.error || 'Invalid username or password.');
        }
        data = json;
      }
    } catch (err) {
      // Fall back to offline mode ONLY if backend server is unreachable
      if (err instanceof TypeError || /failed to fetch|networkerror/i.test(err.message)) {
        data = offlineLogin(username, password);
      } else {
        throw err;
      }
    }

    localStorage.setItem('token', data.token);
    localStorage.setItem('user', JSON.stringify(data.user));
    window.location.href = 'index.html';
  } catch (err) {
    errorBox.textContent = err.message || 'Login failed. Please check your credentials.';
    errorBox.style.display = 'block';
    submitBtn.disabled = false;
    submitBtn.innerHTML = origText;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const splash = document.getElementById('app-splash-screen');
  if (splash) {
    setTimeout(() => {
      splash.classList.add('splash-hide');
      setTimeout(() => {
        splash.style.display = 'none';
      }, 650);
    }, 1100);
  }

  // Clear stale session if redirected here due to expiration
  const params = new URLSearchParams(window.location.search);
  if (params.get('expired') === '1') {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }
});
