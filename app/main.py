import json
import os
import random
import time
from collections import Counter, defaultdict
from typing import Any, Dict, List, Optional, Union

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.responses import FileResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from app import db

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(BASE_DIR, "data")
STATIC_DIR = os.path.join(BASE_DIR, "static")

with open(os.path.join(DATA_DIR, "questions.json"), encoding="utf-8") as f:
    QUESTIONS: List[Dict[str, Any]] = json.load(f)
QUESTIONS_BY_ID: Dict[int, Dict[str, Any]] = {q["id"]: q for q in QUESTIONS}

with open(os.path.join(DATA_DIR, "subjectives.json"), encoding="utf-8") as f:
    SUBJECTIVES: List[Dict[str, Any]] = json.load(f)

with open(os.path.join(DATA_DIR, "cheatsheet.json"), encoding="utf-8") as f:
    CHEATSHEET: Dict[str, Any] = json.load(f)

with open(os.path.join(DATA_DIR, "past_exams.json"), encoding="utf-8") as f:
    PAST_EXAMS: List[Dict[str, Any]] = json.load(f)
PAST_EXAMS_BY_ID: Dict[str, Dict[str, Any]] = {e["id"]: e for e in PAST_EXAMS}

db.init_db()
db.seed_preset_users()

# Simple in-memory brute-force protection: max 8 failed login attempts per IP within 5 minutes
FAILED_LOGINS: Dict[str, List[float]] = defaultdict(list)
MAX_LOGIN_FAILS = 8
LOCK_WINDOW_SEC = 300

app = FastAPI(title="2026深圳龙华网格员两天突击刷题系统（授权双账号版）", version="2.3-whitelist")


def require_user(x_auth_token: Optional[str] = Header(default=None)) -> Dict[str, Any]:
    user = db.get_user_by_token((x_auth_token or "").strip())
    if not user:
        raise HTTPException(status_code=401, detail="请先登录个人刷题账号")
    return user


class AuthPayload(BaseModel):
    username: str
    password: str


class AnswerPayload(BaseModel):
    question_id: int
    answer: Union[str, List[str]]


class FlagPayload(BaseModel):
    question_id: int
    in_mistakes: Optional[int] = None
    is_favorite: Optional[int] = None


class SubjectivePayload(BaseModel):
    subjective_id: int
    status: str  # unseen, learning, mastered
    note: Optional[str] = None


class MockSubmitItem(BaseModel):
    question_id: int
    answer: Optional[Union[str, List[str]]] = None


class MockSubmitPayload(BaseModel):
    title: str
    duration_seconds: int
    items: List[MockSubmitItem]


class ResetPayload(BaseModel):
    scope: str = "all"  # all or mistakes


def check_correct(question: Dict[str, Any], user_answer: Any) -> bool:
    correct_ans = question["answer"]
    if question["type"] == "multi":
        if isinstance(user_answer, str):
            u_set = set(list(user_answer.upper()))
        elif isinstance(user_answer, list):
            u_set = set(str(x).upper() for x in user_answer)
        else:
            return False
        return u_set == set(correct_ans)
    return str(user_answer).upper() == str(correct_ans).upper()


@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "version": "2.4-past-exams",
        "questions": len(QUESTIONS),
        "subjectives": len(SUBJECTIVES),
        "past_exams": len(PAST_EXAMS),
    }


@app.post("/api/auth/login")
def login_endpoint(payload: AuthPayload, request: Request):
    client_ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "unknown")).split(",")[0].strip()
    now = time.time()
    recent_fails = [t for t in FAILED_LOGINS[client_ip] if now - t < LOCK_WINDOW_SEC]
    FAILED_LOGINS[client_ip] = recent_fails
    if len(recent_fails) >= MAX_LOGIN_FAILS:
        raise HTTPException(status_code=429, detail="密码错误次数过多，请 5 分钟后再试")

    user_info, err = db.login_whitelist(payload.username, payload.password)
    if err:
        FAILED_LOGINS[client_ip].append(now)
        raise HTTPException(status_code=401, detail=err)

    FAILED_LOGINS.pop(client_ip, None)
    return {"token": user_info["token"], "username": user_info["username"]}


@app.get("/api/auth/me")
def auth_me(user: Dict[str, Any] = Depends(require_user)):
    return {"authenticated": True, "username": user["username"]}


@app.post("/api/auth/logout")
def auth_logout(x_auth_token: Optional[str] = Header(default=None)):
    db.delete_session((x_auth_token or "").strip())
    return {"ok": True}


