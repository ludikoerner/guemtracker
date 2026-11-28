// ============================================================================
// db.js - Datenspeicher (Offline-First + PIN-geschuetzter GitHub-Sync)
// ============================================================================

// HIER DEINEN VERSCHLUESSELTEN CODE AUS DER APP EINFUEGEN (zwischen die Anfuehrungszeichen):
const ENCRYPTED_GITHUB_CONFIG = "eyJ2IjoxLCJzIjoiRFdkeWpvWFV2VWJwNnRtR3VSN2Z0dz09IiwiaXYiOiJXN09jRjJabC81RWZLWFVNIiwiY3QiOiJXRUw5Nndzb3BITkdiY0JhODB0R3YrYnhjNStNbWU0TkQvOGxGM1FreVFZazRxbXR2MnhPZStZYVc1Z3RUMDhTdEovNVBuMVdTdnhpRWlHenZzWE5ERnpBL0dKSzFqK0tEeEFHRGcvT3lzb0ZKWlhxSHRoTEFwd2Q1Sy9OMkE3RTI2Z0VvdkdXSnF5cmxMMmozRDdSUVVocGpPMEZjUHJJR2xpZ2EraU56K2xFdkQ2bXlndFlPN2hsM0FmZDRXOWdYVjRjL0VsdUFnMFJmcXhqd1dERnd3NFZCRWt6Q2Jjd2pSdGRneEZFMWMvZ0JNQzlMSVIwOEFIZSJ9";

