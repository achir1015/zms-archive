"""工作流程：把「篩選 → 解壓縮 → 掃毒 → 壓縮／轉換 → 搬移」存成流程，依目錄變更或時間自動執行，逐步記錄結果。

步驟（steps，JSON 清單），每一步把「目前的檔案清單」處理後交給下一步：
  filter    篩選：include「*.zip;*.rar」、exclude、min_kb、max_kb、days（幾天內修改）
  extract   解壓縮：mode smart／folder／here／custom_sub，dest（custom_sub 用）→ 輸出變成解出的資料夾
  scan      病毒掃描：有病毒的項目從清單移除（記錄下來），其他繼續
  compress  壓縮：fmt、level、password／gen_password、dest、merge（全部壓成一個檔）、name → 輸出變成壓縮檔
  convert   格式轉換：fmt、dest、keep_password → 輸出變成新壓縮檔
  test      檢查完整性
  move      搬到資料夾：dest、copy（複製而不是搬移）
  delete_source  刪除這次的原始檔案（前面步驟全部成功才刪）
觸發（trig）：{"type":"manual"}、{"type":"watch","interval":30}、{"type":"schedule","every":60} 或 {"type":"schedule","at":"08:30","days":[0..6]}
"""
import datetime
import json
import os
import shutil
import threading
import time
import traceback

from . import engine as E
from . import jobs as J
from .core import Base, BizError

STEP_NAMES = {"filter": "篩選", "extract": "解壓縮", "scan": "病毒掃描", "compress": "壓縮", "convert": "格式轉換",
              "test": "檢查完整性", "move": "搬移／複製", "delete_source": "刪除原始檔"}
RUNNING = {}          # workflow_id → True（同一個流程不重複同時執行）


def list_source(folder, recursive=False):
    out = []
    if not folder or not os.path.isdir(folder):
        return out
    for root, dirs, files in os.walk(folder):
        dirs[:] = [d for d in dirs if not d.startswith(".zc")]
        for f in files:
            if f.endswith((".zc-part", ".zc-edit")) or f.startswith("~$"):
                continue
            out.append(os.path.join(root, f))
        if not recursive:
            break
    return sorted(out)


def snapshot(files):
    snap = {}
    for f in files:
        try:
            st = os.stat(f)
            snap[f] = [st.st_size, int(st.st_mtime)]
        except OSError:
            pass
    return snap


def _step_filter(ctx, items, s):
    out = []
    now = time.time()
    for p in items:
        if not E.match_filter(p, s.get("include", ""), s.get("exclude", "")):
            continue
        try:
            st = os.stat(p)
        except OSError:
            continue
        if s.get("min_kb") and st.st_size < float(s["min_kb"]) * 1024:
            continue
        if s.get("max_kb") and st.st_size > float(s["max_kb"]) * 1024:
            continue
        if s.get("days") and now - st.st_mtime > float(s["days"]) * 86400:
            continue
        if s.get("archives_only") and not E.is_archive_name(p):
            continue
        out.append(p)
    return out, [], "符合條件 %d 個（共 %d 個）" % (len(out), len(items))


def _each(ctx, items, fn):
    ok, bad = [], []
    for p in items:
        if ctx.cancel.is_set():
            break
        try:
            r = fn(p)
            ok += r if isinstance(r, list) else [r]
        except J.NeedAction as e:
            bad.append(dict(item=p, error=e.message, status=e.status))
        except Exception as e:
            bad.append(dict(item=p, error=str(e)))
    return ok, bad


def _step_extract(ctx, items, s):
    def one(p):
        if not E.is_archive_name(p):
            try:
                E.detect(p)
            except E.EngineError:
                raise BizError("不是壓縮檔，略過")
        spec = dict(src=p, mode=s.get("mode", "smart"), dest=s.get("dest", ""), try_vault=True,
                    password=s.get("password") or None)
        msg, res = J.run_extract(ctx, spec)
        if res["dest"] != os.path.dirname(os.path.abspath(p)):
            return [res["dest"]]
        return J._tops(res["dest"], res["files"])
    ok, bad = _each(ctx, items, one)
    return ok, bad, "解壓縮 %d 個成功、%d 個失敗" % (len(items) - len(bad), len(bad))


