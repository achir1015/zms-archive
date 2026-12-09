"""壓縮引擎：辨識格式、列出內容、解壓縮、壓縮、測試、取回損壞包的完整成員。

三層引擎（自動選最合適的）：
1. 7-Zip（7z.exe，附在安裝版 engine\\7zip，或電腦已安裝的 7-Zip）：格式最齊（WIM、ARJ、分卷 .z01、ZipCrypto…）。
2. Python 內建＋套件：ZIP／ZIPX（pyzipper，AES）、7Z（py7zr，AES＋加密檔名）、TAR 系列、GZ／BZ2／XZ／ZST／LZ4。
3. Windows 內建 bsdtar（libarchive）：RAR／RAR5、CAB、ISO、LZH、XAR、CPIO；KicomAV 外掛：ALZ、EGG（韓國舊包）。

壓縮出來的檔案都是標準格式：Windows 檔案總管、7-Zip、WinRAR、Bandizip 等官方工具都能解開。
"""
import bz2
import fnmatch
import gzip
import io
import lzma
import os
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import zipfile
import zlib

NO_WINDOW = 0x08000000 if os.name == "nt" else 0
CHUNK = 1024 * 1024


class EngineError(Exception):
    """可以直接顯示給使用者看的錯誤。"""


class PasswordError(EngineError):
    """需要密碼或密碼錯誤。"""


class Cancelled(EngineError):
    pass


# ====================================================================== 格式表
# id: (名稱, 副檔名, 可建立, 可加密, 說明)
FORMATS = {
    "zip": ("ZIP", ".zip", True, True, "最通用：Windows、Mac、手機都能直接開"),
    "zipx": ("ZIPX", ".zipx", True, True, "ZIP 加強版（LZMA 壓縮），7-Zip／WinZip／WinRAR 可開"),
    "7z": ("7Z", ".7z", True, True, "壓縮率高，可加密檔名；7-Zip、WinRAR、Windows 11 可開"),
    "rar": ("RAR", ".rar", False, True, "建立 RAR 需要電腦已安裝 WinRAR"),
    "tar": ("TAR", ".tar", True, False, "Linux／Mac 常用的打包（不壓縮）"),
    "tgz": ("TAR.GZ", ".tar.gz", True, False, "TAR＋GZip"),
    "tbz2": ("TAR.BZ2", ".tar.bz2", True, False, "TAR＋BZip2"),
    "txz": ("TAR.XZ", ".tar.xz", True, False, "TAR＋XZ（壓縮率高）"),
    "tzst": ("TAR.ZST", ".tar.zst", True, False, "TAR＋Zstandard（又快又小）"),
    "gz": ("GZ", ".gz", True, False, "單一檔案 GZip"),
    "bz2": ("BZ2", ".bz2", True, False, "單一檔案 BZip2"),
    "xz": ("XZ", ".xz", True, False, "單一檔案 XZ"),
    "zst": ("ZST", ".zst", True, False, "單一檔案 Zstandard"),
    "lz4": ("LZ4", ".lz4", True, False, "單一檔案 LZ4（最快）"),
    "wim": ("WIM", ".wim", False, False, "Windows 映像檔（需要 7-Zip 引擎）"),
    "cab": ("CAB", ".cab", False, False, "Windows 安裝包"),
    "iso": ("ISO", ".iso", False, False, "光碟映像檔"),
    "arj": ("ARJ", ".arj", False, False, "DOS 時代舊包（需要 7-Zip 引擎）"),
    "lzh": ("LZH", ".lzh", False, False, "日本常見舊包"),
    "alz": ("ALZ", ".alz", False, False, "韓國 ALZip 舊包"),
    "egg": ("EGG", ".egg", False, False, "韓國 ALZip 新格式"),
    "xar": ("XAR", ".xar", False, False, "macOS 安裝包"),
    "cpio": ("CPIO", ".cpio", False, False, "Unix 打包"),
}
ARCHIVE_EXT = (".zip", ".zipx", ".7z", ".rar", ".tar", ".tgz", ".tar.gz", ".tbz", ".tbz2", ".tar.bz2", ".txz",
               ".tar.xz", ".tzst", ".tar.zst", ".gz", ".bz2", ".xz", ".zst", ".lz4", ".wim", ".swm", ".esd", ".cab",
               ".iso", ".arj", ".lzh", ".lha", ".alz", ".egg", ".xar", ".cpio", ".001", ".jar", ".apk", ".z01")
LEVELS = {0: "僅儲存（不壓縮）", 1: "最快", 3: "快速", 5: "標準", 7: "高", 9: "極限"}


def is_archive_name(name):
    n = name.lower()
    return n.endswith(ARCHIVE_EXT) or bool(re.search(r"\.(part0*1\.rar|7z\.0*1|zip\.0*1|r00)$", n))


# ====================================================================== 外部工具位置
def _program_dir():
    if getattr(sys, "frozen", False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


_tools = {}


def find_7z():
    """7-Zip 主程式：安裝版附的 engine\\7zip → 專案 packaging\\7zip（開發）→ 電腦已安裝的 7-Zip。"""
    if "7z" in _tools:
        return _tools["7z"]
    pd = _program_dir()
    cands = [os.environ.get("ZC_7Z", ""), os.path.join(pd, "engine", "7zip", "7z.exe"),
             os.path.join(getattr(sys, "_MEIPASS", pd), "engine", "7zip", "7z.exe"),
             os.path.join(pd, "packaging", "7zip", "7z.exe")]
    for base in (os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", "")):
        if base:
            cands.append(os.path.join(base, "7-Zip", "7z.exe"))
    cands += ["/usr/local/bin/7zz", "/opt/homebrew/bin/7zz", "/usr/local/bin/7z", "/opt/homebrew/bin/7z",
              os.path.join(pd, "engine", "7zip", "7zz")]
    _tools["7z"] = next((c for c in cands if c and os.path.isfile(c)), "")
    return _tools["7z"]


def find_rar():
    """WinRAR 的 Rar.exe（建立 RAR 用）與 UnRAR.exe。"""
    if "rar" in _tools:
        return _tools["rar"]
    out = {"rar": "", "unrar": ""}
    for base in (os.environ.get("ProgramFiles", r"C:\Program Files"), os.environ.get("ProgramFiles(x86)", "")):
        d = os.path.join(base or "", "WinRAR")
        if os.path.isfile(os.path.join(d, "Rar.exe")):
            out["rar"] = os.path.join(d, "Rar.exe")
        if os.path.isfile(os.path.join(d, "UnRAR.exe")):
            out["unrar"] = os.path.join(d, "UnRAR.exe")
    for n in ("rar", "unrar"):
        if not out[n]:
            out[n] = shutil.which(n) or ""
    _tools["rar"] = out
    return out


def find_bsdtar():
    if "bsdtar" in _tools:
        return _tools["bsdtar"]
    p = ""
    if os.name == "nt":
        c = os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "tar.exe")
        p = c if os.path.isfile(c) else ""
    elif sys.platform == "darwin":
        p = "/usr/bin/tar"                      # macOS 的 tar 就是 bsdtar
    else:
        p = shutil.which("bsdtar") or ""
    _tools["bsdtar"] = p
    return p


def reset_tools():
    _tools.clear()


def engines():
    """畫面「引擎狀態」用。"""
    r = find_rar()
    return dict(sevenzip=find_7z(), rar=r["rar"], unrar=r["unrar"], bsdtar=find_bsdtar(),
                python=True, kicom_alz=_kicom_ok())


def _kicom_ok():
    try:
        import kicomav  # noqa: F401
        return True
    except Exception:
        return False


def _run(cmd, timeout=None, input_bytes=None):
    return subprocess.run(cmd, capture_output=True, timeout=timeout, input=input_bytes, creationflags=NO_WINDOW)


# ====================================================================== 分卷
VOL_PATTERNS = [
    (re.compile(r"^(.*)\.(\d{3,})$"), "split"),                 # x.7z.001、x.zip.001、x.001
    (re.compile(r"^(.*)\.part(\d+)\.rar$", re.I), "rarpart"),    # x.part1.rar
    (re.compile(r"^(.*)\.z(\d{2,})$", re.I), "zipspan"),         # x.z01 … x.zip
]


def volume_parts(path):
    """分卷：回傳 (種類, [依序所有分卷])；不是分卷回傳 ("", [path])。"""
    d, n = os.path.split(path)
    m = VOL_PATTERNS[0][0].match(n)
    if m:
        base = m.group(1)
        w = len(m.group(2))
        parts, i = [], 1
        while os.path.isfile(os.path.join(d, "%s.%0*d" % (base, w, i))):
            parts.append(os.path.join(d, "%s.%0*d" % (base, w, i)))
            i += 1
        if parts:
            return "split", parts
    m = VOL_PATTERNS[1][0].match(n)
    if m:
        base, w = m.group(1), len(m.group(2))
        parts, i = [], 1
        while os.path.isfile(os.path.join(d, "%s.part%0*d.rar" % (base, w, i))):
            parts.append(os.path.join(d, "%s.part%0*d.rar" % (base, w, i)))
            i += 1
        if parts:
            return "rarpart", parts
    base = None
    m = VOL_PATTERNS[2][0].match(n)
    if m:
        base = m.group(1)
    elif n.lower().endswith(".zip") and os.path.isfile(os.path.join(d, n[:-4] + ".z01")):
        base = n[:-4]
    if base is not None:
        parts, i = [], 1
        while os.path.isfile(os.path.join(d, "%s.z%02d" % (base, i))):
            parts.append(os.path.join(d, "%s.z%02d" % (base, i)))
            i += 1
        last = os.path.join(d, base + ".zip")
        if parts and os.path.isfile(last):
            return "zipspan", parts + [last]
    return "", [path]


class MultiFile(io.RawIOBase):
    """把多個分卷檔當成一個連續檔案來讀（7-Zip 的 .001 分卷就是直接切開）。"""

    def __init__(self, parts):
        super().__init__()
        self.parts = list(parts)
        self.sizes = [os.path.getsize(p) for p in self.parts]
        self.total = sum(self.sizes)
        self.pos = 0
        self._f = None
        self._fi = -1

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, off, whence=0):
        if whence == 0:
            self.pos = off
        elif whence == 1:
            self.pos += off
        else:
            self.pos = self.total + off
        self.pos = max(0, self.pos)
        return self.pos

    def readinto(self, b):
        data = self.read(len(b))
        b[:len(data)] = data
        return len(data)

    def read(self, n=-1):
        if n is None or n < 0:
            n = self.total - self.pos
        out = bytearray()
        while n > 0 and self.pos < self.total:
            acc = 0
            for i, s in enumerate(self.sizes):
                if self.pos < acc + s:
                    break
                acc += s
            if self._fi != i:
                if self._f:
                    self._f.close()
                self._f = open(self.parts[i], "rb")
                self._fi = i
            self._f.seek(self.pos - acc)
            chunk = self._f.read(min(n, acc + self.sizes[i] - self.pos))
            if not chunk:
                break
            out += chunk
            self.pos += len(chunk)
            n -= len(chunk)
        return bytes(out)

    def close(self):
        if self._f:
            self._f.close()
            self._f = None
        super().close()


