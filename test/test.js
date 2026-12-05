// ==========================================================================
// RJ ACADEMY PRO - Core Functional Script (v29.1 LOCK FIX)
// Multi-Subject | Server-Side Lock + localStorage Backup | Server Timer
// Login Required | Question Shuffle
// ==========================================================================

const WORKER_URL = "https://rj-test-backen.internationalbgi.workers.dev";
const DASHBOARD_URL = "https://surya-study.pages.dev";

// Global State
let testConfig = null;
let currentQIndex = 0;
let userAnswers = {};
let flaggedQuestions = new Set();
let visitedQuestions = new Set();
let timerInterval = null;
let timeRemaining = 0;
let studentName = "";
let currentSubject = "english";
let isSubmitting = false;
let testStarted = false;
let sessionId = "";
let serverSyncInterval = null;

// FAB Dragging State
let fabDragState = {
    isDragging: false,
    startX: 0,
    startY: 0,
    initialLeft: 0,
    initialTop: 0,
    dragDistance: 0
};

// ==================== HELPERS: LOCAL LOCK BACKUP ====================
function localLockKey(subject) {
    return `submitted_${String(subject || "english").toLowerCase().trim()}`;
}
function localLockTimeKey(subject) {
    return `submitted_time_${String(subject || "english").toLowerCase().trim()}`;
}
function setLocalLock(subject) {
    try {
        localStorage.setItem(localLockKey(subject), "true");
        localStorage.setItem(localLockTimeKey(subject), Date.now().toString());
    } catch (e) {}
}
function clearLocalLock(subject) {
    try {
        localStorage.removeItem(localLockKey(subject));
        localStorage.removeItem(localLockTimeKey(subject));
    } catch (e) {}
}
function hasLocalLock(subject) {
    try {
        return localStorage.getItem(localLockKey(subject)) === "true";
    } catch (e) {
        return false;
    }
}

// ==================== INIT ====================
document.addEventListener("DOMContentLoaded", () => {
    const urlParams = new URLSearchParams(window.location.search);
    currentSubject = (urlParams.get("subject") || "english").toLowerCase().trim();

    // 🔒 STRICT LOGIN CHECK — No fallback to "Student"
    const loggedInName =
        localStorage.getItem("rj_student_name") ||
        localStorage.getItem("rjStudyUsername") ||
        sessionStorage.getItem("student_name") ||
        "";

    const cleanName = String(loggedInName).trim();

    if (!cleanName || cleanName.toLowerCase() === "student" || cleanName.length < 2) {
        showLockedScreen(
            "LOGIN REQUIRED",
            "Please login from Dashboard first to start the test.\nRedirecting..."
        );
        setTimeout(() => {
            window.location.href = DASHBOARD_URL;
        }, 2500);
        return;
    }

    studentName = cleanName;
    sessionStorage.setItem("student_name", studentName);

    // Local lock is a hint only. Ask the Worker before blocking so admin unlocks apply immediately.
    if (hasLocalLock(currentSubject)) {
        showLockedScreen("CHECKING TEST ACCESS", "Verifying your test access with the server...");
        verifyServerLockAndMaybeUnlock();
        return;
    }

    initFabDraggable();
    initDashboardBtn();
    fetchConfigAndInit();
});

// Server is authoritative when a local backup lock exists.
async function verifyServerLockAndMaybeUnlock() {
    try {
        const res = await fetch(
            `${WORKER_URL}/api/check-lock?student=${encodeURIComponent(studentName)}&subject=${encodeURIComponent(currentSubject)}&t=${Date.now()}`,
            { cache: "no-store" }
        );
        const data = await res.json();
        if (data && data.locked === false) {
            clearLocalLock(currentSubject);
            initFabDraggable();
            initDashboardBtn();
            await fetchConfigAndInit();
            return;
        }
        showLockedScreen(
            "TEST ALREADY SUBMITTED",
            `You have already completed the ${currentSubject.toUpperCase()} test.\nYou can start a fresh attempt using the button below.`,
            true
        );
    } catch (e) {
        showLockedScreen("CONNECTION ERROR", "Could not verify test access. Please refresh when internet is available.");
    }
}

