// ============================================================================
// app.js - Trainingslogik, Gewichts-Empfehlung, Diagramme & Übungsverwaltung
// ============================================================================

const App = (() => {
  const REST_PREF_KEY = "gym_tracker_rest_seconds";
  let state = DB.loadData();
  let selectedExerciseId = "";
  let selectedCategoryFilter = "Alle";
  let timerInterval = null;
  let remainingSeconds = 0;

  // Hilfsfunktionen für Datum & Zahlenformatierung
  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatDateDE(isoDate) {
    if (!isoDate) return "–";
    const [y, m, d] = isoDate.split("-");
    return `${d}.${m}.${y}`;
  }

  function formatWeight(num) {
    if (num === null || num === undefined || isNaN(num)) return "0";
    return Number(num).toLocaleString("de-DE", { maximumFractionDigits: 2 });
  }

  function parseWeightInput(val) {
    if (typeof val === "number") return val;
    const cleaned = String(val).replace(",", ".").trim();
    const parsed = parseFloat(cleaned);
    return isNaN(parsed) ? 0 : Math.max(0, parsed);
  }

  // Initialisierung
  function init() {
    DB.requestPersistentStorage();

    // Service Worker registrieren (für Offline-Nutzung & Android App-Installation)
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    // Sync-Status im Header aktualisieren
    DB.setStatusListener((status, msg) => {
      const badge = document.getElementById("syncStatusBadge");
      const text = document.getElementById("syncStatusText");
      badge.className = `sync-badge status-${status}`;
      text.textContent = msg;
    });

    if (DB.isGitHubConfigured()) {
      document.getElementById("syncStatusText").textContent = "GitHub-Sync aktiv";
      document.getElementById("syncStatusBadge").className = "sync-badge status-synced";
    }

    document.getElementById("todayDateLabel").textContent = formatDateDE(getTodayISO());

    // Event-Listener für Übungswechsel & Notizspeicherung
    document.getElementById("exerciseSelect").addEventListener("change", (e) => {
      selectedExerciseId = e.target.value;
      renderWorkoutExerciseView();
    });

    document.getElementById("exerciseNoteInput").addEventListener("input", (e) => {
      if (!selectedExerciseId) return;
      state.notes[selectedExerciseId] = e.target.value;
      DB.saveData(state, true);
    });

    document.getElementById("chartExerciseSelect").addEventListener("change", () => {
      renderProgressTab();
    });

    // GitHub-Formular vorausfüllen
    const ghCfg = DB.getGitHubConfig();
    document.getElementById("ghOwner").value = ghCfg.owner || "";
    document.getElementById("ghRepo").value = ghCfg.repo || "";
    document.getElementById("ghToken").value = ghCfg.token || "";

    updateRestPresetUI();
    populateExerciseDropdowns();
    renderWorkoutExerciseView();
  }

  // Tab-Navigation
  function switchTab(tabName) {
    document.querySelectorAll(".tab-view").forEach(el => el.classList.remove("active"));
    document.querySelectorAll(".nav-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.tab === tabName);
    });
    document.getElementById(`tab-${tabName}`).classList.add("active");

    if (tabName === "progress") {
      populateExerciseDropdowns();
      renderProgressTab();
    } else if (tabName === "settings") {
      renderExerciseCatalog();
    } else if (tabName === "workout") {
      populateExerciseDropdowns();
      renderWorkoutExerciseView();
    }
  }

  // Dropdowns gruppiert nach Muskelgruppe füllen
  function populateExerciseDropdowns() {
    const workoutSelect = document.getElementById("exerciseSelect");
    const chartSelect = document.getElementById("chartExerciseSelect");
    const prevChartId = chartSelect.value;

    const categories = ["Brust", "Rücken", "Beine", "Schultern", "Arme", "Bauch", "Sonstiges"];
    const grouped = {};
    categories.forEach(c => grouped[c] = []);

    state.exercises.forEach(ex => {
      const cat = grouped[ex.category] ? ex.category : "Sonstiges";
      grouped[cat].push(ex);
    });

    const buildOptionsHTML = () => {
      if (state.exercises.length === 0) {
        return `<option value="">Keine Übungen vorhanden – bitte + drücken</option>`;
      }
      return categories
        .filter(cat => grouped[cat].length > 0)
        .map(cat => {
          const opts = grouped[cat]
            .map(ex => `<option value="${ex.id}">${escapeHTML(ex.name)}</option>`)
            .join("");
          return `<optgroup label="${cat}">${opts}</optgroup>`;
        })
        .join("");
    };

    const html = buildOptionsHTML();
    workoutSelect.innerHTML = html;
    chartSelect.innerHTML = html;

    // Auswahl beibehalten falls Übung noch existiert
    if (state.exercises.some(e => e.id === selectedExerciseId)) {
      workoutSelect.value = selectedExerciseId;
    } else if (state.exercises.length > 0) {
      selectedExerciseId = state.exercises[0].id;
      workoutSelect.value = selectedExerciseId;
    } else {
      selectedExerciseId = "";
    }

    if (state.exercises.some(e => e.id === prevChartId)) {
      chartSelect.value = prevChartId;
    } else if (selectedExerciseId) {
      chartSelect.value = selectedExerciseId;
    }
  }

  // ==========================================================================
  // KERNLOGIK: Höchstgewicht aus dem letzten Training ermitteln
  // ==========================================================================
  function getLastSessionStats(exerciseId) {
    const today = getTodayISO();
    const allLogs = state.logs.filter(l => l.exerciseId === exerciseId);

    if (allLogs.length === 0) {
      return { lastDate: null, lastSets: [], maxLastWeight: null, allTimeMax: null };
    }

    const allTimeMax = Math.max(...allLogs.map(l => Number(l.weight)));

    // Vorherige Trainingstage (vor heute) finden; falls nur heute existiert, heute nehmen
    const pastDates = [...new Set(allLogs.filter(l => l.date < today).map(l => l.date))].sort();
    const targetDate = pastDates.length > 0
      ? pastDates[pastDates.length - 1]
      : [...new Set(allLogs.map(l => l.date))].sort().pop();

    const lastSets = allLogs
      .filter(l => l.date === targetDate)
      .sort((a, b) => a.timestamp - b.timestamp);

    const maxLastWeight = lastSets.length > 0
      ? Math.max(...lastSets.map(s => Number(s.weight)))
      : null;

    return { lastDate: targetDate, lastSets, maxLastWeight, allTimeMax };
  }

  // Trainingsansicht für die gewählte Übung rendern
  function renderWorkoutExerciseView() {
    const recWeightEl = document.getElementById("recWeightValue");
    const recSubEl = document.getElementById("recSubtext");
    const prBadgeEl = document.getElementById("prBadge");
    const noteInput = document.getElementById("exerciseNoteInput");
    const weightInput = document.getElementById("weightInput");
    const repsInput = document.getElementById("repsInput");

    if (!selectedExerciseId) {
      recWeightEl.textContent = "– kg";
      recSubEl.textContent = "Bitte oben rechts auf + tippen, um eine Übung anzulegen.";
      prBadgeEl.textContent = "PR: –";
      noteInput.value = "";
      return;
    }

    // Gespeicherte Notiz laden
    noteInput.value = state.notes[selectedExerciseId] || "";

    const stats = getLastSessionStats(selectedExerciseId);
    const today = getTodayISO();
    const todaySets = state.logs
      .filter(l => l.exerciseId === selectedExerciseId && l.date === today)
      .sort((a, b) => a.timestamp - b.timestamp);

    if (stats.maxLastWeight !== null) {
      recWeightEl.textContent = `${formatWeight(stats.maxLastWeight)} kg`;
      prBadgeEl.textContent = `PR: ${formatWeight(stats.allTimeMax)} kg`;

      const setsSummary = stats.lastSets
        .map(s => `${formatWeight(s.weight)}×${s.reps}`)
        .join(", ");
      recSubEl.textContent = `Höchstgewicht vom ${formatDateDE(stats.lastDate)} (${setsSummary})`;

      // Eingabefeld automatisch mit dem Höchstgewicht vorbelegen
      // (Falls heute schon ein Satz gemacht wurde, aktuelles Arbeitsgewicht behalten)
      if (todaySets.length > 0) {
        const lastToday = todaySets[todaySets.length - 1];
        weightInput.value = formatWeight(lastToday.weight);
        if (!repsInput.value) repsInput.value = lastToday.reps;
      } else {
        weightInput.value = formatWeight(stats.maxLastWeight);
        // Wiederholungen vom schwersten Satz des letzten Trainings vorschlagen
        const heaviestSet = stats.lastSets.find(s => Number(s.weight) === stats.maxLastWeight);
        repsInput.value = heaviestSet ? heaviestSet.reps : 8;
      }
    } else {
      recWeightEl.textContent = "Startgewicht wählen";
      prBadgeEl.textContent = "Erstes Mal";
      recSubEl.textContent = "Noch keine Daten – trage heute dein Startgewicht ein.";
      weightInput.value = "";
      repsInput.value = "10";
    }

    // Heutige Sätze rendern
    document.getElementById("todaySetCount").textContent = `${todaySets.length} ${todaySets.length === 1 ? "Satz" : "Sätze"}`;
    const todayListEl = document.getElementById("todaySetsList");
    if (todaySets.length === 0) {
      todayListEl.innerHTML = `<p class="muted-text">Heute noch kein Satz eingetragen.</p>`;
    } else {
      const todayMax = Math.max(...todaySets.map(s => Number(s.weight)));
      todayListEl.innerHTML = todaySets.map((s, idx) => `
        <div class="set-row">
          <div class="set-row-left">
            <span class="set-num">${idx + 1}</span>
            <span class="set-val">${formatWeight(s.weight)} kg × ${s.reps} Wdh.</span>
            ${Number(s.weight) === todayMax ? `<span class="set-is-max">Top</span>` : ""}
          </div>
          <button type="button" class="btn-del-set" onclick="App.deleteLogEntry('${s.id}')" title="Satz löschen">✕</button>
        </div>
      `).join("");
    }

    // Letztes Training rendern
    const lastDateLabel = document.getElementById("lastSessionDate");
    const lastListEl = document.getElementById("lastSessionSetsList");
    const pastDates = [...new Set(state.logs.filter(l => l.exerciseId === selectedExerciseId && l.date < today).map(l => l.date))].sort();

    if (pastDates.length === 0) {
      lastDateLabel.textContent = "–";
      lastListEl.innerHTML = `<p class="muted-text">Keine vorherige Einheit vorhanden.</p>`;
    } else {
      const prevDate = pastDates[pastDates.length - 1];
      const prevSets = state.logs
        .filter(l => l.exerciseId === selectedExerciseId && l.date === prevDate)
        .sort((a, b) => a.timestamp - b.timestamp);
      const prevMax = Math.max(...prevSets.map(s => Number(s.weight)));

      lastDateLabel.textContent = formatDateDE(prevDate);
      lastListEl.innerHTML = prevSets.map((s, idx) => `
        <div class="set-row">
          <div class="set-row-left">
            <span class="set-num">${idx + 1}</span>
            <span class="set-val">${formatWeight(s.weight)} kg × ${s.reps} Wdh.</span>
            ${Number(s.weight) === prevMax ? `<span class="set-is-max">Max</span>` : ""}
          </div>
        </div>
      `).join("");
    }
  }

  // Schnell-Buttons für Gewicht & Wiederholungen
  function adjustWeight(delta) {
    const input = document.getElementById("weightInput");
    const current = parseWeightInput(input.value);
    const next = Math.max(0, Math.round((current + delta) * 100) / 100);
    input.value = formatWeight(next);
  }

  function adjustReps(delta) {
    const input = document.getElementById("repsInput");
    const current = parseInt(input.value, 10) || 0;
    const next = Math.max(1, current + delta);
    input.value = next;
  }

  // Satz speichern
  function logSet() {
    if (!selectedExerciseId) {
      alert("Bitte wähle zuerst eine Übung aus.");
      return;
    }

    const weight = parseWeightInput(document.getElementById("weightInput").value);
    const reps = parseInt(document.getElementById("repsInput").value, 10);

    if (isNaN(reps) || reps <= 0) {
      alert("Bitte gültige Wiederholungen eingeben.");
      return;
    }

    const entry = {
      id: "log_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6),
      date: getTodayISO(),
      timestamp: Date.now(),
      exerciseId: selectedExerciseId,
      weight: weight,
      reps: reps
    };

    state.logs.push(entry);
    DB.saveData(state, true);
    renderWorkoutExerciseView();

    // Pausentimer automatisch starten falls aktiviert
    const restSec = getDefaultRestSeconds();
    if (restSec > 0) {
      startTimer(restSec);
    }
  }

  function deleteLogEntry(logId) {
    if (!confirm("Diesen Satz wirklich löschen?")) return;
    state.logs = state.logs.filter(l => l.id !== logId);
    DB.saveData(state, true);
    renderWorkoutExerciseView();
    renderProgressTab();
  }

  // ==========================================================================
  // ÜBUNGSKATALOG: Hinzufügen (+) & Löschen
  // ==========================================================================
  function openAddExerciseModal() {
    document.getElementById("newExerciseName").value = "";
    document.getElementById("addExerciseModal").classList.remove("hidden");
    setTimeout(() => document.getElementById("newExerciseName").focus(), 50);
  }

  function closeAddExerciseModal() {
    document.getElementById("addExerciseModal").classList.add("hidden");
  }

  function createNewExercise() {
    const name = document.getElementById("newExerciseName").value.trim();
    const category = document.getElementById("newExerciseCategory").value;

    if (!name) {
      alert("Bitte gib einen Namen für die Übung ein.");
      return;
    }

    const newEx = {
      id: "ex_" + Date.now(),
      name: name,
      category: category
    };

    state.exercises.push(newEx);
    selectedExerciseId = newEx.id;
    DB.saveData(state, true);

    closeAddExerciseModal();
    populateExerciseDropdowns();
    renderWorkoutExerciseView();
    renderExerciseCatalog();
  }

  function deleteExercise(exId) {
    const ex = state.exercises.find(e => e.id === exId);
    if (!ex) return;

    if (!confirm(`Übung "${ex.name}" wirklich aus dem Katalog löschen?`)) return;

    state.exercises = state.exercises.filter(e => e.id !== exId);
    DB.saveData(state, true);

    populateExerciseDropdowns();
    renderWorkoutExerciseView();
    renderExerciseCatalog();
  }

  function restoreDefaultExercises() {
    if (typeof DEFAULT_EXERCISES === "undefined") return;
    let added = 0;
    DEFAULT_EXERCISES.forEach(def => {
      const exists = state.exercises.some(e => e.id === def.id || e.name.toLowerCase() === def.name.toLowerCase());
      if (!exists) {
        state.exercises.push({ ...def });
        added++;
      }
    });
    DB.saveData(state, true);
    populateExerciseDropdowns();
    renderExerciseCatalog();
    alert(added > 0 ? `${added} Standard-Übungen wiederhergestellt.` : "Alle Standard-Übungen sind bereits vorhanden.");
  }

  function setCategoryFilter(cat) {
    selectedCategoryFilter = cat;
    renderExerciseCatalog();
  }

  function renderExerciseCatalog() {
    const categories = ["Alle", "Brust", "Rücken", "Beine", "Schultern", "Arme", "Bauch", "Sonstiges"];
    const filterBar = document.getElementById("categoryFilterBar");
    filterBar.innerHTML = categories.map(cat => `
      <button type="button" class="chip-btn ${selectedCategoryFilter === cat ? "active" : ""}" onclick="App.setCategoryFilter('${cat}')">
        ${cat}
      </button>
    `).join("");

    const query = (document.getElementById("exerciseSearchInput").value || "").toLowerCase().trim();
    const filtered = state.exercises.filter(ex => {
      const matchesCat = selectedCategoryFilter === "Alle" || ex.category === selectedCategoryFilter;
      const matchesText = !query || ex.name.toLowerCase().includes(query);
      return matchesCat && matchesText;
    });

    const listEl = document.getElementById("catalogList");
    if (filtered.length === 0) {
      listEl.innerHTML = `<p class="muted-text">Keine Übungen gefunden.</p>`;
      return;
    }

    listEl.innerHTML = filtered.map(ex => `
      <div class="catalog-item">
        <div>
          <div><strong>${escapeHTML(ex.name)}</strong></div>
          <div class="catalog-cat">${escapeHTML(ex.category)}</div>
        </div>
        <button type="button" class="btn-delete-ex" onclick="App.deleteExercise('${ex.id}')">Löschen</button>
      </div>
    `).join("");
  }

  // ==========================================================================
  // VERLAUF & SVG-DIAGRAMM (100% Offline ohne externe Bibliotheken)
  // ==========================================================================
  function renderProgressTab() {
    const exId = document.getElementById("chartExerciseSelect").value;
    const logs = state.logs.filter(l => l.exerciseId === exId);

    // Pro Trainingstag das Höchstgewicht ermitteln
    const byDate = {};
    logs.forEach(l => {
      const w = Number(l.weight);
      if (!byDate[l.date] || w > byDate[l.date]) {
        byDate[l.date] = w;
      }
    });

    const dates = Object.keys(byDate).sort();
    const values = dates.map(d => byDate[d]);

    document.getElementById("statMaxWeight").textContent = values.length ? `${formatWeight(Math.max(...values))} kg` : "– kg";
    document.getElementById("statLastMax").textContent = values.length ? `${formatWeight(values[values.length - 1])} kg` : "– kg";
    document.getElementById("statSessions").textContent = String(dates.length);

    renderSVGChart(dates, values);
    renderHistoryFeed();
  }

  function renderSVGChart(dates, values) {
    const container = document.getElementById("chartContainer");
    if (dates.length === 0) {
      container.innerHTML = `<p class="muted-text">Noch keine Trainingsdaten für ein Diagramm vorhanden.</p>`;
      return;
    }

    const w = 340;
    const h = 175;
    const padL = 38;
    const padR = 16;
    const padT = 22;
    const padB = 28;

    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const range = maxVal - minVal || 10;
    const yMin = Math.max(0, minVal - range * 0.15);
    const yMax = maxVal + range * 0.15;

    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const points = values.map((val, idx) => {
      const x = dates.length === 1 ? padL + plotW / 2 : padL + (idx / (dates.length - 1)) * plotW;
      const y = padT + plotH - ((val - yMin) / (yMax - yMin)) * plotH;
      return { x, y, val, date: dates[idx] };
    });

    const polylinePoints = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");

    const circlesAndLabels = points.map((p, i) => {
      const showLabel = points.length <= 8 || i === 0 || i === points.length - 1 || i % Math.ceil(points.length / 5) === 0;
      return `
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="#22c55e" stroke="#0f1115" stroke-width="1.5" />
        ${showLabel ? `<text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" fill="#f1f5f9" font-size="10" font-weight="bold" text-anchor="middle">${formatWeight(p.val)}</text>` : ""}
      `;
    }).join("");

    const firstDate = formatDateDE(dates[0]).slice(0, 5);
    const lastDate = formatDateDE(dates[dates.length - 1]).slice(0, 5);

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="180">
        <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#2e3543" stroke-dasharray="3,3" />
        <line x1="${padL}" y1="${padT + plotH}" x2="${w - padR}" y2="${padT + plotH}" stroke="#2e3543" />
        <text x="${padL - 6}" y="${padT + 4}" fill="#94a3b8" font-size="10" text-anchor="end">${formatWeight(maxVal)}</text>
        <text x="${padL - 6}" y="${padT + plotH}" fill="#94a3b8" font-size="10" text-anchor="end">${formatWeight(minVal)}</text>
        ${points.length > 1 ? `<polyline fill="none" stroke="#22c55e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}" />` : ""}
        ${circlesAndLabels}
        <text x="${padL}" y="${h - 6}" fill="#94a3b8" font-size="10" text-anchor="start">${firstDate}</text>
        ${dates.length > 1 ? `<text x="${w - padR}" y="${h - 6}" fill="#94a3b8" font-size="10" text-anchor="end">${lastDate}</text>` : ""}
      </svg>
    `;
  }

  function renderHistoryFeed() {
    const feedEl = document.getElementById("historyFeed");
    if (state.logs.length === 0) {
      feedEl.innerHTML = `<p class="muted-text">Noch keine Sätze gespeichert.</p>`;
      return;
    }

    // Gruppieren nach Datum + Übung (neueste zuerst)
    const groups = [];
    const map = new Map();

    [...state.logs]
      .sort((a, b) => b.timestamp - a.timestamp)
      .forEach(log => {
        const key = `${log.date}_${log.exerciseId}`;
        if (!map.has(key)) {
          const ex = state.exercises.find(e => e.id === log.exerciseId);
          const item = {
            date: log.date,
            exerciseName: ex ? ex.name : "Gelöschte Übung",
            sets: []
          };
          map.set(key, item);
          groups.push(item);
        }
        map.get(key).sets.unshift(log);
      });

    feedEl.innerHTML = groups.slice(0, 20).map(g => {
      const maxW = Math.max(...g.sets.map(s => Number(s.weight)));
      const setsStr = g.sets.map(s => `${formatWeight(s.weight)} kg × ${s.reps}`).join("  |  ");
      return `
        <div class="history-item">
          <div class="history-item-head">
            <span>${escapeHTML(g.exerciseName)}</span>
            <span class="muted-text">${formatDateDE(g.date)} (Max: ${formatWeight(maxW)} kg)</span>
          </div>
          <div class="history-item-sets">${setsStr}</div>
        </div>
      `;
    }).join("");
  }

  // ==========================================================================
  // PAUSENTIMER
  // ==========================================================================
  function getDefaultRestSeconds() {
    const saved = localStorage.getItem(REST_PREF_KEY);
    return saved !== null ? parseInt(saved, 10) : 90;
  }

  function setDefaultRest(sec) {
    localStorage.setItem(REST_PREF_KEY, String(sec));
    updateRestPresetUI();
  }

  function updateRestPresetUI() {
    const current = getDefaultRestSeconds();
    document.querySelectorAll(".preset-btn").forEach(btn => {
      btn.classList.toggle("active", parseInt(btn.dataset.sec, 10) === current);
    });
  }

  function toggleTimerModal() {
    if (timerInterval) {
      stopTimer();
    } else {
      const sec = getDefaultRestSeconds() || 90;
      startTimer(sec);
    }
  }

  function startTimer(seconds) {
    stopTimer();
    remainingSeconds = seconds;
    document.getElementById("activeTimerBar").classList.remove("hidden");
    updateTimerDisplay();

    timerInterval = setInterval(() => {
      remainingSeconds--;
      if (remainingSeconds <= 0) {
        stopTimer();
        if (navigator.vibrate) navigator.vibrate([250, 100, 250]);
        document.getElementById("headerTimerText").textContent = "Pause fertig!";
        setTimeout(() => {
          document.getElementById("headerTimerText").textContent = "Pause";
        }, 3000);
      } else {
        updateTimerDisplay();
      }
    }, 1000);
  }

  function addRestSeconds(extra) {
    remainingSeconds += extra;
    updateTimerDisplay();
  }

  function stopTimer() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    document.getElementById("activeTimerBar").classList.add("hidden");
    document.getElementById("headerTimerText").textContent = "Pause";
  }

  function updateTimerDisplay() {
    const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, "0");
    const secs = String(remainingSeconds % 60).padStart(2, "0");
    const formatted = `${mins}:${secs}`;
    document.getElementById("timerCountdown").textContent = formatted;
    document.getElementById("headerTimerText").textContent = formatted;
  }

  // ==========================================================================
  // GITHUB SYNC & JSON BACKUP
  // ==========================================================================
  async function saveAndSyncGitHub() {
    const owner = document.getElementById("ghOwner").value;
    const repo = document.getElementById("ghRepo").value;
    const token = document.getElementById("ghToken").value;
    const fb = document.getElementById("ghFeedbackBox");

    DB.saveGitHubConfig({ owner, repo, token });
    fb.textContent = "Verbinde mit GitHub...";

    const res = await DB.pushToGitHub();
    fb.textContent = res.ok ? `✅ ${res.message}` : `❌ ${res.message}`;
  }

  async function restoreFromGitHub() {
    const fb = document.getElementById("ghFeedbackBox");
    if (!confirm("Möchtest du die aktuellen Daten auf diesem Handy mit dem Stand von GitHub überschreiben?")) return;

    fb.textContent = "Lade Daten von GitHub...";
    const res = await DB.pullFromGitHub();
    fb.textContent = res.ok ? `✅ ${res.message}` : `❌ ${res.message}`;

    if (res.ok) {
      state = DB.loadData();
      populateExerciseDropdowns();
      renderWorkoutExerciseView();
      renderExerciseCatalog();
    }
  }

  function exportJSON() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gymlog-backup-${getTodayISO()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function importJSON(event) {
    const file = event.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const imported = JSON.parse(e.target.result);
        if (!Array.isArray(imported.exercises) || !Array.isArray(imported.logs)) {
          throw new Error("Ungültige Backup-Datei.");
        }
        state = imported;
        DB.saveData(state, true);
        populateExerciseDropdowns();
        renderWorkoutExerciseView();
        renderExerciseCatalog();
        alert("Backup erfolgreich geladen!");
      } catch (err) {
        alert("Fehler beim Laden der Datei: " + err.message);
      }
    };
    reader.readAsText(file);
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    switchTab,
    adjustWeight,
    adjustReps,
    logSet,
    deleteLogEntry,
    openAddExerciseModal,
    closeAddExerciseModal,
    createNewExercise,
    deleteExercise,
    restoreDefaultExercises,
    setCategoryFilter,
    renderExerciseCatalog,
    setDefaultRest,
    toggleTimerModal,
    addRestSeconds,
    stopTimer,
    saveAndSyncGitHub,
    restoreFromGitHub,
    exportJSON,
    importJSON
  };
})();