def _join_zipspan(parts):
    """WinZip／Info-ZIP 的 .z01…zip 分卷：位移是相對每一卷，接起來後重寫中央目錄成單一 ZIP（暫存檔）。"""
    sizes = [os.path.getsize(p) for p in parts]
    starts = [sum(sizes[:i]) for i in range(len(parts))]
    mf = MultiFile(parts)
    data_end = mf.total
    tail = parts[-1]
    with open(tail, "rb") as f:
        f.seek(0, 2)
        size = f.tell()
        f.seek(max(0, size - 70000))
        buf = f.read()
    k = buf.rfind(b"PK\x05\x06")
    if k < 0:
        raise EngineError("分卷 ZIP 的最後一卷不完整（找不到結尾目錄）")
    (_, disk, cd_disk, _, cnt, cd_size, cd_off, clen) = struct.unpack("<4sHHHHIIH", buf[k:k + 22])
    cd_abs = starts[cd_disk] + cd_off
    mf.seek(cd_abs)
    cd = mf.read(cd_size)
    out_cd = bytearray()
    p = 0
    for _ in range(cnt):
        if cd[p:p + 4] != b"PK\x01\x02":
            raise EngineError("分卷 ZIP 的中央目錄損壞")
        fn, ex, cm = struct.unpack("<HHH", cd[p + 28:p + 34])
        dstart = struct.unpack("<H", cd[p + 34:p + 36])[0]
        rel = struct.unpack("<I", cd[p + 42:p + 46])[0]
        rec = bytearray(cd[p:p + 46 + fn + ex + cm])
        absoff = starts[dstart] + rel if dstart < len(starts) else rel
        struct.pack_into("<H", rec, 34, 0)
        struct.pack_into("<I", rec, 42, absoff)
        out_cd += rec
        p += 46 + fn + ex + cm
    fd, tmp = tempfile.mkstemp(suffix=".zip", prefix="zc-span-")
    with os.fdopen(fd, "wb") as w:
        mf.seek(0)
        left = cd_abs
        while left > 0:
            c = mf.read(min(CHUNK, left))
            if not c:
                break
            w.write(c)
            left -= len(c)
        new_cd_off = w.tell()
        w.write(out_cd)
        w.write(struct.pack("<4sHHHHIIH", b"PK\x05\x06", 0, 0, cnt, cnt, len(out_cd), new_cd_off, 0))
    mf.close()
    _ = data_end
    return tmp


# ====================================================================== 辨識格式
def _head(path, n=600):
    kind, parts = volume_parts(path)
    if kind == "split":
        mf = MultiFile(parts)
        b = mf.read(n)
        mf.close()
        return b
    with open(parts[0], "rb") as f:
        return f.read(n)


