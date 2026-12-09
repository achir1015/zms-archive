"""工具箱：檔案校驗、資料對比、跨包搜尋、包內預覽、複製到 Windows 剪貼簿。"""
import base64
import fnmatch
import hashlib
import os
import re
import subprocess
import tempfile
import zlib

from . import engine as E

NO_WINDOW = 0x08000000 if os.name == "nt" else 0
TEXT_EXT = {".txt", ".csv", ".log", ".md", ".json", ".xml", ".html", ".htm", ".ini", ".cfg", ".conf", ".py", ".js",
            ".css", ".java", ".c", ".cpp", ".h", ".cs", ".php", ".sql", ".yml", ".yaml", ".bat", ".cmd", ".ps1", ".sh",
            ".srt", ".vtt", ".tsv", ".reg", ".inf", ".properties", ".toml", ".go", ".rs", ".ts", ".vue", ".kt", ".swift"}
IMG_EXT = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif",
           ".webp": "image/webp", ".bmp": "image/bmp", ".svg": "image/svg+xml", ".ico": "image/x-icon"}
ALGOS = ("crc32", "md5", "sha1", "sha256", "sha512")


# ====================================================================== 檔案校驗
def hash_file(path, algos=("crc32", "md5", "sha256"), progress=None, cancel=None):
    hs = {a: hashlib.new(a) for a in algos if a != "crc32"}
    crc = 0
    size = os.path.getsize(path)
    done = 0
    with open(path, "rb") as f:
        while True:
            if cancel is not None and cancel.is_set():
                raise E.Cancelled("已取消")
            c = f.read(1024 * 1024)
            if not c:
                break
            if "crc32" in algos:
                crc = zlib.crc32(c, crc)
            for h in hs.values():
                h.update(c)
            done += len(c)
            if progress:
                progress(done, size, os.path.basename(path))
    out = {a: h.hexdigest() for a, h in hs.items()}
    if "crc32" in algos:
        out["crc32"] = "%08X" % (crc & 0xFFFFFFFF)
    out["size"] = size
    return out


def hash_paths(paths, algos=("crc32", "md5", "sha256")):
    out = []
    for p in paths:
        files = []
        if os.path.isdir(p):
            for root, _, fs in os.walk(p):
                files += [os.path.join(root, f) for f in sorted(fs)]
        elif os.path.isfile(p):
            files.append(p)
        for f in files:
            try:
                out.append(dict(path=f, **hash_file(f, algos)))
            except Exception as e:
                out.append(dict(path=f, error=str(e)))
    return out


def write_checksum_file(rows, algo, out_path):
    """產生校驗清單（和 sha256sum／7-Zip「CRC SHA」相容的格式）：<雜湊>  *<檔名>"""
    base = os.path.dirname(os.path.abspath(out_path))
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        for r in rows:
            if r.get(algo):
                rel = os.path.relpath(r["path"], base).replace("\\", "/")
                f.write("%s *%s\n" % (r[algo], rel))
    return out_path


def verify_checksum_file(path):
    """讀校驗清單逐一比對：回傳 [{file, expect, actual, ok}]。依雜湊長度判斷演算法。"""
    base = os.path.dirname(os.path.abspath(path))
    out = []
    lens = {8: "crc32", 32: "md5", 40: "sha1", 64: "sha256", 128: "sha512"}
    with open(path, encoding="utf-8-sig", errors="replace") as f:
        for line in f:
            line = line.strip()
            if not line or line.startswith(";") or line.startswith("#"):
                continue
            m = re.match(r"^([0-9A-Fa-f]+)\s+\*?(.+)$", line)
            if not m:
                continue
            exp, name = m.group(1).lower(), m.group(2).strip()
            algo = lens.get(len(exp))
            fp = os.path.join(base, name)
            if not algo:
                continue
            if not os.path.isfile(fp):
                out.append(dict(file=name, algo=algo, expect=exp, actual="", ok=False, error="找不到檔案"))
                continue
            act = hash_file(fp, (algo,))[algo].lower()
            out.append(dict(file=name, algo=algo, expect=exp, actual=act, ok=act == exp))
    return out


