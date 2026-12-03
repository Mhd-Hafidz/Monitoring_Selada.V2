"""Penyimpanan permanen hasil olahan data real.
1) Ditulis dulu ke SQLite (data/hasil.db) sehingga tetap ada walau web/laptop dimatikan.
2) Disalin ke Firebase Realtime Database (node hasil_analisis). Jika offline, dicoba lagi otomatis."""
import hashlib
import json
import logging
import os
import sqlite3
import threading
import urllib.parse
import urllib.request
from contextlib import closing
from datetime import datetime, timezone

BASE = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE, "data", "hasil.db")
NODE = "hasil_analisis"
RETRY_SECONDS = 30

log = logging.getLogger("storage")
_wake = threading.Event()
_started = False
last_error = None


def _connect():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    con = sqlite3.connect(DB_PATH, timeout=10)
    con.execute("""CREATE TABLE IF NOT EXISTS hasil (
        id TEXT PRIMARY KEY, jenis TEXT NOT NULL, waktu TEXT NOT NULL,
        firebase_url TEXT NOT NULL, data TEXT NOT NULL, synced INTEGER NOT NULL DEFAULT 0)""")
    return con


def save(jenis, data, firebase_url, key=None, waktu=None):
    """Simpan satu hasil. key = bagian data penentu duplikat (default: seluruh data).
    Kegagalan simpan hanya dicatat, tidak menggagalkan respons API."""
    global last_error
    try:
        raw = json.dumps(data, ensure_ascii=False, allow_nan=False)
        basis = json.dumps(data if key is None else key, sort_keys=True)
        rid = hashlib.sha1(f"{jenis}|{firebase_url}|{basis}".encode()).hexdigest()[:20]
        now = waktu or datetime.now(timezone.utc).isoformat()
        with closing(_connect()) as con, con:
            con.execute("INSERT OR IGNORE INTO hasil (id, jenis, waktu, firebase_url, data) VALUES (?,?,?,?,?)",
                        (rid, jenis, now, firebase_url, raw))
        _wake.set()
    except Exception as e:
        last_error = f"Gagal menyimpan: {e}"
        log.exception("gagal menyimpan hasil")


def history(jenis=None, limit=100):
    sql, args = "SELECT id, jenis, waktu, data, synced FROM hasil", []
    if jenis:
        sql += " WHERE jenis = ?"
        args.append(jenis)
    sql += " ORDER BY waktu DESC LIMIT ?"
    args.append(max(1, min(1000, limit)))
    with closing(_connect()) as con:
        rows = con.execute(sql, args).fetchall()
    return [{"id": i, "jenis": j, "waktu": w, "data": json.loads(d), "tersalin_firebase": bool(s)}
            for i, j, w, d, s in rows]


def status():
    with closing(_connect()) as con:
        total, pending = con.execute("SELECT COUNT(*), COALESCE(SUM(synced = 0), 0) FROM hasil").fetchone()
    return {"total": total, "belum_tersalin": pending, "galat_terakhir": last_error, "database": DB_PATH}


def _target(firebase_url, jenis, rid):
    base = (os.environ.get("RESULT_FIREBASE_URL") or firebase_url).strip().rstrip("/")
    if base.endswith(".json"):
        base = base[:-5].rstrip("/")
    url = f"{base}/{NODE}/{jenis}/{rid}.json"
    token = os.environ.get("FIREBASE_AUTH")
    return url + ("?" + urllib.parse.urlencode({"auth": token}) if token else "")


def sync_once():
    global last_error
    with closing(_connect()) as con:
        rows = con.execute("SELECT id, jenis, waktu, firebase_url, data FROM hasil "
                           "WHERE synced = 0 ORDER BY waktu LIMIT 50").fetchall()
    for rid, jenis, waktu, fb, raw in rows:
        try:
            payload = json.dumps({"waktu": waktu, "data": json.loads(raw)}).encode()
            req = urllib.request.Request(_target(fb, jenis, rid), data=payload, method="PUT",
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=10):
                pass
            with closing(_connect()) as con, con:
                con.execute("UPDATE hasil SET synced = 1 WHERE id = ?", (rid,))
            last_error = None
        except Exception as e:
            last_error = f"Gagal menyalin ke Firebase: {e}"
            log.warning(last_error)
            break


def _loop():
    while True:
        _wake.wait(RETRY_SECONDS)
        _wake.clear()
        try:
            sync_once()
        except Exception:
            log.exception("sinkronisasi gagal")


def start():
    global _started
    if not _started:
        _started = True
        threading.Thread(target=_loop, daemon=True).start()
        _wake.set()