def detect(path):
    """依檔案內容（不是只看副檔名）判斷格式。"""
    if not os.path.isfile(path):
        raise EngineError("找不到檔案：%s" % path)
    b = _head(path, 0x9000)
    low = path.lower()
    if b[:6] == b"7z\xbc\xaf\x27\x1c":
        return "7z"
    if b[:7] == b"Rar!\x1a\x07\x00" or b[:8] == b"Rar!\x1a\x07\x01\x00":
        return "rar"
    if b[:4] in (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08", b"PK00"):
        return "zipx" if low.endswith(".zipx") else "zip"
    if b[:2] == b"\x1f\x8b":
        try:
            with gzip.open(_reader_path(path), "rb") as g:
                inner = g.read(512)
            if len(inner) >= 262 and inner[257:262] == b"ustar":
                return "tgz"
        except Exception:
            pass
        return "gz"
    if b[:3] == b"BZh":
        try:
            with bz2.open(_reader_path(path), "rb") as g:
                inner = g.read(512)
            if inner[257:262] == b"ustar":
                return "tbz2"
        except Exception:
            pass
        return "bz2"
    if b[:6] == b"\xfd7zXZ\x00":
        try:
            with lzma.open(_reader_path(path), "rb") as g:
                inner = g.read(512)
            if inner[257:262] == b"ustar":
                return "txz"
        except Exception:
            pass
        return "xz"
    if b[:4] == b"\x28\xb5\x2f\xfd":
        if ".tar." in low or low.endswith(".tzst"):
            return "tzst"
        try:
            import zstandard
            with open(_reader_path(path), "rb") as f:
                inner = zstandard.ZstdDecompressor().stream_reader(f).read(512)
            if inner[257:262] == b"ustar":
                return "tzst"
        except Exception:
            pass
        return "zst"
    if b[:4] == b"\x04\x22\x4d\x18":
        return "lz4"
    if len(b) >= 262 and b[257:262] == b"ustar":
        return "tar"
    if b[:4] == b"MSCF":
        return "cab"
    if b[:8] == b"MSWIM\x00\x00\x00":
        return "wim"
    if len(b) > 0x8006 and b[0x8001:0x8006] == b"CD001":
        return "iso"
    if b[:2] == b"\x60\xea":
        return "arj"
    if len(b) > 6 and b[2:4] == b"-l" and b[6:7] == b"-":
        return "lzh"
    if b[:4] == b"xar!":
        return "xar"
    if b[:4] == b"ALZ\x01":
        return "alz"
    if b[:4] == b"EGGA":
        return "egg"
    if b[:6] in (b"070701", b"070702", b"070707") or b[:2] in (b"\xc7\x71", b"\x71\xc7"):
        return "cpio"
    if b[:2] == b"MZ":                        # 自解壓縮檔（EXE 裡面包著 7Z／RAR／ZIP）
        with open(path, "rb") as f:
            data = f.read(8 * 1024 * 1024)
        for sig, fmt in ((b"7z\xbc\xaf\x27\x1c", "7z"), (b"Rar!\x1a\x07", "rar")):
            if data.find(sig, 512) > 0:
                return fmt + "-sfx"
        try:
            if zipfile.is_zipfile(path):
                return "zip-sfx"
        except Exception:
            pass
        raise EngineError("這是一般程式（EXE），不是自解壓縮檔")
    try:
        if zipfile.is_zipfile(path):
            return "zip"
    except Exception:
        pass
    for ext, fmt in ((".tar", "tar"), (".zip", "zip"), (".7z", "7z"), (".rar", "rar")):
        if low.endswith(ext):
            return fmt
    raise EngineError("無法辨識的檔案格式（可能不是壓縮檔，或檔案已嚴重損壞）")


def _reader_path(path):
    kind, parts = volume_parts(path)
    if kind == "split":
        return MultiFile(parts)
    return parts[0]


# ====================================================================== 共用：安全路徑、輸出檔名
_BAD = re.compile(r'[<>:"|?*\x00-\x1f]')
_RESERVED = {"CON", "PRN", "AUX", "NUL"} | {"COM%d" % i for i in range(1, 10)} | {"LPT%d" % i for i in range(1, 10)}


def safe_rel(name):
    """包內路徑 → 安全的相對路徑（擋掉 ../、磁碟代號、Windows 不允許的字元）。"""
    parts = []
    for p in re.split(r"[\\/]+", name or ""):
        if p in ("", ".", ".."):
            continue
        if re.match(r"^[A-Za-z]:$", p):
            continue
        p = _BAD.sub("_", p).rstrip(" .") or "_"
        if p.split(".")[0].upper() in _RESERVED:
            p = "_" + p
        parts.append(p[:200])
    return os.path.join(*parts) if parts else ""


def unique_path(path):
    if not os.path.exists(path):
        return path
    base, ext = os.path.splitext(path)
    if base.lower().endswith(".tar"):
        base, ext = base[:-4], ".tar" + ext
    k = 2
    while os.path.exists("%s (%d)%s" % (base, k, ext)):
        k += 1
    return "%s (%d)%s" % (base, k, ext)


def archive_stem(path):
    """壓縮檔名去掉副檔名：資料.tar.gz → 資料；資料.7z.001 → 資料；x.part1.rar → x"""
    n = os.path.basename(path)
    n = re.sub(r"\.part0*1\.rar$", "", n, flags=re.I)
    n = re.sub(r"\.\d{3,}$", "", n)
    n = re.sub(r"\.(tar\.(gz|bz2|xz|zst|lz4)|t[gbx]z2?|tzst|zipx?|7z|rar|tar|gz|bz2|xz|zst|lz4|wim|esd|cab|iso|"
               r"arj|lzh|lha|alz|egg|xar|cpio|exe)$", "", n, flags=re.I)
    return n or "解壓縮"


def _target(out_dir, rel, overwrite):
    """overwrite：rename（自動改名，預設）、overwrite（覆蓋）、skip（略過已有的）。回傳 None 表示略過。"""
    p = os.path.join(out_dir, rel)
    if os.path.exists(p) and not os.path.isdir(p):
        if overwrite == "skip":
            return None
        if overwrite == "rename":
            return unique_path(p)
    return p


class Progress:
    """進度：done／total 位元組＋目前檔名；cancel 是 threading.Event。"""

    def __init__(self, cb=None, cancel=None, total=0):
        self.cb, self.cancel, self.total, self.done, self.name = cb, cancel, total, 0, ""
        self._t = 0

    def file(self, name):
        self.name = name
        self.check()
        self._emit(True)

    def add(self, n):
        self.done += n
        self._emit()

    def check(self):
        if self.cancel is not None and self.cancel.is_set():
            raise Cancelled("已取消")

    def _emit(self, force=False):
        now = time.time()
        if self.cb and (force or now - self._t > 0.25):
            self._t = now
            self.cb(self.done, self.total, self.name)


def _copy(src, dst, prog):
    while True:
        prog.check()
        c = src.read(CHUNK)
        if not c:
            break
        dst.write(c)
        prog.add(len(c))


# ====================================================================== ZIP／ZIPX（含舊包檔名編碼、ZIPX 進階壓縮法）
def _patch_zip_methods():
    """讓 zipfile 也能解 ZIPX 常見的 Zstandard(93)、XZ(95)、Deflate64(9) 壓縮法。"""
    if getattr(zipfile, "_zc_patched", False):
        return
    zipfile._zc_patched = True
    orig_check, orig_get = zipfile._check_compression, zipfile._get_decompressor

    class _Stream:
        def __init__(self, obj):
            self.obj = obj
            self.eof = False
            self.unconsumed_tail = b""

        def decompress(self, data, max_length=0):
            out = self.obj.decompress(data)
            return out

    def check(m):
        if m in (93, 95, 9):
            return
        return orig_check(m)

    def get(m):
        if m == 93:
            import zstandard
            return _Stream(zstandard.ZstdDecompressor().decompressobj())
        if m == 95:
            return _Stream(lzma.LZMADecompressor())
        if m == 9:
            import inflate64
            return _Stream(inflate64.Inflater())
        return orig_get(m)

    zipfile._check_compression, zipfile._get_decompressor = check, get
    try:
        import pyzipper.zipfile as pz
        pz._check_compression, pz._get_decompressor = check, get
    except Exception:
        pass


def fix_name(info, encoding="auto"):
    """沒有標 UTF-8 的舊 ZIP：檔名其實是 Big5／GBK／Shift-JIS，zipfile 會誤當 cp437 → 還原。"""
    if info.flag_bits & 0x800:
        return info.filename
    try:
        raw = info.filename.encode("cp437")
    except UnicodeEncodeError:
        return info.filename
    encs = [encoding] if encoding and encoding != "auto" else ["utf-8", "cp950", "gbk", "shift_jis", "cp949"]
    for enc in encs:
        try:
            return raw.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return info.filename


class ZipReader:
    def __init__(self, path, password=None, encoding="auto"):
        _patch_zip_methods()
        import pyzipper
        self.path = path
        self._tmp = None
        kind, parts = volume_parts(path)
        if kind == "zipspan":
            self._tmp = _join_zipspan(parts)
            src = self._tmp
        elif kind == "split":
            src = MultiFile(parts)
        else:
            src = path
        try:
            self.z = pyzipper.AESZipFile(src)
        except Exception as e:                       # pyzipper 有自己的 BadZipFile 類別
            raise EngineError("ZIP 檔損壞（%s）。可以用「修復取回」嘗試救回完整的檔案。" % e)
        self.pw = password.encode("utf-8") if password else None
        self.map = {}
        for i in self.z.infolist():
            self.map[fix_name(i, encoding).replace("\\", "/")] = i
        self.comment = self.z.comment.decode("utf-8", "replace") if self.z.comment else ""

    @property
    def encrypted(self):
        return any(i.flag_bits & 1 for i in self.map.values())

    def entries(self):
        out = []
        for n, i in self.map.items():
            out.append(dict(name=n.rstrip("/"), dir=i.is_dir(), size=i.file_size, packed=i.compress_size,
                            mtime="%04d-%02d-%02d %02d:%02d" % i.date_time[:5], crc="%08X" % i.CRC,
                            encrypted=bool(i.flag_bits & 1), method=_zip_method(i)))
        return out

    def _open(self, info, pw=None):
        try:
            return self.z.open(info, pwd=pw or self.pw)
        except RuntimeError as e:
            if "password" in str(e).lower() or "encrypted" in str(e).lower():
                raise PasswordError("需要密碼" if not (pw or self.pw) else "密碼不正確")
            raise EngineError(str(e))
        except NotImplementedError as e:
            raise EngineError("不支援的壓縮法（%s），請改用 7-Zip 引擎" % e)

    def check_password(self, pw):
        enc = [i for i in self.map.values() if i.flag_bits & 1 and not i.is_dir()]
        if not enc:
            return True
        info = min(enc, key=lambda i: i.compress_size)
        try:
            with self._open(info, pw.encode("utf-8")) as f:
                while f.read(CHUNK):
                    pass
            return True
        except (PasswordError, zipfile.BadZipFile, RuntimeError, EngineError, Exception):
            return False

    def read(self, name, limit=None):
        info = self.map.get(name) or self.map.get(name + "/")
        if not info:
            raise EngineError("包內找不到：%s" % name)
        with self._open(info) as f:
            return f.read(limit if limit else -1)

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        prog = prog or Progress()
        sel = _select(self.map.keys(), members)
        prog.total = sum(self.map[n].file_size for n in sel)
        done, errors = [], []
        for n in sel:
            info = self.map[n]
            rel = safe_rel(n)
            if not rel:
                continue
            if info.is_dir():
                os.makedirs(os.path.join(out_dir, rel), exist_ok=True)
                continue
            prog.file(n)
            dst = _target(out_dir, rel, overwrite)
            if not dst:
                continue
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            try:
                with self._open(info) as src, open(dst, "wb") as w:
                    _copy(src, w, prog)
                _set_mtime(dst, info.date_time)
                done.append(dst)
            except PasswordError:
                _rm(dst)
                raise
            except Cancelled:
                _rm(dst)
                raise
            except Exception as e:
                _rm(dst)
                errors.append(dict(name=n, error=_err(e)))
        return dict(files=done, errors=errors)

    def test(self, prog=None):
        prog = prog or Progress()
        bad = []
        prog.total = sum(i.file_size for i in self.map.values())
        for n, info in self.map.items():
            if info.is_dir():
                continue
            prog.file(n)
            try:
                with self._open(info) as f:
                    while True:
                        c = f.read(CHUNK)
                        if not c:
                            break
                        prog.add(len(c))
            except PasswordError:
                raise
            except Exception as e:
                bad.append(dict(name=n, error=_err(e)))
        return bad

    def close(self):
        try:
            self.z.close()
        finally:
            if self._tmp:
                _rm(self._tmp)


def _zip_method(i):
    return {0: "Store", 8: "Deflate", 9: "Deflate64", 12: "BZip2", 14: "LZMA", 93: "Zstd", 95: "XZ",
            98: "PPMd", 99: "AES"}.get(i.compress_type, str(i.compress_type))


def _set_mtime(path, dt):
    try:
        t = time.mktime(tuple(dt) + (0, 0, -1))
        os.utime(path, (t, t))
    except Exception:
        pass


def _rm(p):
    try:
        if p and os.path.isfile(p):
            os.remove(p)
    except Exception:
        pass


def _err(e):
    s = str(e) or e.__class__.__name__
    if "CRC" in s or "Bad CRC" in s:
        return "資料校驗（CRC）不符，檔案內容已損壞"
    if "Error -3" in s or "invalid" in s.lower():
        return "壓縮資料損壞：" + s
    return s


def _select(names, members):
    """members：要的檔名或資料夾（含底下全部）；None＝全部。"""
    names = list(names)
    if not members:
        return names
    want = [m.rstrip("/") for m in members]
    out = []
    for n in names:
        nn = n.rstrip("/")
        if any(nn == m or nn.startswith(m + "/") for m in want):
            out.append(n)
    return out


# ====================================================================== 7Z（py7zr）
class SevenReader:
    def __init__(self, path, password=None):
        import py7zr
        self.path = path
        self.pw = password
        kind, parts = volume_parts(path)
        self.src = MultiFile(parts) if kind == "split" else path
        try:
            self.z = py7zr.SevenZipFile(self.src, password=password)
        except py7zr.exceptions.PasswordRequired:
            raise PasswordError("需要密碼（這個 7Z 連檔名都加密了）")
        except Exception as e:
            if password or "password" in str(e).lower() or "decrypt" in str(e).lower():
                raise PasswordError("密碼不正確" if password else "需要密碼")   # 檔名加密時，密碼錯會解出亂碼標頭
            raise EngineError("7Z 檔損壞或不完整：%s" % e)
        self.comment = ""
        self._infos = {i.filename.replace("\\", "/"): i for i in self.z.list()}

    @property
    def encrypted(self):
        try:
            return bool(self.z.needs_password())
        except Exception:
            return bool(self.pw)

    def entries(self):
        out = []
        for n, i in self._infos.items():
            mt = i.creationtime.strftime("%Y-%m-%d %H:%M") if getattr(i, "creationtime", None) else ""
            out.append(dict(name=n.rstrip("/"), dir=bool(i.is_directory), size=i.uncompressed or 0,
                            packed=i.compressed or 0, mtime=mt, crc="%08X" % i.crc32 if i.crc32 else "",
                            encrypted=self.encrypted, method="7z"))
        return out

    def _reopen(self):
        import py7zr
        try:
            self.z.close()
        except Exception:
            pass
        if isinstance(self.src, MultiFile):
            self.src.seek(0)
        self.z = py7zr.SevenZipFile(self.src, password=self.pw)

    def check_password(self, pw):
        import py7zr
        try:
            if isinstance(self.src, MultiFile):
                self.src.seek(0)
            z = py7zr.SevenZipFile(self.src, password=pw)
            files = [i for i in z.list() if not i.is_directory]
            if not files:
                return True
            small = min(files, key=lambda i: i.uncompressed or 0)
            f = _MemFactory(limit=small.uncompressed + 16)
            z.extract(targets=[small.filename], factory=f)
            ok = small.crc32 is None or (zlib.crc32(f.get(small.filename)) & 0xFFFFFFFF) == small.crc32
            z.close()
            return ok
        except Exception:
            return False

    def read(self, name, limit=None):
        info = self._infos.get(name)
        if not info:
            raise EngineError("包內找不到：%s" % name)
        self._reopen()
        f = _MemFactory(limit=(info.uncompressed or 0) + 16)
        try:
            self.z.extract(targets=[info.filename], factory=f)
        except Exception as e:
            raise _seven_err(e, self.pw)
        data = f.get(info.filename)
        return data[:limit] if limit else data

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        prog = prog or Progress()
        sel = _select(self._infos.keys(), members)
        prog.total = sum(self._infos[n].uncompressed or 0 for n in sel)
        fac = _DiskFactory(out_dir, overwrite, prog)
        for n in sel:
            if self._infos[n].is_directory:
                rel = safe_rel(n)
                if rel:
                    os.makedirs(os.path.join(out_dir, rel), exist_ok=True)
        targets = [self._infos[n].filename for n in sel if not self._infos[n].is_directory]
        if not targets:
            return dict(files=[], errors=[])
        self._reopen()
        try:
            self.z.extract(targets=targets if members else None, factory=fac)
        except Cancelled:
            fac.abort()
            raise
        except Exception as e:
            fac.abort()
            err = _seven_err(e, self.pw)
            if isinstance(err, PasswordError):
                raise err
            fac.errors.append(dict(name=fac.current or "（整包）", error=str(err)))
        return dict(files=fac.done, errors=fac.errors)

    def test(self, prog=None):
        self._reopen()
        try:
            r = self.z.testzip()
        except Exception as e:
            err = _seven_err(e, self.pw)
            if isinstance(err, PasswordError):
                raise err
            return [dict(name="（整包）", error=str(err))]
        return [dict(name=r, error="資料校驗（CRC）不符")] if r else []

    def close(self):
        try:
            self.z.close()
        finally:
            if isinstance(self.src, MultiFile):
                self.src.close()


def _seven_err(e, pw):
    s = str(e)
    if "password" in s.lower() or "Wrong" in s or "decrypt" in s.lower() or e.__class__.__name__ in (
            "PasswordRequired", "UnsupportedCompressionMethodError") and "AES" in s:
        return PasswordError("密碼不正確" if pw else "需要密碼")
    if e.__class__.__name__ == "CrcError":
        return EngineError("資料校驗（CRC）不符：可能是密碼錯誤或檔案損壞")
    return EngineError("7Z 解壓縮失敗：%s" % s)


def _py7z_io_base():
    import py7zr.io as pio
    return pio.Py7zIO, pio.WriterFactory


class _MemFactory:
    """py7zr：解到記憶體（預覽、測密碼）。"""

    def __new__(cls, limit):
        Base, Fac = _py7z_io_base()

        class MemIO(Base):
            def __init__(self, lim):
                self.buf = io.BytesIO()
                self.lim = lim

            def write(self, s):
                if self.buf.tell() < self.lim:
                    self.buf.write(s)
                return len(s)

            def read(self, size=None):
                return self.buf.read(size if size is not None else -1)

            def seek(self, off, whence=0):
                return self.buf.seek(off, whence)

            def flush(self):
                pass

            def size(self):
                return self.buf.getbuffer().nbytes

        class F(Fac):
            def __init__(self):
                self.products = {}

            def create(self, filename):
                p = MemIO(limit)
                self.products[filename] = p
                return p

            def get(self, filename):
                p = self.products.get(filename)
                return p.buf.getvalue() if p else b""

        return F()


class _DiskFactory:
    """py7zr：解到磁碟（自己決定安全路徑、重複檔名、進度、取消）。"""

    def __new__(cls, out_dir, overwrite, prog):
        Base, Fac = _py7z_io_base()

        class DiskIO(Base):
            def __init__(self, path, owner, name):
                self.path, self.owner, self.name = path, owner, name
                self.f = open(path, "wb") if path else None
                self.n = 0

            def write(self, s):
                prog.check()
                if self.f:
                    self.f.write(s)
                self.n += len(s)
                prog.add(len(s))
                return len(s)

            def read(self, size=None):
                return b""

            def seek(self, off, whence=0):
                return self.f.seek(off, whence) if self.f else 0

            def flush(self):
                if self.f:
                    self.f.flush()

            def size(self):
                return self.n

            def close(self):
                if self.f and not self.f.closed:
                    self.f.close()
                    self.owner.done.append(self.path)

        class F(Fac):
            def __init__(self):
                self.done, self.errors, self.current, self.open = [], [], "", []

            def create(self, filename):
                self.current = filename
                prog.file(filename)
                rel = safe_rel(filename)
                path = _target(out_dir, rel, overwrite) if rel else None
                if path:
                    os.makedirs(os.path.dirname(path), exist_ok=True)
                p = DiskIO(path, self, filename)
                self.open.append(p)
                return p

            def abort(self):
                for p in self.open:
                    if p.f and not p.f.closed:
                        p.f.close()
                        _rm(p.path)

        return F()


# ====================================================================== TAR 系列、單一檔案壓縮
def _decomp_stream(path, fmt):
    src = _reader_path(path)
    f = open(src, "rb") if isinstance(src, str) else src
    if fmt in ("gz", "tgz"):
        return gzip.GzipFile(fileobj=f)
    if fmt in ("bz2", "tbz2"):
        return bz2.BZ2File(f)
    if fmt in ("xz", "txz"):
        return lzma.LZMAFile(f)
    if fmt in ("zst", "tzst"):
        import zstandard
        return zstandard.ZstdDecompressor().stream_reader(f, read_across_frames=True)
    if fmt == "lz4":
        import lz4.frame
        return lz4.frame.LZ4FrameFile(f)
    return f


class TarReader:
    def __init__(self, path, fmt):
        self.path, self.fmt = path, fmt
        self.comment = ""
        self.encrypted = False
        self._list()

    def _open(self):
        s = _decomp_stream(self.path, self.fmt)
        mode = "r|" if self.fmt == "tzst" else "r:"
        try:
            return tarfile.open(fileobj=s, mode=mode)
        except tarfile.ReadError as e:
            raise EngineError("TAR 檔損壞：%s" % e)

    def _list(self):
        self.infos = {}
        t = self._open()
        try:
            for m in t:
                self.infos[m.name.rstrip("/")] = (m.isdir(), m.size, m.mtime)
        except (tarfile.ReadError, EOFError, OSError, zlib.error, lzma.LZMAError) as e:
            self.broken = str(e)
        finally:
            t.close()

    def entries(self):
        return [dict(name=n, dir=d, size=s if not d else 0, packed=0,
                     mtime=time.strftime("%Y-%m-%d %H:%M", time.localtime(mt)), crc="", encrypted=False, method="tar")
                for n, (d, s, mt) in self.infos.items()]

    def check_password(self, pw):
        return True

    def read(self, name, limit=None):
        t = self._open()
        try:
            for m in t:
                if m.name.rstrip("/") == name and m.isfile():
                    f = t.extractfile(m)
                    return f.read(limit if limit else -1)
        finally:
            t.close()
        raise EngineError("包內找不到：%s" % name)

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        prog = prog or Progress()
        sel = set(_select(self.infos.keys(), members))
        prog.total = sum(self.infos[n][1] for n in sel if not self.infos[n][0])
        done, errors = [], []
        t = self._open()
        try:
            for m in t:
                n = m.name.rstrip("/")
                if n not in sel:
                    continue
                rel = safe_rel(n)
                if not rel:
                    continue
                if m.isdir():
                    os.makedirs(os.path.join(out_dir, rel), exist_ok=True)
                    continue
                if not m.isfile():                # 連結、裝置檔：為了安全不解出
                    continue
                prog.file(n)
                dst = _target(out_dir, rel, overwrite)
                if not dst:
                    continue
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                try:
                    with t.extractfile(m) as src, open(dst, "wb") as w:
                        _copy(src, w, prog)
                    os.utime(dst, (m.mtime, m.mtime))
                    done.append(dst)
                except Cancelled:
                    _rm(dst)
                    raise
                except Exception as e:
                    _rm(dst)
                    errors.append(dict(name=n, error=_err(e)))
                    break
        except (tarfile.ReadError, EOFError, OSError, zlib.error, lzma.LZMAError) as e:
            errors.append(dict(name="（之後的檔案）", error="壓縮資料損壞，後面的檔案無法讀取：%s" % e))
        finally:
            t.close()
        return dict(files=done, errors=errors)

    def test(self, prog=None):
        bad = []
        if getattr(self, "broken", ""):
            bad.append(dict(name="（整包）", error="資料損壞：" + self.broken))
            return bad
        t = self._open()
        try:
            for m in t:
                if m.isfile():
                    f = t.extractfile(m)
                    while f.read(CHUNK):
                        pass
        except Exception as e:
            bad.append(dict(name="（整包）", error=_err(e)))
        finally:
            t.close()
        return bad

    def close(self):
        pass


class SingleReader:
    """GZ／BZ2／XZ／ZST／LZ4 單一檔案。"""

    def __init__(self, path, fmt):
        self.path, self.fmt = path, fmt
        self.comment = ""
        self.encrypted = False
        n = os.path.basename(path)
        n = re.sub(r"\.\d{3,}$", "", n)
        self.inner = re.sub(r"\.(gz|bz2|xz|zst|lz4)$", "", n, flags=re.I) or "資料"
        if fmt == "gz":
            try:                                  # GZip 標頭可能記著原始檔名
                with open(self.path, "rb") as f:
                    h = f.read(512)
                if h[3] & 8:
                    end = h.index(b"\x00", 10)
                    nm = h[10:end].decode("latin-1")
                    if nm:
                        self.inner = os.path.basename(nm)
            except Exception:
                pass

    def entries(self):
        st = os.stat(self.path)
        size = 0
        if self.fmt == "gz":
            try:
                with open(self.path, "rb") as f:
                    f.seek(-4, 2)
                    size = struct.unpack("<I", f.read(4))[0]
            except Exception:
                pass
        return [dict(name=self.inner, dir=False, size=size, packed=st.st_size,
                     mtime=time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)), crc="", encrypted=False,
                     method=self.fmt)]

    def check_password(self, pw):
        return True

    def read(self, name, limit=None):
        with _decomp_stream(self.path, self.fmt) as s:
            return s.read(limit if limit else -1)

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        prog = prog or Progress()
        prog.total = os.path.getsize(self.path) * 3
        dst = _target(out_dir, safe_rel(self.inner), overwrite)
        if not dst:
            return dict(files=[], errors=[])
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        prog.file(self.inner)
        try:
            with _decomp_stream(self.path, self.fmt) as s, open(dst, "wb") as w:
                _copy(s, w, prog)
            return dict(files=[dst], errors=[])
        except Cancelled:
            _rm(dst)
            raise
        except Exception as e:
            _rm(dst)
            return dict(files=[], errors=[dict(name=self.inner, error=_err(e))])

    def test(self, prog=None):
        try:
            with _decomp_stream(self.path, self.fmt) as s:
                while s.read(CHUNK):
                    pass
            return []
        except Exception as e:
            return [dict(name=self.inner, error=_err(e))]

    def close(self):
        pass