@app.get("/api/meta")
def get_meta(user: Dict[str, Any] = Depends(require_user)):
    uid = user["id"]
    prog = db.get_all_progress(uid)
    sub_prog = db.get_all_subjective_progress(uid)

    module_order = [
        "2026新法与深圳实务必刷",
        "网格化管理与基层治理",
        "平安建设与深圳法规",
        "矛盾纠纷与枫桥经验",
        "龙华区情与最新时政",
        "行政辅助职业能力（行测+公文）",
        "考前全真模拟卷",
    ]
    mod_stats = []
    seen_mods = set()
    all_mods = module_order + [q["module"] for q in QUESTIONS if q["module"] not in module_order]
    for m in all_mods:
        if m in seen_mods:
            continue
        seen_mods.add(m)
        qs = [q for q in QUESTIONS if q["module"] == m]
        if not qs:
            continue
        done = sum(1 for q in qs if q["id"] in prog and prog[q["id"]]["attempts"] > 0)
        correct = sum(1 for q in qs if q["id"] in prog and prog[q["id"]]["last_correct"] == 1)
        mistakes = sum(1 for q in qs if q["id"] in prog and prog[q["id"]]["in_mistakes"] == 1)
        mod_stats.append({
            "name": m,
            "total": len(qs),
            "done": done,
            "correct": correct,
            "mistakes": mistakes,
            "accuracy": round(correct / done * 100, 1) if done else 0,
        })

    total_done = sum(1 for p in prog.values() if p["attempts"] > 0)
    total_correct = sum(1 for p in prog.values() if p["last_correct"] == 1)
    total_mistakes = sum(1 for p in prog.values() if p["in_mistakes"] == 1)
    total_favorites = sum(1 for p in prog.values() if p["is_favorite"] == 1)
    sub_mastered = sum(1 for s in sub_prog.values() if s["status"] == "mastered")

    return {
        "username": user["username"],
        "total_questions": len(QUESTIONS),
        "total_done": total_done,
        "total_correct": total_correct,
        "accuracy": round(total_correct / total_done * 100, 1) if total_done else 0,
        "total_mistakes": total_mistakes,
        "total_favorites": total_favorites,
        "total_subjectives": len(SUBJECTIVES),
        "sub_mastered": sub_mastered,
        "modules": mod_stats,
        "mock_history": db.get_mock_exams(uid, 10),
    }


@app.get("/api/questions")
def list_questions(
    module: Optional[str] = Query(default=None),
    qtype: Optional[str] = Query(default=None),
    priority: Optional[int] = Query(default=None),
    filter_mode: str = Query(default="all"),
    keyword: Optional[str] = Query(default=None),
    shuffle: bool = Query(default=False),
    user: Dict[str, Any] = Depends(require_user),
):
    prog = db.get_all_progress(user["id"])
    res = []
    kw = (keyword or "").strip().lower()

    for q in QUESTIONS:
        if module and module != "ALL" and q["module"] != module:
            continue
        if qtype and qtype != "ALL" and q["type"] != qtype:
            continue
        if priority and q["priority"] < priority:
            continue
        p = prog.get(q["id"])
        if filter_mode == "undone" and p and p["attempts"] > 0:
            continue
        if filter_mode == "done" and (not p or p["attempts"] == 0):
            continue
        if filter_mode == "mistakes" and (not p or p["in_mistakes"] != 1):
            continue
        if filter_mode == "favorites" and (not p or p["is_favorite"] != 1):
            continue
        if kw and kw not in q["stem"].lower() and kw not in q["explanation"].lower() and kw not in q["source"].lower():
            continue

        item = dict(q)
        item["progress"] = p
        res.append(item)

    if filter_mode == "done" and not shuffle:
        res.sort(key=lambda x: (x["progress"]["updated_at"] if x.get("progress") else ""), reverse=True)
    elif shuffle:
        random.shuffle(res)
    return {"total": len(res), "items": res}


@app.post("/api/answer")
def submit_answer(payload: AnswerPayload, user: Dict[str, Any] = Depends(require_user)):
    q = QUESTIONS_BY_ID.get(payload.question_id)
    if not q:
        raise HTTPException(status_code=404, detail="题目不存在")
    is_correct = check_correct(q, payload.answer)
    p = db.record_answer(user["id"], q["id"], payload.answer, is_correct)
    return {
        "question_id": q["id"],
        "is_correct": is_correct,
        "correct_answer": q["answer"],
        "explanation": q["explanation"],
        "progress": p,
    }


@app.post("/api/flag")
def toggle_flag(payload: FlagPayload, user: Dict[str, Any] = Depends(require_user)):
    if payload.question_id not in QUESTIONS_BY_ID:
        raise HTTPException(status_code=404, detail="题目不存在")
    p = db.update_question_flag(user["id"], payload.question_id, payload.in_mistakes, payload.is_favorite)
    return {"progress": p}


