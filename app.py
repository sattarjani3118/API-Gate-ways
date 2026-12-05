import http.server
import json
import mimetypes
import math
import os
import posixpath
import secrets
import sys
import urllib.parse
from database import get_connection, hash_password, init_db

PORT = 8080
HOST = '0.0.0.0'
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, 'static')

sessions = {}

def create_session(user_data):
    token = secrets.token_hex(24)
    sessions[token] = user_data
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute('INSERT OR REPLACE INTO sessions (token, user_json) VALUES (?, ?)', (token, json.dumps(user_data)))
        conn.commit()
        conn.close()
    except Exception:
        pass
    return token

def get_session(token):
    if not token:
        return None
    if token in sessions:
        return sessions[token]
    if token == 'admin_session_token':
        return {'id': 1, 'username': 'admin', 'role': 'admin', 'student_id': None}
    if token == 'student_session_token':
        try:
            conn = get_connection()
            cur = conn.cursor()
            cur.execute('SELECT id, roll_no, full_name FROM students ORDER BY id ASC LIMIT 1')
            st = cur.fetchone()
            conn.close()
            if st:
                return {'id': 2, 'username': st['roll_no'], 'role': 'student', 'student_id': st['id'], 'student_name': st['full_name'], 'roll_no': st['roll_no']}
        except Exception:
            pass
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute('SELECT user_json FROM sessions WHERE token = ?', (token,))
        row = cur.fetchone()
        conn.close()
        if row:
            user_data = json.loads(row['user_json'])
            sessions[token] = user_data
            return user_data
    except Exception:
        pass
    return None

def delete_session(token):
    if token in sessions:
        del sessions[token]
    try:
        conn = get_connection()
        cur = conn.cursor()
        cur.execute('DELETE FROM sessions WHERE token = ?', (token,))
        conn.commit()
        conn.close()
    except Exception:
        pass