// ==================== FETCH CONFIG ====================
async function fetchConfigAndInit() {
    try {
        const res = await fetch(
            `${WORKER_URL}/api/config?subject=${encodeURIComponent(currentSubject)}&student=${encodeURIComponent(studentName)}&t=${Date.now()}`
        );

        const data = await res.json();

        // 🔒 Server says already submitted (from /api/config itself)
        if (res.status === 403 || data.locked === true || data.error === "ALREADY_SUBMITTED") {
            setLocalLock(currentSubject);
            showLockedScreen(
                "TEST ALREADY SUBMITTED",
                `You have already completed the ${currentSubject.toUpperCase()} test.\nYou can start a fresh attempt using the button below.`,
                true
            );
            return;
        }

        if (data.error === "LOGIN_REQUIRED" || res.status === 401) {
            showLockedScreen("LOGIN REQUIRED", "Please login from Dashboard first.");
            setTimeout(() => { window.location.href = DASHBOARD_URL; }, 2500);
            return;
        }

        if (!res.ok) throw new Error(data.error || "Server Error");

        testConfig = data;

        if (testConfig.status && testConfig.status !== "open") {
            showLockedScreen(
                "TEST CURRENTLY CLOSED",
                "This test is currently closed or locked by Admin."
            );
            return;
        }

        if (!testConfig.questions || !Array.isArray(testConfig.questions) || testConfig.questions.length === 0) {
            showLockedScreen(
                "NO QUESTIONS FOUND",
                `No questions available for ${currentSubject.toUpperCase()}. Please contact Admin.`
            );
            return;
        }

        if (testConfig.subject) currentSubject = testConfig.subject.toLowerCase();

        // Double-check lock via dedicated endpoint
        checkLockStatus();
    } catch (err) {
        console.error("Config fetch error:", err);
        showLockedScreen(
            "CONNECTION ERROR",
            "Could not load test. Please check internet and try again."
        );
    }
}

// ==================== SERVER-SIDE LOCK CHECK ====================
async function checkLockStatus() {
    try {
        const res = await fetch(
            `${WORKER_URL}/api/check-lock?student=${encodeURIComponent(studentName)}&subject=${encodeURIComponent(currentSubject)}&t=${Date.now()}`
        );
        const data = await res.json();

        if (data.locked === true) {
            setLocalLock(currentSubject);
            showLockedScreen(
                "TEST ALREADY SUBMITTED",
                `You have already completed the ${currentSubject.toUpperCase()} test.\nYou can start a fresh attempt using the button below.`,
                true
            );
            return;
        }

        // Agar server pe lock nahi — local bhi clear
        if (data.locked === false) {
            clearLocalLock(currentSubject);
        }

        beginTest();
    } catch (err) {
        console.error("Lock check error:", err);
        // Network fail — local lock pe bharosa karo
        if (hasLocalLock(currentSubject)) {
            showLockedScreen(
                "TEST ALREADY SUBMITTED",
                `You have already completed the ${currentSubject.toUpperCase()} test.`,
                true
            );
            return;
        }
        // No local lock + network error — allow test (better UX)
        beginTest();
    }
}

// ==================== START TEST ====================
async function beginTest() {
    const titleEl = document.getElementById("test-title-display");
    if (titleEl) {
        titleEl.innerText = testConfig.title || testConfig.testName || currentSubject.toUpperCase();
    }

    if (!testStarted) {
        testStarted = true;
        try {
            const startRes = await fetch(`${WORKER_URL}/api/start`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    studentName: studentName,
                    subject: currentSubject
                })
            });
            const startData = await startRes.json();

            // Server ne bola already submitted
            if (startData.error === "ALREADY_SUBMITTED" || startData.locked === true) {
                setLocalLock(currentSubject);
                showLockedScreen(
                    "TEST ALREADY SUBMITTED",
                    `You have already completed the ${currentSubject.toUpperCase()} test.`,
                    true
                );
                return;
            }

            if (startData.sessionId) sessionId = startData.sessionId;
            if (typeof startData.timeRemaining === "number") {
                timeRemaining = startData.timeRemaining;
            } else {
                timeRemaining = (testConfig.durationMinutes || testConfig.duration || 15) * 60;
            }
        } catch (e) {
            console.warn("Start alert failed (non-critical):", e);
            timeRemaining = (testConfig.durationMinutes || testConfig.duration || 15) * 60;
        }
    }

    startTimer();
    startServerSync();
    renderQuestion(0);
    renderMatrix();
}

