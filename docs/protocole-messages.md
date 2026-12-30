# Protocole des messages WebSocket — Salon temps réel

**Version du protocole : 1.** Ce document suffit, sans autre information, pour implémenter le
serveur et le client de la v1. Les mots **DOIT**, **NE DOIT PAS** et **PEUT** expriment des règles
obligatoires, interdites ou facultatives.

Périmètre de la v1 : une seule discussion, sans salons, sans présence, sans authentification.
La section 10 montre comment les fonctionnalités suivantes s'ajoutent sans rien casser.

---

## 1. Inventaire des échanges (v0 → v1)

| v0 (SSE + POST) | Sens | Déclencheur | Contenu | Devient en v1 |
|---|---|---|---|---|
| `POST /api/messages` | client → serveur | l'utilisateur envoie | `{ author, text }` | message `message.send` `{ text }` sur la connexion WebSocket |
| réponse `201` / `400` | serveur → client | chaque `POST` | message créé ou erreur | `error` en cas de refus. En cas de succès, l'émetteur reçoit le `message.created` diffusé, comme tous les autres |
| `GET /api/stream` | serveur → client | ouverture de page | flux | ouverture de la connexion WebSocket |
| événement SSE `message` | serveur → clients | chaque message accepté | `{ id, author, text, at }` | message `message.created` (même charge utile) |
| `Last-Event-ID` | client → serveur | reconnexion auto | dernier id | **supprimé en v1** (limite connue, voir §9) |
| *(rien)* | client → serveur | ouverture | — | **nouveau** : `hello` `{ name }`, l'identification une fois par connexion |
| *(rien)* | serveur → client | après `hello` | — | **nouveau** : `welcome`, qui confirme l'identification et donne les limites |

**`author` n'est plus envoyé avec chaque message.** Le client se déclare une seule fois par
connexion (`hello`), et le serveur conserve ce nom **dans l'état de la connexion**. Conséquences :

- le serveur garde un état par connexion (nom, identifié ou non) et DOIT le supprimer à la fermeture ;
- un client ne peut plus changer de nom d'un message à l'autre sur la même connexion ;
- l'identification est **liée à la connexion** : une connexion rétablie DOIT renvoyer `hello`.

Le nom reste **déclaratif** en v1 (aucune vérification). L'authentification arrive en séance 7.

---

## 2. Transport et connexion

| Élément | Valeur |
|---|---|
| URL | `ws://<hôte>/ws` (`wss://` derrière TLS). En développement : `ws://localhost:5173/ws`, relayé par Vite vers `ws://localhost:3000/ws` |
| Sous-protocole | aucun en v1 |
| Trames | **texte uniquement**, encodées en UTF-8, chacune contenant **un seul objet JSON** |
| Taille maximale d'une trame | **16 384 octets** (`maxPayload` de `ws`) |
| Maintien de connexion | trames de contrôle **ping/pong du protocole WebSocket** (pas de message JSON), voir §7 |

Séquence nominale :

```
client                                   serveur
  |------ handshake HTTP Upgrade -------->|
  |<----- 101 Switching Protocols --------|
  |------ hello { name } ---------------->|   (au plus 10 s après l'ouverture)
  |<----- welcome { name, limits } -------|
  |------ message.send { text } --------->|
  |<----- message.created { ... } --------|   (diffusé à TOUS les clients identifiés, émetteur compris)
```

---

## 3. Enveloppe commune

Tout message, dans les deux sens, a la forme suivante :

```json
{ "v": 1, "type": "message.send", "ref": "c-42", "payload": { "text": "bonjour" } }
```

| Champ | Type JSON | Obligatoire | Contraintes | Rôle |
|---|---|---|---|---|
| `v` | entier | oui | `1` en v1 | version du protocole |
| `type` | chaîne | oui | l'un des types du §4 | nature du message |
| `payload` | objet | oui | jamais `null` ni tableau ; `{}` si vide | charge utile propre au type |
| `ref` | chaîne | non | 1 à 64 caractères | identifiant de corrélation **choisi par le client**. Le serveur le renvoie dans l'`error` qui répond à ce message |

