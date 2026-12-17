import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STORAGE_DIR = os.environ.get("STORAGE_DIR", os.path.join(BASE_DIR, "storage"))
os.makedirs(STORAGE_DIR, exist_ok=True)
DB_PATH = os.path.join(STORAGE_DIR, "quiz.db")


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def now_iso() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def hash_password(password: str, salt: Optional[str] = None) -> str:
    salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return f"{salt}${dk.hex()}"


def verify_password(password: str, stored: str) -> bool:
    if "$" not in stored:
        return False
    salt, expected_hex = stored.split("$", 1)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120_000)
    return hmac.compare_digest(dk.hex(), expected_hex)


def init_db() -> None:
    conn = get_conn()
    cur = conn.cursor()
    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS user_question_progress (
            user_id INTEGER NOT NULL,
            question_id INTEGER NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            correct_count INTEGER NOT NULL DEFAULT 0,
            wrong_count INTEGER NOT NULL DEFAULT 0,
            streak_correct INTEGER NOT NULL DEFAULT 0,
            in_mistakes INTEGER NOT NULL DEFAULT 0,
            is_favorite INTEGER NOT NULL DEFAULT 0,
            last_answer TEXT,
            last_correct INTEGER,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, question_id)
        );

        CREATE TABLE IF NOT EXISTS user_subjective_progress (
            user_id INTEGER NOT NULL,
            subjective_id INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'unseen',
            note TEXT DEFAULT '',
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, subjective_id)
        );

        CREATE TABLE IF NOT EXISTS user_mock_exams (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            total_questions INTEGER NOT NULL,
            correct_count INTEGER NOT NULL,
            score REAL NOT NULL,
            duration_seconds INTEGER NOT NULL,
            detail_json TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_past_exam_progress (
            user_id INTEGER NOT NULL,
            exam_id TEXT NOT NULL,
            question_id INTEGER NOT NULL,
            user_answer TEXT,
            is_correct INTEGER NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (user_id, exam_id, question_id)
        );
        """
    )
    conn.commit()
    conn.close()


def _migrate_legacy_data_to_first_user(cur: sqlite3.Cursor, user_id: int) -> None:
    """If upgrading from single-user v1 DB, inherit legacy progress into the very first registered user."""
    tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()}
    if "question_progress" in tables:
        legacy_q = cur.execute("SELECT * FROM question_progress").fetchall()
        for r in legacy_q:
            cur.execute(
                """
                INSERT OR IGNORE INTO user_question_progress
                (user_id, question_id, attempts, correct_count, wrong_count, streak_correct, in_mistakes, is_favorite, last_answer, last_correct, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    r["question_id"],
                    r["attempts"],
                    r["correct_count"],
                    r["wrong_count"],
                    r["streak_correct"],
                    r["in_mistakes"],
                    r["is_favorite"],
                    r["last_answer"],
                    r["last_correct"],
                    r["updated_at"],
                ),
            )
        cur.execute("DELETE FROM question_progress")

    if "subjective_progress" in tables:
        legacy_s = cur.execute("SELECT * FROM subjective_progress").fetchall()
        for r in legacy_s:
            cur.execute(
                """
                INSERT OR IGNORE INTO user_subjective_progress (user_id, subjective_id, status, note, updated_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (user_id, r["subjective_id"], r["status"], r["note"], r["updated_at"]),
            )
        cur.execute("DELETE FROM subjective_progress")

    if "mock_exams" in tables:
        legacy_m = cur.execute("SELECT * FROM mock_exams").fetchall()
        for r in legacy_m:
            cur.execute(
                """
                INSERT INTO user_mock_exams (user_id, title, total_questions, correct_count, score, duration_seconds, detail_json, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    r["title"],
                    r["total_questions"],
                    r["correct_count"],
                    r["score"],
                    r["duration_seconds"],
                    r["detail_json"],
                    r["created_at"],
                ),
            )
        cur.execute("DELETE FROM mock_exams")


