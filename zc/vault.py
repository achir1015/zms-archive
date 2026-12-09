"""密碼庫：常用密碼、壓縮時產生的新密碼、解壓縮成功自動收錄的密碼。

* 密碼在資料庫裡是加密的（Fernet／AES-128-CBC＋HMAC，金鑰在這台電腦的資料夾 vault.key）。
  加密包要自動試密碼，所以必須能還原；資料庫備份檔外流也看不到明碼。
* 換電腦：「加密匯出」用使用者自訂的匯出密碼（PBKDF2-SHA256 39 萬次）加密成 .zcpw 檔，到新電腦「匯入」。
* 試密碼順序：收藏 → 成功次數多 → 最近用過 → 其他；密碼比對全部在本機完成，不會傳到網路。
"""
import base64
import hashlib
import json
import os
import secrets
import string
import time

from cryptography.fernet import Fernet, InvalidToken
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

_fernet = None


def _key_file():
    from .settings import data_dir
    return os.path.join(data_dir(), "vault.key")


def fernet():
    global _fernet
    if _fernet is None:
        p = _key_file()
        if not os.path.isfile(p):
            with open(p, "wb") as f:
                f.write(Fernet.generate_key())
        with open(p, "rb") as f:
            _fernet = Fernet(f.read().strip())
    return _fernet


def enc(pw):
    return fernet().encrypt(pw.encode("utf-8")).decode("ascii")


def dec(token):
    try:
        return fernet().decrypt(token.encode("ascii")).decode("utf-8")
    except (InvalidToken, ValueError):
        return None


def fingerprint(pw):
    """找重複用（加鹽雜湊，從指紋推不回密碼）。"""
    fernet()
    with open(_key_file(), "rb") as f:
        salt = hashlib.sha256(b"zc-fp" + f.read().strip()).digest()
    return hashlib.sha256(salt + pw.encode("utf-8")).hexdigest()


def generate(length=16, symbols=True, avoid_similar=True):
    """產生新密碼：大小寫、數字（可選符號），排除容易看錯的 0O1lI。"""
    letters = string.ascii_letters + string.digits
    if avoid_similar:
        letters = "".join(c for c in letters if c not in "0O1lI")
    pool = letters + ("!@#$%^&*-_=+?" if symbols else "")
    length = max(8, min(64, int(length or 16)))
    while True:
        pw = "".join(secrets.choice(pool) for _ in range(length))
        if any(c.islower() for c in pw) and any(c.isupper() for c in pw) and any(c.isdigit() for c in pw):
            return pw


def strength(pw):
    """密碼強度 0～4。"""
    score = 0
    if len(pw) >= 8:
        score += 1
    if len(pw) >= 12:
        score += 1
    kinds = sum([any(c.islower() for c in pw), any(c.isupper() for c in pw), any(c.isdigit() for c in pw),
                 any(not c.isalnum() for c in pw)])
    score += 1 if kinds >= 3 else 0
    score += 1 if kinds == 4 and len(pw) >= 12 else 0
    return min(4, score)


# ====================================================================== 匯出／匯入（換電腦）
def _kdf(password, salt):
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=390000)
    return base64.urlsafe_b64encode(kdf.derive(password.encode("utf-8")))


def export_blob(rows, password):
    if len(password or "") < 6:
        raise ValueError("匯出密碼至少 6 個字")
    salt = os.urandom(16)
    data = json.dumps(dict(app="ZMSArchive", ver=1, at=time.strftime("%Y-%m-%d %H:%M:%S"), items=rows),
                      ensure_ascii=False).encode("utf-8")
    tok = Fernet(_kdf(password, salt)).encrypt(data)
    return json.dumps(dict(format="zms-archive-passwords", ver=1, salt=base64.b64encode(salt).decode(),
                           data=tok.decode("ascii")), ensure_ascii=False)


def import_blob(text, password):
    try:
        o = json.loads(text)
        if o.get("format") != "zms-archive-passwords":
            raise ValueError
        salt = base64.b64decode(o["salt"])
    except Exception:
        raise ValueError("不是資料助秘密碼庫的匯出檔（.zcpw）")
    try:
        data = Fernet(_kdf(password, salt)).decrypt(o["data"].encode("ascii"))
    except InvalidToken:
        raise ValueError("匯出密碼不正確")
    return json.loads(data.decode("utf-8"))["items"]