Choix et justification :

- **Un champ `type`** indique au récepteur comment interpréter `payload`.
- **La version est dans chaque message.** Chaque message s'interprète seul, et le serveur peut
  refuser précisément un message d'une version qu'il ne connaît pas. Cela coûte environ 6 octets par message.
- **La charge utile est dans un sous-objet `payload`.** On peut ajouter un champ commun
  (`ref`, plus tard un horodatage ou un identifiant de salon) sans risque de collision avec un
  champ métier.
- **`ref` est facultatif et ne sert qu'aux erreurs en v1.** Il prépare les accusés de réception
  (§10) sans en imposer en v1.

### Convention de nommage des types

Format `domaine.action`, en minuscules :

- **demande du client** : verbe à l'infinitif (`message.send`, plus tard `room.join`, `typing.start`) ;
- **fait diffusé par le serveur** : participe passé (`message.created`, plus tard `room.joined`, `presence.updated`) ;
- deux exceptions historiques de la poignée de main : `hello` (client) et `welcome` (serveur), plus `error` (serveur).

Un même `type` n'est **jamais** utilisé dans les deux sens.

---

## 4. Types de messages (v1)

| Type | Sens | Rôle | Charge utile |
|---|---|---|---|
| `hello` | client → serveur | s'identifier, une seule fois par connexion | `{ name }` |
| `welcome` | serveur → client (émetteur) | confirmer l'identification, communiquer les limites | `{ name, limits }` |
| `message.send` | client → serveur | publier un message | `{ text }` |
| `message.created` | serveur → **tous les clients identifiés** (émetteur compris) | un message a été accepté | `{ id, author, text, at }` |
| `error` | serveur → client (émetteur) | refus d'un message entrant | `{ code, message, ref? }` |

`message.created` est l'équivalent de l'événement SSE `message` de la v0. L'émetteur le
reçoit comme les autres : c'est sa confirmation que le message est accepté. Il NE DOIT PAS
ajouter le message localement avant de l'avoir reçu.

Champs que **le client n'a jamais le droit de fixer** : `id`, `at` et `author` dans un
message. S'ils sont présents dans un `message.send`, ils sont **ignorés** (règle des champs inconnus, §6).

---

## 5. Détail des charges utiles

### `hello` (client → serveur)

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `name` | chaîne | oui | après suppression des espaces en début et fin : 1 à 32 caractères, sans caractère de contrôle (U+0000 à U+001F, U+007F) |

### `welcome` (serveur → client)

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `name` | chaîne | oui | le nom retenu (normalisé : espaces retirés) |
| `limits.maxTextLength` | entier | oui | `2000` |
| `limits.maxFrameBytes` | entier | oui | `16384` |

### `message.send` (client → serveur)

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `text` | chaîne | oui | après suppression des espaces en début et fin : 1 à 2 000 caractères |

### `message.created` (serveur → clients)

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `id` | entier | oui | ≥ 1, **attribué par le serveur**, unique et **strictement croissant** dans la vie du processus serveur |
| `author` | chaîne | oui | le `name` de la connexion émettrice, établi par `hello` |
| `text` | chaîne | oui | texte normalisé (espaces de début et fin retirés), 1 à 2 000 caractères |
| `at` | chaîne | oui | horodatage **attribué par le serveur**, ISO 8601 en **UTC** avec millisecondes, ex. `2026-12-30T09:15:02.123Z` |

Tous les horodatages du protocole utilisent ce format (UTC, `Z`, millisecondes).

### `error` (serveur → client)

| Champ | Type | Obligatoire | Contraintes |
|---|---|---|---|
| `code` | chaîne | oui | l'un des codes du §8. **C'est ce champ que le programme utilise pour décider quoi faire** |
| `message` | chaîne | oui | explication lisible par un humain, en français. Ne DOIT PAS être analysée par le programme |
| `ref` | chaîne | non | présent si le message refusé portait un `ref` valide |

