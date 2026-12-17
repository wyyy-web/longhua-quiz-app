const state = {
  authToken: localStorage.getItem("lh_auth_token") || "",
  username: localStorage.getItem("lh_username") || "",
  activeTab: "home",
  meta: null,
  studyMode: "practice", // practice | recite
  practiceScope: "all", // all | mistakes
  questions: [],
  currentIndex: 0,
  sessionAnswers: {}, // qid -> { userAnswer, isCorrect, correctAnswer, explanation, progress }
  multiSelection: new Set(),
  subjectives: [],
  cheatsheet: null,
  mock: {
    active: false,
    title: "",
    items: [],
    index: 0,
    answers: {}, // qid -> str or array
    secondsLeft: 0,
    totalSeconds: 0,
    timerId: null,
  },
  past: {
    papers: [],
    activePaper: null,
    filtered: [],
    index: 0,
    mode: "practice", // practice | recite
    multiSelection: new Set(),
  },
};

// ===== API Helper =====
async function api(url, opts = {}) {
  const headers = Object.assign({ "Content-Type": "application/json" }, opts.headers || {});
  if (state.authToken) headers["X-Auth-Token"] = state.authToken;
  const res = await fetch(url, Object.assign({}, opts, { headers }));
  if (res.status === 401 && !opts._skipAuthRedirect) {
    showAuthModal();
    throw new Error("Unauthorized");
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = await res.json();
      if (errJson && errJson.detail) msg = errJson.detail;
    } catch {
      const errText = await res.text();
      if (errText) msg = errText;
    }
    throw new Error(msg);
  }
  const ct = res.headers.get("content-type") || "";
  return ct.includes("application/json") ? res.json() : res.text();
}

function updateUserBadge() {
  const pill = document.getElementById("user-pill");
  const nameEl = document.getElementById("user-pill-name");
  if (state.username) {
    nameEl.textContent = state.username;
    pill.classList.remove("hidden");
  } else {
    pill.classList.add("hidden");
  }
}

function togglePasswordVisibility() {
  const inp = document.getElementById("auth-password");
  const btn = document.getElementById("toggle-pwd-btn");
  if (inp.type === "password") {
    inp.type = "text";
    btn.textContent = "🙈";
  } else {
    inp.type = "password";
    btn.textContent = "👁️";
  }
}

function showAuthModal(msg = "") {
  document.getElementById("auth-modal").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  const errEl = document.getElementById("auth-error");
  if (msg) {
    errEl.textContent = msg;
    errEl.classList.remove("hidden");
  } else {
    errEl.classList.add("hidden");
  }
  setTimeout(() => document.getElementById("auth-username").focus(), 60);
}

async function handleAuthSubmit() {
  const username = document.getElementById("auth-username").value.trim();
  const password = document.getElementById("auth-password").value;
  const errEl = document.getElementById("auth-error");
  const btn = document.getElementById("auth-submit");
  if (username.length < 2) {
    errEl.textContent = "用户名至少输入 2 个字符";
    errEl.classList.remove("hidden");
    return;
  }
  if (password.length < 4) {
    errEl.textContent = "密码至少输入 4 位";
    errEl.classList.remove("hidden");
    return;
  }
  btn.disabled = true;
  try {
    const res = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
      _skipAuthRedirect: true,
    });
    state.authToken = res.token;
    state.username = res.username;
    localStorage.setItem("lh_auth_token", res.token);
    localStorage.setItem("lh_username", res.username);
    document.getElementById("auth-modal").classList.add("hidden");
    document.body.style.overflow = "";
    errEl.classList.add("hidden");
    document.getElementById("auth-password").value = "";
    resetClientMemory();
    updateUserBadge();
    await bootstrapApp();
  } catch (e) {
    errEl.textContent = e.message || "登录失败，请重试";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
  }
}

function resetClientMemory() {
  clearInterval(state.mock.timerId);
  state.meta = null;
  state.questions = [];
  state.currentIndex = 0;
  state.sessionAnswers = {};
  state.multiSelection.clear();
  state.subjectives = [];
  state.cheatsheet = null;
  state.mock.active = false;
  state.past.papers = [];
  state.past.activePaper = null;
  state.past.filtered = [];
  state.past.index = 0;
  state.past.multiSelection.clear();
}

async function handleLogout() {
  if (!confirm(`当前登录账号：${state.username}\n\n确定退出并切换其他刷题账号吗？（你的刷题记录和错题本已安全保存在服务器）`)) return;
  try {
    await api("/api/auth/logout", { method: "POST", _skipAuthRedirect: true });
  } catch {}
  state.authToken = "";
  state.username = "";
  localStorage.removeItem("lh_auth_token");
  localStorage.removeItem("lh_username");
  resetClientMemory();
  updateUserBadge();
  switchTab("home");
  showAuthModal();
}

// ===== Theme & Navigation =====
function initTheme() {
  if (localStorage.getItem("lh_theme") === "dark") {
    document.body.classList.add("dark");
    document.getElementById("theme-toggle").textContent = "☀️";
  }
  document.getElementById("theme-toggle").onclick = () => {
    const isDark = document.body.classList.toggle("dark");
    localStorage.setItem("lh_theme", isDark ? "dark" : "light");
    document.getElementById("theme-toggle").textContent = isDark ? "☀️" : "🌙";
  };
}

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".tab-view").forEach((el) => el.classList.remove("active"));
  document.getElementById(`tab-${tab}`).classList.add("active");

  document.querySelectorAll(".nav-btn, .mnav-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tab);
  });

  if (tab === "home") loadMeta();
  if (tab === "practice" && state.questions.length === 0) loadPracticeList();
  if (tab === "mistakes") loadMistakesSummary();
  if (tab === "subjectives") loadSubjectives();
  if (tab === "mock") loadMeta();
  if (tab === "past") loadPastExamsList();
  if (tab === "cheatsheet") loadCheatsheet();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ===== Home Dashboard =====
