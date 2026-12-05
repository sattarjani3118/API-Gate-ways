import sqlite3
import hashlib
import os

DB_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fees.db')

def get_connection():
    conn = sqlite3.connect(DB_FILE)
    conn.row_factory = sqlite3.Row
    return conn

def hash_password(password):
    return hashlib.sha256(password.encode('utf-8')).hexdigest()

def init_db():
    conn = get_connection()
    cur = conn.cursor()

    cur.execute('''
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin', 'student')),
            student_id INTEGER,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')

    cur.execute('''
        CREATE TABLE IF NOT EXISTS students (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            roll_no TEXT UNIQUE NOT NULL,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL,
            phone TEXT NOT NULL,
            course TEXT NOT NULL,
            year TEXT NOT NULL,
            tuition_fee REAL NOT NULL DEFAULT 0,
            other_fee REAL NOT NULL DEFAULT 0,
            total_fee REAL NOT NULL DEFAULT 0,
            paid_fee REAL NOT NULL DEFAULT 0,
            due_date TEXT,
            status TEXT NOT NULL DEFAULT 'Pending'
        )
    ''')

    cur.execute('''
        CREATE TABLE IF NOT EXISTS payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            receipt_no TEXT UNIQUE NOT NULL,
            amount REAL NOT NULL,
            payment_date TEXT NOT NULL,
            payment_mode TEXT NOT NULL,
            remarks TEXT,
            FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
        )
    ''')

    cur.execute('''
        CREATE TABLE IF NOT EXISTS notifications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            type TEXT NOT NULL DEFAULT 'info',
            is_read INTEGER NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
        )
    ''')

    cur.execute('''
        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_json TEXT NOT NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        )
    ''')

    cur.execute('SELECT COUNT(*) as count FROM users')
    if cur.fetchone()['count'] == 0:
        seed_sample_data(conn)

    conn.commit()
    conn.close()

def seed_sample_data(conn):
    cur = conn.cursor()

    admin_pass = hash_password('admin@123')
    cur.execute(
        'INSERT INTO users (username, password, role) VALUES (?, ?, ?)',
        ('admin', admin_pass, 'admin')
    )

    sample_students = [
        (
            '21B81A0501', 'Aarav Sharma', 'aarav.sharma@example.edu', '9876543210',
            'B.Tech CSE', '3rd Year', 75000.0, 10000.0, 85000.0, 50000.0, '2026-12-15'
        ),
        (
            '21B81A0502', 'Priya Patel', 'priya.patel@example.edu', '9812345678',
            'B.Tech IT', '3rd Year', 75000.0, 10000.0, 85000.0, 85000.0, '2026-12-15'
        ),
        (
            '21B81A0503', 'Rohan Verma', 'rohan.verma@example.edu', '9723456789',
            'B.Tech ECE', '2nd Year', 70000.0, 8000.0, 78000.0, 20000.0, '2026-11-30'
        ),
        (
            '21B81A0504', 'Sneha Reddy', 'sneha.reddy@example.edu', '9934567890',
            'B.Tech AI & DS', '1st Year', 80000.0, 12000.0, 92000.0, 0.0, '2026-11-25'
        )
    ]

    for item in sample_students:
        total = item[8]
        paid = item[9]
        if paid >= total:
            status = 'Cleared'
        elif paid > 0:
            status = 'Partial'
        else:
            status = 'Unpaid'

        cur.execute('''
            INSERT INTO students (
                roll_no, full_name, email, phone, course, year,
                tuition_fee, other_fee, total_fee, paid_fee, due_date, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ''', (*item[:10], item[10], status))

        student_id = cur.lastrowid

        student_pass = hash_password('student123')
        cur.execute(
            'INSERT INTO users (username, password, role, student_id) VALUES (?, ?, ?, ?)',
            (item[0], student_pass, 'student', student_id)
        )

        if paid > 0:
            cur.execute('''
                INSERT INTO payments (
                    student_id, receipt_no, amount, payment_date, payment_mode, remarks
                ) VALUES (?, ?, ?, ?, ?, ?)
            ''', (
                student_id,
                f"REC-{item[0][-4:]}-01",
                paid,
                '2026-09-10',
                'UPI / Net Banking',
                'Term 1 Installment'
            ))

        # Sample notification for each student
        if status == 'Cleared':
            cur.execute('''
                INSERT INTO notifications (student_id, title, message, type)
                VALUES (?, 'Fee Clearance Complete', 'Congratulations! Your academic fees are fully cleared. You can download your official No Dues Certificate.', 'success')
            ''', (student_id,))
        else:
            pending = total - paid
            cur.execute('''
                INSERT INTO notifications (student_id, title, message, type)
                VALUES (?, 'Pending Fee Reminder', 'Dear student, your pending fee balance is Rs. ' || ? || '. Please clear the amount by ' || ? || ' to avoid late fines.', 'warning')
            ''', (student_id, f"{pending:,.2f}", item[10]))

if __name__ == '__main__':
    init_db()
    print("Database ready.")