# ====================================================================== bsdtar（Windows 內建）：RAR、CAB、ISO、LZH…
class BsdtarReader:
    def __init__(self, path, fmt, password=None):
        self.exe = find_bsdtar()
        if not self.exe:
            raise EngineError("這個格式（%s）需要 7-Zip 引擎" % FORMATS.get(fmt, (fmt,))[0])
        self.path, self.fmt, self.pw = path, fmt, password
        self.comment = ""
        self.encrypted = False
        self._list()

    def _args(self):
        a = [self.exe]
        if self.pw:
            a += ["--passphrase", self.pw]
        return a

    def _list(self):
        r = _run(self._args() + ["-tvf", self.path], timeout=120)
        names = _run(self._args() + ["-tf", self.path], timeout=120)
        if names.returncode != 0:
            err = (names.stderr or b"").decode("utf-8", "replace")
            if "passphrase" in err.lower() or "encrypt" in err.lower():
                self.encrypted = True
                raise PasswordError("需要密碼" if not self.pw else "密碼不正確（或這種加密需要 7-Zip 引擎）")
            raise EngineError("無法讀取（%s）：%s" % (self.fmt.upper(), err.strip()[:300]))
        dec = "mbcs" if os.name == "nt" else "utf-8"          # Windows 的 tar.exe 用系統字碼頁輸出檔名
        nl = names.stdout.decode(dec, "replace").splitlines()
        vl = r.stdout.decode(dec, "replace").splitlines()
        self.infos = {}
        for i, n in enumerate(nl):
            size, mt, d = 0, "", n.endswith("/")
            if i < len(vl):
                m = re.match(r"^(\S+)\s+\S+\s+\S+\s+\S+\s+(\d+)\s+(\w+\s+\d+\s+[\d:]+)\s", vl[i])
                if m:
                    d = d or m.group(1).startswith("d")
                    size, mt = int(m.group(2)), m.group(3)
            self.infos[n.rstrip("/")] = (d, size, mt, n)

    def entries(self):
        return [dict(name=n, dir=d, size=s, packed=0, mtime=mt, crc="", encrypted=self.encrypted, method=self.fmt)
                for n, (d, s, mt, _) in self.infos.items()]

    def check_password(self, pw):
        r = _run([self.exe, "--passphrase", pw, "-xOf", self.path], timeout=600)
        return r.returncode == 0

    def read(self, name, limit=None):
        info = self.infos.get(name)
        if not info:
            raise EngineError("包內找不到：%s" % name)
        r = _run(self._args() + ["-xOf", self.path, info[3]], timeout=300)
        if r.returncode != 0:
            raise EngineError((r.stderr or b"").decode("utf-8", "replace")[:300])
        return r.stdout[:limit] if limit else r.stdout

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        prog = prog or Progress()
        sel = _select(self.infos.keys(), members)
        tmp = tempfile.mkdtemp(prefix="zc-bt-", dir=_tmp_root(out_dir))
        prog.file("（整包解壓縮中）")
        args = self._args() + ["-xf", self.path, "-C", tmp]
        if members:
            args += [self.infos[n][3] for n in sel]
        r = _run(args, timeout=24 * 3600)
        errors = []
        if r.returncode != 0:
            errors.append(dict(name="（部分檔案）", error=(r.stderr or b"").decode("utf-8", "replace").strip()[:400]))
        done = _move_tree(tmp, out_dir, overwrite, prog)
        shutil.rmtree(tmp, ignore_errors=True)
        return dict(files=done, errors=errors)

    def test(self, prog=None):
        r = _run(self._args() + ["-xOf", self.path], timeout=24 * 3600)
        if r.returncode != 0:
            return [dict(name="（整包）", error=(r.stderr or b"").decode("utf-8", "replace").strip()[:300])]
        return []

    def close(self):
        pass