async function loadMeta() {
  const m = await api("/api/meta");
  state.meta = m;

  document.getElementById("stat-done").textContent = `${m.total_done} / ${m.total_questions}`;
  document.getElementById("stat-acc").textContent = `${m.accuracy}%`;
  document.getElementById("stat-mistakes").textContent = m.total_mistakes;
  document.getElementById("stat-sub").textContent = `${m.sub_mastered} / ${m.total_subjectives}`;
  const setDone = document.getElementById("set-done-count");
  const setFav = document.getElementById("set-fav-count");
  if (setDone) setDone.textContent = `${m.total_done} 题`;
  if (setFav) setFav.textContent = `${m.total_favorites} 题`;

  const badge = document.getElementById("nav-mistake-badge");
  const mdot = document.getElementById("mnav-mistake-dot");
  if (m.total_mistakes > 0) {
    if (badge) {
      badge.textContent = m.total_mistakes;
      badge.classList.remove("hidden");
    }
    if (mdot) {
      mdot.textContent = m.total_mistakes;
      mdot.classList.remove("hidden");
    }
  } else {
    if (badge) badge.classList.add("hidden");
    if (mdot) mdot.classList.add("hidden");
  }

  // Populate module select if needed
  const modSel = document.getElementById("filter-module");
  const prevVal = modSel.value;
  modSel.innerHTML = `<option value="ALL">全部板块（${m.total_questions}题）</option>` +
    m.modules.map((mod) => `<option value="${escapeHtml(mod.name)}">${escapeHtml(mod.name)}（${mod.total}题）</option>`).join("");
  if (prevVal && [...modSel.options].some((o) => o.value === prevVal)) modSel.value = prevVal;

  // Render module cards (clean clickable cards, no redundant buttons)
  const grid = document.getElementById("module-cards");
  grid.innerHTML = m.modules.map((mod) => {
    const pct = mod.total ? Math.round((mod.done / mod.total) * 100) : 0;
    const isHot = mod.name.includes("2026");
    return `
      <div class="module-card clickable-card ${isHot ? "highlight" : ""}" onclick="quickStartModule('${escapeJs(mod.name)}', 'practice')">
        <div class="module-card-top">
          <div class="module-title">${isHot ? "🔥 " : ""}${escapeHtml(mod.name)}</div>
          <span class="card-chevron">›</span>
        </div>
        <div class="module-meta">
          <span>已刷 ${mod.done}/${mod.total}（${pct}%）</span>
          <span>正确率 ${mod.accuracy}% ${mod.mistakes ? `· <b style="color:var(--red)">错${mod.mistakes}</b>` : ""}</span>
        </div>
        <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
      </div>`;
  }).join("");

  // Mock history
  const histEl = document.getElementById("mock-history-list");
  if (histEl) {
    if (!m.mock_history || m.mock_history.length === 0) {
      histEl.innerHTML = `<p class="muted small">还没有模拟考记录，建议刷完核心板块后进行至少 1 次限时模拟。</p>`;
    } else {
      histEl.innerHTML = m.mock_history.map((h) => `
        <div class="mistake-item" style="margin-bottom:8px;">
          <div class="mistake-item-head">
            <strong>${escapeHtml(h.title)}</strong>
            <span class="tag ${h.score >= 60 ? "tag-green" : "tag-red"}">${h.score}分（${h.correct_count}/${h.total_questions}）${h.score >= 60 ? "合格" : "未达线"}</span>
          </div>
          <div class="muted small">用时 ${Math.floor(h.duration_seconds / 60)}分${h.duration_seconds % 60}秒 · ${h.created_at}</div>
        </div>`).join("");
    }
  }
}

function updateScopePill() {
  const pill = document.getElementById("scope-mistake-pill");
  if (!pill) return;
  const labels = {
    mistakes: "🎯 仅看错题本 · 切回全部 ✕",
    done: "✅ 仅看已刷过的题 · 切回全部 ✕",
    favorites: "⭐ 仅看我的收藏 · 切回全部 ✕",
  };
  const txt = labels[state.practiceScope];
  if (txt) {
    pill.textContent = txt;
    pill.classList.remove("hidden");
  } else {
    pill.classList.add("hidden");
  }
}

function clearMistakeScope() {
  state.practiceScope = "all";
  updateScopePill();
  loadPracticeList();
}

function quickStartScope(scope, mode) {
  document.getElementById("filter-module").value = "ALL";
  state.practiceScope = scope;
  updateScopePill();
  setStudyMode(mode, false);
  switchTab("practice");
  loadPracticeList();
}

function quickStartModule(modName, mode) {
  document.getElementById("filter-module").value = modName;
  state.practiceScope = "all";
  updateScopePill();
  setStudyMode(mode, false);
  switchTab("practice");
  loadPracticeList();
}

function quickStartMistakes(mode) {
  quickStartScope("mistakes", mode);
}

// ===== Practice & Recite Engine =====
function resetFilters() {
  document.getElementById("filter-module").value = "ALL";
  document.getElementById("filter-shuffle").checked = false;
  state.practiceScope = "all";
  updateScopePill();
  loadPracticeList();
}

function setStudyMode(mode, rerender = true) {
  state.studyMode = mode;
  document.getElementById("mode-practice-btn").classList.toggle("active", mode === "practice");
  document.getElementById("mode-recite-btn").classList.toggle("active", mode === "recite");
  if (rerender && state.questions.length > 0) renderCurrentQuestion();
}