# ====================================================================== 資料對比
def _side(path, password=None):
    """壓縮檔或資料夾 → {相對路徑: (大小, CRC)}"""
    out = {}
    if os.path.isdir(path):
        for root, _, fs in os.walk(path):
            for f in fs:
                fp = os.path.join(root, f)
                rel = os.path.relpath(fp, path).replace("\\", "/")
                out[rel] = (os.path.getsize(fp), None, fp)
        return out
    inf = E.info(path, password)
    if inf.get("need_password"):
        raise E.PasswordError("「%s」需要密碼" % os.path.basename(path))
    for e in inf["entries"]:
        if not e["dir"]:
            out[e["name"]] = (e["size"], (e.get("crc") or "").upper() or None, None)
    return out


def compare(left, right, pw_left=None, pw_right=None, strip_top=False):
    """比對兩個壓縮檔／資料夾。資料夾的檔案要和包內 CRC 比對時才計算 CRC。"""
    a, b = _side(left, pw_left), _side(right, pw_right)
    if strip_top:
        a, b = _strip(a), _strip(b)
    rows = []
    for name in sorted(set(a) | set(b)):
        x, y = a.get(name), b.get(name)
        if x and not y:
            rows.append(dict(name=name, state="only_left", left=x[0], right=None))
            continue
        if y and not x:
            rows.append(dict(name=name, state="only_right", left=None, right=y[0]))
            continue
        state = "same"
        if x[0] != y[0]:
            state = "diff"
        else:
            cx = x[1] or (_crc(x[2]) if x[2] else None)
            cy = y[1] or (_crc(y[2]) if y[2] else None)
            if cx and cy and cx != cy:
                state = "diff"
            elif not (cx and cy):
                state = "same_size"
        rows.append(dict(name=name, state=state, left=x[0], right=y[0]))
    summ = {k: sum(1 for r in rows if r["state"] == k) for k in ("same", "same_size", "diff", "only_left", "only_right")}
    return dict(rows=rows, summary=summ)


def _strip(m):
    tops = {k.split("/")[0] for k in m}
    if len(tops) == 1 and all("/" in k for k in m):
        return {k.split("/", 1)[1]: v for k, v in m.items()}
    return m


def _crc(path):
    return hash_file(path, ("crc32",))["crc32"]


# ====================================================================== 跨包搜尋
def find_archives(roots, recursive=True, limit=2000):
    out = []
    for r in roots:
        if os.path.isfile(r):
            out.append(r)
            continue
        for root, dirs, fs in os.walk(r):
            for f in fs:
                if E.is_archive_name(f) and not re.search(r"\.(part0*[2-9]\d*\.rar|\d{3})$", f.lower()) or \
                        f.lower().endswith(".001"):
                    out.append(os.path.join(root, f))
                    if len(out) >= limit:
                        return out
            if not recursive:
                break
    return out