def _tmp_root(out_dir):
    """暫存資料夾放在輸出位置同一顆磁碟（搬移很快）；不能寫就用系統暫存。"""
    try:
        os.makedirs(out_dir, exist_ok=True)
        t = os.path.join(out_dir, ".zc-tmp")
        os.makedirs(t, exist_ok=True)
        return t
    except Exception:
        return None


def _move_tree(src_root, out_dir, overwrite, prog):
    done = []
    for root, dirs, files in os.walk(src_root):
        rel_root = os.path.relpath(root, src_root)
        for d in dirs:
            os.makedirs(os.path.join(out_dir, rel_root, d), exist_ok=True)
        for fn in files:
            rel = os.path.normpath(os.path.join(rel_root, fn))
            dst = _target(out_dir, safe_rel(rel), overwrite)
            if not dst:
                continue
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            if os.path.exists(dst):
                os.remove(dst)
            shutil.move(os.path.join(root, fn), dst)
            prog.add(os.path.getsize(dst))
            done.append(dst)
    tr = os.path.dirname(src_root)
    if os.path.basename(tr) == ".zc-tmp":
        try:
            os.rmdir(tr)
        except OSError:
            pass
    return done


# ====================================================================== RAR（rarfile 需要 UnRAR／7-Zip；沒有就用 bsdtar）
class RarReader:
    def __init__(self, path, password=None):
        import rarfile
        tools = find_rar()
        if tools["unrar"]:
            rarfile.UNRAR_TOOL = tools["unrar"]
        elif find_7z():
            rarfile.SEVENZIP_TOOL = find_7z()
        self.path, self.pw = path, password
        self.comment = ""
        try:
            self.z = rarfile.RarFile(path)
        except rarfile.Error as e:
            raise EngineError("RAR 檔損壞：%s" % e)
        if password:
            self.z.setpassword(password)
        self.map = {i.filename.replace("\\", "/").rstrip("/"): i for i in self.z.infolist()}
        self.comment = self.z.comment or ""

    @property
    def encrypted(self):
        return bool(self.z.needs_password())

    def entries(self):
        return [dict(name=n, dir=i.is_dir(), size=i.file_size, packed=i.compress_size,
                     mtime="%04d-%02d-%02d %02d:%02d" % i.date_time[:5], crc="%08X" % (i.CRC or 0),
                     encrypted=bool(i.needs_password()), method="RAR%s" % (5 if i.extract_version >= 50 else 4))
                for n, i in self.map.items()]

    def check_password(self, pw):
        import rarfile
        files = [i for i in self.map.values() if not i.is_dir()]
        if not files:
            return True
        try:
            with self.z.open(min(files, key=lambda i: i.compress_size), pwd=pw) as f:
                while f.read(CHUNK):
                    pass
            return True
        except (rarfile.Error, Exception):
            return False

    def read(self, name, limit=None):
        with self.z.open(self.map[name]) as f:
            return f.read(limit if limit else -1)

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        import rarfile
        prog = prog or Progress()
        sel = _select(self.map.keys(), members)
        prog.total = sum(self.map[n].file_size for n in sel)
        done, errors = [], []
        for n in sel:
            i = self.map[n]
            rel = safe_rel(n)
            if not rel:
                continue
            if i.is_dir():
                os.makedirs(os.path.join(out_dir, rel), exist_ok=True)
                continue
            prog.file(n)
            dst = _target(out_dir, rel, overwrite)
            if not dst:
                continue
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            try:
                with self.z.open(i) as src, open(dst, "wb") as w:
                    _copy(src, w, prog)
                done.append(dst)
            except (rarfile.PasswordRequired, rarfile.BadRarFile) as e:
                _rm(dst)
                if self.encrypted:
                    raise PasswordError("密碼不正確" if self.pw else "需要密碼")
                errors.append(dict(name=n, error=_err(e)))
            except Cancelled:
                _rm(dst)
                raise
            except Exception as e:
                _rm(dst)
                errors.append(dict(name=n, error=_err(e)))
        return dict(files=done, errors=errors)

    def test(self, prog=None):
        bad = []
        for n, i in self.map.items():
            if i.is_dir():
                continue
            try:
                with self.z.open(i) as f:
                    while f.read(CHUNK):
                        pass
            except Exception as e:
                bad.append(dict(name=n, error=_err(e)))
        return bad

    def close(self):
        self.z.close()


# ====================================================================== ALZ／EGG（KicomAV 外掛）
class KicomReader:
    def __init__(self, path, fmt):
        os.environ.setdefault("KICOMAV_SUPPRESS_WARNINGS", "1")
        import kicomav
        self.kicomav = kicomav
        self.path, self.fmt = path, fmt
        self.comment = ""
        self.encrypted = False
        with kicomav.Scanner() as s:
            _, ents = s.list_archive(path)
        self.infos = {}
        for e in ents:
            if getattr(e, "depth", 0) == 0 or True:
                n = str(getattr(e, "path", "")).replace("\\", "/")
                if n:
                    self.infos[n] = int(getattr(e, "size", 0) or 0)

    def entries(self):
        return [dict(name=n, dir=False, size=s, packed=0, mtime="", crc="", encrypted=False, method=self.fmt)
                for n, s in self.infos.items()]

    def check_password(self, pw):
        return True

    def read(self, name, limit=None):
        with self.kicomav.Scanner() as s:
            data = s.read_archive(self.path, name)
        if data is None:
            raise EngineError("讀取失敗：%s" % name)
        return data[:limit] if limit else data

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        prog = prog or Progress()
        prog.file("（整包解壓縮中）")
        tmp = tempfile.mkdtemp(prefix="zc-kc-", dir=_tmp_root(out_dir))
        with self.kicomav.Scanner() as s:
            s.extract_archive(self.path, tmp)
        for root, _, files in os.walk(tmp):             # KicomAV 會多寫一個紀錄檔
            for fn in files:
                if fn.lower().endswith(".log") and root == tmp:
                    _rm(os.path.join(root, fn))
        done = _move_tree(tmp, out_dir, overwrite, prog)
        shutil.rmtree(tmp, ignore_errors=True)
        return dict(files=done, errors=[])

    def test(self, prog=None):
        return []

    def close(self):
        pass