PRESET_USERS: Dict[str, str] = {
    "ljh": "1234",
    "xwy": "1234",
}


def seed_preset_users() -> None:
    """Ensure only the fixed preset accounts exist and keep their passwords synced."""
    conn = get_conn()
    cur = conn.cursor()
    ts = now_iso()

    for uname, raw_pw in PRESET_USERS.items():
        row = cur.execute("SELECT id, password_hash FROM users WHERE username = ?", (uname,)).fetchone()
        if row is None:
            cur.execute(
                "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
                (uname, hash_password(raw_pw), ts),
            )
            uid = cur.lastrowid
            if uname == "xwy":
                _migrate_legacy_data_to_first_user(cur, uid)
        elif not verify_password(raw_pw, row["password_hash"]):
            cur.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(raw_pw), row["id"]))

    # Remove any unauthorized accounts created previously
    placeholders = ",".join("?" for _ in PRESET_USERS)
    cur.execute(f"DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE username NOT IN ({placeholders}))", tuple(PRESET_USERS.keys()))
    cur.execute(f"DELETE FROM users WHERE username NOT IN ({placeholders})", tuple(PRESET_USERS.keys()))

    conn.commit()
    conn.close()


def login_whitelist(username: str, password: str) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    """Strict whitelist login: no public registration allowed."""
    uname = username.strip()
    if uname not in PRESET_USERS:
        return None, "账号或密码错误（本系统仅限内部授权账号登录）"

    conn = get_conn()
    cur = conn.cursor()
    row = cur.execute("SELECT * FROM users WHERE username = ?", (uname,)).fetchone()
    if row is None or not verify_password(password, row["password_hash"]):
        conn.close()
        return None, "账号或密码错误（本系统仅限内部授权账号登录）"

    token = secrets.token_urlsafe(32)
    cur.execute("INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)", (token, row["id"], now_iso()))
    conn.commit()
    conn.close()
    return {"id": row["id"], "username": uname, "token": token}, None


def get_user_by_token(token: str) -> Optional[Dict[str, Any]]:
    if not token:
        return None
    conn = get_conn()
    row = conn.execute(
        """
        SELECT u.id, u.username, u.created_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token = ?
        """,
        (token,),
    ).fetchone()
    conn.close()
    return dict(row) if row else None


def delete_session(token: str) -> None:
    if not token:
        return
    conn = get_conn()
    conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
    conn.commit()
    conn.close()