def _step_scan(ctx, items, s):
    ok, bad = [], []
    if not items:
        return ok, bad, "沒有項目"
    res = J._scan(ctx, items, "manual", "工作流程")
    infected = {os.path.normcase(f) for f in J.S.infected_files(res)}
    for p in items:
        hit = any(os.path.normcase(f).startswith(os.path.normcase(p)) for f in infected)
        if hit:
            bad.append(dict(item=p, error="發現病毒或木馬（已從流程移除，未再處理）"))
            if s.get("quarantine"):
                for f in infected:
                    if os.path.normcase(f).startswith(os.path.normcase(p)):
                        try:
                            J.S.quarantine(f)
                        except Exception:
                            pass
        else:
            ok.append(p)
    return ok, bad, "掃描完成：%s" % {"clean": "沒有發現病毒", "infected": "發現 %d 個威脅" % len(res["threats"]),
                                    "suspicious": "有 %d 個可疑項目" % len(res["warnings"]),
                                    "error": "無法檢查"}.get(res["status"], res["status"])


def _dest_for(p, s, ext):
    d = s.get("dest") or os.path.dirname(os.path.abspath(p.rstrip("\\/")))
    os.makedirs(d, exist_ok=True)
    stem = os.path.basename(p.rstrip("\\/"))
    if os.path.isfile(p):
        stem = os.path.splitext(stem)[0]
    return E.unique_path(os.path.join(d, (s.get("prefix") or "") + stem + ext))


def _step_compress(ctx, items, s):
    fmt = s.get("fmt", "zip")
    ext = E.FORMATS[fmt][1]
    base = dict(fmt=fmt, level=int(s.get("level", 5)), password=s.get("password") or "",
                gen_password=bool(s.get("gen_password")), encrypt_names=bool(s.get("encrypt_names")),
                scan_before_compress=s.get("scan", None), test_after=True)
    if s.get("merge") and items:
        name = (s.get("name") or "合併_%s" % datetime.datetime.now().strftime("%Y%m%d_%H%M")) + ext
        d = s.get("dest") or os.path.dirname(os.path.abspath(items[0].rstrip("\\/")))
        os.makedirs(d, exist_ok=True)
        try:
            msg, res = J.run_compress(ctx, dict(base, sources=items, out=os.path.join(d, name)))
            return res["files"][:1], [], msg
        except Exception as e:
            return [], [dict(item="（全部）", error=str(getattr(e, "message", "") or e))], "壓縮失敗"

    def one(p):
        msg, res = J.run_compress(ctx, dict(base, sources=[p], out=_dest_for(p, s, ext)))
        return res["files"][0]
    ok, bad = _each(ctx, items, one)
    return ok, bad, "壓縮成 %s：%d 個成功、%d 個失敗" % (E.FORMATS[fmt][0], len(ok), len(bad))


def _step_convert(ctx, items, s):
    fmt = s.get("fmt", "7z")

    def one(p):
        msg, res = J.run_convert(ctx, dict(src=p, fmt=fmt, out=_dest_for(p, s, E.FORMATS[fmt][1]), try_vault=True,
                                           keep_password=bool(s.get("keep_password")), level=int(s.get("level", 5))))
        return res["files"][0]
    ok, bad = _each(ctx, [p for p in items if os.path.isfile(p)], one)
    return ok, bad, "轉換成 %s：%d 個成功、%d 個失敗" % (E.FORMATS[fmt][0], len(ok), len(bad))


def _step_test(ctx, items, s):
    def one(p):
        msg, res = J.run_test(ctx, dict(src=p))
        if not res.get("ok"):
            raise BizError(msg)
        return p
    ok, bad = _each(ctx, [p for p in items if os.path.isfile(p)], one)
    return ok, bad, "檢查 %d 個：%d 個完整、%d 個有問題" % (len(ok) + len(bad), len(ok), len(bad))


def _step_move(ctx, items, s):
    dest = s.get("dest")
    if not dest:
        raise BizError("「搬移」步驟沒有設定目的資料夾")
    os.makedirs(dest, exist_ok=True)

    def one(p):
        t = E.unique_path(os.path.join(dest, os.path.basename(p.rstrip("\\/"))))
        if s.get("copy"):
            if os.path.isdir(p):
                shutil.copytree(p, t)
            else:
                shutil.copy2(p, t)
        else:
            shutil.move(p, t)
        return t
    ok, bad = _each(ctx, items, one)
    return ok, bad, "%s %d 個到 %s" % ("複製" if s.get("copy") else "搬移", len(ok), dest)