// ==================== TIMER ====================
function startTimer() {
    if (timerInterval) clearInterval(timerInterval);
    updateTimerDisplay();
    timerInterval = setInterval(() => {
        timeRemaining--;
        updateTimerDisplay();
        if (timeRemaining <= 0) {
            clearInterval(timerInterval);
            autoSubmitOnTimeout();
        }
    }, 1000);
}

function startServerSync() {
    if (serverSyncInterval) clearInterval(serverSyncInterval);
    serverSyncInterval = setInterval(async () => {
        try {
            const res = await fetch(`${WORKER_URL}/api/sync-timer`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    studentName: studentName,
                    subject: currentSubject,
                    sessionId: sessionId
                })
            });
            const data = await res.json();
            if (data.success && typeof data.timeRemaining === "number") {
                timeRemaining = data.timeRemaining;
                if (timeRemaining <= 0) {
                    clearInterval(timerInterval);
                    clearInterval(serverSyncInterval);
                    autoSubmitOnTimeout();
                }
            }
            if (data.forceSubmit) {
                clearInterval(timerInterval);
                clearInterval(serverSyncInterval);
                autoSubmitOnTimeout();
            }
        } catch (e) {}
    }, 15000);
}

function updateTimerDisplay() {
    const hours = Math.floor(timeRemaining / 3600);
    const mins = Math.floor((timeRemaining % 3600) / 60);
    const secs = timeRemaining % 60;

    const display = [hours, mins, secs]
        .map(v => String(v).padStart(2, "0"))
        .filter((v, i) => i > 0 || v !== "00")
        .join(":");

    const timerElem = document.getElementById("time-left");
    const timerBox = document.getElementById("timer-box");
    if (timerElem) {
        timerElem.innerText = display;
        if (timeRemaining <= 60) {
            timerElem.style.color = "#EF4444";
            if (timerBox) timerBox.classList.add("timer-warning");
        } else {
            timerElem.style.color = "";
            if (timerBox) timerBox.classList.remove("timer-warning");
        }
    }
}

// ==================== QUESTION RENDER ====================
function renderQuestion(index) {
    if (!testConfig || !testConfig.questions || !testConfig.questions[index]) return;

    currentQIndex = index;
    visitedQuestions.add(index);

    const nextLabel = document.getElementById("mob-next-label");
    if (nextLabel) nextLabel.innerText = index === testConfig.questions.length - 1 ? "Save & Submit" : "Next & Save";

    const q = testConfig.questions[index];
    const questionContent = q.question || q.text || q.questionText || q.title || "";

    const qNumEl = document.getElementById("q-number");
    if (qNumEl) qNumEl.innerText = `Q.${index + 1}`;

    const qTextEl = document.getElementById("question-text");
    if (qTextEl) qTextEl.innerText = questionContent;

    const flagBtn = document.getElementById("flag-btn");
    if (flagBtn) {
        flagBtn.classList.toggle("flagged", flaggedQuestions.has(index));
    }

    const imgContainer = document.getElementById("question-image-container");
    const imgEl = document.getElementById("question-image");
    const imageUrl = q.imageUrl || q.image || q.img || "";
    if (imgContainer && imgEl) {
        if (imageUrl) {
            imgEl.src = imageUrl;
            imgContainer.classList.remove("hidden");
        } else {
            imgContainer.classList.add("hidden");
        }
    }

    const optsContainer = document.getElementById("options-container");
    if (!optsContainer) return;
    optsContainer.innerHTML = "";

    const optionsList = q.options || q.choices || [];
    const isSubjective = q.type === "subjective" || q.type === "text" || optionsList.length === 0;

    if (isSubjective) {
        const textarea = document.createElement("textarea");
        textarea.className = "subjective-textarea";
        textarea.placeholder = "Type your answer here...";
        if (userAnswers[index] !== undefined) textarea.value = userAnswers[index];

        textarea.oninput = (e) => {
            userAnswers[index] = e.target.value;
            updateMatrixButtonState(index);
        };
        optsContainer.appendChild(textarea);
    } else {
        const labels = ["A", "B", "C", "D", "E"];
        optionsList.forEach((optText, optIdx) => {
            const optCard = document.createElement("div");
            optCard.className = `option-card ${userAnswers[index] === optIdx ? "selected" : ""}`;
            optCard.onclick = () => selectOption(optIdx);
            optCard.innerHTML = `
                <div class="opt-index">${labels[optIdx] || optIdx + 1}</div>
                <div class="opt-label">${optText}</div>
            `;
            optsContainer.appendChild(optCard);
        });
    }

    renderMatrix();
}