def record_answer(
    user_id: int, question_id: int, user_answer: Any, is_correct: bool, auto_remove_streak: int = 2
) -> Dict[str, Any]:
    conn = get_conn()
    cur = conn.cursor()
    row = cur.execute(
        "SELECT * FROM user_question_progress WHERE user_id = ? AND question_id = ?",
        (user_id, question_id),
    ).fetchone()

    ans_str = json.dumps(user_answer, ensure_ascii=False)
    ts = now_iso()

    if row is None:
        attempts = 1
        correct_count = 1 if is_correct else 0
        wrong_count = 0 if is_correct else 1
        streak_correct = 1 if is_correct else 0
        in_mistakes = 0 if is_correct else 1
        is_favorite = 0
        cur.execute(
            """
            INSERT INTO user_question_progress
            (user_id, question_id, attempts, correct_count, wrong_count, streak_correct, in_mistakes, is_favorite, last_answer, last_correct, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                question_id,
                attempts,
                correct_count,
                wrong_count,
                streak_correct,
                in_mistakes,
                is_favorite,
                ans_str,
                1 if is_correct else 0,
                ts,
            ),
        )
    else:
        attempts = row["attempts"] + 1
        correct_count = row["correct_count"] + (1 if is_correct else 0)
        wrong_count = row["wrong_count"] + (0 if is_correct else 1)
        streak_correct = (row["streak_correct"] + 1) if is_correct else 0
        in_mistakes = row["in_mistakes"]
        if not is_correct:
            in_mistakes = 1
        elif in_mistakes == 1 and streak_correct >= auto_remove_streak:
            in_mistakes = 0
        cur.execute(
            """
            UPDATE user_question_progress
            SET attempts = ?, correct_count = ?, wrong_count = ?, streak_correct = ?,
                in_mistakes = ?, last_answer = ?, last_correct = ?, updated_at = ?
            WHERE user_id = ? AND question_id = ?
            """,
            (
                attempts,
                correct_count,
                wrong_count,
                streak_correct,
                in_mistakes,
                ans_str,
                1 if is_correct else 0,
                ts,
                user_id,
                question_id,
            ),
        )

    conn.commit()
    res = dict(
        cur.execute(
            "SELECT * FROM user_question_progress WHERE user_id = ? AND question_id = ?",
            (user_id, question_id),
        ).fetchone()
    )
    conn.close()
    return res


def update_question_flag(
    user_id: int, question_id: int, in_mistakes: Optional[int] = None, is_favorite: Optional[int] = None
) -> Dict[str, Any]:
    conn = get_conn()
    cur = conn.cursor()
    row = cur.execute(
        "SELECT * FROM user_question_progress WHERE user_id = ? AND question_id = ?",
        (user_id, question_id),
    ).fetchone()
    ts = now_iso()
    if row is None:
        cur.execute(
            """
            INSERT INTO user_question_progress
            (user_id, question_id, attempts, correct_count, wrong_count, streak_correct, in_mistakes, is_favorite, updated_at)
            VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?)
            """,
            (
                user_id,
                question_id,
                in_mistakes if in_mistakes is not None else 0,
                is_favorite if is_favorite is not None else 0,
                ts,
            ),
        )
    else:
        new_m = in_mistakes if in_mistakes is not None else row["in_mistakes"]
        new_f = is_favorite if is_favorite is not None else row["is_favorite"]
        cur.execute(
            "UPDATE user_question_progress SET in_mistakes = ?, is_favorite = ?, updated_at = ? WHERE user_id = ? AND question_id = ?",
            (new_m, new_f, ts, user_id, question_id),
        )
    conn.commit()
    res = dict(
        cur.execute(
            "SELECT * FROM user_question_progress WHERE user_id = ? AND question_id = ?",
            (user_id, question_id),
        ).fetchone()
    )
    conn.close()
    return res


def get_all_progress(user_id: int) -> Dict[int, Dict[str, Any]]:
    conn = get_conn()
    rows = conn.execute("SELECT * FROM user_question_progress WHERE user_id = ?", (user_id,)).fetchall()
    conn.close()
    return {r["question_id"]: dict(r) for r in rows}


def update_subjective_progress(
    user_id: int, subjective_id: int, status: str, note: Optional[str] = None
) -> Dict[str, Any]:
    conn = get_conn()
    cur = conn.cursor()
    row = cur.execute(
        "SELECT * FROM user_subjective_progress WHERE user_id = ? AND subjective_id = ?",
        (user_id, subjective_id),
    ).fetchone()
    ts = now_iso()
    if row is None:
        cur.execute(
            "INSERT INTO user_subjective_progress (user_id, subjective_id, status, note, updated_at) VALUES (?, ?, ?, ?, ?)",
            (user_id, subjective_id, status, note or "", ts),
        )
    else:
        new_note = note if note is not None else row["note"]
        cur.execute(
            "UPDATE user_subjective_progress SET status = ?, note = ?, updated_at = ? WHERE user_id = ? AND subjective_id = ?",
            (status, new_note, ts, user_id, subjective_id),
        )
    conn.commit()
    res = dict(
        cur.execute(
            "SELECT * FROM user_subjective_progress WHERE user_id = ? AND subjective_id = ?",
            (user_id, subjective_id),
        ).fetchone()
    )
    conn.close()
    return res


def get_all_subjective_progress(user_id: int) -> Dict[int, Dict[str, Any]]:
    conn = get_conn()
    rows = conn.execute("SELECT * FROM user_subjective_progress WHERE user_id = ?", (user_id,)).fetchall()
    conn.close()
    return {r["subjective_id"]: dict(r) for r in rows}


def save_mock_exam(
    user_id: int,
    title: str,
    total_questions: int,
    correct_count: int,
    score: float,
    duration_seconds: int,
    detail: List[Dict[str, Any]],
) -> Dict[str, Any]:
    conn = get_conn()
    cur = conn.cursor()
    ts = now_iso()
    cur.execute(
        """
        INSERT INTO user_mock_exams (user_id, title, total_questions, correct_count, score, duration_seconds, detail_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (user_id, title, total_questions, correct_count, score, duration_seconds, json.dumps(detail, ensure_ascii=False), ts),
    )
    exam_id = cur.lastrowid
    conn.commit()
    row = dict(cur.execute("SELECT * FROM user_mock_exams WHERE id = ?", (exam_id,)).fetchone())
    conn.close()
    return row


