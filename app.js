// State & GitHub Cloud Sync (compatible with existing uk_prep_tracker_v1 & progress.json)
const STORAGE_KEY = "uk_prep_tracker_v1";
const API_BASE = "https://learning-tracker-api-five.vercel.app";
const SESSION_KEY = "uk_prep_github_session";
let state = { roadmap:{}, lc:{}, sd:{}, amina:{}, companies:{}, jobs:[], coding:{}, focus:{}, cv:{} };
let syncTimer = null, dirty = false, progressSha = null;
let sessionToken = sessionStorage.getItem(SESSION_KEY) || "";
let activeCo = "All", activeDiff = "All";
let focusTimerSec = 50 * 60, focusTimerDuration = 50, focusTimerInterval = null;

function esc(s){ return String(s || "").replace(/[&<>"']/g, m => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m])); }
function safeUrl(u){ return /^https?:\/\//i.test(u || "") ? u : "#"; }
function todayKey(){ const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`; }

function setSyncStatus(status, label){
  const dot = document.getElementById("sync-dot"), lbl = document.getElementById("sync-label");
  if (dot) dot.className = "sync-dot " + status;
  if (lbl) lbl.textContent = label;
}
function setAuthButton(label, action){
  const btn = document.getElementById("auth-btn");
  if (!btn) return;
  btn.textContent = label;
  btn.onclick = action;
}
async function apiRequest(path, options = {}){
  const headers = { ...(options.headers || {}) };
  if (sessionToken) headers.Authorization = "Bearer " + sessionToken;
  const res = await fetch(API_BASE + path, { ...options, headers });
  const refreshed = res.headers.get("X-Session-Token");
  if (refreshed) { sessionToken = refreshed; sessionStorage.setItem(SESSION_KEY, refreshed); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "API error (" + res.status + ")");
  return data;
}
function startGitHubLogin(){ window.location.href = API_BASE + "/api/auth/login"; }
function logoutGitHub(){
  sessionToken = ""; sessionStorage.removeItem(SESSION_KEY); progressSha = null;
  setAuthButton("Sign in", startGitHubLogin);
  setSyncStatus("synced", "saved locally");
}
function mergeProgress(local, remote){
  const merged = { roadmap:{}, lc:{}, sd:{}, amina:{}, companies:{}, jobs:[], coding:{}, focus:{}, cv:{}, ...(remote || {}) };
  ["roadmap","lc","sd","amina","companies","coding","focus","cv"].forEach(k => {
    merged[k] = { ...(remote?.[k] || {}), ...(local?.[k] || {}) };
  });
  const jobs = new Map();
  (remote?.jobs || []).forEach(j => jobs.set(j.id || JSON.stringify(j), j));
  (local?.jobs || []).forEach(j => jobs.set(j.id || JSON.stringify(j), j));
  merged.jobs = [...jobs.values()];
  return merged;
}
async function loadFromCloud(){
  try {
    const local = localStorage.getItem(STORAGE_KEY);
    if (local) state = { ...state, ...JSON.parse(local) };
    setSyncStatus("synced", "saved locally");
  } catch { setSyncStatus("error", "local save unavailable"); }
  const match = window.location.hash.match(/(?:^#|&)github_session=([^&]+)/);
  if (match) {
    sessionToken = decodeURIComponent(match[1]);
    sessionStorage.setItem(SESSION_KEY, sessionToken);
    history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  if (!sessionToken) return;
  try {
    const me = await apiRequest("/api/auth/me");
    setAuthButton("Sign out (" + me.login + ")", logoutGitHub);
    setSyncStatus("syncing", "loading GitHub…");
    const cloud = await apiRequest("/api/progress");
    progressSha = cloud.sha;
    const before = JSON.stringify(cloud.progress);
    state = mergeProgress(state, cloud.progress);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    if (JSON.stringify(state) !== before) { dirty = true; await saveToCloud(); }
    else setSyncStatus("synced", "GitHub synced");
  } catch(e) {
    if (/sign in|session expired|not allowed/i.test(e.message)) logoutGitHub();
    setSyncStatus("error", "Sync: " + e.message);
  }
}
async function saveToCloud(retry = true){
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch { setSyncStatus("error", "Local save failed"); return; }
  if (!sessionToken) { setSyncStatus("synced", "saved locally"); dirty = false; return; }
  if (!progressSha) { setSyncStatus("error", "Use Sync now"); return; }
  try {
    setSyncStatus("syncing", "saving…");
    const res = await apiRequest("/api/progress", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ progress: state, sha: progressSha })
    });
    progressSha = res.sha; dirty = false;
    setSyncStatus("synced", "GitHub synced");
  } catch(e) {
    if (retry && /409|sha|match/i.test(e.message)) {
      const latest = await apiRequest("/api/progress");
      state = mergeProgress(state, latest.progress);
      progressSha = latest.sha;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      await saveToCloud(false);
      return;
    }
    setSyncStatus("error", "Save failed: " + e.message);
  }
}
async function syncNow(){
  if (!sessionToken) { setSyncStatus("error", "Sign in first"); return; }
  try {
    const latest = await apiRequest("/api/progress");
    state = mergeProgress(state, latest.progress);
    progressSha = latest.sha;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    await saveToCloud(false);
    renderAll();
  } catch(e) { setSyncStatus("error", "Sync failed: " + e.message); }
}
function scheduleSave(){ dirty = true; clearTimeout(syncTimer); syncTimer = setTimeout(saveToCloud, 1000); }
function exportBackup(){
  const blob = new Blob([JSON.stringify({ version:3, exportedAt:new Date().toISOString(), state }, null, 2)], { type:"application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "eu-uk-prep-backup.json"; a.click(); URL.revokeObjectURL(a.href);
}
function importBackup(file){
  const r = new FileReader();
  r.onload = () => {
    try {
      const obj = JSON.parse(r.result), inc = obj.state || obj;
      if (!inc || typeof inc !== "object") throw Error("Invalid backup");
      if (!confirm("Import backup and replace current progress?")) return;
      state = { roadmap:{}, lc:{}, sd:{}, amina:{}, companies:{}, jobs:[], coding:{}, focus:{}, cv:{}, ...inc };
      scheduleSave(); renderAll();
    } catch(e) { alert("Import failed: " + e.message); }
  };
  r.readAsText(file);
}

// Navigation
document.querySelectorAll(".ntab").forEach(tab => {
  tab.addEventListener("click", function(){
    document.querySelectorAll(".ntab").forEach(x => x.classList.remove("active"));
    document.querySelectorAll(".page").forEach(x => x.classList.remove("active"));
    this.classList.add("active");
    document.getElementById("page-" + this.dataset.page).classList.add("active");
  });
});

// Focus State & Timer
function ensureFocus(){
  if (!state.focus || typeof state.focus !== "object") state.focus = {};
  if (!state.focus.checks) state.focus.checks = {};
  if (!state.focus.days) state.focus.days = {};
  if (!state.focus.pathDone) state.focus.pathDone = {};
  if (!Array.isArray(state.focus.notes)) state.focus.notes = [];
  if (typeof state.focus.sessions !== "number") state.focus.sessions = 0;
  if (typeof state.focus.currentDay !== "number" || state.focus.currentDay < 1 || state.focus.currentDay > DAILY_PATH.length) state.focus.currentDay = 1;
  return state.focus;
}
function updateTimerDisplay(){
  const el = document.getElementById("focus-timer-display");
  if (!el) return;
  el.textContent = `${String(Math.floor(focusTimerSec/60)).padStart(2,"0")}:${String(focusTimerSec%60).padStart(2,"0")}`;
}
function setFocusTimer(mins){
  clearInterval(focusTimerInterval); focusTimerInterval = null;
  focusTimerDuration = mins; focusTimerSec = mins * 60;
  const b = document.getElementById("focus-timer-toggle"); if (b) b.textContent = "Start";
  updateTimerDisplay();
}
function toggleFocusTimer(){
  const b = document.getElementById("focus-timer-toggle");
  if (focusTimerInterval) { clearInterval(focusTimerInterval); focusTimerInterval = null; if (b) b.textContent = "Resume"; return; }
  if (b) b.textContent = "Pause";
  focusTimerInterval = setInterval(() => {
    if (focusTimerSec > 0) { focusTimerSec--; updateTimerDisplay(); }
    else {
      clearInterval(focusTimerInterval); focusTimerInterval = null; if (b) b.textContent = "Start";
      const f = ensureFocus(); f.sessions = (f.sessions || 0) + 1;
      f.days[todayKey()] = f.days[todayKey()] || {}; f.days[todayKey()].sessionDone = true;
      scheduleSave(); renderToday();
      alert("Session done! Log 1 concrete thing you learned today.");
    }
  }, 1000);
}
function resetFocusTimer(){ setFocusTimer(focusTimerDuration); }
function setStudyDay(d){ const f = ensureFocus(); f.currentDay = ((d - 1 + DAILY_PATH.length) % DAILY_PATH.length) + 1; scheduleSave(); renderToday(); }
function toggleDailyBlock(key){
  const f = ensureFocus(), dk = "day_" + f.currentDay, k = todayKey();
  f.pathDone[dk] = f.pathDone[dk] || {};
  f.pathDone[dk][key] = !f.pathDone[dk][key];
  f.days[k] = f.days[k] || {}; f.days[k].active = true;
  scheduleSave(); renderToday();
}
function completeAndAdvanceDay(){
  const f = ensureFocus(), dk = "day_" + f.currentDay, k = todayKey();
  f.pathDone[dk] = { ...(f.pathDone[dk] || {}), core:true, dsa:true, design:true, noai:true };
  f.days[k] = f.days[k] || {}; f.days[k].active = true;
  f.currentDay = (f.currentDay % DAILY_PATH.length) + 1;
  scheduleSave(); renderToday();
}
function toggleTodayLC(slug){ state.lc[slug] = !state.lc[slug]; scheduleSave(); renderToday(); renderLC(); }
function addFocusNote(){
  const inp = document.getElementById("focus-note-input");
  if (!inp || !inp.value.trim()) return;
  const f = ensureFocus();
  f.notes.unshift({ date: todayKey(), text: inp.value.trim() });
  if (f.notes.length > 50) f.notes = f.notes.slice(0, 50);
  f.days[todayKey()] = f.days[todayKey()] || {}; f.days[todayKey()].note = true;
  inp.value = ""; scheduleSave(); renderToday();
}
function calcStreak(days){
  let streak = 0; const now = new Date();
  for (let i = 0; i < 90; i++) {
    const c = new Date(now); c.setDate(now.getDate() - i);
    const k = `${c.getFullYear()}-${String(c.getMonth()+1).padStart(2,"0")}-${String(c.getDate()).padStart(2,"0")}`;
    const active = days[k] && Object.values(days[k]).some(Boolean);
    if (active) streak++; else if (i > 0) break;
  }
  return streak;
}

// 1. TODAY TAB
function renderToday(){
  const root = document.getElementById("today-content");
  if (!root) return;
  const f = ensureFocus(), day = DAILY_PATH[f.currentDay - 1] || DAILY_PATH[0];
  const td = f.pathDone["day_" + day.day] || {};
  const next = DAILY_PATH[f.currentDay % DAILY_PATH.length];
  const daysLeftUK = Math.max(0, Math.ceil((new Date("2028-01-01T00:00:00Z") - new Date()) / 86400000));

  let totalG = 0, doneG = 0;
  CURRICULUM_PILLARS.forEach(p => p.items.forEach((_, i) => { totalG++; if (f.checks[p.id+"_"+i]) doneG++; }));
  const pct = totalG ? Math.round(doneG / totalG * 100) : 0;

  document.getElementById("t-streak").textContent = calcStreak(f.days) + "d";
  document.getElementById("t-sessions").textContent = f.sessions || 0;
  document.getElementById("t-mastery").textContent = pct + "%";

  const last14 = []; const now = new Date();
  for (let i = 13; i >= 0; i--) {
    const c = new Date(now); c.setDate(now.getDate() - i);
    const dk = `${c.getFullYear()}-${String(c.getMonth()+1).padStart(2,"0")}-${String(c.getDate()).padStart(2,"0")}`;
    const hit = f.days[dk] && Object.values(f.days[dk]).some(Boolean);
    last14.push(`<div class="streak-cell ${hit ? "hit" : ""}" title="${dk}">${c.getDate()}</div>`);
  }

  root.innerHTML = `
    <div class="stakes-banner">
      <div class="stakes-title">
        <span>⚠ What Happens If You Procrastinate</span>
        <span class="badge" style="background:rgba(255,255,255,.18);color:#fff">${daysLeftUK} days left for UK &lt;26 New Entrant</span>
      </div>
      <div class="stakes-grid">
        <div class="stake-box"><strong>1. Disprz Layoff Risk</strong>If the next layoff wave hits before you are interview-ready, you'll be forced back into panic-applying locally instead of relocating.</div>
        <div class="stake-box"><strong>2. UK Salary Bar Jumps</strong>After Jan 1, 2028 (age 26), your UK visa minimum jumps from <strong>£38,290</strong> to <strong>£54,700</strong>—locking out mid-tier UK sponsors.</div>
        <div class="stake-box"><strong>3. The Competition Bar</strong>Even a 3.3 YOE Tier-1 SDE-2 got rejected at AWS Dublin over a 15-min HLD block. Half-hearted prep = automatic rejection.</div>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <span class="badge" style="background:var(--purple-bg);color:var(--purple-text)">Day ${day.day} of ${DAILY_PATH.length}</span>
        <span class="card-title">${esc(day.theme)}</span>
        <div class="btn-row">
          <button class="btn" onclick="setStudyDay(${day.day - 1})">← Prev</button>
          <button class="btn" onclick="setStudyDay(${day.day + 1})">Next →</button>
        </div>
      </div>
      <div style="font-size:12px;color:var(--text3);margin-bottom:8px">${esc(day.phase)}</div>

      <div class="task-row">
        <input type="checkbox" ${td.core?"checked":""} onchange="toggleDailyBlock('core')">
        <span class="task-label ${td.core?"done":""}"><strong>1. Core Tech (C# / SQL / React / LP):</strong> ${esc(day.core)}</span>
      </div>

      <div class="task-row">
        <input type="checkbox" ${td.dsa?"checked":""} onchange="toggleDailyBlock('dsa')">
        <div class="task-label ${td.dsa?"done":""}">
          <strong>2. LeetCode (Zero AI, Timed):</strong>
          <div class="lc-list" style="margin-top:6px">
            ${day.lc.map(p => {
              const solved = !!state.lc[p.s], cls = p.d==="easy"?"e-b":p.d==="medium"?"m-b":"h-b";
              return `<div class="lc-row ${solved?"solved":""}">
                <input type="checkbox" ${solved?"checked":""} onchange="toggleTodayLC('${p.s}')">
                <span class="lc-num">#${p.id}</span>
                <a class="lc-name ${solved?"done":""}" href="https://leetcode.com/problems/${p.s}/" target="_blank" rel="noopener">${esc(p.n)} <span style="font-size:11px;color:var(--text3)">(${esc(p.tags)})</span></a>
                <span class="diff-badge ${cls}">${p.d}</span>
              </div>`;
            }).join("")}
          </div>
        </div>
      </div>

      <div class="task-row">
        <input type="checkbox" ${td.design?"checked":""} onchange="toggleDailyBlock('design')">
        <span class="task-label ${td.design?"done":""}"><strong>3. LLD / HLD / Hands-On Proof:</strong> ${esc(day.design)}</span>
      </div>

      <div class="task-row">
        <input type="checkbox" ${td.noai?"checked":""} onchange="toggleDailyBlock('noai')">
        <span class="task-label ${td.noai?"done":""}"><strong>4. Output &amp; No-AI Rule:</strong> ${esc(day.output)} (Debugged without AI autocomplete)</span>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px">
        <span style="font-size:12px;color:var(--text3)"><strong>Tomorrow (Day ${next.day}):</strong> ${esc(next.theme)}</span>
        <button class="btn primary" onclick="completeAndAdvanceDay()">Complete Day &amp; Advance →</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <span class="badge" style="background:var(--green-bg);color:var(--green-text)">Anti-Procrastination</span>
        <span class="card-title">10-Minute Rule &amp; Daily Knowledge Log</span>
      </div>
      <div class="callout" style="margin-top:0">
        <strong>Stuck or avoiding study?</strong> Start the 25m timer and commit to just 10 minutes. Close AI chat/autocomplete. If stuck &gt;25m on a problem, read the core pattern, close it, and re-code from blank memory.
      </div>
      <div class="btn-row" style="margin-top:8px">
        <input class="input" id="focus-note-input" style="flex:1" placeholder="1-line proof: What did I understand or build without AI today?" onkeydown="if(event.key==='Enter')addFocusNote()">
        <button class="btn primary" onclick="addFocusNote()">Log</button>
      </div>
      <div class="section-label">14-Day Consistency</div>
      <div class="streak-grid">${last14.join("")}</div>
      <div style="margin-top:10px">
        ${(f.notes||[]).slice(0,8).map(n => `<div class="note-item"><span class="note-date">${esc(n.date)}</span>${esc(n.text)}</div>`).join("") || '<div class="note-item">No logs yet. Write 1 line after your first session.</div>'}
      </div>
    </div>
  `;
}

// 2. CURRICULUM TAB
function togglePillar(id){ const f = ensureFocus(); f.checks[id] = !f.checks[id]; scheduleSave(); renderCurriculum(); renderToday(); }
function renderCurriculum(){
  const root = document.getElementById("curriculum-content");
  if (!root) return;
  const f = ensureFocus();
  let html = CURRICULUM_PILLARS.map(p => {
    const [bg, tx] = p.badge.split(",");
    let done = 0; p.items.forEach((_, i) => { if (f.checks[p.id+"_"+i]) done++; });
    const pct = Math.round(done / p.items.length * 100);
    return `<div class="card">
      <div class="card-head">
        <span class="badge" style="background:var(${bg});color:var(${tx})">${done}/${p.items.length}</span>
        <span class="card-title">${esc(p.title)}</span>
        <span style="font-size:12px;color:var(--text3)">${pct}%</span>
      </div>
      <div class="pbar-bg"><div class="pbar-fill" style="width:${pct}%"></div></div>
      ${p.items.map((txt, i) => {
        const cid = p.id+"_"+i, chk = !!f.checks[cid];
        return `<div class="task-row"><input type="checkbox" ${chk?"checked":""} onchange="togglePillar('${cid}')"><span class="task-label ${chk?"done":""}">${esc(txt)}</span></div>`;
      }).join("")}
    </div>`;
  }).join("");

  html += `<div class="card" style="opacity:.8">
    <div class="card-head">
      <span class="badge" style="background:var(--surface2);color:var(--text2)">Paused Until Job Offer</span>
      <span class="card-title">Side Project: Amina (Archived From Daily Focus)</span>
    </div>
    <div style="font-size:12.5px;color:var(--text2)">Focus 100% on C#/.NET, SQL, React/TS, Design Patterns/LLD, HLD, LeetCode, and Behavioral LPs until you secure your UK/EU offer.</div>
  </div>`;
  root.innerHTML = html;
}

// 3. LEETCODE TAB
function renderLC(){
  const coEl = document.getElementById("co-chips"), diffEl = document.getElementById("diff-chips"), listEl = document.getElementById("lc-list");
  if (!coEl || !diffEl || !listEl) return;
  const cos = ["All", ...Object.keys(LC_COMPANIES)];
  coEl.innerHTML = cos.map(c => `<div class="chip ${activeCo===c?"active":""}" onclick="activeCo='${c}';renderLC()">${esc(c)}</div>`).join("");
  diffEl.innerHTML = ["All","easy","medium","hard"].map(d => `<div class="chip ${activeDiff===d?"active "+d:""}" onclick="activeDiff='${d}';renderLC()">${d==="All"?"All":d}</div>`).join("");

  const q = (document.getElementById("lc-search")?.value || "").toLowerCase();
  const seen = new Map();
  Object.entries(LC_COMPANIES).forEach(([co, probs]) => {
    if (activeCo !== "All" && co !== activeCo) return;
    probs.forEach(p => {
      if (!seen.has(p.s)) seen.set(p.s, { ...p, companies:[co] });
      else seen.get(p.s).companies.push(co);
    });
  });
  const allUnique = [...seen.values()];
  const filtered = allUnique.filter(p => (activeDiff === "All" || p.d === activeDiff) && (!q || p.n.toLowerCase().includes(q) || String(p.id).includes(q)));
  const solvedCount = allUnique.filter(p => state.lc[p.s]).length;
  document.getElementById("lc-done").textContent = solvedCount;
  document.getElementById("lc-total").textContent = allUnique.length;
  document.getElementById("lc-pct").textContent = allUnique.length ? Math.round(solvedCount / allUnique.length * 100) + "%" : "0%";

  listEl.innerHTML = filtered.map(p => {
    const solved = !!state.lc[p.s], cls = p.d==="easy"?"e-b":p.d==="medium"?"m-b":"h-b";
    return `<div class="lc-row ${solved?"solved":""}">
      <input type="checkbox" ${solved?"checked":""} onchange="toggleTodayLC('${p.s}')">
      <span class="lc-num">#${p.id}</span>
      <a class="lc-name ${solved?"done":""}" href="https://leetcode.com/problems/${p.s}/" target="_blank" rel="noopener">${esc(p.n)} <span style="font-size:11px;color:var(--text3)">(${esc(p.companies.join(" · "))})</span></a>
      <span class="diff-badge ${cls}">${p.d}</span>
    </div>`;
  }).join("") || '<div style="padding:1rem;color:var(--text3)">No matching problems.</div>';
}

// 4. COMPANIES & PIPELINE TAB
function addJob(){
  const company = document.getElementById("j-company").value.trim();
  const title = document.getElementById("j-title").value.trim();
  const location = document.getElementById("j-loc").value.trim();
  const url = document.getElementById("j-url").value.trim();
  if (!company || !title) return alert("Enter company and role title.");
  state.jobs = state.jobs || [];
  state.jobs.unshift({ id:"job_"+Date.now(), company, title, location, url, status:"Applied", createdAt:todayKey() });
  document.getElementById("j-company").value = ""; document.getElementById("j-title").value = "";
  document.getElementById("j-loc").value = ""; document.getElementById("j-url").value = "";
  scheduleSave(); renderCompanies();
}
function cycleJob(id){
  const order = ["Saved","Applied","OA","Tech Screen","Onsite","Offer","Rejected"];
  const j = (state.jobs || []).find(x => x.id === id);
  if (!j) return;
  j.status = order[(order.indexOf(j.status) + 1) % order.length];
  scheduleSave(); renderCompanies();
}
function deleteJob(id){ state.jobs = (state.jobs || []).filter(x => x.id !== id); scheduleSave(); renderCompanies(); }
function renderCompanies(){
  const bRoot = document.getElementById("bench-content"), cRoot = document.getElementById("co-content"), pRoot = document.getElementById("playbooks-content"), jRoot = document.getElementById("jobs-list");
  if (bRoot) {
    bRoot.innerHTML = `<div class="table-wrap"><table class="data-table">
      <thead><tr><th>Hub</th><th>Median SWE TC (Levels.fyi)</th><th>Company Levels</th><th>2026 Visa Salary Bar</th></tr></thead>
      <tbody>${MARKET_BENCHMARKS.map(b => `<tr><td><strong>${b.market}</strong></td><td>${b.median}</td><td>${b.levels}</td><td>${b.visa}</td></tr>`).join("")}</tbody>
    </table></div>`;
  }
  if (cRoot) {
    cRoot.innerHTML = `<div class="table-wrap"><table class="data-table">
      <thead><tr><th>Company</th><th>Hub</th><th>Tier</th><th>Stack</th><th>Notes</th></tr></thead>
      <tbody>${TARGET_COMPANIES.map(c => `<tr>
        <td><a href="${safeUrl(c.url)}" target="_blank" rel="noopener" style="text-decoration:underline;color:var(--teal)"><strong>${esc(c.name)}</strong></a></td>
        <td>${esc(c.country)}</td><td>${esc(c.tier)}</td><td>${esc(c.stack)}</td><td>${esc(c.note)}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
  }
  if (pRoot && typeof EU_UK_PLAYBOOKS !== "undefined") {
    pRoot.innerHTML = EU_UK_PLAYBOOKS.map(pb => `<div class="callout" style="margin-bottom:8px">
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px">
        <strong>${esc(pb.company)}</strong>
        <a href="${safeUrl(pb.link)}" target="_blank" rel="noopener" style="font-size:11px;color:var(--teal);text-decoration:underline">Source ↗</a>
      </div>
      <div style="font-size:12px"><strong>Rounds:</strong> ${esc(pb.rounds)}<br><strong>Coding/LLD:</strong> ${esc(pb.coding)}<br><strong>HLD/Culture:</strong> ${esc(pb.design)}</div>
    </div>`).join("");
  }
  if (jRoot) {
    const jobs = state.jobs || [];
    jRoot.innerHTML = jobs.length ? jobs.map(j => `<div class="lc-row" style="justify-content:space-between;flex-wrap:wrap">
      <div><strong>${esc(j.title)}</strong> · ${esc(j.company)} <span style="font-size:11px;color:var(--text3)">(${esc(j.location || "UK/EU")})</span></div>
      <div class="btn-row">
        ${j.url ? `<a class="btn-ghost" href="${safeUrl(j.url)}" target="_blank" rel="noopener">Link ↗</a>` : ""}
        <button class="btn" onclick="cycleJob('${j.id}')">${esc(j.status)}</button>
        <button class="btn-ghost" onclick="deleteJob('${j.id}')">×</button>
      </div>
    </div>`).join("") : '<div style="font-size:12.5px;color:var(--text3)">No applications logged yet. Add your first UK/NL/DE application above.</div>';
  }
}

// 5. CV & JD TAILOR TAB
function ensureCV(){
  if (!state.cv || typeof state.cv !== "object") state.cv = {};
  if (typeof state.cv.company !== "string") state.cv.company = "";
  if (typeof state.cv.role !== "string") state.cv.role = "Software Engineer";
  if (typeof state.cv.country !== "string") state.cv.country = "United Kingdom";
  if (typeof state.cv.jd !== "string") state.cv.jd = "";
  return state.cv;
}
function analyzeJD(jdText){
  const lower = " " + (jdText || "").toLowerCase() + " ";
  const matched = [], missing = [];
  CV_KNOWN_SKILLS.forEach(sk => {
    if (sk.aliases.some(a => lower.includes(a))) (sk.owned ? matched : missing).push(sk.key);
  });
  return { matched, missing };
}
function scoreBullet(b, jdLower){
  if (!jdLower.trim()) return 0;
  return b.tags.reduce((s, t) => s + (jdLower.includes(t) ? 2 : 0), 0);
}
function buildTailoredData(){
  const c = ensureCV(), jdLower = (c.jd || "").toLowerCase(), { matched, missing } = analyzeJD(c.jd);
  const roleLabel = (c.role || "Software Engineer").trim(), companyLabel = (c.company || "your engineering team").trim();
  const summary = c.jd.trim()
    ? `${roleLabel} (~2 years of experience including Disprz internship) building multi-tenant .NET services, event-driven Azure workflows, and React/TypeScript applications${matched.length ? " aligned with " + matched.slice(0,5).join(", ") : ""}. Experience includes config-driven HR integrations, reliability fixes in event-driven workflows, and production debugging.`
    : `Backend & Full-Stack Software Engineer (~2 years of experience including Disprz internship) building multi-tenant .NET services, event-driven Azure workflows, and React/TypeScript applications. Experience includes config-driven HR integrations, reliability fixes in event-driven workflows, and production debugging.`;
  const sortedSwe = [...MASTER_CV.disprzSwe].sort((a,b) => scoreBullet(b, jdLower) - scoreBullet(a, jdLower));
  const sortedIntern = [...MASTER_CV.disprzIntern].sort((a,b) => scoreBullet(b, jdLower) - scoreBullet(a, jdLower));
  const visaLine = c.country === "United Kingdom"
    ? "I am based in India, available for remote technical interviews immediately, and qualify under the UK Skilled Worker New Entrant route (under age 26 through Dec 2027)."
    : c.country === "Netherlands"
      ? "I am based in India, available for remote technical interviews immediately, and qualify for the Netherlands Highly Skilled Migrant (under-30) route."
      : "I am based in India, available for remote technical interviews immediately, and qualify for the Germany EU Blue Card (IT shortage occupation route).";
  const coverLetter = `Dear ${companyLabel} Hiring Team,\n\nI am writing to apply for the ${roleLabel} position${c.company ? " at " + c.company : ""}. With ~2 years of professional experience at Disprz building production C#/.NET Web APIs, .NET 8 Azure Functions, SQL Server-backed services, and React interfaces, I enjoy owning reliable backend integrations end-to-end.\n\n${sortedSwe[0].text} ${sortedSwe[1].text}${missing.length ? " I am also actively deepening my hands-on experience in " + missing.slice(0,3).join(", ") + " alongside my core .NET, SQL, and TypeScript stack." : ""}\n\n${visaLine} Thank you for considering my application.\n\nSincerely,\n${MASTER_CV.name}\n${MASTER_CV.contact}`;
  return { summary, sortedSwe, sortedIntern, matched, missing, coverLetter };
}
function updateCVField(f, v){ const c = ensureCV(); c[f] = v; scheduleSave(); renderCV(false); }
function copyText(t, lbl){ navigator.clipboard.writeText(t).then(() => alert(lbl + " copied.")).catch(() => alert("Copy manually.")); }
function copyTailoredResumeText(){
  const d = buildTailoredData();
  copyText([MASTER_CV.name, MASTER_CV.contact, "", "SUMMARY", d.summary, "", "TECHNICAL SKILLS",
    ...MASTER_CV.skills.map(s => `- ${s.cat}: ${s.items.join(", ")}`), "", "EXPERIENCE",
    "Software Engineer | Disprz | Chennai, India | Apr 2025 – Present", ...d.sortedSwe.map(b => `- ${b.text}`), "",
    "Software Engineer Intern | Disprz | Oct 2024 – Apr 2025", ...d.sortedIntern.map(b => `- ${b.text}`), "",
    "Software Developer Intern | Tactii | Apr 2023 – Dec 2023", ...MASTER_CV.tactiiIntern.map(b => `- ${b.text}`), "",
    "PROJECTS", ...MASTER_CV.projects.map(p => `- ${p.title}: ${p.text}`), "", "EDUCATION", MASTER_CV.education].join("\n"), "Resume");
}
function copyTailoredCoverLetter(){ copyText(buildTailoredData().coverLetter, "Cover Letter"); }
function renderCV(rebuild = true){
  const root = document.getElementById("cv-content");
  if (!root) return;
  const c = ensureCV(), d = buildTailoredData();
  if (rebuild || !document.getElementById("cv-jd-input")) {
    root.innerHTML = `<div class="card no-print">
      <div class="form-grid">
        <label>Target Company<input class="input" value="${esc(c.company)}" placeholder="Microsoft, Booking.com, Expedia..." oninput="updateCVField('company', this.value)"></label>
        <label>Target Role<input class="input" value="${esc(c.role)}" oninput="updateCVField('role', this.value)"></label>
        <label>Target Country<select class="input" onchange="updateCVField('country', this.value)">
          <option value="United Kingdom" ${c.country==="United Kingdom"?"selected":""}>United Kingdom (New Entrant &lt;26)</option>
          <option value="Netherlands" ${c.country==="Netherlands"?"selected":""}>Netherlands (Kennismigrant &lt;30)</option>
          <option value="Germany" ${c.country==="Germany"?"selected":""}>Germany (EU Blue Card IT)</option>
        </select></label>
        <div class="btn-row" style="align-items:flex-end">
          <button class="btn primary" onclick="window.print()">Print / Save PDF</button>
          <button class="btn" onclick="copyTailoredResumeText()">Copy Resume</button>
          <button class="btn" onclick="copyTailoredCoverLetter()">Copy Cover Letter</button>
        </div>
        <label class="wide">Paste Job Description (JD)
          <textarea id="cv-jd-input" class="cv-textarea" rows="5" placeholder="Paste JD here..." oninput="updateCVField('jd', this.value)">${esc(c.jd)}</textarea>
        </label>
      </div>
      <div id="cv-kw-box"></div>
    </div>
    <div class="section-label no-print">Live 1-Page ATS Resume Preview</div>
    <div class="cv-preview" id="cv-preview-box"></div>
    <div class="card no-print" style="margin-top:1rem">
      <div class="card-head"><span class="card-title">Tailored Cover Letter</span><button class="btn" onclick="copyTailoredCoverLetter()">Copy</button></div>
      <textarea id="cv-cover-output" class="cv-textarea" rows="9" readonly></textarea>
    </div>`;
  }
  const kwBox = document.getElementById("cv-kw-box");
  if (kwBox) {
    if (!c.jd.trim()) kwBox.innerHTML = `<div style="font-size:12px;color:var(--text3)">Paste a JD above to see matched vs. gap keywords.</div>`;
    else {
      const tot = d.matched.length + d.missing.length, pct = tot ? Math.round(d.matched.length/tot*100) : 0;
      kwBox.innerHTML = `<div style="font-size:12px"><strong>Match: ${pct}%</strong> (${d.matched.length} matched · ${d.missing.length} gaps)</div>
        <div class="kw-list">${d.matched.map(k=>`<span class="kw hit">✓ ${esc(k)}</span>`).join("")}${d.missing.map(k=>`<span class="kw miss">Gap: ${esc(k)}</span>`).join("")}</div>`;
    }
  }
  const prev = document.getElementById("cv-preview-box");
  if (prev) {
    prev.innerHTML = `<h1>${esc(MASTER_CV.name)}</h1><div class="cv-contact">${esc(MASTER_CV.contact)}</div>
      <h2>Summary</h2><p>${esc(d.summary)}</p>
      <h2>Technical Skills</h2><ul>${MASTER_CV.skills.map(s=>`<li><strong>${esc(s.cat)}:</strong> ${esc(s.items.join(", "))}</li>`).join("")}</ul>
      <h2>Experience</h2>
      <div class="cv-role"><span>Software Engineer — Disprz</span><span>Apr 2025 – Present</span></div><div class="cv-sub">Chennai, India</div>
      <ul>${d.sortedSwe.map(b=>`<li>${esc(b.text)}</li>`).join("")}</ul>
      <div class="cv-role"><span>Software Engineer Intern — Disprz</span><span>Oct 2024 – Apr 2025</span></div><div class="cv-sub">Chennai, India</div>
      <ul>${d.sortedIntern.map(b=>`<li>${esc(b.text)}</li>`).join("")}</ul>
      <div class="cv-role"><span>Software Developer Intern — Tactii</span><span>Apr 2023 – Dec 2023</span></div><div class="cv-sub">Chennai, India</div>
      <ul>${MASTER_CV.tactiiIntern.map(b=>`<li>${esc(b.text)}</li>`).join("")}</ul>
      <h2>Projects</h2><ul>${MASTER_CV.projects.map(p=>`<li><strong>${esc(p.title)}:</strong> ${esc(p.text)}</li>`).join("")}</ul>
      <h2>Education</h2><p>${esc(MASTER_CV.education)}</p>`;
  }
  const co = document.getElementById("cv-cover-output"); if (co) co.value = d.coverLetter;
}

function renderAll(){ renderToday(); renderCurriculum(); renderLC(); renderCompanies(); renderCV(); }
(async function init(){ await loadFromCloud(); renderAll(); })();