STEPS = {"filter": _step_filter, "extract": _step_extract, "scan": _step_scan, "compress": _step_compress,
         "convert": _step_convert, "test": _step_test, "move": _step_move}


def run(base, wf, reason="手動執行", files=None, cancel=None):
    """執行一次工作流程（同步）。回傳 run id。"""
    wid = wf["id"]
    if RUNNING.get(wid):
        raise BizError("「%s」正在執行中" % wf["name"])
    RUNNING[wid] = True
    b = J.clone_base(base)
    log = []
    rid = b.db.exec("INSERT INTO zc_workflow_run (workflow_id, reason, status, log, demo) VALUES (%s, %s, 'running', "
                    "'[]', %s)", (wid, reason[:120], int(bool(wf.get("demo")))))
    status = "done"
    try:
        steps = wf["steps"] if isinstance(wf["steps"], list) else json.loads(wf["steps"] or "[]")
        items = list(files) if files is not None else list_source(wf["source"], bool(
            (wf.get("trigger") or {}).get("recursive")))
        originals = list(items)
        log.append(dict(step="input", title="來源", ok=len(items), failed=[], note="%d 個檔案（%s）" % (
            len(items), wf["source"] or "未設定來源資料夾"), seconds=0))
        ctx = J.Ctx(b, cancel)
        any_fail = False
        for i, s in enumerate(steps):
            t0 = time.time()
            typ = s.get("type")
            title = "%d. %s" % (i + 1, STEP_NAMES.get(typ, typ))
            if typ == "delete_source":
                if any_fail:
                    log.append(dict(step=typ, title=title, ok=0, failed=[], note="前面有失敗，原始檔保留不刪", seconds=0))
                    continue
                n = 0
                for p in originals:
                    if os.path.isfile(p):
                        for v in E.volume_parts(p)[1]:
                            E._rm(v)
                        n += 1
                log.append(dict(step=typ, title=title, ok=n, failed=[], note="刪除 %d 個原始檔" % n, seconds=0))
                continue
            fn = STEPS.get(typ)
            if not fn:
                log.append(dict(step=typ, title=title, ok=0, failed=[], note="不認識的步驟，略過", seconds=0))
                continue
            if not items:
                log.append(dict(step=typ, title=title, ok=0, failed=[], note="沒有檔案需要處理，流程結束", seconds=0))
                break
            try:
                ok, bad, note = fn(ctx, items, s)
            except Exception as e:
                traceback.print_exc()
                ok, bad, note = [], [dict(item="（整個步驟）", error=str(e))], "步驟失敗"
            any_fail = any_fail or bool(bad)
            log.append(dict(step=typ, title=title, ok=len(ok), failed=bad[:200], note=note,
                            outputs=[o for o in ok][:200], seconds=round(time.time() - t0, 1)))
            b.db.exec("UPDATE zc_workflow_run SET log=%s WHERE id=%s", (json.dumps(log, ensure_ascii=False), rid))
            items = ok
        status = "partial" if any_fail else "done"
    except Exception as e:
        traceback.print_exc()
        status = "failed"
        log.append(dict(step="error", title="錯誤", ok=0, failed=[dict(item="", error=str(e))], note=str(e), seconds=0))
    finally:
        RUNNING.pop(wid, None)
        b.db.exec("UPDATE zc_workflow_run SET status=%s, log=%s, ended_at=NOW() WHERE id=%s",
                  (status, json.dumps(log, ensure_ascii=False), rid))
        b.db.exec("UPDATE zc_workflow SET last_run=NOW() WHERE id=%s", (wid,))
        b.log("workflow_run", wf["name"], "%s：%s" % (reason, status))
        b.db.close()
    return rid


def run_async(base, wf, reason="手動執行", files=None):
    if RUNNING.get(wf["id"]):
        raise BizError("「%s」正在執行中" % wf["name"])
    threading.Thread(target=lambda: _safe(run, base, wf, reason, files), daemon=True).start()


def _safe(fn, *a):
    try:
        fn(*a)
    except Exception:
        traceback.print_exc()