function selectOption(optIndex) {
    userAnswers[currentQIndex] = optIndex;
    renderQuestion(currentQIndex);
}

function toggleFlag() {
    if (flaggedQuestions.has(currentQIndex)) {
        flaggedQuestions.delete(currentQIndex);
    } else {
        flaggedQuestions.add(currentQIndex);
    }
    renderQuestion(currentQIndex);
}

function nextQuestion() {
    if (!testConfig || !testConfig.questions) return;
    if (currentQIndex < testConfig.questions.length - 1) {
        renderQuestion(currentQIndex + 1);
    } else {
        openSubmitConfirm();
    }
}

function prevQuestion() {
    if (currentQIndex > 0) {
        renderQuestion(currentQIndex - 1);
    }
}

// ==================== MATRIX ====================
function renderMatrix() {
    const grid = document.getElementById("palette-grid");
    if (!grid || !testConfig) return;
    grid.innerHTML = "";

    testConfig.questions.forEach((_, idx) => {
        const btn = document.createElement("button");
        btn.className = "p-item";
        btn.innerText = idx + 1;

        if (idx === currentQIndex) btn.classList.add("active-q");

        const isAnswered =
            userAnswers[idx] !== undefined &&
            userAnswers[idx] !== "" &&
            String(userAnswers[idx]).trim() !== "";

        if (isAnswered) {
            btn.classList.add("status-answered");
        } else if (flaggedQuestions.has(idx)) {
            btn.classList.add("status-flagged");
        } else if (visitedQuestions.has(idx)) {
            btn.classList.add("status-visited");
        }

        btn.onclick = () => {
            renderQuestion(idx);
            if (window.innerWidth <= 992) toggleMatrix();
        };
        grid.appendChild(btn);
    });
}

function updateMatrixButtonState(idx) {
    const grid = document.getElementById("palette-grid");
    if (!grid) return;
    const btn = grid.children[idx];
    if (!btn) return;

    const isAnswered =
        userAnswers[idx] !== undefined && String(userAnswers[idx]).trim() !== "";

    if (isAnswered) {
        btn.classList.add("status-answered");
        btn.classList.remove("status-visited");
    } else {
        btn.classList.remove("status-answered");
        if (visitedQuestions.has(idx)) btn.classList.add("status-visited");
    }
}

function toggleMatrix() {
    const sidebar = document.getElementById("sidebar");
    if (sidebar) sidebar.classList.toggle("active-matrix");
}