async function loadPracticeList() {
  const params = new URLSearchParams();
  const mod = document.getElementById("filter-module").value;
  const shuffle = document.getElementById("filter-shuffle").checked;

  if (mod && mod !== "ALL") params.set("module", mod);
  if (state.practiceScope) params.set("filter_mode", state.practiceScope);
  if (shuffle) params.set("shuffle", "true");

  const data = await api(`/api/questions?${params.toString()}`);
  state.questions = data.items;
  state.currentIndex = 0;
  state.sessionAnswers = {};
  state.multiSelection.clear();

  const emptyEl = document.getElementById("practice-empty");
  const stageEl = document.getElementById("practice-stage");
  const navEl = document.getElementById("practice-nav-bar");

  if (state.questions.length === 0) {
    emptyEl.classList.remove("hidden");
    stageEl.classList.add("hidden");
    navEl.classList.add("hidden");
  } else {
    emptyEl.classList.add("hidden");
    stageEl.classList.remove("hidden");
    navEl.classList.remove("hidden");
    renderCurrentQuestion();
  }
}

function formatAnswerText(q) {
  if (q.type === "judge") return q.answer === "T" ? "正确" : "错误";
  if (Array.isArray(q.answer)) return q.answer.join("");
  return q.answer;
}

function renderCurrentQuestion() {
  const q = state.questions[state.currentIndex];
  if (!q) return;
  state.multiSelection.clear();

  const total = state.questions.length;
  document.getElementById("q-index-badge").textContent = `${state.currentIndex + 1} / ${total}`;
  document.getElementById("sheet-progress").textContent = `${state.currentIndex + 1}/${total}`;

  const typeMap = { single: "单选题", multi: "多选题", judge: "判断题" };
  document.getElementById("q-type-tag").textContent = typeMap[q.type] || q.type;
  document.getElementById("q-star-tag").textContent = q.priority === 3 ? "★★★ 必背" : q.priority === 2 ? "★★ 高频" : "★ 拓展";
  document.getElementById("q-module-tag").textContent = q.module;
  document.getElementById("q-source").textContent = `来源：${q.source}`;
  document.getElementById("q-stem").textContent = q.stem;

  const prog = (state.sessionAnswers[q.id] && state.sessionAnswers[q.id].progress) || q.progress;
  const favBtn = document.getElementById("btn-fav");
  const isFav = prog && prog.is_favorite === 1;
  favBtn.textContent = isFav ? "★ 已收藏" : "☆ 收藏";
  favBtn.classList.toggle("active", !!isFav);

  const mBtn = document.getElementById("btn-mistake-toggle");
  const inMistake = prog && prog.in_mistakes === 1;
  mBtn.classList.toggle("hidden", !inMistake);

  const ansRecord = state.sessionAnswers[q.id];
  const isRecite = state.studyMode === "recite";
  const showResult = isRecite || !!ansRecord;

  const correctSet = new Set(Array.isArray(q.answer) ? q.answer : [q.answer]);
  const userSet = new Set(
    ansRecord ? (Array.isArray(ansRecord.userAnswer) ? ansRecord.userAnswer : [ansRecord.userAnswer]) : []
  );

  const optContainer = document.getElementById("q-options");
  optContainer.innerHTML = q.options.map((opt) => {
    let cls = "option-item";
    if (showResult) {
      if (correctSet.has(opt.key)) cls += " correct";
      else if (userSet.has(opt.key)) cls += " wrong";
    }
    const displayKey = q.type === "judge" ? (opt.key === "T" ? "✓" : "✕") : opt.key;
    return `
      <button class="${cls}" data-key="${opt.key}" onclick="handleOptionClick('${opt.key}')">
        <span class="opt-key">${displayKey}</span>
        <span>${escapeHtml(opt.text)}</span>
      </button>`;
  }).join("");

  const multiBar = document.getElementById("multi-submit-bar");
  multiBar.classList.toggle("hidden", !(q.type === "multi" && !showResult));

  const fbBox = document.getElementById("q-feedback");
  if (showResult) {
    fbBox.classList.remove("hidden");
    const banner = document.getElementById("q-feedback-banner");
    if (isRecite && !ansRecord) {
      banner.className = "feedback-banner info";
      banner.textContent = "📖 背题模式 · 直接记核心要点";
    } else if (ansRecord.isCorrect) {
      banner.className = "feedback-banner ok";
      banner.textContent = "✅ 回答正确！";
    } else {
      banner.className = "feedback-banner err";
      banner.textContent = "❌ 回答错误（已自动收入错题本）";
    }
    document.getElementById("q-correct-ans").textContent = formatAnswerText(q);
    const streakNote = document.getElementById("q-streak-note");
    if (prog && prog.in_mistakes === 1) {
      streakNote.textContent = ` · 错题本中（连对 ${prog.streak_correct}/2 次自动移出）`;
    } else {
      streakNote.textContent = "";
    }
    document.getElementById("q-explanation").textContent = q.explanation;
  } else {
    fbBox.classList.add("hidden");
  }
}

async function handleOptionClick(key) {
  const q = state.questions[state.currentIndex];
  if (!q || state.studyMode === "recite" || state.sessionAnswers[q.id]) return;

  if (q.type === "multi") {
    if (state.multiSelection.has(key)) state.multiSelection.delete(key);
    else state.multiSelection.add(key);
    document.querySelectorAll("#q-options .option-item").forEach((el) => {
      el.classList.toggle("selected", state.multiSelection.has(el.dataset.key));
    });
    return;
  }

  await submitSingleOrJudge(q, key);
}

async function submitMultiAnswer() {
  const q = state.questions[state.currentIndex];
  if (!q || state.multiSelection.size === 0) {
    alert("请先至少选择一个选项");
    return;
  }
  const picked = Array.from(state.multiSelection).sort();
  await submitSingleOrJudge(q, picked);
}