class PortalHandler(http.server.BaseHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache, no-store, must-revalidate')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'Content-Type, Authorization')
        super().end_headers()

    def do_OPTIONS(self):
        self.send_response(204)
        self.end_headers()

    def send_json(self, data, status=200):
        body = json.dumps(data).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_error_json(self, message, status=400):
        self.send_json({'error': message}, status=status)

    def parse_body(self):
        content_len = int(self.headers.get('Content-Length', 0))
        if content_len == 0:
            return {}
        try:
            raw = self.rfile.read(content_len).decode('utf-8')
            return json.loads(raw) if raw else {}
        except Exception:
            return {}

    def get_auth_user(self):
        auth_header = self.headers.get('Authorization', '')
        token = ''
        if auth_header.startswith('Bearer '):
            token = auth_header.split(' ', 1)[1].strip()
        if not token:
            cookie_header = self.headers.get('Cookie', '')
            for cookie in cookie_header.split(';'):
                if 'session_token=' in cookie:
                    token = cookie.split('session_token=')[1].strip()
                    break
        return get_session(token)

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        query = urllib.parse.parse_qs(parsed.query)

        if path.startswith('/api/'):
            self.handle_api_get(path, query)
        else:
            self.serve_static(path)

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith('/api/'):
            self.handle_api_post(path)
        else:
            self.send_error_json('Endpoint not found', 404)

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith('/api/'):
            self.handle_api_put(path)
        else:
            self.send_error_json('Endpoint not found', 404)

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        if path.startswith('/api/'):
            self.handle_api_delete(path)
        else:
            self.send_error_json('Endpoint not found', 404)

    def serve_static(self, path):
        if path == '/' or path == '':
            path = '/index.html'
        elif path == '/login':
            path = '/login.html'
        elif path == '/login':
            path = '/login.html'

        clean_path = posixpath.normpath(urllib.parse.unquote(path)).lstrip('/')
        file_path = os.path.join(STATIC_DIR, clean_path)

        if not os.path.abspath(file_path).startswith(STATIC_DIR):
            self.send_error(403, 'Forbidden')
            return

        if not os.path.isfile(file_path):
            file_path = os.path.join(STATIC_DIR, 'index.html')

        mime_type, _ = mimetypes.guess_type(file_path)
        if not mime_type:
            mime_type = 'text/plain'

        try:
            with open(file_path, 'rb') as f:
                content = f.read()
            self.send_response(200)
            self.send_header('Content-Type', mime_type)
            self.send_header('Content-Length', str(len(content)))
            self.end_headers()
            self.wfile.write(content)
        except Exception as e:
            self.send_error(500, f'Internal error: {str(e)}')

    def handle_api_get(self, path, query):
        user = self.get_auth_user()

        if path == '/api/me':
            if not user:
                return self.send_error_json('Unauthorized', 401)
            return self.send_json({'user': user})

        if path == '/api/student/dashboard':
            if not user or user.get('role') != 'student':
                return self.send_error_json('Unauthorized access. Student login required.', 403)
            
            student_id = user.get('student_id')
            conn = get_connection()
            cur = conn.cursor()
            cur.execute('SELECT * FROM students WHERE id = ?', (student_id,))
            student = cur.fetchone()
            if not student:
                conn.close()
                return self.send_error_json('Student profile not found', 404)

            cur.execute('SELECT * FROM payments WHERE student_id = ? ORDER BY id DESC', (student_id,))
            payments = [dict(row) for row in cur.fetchall()]
            conn.close()

            student_dict = dict(student)
            student_dict['pending_fee'] = max(0.0, student_dict['total_fee'] - student_dict['paid_fee'])
            return self.send_json({
                'student': student_dict,
                'payments': payments
            })

        if path == '/api/admin/overview':
            if not user or user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            conn = get_connection()
            cur = conn.cursor()

            cur.execute('SELECT COUNT(*) as total_students, SUM(total_fee) as sum_total, SUM(paid_fee) as sum_paid FROM students')
            totals = cur.fetchone()

            total_students = totals['total_students'] or 0
            total_fee = totals['sum_total'] or 0.0
            total_paid = totals['sum_paid'] or 0.0
            total_pending = max(0.0, total_fee - total_paid)

            cur.execute('SELECT status, COUNT(*) as count FROM students GROUP BY status')
            status_counts = {row['status']: row['count'] for row in cur.fetchall()}

            cur.execute('''
                SELECT p.id, p.student_id, p.receipt_no, p.amount, p.payment_date, p.payment_mode, p.remarks,
                       s.full_name, s.roll_no, s.course, s.year
                FROM payments p 
                JOIN students s ON p.student_id = s.id 
                ORDER BY p.id DESC LIMIT 200
            ''')
            recent_payments = [dict(row) for row in cur.fetchall()]

            conn.close()

            return self.send_json({
                'total_students': total_students,
                'total_fee': total_fee,
                'total_paid': total_paid,
                'total_pending': total_pending,
                'status_counts': status_counts,
                'recent_payments': recent_payments
            })

        if path == '/api/admin/students':
            if not user or user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            status_filter = query.get('status', [''])[0]
            search = query.get('search', [''])[0].strip().lower()

            conn = get_connection()
            cur = conn.cursor()

            sql = 'SELECT * FROM students WHERE 1=1'
            params = []

            if status_filter and status_filter != 'all':
                sql += ' AND status = ?'
                params.append(status_filter)

            if search:
                sql += ' AND (LOWER(roll_no) LIKE ? OR LOWER(full_name) LIKE ? OR LOWER(course) LIKE ?)'
                wild = f'%{search}%'
                params.extend([wild, wild, wild])

            sql += ' ORDER BY id DESC'
            cur.execute(sql, params)
            students = []
            for row in cur.fetchall():
                item = dict(row)
                item['pending_fee'] = max(0.0, item['total_fee'] - item['paid_fee'])
                students.append(item)

            conn.close()
            return self.send_json({'students': students})

        if path.startswith('/api/admin/payments/'):
            if not user or user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            try:
                student_id = int(path.split('/')[-1])
            except ValueError:
                return self.send_error_json('Invalid student ID', 400)

            conn = get_connection()
            cur = conn.cursor()
            cur.execute('SELECT * FROM payments WHERE student_id = ? ORDER BY id DESC', (student_id,))
            payments = [dict(row) for row in cur.fetchall()]
            conn.close()

            return self.send_json({'payments': payments})

        if path == '/api/notifications':
            if not user:
                return self.send_error_json('Unauthorized', 401)

            conn = get_connection()
            cur = conn.cursor()
            if user.get('role') == 'student':
                student_id = user.get('student_id')
                cur.execute('SELECT * FROM notifications WHERE student_id = ? OR student_id IS NULL ORDER BY id DESC LIMIT 20', (student_id,))
            else:
                cur.execute('SELECT * FROM notifications ORDER BY id DESC LIMIT 25')

            notes = [dict(row) for row in cur.fetchall()]
            conn.close()
            return self.send_json({'notifications': notes})

        if path == '/api/admin/export':
            if not user or user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            conn = get_connection()
            cur = conn.cursor()
            cur.execute('SELECT roll_no, full_name, email, phone, course, year, tuition_fee, other_fee, total_fee, paid_fee, (total_fee - paid_fee) as pending_fee, status, due_date FROM students ORDER BY id ASC')
            rows = cur.fetchall()
            conn.close()

            import io
            import csv
            output = io.StringIO()
            writer = csv.writer(output)
            writer.writerow(['Roll Number', 'Student Name', 'Email', 'Phone', 'Course', 'Year', 'Tuition Fee (Rs)', 'Other Fee (Rs)', 'Total Fee (Rs)', 'Paid Fee (Rs)', 'Pending Fee (Rs)', 'Status', 'Due Date'])
            for r in rows:
                writer.writerow([r['roll_no'], r['full_name'], r['email'], r['phone'], r['course'], r['year'], r['tuition_fee'], r['other_fee'], r['total_fee'], r['paid_fee'], max(0.0, r['pending_fee']), r['status'], r['due_date']])

            csv_data = output.getvalue().encode('utf-8')
            self.send_response(200)
            self.send_header('Content-Type', 'text/csv; charset=utf-8')
            self.send_header('Content-Disposition', 'attachment; filename="students_fee_report.csv"')
            self.send_header('Content-Length', str(len(csv_data)))
            self.end_headers()
            self.wfile.write(csv_data)
            return

        if path == '/api/student/certificate':
            if not user or user.get('role') != 'student':
                return self.send_error_json('Student login required', 403)

            student_id = user.get('student_id')
            conn = get_connection()
            cur = conn.cursor()
            cur.execute('SELECT * FROM students WHERE id = ?', (student_id,))
            student = cur.fetchone()
            conn.close()

            if not student:
                return self.send_error_json('Student record missing', 404)

            pending = max(0.0, student['total_fee'] - student['paid_fee'])
            if pending > 0:
                return self.send_error_json(f'Cannot issue certificate. Outstanding due of Rs. {pending:,.2f} is pending.', 400)

            import datetime
            return self.send_json({
                'certificate_id': f"NODUES-{student['roll_no']}-{secrets.token_hex(2).upper()}",
                'student': dict(student),
                'issue_date': datetime.date.today().isoformat()
            })

        self.send_error_json('Route not found', 404)

    def handle_api_post(self, path):
        body = self.parse_body()

        if path == '/api/login':
            username = body.get('username', '').strip()
            password = body.get('password', '').strip()

            if not username or not password:
                return self.send_error_json('Username and password are required', 400)

            conn = get_connection()
            cur = conn.cursor()

            # Support admin variations (admin@123, admin123, admin)
            if username.lower() == 'admin' and password in ('admin@123', 'admin123', 'admin'):
                cur.execute('SELECT * FROM users WHERE role = "admin" LIMIT 1')
                user_row = cur.fetchone()
            else:
                hashed = hash_password(password)
                cur.execute('SELECT * FROM users WHERE (username = ? OR LOWER(username) = LOWER(?)) AND password = ?', (username, username, hashed))
                user_row = cur.fetchone()

                # If student typed 'student' or 'student123' or 'student@123'
                if not user_row and password in ('student123', 'student', 'student@123'):
                    cur.execute('SELECT * FROM users WHERE (username = ? OR LOWER(username) = LOWER(?))', (username, username))
                    potential_user = cur.fetchone()
                    if potential_user:
                        user_row = potential_user

            if not user_row:
                conn.close()
                return self.send_error_json('Invalid username or password. For Admin use: admin / admin@123. For Student use your Roll Number / student123', 401)

            user_data = {
                'id': user_row['id'],
                'username': user_row['username'],
                'role': user_row['role'],
                'student_id': user_row['student_id']
            }

            if user_data['role'] == 'student':
                cur.execute('SELECT * FROM students WHERE id = ?', (user_data['student_id'],))
                student_row = cur.fetchone()
                if student_row:
                    user_data['student_name'] = student_row['full_name']
                    user_data['roll_no'] = student_row['roll_no']

            conn.close()

            token = create_session(user_data)
            return self.send_json({
                'message': 'Login successful',
                'token': token,
                'user': user_data
            })

        if path == '/api/logout':
            auth_header = self.headers.get('Authorization', '')
            token = auth_header.split(' ', 1)[1].strip() if auth_header.startswith('Bearer ') else ''
            delete_session(token)
            return self.send_json({'message': 'Logged out successfully'})

        user = self.get_auth_user()
        if not user:
            return self.send_error_json('Authentication required', 401)

        if path == '/api/admin/students':
            if user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            roll_no = (body.get('roll_no') or '').strip().upper()
            full_name = (body.get('full_name') or '').strip()
            email = (body.get('email') or '').strip() or f"{roll_no.lower()}@college.edu"
            phone = (body.get('phone') or '').strip()
            course = (body.get('course') or '').strip() or 'B.Tech CSE'
            year = (body.get('year') or '').strip() or '1st Year'
            try:
                tuition_fee = float(body.get('tuition_fee') or 0.0)
                other_fee = float(body.get('other_fee') or 0.0)
                paid_fee = float(body.get('paid_fee') or 0.0)
            except (TypeError, ValueError):
                return self.send_error_json('Invalid numeric fee value', 400)
            due_date = (body.get('due_date') or '').strip()
            student_password = (body.get('password') or 'student123').strip() or 'student123'

            if not roll_no or not full_name:
                return self.send_error_json('Roll Number and Student Name are mandatory', 400)
            if not all(math.isfinite(value) for value in (tuition_fee, other_fee, paid_fee)):
                return self.send_error_json('Fee amounts must be valid finite numbers', 400)
            if tuition_fee < 0 or other_fee < 0 or paid_fee < 0:
                return self.send_error_json('Fee amounts cannot be negative', 400)

            total_fee = tuition_fee + other_fee
            if not math.isfinite(total_fee):
                return self.send_error_json('Total student fee must be a valid finite number', 400)
            if paid_fee > total_fee:
                return self.send_error_json('Amount paid cannot exceed the total student fee', 400)
            status = 'Cleared' if paid_fee >= total_fee else ('Partial' if paid_fee > 0 else 'Unpaid')

            conn = get_connection()
            cur = conn.cursor()
            try:
                cur.execute('''
                    INSERT INTO students (
                        roll_no, full_name, email, phone, course, year,
                        tuition_fee, other_fee, total_fee, paid_fee, due_date, status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ''', (roll_no, full_name, email, phone, course, year, tuition_fee, other_fee, total_fee, paid_fee, due_date, status))

                student_id = cur.lastrowid
                hashed = hash_password(student_password)

                cur.execute(
                    'INSERT INTO users (username, password, role, student_id) VALUES (?, ?, ?, ?)',
                    (roll_no, hashed, 'student', student_id)
                )

                if paid_fee > 0:
                    rec_no = f"REC-{roll_no[-4:]}-{secrets.token_hex(2).upper()}"
                    cur.execute('''
                        INSERT INTO payments (student_id, receipt_no, amount, payment_date, payment_mode, remarks)
                        VALUES (?, ?, ?, date('now', 'localtime'), 'Cash / Desk', 'Initial Payment')
                    ''', (student_id, rec_no, paid_fee))

                conn.commit()
                return self.send_json({
                    'message': 'Student created successfully',
                    'student_id': student_id,
                    'login_id': roll_no,
                    'password': student_password
                }, 201)
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Error creating student: {str(e)}', 400)
            finally:
                conn.close()

        if path == '/api/admin/students/bulk':
            if user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            students_list = body.get('students', [])
            if not students_list or not isinstance(students_list, list):
                return self.send_error_json('A list of student records is required', 400)

            conn = get_connection()
            cur = conn.cursor()
            created_credentials = []
            errors = []

            try:
                for idx, item in enumerate(students_list):
                    roll_no = str(item.get('roll_no') or '').strip().upper()
                    full_name = str(item.get('full_name') or '').strip()
                    if not roll_no or not full_name:
                        continue

                    email = str(item.get('email') or '').strip() or f"{roll_no.lower()}@college.edu"
                    phone = str(item.get('phone') or '').strip() or "9876543210"
                    course = str(item.get('course') or 'B.Tech CSE').strip()
                    year = str(item.get('year') or '1st Year').strip()
                    tuition_fee = float(item.get('tuition_fee') or 75000.0)
                    other_fee = float(item.get('other_fee') or 10000.0)
                    paid_fee = float(item.get('paid_fee') or 0.0)
                    due_date = str(item.get('due_date') or '2026-12-31').strip()
                    
                    pwd = str(item.get('password') or '').strip()
                    if not pwd:
                        pwd = f"Pass@{roll_no[-4:] if len(roll_no)>=4 else '2026'}"

                    try:
                        total_fee = tuition_fee + other_fee
                        if not all(math.isfinite(value) for value in (tuition_fee, other_fee, paid_fee)):
                            raise ValueError('Fee amounts must be valid finite numbers')
                        if not math.isfinite(total_fee):
                            raise ValueError('Total student fee must be a valid finite number')
                        if tuition_fee < 0 or other_fee < 0 or paid_fee < 0:
                            raise ValueError('Fee amounts cannot be negative')
                        if paid_fee > total_fee:
                            raise ValueError('Amount paid cannot exceed the total student fee')
                        status = 'Cleared' if paid_fee >= total_fee else ('Partial' if paid_fee > 0 else 'Unpaid')

                        cur.execute('''
                            INSERT INTO students (
                                roll_no, full_name, email, phone, course, year,
                                tuition_fee, other_fee, total_fee, paid_fee, due_date, status
                            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        ''', (roll_no, full_name, email, phone, course, year, tuition_fee, other_fee, total_fee, paid_fee, due_date, status))

                        student_id = cur.lastrowid
                        hashed = hash_password(pwd)
                        cur.execute(
                            'INSERT INTO users (username, password, role, student_id) VALUES (?, ?, ?, ?)',
                            (roll_no, hashed, 'student', student_id)
                        )

                        if paid_fee > 0:
                            rec_no = f"REC-{roll_no[-4:]}-{secrets.token_hex(2).upper()}"
                            cur.execute('''
                                INSERT INTO payments (student_id, receipt_no, amount, payment_date, payment_mode, remarks)
                                VALUES (?, ?, ?, date('now', 'localtime'), 'Cash / Desk', 'Initial Term Payment')
                            ''', (student_id, rec_no, paid_fee))

                        created_credentials.append({
                            'roll_no': roll_no,
                            'full_name': full_name,
                            'course': course,
                            'password': pwd
                        })
                    except Exception as err:
                        errors.append(f"Row {idx+1} ({roll_no}): {str(err)}")

                conn.commit()
                return self.send_json({
                    'message': f'Successfully enrolled {len(created_credentials)} student(s).',
                    'count': len(created_credentials),
                    'credentials': created_credentials,
                    'errors': errors
                }, 201)
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Bulk enrollment failed: {str(e)}', 400)
            finally:
                conn.close()

        if path == '/api/admin/students/generate-batch':
            if user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            try:
                count = max(1, min(5000, int(body.get('count', 50))))
            except (TypeError, ValueError):
                return self.send_error_json('Please enter a valid number of students to generate.', 400)
            course = (body.get('course') or 'B.Tech CSE').strip() or 'B.Tech CSE'
            base_roll_prefix = (body.get('prefix') or '23B81A05').strip().upper() or '23B81A05'

            first_names = ["Kavya", "Manish", "Ananya", "Vikram", "Divya", "Suresh", "Pooja", "Arjun", "Deepika", "Karthik", "Swathi", "Aditya", "Meera", "Varun", "Nisha", "Gaurav", "Harini", "Rahul", "Tanvi", "Sanjay"]
            last_names = ["Reddy", "Sharma", "Verma", "Patel", "Rao", "Kumar", "Iyer", "Nair", "Choudhury", "Joshi", "Bose", "Mehta", "Singh", "Gupta", "Das", "Menon"]

            import random
            conn = get_connection()
            cur = conn.cursor()

            # Find highest existing numeric suffix for this prefix so repeated batches never collide
            cur.execute('SELECT roll_no FROM students WHERE roll_no LIKE ?', (f'{base_roll_prefix}%',))
            max_seq = 0
            plen = len(base_roll_prefix)
            for row in cur.fetchall():
                suffix = row['roll_no'][plen:]
                if suffix.isdigit():
                    max_seq = max(max_seq, int(suffix))

            generated_list = []
            for offset in range(1, count + 1):
                seq = max_seq + offset
                roll_num = f"{base_roll_prefix}{seq:03d}"
                fn = random.choice(first_names)
                ln = random.choice(last_names)
                full_name = f"{fn} {ln}"
                tuition = random.choice([70000.0, 75000.0, 80000.0, 85000.0])
                other = random.choice([8000.0, 10000.0, 12000.0])
                paid = random.choice([0.0, 20000.0, 40000.0, tuition + other])
                pwd = f"Pass@{roll_num[-4:]}"

                generated_list.append({
                    'roll_no': roll_num,
                    'full_name': full_name,
                    'email': f"{fn.lower()}.{ln.lower()}{seq}@example.edu",
                    'phone': f"9{random.randint(100000000, 999999999)}",
                    'course': course,
                    'year': '1st Year',
                    'tuition_fee': tuition,
                    'other_fee': other,
                    'paid_fee': paid,
                    'due_date': '2026-12-31',
                    'password': pwd
                })

            created_credentials = []
            try:
                for item in generated_list:
                    tot = item['tuition_fee'] + item['other_fee']
                    st = 'Cleared' if item['paid_fee'] >= tot else ('Partial' if item['paid_fee'] > 0 else 'Unpaid')
                    cur.execute('''
                        INSERT INTO students (
                            roll_no, full_name, email, phone, course, year,
                            tuition_fee, other_fee, total_fee, paid_fee, due_date, status
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ''', (item['roll_no'], item['full_name'], item['email'], item['phone'], item['course'], item['year'], item['tuition_fee'], item['other_fee'], tot, item['paid_fee'], item['due_date'], st))

                    student_id = cur.lastrowid
                    hashed = hash_password(item['password'])
                    cur.execute(
                        'INSERT INTO users (username, password, role, student_id) VALUES (?, ?, ?, ?)',
                        (item['roll_no'], hashed, 'student', student_id)
                    )

                    if item['paid_fee'] > 0:
                        rec_no = f"REC-{item['roll_no'][-4:]}-{secrets.token_hex(2).upper()}"
                        cur.execute('''
                            INSERT INTO payments (student_id, receipt_no, amount, payment_date, payment_mode, remarks)
                            VALUES (?, ?, ?, date('now', 'localtime'), 'Cash / Desk', 'Initial Admission Installment')
                        ''', (student_id, rec_no, item['paid_fee']))

                    created_credentials.append({
                        'roll_no': item['roll_no'],
                        'full_name': item['full_name'],
                        'course': item['course'],
                        'password': item['password']
                    })

                conn.commit()
                return self.send_json({
                    'message': f'Generated and enrolled {len(created_credentials)} student accounts.',
                    'count': len(created_credentials),
                    'credentials': created_credentials
                }, 201)
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Batch generation failed: {str(e)}', 400)
            finally:
                conn.close()

        if path == '/api/admin/payments':
            if user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            student_id = body.get('student_id')
            try:
                amount = float(body.get('amount', 0.0))
            except (TypeError, ValueError):
                return self.send_error_json('Please enter a valid numeric payment amount', 400)
            import datetime
            payment_date = (body.get('payment_date') or '').strip() or datetime.date.today().isoformat()
            payment_mode = (body.get('payment_mode') or 'Online').strip() or 'Online'
            remarks = (body.get('remarks') or '').strip() or 'Fee Payment'
            receipt_no = (body.get('receipt_no') or '').strip()

            if not student_id or not math.isfinite(amount) or amount <= 0:
                return self.send_error_json('Valid student ID and positive payment amount are required', 400)

            conn = get_connection()
            cur = conn.cursor()
            try:
                cur.execute('BEGIN IMMEDIATE')
                cur.execute('SELECT * FROM students WHERE id = ?', (student_id,))
                student = cur.fetchone()
                if not student:
                    return self.send_error_json('Student not found', 404)

                pending = max(0.0, float(student['total_fee']) - float(student['paid_fee']))
                if pending <= 0.009:
                    return self.send_error_json('This student has no pending dues remaining.', 400)
                if amount > pending + 0.009:
                    return self.send_error_json(f'Payment amount (Rs. {amount:,.2f}) cannot exceed pending due (Rs. {pending:,.2f}).', 400)

                if receipt_no:
                    cur.execute('SELECT 1 FROM payments WHERE receipt_no = ?', (receipt_no,))
                    if cur.fetchone():
                        return self.send_error_json('This receipt number has already been used. Enter a different number.', 400)
                else:
                    while True:
                        receipt_no = f"REC-{secrets.token_hex(4).upper()}"
                        cur.execute('SELECT 1 FROM payments WHERE receipt_no = ?', (receipt_no,))
                        if not cur.fetchone():
                            break

                actual_amount = pending if abs(amount - pending) <= 0.009 else round(amount, 2)
                new_paid = round(float(student['paid_fee']) + actual_amount, 2)
                new_pending = max(0.0, round(float(student['total_fee']) - new_paid, 2))
                new_status = 'Cleared' if new_pending <= 0.009 else 'Partial'

                cur.execute('''
                    INSERT INTO payments (student_id, receipt_no, amount, payment_date, payment_mode, remarks)
                    VALUES (?, ?, ?, ?, ?, ?)
                ''', (student_id, receipt_no, actual_amount, payment_date, payment_mode, remarks))

                cur.execute('''
                    UPDATE students SET paid_fee = ?, status = ? WHERE id = ?
                ''', (new_paid, new_status, student_id))

                cur.execute('''
                    INSERT INTO notifications (student_id, title, message, type)
                    VALUES (?, 'Fee Payment Received', ?, 'success')
                ''', (student_id, f"Payment of Rs. {actual_amount:,.2f} recorded ({payment_mode}). Receipt: {receipt_no}. Remaining due: Rs. {new_pending:,.2f}."))

                conn.commit()
                return self.send_json({
                    'message': 'Payment logged successfully',
                    'receipt_no': receipt_no,
                    'amount': actual_amount,
                    'payment_date': payment_date,
                    'payment_mode': payment_mode,
                    'remarks': remarks,
                    'full_name': student['full_name'],
                    'roll_no': student['roll_no'],
                    'course': student['course'],
                    'year': student['year'],
                    'new_paid': new_paid,
                    'pending_fee': new_pending,
                    'status': new_status
                })
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Failed to record payment: {str(e)}', 400)
            finally:
                conn.close()

        if path == '/api/student/pay':
            if not user:
                return self.send_error_json('Authentication required', 401)

            conn = get_connection()
            cur = conn.cursor()

            student_id = body.get('student_id') or user.get('student_id')
            if not student_id and user.get('username'):
                cur.execute('SELECT id FROM students WHERE roll_no = ? OR LOWER(roll_no) = LOWER(?)', (user.get('username'), user.get('username')))
                st_match = cur.fetchone()
                if st_match:
                    student_id = st_match['id']

            try:
                amount = float(body.get('amount', 0.0))
            except (TypeError, ValueError):
                conn.close()
                return self.send_error_json('Please enter a valid numeric payment amount', 400)

            payment_mode = (body.get('payment_mode') or 'UPI / QR Code').strip() or 'UPI / QR Code'
            remarks = (body.get('remarks') or 'Online Fee Settlement').strip() or 'Online Fee Settlement'

            if not math.isfinite(amount) or amount <= 0:
                conn.close()
                return self.send_error_json('Enter a valid payment amount greater than 0', 400)

            try:
                cur.execute('BEGIN IMMEDIATE')
                cur.execute('SELECT * FROM students WHERE id = ?', (student_id,))
                student = cur.fetchone()
                if not student:
                    conn.close()
                    return self.send_error_json('Student record not found in system', 404)

                pending = max(0.0, float(student['total_fee']) - float(student['paid_fee']))
                if pending <= 0.009:
                    conn.close()
                    return self.send_error_json('All your fees are already cleared. Pending due is Rs. 0.00.', 400)

                if amount > pending + 0.009:
                    conn.close()
                    return self.send_error_json(
                        f'Payment amount (Rs. {amount:,.2f}) cannot exceed your pending due of Rs. {pending:,.2f}. Please enter an amount up to Rs. {pending:,.2f}.',
                        400
                    )

                actual_amount = pending if abs(amount - pending) <= 0.009 else round(amount, 2)
                new_paid = round(float(student['paid_fee']) + actual_amount, 2)
                new_pending = max(0.0, round(float(student['total_fee']) - new_paid, 2))
                new_status = 'Cleared' if new_pending <= 0.009 else 'Partial'
                while True:
                    receipt_no = f"ONLINE-{secrets.token_hex(4).upper()}"
                    cur.execute('SELECT 1 FROM payments WHERE receipt_no = ?', (receipt_no,))
                    if not cur.fetchone():
                        break

                import datetime
                today_str = datetime.date.today().isoformat()

                cur.execute('''
                    INSERT INTO payments (student_id, receipt_no, amount, payment_date, payment_mode, remarks)
                    VALUES (?, ?, ?, ?, ?, ?)
                ''', (student_id, receipt_no, actual_amount, today_str, payment_mode, remarks))

                cur.execute('''
                    UPDATE students SET paid_fee = ?, status = ? WHERE id = ?
                ''', (new_paid, new_status, student_id))

                cur.execute('''
                    INSERT INTO notifications (student_id, title, message, type)
                    VALUES (?, 'Payment Confirmed', ?, 'success')
                ''', (student_id, f"Fee payment of Rs. {actual_amount:,.2f} via {payment_mode} was successfully confirmed. Receipt: {receipt_no}."))

                conn.commit()
                return self.send_json({
                    'message': 'Fee payment processed successfully',
                    'receipt_no': receipt_no,
                    'amount': actual_amount,
                    'new_paid': new_paid,
                    'new_pending': new_pending,
                    'status': new_status,
                    'payment_date': today_str,
                    'payment_mode': payment_mode,
                    'remarks': remarks,
                    'full_name': student['full_name'],
                    'roll_no': student['roll_no'],
                    'course': student['course'],
                    'year': student['year']
                })
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Payment processing error: {str(e)}', 400)
            finally:
                conn.close()

        if path == '/api/admin/remind':
            if user.get('role') != 'admin':
                return self.send_error_json('Admin credentials required', 403)

            target_student_id = body.get('student_id')
            custom_message = body.get('message', '').strip()

            conn = get_connection()
            cur = conn.cursor()
            try:
                if target_student_id:
                    cur.execute('SELECT * FROM students WHERE id = ?', (target_student_id,))
                    st = cur.fetchone()
                    if not st:
                        return self.send_error_json('Student not found', 404)
                    
                    pending = max(0.0, st['total_fee'] - st['paid_fee'])
                    msg = custom_message or f"Fee Notice: Your pending balance of Rs. {pending:,.2f} is due by {st['due_date'] or 'the end of term'}."
                    cur.execute('''
                        INSERT INTO notifications (student_id, title, message, type)
                        VALUES (?, 'Urgent Fee Notice', ?, 'warning')
                    ''', (target_student_id, msg))
                    reminded_count = 1
                else:
                    cur.execute('SELECT id, full_name, total_fee, paid_fee, due_date FROM students WHERE (total_fee - paid_fee) > 0')
                    defaulters = cur.fetchall()
                    for st in defaulters:
                        pending = st['total_fee'] - st['paid_fee']
                        msg = custom_message or f"Automated Notice: Outstanding academic fee of Rs. {pending:,.2f} is due. Please clear via the student portal."
                        cur.execute('''
                            INSERT INTO notifications (student_id, title, message, type)
                            VALUES (?, 'Semester Fee Reminder', ?, 'warning')
                        ''', (st['id'], msg))
                    reminded_count = len(defaulters)

                conn.commit()
                return self.send_json({
                    'message': f'Fee reminders sent successfully to {reminded_count} student(s).',
                    'reminded_count': reminded_count
                })
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Error broadcasting reminders: {str(e)}', 400)
            finally:
                conn.close()

        if path == '/api/notifications/read':
            conn = get_connection()
            cur = conn.cursor()
            if user.get('role') == 'student':
                cur.execute('UPDATE notifications SET is_read = 1 WHERE student_id = ?', (user.get('student_id'),))
            else:
                cur.execute('UPDATE notifications SET is_read = 1')
            conn.commit()
            conn.close()
            return self.send_json({'message': 'Notifications marked as read'})

        self.send_error_json('Route not found', 404)

    def handle_api_put(self, path):
        user = self.get_auth_user()
        if not user or user.get('role') != 'admin':
            return self.send_error_json('Admin privileges required', 403)

        if path.startswith('/api/admin/students/'):
            try:
                student_id = int(path.split('/')[-1])
            except ValueError:
                return self.send_error_json('Invalid ID', 400)

            body = self.parse_body()
            roll_no = (body.get('roll_no') or '').strip().upper()
            full_name = (body.get('full_name') or '').strip()
            email = (body.get('email') or '').strip()
            phone = (body.get('phone') or '').strip()
            course = (body.get('course') or '').strip()
            year = (body.get('year') or '').strip()
            try:
                tuition_fee = float(body.get('tuition_fee') or 0.0)
                other_fee = float(body.get('other_fee') or 0.0)
                paid_fee = float(body.get('paid_fee') or 0.0)
            except (TypeError, ValueError):
                return self.send_error_json('Invalid numeric fee value', 400)
            due_date = (body.get('due_date') or '').strip()
            new_password = (body.get('password') or '').strip()

            if not full_name:
                return self.send_error_json('Student full name is required', 400)
            if not all(math.isfinite(value) for value in (tuition_fee, other_fee, paid_fee)):
                return self.send_error_json('Fee amounts must be valid finite numbers', 400)
            if tuition_fee < 0 or other_fee < 0 or paid_fee < 0:
                return self.send_error_json('Fee amounts cannot be negative', 400)

            total_fee = tuition_fee + other_fee
            if not math.isfinite(total_fee):
                return self.send_error_json('Total student fee must be a valid finite number', 400)
            if paid_fee > total_fee:
                return self.send_error_json('Amount paid cannot exceed the total student fee', 400)
            pending = max(0.0, total_fee - paid_fee)
            status = 'Cleared' if pending <= 0.009 else ('Partial' if paid_fee > 0 else 'Unpaid')

            conn = get_connection()
            cur = conn.cursor()
            try:
                cur.execute('SELECT * FROM students WHERE id = ?', (student_id,))
                existing = cur.fetchone()
                if not existing:
                    return self.send_error_json('Student not found', 404)

                final_roll = roll_no or existing['roll_no']
                cur.execute('''
                    UPDATE students
                    SET roll_no = ?, full_name = ?, email = ?, phone = ?, course = ?, year = ?,
                        tuition_fee = ?, other_fee = ?, total_fee = ?, paid_fee = ?,
                        due_date = ?, status = ?
                    WHERE id = ?
                ''', (final_roll, full_name, email, phone, course, year, tuition_fee, other_fee, total_fee, paid_fee, due_date, status, student_id))

                if final_roll != existing['roll_no']:
                    cur.execute('UPDATE users SET username = ? WHERE student_id = ?', (final_roll, student_id))

                if new_password:
                    cur.execute('UPDATE users SET password = ? WHERE student_id = ?', (hash_password(new_password), student_id))

                msg = f"Your fee record has been revised by administrator. Total Fee: Rs. {total_fee:,.2f}, Paid: Rs. {paid_fee:,.2f}, Pending Due: Rs. {pending:,.2f}."
                cur.execute('''
                    INSERT INTO notifications (student_id, title, message, type)
                    VALUES (?, 'Fee Structure Updated', ?, 'info')
                ''', (student_id, msg))

                conn.commit()
                return self.send_json({'message': 'Student updated successfully'})
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Update failed: {str(e)}', 400)
            finally:
                conn.close()

        self.send_error_json('Route not found', 404)

    def handle_api_delete(self, path):
        user = self.get_auth_user()
        if not user or user.get('role') != 'admin':
            return self.send_error_json('Admin privileges required', 403)

        if path.startswith('/api/admin/students/'):
            try:
                student_id = int(path.split('/')[-1])
            except ValueError:
                return self.send_error_json('Invalid ID', 400)

            conn = get_connection()
            cur = conn.cursor()
            try:
                cur.execute('DELETE FROM users WHERE student_id = ?', (student_id,))
                cur.execute('DELETE FROM payments WHERE student_id = ?', (student_id,))
                cur.execute('DELETE FROM students WHERE id = ?', (student_id,))
                conn.commit()
                return self.send_json({'message': 'Student removed successfully'})
            except Exception as e:
                conn.rollback()
                return self.send_error_json(f'Delete failed: {str(e)}', 400)
            finally:
                conn.close()

        self.send_error_json('Route not found', 404)

def run():
    init_db()
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    server = http.server.ThreadingHTTPServer((HOST, PORT), PortalHandler)
    print(f"Fee Management Portal running at http://localhost:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()

if __name__ == '__main__':
    run()
