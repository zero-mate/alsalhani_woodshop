import io
import json
import os
import re
import shutil
import sqlite3
import sys
import threading
import urllib.request
import webbrowser
import zipfile
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

if getattr(sys, 'frozen', False):
    APP_DIR = os.path.dirname(sys.executable)
    BUNDLE_DIR = getattr(sys, '_MEIPASS', APP_DIR)
else:
    APP_DIR = os.path.dirname(os.path.abspath(__file__))
    BUNDLE_DIR = APP_DIR

EXTERNAL_UI_DIR = os.path.join(APP_DIR, 'ui')
UI_DIR = EXTERNAL_UI_DIR if os.path.isdir(EXTERNAL_UI_DIR) else os.path.join(BUNDLE_DIR, 'ui')
DB_PATH = os.path.join(APP_DIR, 'woodshop.db')
BACKUP_DIR = os.path.join(APP_DIR, 'backups')
VERSION_FILE = os.path.join(APP_DIR, 'version.txt')

NAME_RE = re.compile(r'^[\u0600-\u06FFa-zA-Z\s]+$')
PHONE_RE = re.compile(r'^[0-9+\-\s]{7,20}$')
DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')


def validate_name(val, field_label='الاسم'):
    s = str(val or '').strip()
    if not s:
        raise ValueError(f'{field_label} مطلوب')
    if not NAME_RE.match(s):
        raise ValueError(f'{field_label} يجب أن يحتوي على أحرف ومسافات فقط بدون أرقام أو رموز')
    return s


def validate_phone(val):
    s = str(val or '').strip()
    if s and not PHONE_RE.match(s):
        raise ValueError('رقم الهاتف يجب أن يحتوي على أرقام فقط (7 إلى 20 خانة)')
    return s


def validate_date(val):
    s = str(val or '').strip()
    if not DATE_RE.match(s):
        raise ValueError('صيغة التاريخ غير صحيحة (المطلوب YYYY-MM-DD)')
    try:
        datetime.strptime(s, '%Y-%m-%d')
    except ValueError:
        raise ValueError('التاريخ المدخل غير صالح')
    return s


def validate_positive(val, field_label='القيمة'):
    try:
        n = float(val)
    except (TypeError, ValueError):
        raise ValueError(f'{field_label} يجب أن يكون رقماً صحيحاً')
    if n <= 0:
        raise ValueError(f'{field_label} يجب أن يكون أكبر من صفر')
    return n


def validate_non_negative(val, field_label='القيمة'):
    try:
        n = float(val or 0)
    except (TypeError, ValueError):
        raise ValueError(f'{field_label} يجب أن يكون رقماً صحيحاً')
    if n < 0:
        raise ValueError(f'{field_label} لا يمكن أن يكون سالباً')
    return n


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute('PRAGMA foreign_keys = ON')
    return conn


def get_current_rate(cur):
    row = cur.execute("SELECT setting_value FROM settings WHERE setting_key='exchange_rate'").fetchone()
    try:
        r = float(row['setting_value']) if row else 15000.0
        return r if r > 0 else 15000.0
    except (TypeError, ValueError):
        return 15000.0


def to_usd(amount, currency, rate):
    if currency == 'SYP':
        return round(float(amount) / float(rate), 2)
    return round(float(amount), 2)