def search(roots, pattern, content=False, recursive=True, passwords=None, cancel=None, progress=None):
    """在多個壓縮檔裡找檔名（萬用字元或關鍵字）；content=True 也搜尋小型文字檔的內容。"""
    pat = (pattern or "").strip()
    if not pat:
        raise E.EngineError("請輸入要找的檔名或關鍵字")
    wild = any(c in pat for c in "*?[")
    low = pat.lower()
    archives = find_archives(roots, recursive)
    hits, errors = [], []
    for i, a in enumerate(archives):
        if cancel is not None and cancel.is_set():
            break
        if progress:
            progress(i, len(archives), os.path.basename(a))
        try:
            pw = None
            inf = E.info(a)
            if inf.get("need_password") or inf.get("encrypted"):
                pw = next((p for p in (passwords or []) if E.check_password(a, p)), None)
                if inf.get("need_password"):
                    if not pw:
                        errors.append(dict(archive=a, error="有密碼（檔名加密），密碼庫裡沒有正確密碼"))
                        continue
                    inf = E.info(a, pw)
            for e in inf["entries"]:
                if e["dir"]:
                    continue
                n = e["name"]
                base = n.rsplit("/", 1)[-1].lower()
                ok = fnmatch.fnmatch(base, low) if wild else (low in n.lower())
                where = "檔名"
                if not ok and content and os.path.splitext(base)[1] in TEXT_EXT and e["size"] < 2 * 1024 * 1024 and (
                        not e.get("encrypted") or pw):
                    try:
                        data = E.read_member(a, n, pw, 2 * 1024 * 1024)
                        txt = decode_text(data)
                        k = txt.lower().find(low)
                        if k >= 0:
                            ok, where = True, "內容：…" + txt[max(0, k - 30):k + len(pat) + 30].replace("\n", " ") + "…"
                    except Exception:
                        pass
                if ok:
                    hits.append(dict(archive=a, name=n, size=e["size"], mtime=e["mtime"], where=where))
        except Exception as ex:
            errors.append(dict(archive=a, error=str(ex)))
    return dict(hits=hits, errors=errors, archives=len(archives))


# ====================================================================== 預覽
def decode_text(data):
    if data[:3] == b"\xef\xbb\xbf":
        return data[3:].decode("utf-8", "replace")
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", "replace")
    for enc in ("utf-8", "cp950", "gbk", "shift_jis"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace")


def preview(path, name, password=None, encoding="auto"):
    ext = os.path.splitext(name)[1].lower()
    if ext in IMG_EXT:
        data = E.read_member(path, name, password, 25 * 1024 * 1024, encoding)
        return dict(kind="image", mime=IMG_EXT[ext], b64=base64.b64encode(data).decode("ascii"), size=len(data))
    data = E.read_member(path, name, password, 512 * 1024, encoding)
    if ext in TEXT_EXT or (data and b"\x00" not in data[:4096] and _printable(data[:4096])):
        return dict(kind="text", text=decode_text(data), truncated=len(data) >= 512 * 1024)
    if ext == ".pdf":
        return dict(kind="info", text="PDF 文件：請按「提取」或「開啟」用電腦的 PDF 閱讀器查看")
    hexs = " ".join("%02X" % b for b in data[:256])
    return dict(kind="binary", text=hexs, size=len(data))


def _printable(b):
    if not b:
        return True
    bad = sum(1 for c in b if c < 9 or (13 < c < 32))
    return bad / len(b) < 0.02


# ====================================================================== 複製到 Windows 剪貼簿
def temp_extract(path, members, password=None, encoding="auto"):
    d = tempfile.mkdtemp(prefix="zc-clip-")
    E.extract(path, d, password, members, "rename", encoding=encoding)
    # 只把選到的那幾項（最上層）放上剪貼簿
    items = set()
    for m in members:
        rel = E.safe_rel(m.rsplit("/", 1)[-1] if "/" in m else m)
        cand = os.path.join(d, E.safe_rel(m))
        items.add(cand if os.path.exists(cand) else os.path.join(d, rel))
    return d, [p for p in items if os.path.exists(p)]


def copy_to_clipboard(paths):
    """把檔案放到 Windows 剪貼簿（在檔案總管按 Ctrl+V 就能貼上）。"""
    if os.name != "nt":
        raise E.EngineError("複製到剪貼簿目前只支援 Windows")
    if not paths:
        raise E.EngineError("沒有可以複製的檔案")
    ps = "Set-Clipboard -LiteralPath " + ",".join("'%s'" % p.replace("'", "''") for p in paths)
    r = subprocess.run(["powershell", "-NoProfile", "-STA", "-Command", ps], capture_output=True,
                       creationflags=NO_WINDOW, timeout=60)
    if r.returncode != 0:
        raise E.EngineError("複製失敗：%s" % (r.stderr or b"").decode("cp950", "replace")[:200])
    return len(paths)