const DB = (() => {
  const STORAGE_KEY = "gym_tracker_data_v1";
  const GH_CONFIG_KEY = "gym_tracker_github_config_v1";
  let syncTimeout = null;
  let onStatusChangeCallback = null;

  function createInitialState() {
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      exercises: typeof DEFAULT_EXERCISES !== "undefined" ? [...DEFAULT_EXERCISES] : [],
      notes: {},
      logs: []
    };
  }

  async function requestPersistentStorage() {
    if (navigator.storage && navigator.storage.persist) {
      try {
        await navigator.storage.persist();
      } catch (e) {
        // Ignorieren falls nicht unterstuetzt
      }
    }
  }

  function bytesToBase64(bytes) {
    let binString = "";
    for (let i = 0; i < bytes.length; i++) {
      binString += String.fromCharCode(bytes[i]);
    }
    return btoa(binString);
  }

  function base64ToBytes(base64) {
    const clean = base64.replace(/\s/g, "");
    const binString = atob(clean);
    const bytes = new Uint8Array(binString.length);
    for (let i = 0; i < binString.length; i++) {
      bytes[i] = binString.charCodeAt(i);
    }
    return bytes;
  }

  function utf8ToBase64(str) {
    return bytesToBase64(new TextEncoder().encode(str));
  }

  function base64ToUtf8(base64) {
    return new TextDecoder().decode(base64ToBytes(base64));
  }

  // ==========================================================================
  // AES-GCM Verschluesselung fuer GitHub-Zugangsdaten mit 4-stelliger PIN
  // ==========================================================================
  async function deriveKeyFromPin(pin, saltBytes) {
    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      "raw",
      enc.encode(String(pin).trim()),
      { name: "PBKDF2" },
      false,
      ["deriveKey"]
    );
    return window.crypto.subtle.deriveKey(
      {
        name: "PBKDF2",
        salt: saltBytes,
        iterations: 100000,
        hash: "SHA-256"
      },
      keyMaterial,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  }

  async function encryptConfigWithPin(configObj, pin) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("Verschluesselung erfordert eine HTTPS-Verbindung (GitHub Pages).");
    }
    const cleanPin = String(pin || "").trim();
    if (cleanPin.length < 4) {
      throw new Error("Bitte eine mindestens 4-stellige PIN eingeben.");
    }

    const salt = window.crypto.getRandomValues(new Uint8Array(16));
    const iv = window.crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKeyFromPin(cleanPin, salt);

    const payloadBytes = new TextEncoder().encode(JSON.stringify({
      owner: (configObj.owner || "").trim(),
      repo: (configObj.repo || "").trim(),
      token: (configObj.token || "").trim(),
      path: (configObj.path || "gym-data.json").trim() || "gym-data.json"
    }));

    const cipherBuffer = await window.crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv },
      key,
      payloadBytes
    );

    const envelope = {
      v: 1,
      s: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(cipherBuffer))
    };

    return utf8ToBase64(JSON.stringify(envelope));
  }

  async function decryptConfigWithPin(encodedEnvelope, pin) {
    if (!window.crypto || !window.crypto.subtle) {
      throw new Error("Entschluesselung erfordert eine HTTPS-Verbindung.");
    }
    const cleanPin = String(pin || "").trim();
    if (!cleanPin) {
      throw new Error("Bitte PIN eingeben.");
    }

    try {
      const envelope = JSON.parse(base64ToUtf8(encodedEnvelope));
      const salt = base64ToBytes(envelope.s);
      const iv = base64ToBytes(envelope.iv);
      const cipherBytes = base64ToBytes(envelope.ct);

      const key = await deriveKeyFromPin(cleanPin, salt);
      const plainBuffer = await window.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv },
        key,
        cipherBytes
      );

      const decrypted = JSON.parse(new TextDecoder().decode(plainBuffer));
      if (!decrypted.owner || !decrypted.repo || !decrypted.token) {
        throw new Error("Unvollstaendige Konfigurationsdaten.");
      }
      return decrypted;
    } catch (err) {
      throw new Error("Falsche PIN – bitte erneut versuchen.");
    }
  }

  function hasEmbeddedConfig() {
    return typeof ENCRYPTED_GITHUB_CONFIG === "string" && ENCRYPTED_GITHUB_CONFIG.trim().length > 20;
  }

  function needsPinUnlock() {
    return hasEmbeddedConfig() && !isGitHubConfigured();
  }

  async function unlockWithPin(pin) {
    if (!hasEmbeddedConfig()) {
      return { ok: false, message: "In db.js ist noch kein verschluesselter Code hinterlegt." };
    }
    try {
      const cfg = await decryptConfigWithPin(ENCRYPTED_GITHUB_CONFIG.trim(), pin);
      saveGitHubConfig(cfg);
      notifyStatus("synced", "PIN akzeptiert – lade Daten...");
      const pullRes = await pullFromGitHub();
      if (pullRes.ok) {
        return { ok: true, message: pullRes.message };
      }
      // Falls Datei auf GitHub noch nicht existiert, lokalen Stand hochladen
      if (pullRes.notFound) {
        const pushRes = await pushToGitHub();
        return pushRes;
      }
      return { ok: true, message: "Entsperrt. " + pullRes.message };
    } catch (err) {
      return { ok: false, message: err.message };
    }
  }

  function lockGitHubSession() {
    localStorage.removeItem(GH_CONFIG_KEY);
    notifyStatus("local", "Gesperrt – PIN erforderlich");
  }

  // ==========================================================================
  // Lokaler Speicher & GitHub REST API
  // ==========================================================================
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

  function scheduleGitHubPush() {
    if (!isGitHubConfigured()) {
      notifyStatus("local", hasEmbeddedConfig() ? "Gesperrt (PIN eingeben)" : "Lokal gespeichert");
      return;
    }

    if (!navigator.onLine) {
      notifyStatus("offline", "Offline gespeichert");
      return;
    }

    notifyStatus("syncing", "Synchronisiere...");
    clearTimeout(syncTimeout);
    syncTimeout = setTimeout(() => {
      pushToGitHub();
    }, 1500);
  }

  async function pushToGitHub(retryCount = 0) {
    const cfg = getGitHubConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      return { ok: false, message: "GitHub-Zugangsdaten fehlen." };
    }

    if (!navigator.onLine) {
      notifyStatus("offline", "Offline gespeichert");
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
      let sha = null;
      const getRes = await fetch(apiUrl, { method: "GET", headers, cache: "no-store" });
      if (getRes.ok) {
        const existing = await getRes.json();
        sha = existing.sha;
      } else if (getRes.status !== 404) {
        const errData = await getRes.json().catch(() => ({}));
        throw new Error(errData.message || `GitHub Fehler (${getRes.status})`);
      }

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
        return pushToGitHub(retryCount + 1);
      }

      if (!putRes.ok) {
        const errData = await putRes.json().catch(() => ({}));
        throw new Error(errData.message || `Upload fehlgeschlagen (${putRes.status})`);
      }

      const timeStr = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      notifyStatus("synced", `Sync aktuell (${timeStr})`);
      return { ok: true, message: `Erfolgreich gespeichert (${timeStr} Uhr).` };
    } catch (err) {
      console.error("GitHub Push Fehler:", err);
      notifyStatus("error", `Sync-Fehler: ${err.message}`);
      return { ok: false, message: err.message };
    }
  }

  async function pullFromGitHub() {
    const cfg = getGitHubConfig();
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      return { ok: false, message: "Bitte zuerst Zugangsdaten entsperren oder eintragen." };
    }

    notifyStatus("syncing", "Lade von GitHub...");
    const apiUrl = `https://api.github.com/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodeURIComponent(cfg.path)}`;
    const headers = {
      "Authorization": `Bearer ${cfg.token}`,
      "Accept": "application/vnd.github+json"
    };

    try {
      const res = await fetch(apiUrl, { method: "GET", headers, cache: "no-store" });
      if (res.status === 404) {
        notifyStatus("local", "Noch keine Cloud-Datei vorhanden");
        return { ok: false, notFound: true, message: "Auf GitHub liegt noch keine Datei." };
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.message || `GitHub Fehler (${res.status})`);
      }

      const fileObj = await res.json();
      const decodedText = base64ToUtf8(fileObj.content);
      const remoteData = JSON.parse(decodedText);

      if (!Array.isArray(remoteData.exercises) || !Array.isArray(remoteData.logs)) {
        throw new Error("Die Datei auf GitHub hat ein ungueltiges Format.");
      }

      saveData(remoteData, false);
      const timeStr = new Date().toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      notifyStatus("synced", `Sync aktuell (${timeStr})`);
      return { ok: true, message: `Geladen: ${remoteData.logs.length} Saetze, ${remoteData.exercises.length} Uebungen.` };
    } catch (err) {
      console.error("GitHub Pull Fehler:", err);
      notifyStatus("error", `Lade-Fehler: ${err.message}`);
      return { ok: false, message: err.message };
    }
  }

  window.addEventListener("online", () => {
    if (isGitHubConfigured()) {
      pushToGitHub();
    }
  });

  window.addEventListener("offline", () => {
    if (isGitHubConfigured()) {
      notifyStatus("offline", "Offline-Modus");
    }
  });

  return {
    requestPersistentStorage,
    loadData,
    saveData,
    getGitHubConfig,
    saveGitHubConfig,
    isGitHubConfigured,
    hasEmbeddedConfig,
    needsPinUnlock,
    encryptConfigWithPin,
    unlockWithPin,
    lockGitHubSession,
    setStatusListener,
    pushToGitHub,
    pullFromGitHub,
    createInitialState
  };
})();