# ====================================================================== 排程器（目錄變更、定時）
class Scheduler:
    def __init__(self, db):
        self.db = db
        self.stop = threading.Event()
        self.pending = {}              # wid → {path: (size, mtime)} 等檔案穩定（還在複製中的不處理）
        self.last_tick = {}

    def start(self):
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        while not self.stop.wait(10):
            try:
                self.tick()
            except Exception:
                traceback.print_exc()
            finally:
                self.db.close()

    def _owner(self, uid):
        b = Base(self.db)
        u = self.db.row("SELECT * FROM sys_user WHERE uid=%s AND active=1", (uid,))
        if not u:
            u = self.db.row("SELECT * FROM sys_user WHERE is_admin=1 AND active=1 ORDER BY uid LIMIT 1")
        if not u:
            return None
        b.user = u
        b.perms = {r["func"]: r["lvl"] for r in self.db.rows("SELECT func, lvl FROM sys_user_perm WHERE uid=%s",
                                                              (u["uid"],))}
        return b

    def tick(self, now=None):
        now = now or datetime.datetime.now()
        for r in self.db.rows("SELECT * FROM zc_workflow WHERE enabled=1"):
            trig = json.loads(r["trig"] or "{}")
            t = trig.get("type", "manual")
            if t == "manual" or RUNNING.get(r["id"]):
                continue
            wf = dict(id=r["id"], name=r["name"], source=r["source"], steps=json.loads(r["steps"] or "[]"),
                      trigger=trig, demo=r["demo"])
            if t == "watch":
                self._watch(r, wf, trig)
            elif t == "schedule":
                self._schedule(r, wf, trig, now)

    def _changed(self, r, trig):
        files = list_source(r["source"], bool(trig.get("recursive")))
        snap = snapshot(files)
        old = json.loads(r["snapshot"]) if r["snapshot"] else None
        return snap, old

    def _watch(self, r, wf, trig):
        interval = max(10, int(trig.get("interval") or 30))
        if time.time() - self.last_tick.get(r["id"], 0) < interval:
            return
        self.last_tick[r["id"]] = time.time()
        snap, old = self._changed(r, trig)
        if old is None:                                   # 第一次：記下目前狀態，只處理之後新增的
            self.db.exec("UPDATE zc_workflow SET snapshot=%s WHERE id=%s", (json.dumps(snap, ensure_ascii=False), r["id"]))
            return
        new = [p for p, v in snap.items() if old.get(p) != v]
        pend = self.pending.setdefault(r["id"], {})
        ready = []
        for p in new:
            if pend.get(p) == snap[p]:                    # 連續兩次大小、時間都一樣 → 複製完成
                ready.append(p)
            else:
                pend[p] = snap[p]
        if not ready:
            return
        for p in ready:
            pend.pop(p, None)
            old[p] = snap[p]
        for p in list(old):
            if p not in snap:
                old.pop(p)
        self.db.exec("UPDATE zc_workflow SET snapshot=%s WHERE id=%s", (json.dumps(old, ensure_ascii=False), r["id"]))
        b = self._owner(r["uid"])
        if b:
            run_async(b, wf, "目錄變更：%d 個新檔案" % len(ready), ready)

    def _schedule(self, r, wf, trig, now):
        last = r["last_run"]
        due = False
        if trig.get("every"):
            every = max(1, int(trig["every"]))
            due = last is None or (now - last).total_seconds() >= every * 60
        elif trig.get("at"):
            hh, mm = [int(x) for x in str(trig["at"]).split(":")[:2]]
            days = trig.get("days") or list(range(7))
            target = now.replace(hour=hh, minute=mm, second=0, microsecond=0)
            due = now.weekday() in days and now >= target and (last is None or last < target)
        if not due:
            return
        files = None
        if trig.get("only_new", True):
            snap, old = self._changed(r, trig)
            files = [p for p, v in snap.items() if (old or {}).get(p) != v]
            self.db.exec("UPDATE zc_workflow SET snapshot=%s WHERE id=%s", (json.dumps(snap, ensure_ascii=False), r["id"]))
        self.db.exec("UPDATE zc_workflow SET last_run=NOW() WHERE id=%s", (r["id"],))
        b = self._owner(r["uid"])
        if b:
            run_async(b, wf, "定時執行" + ("（%d 個新檔案）" % len(files) if files is not None else ""), files)