# ====================================================================== 7-Zip 命令列（有安裝或附帶時優先使用）
class SevenCliReader:
    def __init__(self, path, password=None, fmt=""):
        self.exe = find_7z()
        self.path, self.pw, self.fmt = path, password, fmt
        self.comment = ""
        self._list()

    def _pw(self, pw=None):
        p = pw if pw is not None else self.pw
        return ["-p" + (p or "")]                      # 一定要給 -p，避免 7-Zip 停下來問密碼

    def _list(self):
        r = _run([self.exe, "l", "-slt", "-ba", "-sccUTF-8", "-scsUTF-8"] + self._pw() + [self.path], timeout=600)
        out = r.stdout.decode("utf-8", "replace")
        err = r.stderr.decode("utf-8", "replace")
        if r.returncode != 0 and not out.strip():
            if "Wrong password" in err or "Can not open encrypted archive" in err:
                raise PasswordError("密碼不正確" if self.pw else "需要密碼（檔名也加密了）")
            raise EngineError("無法開啟：" + (err.strip().splitlines() or ["未知錯誤"])[-1])
        self.infos = {}
        cur = {}
        for line in out.splitlines() + [""]:
            if not line.strip():
                if cur.get("Path"):
                    n = cur["Path"].replace("\\", "/")
                    self.infos[n] = cur
                cur = {}
                continue
            if " = " in line:
                k, v = line.split(" = ", 1)
                cur[k.strip()] = v
        self.encrypted = any(v.get("Encrypted") == "+" for v in self.infos.values())

    def entries(self):
        out = []
        for n, v in self.infos.items():
            d = v.get("Folder") == "+" or "D" in v.get("Attributes", "")[:1]
            out.append(dict(name=n, dir=d, size=int(v.get("Size") or 0), packed=int(v.get("Packed Size") or 0),
                            mtime=(v.get("Modified") or "")[:16], crc=v.get("CRC", ""),
                            encrypted=v.get("Encrypted") == "+", method=v.get("Method", "")))
        return out

    def check_password(self, pw):
        files = [n for n, v in self.infos.items() if v.get("Folder") != "+"]
        if not files:
            return True
        small = min(files, key=lambda n: int(self.infos[n].get("Size") or 0))
        r = _run([self.exe, "t", "-y", "-sccUTF-8", "-scsUTF-8"] + self._pw(pw) + [self.path, small], timeout=600)
        return r.returncode == 0

    def read(self, name, limit=None):
        r = _run([self.exe, "e", "-so", "-y", "-scsUTF-8"] + self._pw() + [self.path, name], timeout=600)
        if r.returncode != 0:
            err = r.stderr.decode("utf-8", "replace")
            if "Wrong password" in err:
                raise PasswordError("密碼不正確")
            raise EngineError(err.strip()[-300:])
        return r.stdout[:limit] if limit else r.stdout

    def extract(self, out_dir, members=None, overwrite="rename", prog=None):
        prog = prog or Progress()
        sel = _select(self.infos.keys(), members)
        prog.total = sum(int(self.infos[n].get("Size") or 0) for n in sel)
        tmp = tempfile.mkdtemp(prefix="zc-7z-", dir=_tmp_root(out_dir))
        cmd = [self.exe, "x", "-y", "-bsp1", "-bb0", "-sccUTF-8", "-scsUTF-8", "-o" + tmp] + self._pw() + [self.path]
        if members:
            listfile = os.path.join(tmp, "..", "zc-list-%d.txt" % os.getpid())
            with open(listfile, "w", encoding="utf-8") as f:
                f.write("\n".join(sel))
            cmd.append("@" + os.path.abspath(listfile))
        errors = self._run_progress(cmd, prog)
        done = _move_tree(tmp, out_dir, overwrite, prog)
        shutil.rmtree(tmp, ignore_errors=True)
        if members:
            _rm(os.path.abspath(listfile))
        return dict(files=done, errors=errors)

    def _run_progress(self, cmd, prog):
        p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, creationflags=NO_WINDOW)
        err_lines = []

        def rd_err():
            for line in p.stderr:
                err_lines.append(line.decode("utf-8", "replace").strip())
        th = threading.Thread(target=rd_err, daemon=True)
        th.start()
        buf = b""
        while True:
            if prog.cancel is not None and prog.cancel.is_set():
                p.kill()
                raise Cancelled("已取消")
            c = p.stdout.read(64)
            if not c:
                break
            buf += c
            m = re.findall(rb"(\d+)%", buf[-200:])
            if m and prog.total:
                prog.done = prog.total * int(m[-1]) // 100
                prog._emit()
            buf = buf[-400:]
        p.wait()
        th.join(2)
        if p.returncode in (0, 1):
            return []
        msg = "；".join(x for x in err_lines if x)[-500:]
        if "Wrong password" in msg:
            raise PasswordError("密碼不正確" if self.pw else "需要密碼")
        return [dict(name="（部分檔案）", error=msg or "7-Zip 回報錯誤（代碼 %d）" % p.returncode)]

    def test(self, prog=None):
        r = _run([self.exe, "t", "-y", "-sccUTF-8", "-scsUTF-8"] + self._pw() + [self.path], timeout=24 * 3600)
        if r.returncode == 0:
            return []
        out = r.stdout.decode("utf-8", "replace") + r.stderr.decode("utf-8", "replace")
        if "Wrong password" in out:
            raise PasswordError("密碼不正確")
        bad = [dict(name=m.group(1).strip(), error="資料錯誤") for m in re.finditer(r"ERROR: (?:Data Error|CRC Failed)[^:]*: (.+)", out)]
        return bad or [dict(name="（整包）", error=out.strip().splitlines()[-1] if out.strip() else "測試失敗")]

    def close(self):
        pass


# ====================================================================== 開啟壓縮檔（自動挑引擎）
PY_FORMATS = {"zip", "zipx", "7z", "tar", "tgz", "tbz2", "txz", "tzst", "gz", "bz2", "xz", "zst", "lz4"}


def open_archive(path, password=None, encoding="auto", prefer="auto"):
    fmt = detect(path)
    base = fmt.replace("-sfx", "")
    use7 = find_7z() and (prefer == "7z" or (prefer == "auto" and base not in ("zip", "zipx", "alz", "egg")))
    if base in ("alz", "egg"):
        if not _kicom_ok():
            raise EngineError("ALZ／EGG 需要 KicomAV 外掛")
        r = KicomReader(path, base)
    elif use7 or base in ("wim", "arj") or fmt.endswith("-sfx") and base != "zip":
        if not find_7z():
            raise EngineError("「%s」格式需要 7-Zip 引擎（請到「系統 → 引擎」設定）" % FORMATS.get(base, (base,))[0])
        r = SevenCliReader(path, password, base)
    elif base in ("zip", "zipx"):
        try:
            r = ZipReader(path, password, encoding)
        except EngineError:
            if find_7z():
                r = SevenCliReader(path, password, base)
            else:
                raise
    elif base == "7z":
        r = SevenReader(path, password)
    elif base in ("tar", "tgz", "tbz2", "txz", "tzst"):
        r = TarReader(path, base)
    elif base in ("gz", "bz2", "xz", "zst", "lz4"):
        r = SingleReader(path, base)
    elif base == "rar":
        tools = find_rar()
        if tools["unrar"] or find_7z():
            r = RarReader(path, password)
        else:
            r = BsdtarReader(path, base, password)
    else:
        r = BsdtarReader(path, base, password)
    r.fmt = fmt
    return r


def info(path, password=None, encoding="auto"):
    """列出內容。加密檔名的 7Z 沒密碼時回傳 need_password。"""
    kind, parts = volume_parts(path)
    try:
        r = open_archive(path, password, encoding)
    except PasswordError as e:
        return dict(path=path, fmt=detect(path), need_password=True, error=str(e), entries=[], volumes=len(parts))
    try:
        ents = r.entries()
        return dict(path=path, fmt=r.fmt, fmt_name=FORMATS.get(r.fmt.replace("-sfx", ""), (r.fmt,))[0],
                    encrypted=bool(r.encrypted), comment=r.comment, entries=ents, volumes=len(parts),
                    volume_kind=kind, size=sum(os.path.getsize(p) for p in parts),
                    files=sum(1 for e in ents if not e["dir"]), total=sum(e["size"] for e in ents),
                    engine=r.__class__.__name__.replace("Reader", ""))
    finally:
        r.close()


def check_password(path, pw):
    try:
        r = open_archive(path, pw)
    except (PasswordError, EngineError):
        return False
    try:
        return r.check_password(pw)
    finally:
        r.close()


def needs_password(path):
    try:
        r = open_archive(path)
    except PasswordError:
        return True
    except EngineError:
        return False                    # 損壞或不支援：交給後面的步驟回報
    try:
        return bool(r.encrypted)
    finally:
        r.close()


def extract(path, out_dir, password=None, members=None, overwrite="rename", progress=None, cancel=None,
            encoding="auto"):
    prog = Progress(progress, cancel)
    r = open_archive(path, password, encoding)
    try:
        os.makedirs(out_dir, exist_ok=True)
        res = r.extract(out_dir, members, overwrite, prog)
    finally:
        r.close()
        t = os.path.join(out_dir, ".zc-tmp")
        if os.path.isdir(t):
            shutil.rmtree(t, ignore_errors=True)
    return res


def read_member(path, name, password=None, limit=None, encoding="auto"):
    r = open_archive(path, password, encoding)
    try:
        return r.read(name, limit)
    finally:
        r.close()


def test(path, password=None, progress=None, cancel=None):
    r = open_archive(path, password)
    try:
        return r.test(Progress(progress, cancel))
    finally:
        r.close()


# ====================================================================== 修復取回（損壞包救回完整成員）
def salvage(path, out_dir, password=None, progress=None, cancel=None):
    """損壞的壓縮檔：盡量救回 CRC 正確的完整檔案，回報救不回來的。"""
    prog = Progress(progress, cancel)
    fmt = detect(path).replace("-sfx", "")
    os.makedirs(out_dir, exist_ok=True)
    if fmt in ("zip", "zipx"):
        return _zip_salvage(path, out_dir, password, prog)
    if find_7z():
        r = SevenCliReader(path, password, fmt)
        return r.extract(out_dir, None, "rename", prog)
    try:
        r = open_archive(path, password)
    except PasswordError:
        raise
    except EngineError as e:
        return dict(files=[], errors=[dict(name="（整包）", error=str(e))])
    try:
        if isinstance(r, SevenReader):                 # 7Z 一個一個檔案解，壞的略過
            ok, bad = [], []
            for e in r.entries():
                if e["dir"]:
                    continue
                try:
                    res = r.extract(out_dir, [e["name"]], "rename", prog)
                    ok += res["files"]
                    bad += res["errors"]
                except PasswordError:
                    raise
                except Exception as ex:
                    bad.append(dict(name=e["name"], error=_err(ex)))
            return dict(files=ok, errors=bad)
        return r.extract(out_dir, None, "rename", prog)
    finally:
        r.close()