async function submitSingleOrJudge(q, userAnswer) {
  const res = await api("/api/answer", {
    method: "POST",
    body: JSON.stringify({ question_id: q.id, answer: userAnswer }),
  });
  state.sessionAnswers[q.id] = {
    userAnswer,
    isCorrect: res.is_correct,
    correctAnswer: res.correct_answer,
    explanation: res.explanation,
    progress: res.progress,
  };
  q.progress = res.progress;
  renderCurrentQuestion();
  loadMeta();
}

async function toggleFavorite() {
  const q = state.questions[state.currentIndex];
  if (!q) return;
  const cur = q.progress && q.progress.is_favorite === 1 ? 0 : 1;
  const res = await api("/api/flag", {
    method: "POST",
    body: JSON.stringify({ question_id: q.id, is_favorite: cur }),
  });
  q.progress = res.progress;
  if (state.sessionAnswers[q.id]) state.sessionAnswers[q.id].progress = res.progress;
  renderCurrentQuestion();
  loadMeta();
}

async function removeCurrentMistake() {
  const q = state.questions[state.currentIndex];
  if (!q) return;
  const res = await api("/api/flag", {
    method: "POST",
    body: JSON.stringify({ question_id: q.id, in_mistakes: 0 }),
  });
  q.progress = res.progress;
  if (state.sessionAnswers[q.id]) state.sessionAnswers[q.id].progress = res.progress;
  renderCurrentQuestion();
  loadMeta();
}

