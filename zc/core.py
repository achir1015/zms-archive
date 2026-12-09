"""服務層：登入與權限、使用者、操作紀錄、公司設定、密碼庫、任務紀錄、工作流程、掃毒紀錄、特殊壓縮紀錄。

所有規則都在服務層檢查（畫面只負責顯示），背景任務、工作流程排程器也共用同一套。
"""
import datetime
import json

from . import passwords
from .seed import FUNC_NAMES, FUNCS, LEVEL_NAMES, ROLES


class BizError(Exception):
    """可以直接顯示給使用者看的錯誤。"""


class Base:
    def __init__(self, db):
        self.db = db
        self.user = None
        self.perms = {}

    # ================================================================ 登入、權限、紀錄
    @property
    def uid(self):
        return self.user["uid"] if self.user else ""

    def has_users(self) -> bool:
        return bool(self.db.value("SELECT COUNT(*) FROM sys_user"))

    def login(self, uid, pw):
        u = self.db.row("SELECT * FROM sys_user WHERE uid=%s", ((uid or "").strip(),))
        if not u or not passwords.verify(pw, u["pw_hash"]):
            self.db.exec("INSERT INTO sys_audit_log (uid, action, detail) VALUES (%s, 'login_fail', '')", (uid or "",))
            raise BizError("帳號或密碼錯誤")
        if not u["active"]:
            raise BizError("此帳號已停用，請洽系統管理員")
        self.user = u
        self.perms = {r["func"]: r["lvl"] for r in self.db.rows("SELECT func, lvl FROM sys_user_perm WHERE uid=%s",
                                                                 (u["uid"],))}
        self.db.exec("UPDATE sys_user SET last_login=NOW() WHERE uid=%s", (u["uid"],))
        self.log("login", u["uid"])
        return u

    def logout(self):
        if self.user:
            self.log("logout", self.uid)
        self.user, self.perms = None, {}

    def level(self, func) -> int:
        if not self.user:
            return 0
        if self.user["is_admin"]:
            return 2
        return int(self.perms.get(func, 0))

    def can(self, func, lvl=1) -> bool:
        return self.level(func) >= lvl

    def need(self, func, lvl=2):
        if not self.can(func, lvl):
            raise BizError("您沒有「%s」的%s權限" % (FUNC_NAMES.get(func, func), LEVEL_NAMES.get(lvl, "")))

    def log(self, action, target="", detail=""):
        try:
            self.db.exec("INSERT INTO sys_audit_log (uid, action, target, detail) VALUES (%s, %s, %s, %s)",
                         (self.uid, action, str(target)[:80], str(detail)[:1000]))
        except Exception:
            pass

    # ================================================================ 使用者
    def users(self):
        rows = self.db.rows("SELECT uid, name, role, dept, is_admin, active, demo, last_login FROM sys_user ORDER BY demo, uid")
        perms = self.db.rows("SELECT uid, func, lvl FROM sys_user_perm")
        for u in rows:
            u["perms"] = {p["func"]: p["lvl"] for p in perms if p["uid"] == u["uid"]}
        return rows

    def user_options(self):
        return [(r["uid"], r["name"]) for r in
                self.db.rows("SELECT uid, name FROM sys_user WHERE active=1 ORDER BY uid")]

    def create_first_admin(self, uid, name, pw):
        if self.has_users():
            raise BizError("系統已有使用者")
        self._check_new_password(pw)
        self._insert_user(uid, name, pw, "系統管理員", True)

    def save_user(self, uid, name, role, is_admin, active, perms, pw=None, is_new=False, dept=""):
        self.need("SYS")
        uid = (uid or "").strip()
        if not uid or not (name or "").strip():
            raise BizError("帳號與姓名必填")
        if is_new:
            if self.db.value("SELECT 1 FROM sys_user WHERE uid=%s", (uid,)):
                raise BizError("帳號 %s 已存在" % uid)
            self._check_new_password(pw)
            self._insert_user(uid, name, pw, role, is_admin, perms, dept)
        else:
            if uid == self.uid and (not is_admin or not active) and self.user["is_admin"]:
                raise BizError("不能取消自己的管理員身分或停用自己")
            if (not is_admin or not active) and not self.db.value(
                    "SELECT COUNT(*) FROM sys_user WHERE is_admin=1 AND active=1 AND uid<>%s", (uid,)):
                raise BizError("至少要保留一位啟用中的系統管理員")
            self.db.exec("UPDATE sys_user SET name=%s, role=%s, dept=%s, is_admin=%s, active=%s WHERE uid=%s",
                         (name.strip(), role, dept or "", int(bool(is_admin)), int(bool(active)), uid))
            self._write_perms(uid, perms)
            if pw:
                self._check_new_password(pw)
                self.db.exec("UPDATE sys_user SET pw_hash=%s WHERE uid=%s", (passwords.make(pw), uid))
        self.log("user_save", uid, json.dumps({"role": role, "admin": bool(is_admin), "perms": perms},
                                               ensure_ascii=False))

    def _insert_user(self, uid, name, pw, role, is_admin, perms=None, dept=""):
        uid = (uid or "").strip()
        if not uid:
            raise BizError("請輸入帳號")
        self.db.exec("INSERT INTO sys_user (uid, name, pw_hash, role, dept, is_admin) VALUES (%s, %s, %s, %s, %s, %s)",
                     (uid, (name or uid).strip(), passwords.make(pw), role, dept or "", int(bool(is_admin))))
        self._write_perms(uid, perms if perms is not None else ROLES.get(role, {}))

    def _write_perms(self, uid, perms):
        self.db.exec("DELETE FROM sys_user_perm WHERE uid=%s", (uid,))
        self.db.exec_many("INSERT INTO sys_user_perm (uid, func, lvl) VALUES (%s, %s, %s)",
                          [(uid, f, int((perms or {}).get(f, 0))) for f, _, _ in FUNCS])

    @staticmethod
    def _check_new_password(pw):
        if len(pw or "") < 6:
            raise BizError("密碼至少 6 個字")

    def change_password(self, old, new):
        if not passwords.verify(old, self.db.value("SELECT pw_hash FROM sys_user WHERE uid=%s", (self.uid,))):
            raise BizError("舊密碼不正確")
        self._check_new_password(new)
        self.db.exec("UPDATE sys_user SET pw_hash=%s WHERE uid=%s", (passwords.make(new), self.uid))
        self.log("password", self.uid)

    def delete_user(self, uid):
        self.need("SYS")
        if uid == self.uid:
            raise BizError("不能刪除自己")
        if self.db.value("SELECT 1 FROM sys_audit_log WHERE uid=%s AND action NOT IN ('login','logout','login_fail') "
                         "LIMIT 1", (uid,)):
            raise BizError("此帳號已有操作紀錄，請改為「停用」以保留稽核軌跡")
        self.db.exec("DELETE FROM sys_user_perm WHERE uid=%s", (uid,))
        self.db.exec("DELETE FROM sys_user WHERE uid=%s", (uid,))
        self.log("user_delete", uid)

    def audit(self, limit=500, uid="", target=""):
        where, args = [], []
        if uid:
            where.append("uid=%s")
            args.append(uid)
        if target:
            where.append("target LIKE %s")
            args.append("%" + target + "%")
        sql = "SELECT * FROM sys_audit_log%s ORDER BY id DESC LIMIT %%s" % (
            (" WHERE " + " AND ".join(where)) if where else "")
        return self.db.rows(sql, tuple(args) + (limit,))



    # ================================================================ 公司設定、個人偏好
    def company(self):
        return self.db.row("SELECT * FROM sys_company WHERE id=1") or {}

    def options(self):
        from .seed import DEFAULT_OPTIONS
        c = self.company()
        try:
            o = json.loads(c.get("options") or "{}")
        except ValueError:
            o = {}
        return dict(DEFAULT_OPTIONS, **o)

    def save_company(self, name=None, out_dir=None, options=None):
        self.need("SYS")
        vals = {}
        if name is not None:
            vals["name"] = (name or "").strip()[:120]
        if out_dir is not None:
            vals["out_dir"] = (out_dir or "").strip()[:400]
        if options is not None:
            o = self.options()
            o.update({k: v for k, v in options.items() if k in o})
            vals["options"] = json.dumps(o, ensure_ascii=False)
        if vals:
            self.db.exec("UPDATE sys_company SET %s WHERE id=1" % ", ".join("%s=%%s" % k for k in vals),
                         tuple(vals.values()))
        self.log("company", "", json.dumps({k: v for k, v in vals.items()}, ensure_ascii=False)[:900])

    def save_scan_policy(self, options):
        """掃毒政策：防毒中心維護等級即可修改。"""
        self.need("SCAN", 2)
        keys = ("scan_before_compress", "scan_before_extract", "scan_after_extract", "block_suspicious", "engines")
        o = self.options()
        o.update({k: options[k] for k in keys if k in options})
        self.db.exec("UPDATE sys_company SET options=%s WHERE id=1", (json.dumps(o, ensure_ascii=False),))
        self.log("scan_policy", "", json.dumps({k: o[k] for k in keys}, ensure_ascii=False))
        return o

    def out_dir(self):
        """匯出檔案（密碼庫匯出、報表）的資料夾：文件\\資料助秘壓縮管理。"""
        import os
        d = (self.company().get("out_dir") or "").strip()
        if not d:
            docs = os.path.join(os.path.expanduser("~"), "Documents")
            od = os.path.join(os.path.expanduser("~"), "OneDrive", "Documents")
            if os.path.isdir(od) and not os.path.isdir(docs):
                docs = od
            d = os.path.join(docs, "資料助秘壓縮管理")
        os.makedirs(d, exist_ok=True)
        return d

    def pref(self, patch=None):
        r = self.db.row("SELECT data FROM zc_pref WHERE uid=%s", (self.uid,))
        cur = json.loads(r["data"]) if r and r["data"] else {}
        if patch:
            cur.update(patch)
            self.db.exec("REPLACE INTO zc_pref (uid, data) VALUES (%s, %s)", (self.uid, json.dumps(cur, ensure_ascii=False)))
        return cur

    # ================================================================ 這台電腦記住我
    def remember_token(self):
        import hashlib
        import secrets
        tok = secrets.token_urlsafe(24)
        self.db.exec("UPDATE sys_user SET remember=%s WHERE uid=%s", (hashlib.sha256(tok.encode()).hexdigest(), self.uid))
        return tok

    def login_token(self, uid, tok):
        import hashlib
        u = self.db.row("SELECT * FROM sys_user WHERE uid=%s", (uid or "",))
        if not u or not tok or not u["active"] or u["remember"] != hashlib.sha256(tok.encode()).hexdigest():
            raise BizError("自動登入已失效，請重新登入")
        self.user = u
        self.perms = {r["func"]: r["lvl"] for r in self.db.rows("SELECT func, lvl FROM sys_user_perm WHERE uid=%s",
                                                                 (u["uid"],))}
        self.db.exec("UPDATE sys_user SET last_login=NOW() WHERE uid=%s", (u["uid"],))
        self.log("login_auto", u["uid"])
        return u

    def forget_token(self):
        self.db.exec("UPDATE sys_user SET remember='' WHERE uid=%s", (self.uid,))

    # ================================================================ 密碼庫
    def _pw_scope(self):
        """看得到的密碼：自己的＋全公司共用的。"""
        return "(owner=%s OR owner='')", (self.uid,)

    def pw_list(self, q="", category=""):
        from . import vault
        self.need("PWD", 1)
        w, a = self._pw_scope()
        where, args = [w], list(a)
        if category:
            where.append("category=%s")
            args.append(category)
        if q:
            where.append("(label LIKE %s OR archive LIKE %s OR category LIKE %s)")
            args += ["%" + q + "%"] * 3
        rows = self.db.rows("SELECT * FROM zc_password WHERE %s ORDER BY favorite DESC, hit_count DESC, "
                            "last_used DESC, id DESC" % " AND ".join(where), tuple(args))
        out = []
        for r in rows:
            pw = vault.dec(r["secret"]) or ""
            out.append(dict(id=r["id"], label=r["label"], category=r["category"], favorite=bool(r["favorite"]),
                            source=r["source"], archive=r["archive"], use_count=r["use_count"], hit_count=r["hit_count"],
                            last_used=r["last_used"].strftime("%Y-%m-%d %H:%M") if r["last_used"] else "",
                            created_at=r["created_at"].strftime("%Y-%m-%d"), shared=r["owner"] == "",
                            mine=r["owner"] == self.uid, masked=_mask_pw(pw), length=len(pw),
                            strength=vault.strength(pw), demo=bool(r["demo"])))
        return out

    def pw_categories(self):
        w, a = self._pw_scope()
        cats = [r["category"] for r in self.db.rows("SELECT category, COUNT(*) n FROM zc_password WHERE %s "
                                                    "GROUP BY category ORDER BY n DESC" % w, a)]
        for c in ("一般", "工作", "客戶", "個人", "下載", "自動收錄"):
            if c not in cats:
                cats.append(c)
        return cats

    def _pw_row(self, pid):
        r = self.db.row("SELECT * FROM zc_password WHERE id=%s", (pid,))
        if not r or (r["owner"] not in ("", self.uid)):
            raise BizError("找不到這筆密碼")
        if r["owner"] == "" and not self.can("PWD", 2):
            raise BizError("全公司共用的密碼需要「密碼庫」維護權限才能修改")
        return r

    def pw_reveal(self, pid):
        from . import vault
        self.need("PWD", 1)
        r = self.db.row("SELECT * FROM zc_password WHERE id=%s", (pid,))
        if not r or r["owner"] not in ("", self.uid):
            raise BizError("找不到這筆密碼")
        self.log("pw_reveal", r["label"] or str(pid))
        return vault.dec(r["secret"]) or ""

    def pw_save(self, pid=None, password=None, label="", category="一般", favorite=False, shared=False,
                source="manual", archive=""):
        """新增或修改；同一個密碼已存在就更新那一筆（不重複存）。回傳 id。"""
        from . import vault
        self.need("PWD", 1)
        owner = "" if shared else self.uid
        if shared and not self.can("PWD", 2):
            raise BizError("新增全公司共用密碼需要「密碼庫」維護權限")
        if pid:
            r = self._pw_row(pid)
            vals = dict(label=(label or "")[:120], category=(category or "一般")[:40], favorite=int(bool(favorite)))
            if password:
                vals.update(secret=vault.enc(password), fp=vault.fingerprint(password))
            if self.can("PWD", 2) or r["owner"] == self.uid:
                vals["owner"] = owner if self.can("PWD", 2) else r["owner"]
            self.db.exec("UPDATE zc_password SET %s WHERE id=%%s" % ", ".join("%s=%%s" % k for k in vals),
                         tuple(vals.values()) + (pid,))
            self.log("pw_save", label or str(pid))
            return pid
        if not password:
            raise BizError("請輸入密碼")
        fp = vault.fingerprint(password)
        old = self.db.row("SELECT id FROM zc_password WHERE fp=%s AND owner IN (%s, '') ORDER BY owner DESC LIMIT 1",
                          (fp, self.uid))
        if old:
            if label:
                self.db.exec("UPDATE zc_password SET label=IF(label='', %s, label), archive=IF(%s<>'', %s, archive) "
                             "WHERE id=%s", (label[:120], archive, archive[:300], old["id"]))
            return old["id"]
        pid = self.db.exec("INSERT INTO zc_password (owner, secret, fp, label, category, favorite, source, archive) "
                           "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                           (owner, vault.enc(password), fp, (label or "")[:120], (category or "一般")[:40],
                            int(bool(favorite)), source, (archive or "")[:300]))
        self.log("pw_add", label or "", source)
        return pid

    def pw_delete(self, ids):
        self.need("PWD", 1)
        n = 0
        for pid in ids or []:
            r = self._pw_row(pid)
            self.db.exec("DELETE FROM zc_password WHERE id=%s", (r["id"],))
            n += 1
        self.log("pw_delete", "", "%d 筆" % n)
        return n

    def pw_favorite(self, pid, on):
        self._pw_row(pid)
        self.db.exec("UPDATE zc_password SET favorite=%s WHERE id=%s", (int(bool(on)), pid))

    def pw_candidates(self, limit=500):
        """自動試密碼用：[(id, 密碼)]，收藏 → 成功多 → 最近用過。"""
        from . import vault
        w, a = self._pw_scope()
        rows = self.db.rows("SELECT id, secret FROM zc_password WHERE %s ORDER BY favorite DESC, hit_count DESC, "
                            "last_used DESC, id DESC LIMIT %%s" % w, a + (limit,))
        out = []
        for r in rows:
            p = vault.dec(r["secret"])
            if p:
                out.append((r["id"], p))
        return out

    def pw_used(self, ids_tried, hit_id=None, archive=""):
        if ids_tried:
            self.db.exec("UPDATE zc_password SET use_count=use_count+1 WHERE id IN (%s)" % ",".join(
                str(int(i)) for i in ids_tried))
        if hit_id:
            self.db.exec("UPDATE zc_password SET hit_count=hit_count+1, last_used=NOW(), archive=%s WHERE id=%s",
                         ((archive or "")[:300], hit_id))

    def pw_export(self, password, ids=None):
        from . import vault
        self.need("PWD", 1)
        w, a = self._pw_scope()
        rows = self.db.rows("SELECT * FROM zc_password WHERE %s ORDER BY id" % w, a)
        items = []
        for r in rows:
            if ids and r["id"] not in ids:
                continue
            p = vault.dec(r["secret"])
            if p is None:
                continue
            items.append(dict(password=p, label=r["label"], category=r["category"], favorite=bool(r["favorite"]),
                              source=r["source"], archive=r["archive"], use_count=r["use_count"],
                              hit_count=r["hit_count"], shared=r["owner"] == ""))
        try:
            blob = vault.export_blob(items, password)
        except ValueError as e:
            raise BizError(str(e))
        self.log("pw_export", "", "%d 筆" % len(items))
        return blob, len(items)

    def pw_import(self, text, password):
        from . import vault
        self.need("PWD", 1)
        try:
            items = vault.import_blob(text, password)
        except ValueError as e:
            raise BizError(str(e))
        added = 0
        for it in items:
            shared = bool(it.get("shared")) and self.can("PWD", 2)
            before = self.db.value("SELECT COUNT(*) FROM zc_password")
            pid = self.pw_save(None, it.get("password"), it.get("label", ""), it.get("category") or "一般",
                               it.get("favorite"), shared, "import", it.get("archive", ""))
            if self.db.value("SELECT COUNT(*) FROM zc_password") > before:
                added += 1
                self.db.exec("UPDATE zc_password SET use_count=%s, hit_count=%s WHERE id=%s",
                             (int(it.get("use_count") or 0), int(it.get("hit_count") or 0), pid))
        self.log("pw_import", "", "共 %d 筆，新增 %d 筆" % (len(items), added))
        return dict(total=len(items), added=added)

    # ================================================================ 任務紀錄
    def job_insert(self, kind, title, src, dest, options, workflow_run=0, demo=0):
        return self.db.exec("INSERT INTO zc_job (uid, kind, title, src, dest, options, workflow_run, demo) "
                            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                            (self.uid, kind, title[:300], json.dumps(src, ensure_ascii=False), (dest or "")[:500],
                             json.dumps(options, ensure_ascii=False), workflow_run, demo))

    def job_update(self, jid, **vals):
        if "result" in vals and not isinstance(vals["result"], str):
            vals["result"] = json.dumps(vals["result"], ensure_ascii=False, default=str)
        sets = []
        args = []
        for k, v in vals.items():
            if v == "NOW()":
                sets.append("%s=NOW()" % k)
            else:
                sets.append("%s=%%s" % k)
                args.append(v)
        self.db.exec("UPDATE zc_job SET %s WHERE id=%%s" % ", ".join(sets), tuple(args) + (jid,))

    def jobs(self, limit=200, kind="", status="", mine_only=True):
        where, args = [], []
        if mine_only and not self.can("SYS", 1):
            where.append("uid=%s")
            args.append(self.uid)
        if kind:
            where.append("kind=%s")
            args.append(kind)
        if status:
            where.append("status=%s")
            args.append(status)
        rows = self.db.rows("SELECT * FROM zc_job%s ORDER BY id DESC LIMIT %%s" % (
            (" WHERE " + " AND ".join(where)) if where else ""), tuple(args) + (limit,))
        return [_job_out(r) for r in rows]

    def job_get(self, jid):
        r = self.db.row("SELECT * FROM zc_job WHERE id=%s", (jid,))
        if not r or (r["uid"] != self.uid and not self.can("SYS", 1)):
            raise BizError("找不到這個任務")
        return _job_out(r)

    def jobs_clear(self):
        n = self.db.exec("DELETE FROM zc_job WHERE uid=%s AND status IN ('done','failed','cancelled')", (self.uid,))
        return n

    # ================================================================ 掃毒紀錄
    def scan_log(self, phase, target, res, job_id=0, action=""):
        return self.db.exec("INSERT INTO zc_scan_log (uid, phase, target, status, threats, detail, action, job_id) "
                            "VALUES (%s, %s, %s, %s, %s, %s, %s, %s)",
                            (self.uid, phase, str(target)[:500], res["status"], len(res.get("threats", [])),
                             json.dumps(res, ensure_ascii=False, default=str), action, job_id))

    def scan_action(self, log_id, action):
        self.db.exec("UPDATE zc_scan_log SET action=%s WHERE id=%s", (action, log_id))

    def scan_logs(self, limit=200, status=""):
        where, args = [], []
        if not self.can("SCAN", 2):
            where.append("uid=%s")
            args.append(self.uid)
        if status:
            where.append("status=%s")
            args.append(status)
        rows = self.db.rows("SELECT * FROM zc_scan_log%s ORDER BY id DESC LIMIT %%s" % (
            (" WHERE " + " AND ".join(where)) if where else ""), tuple(args) + (limit,))
        for r in rows:
            r["at"] = r["at"].strftime("%Y-%m-%d %H:%M:%S")
            try:
                r["detail"] = json.loads(r["detail"] or "{}")
            except ValueError:
                r["detail"] = {}
        return rows

    # ================================================================ 工作流程
    def workflows(self):
        self.need("FLOW", 1)
        rows = self.db.rows("SELECT * FROM zc_workflow ORDER BY id")
        out = []
        for r in rows:
            last = self.db.row("SELECT id, status, started_at FROM zc_workflow_run WHERE workflow_id=%s ORDER BY id DESC "
                               "LIMIT 1", (r["id"],))
            out.append(dict(id=r["id"], name=r["name"], source=r["source"], steps=json.loads(r["steps"] or "[]"),
                            trigger=json.loads(r["trig"] or "{}"), enabled=bool(r["enabled"]), uid=r["uid"],
                            last_run=r["last_run"].strftime("%Y-%m-%d %H:%M") if r["last_run"] else "",
                            last_status=last["status"] if last else "", demo=bool(r["demo"])))
        return out

    def workflow_get(self, wid):
        r = self.db.row("SELECT * FROM zc_workflow WHERE id=%s", (wid,))
        if not r:
            raise BizError("找不到這個工作流程")
        return r

    def workflow_save(self, wid, name, source, steps, trigger, enabled=True):
        self.need("FLOW", 2)
        if not (name or "").strip():
            raise BizError("請輸入工作流程名稱")
        if not steps:
            raise BizError("至少要有一個步驟")
        vals = (name.strip()[:120], (source or "").strip()[:500], json.dumps(steps, ensure_ascii=False),
                json.dumps(trigger or {"type": "manual"}, ensure_ascii=False), int(bool(enabled)))
        if wid:
            self.db.exec("UPDATE zc_workflow SET name=%s, source=%s, steps=%s, trig=%s, enabled=%s, snapshot=NULL "
                         "WHERE id=%s", vals + (wid,))
        else:
            wid = self.db.exec("INSERT INTO zc_workflow (name, source, steps, trig, enabled, uid) VALUES "
                               "(%s, %s, %s, %s, %s, %s)", vals + (self.uid,))
        self.log("workflow_save", name)
        return wid

    def workflow_delete(self, wid):
        self.need("FLOW", 2)
        r = self.workflow_get(wid)
        self.db.exec("DELETE FROM zc_workflow_run WHERE workflow_id=%s", (wid,))
        self.db.exec("DELETE FROM zc_workflow WHERE id=%s", (wid,))
        self.log("workflow_delete", r["name"])

    def workflow_runs(self, wid, limit=50):
        rows = self.db.rows("SELECT * FROM zc_workflow_run WHERE workflow_id=%s ORDER BY id DESC LIMIT %s", (wid, limit))
        for r in rows:
            r["log"] = json.loads(r["log"] or "[]")
            r["started_at"] = r["started_at"].strftime("%Y-%m-%d %H:%M:%S")
            r["ended_at"] = r["ended_at"].strftime("%H:%M:%S") if r["ended_at"] else ""
        return rows

    # ================================================================ 特殊壓縮
    def special_rows(self, batch="", limit=300):
        where, args = ["uid=%s"], [self.uid]
        if batch:
            where.append("batch=%s")
            args.append(batch)
        rows = self.db.rows("SELECT * FROM zc_special WHERE %s ORDER BY id DESC LIMIT %%s" % " AND ".join(where),
                            tuple(args) + (limit,))
        for r in rows:
            r["at"] = r["at"].strftime("%Y-%m-%d %H:%M")
            r["options"] = json.loads(r["options"] or "{}")
        return rows

    def special_batches(self):
        return self.db.rows("SELECT batch, kind, COUNT(*) n, SUM(status='done') ok, SUM(status='failed') bad, "
                            "SUM(in_size) insz, SUM(out_size) outsz, MAX(at) at FROM zc_special WHERE uid=%s "
                            "GROUP BY batch, kind ORDER BY MAX(id) DESC LIMIT 30", (self.uid,))

    # ================================================================ 統計
    def stats(self):
        q = lambda sql, *a: self.db.value(sql, a) or 0  # noqa: E731
        return dict(jobs=q("SELECT COUNT(*) FROM zc_job"), jobs_today=q("SELECT COUNT(*) FROM zc_job WHERE created_at>=CURDATE()"),
                    passwords=q("SELECT COUNT(*) FROM zc_password WHERE owner IN (%s, '')", self.uid),
                    threats=q("SELECT COUNT(*) FROM zc_scan_log WHERE status='infected'"),
                    scans=q("SELECT COUNT(*) FROM zc_scan_log"), workflows=q("SELECT COUNT(*) FROM zc_workflow"),
                    saved=q("SELECT COALESCE(SUM(in_size-out_size),0) FROM zc_special WHERE status='done'"))


def _mask_pw(pw):
    if not pw:
        return ""
    if len(pw) <= 2:
        return "•" * len(pw)
    return pw[0] + "•" * min(10, len(pw) - 2) + pw[-1]


def _job_out(r):
    out = dict(r)
    for k in ("created_at", "started_at", "ended_at"):
        out[k] = r[k].strftime("%Y-%m-%d %H:%M:%S") if r[k] else ""
    for k in ("src", "options", "result"):
        try:
            out[k] = json.loads(r[k] or ("[]" if k == "src" else "{}"))
        except ValueError:
            out[k] = {}
    return out