@app.get("/api/mistakes/summary")
def mistakes_summary(user: Dict[str, Any] = Depends(require_user)):
    prog = db.get_all_progress(user["id"])
    mistake_items = []
    by_module = Counter()
    by_type = Counter()

    for q in QUESTIONS:
        p = prog.get(q["id"])
        if p and p["in_mistakes"] == 1:
            by_module[q["module"]] += 1
            by_type[q["type"]] += 1
            item = dict(q)
            item["progress"] = p
            mistake_items.append(item)

    mistake_items.sort(key=lambda x: (-x["progress"]["wrong_count"], -x["priority"], x["id"]))

    weak_modules = [{"module": m, "count": c} for m, c in by_module.most_common()]
    advice = []
    if not mistake_items:
        advice.append("当前错题本已清空！建议直接做一套限时全真模拟卷，或去背诵 28 道经典主观案例卡。")
    else:
        top_mod = weak_modules[0]["module"]
        advice.append(f"你目前最薄弱的板块是【{top_mod}】（{weak_modules[0]['count']} 道错题），建议优先点击“重刷全部错题”。")
        if by_type["multi"] >= 3:
            advice.append(f"多选题错题有 {by_type['multi']} 道，考场多选最易漏选/错选，建议用“背题模式”集中过一遍多选关键词。")
        if by_module["2026新法与深圳实务必刷"] > 0:
            advice.append("2026新法（新居委会法、新治安处罚法、深圳消防条例）有错题，务必回看【速记手册】里的红黑对照表，避免新老法混淆！")

    return {
        "total": len(mistake_items),
        "by_module": weak_modules,
        "by_type": dict(by_type),
        "advice": advice,
        "items": mistake_items,
    }


@app.get("/api/mistakes/export")
def export_mistakes_md(user: Dict[str, Any] = Depends(require_user)):
    prog = db.get_all_progress(user["id"])
    lines = [f"# 2026深圳龙华网格员 · 错题总结本（{user['username']}）\n"]
    idx = 0
    for q in QUESTIONS:
        p = prog.get(q["id"])
        if not p or p["in_mistakes"] != 1:
            continue
        idx += 1
        t_label = {"single": "单选", "multi": "多选", "judge": "判断"}[q["type"]]
        ans_str = (
            "".join(q["answer"])
            if isinstance(q["answer"], list)
            else ("正确" if q["answer"] == "T" else ("错误" if q["answer"] == "F" else q["answer"]))
        )
        lines.append(f"## {idx}. [{t_label} · {q['module']}] （错 {p['wrong_count']} 次）")
        lines.append(q["stem"])
        if q["type"] != "judge":
            for o in q["options"]:
                lines.append(f"- {o['key']}. {o['text']}")
        lines.append(f"**正确答案**：{ans_str}")
        lines.append(f"**解析**：{q['explanation']}\n")

    if idx == 0:
        lines.append("当前暂无错题记录。")

    return PlainTextResponse("\n".join(lines), media_type="text/markdown; charset=utf-8")


@app.get("/api/mock/generate")
def generate_mock(mode: str = Query(default="smart"), user: Dict[str, Any] = Depends(require_user)):
    if mode == "preset":
        qs = [q for q in QUESTIONS if q["module"] == "考前全真模拟卷"]
        title = "2026龙华网格员 · 预测模拟卷"
        return {"title": title, "time_limit_minutes": 45, "items": qs}

    singles = [q for q in QUESTIONS if q["type"] == "single" and q["module"] != "考前全真模拟卷"]
    multis = [q for q in QUESTIONS if q["type"] == "multi" and q["module"] != "考前全真模拟卷"]
    judges = [q for q in QUESTIONS if q["type"] == "judge" and q["module"] != "考前全真模拟卷"]

    def pick_weighted(pool, n):
        high = [q for q in pool if q["priority"] == 3]
        rest = [q for q in pool if q["priority"] < 3]
        random.shuffle(high)
        random.shuffle(rest)
        picked = high[: min(len(high), int(n * 0.7))]
        rem = n - len(picked)
        pool_rem = high[len(picked):] + rest
        random.shuffle(pool_rem)
        picked.extend(pool_rem[:rem])
        return picked

    picked = pick_weighted(singles, 30) + pick_weighted(multis, 10) + pick_weighted(judges, 10)
    return {"title": "2026龙华网格员 · 全真模拟50题", "time_limit_minutes": 60, "items": picked}