def init_db():
    os.makedirs(BACKUP_DIR, exist_ok=True)
    conn = get_db()
    cur = conn.cursor()
    cur.executescript("""
        CREATE TABLE IF NOT EXISTS settings (
            setting_key TEXT PRIMARY KEY,
            setting_value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS customers (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            phone TEXT DEFAULT '',
            address TEXT DEFAULT '',
            agreed_total REAL NOT NULL DEFAULT 0,
            discount_enabled INTEGER NOT NULL DEFAULT 0,
            discount_percent REAL NOT NULL DEFAULT 0,
            notes TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS orders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            wood_type TEXT DEFAULT '',
            dimensions TEXT DEFAULT '',
            quantity REAL NOT NULL DEFAULT 1,
            unit_price REAL NOT NULL DEFAULT 0,
            total_amount REAL NOT NULL DEFAULT 0,
            currency TEXT NOT NULL DEFAULT 'USD',
            usd_amount REAL NOT NULL DEFAULT 0,
            exchange_rate_used REAL NOT NULL DEFAULT 15000,
            order_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            notes TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS payments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            customer_id INTEGER NOT NULL,
            amount REAL NOT NULL,
            currency TEXT NOT NULL DEFAULT 'USD',
            usd_amount REAL NOT NULL DEFAULT 0,
            exchange_rate_used REAL NOT NULL DEFAULT 15000,
            payment_date TEXT NOT NULL,
            notes TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS transactions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL,
            category TEXT NOT NULL,
            description TEXT DEFAULT '',
            amount REAL NOT NULL,
            currency TEXT NOT NULL DEFAULT 'USD',
            usd_amount REAL NOT NULL DEFAULT 0,
            exchange_rate_used REAL NOT NULL DEFAULT 15000,
            tx_date TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS cutlist_projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            kerf REAL NOT NULL DEFAULT 3.0,
            allow_rotation INTEGER NOT NULL DEFAULT 1,
            cut_direction TEXT NOT NULL DEFAULT 'optimal',
            stock_json TEXT NOT NULL,
            parts_json TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
    """)

    defaults = {
        'workshop_name': 'معمل الصالحاني',
        'workshop_phone': '',
        'workshop_address': '',
        'exchange_rate': '15000',
        'show_syp_converted': '1',
        'theme': 'dark',
        'github_repo': '',
        'github_branch': 'main',
    }
    for k, v in defaults.items():
        cur.execute('INSERT OR IGNORE INTO settings (setting_key, setting_value) VALUES (?, ?)', (k, v))

    # ترقية قواعد البيانات السابقة تلقائياً
    rate = get_current_rate(cur)
    cust_cols = [r['name'] for r in cur.execute('PRAGMA table_info(customers)').fetchall()]
    if 'discount_enabled' not in cust_cols:
        cur.execute('ALTER TABLE customers ADD COLUMN discount_enabled INTEGER NOT NULL DEFAULT 0')
    if 'discount_percent' not in cust_cols:
        cur.execute('ALTER TABLE customers ADD COLUMN discount_percent REAL NOT NULL DEFAULT 0')
    if 'agreed_total' not in cust_cols:
        cur.execute('ALTER TABLE customers ADD COLUMN agreed_total REAL NOT NULL DEFAULT 0')

    for tbl, amt_col in (('orders', 'total_amount'), ('payments', 'amount'), ('transactions', 'amount')):
        cols = [r['name'] for r in cur.execute(f'PRAGMA table_info({tbl})').fetchall()]
        if 'usd_amount' not in cols:
            cur.execute(f'ALTER TABLE {tbl} ADD COLUMN usd_amount REAL NOT NULL DEFAULT 0')
            cur.execute(f'ALTER TABLE {tbl} ADD COLUMN exchange_rate_used REAL NOT NULL DEFAULT 15000')
            cur.execute(
                f"UPDATE {tbl} SET exchange_rate_used = ?, usd_amount = CASE WHEN currency='SYP' THEN ROUND({amt_col} / ?, 2) ELSE {amt_col} END",
                (rate, rate),
            )

    conn.commit()
    conn.close()


def rows_to_dicts(rows):
    return [dict(r) for r in rows]


def apply_discount(amount, enabled, pct):
    if not enabled or float(pct or 0) <= 0:
        return round(float(amount), 2), 0.0
    disc = round(float(amount) * (float(pct) / 100.0), 2)
    return round(max(0.0, float(amount) - disc), 2), disc


