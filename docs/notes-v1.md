# Notes v1 — Tout ce qu'il a fallu écrire soi-même

Point de départ de la séance 5 (passage à Socket.IO). Pour chaque élément : où il se
trouve, et s'il relève du **transport** (ce qu'une bibliothèque de communication devrait
fournir) ou de l'**application** (règles propres au Salon temps réel).

| # | Élément écrit à la main | Où | Transport ou application | Remarque |
|---|---|---|---|---|
| 1 | **Enveloppe** `{ v, type, ref, payload }` et sa sérialisation JSON | `protocol.js` `envelope()`, client `ChatRoom.vue` | **transport** | sert seulement à dire « quel événement, avec quelles données » |
| 2 | **Aiguillage par type** (`switch (type)`) côté serveur et côté client | `wsServer.js` `handleMessage`, `ChatRoom.vue` `handleMessage` | **transport** | une bibliothèque à événements nommés le remplacerait par `on('message.send', …)` |
| 3 | **Version du protocole** dans chaque message et fermeture 4001 | `protocol.js` | transport | pourrait être négociée une fois, à la connexion |
| 4 | **Analyse JSON et validation de l'enveloppe** (objet, `v`, `type`, `payload`) | `protocol.js` `parseEnvelope` | **transport** | |
| 5 | **Validation des charges utiles** (`name`, `text`, longueurs, normalisation) | `protocol.js` `validatePayload` | **application** | restera à notre charge, quelle que soit la bibliothèque |
| 6 | **Corrélation requête/réponse** par `ref` | `protocol.js`, `ChatRoom.vue` (`lastSent`) | **transport** | équivaut à un accusé de réception (« acknowledgement ») |
| 7 | **Codes d'erreur** applicatifs (`INVALID_PAYLOAD`, `NOT_IDENTIFIED`…) | `protocol.js` `ERROR` | **application** (les codes) / transport (le canal de retour) | |
| 8 | **Introduction de la connexion** (`hello` / `welcome`, délai 4002, `NOT_IDENTIFIED`, `ALREADY_IDENTIFIED`) | `wsServer.js` | mixte : passer des données à l'ouverture relève du **transport**, vérifier l'identité de l'**application** | une bibliothèque permettant d'envoyer des données au handshake supprimerait `hello` |
| 9 | **État par connexion** (`Map` ws → { nom, minuteurs }) et son nettoyage | `wsServer.js` | **transport** | |
| 10 | **Diffusion** à toutes les connexions identifiées | `wsServer.js` `broadcast` | **transport** (diffuser) / application (à qui) | avec des salons, il faudra diffuser à un sous-ensemble |
| 11 | **Heartbeat** ping/pong et coupure des connexions mortes | `wsServer.js` | **transport** | |
| 12 | **Codes de fermeture** (1003, 1009, 1011, 4001, 4002) et leur traduction dans l'interface | `wsServer.js`, `ChatRoom.vue` `CLOSE_REASONS` | **transport** | |
| 13 | **États de connexion** côté client (`idle`, `connecting`, `open`, `closing`, `closed`) | `useWebSocket.js` | **transport** | |
| 14 | **Détachement de l'ancien socket** à une reconnexion rapide (événements tardifs ignorés) | `useWebSocket.js` | **transport** | |
| 15 | **Libération** de la connexion à la destruction du composant | `useWebSocket.js` (`onScopeDispose`) | transport (intégration Vue) | |
| 16 | **Arrêt propre** du serveur (fermeture 1001 de chaque connexion, arrêt du minuteur) | `wsServer.js` `close()`, `index.js` | **transport** | |
| 17 | **Reconnexion** | *non écrite* (manuelle) | **transport** | manque principal de la v1 |
| 18 | **Reprise des messages manqués** | *non écrite* | application (quoi rejouer) + transport (quand) | |
| 19 | **Proxy de développement** avec `ws: true` | `client/vite.config.js` | infrastructure | |
| 20 | **Script de vérification** du protocole (client `ws` scripté) | `server/scripts/check-v1.js` | outillage | |

**Bilan** : sur environ 20 éléments, la grande majorité relève du **transport** (1 à 4, 6,
9 à 17). Seules la validation des données (5), la signification des erreurs (7) et les
règles d'identité (8) sont propres à l'application. C'est ce que Socket.IO devrait
prendre en charge en séance 6 : événements nommés, accusés, données au handshake,
heartbeat, reconnexion, salons.