@app.post("/api/mock/submit")
def submit_mock(payload: MockSubmitPayload, user: Dict[str, Any] = Depends(require_user)):
    uid = user["id"]
    total = len(payload.items)
    if total == 0:
        raise HTTPException(status_code=400, detail="交卷题目不能为空")

    correct_cnt = 0
    details = []
    for item in payload.items:
        q = QUESTIONS_BY_ID.get(item.question_id)
        if not q:
            continue
        answered = item.answer is not None and item.answer != "" and item.answer != []
        is_ok = check_correct(q, item.answer) if answered else False
        if is_ok:
            correct_cnt += 1
        db.record_answer(uid, q["id"], item.answer if answered else "", is_ok)
        details.append({
            "question_id": q["id"],
            "module": q["module"],
            "type": q["type"],
            "stem": q["stem"],
            "options": q["options"],
            "user_answer": item.answer,
            "correct_answer": q["answer"],
            "is_correct": is_ok,
            "explanation": q["explanation"],
        })

    score = round(correct_cnt / total * 100, 1)
    saved = db.save_mock_exam(uid, payload.title, total, correct_cnt, score, payload.duration_seconds, details)
    return {
        "exam_id": saved["id"],
        "score": score,
        "correct_count": correct_cnt,
        "total_questions": total,
        "passed": score >= 60,
        "details": details,
    }


@app.get("/api/subjectives")
def list_subjectives(user: Dict[str, Any] = Depends(require_user)):
    prog = db.get_all_subjective_progress(user["id"])
    items = []
    for s in SUBJECTIVES:
        obj = dict(s)
        obj["progress"] = prog.get(s["id"], {"status": "unseen", "note": ""})
        items.append(obj)
    return {"total": len(items), "items": items}


@app.post("/api/subjectives/progress")
def save_subjective_progress(payload: SubjectivePayload, user: Dict[str, Any] = Depends(require_user)):
    if payload.status not in ("unseen", "learning", "mastered"):
        raise HTTPException(status_code=400, detail="状态无效")
    res = db.update_subjective_progress(user["id"], payload.subjective_id, payload.status, payload.note)
    return {"progress": res}


@app.get("/api/cheatsheet")
def get_cheatsheet(user: Dict[str, Any] = Depends(require_user)):
    return CHEATSHEET


@app.get("/api/past-exams")
def list_past_exams(user: Dict[str, Any] = Depends(require_user)):
    prog_map = db.get_past_exam_progress(user["id"])
    papers = []
    for e in PAST_EXAMS:
        ep = prog_map.get(e["id"], {})
        total = len(e["questions"])
        done = len(ep)
        correct = sum(1 for v in ep.values() if v["is_correct"] == 1)
        wrong = done - correct
        papers.append({
            "id": e["id"],
            "year": e["year"],
            "title": e["title"],
            "subtitle": e["subtitle"],
            "duration_minutes": e["duration_minutes"],
            "notice": e["notice"],
            "total": total,
            "done": done,
            "correct": correct,
            "wrong": wrong,
            "accuracy": round(correct / done * 100, 1) if done else 0,
        })
    return {"items": papers}


@app.get("/api/past-exams/{exam_id}")
def get_past_exam_detail(exam_id: str, user: Dict[str, Any] = Depends(require_user)):
    exam = PAST_EXAMS_BY_ID.get(exam_id)
    if not exam:
        raise HTTPException(status_code=404, detail="真题卷不存在")
    ep = db.get_past_exam_progress(user["id"], exam_id).get(exam_id, {})
    items = []
    for q in exam["questions"]:
        obj = dict(q)
        obj["progress"] = ep.get(q["id"])
        items.append(obj)
    return {
        "id": exam["id"],
        "year": exam["year"],
        "title": exam["title"],
        "subtitle": exam["subtitle"],
        "duration_minutes": exam["duration_minutes"],
        "notice": exam["notice"],
        "questions": items,
    }


@app.post("/api/past-exams/{exam_id}/answer")
def submit_past_exam_answer(exam_id: str, payload: AnswerPayload, user: Dict[str, Any] = Depends(require_user)):
    exam = PAST_EXAMS_BY_ID.get(exam_id)
    if not exam:
        raise HTTPException(status_code=404, detail="真题卷不存在")
    q = next((x for x in exam["questions"] if x["id"] == payload.question_id), None)
    if not q:
        raise HTTPException(status_code=404, detail="题目不存在")
    is_correct = check_correct(q, payload.answer)
    rec = db.record_past_answer(user["id"], exam_id, q["id"], payload.answer, is_correct)
    return {
        "question_id": q["id"],
        "is_correct": is_correct,
        "correct_answer": q["answer"],
        "explanation": q["explanation"],
        "progress": rec,
    }


@app.post("/api/past-exams/{exam_id}/reset")
def reset_past_exam_progress(exam_id: str, user: Dict[str, Any] = Depends(require_user)):
    if exam_id not in PAST_EXAMS_BY_ID:
        raise HTTPException(status_code=404, detail="真题卷不存在")
    db.reset_past_exam(user["id"], exam_id)
    return {"ok": True}


@app.post("/api/reset")
def reset_progress(payload: ResetPayload, user: Dict[str, Any] = Depends(require_user)):
    db.reset_all_progress(user["id"], payload.scope)
    return {"ok": True}


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def serve_index():
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))