def get_mock_exams(user_id: int, limit: int = 15) -> List[Dict[str, Any]]:
    conn = get_conn()
    rows = conn.execute(
        """
        SELECT id, title, total_questions, correct_count, score, duration_seconds, created_at
        FROM user_mock_exams
        WHERE user_id = ?
        ORDER BY id DESC LIMIT ?
        """,
        (user_id, limit),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def reset_all_progress(user_id: int, scope: str = "all") -> None:
    conn = get_conn()
    cur = conn.cursor()
    if scope == "mistakes":
        cur.execute("UPDATE user_question_progress SET in_mistakes = 0 WHERE user_id = ?", (user_id,))
    elif scope == "all":
        cur.execute("DELETE FROM user_question_progress WHERE user_id = ?", (user_id,))
        cur.execute("DELETE FROM user_subjective_progress WHERE user_id = ?", (user_id,))
        cur.execute("DELETE FROM user_mock_exams WHERE user_id = ?", (user_id,))
    conn.commit()
    conn.close()


def record_past_answer(
    user_id: int, exam_id: str, question_id: int, user_answer: Any, is_correct: bool
) -> Dict[str, Any]:
    conn = get_conn()
    cur = conn.cursor()
    ts = now_iso()
    ans_str = json.dumps(user_answer, ensure_ascii=False)
    cur.execute(
        """
        INSERT INTO user_past_exam_progress (user_id, exam_id, question_id, user_answer, is_correct, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, exam_id, question_id)
        DO UPDATE SET user_answer = excluded.user_answer, is_correct = excluded.is_correct, updated_at = excluded.updated_at
        """,
        (user_id, exam_id, question_id, ans_str, 1 if is_correct else 0, ts),
    )
    conn.commit()
    row = dict(
        cur.execute(
            "SELECT * FROM user_past_exam_progress WHERE user_id = ? AND exam_id = ? AND question_id = ?",
            (user_id, exam_id, question_id),
        ).fetchone()
    )
    conn.close()
    return row


def get_past_exam_progress(user_id: int, exam_id: Optional[str] = None) -> Dict[str, Dict[int, Dict[str, Any]]]:
    conn = get_conn()
    if exam_id:
        rows = conn.execute(
            "SELECT * FROM user_past_exam_progress WHERE user_id = ? AND exam_id = ?",
            (user_id, exam_id),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM user_past_exam_progress WHERE user_id = ?",
            (user_id,),
        ).fetchall()
    conn.close()
    result: Dict[str, Dict[int, Dict[str, Any]]] = {}
    for r in rows:
        d = dict(r)
        try:
            d["user_answer"] = json.loads(d["user_answer"]) if d["user_answer"] else None
        except Exception:
            pass
        result.setdefault(d["exam_id"], {})[d["question_id"]] = d
    return result


def reset_past_exam(user_id: int, exam_id: str) -> None:
    conn = get_conn()
    conn.execute(
        "DELETE FROM user_past_exam_progress WHERE user_id = ? AND exam_id = ?",
        (user_id, exam_id),
    )
    conn.commit()
    conn.close()