// ==================== FAB ====================
function initFabDraggable() {
    const fab = document.getElementById("draggable-fab");
    if (!fab) return;

    const startDrag = (e) => {
        fabDragState.isDragging = true;
        fabDragState.dragDistance = 0;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        fabDragState.startX = clientX;
        fabDragState.startY = clientY;
        const rect = fab.getBoundingClientRect();
        fabDragState.initialLeft = rect.left;
        fabDragState.initialTop = rect.top;
        fab.style.transition = "none";
        fab.style.bottom = "auto";
        fab.style.right = "auto";
        fab.style.left = `${rect.left}px`;
        fab.style.top = `${rect.top}px`;
    };

    const doDrag = (e) => {
        if (!fabDragState.isDragging) return;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        const deltaX = clientX - fabDragState.startX;
        const deltaY = clientY - fabDragState.startY;
        fabDragState.dragDistance = Math.hypot(deltaX, deltaY);
        let newLeft = fabDragState.initialLeft + deltaX;
        let newTop = fabDragState.initialTop + deltaY;
        const maxLeft = window.innerWidth - fab.offsetWidth - 10;
        const maxTop = window.innerHeight - fab.offsetHeight - 10;
        newLeft = Math.max(10, Math.min(newLeft, maxLeft));
        newTop = Math.max(10, Math.min(newTop, maxTop));
        fab.style.left = `${newLeft}px`;
        fab.style.top = `${newTop}px`;
    };

    const stopDrag = () => {
        if (!fabDragState.isDragging) return;
        fabDragState.isDragging = false;
        fab.style.transition = "transform 0.1s ease";
        if (fabDragState.dragDistance < 12) toggleMatrix();
    };

    fab.addEventListener("touchstart", startDrag, { passive: true });
    window.addEventListener("touchmove", doDrag, { passive: true });
    window.addEventListener("touchend", stopDrag);
    fab.addEventListener("mousedown", startDrag);
    window.addEventListener("mousemove", doDrag);
    window.addEventListener("mouseup", stopDrag);
}

// ==================== SUBMISSION ====================
function openSubmitConfirm() {
    if (isSubmitting) return;
    const total = testConfig.questions.length;
    const answered = Object.keys(userAnswers).filter(
        (k) => userAnswers[k] !== undefined && String(userAnswers[k]).trim() !== ""
    ).length;
    const flagged = flaggedQuestions.size;
    const unanswered = total - answered;

    const el = (id) => document.getElementById(id);
    if (el("sum-total")) el("sum-total").innerText = total;
    if (el("sum-answered")) el("sum-answered").innerText = answered;
    if (el("sum-flagged")) el("sum-flagged").innerText = flagged;
    if (el("sum-unanswered")) el("sum-unanswered").innerText = unanswered;

    const modal = document.getElementById("confirm-modal");
    if (modal) modal.classList.remove("hidden");
}

function closeSubmitConfirm() {
    const modal = document.getElementById("confirm-modal");
    if (modal) modal.classList.add("hidden");
}

const headerSubBtn = document.getElementById("header-submit-btn");
if (headerSubBtn) headerSubBtn.onclick = openSubmitConfirm;