def _zip_salvage(path, out_dir, password, prog):
    """不靠結尾目錄：從頭掃描每個本機檔頭（PK\\x03\\x04），解得出來而且 CRC 正確的就救回。"""
    data_src = _reader_path(path)
    f = open(data_src, "rb") if isinstance(data_src, str) else data_src
    f.seek(0, 2)
    size = f.tell()
    prog.total = size
    ok, bad = [], []
    pos = 0
    f.seek(0)
    blob_off = 0
    window = b""
    sigs = []
    while True:                                          # 找出所有檔頭位置
        prog.check()
        c = f.read(CHUNK * 4)
        if not c:
            break
        buf = window + c
        start = 0
        while True:
            k = buf.find(b"PK\x03\x04", start)
            if k < 0:
                break
            sigs.append(blob_off - len(window) + k)
            start = k + 1
        window = buf[-3:]
        blob_off += len(c)
    sigs = sorted(set(sigs))
    for idx, off in enumerate(sigs):
        prog.check()
        f.seek(off)
        h = f.read(30)
        if len(h) < 30:
            continue
        (_, ver, flag, method, mt, md, crc, csize, usize, nlen, xlen) = struct.unpack("<4sHHHHHIIIHH", h)
        raw_name = f.read(nlen)
        f.read(xlen)
        name = raw_name.decode("utf-8") if flag & 0x800 else _guess_decode(raw_name)
        if name.endswith("/"):
            continue
        prog.file(name)
        data_start = off + 30 + nlen + xlen
        if flag & 1:
            bad.append(dict(name=name, error="加密的檔案無法用掃描方式救回（請先用正確密碼解壓縮其餘檔案）"))
            continue
        if flag & 8 or csize == 0xFFFFFFFF or (csize == 0 and usize != 0):   # 大小寫在資料後面 → 到下一個檔頭為止
            end = sigs[idx + 1] if idx + 1 < len(sigs) else size
            csize = end - data_start
            exact = False
        else:
            exact = True
        f.seek(data_start)
        comp = f.read(csize)
        try:
            if method == 0:
                out = comp if exact else comp[:usize] if usize else comp
            elif method == 8:
                d = zlib.decompressobj(-15)
                out = d.decompress(comp)
                if not exact and not d.eof:
                    raise EngineError("資料不完整")
                if flag & 8:                          # 資料描述區裡有正確的 CRC
                    tail = d.unused_data
                    if tail[:4] == b"PK\x07\x08":
                        tail = tail[4:]
                    if len(tail) >= 12:
                        crc = struct.unpack("<I", tail[:4])[0]
            elif method == 12:
                out = bz2.decompress(comp)
            elif method == 14:
                props_len = struct.unpack("<H", comp[2:4])[0]
                props = comp[4:4 + props_len]
                filt = lzma._decode_filter_properties(lzma.FILTER_LZMA1, props)
                out = lzma.LZMADecompressor(lzma.FORMAT_RAW, filters=[filt]).decompress(comp[4 + props_len:])
            else:
                bad.append(dict(name=name, error="壓縮法 %d 無法用掃描方式救回" % method))
                continue
            if (zlib.crc32(out) & 0xFFFFFFFF) != crc:
                bad.append(dict(name=name, error="資料校驗（CRC）不符，檔案內容已損壞"))
                continue
            rel = safe_rel(name)
            dst = _target(out_dir, rel, "rename")
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, "wb") as w:
                w.write(out)
            ok.append(dst)
            prog.add(len(comp))
        except Cancelled:
            raise
        except Exception as e:
            bad.append(dict(name=name, error="壓縮資料損壞：%s" % (e or "無法解開")))
    f.close()
    if not sigs:
        bad.append(dict(name="（整包）", error="找不到任何 ZIP 檔頭，這可能不是 ZIP 檔"))
    return dict(files=ok, errors=bad)


