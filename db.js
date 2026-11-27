// ============================================================================
// db.js - Datenspeicher (Offline-First + kostenloser privater GitHub-Sync)
// ============================================================================

const DB = (() => {
  const STORAGE_KEY = "gym_tracker_data_v1";
  const GH_CONFIG_KEY = "gym_tracker_github_config_v1";
  let syncTimeout = null;
  let onStatusChangeCallback = null;

  // Standard-Datenstruktur beim ersten Start
  function createInitialState() {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      exercises: typeof DEFAULT_EXERCISES !== "undefined" ? [...DEFAULT_EXERCISES] : [],
      notes: {},   // { [exerciseId]: "Sitzhöhe 4, Griff breit..." }
      logs: []     // [{ id, date: "YYYY-MM-DD", timestamp, exerciseId, weight, reps }]
    };
  }

  // Fordert bei Android Chrome dauerhaften Speicher an (Schutz vor Bereinigung)
  async function requestPersistentStorage() {
    if (navigator.storage && navigator.storage.persist) {
      try {
        await navigator.storage.persist();
      } catch (e) {
        // Ignorieren falls nicht unterstützt
      }
    }
  }

  // UTF-8 sichere Base64-Kodierung für Umlaute (ä, ö, ü, ß)
  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binString = "";
    for (let i = 0; i < bytes.length; i++) {
      binString += String.fromCharCode(bytes[i]);
    }
    return btoa(binString);
  }

  function base64ToUtf8(base64) {
    const clean = base64.replace(/\s/g, "");
    const binString = atob(clean);
    const bytes = new Uint8Array(binString.length);
    for (let i = 0; i < binString.length; i++) {
      bytes[i] = binString.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        const initial = createInitialState();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
        return initial;
      }
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
        exercises: Array.isArray(parsed.exercises) ? parsed.exercises : [],
        notes: parsed.notes && typeof parsed.notes === "object" ? parsed.notes : {},
        logs: Array.isArray(parsed.logs) ? parsed.logs : []
      };
    } catch (e) {
      console.error("Fehler beim Laden der lokalen Daten:", e);
      return createInitialState();
    }
  }

  function saveData(data, triggerCloudSync = true) {
    data.updatedAt = new Date().toISOString();
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));

    if (triggerCloudSync) {
      scheduleGitHubPush();
    }
  }

  // GitHub Konfiguration laden/speichern
  function getGitHubConfig() {
    try {
      const raw = localStorage.getItem(GH_CONFIG_KEY);
      return raw ? JSON.parse(raw) : { owner: "", repo: "", token: "", path: "gym-data.json" };
    } catch {
      return { owner: "", repo: "", token: "", path: "gym-data.json" };
    }
  }

  function saveGitHubConfig(cfg) {
    localStorage.setItem(GH_CONFIG_KEY, JSON.stringify({
      owner: (cfg.owner || "").trim(),
      repo: (cfg.repo || "").trim(),
      token: (cfg.token || "").trim(),
      path: (cfg.path || "gym-data.json").trim() || "gym-data.json"
    }));
  }

  function isGitHubConfigured() {
    const cfg = getGitHubConfig();
    return Boolean(cfg.owner && cfg.repo && cfg.token);
  }

  function setStatusListener(cb) {
    onStatusChangeCallback = cb;
  }

  function notifyStatus(state, message) {
    if (typeof onStatusChangeCallback === "function") {
      onStatusChangeCallback(state, message);
    }
  }

  // Verzögerter automatischer Upload (damit mehrere Sätze hintereinander gebündelt werden)
  function scheduleGitHubPush() {
    if (!isGitHubConfigured()) {
      notifyStatus("local", "Nur lokal gespeichert (GitHub-Sync nicht eingerichtet)");
      return;
    }

    if (!navigator.onLine) {
      notifyStatus("offline", "Offline gespeichert – wird synchronisiert, sobald Netz da ist");
      return;
    }

    notifyStatus("syncing", "Synchronisiere mit GitHub...");
    clearTimeout(syncTimeout);
    syncTimeout = setTimeout(() => {
      pushToGitHub();
    }, 1500);
  }

  // Daten in das private GitHub-Repository hochladen
  async function pushToGitHub(retryCount = 0) {
    const cfg = getGitHubConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      return { ok: false, message: "GitHub-Zugangsdaten fehlen." };
    }

    if (!navigator.onLine) {
      notifyStatus("offline", "Offline gespeichert – wartet auf Internet");
      return { ok: false, message: "Keine Internetverbindung." };
    }

    notifyStatus("syncing", "Speichere in GitHub...");
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodeURIComponent(cfg.path)}`;
    const headers = {
      "Authorization": `Bearer ${cfg.token}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json"
    };

    try {
      // 1. Prüfen ob Datei bereits existiert, um die aktuelle SHA zu holen
      let sha = null;
      const getRes = await fetch(apiUrl, { method: "GET", headers, cache: "no-store" });
      if (getRes.ok) {
        const existing = await getRes.json();
        sha = existing.sha;
      } else if (getRes.status !== 404) {
        const errData = await getRes.json().catch(() => ({}));
        throw new Error(errData.message || `GitHub Fehler (${getRes.status})`);
      }

      // 2. Datei schreiben/aktualisieren
      const localData = loadData();
      const jsonPretty = JSON.stringify(localData, null, 2);
      const body = {
        message: `Gym Update (${new Date().toLocaleString("de-DE")})`,
        content: utf8ToBase64(jsonPretty)
      };
      if (sha) body.sha = sha;

      const putRes = await fetch(apiUrl, {
        method: "PUT",
        headers,
        body: JSON.stringify(body)
      });

      if (putRes.status === 409 && retryCount < 1) {
        // Konflikt bei gleichzeitigem Zugriff -> einmal erneut versuchen
        return pushToGitHub(retryCount + 1);
      }

      if (!putRes.ok) {
        const errData = await putRes.json().catch(() => ({}));
        throw new Error(errData.message || `Upload fehlgeschlagen (${putRes.status})`);
      }

      const timeStr = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      notifyStatus("synced", `GitHub-Backup aktuell (${timeStr} Uhr)`);
      return { ok: true, message: `Erfolgreich auf GitHub gespeichert (${timeStr} Uhr).` };
    } catch (err) {
      console.error("GitHub Push Fehler:", err);
      notifyStatus("error", `Sync-Fehler: ${err.message}`);
      return { ok: false, message: err.message };
    }
  }

  // Daten aus dem privaten GitHub-Repository laden (z. B. neues Handy / Cache gelöscht)
  async function pullFromGitHub() {
    const cfg = getGitHubConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      return { ok: false, message: "Bitte zuerst GitHub-Daten eintragen." };
    }

    notifyStatus("syncing", "Lade Daten von GitHub...");
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodeURIComponent(cfg.path)}`;
    const headers = {
      "Authorization": `Bearer ${cfg.token}`,
      "Accept": "application/vnd.github+json"
    };

    try {
      const res = await fetch(apiUrl, { method: "GET", headers, cache: "no-store" });
      if (res.status === 404) {
        notifyStatus("local", "Noch keine Datei auf GitHub gefunden");
        return { ok: false, message: "Auf GitHub liegt noch keine Datei. Klicke zuerst auf 'Jetzt auf GitHub sichern'." };
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || `GitHub Fehler (${res.status})`);
      }

      const fileObj = await res.json();
      const decodedText = base64ToUtf8(fileObj.content);
      const remoteData = JSON.parse(decodedText);

      if (!Array.isArray(remoteData.exercises) || !Array.isArray(remoteData.logs)) {
        throw new Error("Die Datei auf GitHub hat ein ungültiges Format.");
      }

      saveData(remoteData, false);
      const timeStr = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      notifyStatus("synced", `Von GitHub geladen (${timeStr} Uhr)`);
      return { ok: true, message: `Erfolgreich geladen! (${remoteData.logs.length} Sätze, ${remoteData.exercises.length} Übungen)` };
    } catch (err) {
      console.error("GitHub Pull Fehler:", err);
      notifyStatus("error", `Lade-Fehler: ${err.message}`);
      return { ok: false, message: err.message };
    }
  }

  // Bei Rückkehr ins Internet automatisch synchronisieren
  window.addEventListener("online", () => {
    if (isGitHubConfigured()) {
      pushToGitHub();
    }
  });

  window.addEventListener("offline", () => {
    if (isGitHubConfigured()) {
      notifyStatus("offline", "Offline-Modus – Daten werden lokal gesichert");
    }
  });

  return {
    requestPersistentStorage,
    loadData,
    saveData,
    getGitHubConfig,
    saveGitHubConfig,
    isGitHubConfigured,
    setStatusListener,
    pushToGitHub,
    pullFromGitHub,
    createInitialState
  };
})();
