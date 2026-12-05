# Student Fee Management System

A web-based student fee portal with role-based access control for students and campus administrators.

## Features

- **Role-Based Access Control**:
  - **Student Portal**: Students log in with their Roll Number and password. They can view their total fee, paid fee, pending balance, due date, and payment history. Students cannot access administrative controls or view other students' records.
  - **Admin Portal**: Administrators have access to all system data, including total collections, outstanding dues, enrolled students directory, recording fee payments, updating student fees, and viewing defaulters.
- **App Welcome Animation & Custom Logo**:
  - Animated full-screen splash screen on initial page load featuring a 3D bouncing emblem, pulsing neon aura rings, shimmering brand title, and loading progress bar before transitioning smoothly into the login screen.
  - Distinct modern SVG emblem combining an academic graduation cap with a golden Rupee (`₹`) symbol.
- **Automated Fee Update Notifications**:
  - Whenever an admin modifies or edits any student's fee amounts, an instant notification is dispatched specifically to that student informing them of their new Total Fee, Amount Paid, and Remaining Balance.
  - Live notification bell (`🔔`) with unread badge counter in the top navbar.
- **Seamless Fee Payment Engine**:
  - Robust student fee payment modal with receipt number generator and automatic balance recalculation.
- **Bulk Student Enrollment & Auto-Generated Credentials**:
  - Admin can enroll individual students or bulk-generate cohorts (e.g. 50, 100, 200 students at a time) with a single click.
  - Generates secure student login IDs (Roll Numbers) and passwords with instant verification.
  - Automatically exports a downloadable "Credentials Slip (CSV)" for the admin to distribute to students.
  - Enrolled students can immediately log in using their assigned credentials.
- **Online Self-Payment Simulation**: Students can submit fee installments directly through their dashboard, generating printable e-receipts.
- **Official No-Dues Clearance Certificate**: Students who have 100% cleared their fees can view, verify, and print their digitally certified official "No-Dues Certificate" for examination hall tickets and semester registration.
- **Notification & Fee Alert Center**: Interactive notification bell with unread alert badges, overdue reminders, and clearance notices.
- **Automated Defaulter Notices**: Admin can broadcast fee notices to all defaulters with one click or send custom alerts to individual students.
- **CSV / Spreadsheet Export**: Admin can export the student fee directory and financial records directly into a CSV spreadsheet.
- **Department & Academic Program Filters**: Filter records by branch/course (`B.Tech CSE`, `B.Tech IT`, `B.Tech ECE`, `B.Tech AI & DS`) alongside fee status.
- **Fee Settlement Progress Bar**: Visual progress tracking showing percentage paid and detailed breakdown (Tuition vs. Other Institutional charges).
- **AI Voice & Chat Assistant**:
  - Floating bottom-right assistant accessible across all screens.
  - **Voice & Text Input**: Ask questions by typing or speaking through the microphone (`🎙️`).
  - **Voice Readout (TTS)**: Assistant speaks responses aloud with speech synthesis, with a toggleable mute button (`🔊`/`🔇`).
  - **Role-Aware Context**:
    - **For Students**: Answers queries on pending balance, amount paid, due dates, fee breakdown, triggers No-Dues Certificate generation, and can directly open the payment gateway on voice command ("Pay my fee").
    - **For Admin**: Answers queries on overall collections, defaulter counts, directory search by student roll number, automated CSV exports, and allows switching tabs hands-free.
- **Defaulters Tracking**: Live filter of students with unpaid or overdue balances.
- **Receipt Generation**: Printable payment receipts with receipt number, payment mode, and timestamp.
- **Zero External Dependencies**: Built with Python standard library and SQLite3. No `pip install` or external packages required.

---

## Getting Started

### 1. Start the Server
Run the application from the project root:
```bash
python3 app.py
```

### 2. Access the Web Portal
Open your browser and navigate to:
```
http://localhost:8080
```

Keep `python3 app.py` running while using the portal. If you serve the static files with VS Code Live Server, the frontend will still connect to the API on `http://localhost:8080`; start the Python server first.

---

## Pre-Configured Accounts

### Administrator Account
- **Username:** `admin`
- **Password:** `admin@123`
- **Privileges:** Full administrative rights (enroll students, collect fees, update records, delete profiles, view defaulters ledger).

### Sample Student Accounts
| Roll Number | Password | Name | Total Fee | Paid | Pending | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `21B81A0501` | `student123` | Aarav Sharma | ₹85,000 | ₹50,000 | ₹35,000 | Partial |
| `21B81A0502` | `student123` | Priya Patel | ₹85,000 | ₹85,000 | ₹0 | Cleared |
| `21B81A0503` | `student123` | Rohan Verma | ₹78,000 | ₹20,000 | ₹58,000 | Partial |
| `21B81A0504` | `student123` | Sneha Reddy | ₹92,000 | ₹0 | ₹92,000 | Unpaid |

---

## Project Structure

```
├── app.py            # HTTP request router and REST API endpoints
├── database.py       # SQLite database initialization, schema, and sample data
├── fees.db           # Persistent SQLite database
├── static/
│   ├── index.html    # Unified web interface (Auth, Student View, Admin View)
│   ├── css/
│   │   └── style.css # Responsive styles and printable receipt layout
│   └── js/
│       └── app.js    # Client-side state, API calls, and view rendering
└── README.md
```