def handle_api(action, query, body):
    conn = get_db()
    try:
        cur = conn.cursor()

        # ==================== الإعدادات ====================
        if action == 'get_settings':
            rows = cur.execute('SELECT setting_key, setting_value FROM settings').fetchall()
            settings = {r['setting_key']: r['setting_value'] for r in rows}
            local_ver = ''
            if os.path.exists(VERSION_FILE):
                local_ver = open(VERSION_FILE, 'r', encoding='utf-8').read().strip()[:7]
            settings['local_version'] = local_ver or 'محلي'
            return {'ok': True, 'settings': settings}

        if action == 'save_settings':
            errs = []
            if 'workshop_name' in body:
                try:
                    validate_name(body['workshop_name'], 'اسم المعمل')
                except ValueError as e:
                    errs.append(str(e))
            if 'workshop_phone' in body:
                try:
                    validate_phone(body['workshop_phone'])
                except ValueError as e:
                    errs.append(str(e))
            if 'exchange_rate' in body:
                try:
                    validate_positive(body['exchange_rate'], 'سعر الصرف')
                except ValueError as e:
                    errs.append(str(e))
            if errs:
                return {'ok': False, 'error': ' | '.join(errs)}

            allowed = (
                'workshop_name', 'workshop_phone', 'workshop_address',
                'exchange_rate', 'show_syp_converted', 'theme', 'github_repo', 'github_branch'
            )
            for k in allowed:
                if k in body:
                    cur.execute(
                        'INSERT INTO settings (setting_key, setting_value) VALUES (?, ?) '
                        'ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value',
                        (k, str(body[k]).strip()),
                    )
            conn.commit()
            return {'ok': True}

        # ==================== التحديث عبر GitHub ====================
        if action == 'check_github_update':
            repo = str(body.get('github_repo') or '').strip().strip('/')
            branch = str(body.get('github_branch') or 'main').strip()
            if not repo or '/' not in repo:
                return {'ok': False, 'error': 'يرجى إدخال اسم المستودع بصيغة username/repo'}
            api_url = f'https://api.github.com/repos/{repo}/commits/{branch}'
            req = urllib.request.Request(api_url, headers={'User-Agent': 'AlSalhani-WoodShop-Updater'})
            try:
                with urllib.request.urlopen(req, timeout=12) as resp:
                    info = json.loads(resp.read().decode('utf-8'))
            except Exception:
                return {'ok': False, 'error': 'تعذر الاتصال بـ GitHub. تأكد من الاتصال بالإنترنت ومن صحة اسم المستودع العام.'}
            remote_sha = info.get('sha', '')
            commit_msg = info.get('commit', {}).get('message', '').splitlines()[0]
            local_sha = open(VERSION_FILE, 'r', encoding='utf-8').read().strip() if os.path.exists(VERSION_FILE) else ''
            return {
                'ok': True,
                'has_update': remote_sha != local_sha,
                'remote_sha': remote_sha[:7],
                'local_sha': local_sha[:7] or 'محلي',
                'commit_message': commit_msg,
            }

        if action == 'apply_github_update':
            repo = str(body.get('github_repo') or '').strip().strip('/')
            branch = str(body.get('github_branch') or 'main').strip()
            if not repo or '/' not in repo:
                return {'ok': False, 'error': 'يرجى إدخال اسم المستودع بصيغة username/repo'}
            try:
                api_url = f'https://api.github.com/repos/{repo}/commits/{branch}'
                req = urllib.request.Request(api_url, headers={'User-Agent': 'AlSalhani-WoodShop-Updater'})
                with urllib.request.urlopen(req, timeout=12) as resp:
                    remote_sha = json.loads(resp.read().decode('utf-8')).get('sha', '')
                zip_url = f'https://github.com/{repo}/archive/refs/heads/{branch}.zip'
                zreq = urllib.request.Request(zip_url, headers={'User-Agent': 'AlSalhani-WoodShop-Updater'})
                with urllib.request.urlopen(zreq, timeout=30) as resp:
                    zbytes = resp.read()
            except Exception:
                return {'ok': False, 'error': 'تعذر تحميل التحديث. تحقق من الاتصال بالإنترنت.'}

            updated_files = 0
            with zipfile.ZipFile(io.BytesIO(zbytes)) as zf:
                root_prefix = zf.namelist()[0].split('/')[0] + '/'
                for member in zf.namelist():
                    rel = member[len(root_prefix):]
                    if not rel or rel.endswith('/') or rel.startswith('backups/') or rel.endswith('.db'):
                        continue
                    if rel.startswith('ui/') or rel in ('app.py', 'requirements.txt'):
                        target = os.path.join(APP_DIR, rel)
                        os.makedirs(os.path.dirname(target), exist_ok=True)
                        with zf.open(member) as src_f, open(target, 'wb') as dst_f:
                            shutil.copyfileobj(src_f, dst_f)
                        updated_files += 1

            with open(VERSION_FILE, 'w', encoding='utf-8') as vf:
                vf.write(remote_sha)
            global UI_DIR
            if os.path.isdir(EXTERNAL_UI_DIR):
                UI_DIR = EXTERNAL_UI_DIR
            return {'ok': True, 'updated_files': updated_files, 'version': remote_sha[:7], 'message': f'تم التحديث بنجاح ({updated_files} ملف). أعد تشغيل التطبيق لتفعيل التغييرات.'}

        # ==================== النسخ الاحتياطي ====================
        if action == 'list_backups':
            os.makedirs(BACKUP_DIR, exist_ok=True)
            files = []
            for f in sorted(os.listdir(BACKUP_DIR), reverse=True):
                if f.endswith('.db'):
                    fp = os.path.join(BACKUP_DIR, f)
                    files.append({
                        'name': f,
                        'size_kb': round(os.path.getsize(fp) / 1024, 1),
                        'date': datetime.fromtimestamp(os.path.getmtime(fp)).strftime('%Y-%m-%d %H:%M'),
                    })
            return {'ok': True, 'backups': files}

        if action == 'create_backup':
            os.makedirs(BACKUP_DIR, exist_ok=True)
            ts = datetime.now().strftime('%Y-%m-%d_%H-%M-%S')
            filename = f'alsalhani_backup_{ts}.db'
            dest = os.path.join(BACKUP_DIR, filename)
            dest_conn = sqlite3.connect(dest)
            conn.backup(dest_conn)
            dest_conn.close()
            return {'ok': True, 'filename': filename, 'path': dest}

        if action == 'restore_backup':
            filename = os.path.basename(body.get('filename', ''))
            src = os.path.join(BACKUP_DIR, filename)
            if not filename.endswith('.db') or not os.path.exists(src):
                return {'ok': False, 'error': 'ملف النسخة الاحتياطية غير موجود'}
            src_conn = sqlite3.connect(src)
            src_conn.backup(conn)
            src_conn.close()
            return {'ok': True}

        # ==================== ملخص الصفحة الرئيسية (موحد بالدولار) ====================
        if action == 'get_home_summary':
            month = query.get('month', [datetime.now().strftime('%Y-%m')])[0]
            txs = cur.execute(
                "SELECT type, usd_amount FROM transactions WHERE substr(tx_date, 1, 7) = ?",
                (month,),
            ).fetchall()
            inc_usd = sum(float(r['usd_amount']) for r in txs if r['type'] == 'income')
            exp_usd = sum(float(r['usd_amount']) for r in txs if r['type'] == 'expense')

            custs = cur.execute('SELECT id, agreed_total, discount_enabled, discount_percent FROM customers').fetchall()
            cust_bal_usd = 0.0
            for c in custs:
                ords_usd = cur.execute("SELECT COALESCE(SUM(usd_amount),0) FROM orders WHERE customer_id=?", (c['id'],)).fetchone()[0]
                base_usd = float(c['agreed_total']) if float(c['agreed_total'] or 0) > 0 else float(ords_usd)
                paid_usd = cur.execute("SELECT COALESCE(SUM(usd_amount),0) FROM payments WHERE customer_id=?", (c['id'],)).fetchone()[0]
                final_usd, _ = apply_discount(base_usd, c['discount_enabled'], c['discount_percent'])
                cust_bal_usd += (final_usd - float(paid_usd))

            active_orders = cur.execute("SELECT COUNT(*) FROM orders WHERE status != 'completed'").fetchone()[0]
            return {
                'ok': True,
                'month': month,
                'income_USD': round(inc_usd, 2),
                'expense_USD': round(exp_usd, 2),
                'net_USD': round(inc_usd - exp_usd, 2),
                'cust_balance_USD': round(cust_bal_usd, 2),
                'active_orders': active_orders,
            }

        # ==================== الميزانية اليومية والشهرية (موحدة بالدولار) ====================
        if action == 'get_budget':
            month = query.get('month', [datetime.now().strftime('%Y-%m')])[0]
            rows = rows_to_dicts(
                cur.execute(
                    "SELECT * FROM transactions WHERE substr(tx_date, 1, 7) = ? ORDER BY tx_date DESC, id DESC",
                    (month,),
                ).fetchall()
            )
            income_usd = 0.0
            expense_usd = 0.0
            daily = {}
            for r in rows:
                t = r['type']
                u = float(r['usd_amount'])
                d = r['tx_date']
                if t == 'income':
                    income_usd += u
                else:
                    expense_usd += u
                if d not in daily:
                    daily[d] = {'date': d, 'income_USD': 0.0, 'expense_USD': 0.0, 'net_USD': 0.0}
                daily[d][f'{t}_USD'] = round(daily[d][f'{t}_USD'] + u, 2)
                daily[d]['net_USD'] = round(daily[d]['income_USD'] - daily[d]['expense_USD'], 2)

            return {
                'ok': True,
                'month': month,
                'summary': {
                    'income_USD': round(income_usd, 2),
                    'expense_USD': round(expense_usd, 2),
                    'net_USD': round(income_usd - expense_usd, 2),
                },
                'daily': sorted(daily.values(), key=lambda x: x['date'], reverse=True),
                'transactions': rows,
            }

        if action == 'add_transaction':
            tx_type = 'income' if body.get('type') == 'income' else 'expense'
            cat = validate_name(body.get('category'), 'التصنيف')
            desc = str(body.get('description', '')).strip()
            amount = validate_positive(body.get('amount'), 'المبلغ')
            currency = 'SYP' if body.get('currency') == 'SYP' else 'USD'
            tx_date = validate_date(body.get('tx_date') or datetime.now().strftime('%Y-%m-%d'))
            rate = get_current_rate(cur)
            usd_val = to_usd(amount, currency, rate)
            cur.execute(
                'INSERT INTO transactions (type, category, description, amount, currency, usd_amount, exchange_rate_used, tx_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                (tx_type, cat, desc, amount, currency, usd_val, rate, tx_date),
            )
            conn.commit()
            return {'ok': True, 'id': cur.lastrowid}

        if action == 'update_transaction':
            tid = int(body.get('id') or 0)
            tx_type = 'income' if body.get('type') == 'income' else 'expense'
            cat = validate_name(body.get('category'), 'التصنيف')
            desc = str(body.get('description', '')).strip()
            amount = validate_positive(body.get('amount'), 'المبلغ')
            currency = 'SYP' if body.get('currency') == 'SYP' else 'USD'
            tx_date = validate_date(body.get('tx_date'))
            rate = get_current_rate(cur)
            usd_val = to_usd(amount, currency, rate)
            cur.execute(
                'UPDATE transactions SET type=?, category=?, description=?, amount=?, currency=?, usd_amount=?, exchange_rate_used=?, tx_date=? WHERE id=?',
                (tx_type, cat, desc, amount, currency, usd_val, rate, tx_date, tid),
            )
            conn.commit()
            return {'ok': True}

        if action == 'delete_transaction':
            cur.execute('DELETE FROM transactions WHERE id = ?', (int(body.get('id') or 0),))
            conn.commit()
            return {'ok': True}

        # ==================== الزبائن والطلبات والفواتير (موحدة بالدولار) ====================
        if action == 'get_customers':
            month = query.get('month', ['all'])[0]
            all_time = (month == 'all' or not month)
            customers = rows_to_dicts(cur.execute('SELECT * FROM customers ORDER BY id DESC').fetchall())

            result = []
            for c in customers:
                cid = c['id']
                if all_time:
                    ords = cur.execute('SELECT usd_amount FROM orders WHERE customer_id = ?', (cid,)).fetchall()
                    pays = cur.execute('SELECT usd_amount FROM payments WHERE customer_id = ?', (cid,)).fetchall()
                else:
                    ords = cur.execute("SELECT usd_amount FROM orders WHERE customer_id = ? AND substr(order_date, 1, 7) = ?", (cid, month)).fetchall()
                    pays = cur.execute("SELECT usd_amount FROM payments WHERE customer_id = ? AND substr(payment_date, 1, 7) = ?", (cid, month)).fetchall()

                ords_usd = sum(float(r['usd_amount']) for r in ords)
                agreed = float(c.get('agreed_total') or 0)
                base_usd = agreed if (all_time and agreed > 0) else ords_usd
                paid_usd = sum(float(r['usd_amount']) for r in pays)
                fin_usd, _ = apply_discount(base_usd, c['discount_enabled'], c['discount_percent'])

                c['orders_count'] = len(ords)
                c['billed_USD'] = fin_usd
                c['paid_USD'] = round(paid_usd, 2)
                c['balance_USD'] = round(fin_usd - paid_usd, 2)
                result.append(c)

            return {'ok': True, 'customers': result}

        if action == 'add_customer':
            errs = []
            try:
                name = validate_name(body.get('name'), 'اسم الزبون')
            except ValueError as e:
                errs.append(str(e)); name = ''
            try:
                phone = validate_phone(body.get('phone'))
            except ValueError as e:
                errs.append(str(e)); phone = ''
            try:
                agreed = validate_non_negative(body.get('agreed_total', 0), 'المبلغ المطلوب الكامل')
            except ValueError as e:
                errs.append(str(e)); agreed = 0.0
            if errs:
                return {'ok': False, 'error': ' | '.join(errs)}
            address = str(body.get('address', '')).strip()
            notes = str(body.get('notes', '')).strip()
            cur.execute(
                'INSERT INTO customers (name, phone, address, agreed_total, notes) VALUES (?, ?, ?, ?, ?)',
                (name, phone, address, agreed, notes),
            )
            conn.commit()
            return {'ok': True, 'id': cur.lastrowid}

        if action == 'update_customer_discount':
            cid = int(body.get('customer_id') or 0)
            pct = validate_non_negative(body.get('discount_percent'), 'نسبة الحسم')
            if pct > 100:
                raise ValueError('نسبة الحسم يجب أن تكون بين 0 و 100')
            enabled = 1 if body.get('discount_enabled') else 0
            agreed = validate_non_negative(body.get('agreed_total', 0), 'المبلغ المطلوب الكامل')
            cur.execute(
                'UPDATE customers SET agreed_total=?, discount_enabled=?, discount_percent=? WHERE id=?',
                (agreed, enabled, pct, cid),
            )
            conn.commit()
            return {'ok': True}

        if action == 'delete_customer':
            cur.execute('DELETE FROM customers WHERE id = ?', (int(body.get('id') or 0),))
            conn.commit()
            return {'ok': True}

        if action == 'get_customer_statement':
            cid = int(query.get('customer_id', [0])[0])
            month = query.get('month', ['all'])[0]
            all_time = (month == 'all' or not month)
            c_row = cur.execute('SELECT * FROM customers WHERE id = ?', (cid,)).fetchone()
            if not c_row:
                return {'ok': False, 'error': 'الزبون غير موجود'}
            customer = dict(c_row)

            if all_time:
                ords = rows_to_dicts(cur.execute('SELECT * FROM orders WHERE customer_id = ? ORDER BY order_date DESC, id DESC', (cid,)).fetchall())
                pays = rows_to_dicts(cur.execute('SELECT * FROM payments WHERE customer_id = ? ORDER BY payment_date DESC, id DESC', (cid,)).fetchall())
            else:
                ords = rows_to_dicts(cur.execute("SELECT * FROM orders WHERE customer_id = ? AND substr(order_date, 1, 7) = ? ORDER BY order_date DESC, id DESC", (cid, month)).fetchall())
                pays = rows_to_dicts(cur.execute("SELECT * FROM payments WHERE customer_id = ? AND substr(payment_date, 1, 7) = ? ORDER BY payment_date DESC, id DESC", (cid, month)).fetchall())

            # ملخص الدفعات حسب الشهر (موحد بالدولار)
            all_pays = cur.execute('SELECT payment_date, usd_amount FROM payments WHERE customer_id = ? ORDER BY payment_date DESC', (cid,)).fetchall()
            monthly_map = {}
            for p in all_pays:
                m = p['payment_date'][:7]
                if m not in monthly_map:
                    monthly_map[m] = {'month': m, 'USD': 0.0, 'count': 0}
                monthly_map[m]['USD'] = round(monthly_map[m]['USD'] + float(p['usd_amount']), 2)
                monthly_map[m]['count'] += 1
            monthly_payments = sorted(monthly_map.values(), key=lambda x: x['month'], reverse=True)

            ords_usd = sum(float(o['usd_amount']) for o in ords)
            agreed_val = float(customer.get('agreed_total') or 0)
            sub_usd = agreed_val if (all_time and agreed_val > 0) else round(ords_usd, 2)
            paid_usd = round(sum(float(p['usd_amount']) for p in pays), 2)
            fin_usd, disc_usd = apply_discount(sub_usd, customer['discount_enabled'], customer['discount_percent'])

            return {
                'ok': True,
                'customer': customer,
                'month': month,
                'orders': ords,
                'payments': pays,
                'monthly_payments': monthly_payments,
                'totals': {
                    'subtotal': sub_usd,
                    'orders_sum': round(ords_usd, 2),
                    'discount': disc_usd,
                    'billed': fin_usd,
                    'paid': paid_usd,
                    'balance': round(fin_usd - paid_usd, 2),
                    'using_agreed': bool(all_time and agreed_val > 0),
                },
            }

        if action == 'add_order':
            cid = int(body.get('customer_id') or 0)
            title = str(body.get('title', '')).strip()
            if not cid or not title:
                raise ValueError('يرجى إدخال وصف الطلب')
            qty = validate_positive(body.get('quantity'), 'الكمية')
            unit = validate_non_negative(body.get('unit_price'), 'السعر الإفرادي')
            total = validate_positive(body.get('total_amount') or (qty * unit), 'الإجمالي')
            currency = 'SYP' if body.get('currency') == 'SYP' else 'USD'
            odate = validate_date(body.get('order_date'))
            rate = get_current_rate(cur)
            usd_val = to_usd(total, currency, rate)
            cur.execute(
                'INSERT INTO orders (customer_id, title, wood_type, dimensions, quantity, unit_price, total_amount, currency, usd_amount, exchange_rate_used, order_date, status, notes) '
                'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                (cid, title, str(body.get('wood_type', '')).strip(), str(body.get('dimensions', '')).strip(),
                 qty, unit, total, currency, usd_val, rate, odate, body.get('status') or 'pending', str(body.get('notes', '')).strip()),
            )
            conn.commit()
            return {'ok': True, 'id': cur.lastrowid}

        if action == 'update_order_status':
            status = body.get('status') if body.get('status') in ('pending', 'in_progress', 'completed') else 'pending'
            cur.execute('UPDATE orders SET status = ? WHERE id = ?', (status, int(body.get('id') or 0)))
            conn.commit()
            return {'ok': True}

        if action == 'delete_order':
            cur.execute('DELETE FROM orders WHERE id = ?', (int(body.get('id') or 0),))
            conn.commit()
            return {'ok': True}

        if action == 'add_payment':
            cid = int(body.get('customer_id') or 0)
            amount = validate_positive(body.get('amount'), 'مبلغ الدفعة')
            currency = 'SYP' if body.get('currency') == 'SYP' else 'USD'
            pdate = validate_date(body.get('payment_date'))
            notes = str(body.get('notes', '')).strip()
            if not cid:
                raise ValueError('لم يتم تحديد الزبون')
            rate = get_current_rate(cur)
            usd_val = to_usd(amount, currency, rate)
            cur.execute(
                'INSERT INTO payments (customer_id, amount, currency, usd_amount, exchange_rate_used, payment_date, notes) VALUES (?, ?, ?, ?, ?, ?, ?)',
                (cid, amount, currency, usd_val, rate, pdate, notes),
            )
            if body.get('add_to_budget'):
                c_row = cur.execute('SELECT name FROM customers WHERE id = ?', (cid,)).fetchone()
                cname = c_row['name'] if c_row else 'زبون'
                desc = f'دفعة من {cname}' + (f' - {notes}' if notes else '')
                cur.execute(
                    "INSERT INTO transactions (type, category, description, amount, currency, usd_amount, exchange_rate_used, tx_date) VALUES ('income', 'دفعة زبون', ?, ?, ?, ?, ?, ?)",
                    (desc, amount, currency, usd_val, rate, pdate),
                )
            conn.commit()
            return {'ok': True}

        if action == 'delete_payment':
            cur.execute('DELETE FROM payments WHERE id = ?', (int(body.get('id') or 0),))
            conn.commit()
            return {'ok': True}

        # ==================== مشاريع تقطيع الألواح ====================
        if action == 'get_cutlists':
            rows = rows_to_dicts(cur.execute('SELECT * FROM cutlist_projects ORDER BY id DESC').fetchall())
            return {'ok': True, 'projects': rows}

        if action == 'save_cutlist':
            name = str(body.get('name', '')).strip()
            if not name:
                raise ValueError('اسم المشروع مطلوب')
            cur.execute(
                'INSERT INTO cutlist_projects (name, kerf, allow_rotation, cut_direction, stock_json, parts_json) VALUES (?, ?, ?, ?, ?, ?)',
                (
                    name,
                    validate_non_negative(body.get('kerf', 3), 'سماكة المنشار'),
                    1 if body.get('allow_rotation', True) else 0,
                    str(body.get('cut_direction') or 'optimal'),
                    json.dumps(body.get('stock', []), ensure_ascii=False),
                    json.dumps(body.get('parts', []), ensure_ascii=False),
                ),
            )
            conn.commit()
            return {'ok': True, 'id': cur.lastrowid}

        if action == 'delete_cutlist':
            cur.execute('DELETE FROM cutlist_projects WHERE id = ?', (int(body.get('id') or 0),))
            conn.commit()
            return {'ok': True}

        return {'ok': False, 'error': f'إجراء غير معروف: {action}'}
    except ValueError as ve:
        return {'ok': False, 'error': str(ve)}
    finally:
        conn.close()


class AppHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=UI_DIR, **kwargs)

    def log_message(self, format, *args):
        pass

    def _send_json(self, data, status=200):
        payload = json.dumps(data, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == '/api':
            qs = parse_qs(parsed.query)
            action = qs.get('action', [''])[0]
            try:
                res = handle_api(action, qs, {})
                self._send_json(res, 200 if res.get('ok') else 400)
            except Exception as e:
                self._send_json({'ok': False, 'error': str(e)}, 500)
            return
        if parsed.path == '/':
            self.path = '/index.html'
        return super().do_GET()

    def do_POST(self):
        parsed = urlparse(self.path)
        if parsed.path == '/api':
            qs = parse_qs(parsed.query)
            action = qs.get('action', [''])[0]
            length = int(self.headers.get('Content-Length', 0))
            raw = self.rfile.read(length) if length > 0 else b'{}'
            try:
                body = json.loads(raw.decode('utf-8'))
            except Exception:
                body = {}
            try:
                res = handle_api(action, qs, body)
                self._send_json(res, 200 if res.get('ok') else 400)
            except Exception as e:
                self._send_json({'ok': False, 'error': str(e)}, 500)
            return
        self.send_error(404)


def start_server():
    server = ThreadingHTTPServer(('127.0.0.1', 0), AppHandler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


def main():
    init_db()
    server, port = start_server()
    url = f'http://127.0.0.1:{port}/'
    try:
        import webview
        webview.create_window(
            'معمل الصالحاني — إدارة المعمل وتقطيع الألواح',
            url,
            width=1300,
            height=840,
            min_size=(920, 620),
            background_color='#0f0d0b',
        )
        webview.start()
    except ImportError:
        webbrowser.open(url)
        try:
            input('اضغط Enter لإغلاق التطبيق...\n')
        except EOFError:
            pass
    finally:
        server.shutdown()


if __name__ == '__main__':
    main()