def _guess_decode(raw):
    for enc in ("utf-8", "cp950", "gbk", "shift_jis", "cp437"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1")


# ====================================================================== 壓縮
def collect(sources):
    """要壓縮的來源 → [(實際路徑, 包內名稱)]；資料夾連同資料夾名稱一起放進去。"""
    items = []
    for src in sources:
        src = os.path.abspath(src)
        if os.path.isdir(src):
            base = os.path.dirname(src.rstrip("\\/"))
            items.append((src, os.path.relpath(src, base).replace("\\", "/") + "/"))
            for root, dirs, files in os.walk(src):
                dirs.sort()
                for d in dirs:
                    p = os.path.join(root, d)
                    items.append((p, os.path.relpath(p, base).replace("\\", "/") + "/"))
                for fn in sorted(files):
                    p = os.path.join(root, fn)
                    items.append((p, os.path.relpath(p, base).replace("\\", "/")))
        elif os.path.isfile(src):
            items.append((src, os.path.basename(src)))
        else:
            raise EngineError("找不到：%s" % src)
    return items


def default_out_name(sources, fmt):
    ext = FORMATS[fmt][1]
    if len(sources) == 1:
        s = sources[0].rstrip("\\/")
        stem = os.path.basename(s) if os.path.isdir(s) else os.path.splitext(os.path.basename(s))[0]
    else:
        stem = os.path.basename(os.path.dirname(os.path.abspath(sources[0]))) or "壓縮檔"
    return os.path.join(os.path.dirname(os.path.abspath(sources[0].rstrip("\\/"))), stem + ext)


def create(sources, out_path, fmt="zip", level=5, password=None, encrypt_names=False, volume_mb=0,
           progress=None, cancel=None, zip_crypto=False, delete_sources=False):
    """建立壓縮檔。回傳 dict(files=[產生的檔案（分卷時是每一卷）], size)。"""
    if fmt not in FORMATS or not FORMATS[fmt][2] and fmt not in ("rar", "wim"):
        raise EngineError("不支援建立 %s 格式" % fmt)
    items = collect(sources)
    files = [(p, a) for p, a in items if not a.endswith("/")]
    prog = Progress(progress, cancel, total=sum(os.path.getsize(p) for p, _ in files))
    if fmt in ("gz", "bz2", "xz", "zst", "lz4") and (len(files) != 1 or len(sources) != 1):
        raise EngineError("%s 只能壓縮單一個檔案；多個檔案請選 TAR.%s 或 ZIP／7Z" % (fmt.upper(), fmt.upper()))
    if password and not FORMATS[fmt][3]:
        raise EngineError("%s 格式不能加密碼，請改用 ZIP 或 7Z" % FORMATS[fmt][0])
    out_path = os.path.abspath(out_path)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp = out_path + ".zc-part"
    try:
        if fmt == "rar":
            _create_rar(sources, out_path, level, password, encrypt_names, volume_mb, prog)
            parts = _rar_parts(out_path)
            return _done(parts, sources, delete_sources)
        if fmt == "wim" or (zip_crypto and password and fmt == "zip") or (volume_mb and find_7z() and fmt in ("zip", "7z")):
            if not find_7z():
                raise EngineError("這個選項需要 7-Zip 引擎")
            parts = _create_7zcli(sources, out_path, fmt, level, password, encrypt_names, volume_mb, prog, zip_crypto)
            return _done(parts, sources, delete_sources)
        if fmt in ("zip", "zipx"):
            _create_zip(items, tmp, fmt, level, password, prog)
        elif fmt == "7z":
            _create_7z(items, tmp, level, password, encrypt_names, prog)
        elif fmt in ("tar", "tgz", "tbz2", "txz", "tzst"):
            _create_tar(items, tmp, fmt, level, prog)
        else:
            _create_single(files[0][0], tmp, fmt, level, prog)
        if os.path.exists(out_path):
            os.remove(out_path)
        os.replace(tmp, out_path)
        parts = [out_path]
        if volume_mb and volume_mb > 0 and os.path.getsize(out_path) > volume_mb * 1024 * 1024:
            parts = split_file(out_path, int(volume_mb * 1024 * 1024))
        return _done(parts, sources, delete_sources)
    except BaseException:
        _rm(tmp)
        raise


def _done(parts, sources, delete_sources):
    if delete_sources:
        for s in sources:
            if os.path.isdir(s):
                shutil.rmtree(s, ignore_errors=True)
            else:
                _rm(s)
    return dict(files=parts, size=sum(os.path.getsize(p) for p in parts if os.path.isfile(p)))


def split_file(path, size):
    """切成 7-Zip 標準分卷：資料.7z.001、.002…（7-Zip、WinRAR、Bandizip 都能直接開第一卷）。"""
    parts = []
    with open(path, "rb") as f:
        i = 1
        while True:
            c = f.read(size)
            if not c:
                break
            p = "%s.%03d" % (path, i)
            with open(p, "wb") as w:
                w.write(c)
            parts.append(p)
            i += 1
    os.remove(path)
    return parts


def _zip_level(level):
    return max(0, min(9, int(level)))


def _create_zip(items, out, fmt, level, password, prog):
    import pyzipper
    method = zipfile.ZIP_STORED if int(level) == 0 else (zipfile.ZIP_LZMA if fmt == "zipx" else zipfile.ZIP_DEFLATED)
    if password:
        z = pyzipper.AESZipFile(out, "w", compression=method, compresslevel=_zip_level(level) if method == 8 else None,
                                encryption=pyzipper.WZ_AES)
        z.setpassword(password.encode("utf-8"))
        z.setencryption(pyzipper.WZ_AES, nbits=256)
    else:
        z = zipfile.ZipFile(out, "w", compression=method, compresslevel=_zip_level(level) if method == 8 else None,
                            allowZip64=True)
    with z:
        for p, arc in items:
            prog.file(arc)
            if arc.endswith("/"):
                z.writestr(arc, b"")
                continue
            if password:                     # pyzipper 的 AES 只支援整檔寫入
                z.write(p, arc)
                prog.add(os.path.getsize(p))
            else:
                zi = zipfile.ZipInfo.from_file(p, arc)
                zi.compress_type = method
                if method == 8:
                    zi._compresslevel = _zip_level(level)
                with open(p, "rb") as src, z.open(zi, "w", force_zip64=os.path.getsize(p) > 0x7FFF0000) as w:
                    _copy(src, w, prog)


def _create_7z(items, out, level, password, encrypt_names, prog):
    import py7zr
    filters = [{"id": py7zr.FILTER_LZMA2, "preset": max(0, min(9, int(level)))}] if int(level) > 0 else \
        [{"id": py7zr.FILTER_COPY}]
    if password:
        filters.append({"id": py7zr.FILTER_CRYPTO_AES256_SHA256})
    with py7zr.SevenZipFile(out, "w", filters=filters, password=password or None,
                            header_encryption=bool(password and encrypt_names)) as z:
        for p, arc in items:
            prog.file(arc)
            if arc.endswith("/"):
                z.write(p, arc.rstrip("/"))
                continue
            z.write(p, arc)
            prog.add(os.path.getsize(p))


class _CountReader(io.RawIOBase):
    def __init__(self, f, prog):
        super().__init__()
        self.f, self.prog = f, prog

    def readable(self):
        return True

    def read(self, n=-1):
        self.prog.check()
        c = self.f.read(n)
        self.prog.add(len(c))
        return c


def _create_tar(items, out, fmt, level, prog):
    lv = max(1, min(9, int(level) or 1))
    if fmt == "tzst":
        import zstandard
        raw = open(out, "wb")
        zw = zstandard.ZstdCompressor(level=max(1, min(19, lv * 2))).stream_writer(raw)
        t = tarfile.open(fileobj=zw, mode="w|", format=tarfile.PAX_FORMAT)
    else:
        mode = {"tar": "w", "tgz": "w:gz", "tbz2": "w:bz2", "txz": "w:xz"}[fmt]
        kw = {} if fmt == "tar" else ({"preset": lv} if fmt == "txz" else {"compresslevel": lv})
        t = tarfile.open(out, mode, format=tarfile.PAX_FORMAT, **kw)
        zw = raw = None
    try:
        for p, arc in items:
            prog.file(arc)
            ti = t.gettarinfo(p, arcname=arc.rstrip("/"))
            if arc.endswith("/"):
                t.addfile(ti)
            else:
                with open(p, "rb") as f:
                    t.addfile(ti, _CountReader(f, prog))
    finally:
        t.close()
        if zw is not None:
            zw.close()
        if raw is not None and not raw.closed:
            raw.close()


def _create_single(src, out, fmt, level, prog):
    lv = max(1, min(9, int(level) or 1))
    with open(src, "rb") as f:
        if fmt == "gz":
            w = gzip.GzipFile(filename=os.path.basename(src), mode="wb", compresslevel=lv, fileobj=open(out, "wb"))
        elif fmt == "bz2":
            w = bz2.BZ2File(out, "wb", compresslevel=lv)
        elif fmt == "xz":
            w = lzma.LZMAFile(out, "wb", preset=lv)
        elif fmt == "zst":
            import zstandard
            w = zstandard.ZstdCompressor(level=max(1, min(19, lv * 2))).stream_writer(open(out, "wb"))
        else:
            import lz4.frame
            w = lz4.frame.LZ4FrameFile(out, "wb", compression_level=lv)
        try:
            _copy(f, w, prog)
        finally:
            w.close()
            if fmt == "gz":
                w.fileobj.close() if getattr(w, "fileobj", None) and not w.fileobj.closed else None


def _create_7zcli(sources, out, fmt, level, password, encrypt_names, volume_mb, prog, zip_crypto):
    exe = find_7z()
    t = {"zip": "zip", "7z": "7z", "wim": "wim"}[fmt]
    if os.path.exists(out):
        os.remove(out)
    cmd = [exe, "a", "-t" + t, "-mx=%d" % int(level), "-y", "-bsp1", "-sccUTF-8", "-scsUTF-8", out] + list(sources)
    if password:
        cmd.insert(4, "-p" + password)
        if fmt == "zip":
            cmd.insert(4, "-mem=" + ("ZipCrypto" if zip_crypto else "AES256"))
        if fmt == "7z" and encrypt_names:
            cmd.insert(4, "-mhe=on")
    if volume_mb:
        cmd.insert(4, "-v%dk" % int(volume_mb * 1024))
    r = SevenCliReader.__new__(SevenCliReader)
    errs = SevenCliReader._run_progress(r, cmd, prog)
    if errs:
        raise EngineError(errs[0]["error"])
    if volume_mb:
        return volume_parts(out + ".001")[1]
    return [out]


def _create_rar(sources, out, level, password, encrypt_names, volume_mb, prog):
    exe = find_rar()["rar"]
    if not exe:
        raise EngineError("建立 RAR 需要安裝 WinRAR（RAR 是 WinRAR 的專屬格式）。可以改選 7Z 或 ZIP。")
    cmd = [exe, "a", "-ep1", "-idq", "-y", "-m%d" % min(5, max(0, round(int(level) * 5 / 9)))]
    if password:
        cmd.append(("-hp" if encrypt_names else "-p") + password)
    if volume_mb:
        cmd.append("-v%dk" % int(volume_mb * 1024))
    cmd += [out] + [s.rstrip("\\/") for s in sources]
    prog.file("（WinRAR 壓縮中）")
    r = _run(cmd, timeout=24 * 3600)
    if r.returncode != 0:
        raise EngineError("WinRAR 壓縮失敗：%s" % (r.stderr or r.stdout).decode("cp950", "replace")[-300:])


def _rar_parts(out):
    if os.path.isfile(out):
        return [out]
    stem = out[:-4] if out.lower().endswith(".rar") else out
    k, parts = 1, []
    while True:
        cand = [p for p in ("%s.part%d.rar" % (stem, k), "%s.part%02d.rar" % (stem, k), "%s.part%03d.rar" % (stem, k))
                if os.path.isfile(p)]
        if not cand:
            break
        parts.append(cand[0])
        k += 1
    return parts


# ====================================================================== 轉換、ZIP 內容編輯
def convert(src, out_path, fmt, password=None, new_password=None, level=5, encrypt_names=False, volume_mb=0,
            progress=None, cancel=None, keep_temp=None):
    """格式轉換：先解到暫存資料夾，再壓成新格式（例如 RAR → 7Z、舊 ZIP → 新 ZIP（UTF-8 檔名））。"""
    tmp = tempfile.mkdtemp(prefix="zc-conv-", dir=_tmp_root(os.path.dirname(os.path.abspath(out_path))))
    try:
        def p1(d, t, n):
            if progress:
                progress(d // 2, t, "解開：" + n)
        res = extract(src, tmp, password, progress=p1, cancel=cancel)
        if res["errors"]:
            raise EngineError("來源有損壞的檔案，無法完整轉換：%s" % res["errors"][0]["error"])
        if keep_temp:
            keep_temp(tmp)
        tops = [os.path.join(tmp, n) for n in sorted(os.listdir(tmp))]
        if not tops:
            raise EngineError("來源是空的壓縮檔")

        def p2(d, t, n):
            if progress:
                progress(t // 2 + d // 2 if t else 0, t, "壓縮：" + n)
        return create(tops, out_path, fmt, level, new_password, encrypt_names, volume_mb, p2, cancel)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        tr = os.path.dirname(tmp)
        if os.path.basename(tr) == ".zc-tmp":
            try:
                os.rmdir(tr)
            except OSError:
                pass


def zip_edit(path, password=None, add=None, add_to="", delete=None, rename=None, mkdir=None, encoding="auto"):
    """ZIP／ZIPX 內容編輯：加入檔案、刪除、改名、新增資料夾。改完寫回原檔（先寫暫存檔，成功才取代）。
    add：[本機路徑]；add_to：放進包內哪個資料夾；delete：[包內名稱（資料夾含底下全部）]；rename：{舊: 新}"""
    _patch_zip_methods()
    import pyzipper
    fmt = detect(path)
    if fmt not in ("zip", "zipx"):
        raise EngineError("內容編輯只支援 ZIP／ZIPX；其他格式請先「格式轉換」成 ZIP")
    if volume_parts(path)[0]:
        raise EngineError("分卷壓縮檔不能直接編輯，請先合併或轉換")
    src = ZipReader(path, password, encoding)
    delete = [d.rstrip("/") for d in (delete or [])]
    rename = {k.rstrip("/"): v.rstrip("/") for k, v in (rename or {}).items()}
    tmp = path + ".zc-edit"
    enc = src.encrypted
    if enc and not password:
        src.close()
        raise PasswordError("這個 ZIP 有加密，編輯前要先輸入密碼")
    if enc:
        out = pyzipper.AESZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, encryption=pyzipper.WZ_AES)
        out.setpassword(password.encode("utf-8"))
    else:
        out = zipfile.ZipFile(tmp, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True)
    names = set()
    try:
        with out:
            for n, info in src.map.items():
                nn = n.rstrip("/")
                if any(nn == d or nn.startswith(d + "/") for d in delete):
                    continue
                new = nn
                for old, nw in rename.items():
                    if nn == old or nn.startswith(old + "/"):
                        new = nw + nn[len(old):]
                        break
                arc = new + ("/" if info.is_dir() else "")
                if arc in names:
                    continue
                names.add(arc)
                zi = zipfile.ZipInfo(arc, info.date_time)
                zi.compress_type = zipfile.ZIP_STORED if info.is_dir() else (
                    info.compress_type if info.compress_type in (0, 8, 12, 14) else zipfile.ZIP_DEFLATED)
                zi.external_attr = info.external_attr
                if info.is_dir():
                    out.writestr(zi, b"")
                else:
                    with src._open(info) as f:
                        out.writestr(zi, f.read())
            base = add_to.strip("/")
            for d in mkdir or []:
                arc = "/".join(x for x in (base, d.strip("/")) if x) + "/"
                if arc not in names:
                    out.writestr(zipfile.ZipInfo(arc, time.localtime()[:6]), b"")
                    names.add(arc)
            if add:
                for p, a in collect(add):
                    arc = "/".join(x for x in (base, a) if x)
                    if arc in names:
                        arc = _dedupe_arc(arc, names)
                    names.add(arc)
                    if a.endswith("/"):
                        out.writestr(zipfile.ZipInfo(arc, time.localtime(os.path.getmtime(p))[:6]), b"")
                    else:
                        out.write(p, arc)
    except BaseException:
        src.close()
        _rm(tmp)
        raise
    src.close()
    os.replace(tmp, path)
    return dict(path=path, entries=len(names))


def _dedupe_arc(arc, names):
    stem, ext = os.path.splitext(arc)
    k = 2
    while "%s (%d)%s" % (stem, k, ext) in names:
        k += 1
    return "%s (%d)%s" % (stem, k, ext)


def match_filter(name, include="", exclude=""):
    """篩選：以分號分隔的萬用字元，例如 *.jpg;*.png。"""
    n = os.path.basename(name).lower()
    inc = [x.strip().lower() for x in re.split(r"[;,，；\s]+", include or "") if x.strip()]
    exc = [x.strip().lower() for x in re.split(r"[;,，；\s]+", exclude or "") if x.strip()]
    if inc and not any(fnmatch.fnmatch(n, p) for p in inc):
        return False
    if exc and any(fnmatch.fnmatch(n, p) for p in exc):
        return False
    return True
