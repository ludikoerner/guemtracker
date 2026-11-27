# GymLog Pro – Deine eigene Fitness-PWA

## Logischer Datei-Aufbau (für einfache Updates auf GitHub)
- `index.html` – Aufbau der App (Tabs, Eingabefelder, Fenster)
- `style.css` – Dunkles Gym-Design & große Buttons für Einhand-Bedienung
- `exercises.js` – Basis-Übungskatalog beim allerersten Start
- `db.js` – Offline-Speicher + automatische Synchronisation mit deinem privaten GitHub-Speicher
- `app.js` – Trainingslogik (Höchstgewicht-Empfehlung, Pausentimer, Diagramme, `+` neue Übung & Löschen)
- `manifest.json` & `icon-*.png` – Macht die Website auf Android zur installierbaren App
- `sw.js` – Sorgt dafür, dass die App auch ohne Empfang im Fitnessstudio funktioniert
