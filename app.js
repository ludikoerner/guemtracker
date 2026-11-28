// ============================================================================
// app.js - Trainingslogik, Gewichts-Empfehlung, Quantifizierte Diagramme & PIN
// ============================================================================

const App = (() => {
  const REST_PREF_KEY = "gym_tracker_rest_seconds";
  let state = DB.loadData();
  let selectedExerciseId = "";
  let selectedCategoryFilter = "Alle";
  let selectedChartMetric = "volume"; // "volume" | "est1rm" | "maxweight"
  let editingLogId = null;
  let timerInterval = null;
  let remainingSeconds = 0;

  // Inline SVG Icons (keine Emojis)
  const SVG_EDIT = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>`;
  const SVG_TRASH = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>`;
  const SVG_APPLY = `<svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"></polyline><path d="M20 20v-7a4 4 0 0 0-4-4H4"></path></svg>`;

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

  function formatInt(num) {
    if (num === null || num === undefined || isNaN(num)) return "0";
    return Math.round(Number(num)).toLocaleString("de-DE");
  }

  function parseWeightInput(val) {
    if (typeof val === "number") return val;
    const cleaned = String(val).replace(",", ".").trim();
    const parsed = parseFloat(cleaned);
    return isNaN(parsed) ? 0 : Math.max(0, parsed);
  }

  function calcEstimated1RM(weight, reps) {
    const w = Number(weight) || 0;
    const r = Number(reps) || 0;
    if (r <= 1) return w;
    return Math.round(w * (1 + r / 30) * 10) / 10;
  }

  // ==========================================================================
  // Initialisierung
  // ==========================================================================
  function init() {
    DB.requestPersistentStorage();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }

    DB.setStatusListener((status, msg) => {
      const badge = document.getElementById("syncStatusBadge");
      const text = document.getElementById("syncStatusText");
      badge.className = `sync-badge status-${status}`;
      text.textContent = msg;
      updatePinLockUI();
    });

    updatePinLockUI();

    if (DB.isGitHubConfigured()) {
      document.getElementById("syncStatusText").textContent = "GitHub-Sync aktiv";
      document.getElementById("syncStatusBadge").className = "sync-badge status-synced";
    } else if (DB.hasEmbeddedConfig()) {
      document.getElementById("syncStatusText").textContent = "Gesperrt (PIN eingeben)";
    }

    document.getElementById("todayDateLabel").textContent = formatDateDE(getTodayISO());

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

    document.getElementById("pinUnlockInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") submitPinUnlock();
    });

    // GitHub-Formular vorausfuellen falls Daten im lokalen Speicher liegen
    const ghCfg = DB.getGitHubConfig();
    document.getElementById("ghOwner").value = ghCfg.owner || "";
    document.getElementById("ghRepo").value = ghCfg.repo || "";
    document.getElementById("ghToken").value = ghCfg.token || "";

    updateRestPresetUI();
    populateExerciseDropdowns();
    renderWorkoutExerciseView();

    // Wenn verschluesselter Code in db.js hinterlegt ist, aber dieses Geraet noch nicht entsperrt wurde:
    if (DB.needsPinUnlock()) {
      openPinModal();
    }
  }

  function updatePinLockUI() {
    const banner = document.getElementById("pinLockedBanner");
    const embeddedPill = document.getElementById("embeddedStatusPill");

    if (DB.needsPinUnlock()) {
      banner.classList.remove("hidden");
    } else {
      banner.classList.add("hidden");
    }

    if (embeddedPill) {
      if (DB.hasEmbeddedConfig()) {
        embeddedPill.textContent = "Im Code verankert";
        embeddedPill.className = "badge-accent";
      } else {
        embeddedPill.textContent = "Nicht im Code";
        embeddedPill.className = "badge-count";
      }
    }
  }

  function handleStatusBadgeClick() {
    if (DB.needsPinUnlock()) {
      openPinModal();
    } else {
      switchTab("settings");
    }
  }

  // ==========================================================================
  // Tab-Navigation
  // ==========================================================================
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
      updatePinLockUI();
    } else if (tabName === "workout") {
      populateExerciseDropdowns();
      renderWorkoutExerciseView();
    }
  }

  // ==========================================================================
  // Dropdowns mit "Zuletzt verwendet" & Muskelgruppen
  // ==========================================================================
  function getRecentExerciseIds(limit = 5) {
    const seen = new Set();
    const recent = [];
    const sortedLogs = [...state.logs].sort((a, b) => b.timestamp - a.timestamp);
    for (const log of sortedLogs) {
      if (!seen.has(log.exerciseId) && state.exercises.some(e => e.id === log.exerciseId)) {
        seen.add(log.exerciseId);
        recent.push(log.exerciseId);
        if (recent.length >= limit) break;
      }
    }
    return recent;
  }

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

    const recentIds = getRecentExerciseIds(5);
    const recentExercises = recentIds
      .map(id => state.exercises.find(e => e.id === id))
      .filter(Boolean);

    const buildCategorizedHTML = (includeAllOption) => {
      let html = "";
      if (includeAllOption) {
        html += `<option value="__ALL__">Alle Übungen (Gesamt-Workout)</option>`;
      }

      if (state.exercises.length === 0) {
        html += `<option value="">Keine Übungen vorhanden – bitte + drücken</option>`;
        return html;
      }

      if (recentExercises.length > 0) {
        const recentOpts = recentExercises
          .map(ex => `<option value="${ex.id}">${escapeHTML(ex.name)}</option>`)
          .join("");
        html += `<optgroup label="Zuletzt verwendet">${recentOpts}</optgroup>`;
      }

      html += categories
        .filter(cat => grouped[cat].length > 0)
        .map(cat => {
          const opts = grouped[cat]
            .map(ex => `<option value="${ex.id}">${escapeHTML(ex.name)}</option>`)
            .join("");
          return `<optgroup label="${cat}">${opts}</optgroup>`;
        })
        .join("");

      return html;
    };

    workoutSelect.innerHTML = buildCategorizedHTML(false);
    chartSelect.innerHTML = buildCategorizedHTML(true);

    if (state.exercises.some(e => e.id === selectedExerciseId)) {
      workoutSelect.value = selectedExerciseId;
    } else if (recentExercises.length > 0) {
      selectedExerciseId = recentExercises[0].id;
      workoutSelect.value = selectedExerciseId;
    } else if (state.exercises.length > 0) {
      selectedExerciseId = state.exercises[0].id;
      workoutSelect.value = selectedExerciseId;
    } else {
      selectedExerciseId = "";
    }

    if (prevChartId === "__ALL__" || state.exercises.some(e => e.id === prevChartId)) {
      chartSelect.value = prevChartId;
    } else {
      chartSelect.value = "__ALL__";
    }
  }

  function selectExerciseFromSummary(exId) {
    if (!state.exercises.some(e => e.id === exId)) return;
    selectedExerciseId = exId;
    document.getElementById("exerciseSelect").value = exId;
    renderWorkoutExerciseView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ==========================================================================
  // KERNLOGIK: Hoechstgewicht aus dem letzten Training & Tagesansicht
  // ==========================================================================
  function getLastSessionStats(exerciseId) {
    const today = getTodayISO();
    const allLogs = state.logs.filter(l => l.exerciseId === exerciseId);

    if (allLogs.length === 0) {
      return { lastDate: null, lastSets: [], maxLastWeight: null, allTimeMax: null };
    }

    const allTimeMax = Math.max(...allLogs.map(l => Number(l.weight)));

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
      renderTodayWorkoutSummary();
      return;
    }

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

      if (todaySets.length > 0) {
        const lastToday = todaySets[todaySets.length - 1];
        weightInput.value = formatWeight(lastToday.weight);
        if (!repsInput.value) repsInput.value = lastToday.reps;
      } else {
        weightInput.value = formatWeight(stats.maxLastWeight);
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

    // Heutige Saetze fuer diese Uebung rendern (mit Bearbeiten & Loeschen)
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
            ${Number(s.weight) === todayMax ? `<span class="set-is-max">TOP</span>` : ""}
          </div>
          <div class="set-actions">
            <button type="button" class="btn-icon-ghost" onclick="App.openEditSetModal('${s.id}')" title="Satz bearbeiten" aria-label="Satz bearbeiten">
              ${SVG_EDIT}
            </button>
            <button type="button" class="btn-icon-ghost btn-icon-danger" onclick="App.deleteLogEntry('${s.id}')" title="Satz löschen" aria-label="Satz löschen">
              ${SVG_TRASH}
            </button>
          </div>
        </div>
      `).join("");
    }

    // Letztes Training rendern (antippbar zum Uebernehmen in die Eingabemaske)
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
        <div class="set-row set-row-tappable" onclick="App.applyLastSet(${Number(s.weight)}, ${Number(s.reps)})">
          <div class="set-row-left">
            <span class="set-num">${idx + 1}</span>
            <span class="set-val">${formatWeight(s.weight)} kg × ${s.reps} Wdh.</span>
            ${Number(s.weight) === prevMax ? `<span class="set-is-max">MAX</span>` : ""}
          </div>
          <span class="apply-hint">${SVG_APPLY} Übernehmen</span>
        </div>
      `).join("");
    }

    renderTodayWorkoutSummary();
  }

  // Satz aus "Letztes Training" direkt ins Eingabefeld uebernehmen
  function applyLastSet(weight, reps) {
    document.getElementById("weightInput").value = formatWeight(weight);
    document.getElementById("repsInput").value = reps;

    const card = document.getElementById("setInputCard");
    card.classList.add("flash-highlight");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => card.classList.remove("flash-highlight"), 700);
  }

  // Tagesuebersicht aller heutigen Uebungen
  function renderTodayWorkoutSummary() {
    const today = getTodayISO();
    const todayLogs = state.logs.filter(l => l.date === today);
    const listEl = document.getElementById("todayWorkoutSummaryList");
    const totalVolBadge = document.getElementById("todayTotalVolumeBadge");

    if (todayLogs.length === 0) {
      totalVolBadge.textContent = "0 kg";
      listEl.innerHTML = `<p class="muted-text">Heute noch keine Übungen absolviert.</p>`;
      return;
    }

    let totalVolume = 0;
    const byExercise = new Map();

    todayLogs
      .sort((a, b) => a.timestamp - b.timestamp)
      .forEach(log => {
        const vol = Number(log.weight) * Number(log.reps);
        totalVolume += vol;

        if (!byExercise.has(log.exerciseId)) {
          const ex = state.exercises.find(e => e.id === log.exerciseId);
          byExercise.set(log.exerciseId, {
            exerciseId: log.exerciseId,
            name: ex ? ex.name : "Gelöschte Übung",
            sets: [],
            volume: 0
          });
        }
        const entry = byExercise.get(log.exerciseId);
        entry.sets.push(log);
        entry.volume += vol;
      });

    totalVolBadge.textContent = `${formatInt(totalVolume)} kg gesamt`;

    listEl.innerHTML = Array.from(byExercise.values()).map(item => {
      const setsText = item.sets.map(s => `${formatWeight(s.weight)}×${s.reps}`).join(", ");
      return `
        <div class="summary-row" onclick="App.selectExerciseFromSummary('${item.exerciseId}')">
          <div>
            <div class="summary-ex-name">${escapeHTML(item.name)}</div>
            <div class="summary-ex-meta">${item.sets.length} ${item.sets.length === 1 ? "Satz" : "Sätze"}: ${setsText}</div>
          </div>
          <div class="summary-ex-vol">${formatInt(item.volume)} kg</div>
        </div>
      `;
    }).join("");
  }

  // Schnell-Buttons & Satz speichern / bearbeiten / loeschen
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
    populateExerciseDropdowns();
    renderWorkoutExerciseView();

    const restSec = getDefaultRestSeconds();
    if (restSec > 0) {
      startTimer(restSec);
    }
  }

  function openEditSetModal(logId) {
    const log = state.logs.find(l => l.id === logId);
    if (!log) return;
    editingLogId = logId;
    document.getElementById("editWeightInput").value = formatWeight(log.weight);
    document.getElementById("editRepsInput").value = log.reps;
    document.getElementById("editSetModal").classList.remove("hidden");
  }

  function closeEditSetModal() {
    editingLogId = null;
    document.getElementById("editSetModal").classList.add("hidden");
  }

  function adjustEditWeight(delta) {
    const input = document.getElementById("editWeightInput");
    const current = parseWeightInput(input.value);
    const next = Math.max(0, Math.round((current + delta) * 100) / 100);
    input.value = formatWeight(next);
  }

  function adjustEditReps(delta) {
    const input = document.getElementById("editRepsInput");
    const current = parseInt(input.value, 10) || 0;
    const next = Math.max(1, current + delta);
    input.value = next;
  }

  function saveEditedSet() {
    if (!editingLogId) return;
    const log = state.logs.find(l => l.id === editingLogId);
    if (!log) return;

    const weight = parseWeightInput(document.getElementById("editWeightInput").value);
    const reps = parseInt(document.getElementById("editRepsInput").value, 10);

    if (isNaN(reps) || reps <= 0) {
      alert("Bitte gültige Wiederholungen eingeben.");
      return;
    }

    log.weight = weight;
    log.reps = reps;
    DB.saveData(state, true);

    closeEditSetModal();
    renderWorkoutExerciseView();
    renderProgressTab();
  }

  function deleteLogEntry(logId) {
    if (!confirm("Diesen Satz wirklich löschen?")) return;
    state.logs = state.logs.filter(l => l.id !== logId);
    DB.saveData(state, true);
    renderWorkoutExerciseView();
    renderProgressTab();
  }

  // ==========================================================================
  // UEBUNGSKATALOG: Hinzufuegen (+) & Loeschen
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
  // VERLAUF & QUANTIFIZIERTES SVG-DIAGRAMM
  // ==========================================================================
  function setChartMetric(metric) {
    selectedChartMetric = metric;
    document.querySelectorAll(".metric-btn").forEach(btn => {
      btn.classList.toggle("active", btn.dataset.metric === metric);
    });
    renderProgressTab();
  }

  function renderProgressTab() {
    const exId = document.getElementById("chartExerciseSelect").value;
    const isAll = exId === "__ALL__";
    const logs = isAll ? state.logs : state.logs.filter(l => l.exerciseId === exId);

    // Pro Trainingstag den gewaehlten Quantifizierungs-Wert berechnen
    const byDate = {};
    logs.forEach(l => {
      const w = Number(l.weight) || 0;
      const r = Number(l.reps) || 0;

      if (!byDate[l.date]) {
        byDate[l.date] = { volume: 0, est1rm: 0, maxweight: 0 };
      }
      byDate[l.date].volume += w * r;
      byDate[l.date].est1rm = Math.max(byDate[l.date].est1rm, calcEstimated1RM(w, r));
      byDate[l.date].maxweight = Math.max(byDate[l.date].maxweight, w);
    });

    const dates = Object.keys(byDate).sort();
    const values = dates.map(d => Math.round(byDate[d][selectedChartMetric] * 10) / 10);

    const label1El = document.getElementById("statLabel1");
    const label2El = document.getElementById("statLabel2");
    if (selectedChartMetric === "volume") {
      label1El.textContent = "Rekord-Volumen";
      label2El.textContent = "Letztes Volumen";
    } else if (selectedChartMetric === "est1rm") {
      label1El.textContent = "Rekord-1RM";
      label2El.textContent = "Letztes 1RM";
    } else {
      label1El.textContent = "Allzeit-Rekord";
      label2El.textContent = "Letztes Max";
    }

    const fmt = selectedChartMetric === "volume" ? formatInt : formatWeight;
    document.getElementById("statVal1").textContent = values.length ? `${fmt(Math.max(...values))} kg` : "–";
    document.getElementById("statVal2").textContent = values.length ? `${fmt(values[values.length - 1])} kg` : "–";
    document.getElementById("statSessions").textContent = String(dates.length);

    renderSVGChart(dates, values, fmt);
    renderHistoryFeed(isAll ? null : exId);
  }

  function renderSVGChart(dates, values, valueFormatter) {
    const container = document.getElementById("chartContainer");
    if (dates.length === 0) {
      container.innerHTML = `<p class="muted-text">Noch keine Trainingsdaten für ein Diagramm vorhanden.</p>`;
      return;
    }

    const w = 350;
    const h = 190;
    const padL = 46;
    const padR = 18;
    const padT = 24;
    const padB = 28;

    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const range = maxVal - minVal || Math.max(10, maxVal * 0.2);
    const yMin = Math.max(0, minVal - range * 0.15);
    const yMax = maxVal + range * 0.15;

    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const bottomY = padT + plotH;

    const points = values.map((val, idx) => {
      const x = dates.length === 1 ? padL + plotW / 2 : padL + (idx / (dates.length - 1)) * plotW;
      const y = padT + plotH - ((val - yMin) / (yMax - yMin)) * plotH;
      return { x, y, val, date: dates[idx] };
    });

    const polylinePoints = points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const areaPoints = points.length > 1
      ? `${points[0].x.toFixed(1)},${bottomY} ${polylinePoints} ${points[points.length - 1].x.toFixed(1)},${bottomY}`
      : "";

    const circlesAndLabels = points.map((p, i) => {
      const showLabel = points.length <= 7 || i === 0 || i === points.length - 1 || i % Math.ceil(points.length / 4) === 0;
      return `
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="#22c55e" stroke="#0f1115" stroke-width="1.5" />
        ${showLabel ? `<text x="${p.x.toFixed(1)}" y="${(p.y - 9).toFixed(1)}" fill="#f1f5f9" font-size="10" font-weight="bold" text-anchor="middle">${valueFormatter(p.val)}</text>` : ""}
      `;
    }).join("");

    const firstDate = formatDateDE(dates[0]).slice(0, 5);
    const lastDate = formatDateDE(dates[dates.length - 1]).slice(0, 5);

    container.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="190">
        <defs>
          <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#22c55e" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#22c55e" stop-opacity="0.0" />
          </linearGradient>
        </defs>
        <line x1="${padL}" y1="${padT}" x2="${w - padR}" y2="${padT}" stroke="#2e3543" stroke-dasharray="3,3" />
        <line x1="${padL}" y1="${bottomY}" x2="${w - padR}" y2="${bottomY}" stroke="#2e3543" />
        <text x="${padL - 6}" y="${padT + 4}" fill="#94a3b8" font-size="10" text-anchor="end">${valueFormatter(maxVal)}</text>
        <text x="${padL - 6}" y="${bottomY}" fill="#94a3b8" font-size="10" text-anchor="end">${valueFormatter(minVal)}</text>
        ${points.length > 1 ? `<polygon fill="url(#areaGrad)" points="${areaPoints}" />` : ""}
        ${points.length > 1 ? `<polyline fill="none" stroke="#22c55e" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${polylinePoints}" />` : ""}
        ${circlesAndLabels}
        <text x="${padL}" y="${h - 6}" fill="#94a3b8" font-size="10" text-anchor="start">${firstDate}</text>
        ${dates.length > 1 ? `<text x="${w - padR}" y="${h - 6}" fill="#94a3b8" font-size="10" text-anchor="end">${lastDate}</text>` : ""}
      </svg>
    `;
  }

  function renderHistoryFeed(filterExerciseId) {
    const feedEl = document.getElementById("historyFeed");
    const relevantLogs = filterExerciseId
      ? state.logs.filter(l => l.exerciseId === filterExerciseId)
      : state.logs;

    if (relevantLogs.length === 0) {
      feedEl.innerHTML = `<p class="muted-text">Noch keine Sätze gespeichert.</p>`;
      return;
    }

    const groups = [];
    const map = new Map();

    [...relevantLogs]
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
      const totalVol = g.sets.reduce((acc, s) => acc + Number(s.weight) * Number(s.reps), 0);
      const setsStr = g.sets.map(s => `${formatWeight(s.weight)} kg × ${s.reps}`).join("  |  ");
      return `
        <div class="history-item">
          <div class="history-item-head">
            <span>${escapeHTML(g.exerciseName)}</span>
            <span class="muted-text">${formatDateDE(g.date)} (${formatInt(totalVol)} kg)</span>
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
        document.getElementById("headerTimerText").textContent = "Fertig";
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
  // GITHUB SYNC, PIN-GENERATOR & PIN-FREISCHALTUNG
  // ==========================================================================
  async function generateEncryptedConfigAndSync() {
    const owner = document.getElementById("ghOwner").value.trim();
    const repo = document.getElementById("ghRepo").value.trim();
    const token = document.getElementById("ghToken").value.trim();
    const pin = document.getElementById("ghPinSetup").value.trim();
    const fb = document.getElementById("ghFeedbackBox");

    if (!owner || !repo || !token) {
      fb.textContent = "Bitte Benutzername, Repository und Token ausfüllen.";
      return;
    }
    if (pin.length < 4) {
      fb.textContent = "Bitte eine mindestens 4-stellige Wunsch-PIN eingeben.";
      return;
    }

    try {
      fb.textContent = "Erzeuge verschlüsselten Code und synchronisiere...";
      const encrypted = await DB.encryptConfigWithPin({ owner, repo, token, path: "gym-data.json" }, pin);

      const codeLine = `const ENCRYPTED_GITHUB_CONFIG = "${encrypted}";`;
      document.getElementById("generatedCodeOutput").value = codeLine;
      document.getElementById("generatedCodeBox").classList.remove("hidden");

      DB.saveGitHubConfig({ owner, repo, token, path: "gym-data.json" });
      updatePinLockUI();

      const res = await DB.pushToGitHub();
      fb.textContent = res.ok
        ? `Verbunden (${res.message}) – jetzt den Code oben kopieren und in db.js auf GitHub einfügen.`
        : res.message;
    } catch (err) {
      fb.textContent = err.message;
    }
  }

  async function copyGeneratedCode() {
    const textarea = document.getElementById("generatedCodeOutput");
    const fb = document.getElementById("ghFeedbackBox");
    try {
      await navigator.clipboard.writeText(textarea.value);
      fb.textContent = "Code kopiert! Jetzt auf GitHub in db.js Zeile 6 ersetzen.";
    } catch {
      textarea.select();
      document.execCommand("copy");
      fb.textContent = "Code markiert/kopiert! Jetzt auf GitHub in db.js Zeile 6 ersetzen.";
    }
  }

  function openPinModal() {
    document.getElementById("pinUnlockInput").value = "";
    document.getElementById("pinModalError").textContent = "";
    document.getElementById("pinModal").classList.remove("hidden");
    setTimeout(() => document.getElementById("pinUnlockInput").focus(), 50);
  }

  function closePinModal() {
    document.getElementById("pinModal").classList.add("hidden");
  }

  async function submitPinUnlock() {
    const pin = document.getElementById("pinUnlockInput").value;
    const errEl = document.getElementById("pinModalError");
    errEl.textContent = "Prüfe PIN...";

    const res = await DB.unlockWithPin(pin);
    if (!res.ok) {
      errEl.textContent = res.message;
      return;
    }

    closePinModal();
    updatePinLockUI();
    state = DB.loadData();

    const ghCfg = DB.getGitHubConfig();
    document.getElementById("ghOwner").value = ghCfg.owner || "";
    document.getElementById("ghRepo").value = ghCfg.repo || "";
    document.getElementById("ghToken").value = ghCfg.token || "";

    populateExerciseDropdowns();
    renderWorkoutExerciseView();
    renderExerciseCatalog();
  }

  function lockSession() {
    DB.lockGitHubSession();
    updatePinLockUI();
    document.getElementById("ghFeedbackBox").textContent = "Zugang auf diesem Gerät gesperrt.";
    if (DB.hasEmbeddedConfig()) {
      openPinModal();
    }
  }

  async function restoreFromGitHub() {
    const fb = document.getElementById("ghFeedbackBox");
    if (DB.needsPinUnlock()) {
      openPinModal();
      return;
    }
    if (!confirm("Aktuelle Daten auf diesem Gerät mit dem Stand von GitHub überschreiben?")) return;

    fb.textContent = "Lade Daten von GitHub...";
    const res = await DB.pullFromGitHub();
    fb.textContent = res.message;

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
        alert("Backup erfolgreich geladen.");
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
    handleStatusBadgeClick,
    selectExerciseFromSummary,
    applyLastSet,
    adjustWeight,
    adjustReps,
    logSet,
    openEditSetModal,
    closeEditSetModal,
    adjustEditWeight,
    adjustEditReps,
    saveEditedSet,
    deleteLogEntry,
    openAddExerciseModal,
    closeAddExerciseModal,
    createNewExercise,
    deleteExercise,
    restoreDefaultExercises,
    setCategoryFilter,
    renderExerciseCatalog,
    setChartMetric,
    setDefaultRest,
    toggleTimerModal,
    addRestSeconds,
    stopTimer,
    generateEncryptedConfigAndSync,
    copyGeneratedCode,
    openPinModal,
    closePinModal,
    submitPinUnlock,
    lockSession,
    restoreFromGitHub,
    exportJSON,
    importJSON
  };
})();
