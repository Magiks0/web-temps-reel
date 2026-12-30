# Salon temps réel — projet fil rouge

Application web de discussion et de travail collaboratif en temps réel : des utilisateurs
authentifiés se retrouvent dans des salons, s'y écrivent, voient qui est présent et qui est
en train d'écrire, et rédigent ensemble une note partagée, sans recharger la page.

- Serveur : Node.js (Express)
- Client : Vue.js avec Vite
- Déploiement : Docker et Docker Compose

## Organisation du dépôt

Une branche par séance du fil rouge, chacune construite sur la précédente :

| Séance | Branche | Version | Contenu |
|---|---|---|---|
| 1 | `seance-01-choix-technologiques` | — | Cahier des charges, tableau de choix technologiques |
| 2 | `seance-02-v0-sse` | v0 | POST + SSE, diffusion à tous les clients, reprise `Last-Event-ID` |
| 3 | `seance-03-protocole-websocket` | — | Spécification `docs/protocole-messages.md` |
| 4 | `seance-04-v1-websocket` | v1 | Passage à WebSocket (`ws`), composable `useWebSocket`, heartbeat |
| 5 | `seance-05-evenements-socketio` | — | Schéma `docs/evenements-socketio.md` |
| 6 | `seance-06-v2-socketio` | v2 | Socket.IO, salons, accusés, présence, saisie, accessibilité |
| 7 | `seance-07-v2.5-securite` | v2.5 | Menaces, authentification JWT, contrôle d'origine |
| 8 | `seance-08-v3-fiabilite` | v3 | Autorisation, validation, débit, reprise, idempotence, note partagée |

La documentation de conception se trouve dans `docs/`.

## Démarrage (développement)

Prérequis : Node.js 20 ou plus récent.

```bash
# Serveur (port 3000)
cd server
npm install
npm run dev      # relance automatique (node --watch) ; `npm start` sans relance

# Client (port 5173), dans un second terminal
cd client
npm install
npm run dev
```

Ouvrir http://localhost:5173. Le serveur de développement Vite relaie `/api` vers le port 3000.

## API (v0)

| Méthode | Route | Rôle |
|---|---|---|
| `POST` | `/api/messages` | Corps `{ "author": "...", "text": "..." }`. Réponse `201` avec `{ id, author, text, at }`, ou `400` |
| `GET` | `/api/stream` | Flux SSE, un événement `message` par message. Reprise par l'en-tête `Last-Event-ID`, ou `?since=<id>` |

Vérification rapide avec `curl` :

```bash
curl -N http://localhost:3000/api/stream                        # flux, reste ouvert
curl -X POST http://localhost:3000/api/messages \
  -H 'Content-Type: application/json' -d '{"author":"alice","text":"bonjour"}'
curl -N -H 'Last-Event-ID: 1' http://localhost:3000/api/stream  # rejoue les id > 1
```