async function submitTestFinal() {
    if (isSubmitting) return;
    isSubmitting = true;

    if (timerInterval) clearInterval(timerInterval);
    if (serverSyncInterval) clearInterval(serverSyncInterval);
    closeSubmitConfirm();

    const now = Date.now();

    const answersArray = [];
    for (let i = 0; i < testConfig.questions.length; i++) {
        answersArray.push(userAnswers[i] !== undefined ? userAnswers[i] : "");
    }

    const payload = {
        studentName: studentName,
        subject: currentSubject,
        testId: testConfig.testId || `${currentSubject.toUpperCase()}_TEST`,
        answers: answersArray,
        sessionId: sessionId,
        submittedAt: now
    };

    try {
        const res = await fetch(`${WORKER_URL}/api/submit`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        const result = await res.json();

        if (result.success || res.ok) {
            // 🔒 DOUBLE LOCK: localStorage + server
            setLocalLock(currentSubject);

            // Debug log (optional)
            if (result.lockSaved === false) {
                console.warn("Server lock save failed:", result.lockError);
            } else {
                console.log("Lock saved:", result.lockKey);
            }

            showResultScreen(result, studentName);
        } else if (result.error === "ALREADY_SUBMITTED") {
            setLocalLock(currentSubject);
            showLockedScreen(
                "TEST ALREADY SUBMITTED",
                `You have already completed the ${currentSubject.toUpperCase()} test.`,
                true
            );
        } else {
            isSubmitting = false;
            alert(result.error || "Submission failed. Please try again.");
            startTimer();
            startServerSync();
        }
    } catch (err) {
        isSubmitting = false;
        console.warn("Submit error:", err);
        alert("Network error. Please check internet and try again.");
        startTimer();
        startServerSync();
    }
}

function autoSubmitOnTimeout() {
    if (isSubmitting) return;
    alert("Time limit reached! Auto-submitting your exam.");
    submitTestFinal();
}

// ==================== SCORECARD ====================
function showResultScreen(result, name) {
    const score = result.score !== undefined ? result.score : "—";
    const total = result.total !== undefined ? result.total : (testConfig ? testConfig.questions.length : "—");
    const attempted = result.attempted !== undefined ? result.attempted : "—";
    const unattempted = result.unattempted !== undefined ? result.unattempted : "—";
    const correct = result.correct !== undefined ? result.correct : score;
    const wrong = result.wrong !== undefined ? result.wrong : Math.max(0, Number(attempted) - Number(correct));

    const titleEl = document.getElementById("locked-title");
    if (titleEl) titleEl.innerText = "Assessment Completed";

    const msgEl = document.getElementById("locked-message");
    if (msgEl) {
        msgEl.innerText = `Well done, ${name}! Your ${currentSubject.toUpperCase()} test has been recorded.`;
    }

    const scoreDisplay = document.getElementById("final-score-display");
    if (scoreDisplay) {
        scoreDisplay.style.display = "block";
        const marksEl = document.getElementById("final-marks");
        if (marksEl) marksEl.innerText = `${score}/${total}`;
        const percentage = Number(total) > 0 ? Math.round((Number(score) / Number(total)) * 100) : 0;
        const percentEl = document.getElementById("final-percent");
        if (percentEl) percentEl.innerText = `${Math.max(0, Math.min(100, percentage))}%`;
        const progressEl = document.getElementById("final-score-progress");
        if (progressEl) progressEl.style.width = `${Math.max(0, Math.min(100, percentage))}%`;
        const attEl = document.getElementById("final-attempted");
        if (attEl) attEl.innerText = attempted;
        const unEl = document.getElementById("final-unattempted");
        if (unEl) unEl.innerText = unattempted;
        const correctEl = document.getElementById("final-correct");
        if (correctEl) correctEl.innerText = correct;
        const wrongEl = document.getElementById("final-wrong");
        if (wrongEl) wrongEl.innerText = wrong;
    }

    renderDetailedAnalysis(result.analysis || []);
    const reattemptBtn = document.getElementById("reattempt-btn");
    if (reattemptBtn) reattemptBtn.classList.remove("hidden");

    const timeEl = document.getElementById("locked-timestamp");
    if (timeEl) timeEl.innerText = `Submitted: ${new Date().toLocaleString("en-IN")}`;

    const lockedScreen = document.getElementById("locked-screen");
    if (lockedScreen) lockedScreen.classList.remove("hidden");
}

function renderDetailedAnalysis(items) {
    const container = document.getElementById("result-analysis");
    if (!container) return;
    container.innerHTML = "";
    if (!Array.isArray(items) || items.length === 0) {
        container.classList.add("hidden");
        return;
    }

    const counts = items.reduce((acc, item) => {
        const status = item.status === "correct" || item.status === "wrong" ? item.status : "skipped";
        acc[status]++;
        return acc;
    }, { correct: 0, wrong: 0, skipped: 0 });

    const heading = document.createElement("div");
    heading.className = "analysis-heading-row";
    const headingCopy = document.createElement("div");
    const title = document.createElement("h3");
    title.innerText = "Question-wise Analysis";
    const subtitle = document.createElement("p");
    subtitle.innerText = "Review every response and learn from your mistakes.";
    headingCopy.append(title, subtitle);
    const totalBadge = document.createElement("span");
    totalBadge.className = "analysis-total-badge";
    totalBadge.innerText = `${items.length} QUESTIONS`;
    heading.append(headingCopy, totalBadge);
    container.appendChild(heading);

    const filters = document.createElement("div");
    filters.className = "analysis-legend";
    [
        ["correct", "Correct", counts.correct],
        ["wrong", "Incorrect", counts.wrong],
        ["skipped", "Skipped", counts.skipped]
    ].forEach(([key, label, count]) => {
        const chip = document.createElement("span");
        chip.className = `legend-chip legend-${key}`;
        const dot = document.createElement("i");
        const text = document.createElement("b");
        text.innerText = `${label} ${count}`;
        chip.append(dot, text);
        filters.appendChild(chip);
    });
    container.appendChild(filters);

    const list = document.createElement("div");
    list.className = "analysis-list";
    items.forEach((item, index) => {
        const statusKey = item.status === "correct" || item.status === "wrong" ? item.status : "skipped";
        const card = document.createElement("article");
        card.className = `analysis-item analysis-${statusKey}`;

        const cardTop = document.createElement("div");
        cardTop.className = "analysis-card-top";
        const number = document.createElement("span");
        number.className = "analysis-question-number";
        number.innerText = `QUESTION ${String(index + 1).padStart(2, "0")}`;
        const status = document.createElement("span");
        status.className = "analysis-status";
        status.innerText = statusKey === "correct" ? "✓ CORRECT" : statusKey === "wrong" ? "× INCORRECT" : "— SKIPPED";
        cardTop.append(number, status);

        const question = document.createElement("h4");
        question.className = "analysis-question-text";
        question.innerText = item.question || "Question text unavailable";

        const answers = document.createElement("div");
        answers.className = "analysis-answers";
        const yourAnswer = document.createElement("div");
        yourAnswer.className = "analysis-answer-box your-answer-box";
        const yourLabel = document.createElement("span");
        yourLabel.innerText = "YOUR ANSWER";
        const yourValue = document.createElement("p");
        yourValue.innerText = item.userAnswer && String(item.userAnswer).trim() ? item.userAnswer : "Not answered";
        yourAnswer.append(yourLabel, yourValue);

        const correctAnswer = document.createElement("div");
        correctAnswer.className = "analysis-answer-box correct-answer-box";
        const correctLabel = document.createElement("span");
        correctLabel.innerText = "CORRECT ANSWER";
        const correctValue = document.createElement("p");
        correctValue.innerText = item.correctAnswer || "—";
        correctAnswer.append(correctLabel, correctValue);
        answers.append(yourAnswer, correctAnswer);

        card.append(cardTop, question, answers);
        list.appendChild(card);
    });
    container.appendChild(list);
    container.classList.remove("hidden");
}

async function reattemptTest() {
    const button = document.getElementById("reattempt-btn");
    if (button) { button.disabled = true; button.innerText = "Please wait..."; }
    try {
        const res = await fetch(`${WORKER_URL}/api/reattempt`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ studentName, subject: currentSubject })
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || "Could not start a new attempt.");
        clearLocalLock(currentSubject);
        window.location.reload();
    } catch (err) {
        alert(err.message || "Reattempt failed. Please try again.");
        if (button) { button.disabled = false; button.innerText = "Reattempt Test"; }
    }
}