---

## 6. Règles de validation

### Ordre des vérifications côté serveur

Le serveur applique ces contrôles **dans cet ordre** et s'arrête au premier échec :

1. taille de la trame ≤ 16 384 octets (fait par `ws` avant toute lecture) ;
2. trame texte (pas binaire) ;
3. contenu JSON valide ;
4. valeur JSON est un objet (ni tableau, ni `null`, ni scalaire) ;
5. `v` présent, entier ;
6. `v` égal à `1` ;
7. `type` est une chaîne et un type client connu (`hello`, `message.send`) ;
8. `ref`, s'il est présent, est une chaîne de 1 à 64 caractères (sinon il est ignoré, sans erreur) ;
9. `payload` est un objet ;
10. état de la connexion compatible avec le type (identifiée ou non) ;
11. contraintes des champs de `payload` (§5).

### Messages avant l'identification

- Tant qu'aucun `hello` valide n'a été reçu, tout autre type connu reçoit `error` `NOT_IDENTIFIED`.
- Un second `hello` sur une connexion déjà identifiée reçoit `error` `ALREADY_IDENTIFIED`. Le nom n'est pas modifié.
- Une connexion non identifiée ne reçoit **aucun** `message.created`.
- Sans `hello` valide dans les **10 secondes** qui suivent l'ouverture, le serveur ferme avec le code `4002`.

### Champs et types inconnus

