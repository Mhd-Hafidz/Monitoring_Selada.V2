"""Masukkan riwayat pengambilan data (.xlsx) ke riwayat web.
Pakai: python import_excel.py nama_berkas.xlsx"""
import sys
from datetime import datetime, timedelta, timezone

from openpyxl import load_workbook

import config as C
import storage as ST

WIB = timezone(timedelta(hours=7))


def main(path):
    rows = load_workbook(path, data_only=True)["Riwayat Pengambilan"].iter_rows(values_only=True)
    header = next(rows)
    jumlah = 0
    for r in rows:
        d = {k: (v.isoformat(sep=" ") if isinstance(v, datetime) else v) for k, v in zip(header, r)}
        if not d.get("Waktu Pengambilan"):
            continue
        waktu = datetime.fromisoformat(d["Waktu Pengambilan"]).replace(tzinfo=WIB)
        ST.save("pengambilan", d, C.DEFAULT_FIREBASE_URL, waktu=waktu.astimezone(timezone.utc).isoformat())
        jumlah += 1
    print(f"Baris diproses: {jumlah}")
    while ST.status()["belum_tersalin"]:
        sebelum = ST.status()["belum_tersalin"]
        ST.sync_once()
        if ST.status()["belum_tersalin"] == sebelum:
            break
    print(ST.status())


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