function showLockedScreen(title, msg, allowReattempt = false) {
    const reattemptBtn = document.getElementById("reattempt-btn");
    if (reattemptBtn) reattemptBtn.classList.toggle("hidden", !allowReattempt);
    const analysisEl = document.getElementById("result-analysis");
    if (analysisEl) analysisEl.classList.add("hidden");
    const titleEl = document.getElementById("locked-title");
    if (titleEl && title) titleEl.innerText = title;

    const msgEl = document.getElementById("locked-message");
    if (msgEl) msgEl.innerText = msg;

    const scoreDisplay = document.getElementById("final-score-display");
    if (scoreDisplay) scoreDisplay.style.display = "none";

    const timeEl = document.getElementById("locked-timestamp");
    if (timeEl) timeEl.innerText = `Time: ${new Date().toLocaleString("en-IN")}`;

    const lockedScreen = document.getElementById("locked-screen");
    if (lockedScreen) lockedScreen.classList.remove("hidden");
}

function goToDashboard() {
    window.location.href = DASHBOARD_URL;
}

function initDashboardBtn() {
    const btn = document.getElementById("dash-btn");
    if (btn) {
        btn.addEventListener("click", goToDashboard);
        btn.addEventListener("touchend", (e) => {
            e.preventDefault();
            goToDashboard();
        });
    }
}

// Global bindings
window.prevQuestion = prevQuestion;
window.nextQuestion = nextQuestion;
window.toggleFlag = toggleFlag;
window.toggleMatrix = toggleMatrix;
window.openSubmitConfirm = openSubmitConfirm;
window.closeSubmitConfirm = closeSubmitConfirm;
window.submitTestFinal = submitTestFinal;
window.goToDashboard = goToDashboard;
window.reattemptTest = reattemptTest;