function prevQuestion() {
  if (state.currentIndex > 0) {
    state.currentIndex--;
    renderCurrentQuestion();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function nextQuestion() {
  if (state.currentIndex < state.questions.length - 1) {
    state.currentIndex++;
    renderCurrentQuestion();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function openSheetModal() {
  const grid = document.getElementById("practice-sheet-grid");
  grid.innerHTML = state.questions.map((q, idx) => {
    let cls = "sheet-cell";
    const sAns = state.sessionAnswers[q.id];
    if (idx === state.currentIndex) cls += " cur";
    else if (sAns) cls += sAns.isCorrect ? " ok" : " err";
    else if (q.progress && q.progress.attempts > 0) cls += q.progress.last_correct ? " ok" : " err";
    return `<button class="${cls}" onclick="jumpToQuestion(${idx})">${idx + 1}</button>`;
  }).join("");
  document.getElementById("sheet-modal").classList.remove("hidden");
}
function closeSheetModal() { document.getElementById("sheet-modal").classList.add("hidden"); }
function jumpToQuestion(idx) {
  state.currentIndex = idx;
  closeSheetModal();
  renderCurrentQuestion();
}

// ===== Mistakes Summary =====
async function loadMistakesSummary() {
  const data = await api("/api/mistakes/summary");
  document.getElementById("mistake-advice").innerHTML = data.advice
    .map((a) => `<div class="advice-item">💡 ${escapeHtml(a)}</div>`)
    .join("");

  const maxCnt = data.by_module.length ? data.by_module[0].count : 1;
  document.getElementById("mistake-bars").innerHTML = data.by_module.map((m) => `
    <div class="weak-row">
      <div class="weak-label">${escapeHtml(m.module)}</div>
      <div class="weak-track"><div class="weak-fill" style="width:${Math.round((m.count / maxCnt) * 100)}%"></div></div>
      <strong>${m.count}题</strong>
    </div>`).join("");

  const listEl = document.getElementById("mistake-list");
  if (data.items.length === 0) {
    listEl.innerHTML = `<div class="empty-box">🎉 太棒了！当前错题本为空。</div>`;
    return;
  }
  const tMap = { single: "单选", multi: "多选", judge: "判断" };
  listEl.innerHTML = data.items.map((q) => `
    <div class="mistake-item">
      <div class="mistake-item-head">
        <div class="q-tags">
          <span class="tag tag-red">错 ${q.progress.wrong_count} 次</span>
          <span class="tag tag-blue">${tMap[q.type]}</span>
          <span class="tag tag-gray">${escapeHtml(q.module)}</span>
        </div>
        <button class="chip-btn" onclick="removeMistakeById(${q.id})">✓ 已掌握移出</button>
      </div>
      <div class="mistake-stem">${escapeHtml(q.stem)}</div>
      <div class="small"><strong>正确答案：</strong><span style="color:var(--green);font-weight:700">${formatAnswerText(q)}</span></div>
      <div class="small muted" style="margin-top:4px;"><strong>解析：</strong>${escapeHtml(q.explanation)}</div>
    </div>`).join("");
}

async function removeMistakeById(qid) {
  await api("/api/flag", { method: "POST", body: JSON.stringify({ question_id: qid, in_mistakes: 0 }) });
  loadMistakesSummary();
  loadMeta();
}

async function exportMistakes() {
  const md = await api("/api/mistakes/export");
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "2026深圳龙华网格员_错题总结本.md";
  a.click();
}

// ===== Subjectives =====
async function loadSubjectives() {
  const data = await api("/api/subjectives");
  state.subjectives = data.items;
  renderSubjectives();
}

function renderSubjectives() {
  const mod = document.getElementById("sub-filter-mod").value;
  const stFilter = document.getElementById("sub-filter-status").value;
  const items = state.subjectives.filter((s) => {
    if (mod !== "ALL" && s.module !== mod) return false;
    const st = s.progress.status;
    if (stFilter === "mastered" && st !== "mastered") return false;
    if (stFilter === "unmastered" && st === "mastered") return false;
    return true;
  });

  const el = document.getElementById("subjective-list");
  if (!items.length) {
    el.innerHTML = `<div class="empty-box">该筛选下暂无主观题</div>`;
    return;
  }

  el.innerHTML = items.map((s, idx) => {
    const isMastered = s.progress.status === "mastered";
    return `
      <div class="sub-card ${isMastered ? "mastered" : ""}">
        <div class="mistake-item-head">
          <div class="q-tags">
            <span class="tag tag-dark">#${idx + 1}</span>
            <span class="tag ${s.type === "case" ? "tag-red" : "tag-blue"}">${s.type === "case" ? "案例分析" : "简答/公文"}</span>
            <span class="tag tag-gray">${escapeHtml(s.module)}</span>
          </div>
          <span class="tag ${isMastered ? "tag-green" : "tag-gold"}">${isMastered ? "✓ 已掌握" : "待巩固"}</span>
        </div>
        <div class="sub-q">${escapeHtml(s.question)}</div>
        ${s.keywords && s.keywords.length ? `<div class="kw-row"><span class="small muted">得分关键词：</span>${s.keywords.map((k) => `<span class="kw-chip">${escapeHtml(k)}</span>`).join("")}</div>` : ""}
        <div class="btn-group">
          <button class="btn btn-primary btn-sm" onclick="toggleSubAnswer(${s.id}, this)">👁️ 展开参考答案</button>
          <button class="btn ${isMastered ? "btn-outline" : "btn-success"} btn-sm" onclick="markSubjective(${s.id}, '${isMastered ? "learning" : "mastered"}')">
            ${isMastered ? "取消掌握标记" : "✓ 标记已掌握"}
          </button>
        </div>
        <div id="sub-ans-${s.id}" class="sub-answer hidden">${escapeHtml(s.answer)}</div>
      </div>`;
  }).join("");
}

function toggleSubAnswer(id, btn) {
  const box = document.getElementById(`sub-ans-${id}`);
  const hidden = box.classList.toggle("hidden");
  btn.textContent = hidden ? "👁️ 展开参考答案" : "🙈 隐藏答案自测";
}

async function markSubjective(id, status) {
  await api("/api/subjectives/progress", {
    method: "POST",
    body: JSON.stringify({ subjective_id: id, status }),
  });
  const target = state.subjectives.find((x) => x.id === id);
  if (target) target.progress.status = status;
  renderSubjectives();
  loadMeta();
}

// ===== Mock Exam =====
async function startMockExam(mode) {
  const data = await api(`/api/mock/generate?mode=${mode}`);
  state.mock = {
    active: true,
    title: data.title,
    items: data.items,
    index: 0,
    answers: {},
    secondsLeft: data.time_limit_minutes * 60,
    totalSeconds: data.time_limit_minutes * 60,
    timerId: null,
  };
  document.getElementById("mock-lobby").classList.add("hidden");
  document.getElementById("mock-result").classList.add("hidden");
  document.getElementById("mock-running").classList.remove("hidden");
  document.getElementById("mock-title").textContent = data.title;

  renderMockQuestion();
  startMockTimer();
}

function startMockTimer() {
  clearInterval(state.mock.timerId);
  const update = () => {
    const s = Math.max(0, state.mock.secondsLeft);
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    document.getElementById("mock-timer").textContent = `${mm}:${ss}`;
    if (s <= 0) {
      clearInterval(state.mock.timerId);
      submitMockExam(true);
    }
    state.mock.secondsLeft--;
  };
  update();
  state.mock.timerId = setInterval(update, 1000);
}

function renderMockQuestion() {
  const m = state.mock;
  const q = m.items[m.index];
  const answeredCount = Object.keys(m.answers).filter((k) => {
    const v = m.answers[k];
    return Array.isArray(v) ? v.length > 0 : !!v;
  }).length;
  document.getElementById("mock-counter").textContent = `已答 ${answeredCount}/${m.items.length}`;

  const curAns = m.answers[q.id];
  const selectedSet = new Set(Array.isArray(curAns) ? curAns : curAns ? [curAns] : []);
  const tMap = { single: "单选题", multi: "多选题（可多选）", judge: "判断题" };

  document.getElementById("mock-question-area").innerHTML = `
    <div class="q-meta">
      <div class="q-tags">
        <span class="tag tag-dark">${m.index + 1} / ${m.items.length}</span>
        <span class="tag tag-blue">${tMap[q.type]}</span>
        <span class="tag tag-gray">${escapeHtml(q.module)}</span>
      </div>
    </div>
    <div class="q-stem">${escapeHtml(q.stem)}</div>
    <div class="options-list">
      ${q.options.map((opt) => {
        const displayKey = q.type === "judge" ? (opt.key === "T" ? "✓" : "✕") : opt.key;
        return `
          <button class="option-item ${selectedSet.has(opt.key) ? "selected" : ""}" onclick="pickMockOption(${q.id}, '${q.type}', '${opt.key}')">
            <span class="opt-key">${displayKey}</span>
            <span>${escapeHtml(opt.text)}</span>
          </button>`;
      }).join("")}
    </div>`;
  renderMockSheet();
}

function pickMockOption(qid, qtype, key) {
  if (qtype === "multi") {
    const cur = new Set(state.mock.answers[qid] || []);
    if (cur.has(key)) cur.delete(key);
    else cur.add(key);
    state.mock.answers[qid] = Array.from(cur).sort();
  } else {
    state.mock.answers[qid] = key;
  }
  renderMockQuestion();
}

function mockPrev() {
  if (state.mock.index > 0) {
    state.mock.index--;
    renderMockQuestion();
  }
}
function mockNext() {
  if (state.mock.index < state.mock.items.length - 1) {
    state.mock.index++;
    renderMockQuestion();
  }
}
function toggleMockSheet() {
  document.getElementById("mock-sheet-box").classList.toggle("hidden");
  renderMockSheet();
}
function renderMockSheet() {
  const m = state.mock;
  document.getElementById("mock-sheet-grid").innerHTML = m.items.map((q, idx) => {
    const v = m.answers[q.id];
    const hasAns = Array.isArray(v) ? v.length > 0 : !!v;
    let cls = "sheet-cell";
    if (idx === m.index) cls += " cur";
    else if (hasAns) cls += " answered";
    return `<button class="${cls}" onclick="state.mock.index=${idx};renderMockQuestion();">${idx + 1}</button>`;
  }).join("");
}

async function submitMockExam(auto = false) {
  const m = state.mock;
  if (!auto && !confirm("确认现在交卷并判分吗？错题将自动收录进错题本。")) return;
  clearInterval(m.timerId);
  const used = Math.max(1, m.totalSeconds - Math.max(0, m.secondsLeft));
  const payload = {
    title: m.title,
    duration_seconds: used,
    items: m.items.map((q) => ({ question_id: q.id, answer: m.answers[q.id] || null })),
  };
  const res = await api("/api/mock/submit", { method: "POST", body: JSON.stringify(payload) });

  document.getElementById("mock-running").classList.add("hidden");
  document.getElementById("mock-result").classList.remove("hidden");

  document.getElementById("mock-score-header").innerHTML = `
    <div class="score-big" style="color:${res.passed ? "var(--green)" : "var(--red)"}">${res.score} 分</div>
    <div style="font-weight:700;margin:4px 0;">${res.passed ? "🎉 超过 60 分笔试合格线！" : "⚠️ 未达 60 分线，错题已自动收进错题本"}</div>
    <div class="muted small">答对 ${res.correct_count} / ${res.total_questions} 题 · 用时 ${Math.floor(used / 60)}分${used % 60}秒</div>`;

  const wrongs = res.details.filter((d) => !d.is_correct);
  document.getElementById("mock-result-details").innerHTML =
    `<h3>本次错题解析（共 ${wrongs.length} 题）</h3>` +
    (wrongs.length === 0
      ? `<div class="empty-box">💯 全对！状态极佳！</div>`
      : wrongs.map((d, idx) => `
          <div class="mistake-item">
            <div class="mistake-stem">${idx + 1}. ${escapeHtml(d.stem)}</div>
            <div class="small">
              你的作答：<span style="color:var(--red)">${d.user_answer ? (Array.isArray(d.user_answer) ? d.user_answer.join("") : d.user_answer) : "未作答"}</span>
              &nbsp;|&nbsp;
              正确答案：<strong style="color:var(--green)">${Array.isArray(d.correct_answer) ? d.correct_answer.join("") : (d.correct_answer === "T" ? "正确" : d.correct_answer === "F" ? "错误" : d.correct_answer)}</strong>
            </div>
            <div class="small muted" style="margin-top:4px;">解析：${escapeHtml(d.explanation)}</div>
          </div>`).join(""));

  loadMeta();
}

function closeMockResult() {
  document.getElementById("mock-result").classList.add("hidden");
  document.getElementById("mock-lobby").classList.remove("hidden");
}

// ===== Cheatsheet =====
async function loadCheatsheet() {
  if (state.cheatsheet) return;
  const c = await api("/api/cheatsheet");
  state.cheatsheet = c;
  document.getElementById("cheatsheet-content").innerHTML = `
    <div class="card">
      <h2>📅 两天极限突击安排</h2>
      <div class="mock-modes">
        ${c.two_day_plan.map((p) => `
          <div class="mock-option-card">
            <h3>${escapeHtml(p.day)}</h3>
            <ul style="margin:0;padding-left:18px;font-size:0.9rem;">
              ${p.tasks.map((t) => `<li style="margin-bottom:6px;">${escapeHtml(t)}</li>`).join("")}
            </ul>
          </div>`).join("")}
      </div>
    </div>

    <div class="card">
      <h2>🚨 2026 新法红黑对比（考场最容易踩老题库的坑！）</h2>
      <div class="alert-table">
        ${c.new_law_alerts.map((a) => `
          <div class="law-card">
            <strong>${escapeHtml(a.topic)}</strong>
            <div class="law-old">❌ ${escapeHtml(a.old)}</div>
            <div class="law-new">✅ ${escapeHtml(a.new)}</div>
          </div>`).join("")}
      </div>
    </div>

    <div class="card">
      <h2>🔢 必背硬数字清单（考前 10 分钟必扫）</h2>
      <div class="num-grid">
        ${c.key_numbers.map((n) => `
          <div class="num-card">
            <div class="num-val">${escapeHtml(n.num)}</div>
            <div class="small">${escapeHtml(n.desc)}</div>
          </div>`).join("")}
      </div>
    </div>

    <div class="card">
      <h2>🧠 高频速记口诀</h2>
      <div class="num-grid">
        ${c.mnemonics.map((m) => `
          <div class="num-card">
            <div class="num-val">${escapeHtml(m.title)}</div>
            <div class="small">${escapeHtml(m.content)}</div>
          </div>`).join("")}
      </div>
    </div>

    <div class="card">
      <h2>✍️ 主观题 / 案例题万能“四段式”模板</h2>
      <div class="advice-list">
        ${c.subjective_template.map((s) => `
          <div class="advice-item">
            <strong>${escapeHtml(s.step)}</strong><br/>
            <span>${escapeHtml(s.tip)}</span>
          </div>`).join("")}
      </div>
    </div>`;
}

// ===== Reset =====
async function confirmReset(scope) {
  const msg = scope === "all" ? "确定要清空所有刷题记录、错题本和模拟成绩吗？此操作不可恢复。" : "确定要清空当前错题本标记吗？";
  if (!confirm(msg)) return;
  await api("/api/reset", { method: "POST", body: JSON.stringify({ scope }) });
  state.sessionAnswers = {};
  await loadMeta();
  if (state.activeTab === "mistakes") loadMistakesSummary();
  alert("已重置完成");
}

// ===== Keyboard Shortcuts (Desktop) =====
// ===== Past Exams (Standalone, Not Counted in Home Total) =====
async function loadPastExamsList() {
  const data = await api("/api/past-exams");
  state.past.papers = data.items || [];
  document.getElementById("past-runner").classList.add("hidden");
  document.getElementById("past-lobby").classList.remove("hidden");

  const listEl = document.getElementById("past-paper-list");
  listEl.innerHTML = state.past.papers.map((p) => {
    const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
    return `
      <div class="past-card clickable-card" onclick="openPastExam('${escapeJs(p.id)}', 'practice')">
        <div>
          <div class="past-card-head">
            <span class="past-year-badge">${p.year} 真题卷</span>
            <span class="muted small">建议 ${p.duration_minutes} 分钟 · 共 ${p.total} 题 <span class="card-chevron" style="margin-left:4px;">›</span></span>
          </div>
          <h3>${escapeHtml(p.title)}</h3>
          <p class="muted small" style="margin:0 0 12px;">${escapeHtml(p.subtitle)}</p>
          <div class="module-meta" style="margin-bottom:6px;">
            <span>独立进度 ${p.done}/${p.total}（${pct}%）</span>
            <span>正确率 ${p.accuracy}% ${p.wrong ? `· <b style="color:var(--red)">错${p.wrong}</b>` : ""}</span>
          </div>
          <div class="progress-bar"><div class="progress-fill" style="width:${pct}%"></div></div>
        </div>
      </div>`;
  }).join("");
}

async function openPastExam(examId, mode = "practice") {
  const data = await api(`/api/past-exams/${examId}`);
  state.past.activePaper = data;
  state.past.mode = mode;
  state.past.index = 0;
  state.past.multiSelection.clear();

  document.getElementById("past-only-wrong").checked = false;
  document.getElementById("past-paper-title").textContent = data.title;
  document.getElementById("past-paper-notice").textContent = data.notice || "";
  document.getElementById("past-mode-practice").classList.toggle("active", mode === "practice");
  document.getElementById("past-mode-recite").classList.toggle("active", mode === "recite");
  document.getElementById("past-sheet-box").classList.add("hidden");

  document.getElementById("past-lobby").classList.add("hidden");
  document.getElementById("past-runner").classList.remove("hidden");

  applyPastFilter();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function closePastRunner() {
  state.past.activePaper = null;
  loadPastExamsList();
}

function setPastMode(mode) {
  state.past.mode = mode;
  document.getElementById("past-mode-practice").classList.toggle("active", mode === "practice");
  document.getElementById("past-mode-recite").classList.toggle("active", mode === "recite");
  if (state.past.filtered.length > 0) renderPastQuestion();
}

function applyPastFilter() {
  const paper = state.past.activePaper;
  if (!paper) return;
  const onlyWrong = document.getElementById("past-only-wrong").checked;
  state.past.filtered = onlyWrong
    ? paper.questions.filter((q) => q.progress && q.progress.is_correct === 0)
    : paper.questions.slice();
  state.past.index = 0;
  state.past.multiSelection.clear();

  const emptyEl = document.getElementById("past-empty");
  const stageEl = document.getElementById("past-stage");
  const navEl = document.getElementById("past-nav-bar");
  if (state.past.filtered.length === 0) {
    emptyEl.classList.remove("hidden");
    stageEl.classList.add("hidden");
    navEl.classList.add("hidden");
  } else {
    emptyEl.classList.add("hidden");
    stageEl.classList.remove("hidden");
    navEl.classList.remove("hidden");
    renderPastQuestion();
  }
}

function renderPastQuestion() {
  const list = state.past.filtered;
  const q = list[state.past.index];
  if (!q) return;
  state.past.multiSelection.clear();

  const total = list.length;
  document.getElementById("past-index-badge").textContent = `${state.past.index + 1} / ${total}`;
  document.getElementById("past-sheet-prog").textContent = `${state.past.index + 1}/${total}`;
  const tMap = { single: "单选题", multi: "多选题", judge: "判断题" };
  document.getElementById("past-type-tag").textContent = tMap[q.type] || q.type;
  document.getElementById("past-section-tag").textContent = q.section || "历年真题";
  document.getElementById("past-stem").textContent = q.stem;

  const isRecite = state.past.mode === "recite";
  const prog = q.progress;
  const showResult = isRecite || !!prog;

  const correctSet = new Set(Array.isArray(q.answer) ? q.answer : [q.answer]);
  const userAns = prog ? prog.user_answer : null;
  const userSet = new Set(Array.isArray(userAns) ? userAns : userAns ? [userAns] : []);

  document.getElementById("past-options").innerHTML = q.options.map((opt) => {
    let cls = "option-item";
    if (showResult) {
      if (correctSet.has(opt.key)) cls += " correct";
      else if (userSet.has(opt.key)) cls += " wrong";
    }
    const displayKey = q.type === "judge" ? (opt.key === "T" ? "✓" : "✕") : opt.key;
    return `
      <button class="${cls}" data-key="${opt.key}" onclick="handlePastOptionClick('${opt.key}')">
        <span class="opt-key">${displayKey}</span>
        <span>${escapeHtml(opt.text)}</span>
      </button>`;
  }).join("");

  document.getElementById("past-multi-bar").classList.toggle("hidden", !(q.type === "multi" && !showResult));

  const fb = document.getElementById("past-feedback");
  if (showResult) {
    fb.classList.remove("hidden");
    const banner = document.getElementById("past-feedback-banner");
    if (isRecite && !prog) {
      banner.className = "feedback-banner info";
      banner.textContent = "📖 背题模式 · 直接记真题答案与考点";
    } else if (prog.is_correct === 1) {
      banner.className = "feedback-banner ok";
      banner.textContent = "✅ 回答正确！";
    } else {
      banner.className = "feedback-banner err";
      banner.textContent = "❌ 回答错误（本卷错题独立记录，可勾选“仅看本卷错题”复习）";
    }
    document.getElementById("past-correct-ans").textContent = formatAnswerText(q);
    document.getElementById("past-explanation").textContent = q.explanation;
  } else {
    fb.classList.add("hidden");
  }
  renderPastSheet();
}

async function handlePastOptionClick(key) {
  const q = state.past.filtered[state.past.index];
  if (!q || state.past.mode === "recite" || q.progress) return;

  if (q.type === "multi") {
    if (state.past.multiSelection.has(key)) state.past.multiSelection.delete(key);
    else state.past.multiSelection.add(key);
    document.querySelectorAll("#past-options .option-item").forEach((el) => {
      el.classList.toggle("selected", state.past.multiSelection.has(el.dataset.key));
    });
    return;
  }
  await submitPastAnswer(q, key);
}

async function submitPastMulti() {
  const q = state.past.filtered[state.past.index];
  if (!q || state.past.multiSelection.size === 0) {
    alert("请先至少选择一个选项");
    return;
  }
  await submitPastAnswer(q, Array.from(state.past.multiSelection).sort());
}

async function submitPastAnswer(q, userAnswer) {
  const examId = state.past.activePaper.id;
  const res = await api(`/api/past-exams/${examId}/answer`, {
    method: "POST",
    body: JSON.stringify({ question_id: q.id, answer: userAnswer }),
  });
  q.progress = {
    user_answer: userAnswer,
    is_correct: res.is_correct ? 1 : 0,
  };
  renderPastQuestion();
}

function pastPrev() {
  if (state.past.index > 0) {
    state.past.index--;
    renderPastQuestion();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function pastNext() {
  if (state.past.index < state.past.filtered.length - 1) {
    state.past.index++;
    renderPastQuestion();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function togglePastSheet() {
  document.getElementById("past-sheet-box").classList.toggle("hidden");
  renderPastSheet();
}

function renderPastSheet() {
  const grid = document.getElementById("past-sheet-grid");
  if (!grid) return;
  grid.innerHTML = state.past.filtered.map((q, idx) => {
    let cls = "sheet-cell";
    if (idx === state.past.index) cls += " cur";
    else if (q.progress) cls += q.progress.is_correct === 1 ? " ok" : " err";
    return `<button class="${cls}" onclick="state.past.index=${idx};renderPastQuestion();">${idx + 1}</button>`;
  }).join("");
}

async function resetActivePastExam() {
  const paper = state.past.activePaper;
  if (!paper) return;
  if (!confirm(`确定要重置《${paper.title}》的做题记录吗？不影响主页 378 题库。`)) return;
  await api(`/api/past-exams/${paper.id}/reset`, { method: "POST" });
  await openPastExam(paper.id, state.past.mode);
}

document.addEventListener("keydown", (e) => {
  if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
  if (state.activeTab === "past" && state.past.activePaper && state.past.filtered.length > 0) {
    if (e.key === "ArrowLeft") pastPrev();
    else if (e.key === "ArrowRight") pastNext();
    else if (e.key === "Enter") {
      const q = state.past.filtered[state.past.index];
      if (q && q.type === "multi" && !q.progress && state.past.mode === "practice") submitPastMulti();
      else pastNext();
    } else {
      const k = e.key.toUpperCase();
      const q = state.past.filtered[state.past.index];
      if (!q) return;
      const mapNum = { "1": "A", "2": "B", "3": "C", "4": "D" };
      const picked = mapNum[k] || k;
      if (q.type === "judge" && (k === "1" || k === "T")) handlePastOptionClick("T");
      else if (q.type === "judge" && (k === "2" || k === "F")) handlePastOptionClick("F");
      else if (["A", "B", "C", "D", "E"].includes(picked)) handlePastOptionClick(picked);
    }
    return;
  }
  if (state.activeTab !== "practice" || state.questions.length === 0) return;

  if (e.key === "ArrowLeft") prevQuestion();
  else if (e.key === "ArrowRight") nextQuestion();
  else if (e.key === "Enter") {
    const q = state.questions[state.currentIndex];
    if (q && q.type === "multi" && !state.sessionAnswers[q.id] && state.studyMode === "practice") submitMultiAnswer();
    else nextQuestion();
  } else {
    const k = e.key.toUpperCase();
    const q = state.questions[state.currentIndex];
    if (!q) return;
    const mapNum = { "1": "A", "2": "B", "3": "C", "4": "D" };
    const picked = mapNum[k] || k;
    if (q.type === "judge" && (k === "1" || k === "T")) handleOptionClick("T");
    else if (q.type === "judge" && (k === "2" || k === "F")) handleOptionClick("F");
    else if (["A", "B", "C", "D", "E"].includes(picked)) handleOptionClick(picked);
  }
});

// ===== Utils =====
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function escapeJs(str) {
  return String(str ?? "").replace(/'/g, "\\'");
}

// ===== Bootstrap =====
async function bootstrapApp() {
  await loadMeta();
}

document.addEventListener("DOMContentLoaded", async () => {
  initTheme();
  document.querySelectorAll(".nav-btn, .mnav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  document.getElementById("auth-submit").addEventListener("click", handleAuthSubmit);
  document.getElementById("auth-password").addEventListener("keydown", (e) => {
    if (e.key === "Enter") handleAuthSubmit();
  });
  document.getElementById("auth-username").addEventListener("keydown", (e) => {
    if (e.key === "Enter") document.getElementById("auth-password").focus();
  });

  if (!state.authToken) {
    showAuthModal();
    return;
  }

  try {
    const me = await api("/api/auth/me", { _skipAuthRedirect: true });
    state.username = me.username;
    localStorage.setItem("lh_username", me.username);
    updateUserBadge();
    await bootstrapApp();
  } catch {
    state.authToken = "";
    state.username = "";
    localStorage.removeItem("lh_auth_token");
    localStorage.removeItem("lh_username");
    updateUserBadge();
    showAuthModal();
  }
});