- **Champ inconnu** (dans l'enveloppe ou dans `payload`) : **ignoré** des deux côtés. Cela
  permet d'ajouter un champ facultatif sans changer de version.
- **Type inconnu reçu par le serveur** : `error` `UNKNOWN_TYPE`, la connexion reste ouverte.
- **Type inconnu reçu par le client** : **ignoré** (et journalisé en console). Un serveur plus
  récent peut ainsi ajouter des types sans casser les anciens clients.

### Cohérence des tailles

Le pire cas d'un `message.send` valide est un texte de 2 000 caractères qui s'écrivent tous
`\uXXXX` en JSON (6 octets chacun), soit 12 000 octets, plus environ 60 octets d'enveloppe.
**16 384 octets** couvrent ce cas avec une marge. Toute trame plus grande est forcément invalide.

---

## 7. Maintien de connexion (heartbeat)

- Le serveur envoie une trame de contrôle **ping** à chaque connexion toutes les **30 secondes**.
- Les navigateurs répondent automatiquement par un **pong** : rien à écrire côté client.
- Une connexion qui n'a pas répondu au ping précédent au moment du suivant est **coupée** (`terminate`, sans poignée de fermeture). Un client mort est donc détecté en 30 à 60 secondes.
- Ces trames ne sont **pas** des messages JSON et ne passent pas par l'enveloppe.

---

## 8. Erreurs et codes de fermeture

### Codes d'erreur (`error.code`)

| Code | Cas | Récupérable | Réponse du serveur |
|---|---|---|---|
| `INVALID_JSON` | le texte n'est pas du JSON | oui | `error` |
| `INVALID_ENVELOPE` | JSON qui n'est pas un objet, `v` absent ou non entier, `type` absent ou non chaîne, `payload` absent ou non objet | oui | `error` |
| `UNSUPPORTED_VERSION` | `v` entier mais différent de `1` | **non** | `error` puis fermeture **4001** |
| `UNKNOWN_TYPE` | `type` inconnu (ou réservé au serveur, ex. `welcome`) | oui | `error` |
| `NOT_IDENTIFIED` | `message.send` avant `hello` | oui | `error` |
| `ALREADY_IDENTIFIED` | second `hello` | oui | `error` |
| `INVALID_PAYLOAD` | champ manquant, de mauvais type, vide ou trop long, caractère interdit | oui | `error` |

Une erreur récupérable ne modifie **pas** l'état de la connexion et n'affecte **aucun** autre client.

### Codes de fermeture

| Code | Origine | Cas | Que fait le client |
|---|---|---|---|
| `1000` | client ou serveur | fermeture normale (composant détruit, déconnexion volontaire) | rien |
| `1001` | serveur | arrêt du serveur | afficher « serveur arrêté », proposer de se reconnecter |
| `1003` | serveur | **trame binaire** reçue | bug du client : afficher l'erreur, ne pas se reconnecter automatiquement |
| `1006` | (aucune trame) | coupure réseau, serveur tué, heartbeat sans réponse, handshake refusé | afficher « connexion perdue », proposer de se reconnecter |
| `1009` | serveur (`ws`) | **trame > 16 384 octets** | afficher « message trop volumineux » ; reconnexion possible |
| `1011` | serveur | erreur interne inattendue | afficher l'erreur, proposer de se reconnecter |
| `4001` | serveur | version du protocole non prise en charge | afficher « application à mettre à jour », **ne pas** se reconnecter |
| `4002` | serveur | pas de `hello` valide dans les 10 s | renvoyer `hello` à la prochaine connexion |

Les codes `4000` à `4999` sont réservés à l'application. On n'utilise que ceux du tableau.

---

## 9. Versionnage

**Stratégie retenue : un champ `v` dans chaque message.** On n'utilise ni sous-protocole
WebSocket ni version dans l'URL.

- **Pourquoi** : c'est le plus simple à implémenter et à tester, avec `wscat` comme avec un
  script. Chaque message reste interprétable seul, et la règle « ignorer les champs inconnus »
  rend la plupart des évolutions compatibles sans changer de version.
- **Client v1 face à un serveur v2** : le serveur v2 PEUT accepter encore `v: 1` (traduction
  interne). S'il ne le fait pas, il répond `UNSUPPORTED_VERSION` et ferme en `4001`. Le client
  sait alors qu'il doit être mis à jour.
- **Alternative écartée** : le sous-protocole (`Sec-WebSocket-Protocol: salon.v1`) négocierait
  la version **avant** l'ouverture, ce qui est plus propre pour refuser tôt. Mais un client
  qui ne le propose pas est refusé sans message explicite. On pourra l'ajouter plus tard.

| Modification de la spécification | Nouvelle version ? |
|---|---|
| ajouter un champ **facultatif** | non (les anciens récepteurs l'ignorent) |
| ajouter un **nouveau type** | non (les clients ignorent les types inconnus, le serveur répond `UNKNOWN_TYPE`) |
| rendre obligatoire un champ facultatif | **oui** |
| supprimer ou renommer un champ ou un type | **oui** |
| changer le **type JSON** ou le **sens** d'un champ (ex. `at` en millisecondes) | **oui** |
| resserrer une contrainte (ex. `text` limité à 500) | **oui** |

### Limites connues de la v1

- **Pas de reprise des messages manqués** : le mécanisme `Last-Event-ID` de SSE disparaît
  avec WebSocket. Un client déconnecté perd les messages diffusés pendant la coupure. Le
  serveur ne rejoue pas d'historique (prévu en séance 8, §10).
- **Pas d'historique à l'arrivée** : un nouveau client ne voit que les messages postérieurs à son `welcome`.
- **Pas de reconnexion automatique** : c'est à l'utilisateur de se reconnecter.
- **Nom déclaratif** : n'importe qui peut prendre n'importe quel nom, même déjà utilisé.
- **Identifiants valables pour un seul processus** : après un redémarrage, `id` repart à 1.

---

## 10. Évolutions prévues (sans casser la v1)

Ces types sont **réservés** et ne sont pas implémentés en v1. Ils montrent que l'enveloppe
les accepte sans modifier les types existants.

| Type | Sens | Charge utile | Besoin |
|---|---|---|---|
| `typing.start` | client → serveur | `{}` (plus tard `{ room }`) — au plus un toutes les 2 s | saisie en cours |
| `typing.updated` | serveur → autres clients | `{ users: [string] }` | saisie en cours |
| `resume` | client → serveur | `{ lastId: integer }` — dernier `id` reçu | reprise après coupure |
| `message.ack` | serveur → émetteur | `{ ref, id }` — corrélé par `ref` | accusé de réception explicite |
| `room.join` / `room.joined` | client → serveur / serveur → client | `{ room }` / `{ room, history, members }` | salons |

**Reprise après coupure** : à la reconnexion, après `welcome`, le client envoie `resume`
avec le plus grand `id` reçu. Le serveur répond par les `message.created` d'id supérieur,
dans l'ordre, puis reprend le direct. Si le serveur n'a plus ces messages, ou si `lastId`
dépasse son compteur (il a redémarré), il le signale (type réservé `history.reset`). Il faudra
alors un identifiant d'époque du serveur dans `welcome`.

**JSON ou binaire ?** Le JSON texte convient à tous les messages du projet : ils sont petits,
peu fréquents et lisibles dans les outils du navigateur. Un format binaire (MessagePack,
Protobuf) ne se justifierait que pour des **pièces jointes** (hors périmètre) ou un volume
très élevé de petits messages, où le gain de taille et d'analyse compterait.

---

## 11. Exemples

Les flèches indiquent le sens : `→` client vers serveur, `←` serveur vers client.

### Un exemple par type

```jsonc
// → hello
{ "v": 1, "type": "hello", "payload": { "name": "alice" } }

// ← welcome
{ "v": 1, "type": "welcome", "payload": { "name": "alice", "limits": { "maxTextLength": 2000, "maxFrameBytes": 16384 } } }

// → message.send
{ "v": 1, "type": "message.send", "ref": "c-1", "payload": { "text": "bonjour à tous" } }

// ← message.created (à tous les clients identifiés)
{ "v": 1, "type": "message.created", "payload": { "id": 1, "author": "alice", "text": "bonjour à tous", "at": "2026-12-30T09:15:02.123Z" } }

// ← error
{ "v": 1, "type": "error", "payload": { "code": "INVALID_PAYLOAD", "message": "Le champ text doit contenir 1 à 2000 caractères.", "ref": "c-2" } }
```

### Cas d'erreur

| # | Envoyé par le client | Réponse du serveur | Connexion |
|---|---|---|---|
| 1 | `bonjour` (pas du JSON) | `{"v":1,"type":"error","payload":{"code":"INVALID_JSON","message":"Le message n'est pas du JSON valide."}}` | reste ouverte |
| 2 | `[1,2,3]` | `{"v":1,"type":"error","payload":{"code":"INVALID_ENVELOPE","message":"Le message doit être un objet JSON."}}` | reste ouverte |
| 3 | `{"v":1,"type":"message.delete","payload":{}}` | `{"v":1,"type":"error","payload":{"code":"UNKNOWN_TYPE","message":"Type de message inconnu : message.delete."}}` | reste ouverte |
| 4 | `{"v":1,"type":"message.send","payload":{"text":"salut"}}` avant `hello` | `{"v":1,"type":"error","payload":{"code":"NOT_IDENTIFIED","message":"Envoyez hello avant tout autre message."}}` | reste ouverte |
| 5 | `{"v":1,"type":"message.send","ref":"c-2","payload":{"text":"   "}}` | `{"v":1,"type":"error","payload":{"code":"INVALID_PAYLOAD","message":"Le champ text doit contenir 1 à 2000 caractères.","ref":"c-2"}}` | reste ouverte |
| 6 | `{"v":1,"type":"message.send","payload":{"text":42}}` | `error` `INVALID_PAYLOAD` | reste ouverte |
| 7 | `{"v":2,"type":"hello","payload":{"name":"bob"}}` | `{"v":1,"type":"error","payload":{"code":"UNSUPPORTED_VERSION","message":"Version du protocole non prise en charge : 2 (attendue : 1)."}}` | **fermée, code 4001** |
| 8 | trame binaire | aucune réponse JSON | **fermée, code 1003** |
| 9 | trame texte de 20 000 octets | aucune réponse JSON | **fermée, code 1009** |
| 10 | `{"v":1,"type":"hello","payload":{"name":"alice"}}` deux fois | 2ᵉ : `error` `ALREADY_IDENTIFIED` | reste ouverte |

### Traduction d'un échange de la v0

| v0 | v1 |
|---|---|
| `POST /api/messages` `{"author":"alice","text":"bonjour"}` | après `hello` `{"name":"alice"}` : `{"v":1,"type":"message.send","payload":{"text":"bonjour"}}` |
| SSE `event: message` / `data: {"id":1,"author":"alice","text":"bonjour","at":"…"}` | `{"v":1,"type":"message.created","payload":{"id":1,"author":"alice","text":"bonjour","at":"…"}}` |
| réponse `400` `{"error":"…"}` | `{"v":1,"type":"error","payload":{"code":"INVALID_PAYLOAD","message":"…"}}` |

---

## 12. Écarts et précisions constatés à l'implémentation (séance 4)

La v1 est conforme à cette spécification : `npm run check` (dans `server/`) rejoue chaque
exemple et chaque cas d'erreur du §11 sur le serveur seul, soit 18 vérifications. La
relecture « côté implémentation » a levé les ambiguïtés suivantes, qui font désormais
partie de la spécification :

| # | Ambiguïté ou écart | Règle retenue |
|---|---|---|
| 1 | « caractères » pour les longueurs de `name` et `text` | longueur **en unités UTF-16** (`String.length` en JavaScript, comme l'attribut HTML `maxlength`). Un émoji en compte 2. Le contrôle se fait **après** suppression des espaces de début et de fin |
| 2 | `ref` renvoyé avec quelles erreurs ? | dès que la trame est un objet JSON, son `ref` valide est renvoyé avec **toute** erreur (`INVALID_ENVELOPE`, `UNKNOWN_TYPE`, `UNSUPPORTED_VERSION` compris), pas seulement avec `INVALID_PAYLOAD` |
| 3 | `ref` invalide (nombre, chaîne vide, > 64 caractères) | ignoré, sans erreur : le message est traité comme s'il n'en avait pas |
| 4 | ordre entre l'état de la connexion et la charge utile | l'état passe **avant** la charge utile : un `message.send` invalide envoyé avant `hello` reçoit `NOT_IDENTIFIED`, pas `INVALID_PAYLOAD` |
| 5 | `UNKNOWN_TYPE` pour un type serveur envoyé par le client (`welcome`, `error`, `message.created`) | confirmé : un type n'est accepté que dans son sens |
| 6 | exception inattendue dans le traitement d'un message | fermeture **1011** de cette seule connexion. Le processus et les autres clients ne sont pas affectés |
| 7 | trame > 16 384 octets | le serveur ne voit jamais la trame : `ws` ferme en **1009** avant toute analyse. Aucun `error` JSON n'est envoyé |
| 8 | délai du heartbeat | 30 s par défaut, réglable par la variable d'environnement `HEARTBEAT_MS`. Une connexion coupée par le heartbeat est vue en **1006** côté serveur (`terminate`, sans poignée de fermeture) |
| 9 | raisons de fermeture (`reason`) | textes indicatifs (`hello attendu`, `UNSUPPORTED_VERSION`, `Arrêt du serveur`…), à **ne pas** analyser : seul le code compte |
| 10 | fermeture volontaire du client | le client ferme en **1000** (déconnexion ou destruction du composant). Le serveur le journalise |
| 11 | refus d'un envoi côté interface | le client associe l'`error` à son envoi par `ref` et **rend le texte** dans le champ de saisie |

### Limite connue confirmée

L'historique et la reprise de la v0 (`Last-Event-ID`) **ont disparu** : le serveur v1 ne
conserve plus les messages. Un client qui se reconnecte (manuellement) ne voit que les
messages postérieurs à son nouveau `welcome`. Le compteur `id` repart toujours à 1 au
redémarrage du serveur.
