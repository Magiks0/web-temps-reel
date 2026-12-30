# Choix technologiques — Salon temps réel

Document produit en séance 1, complété à chaque version. Il sert de base au README final.

Technologies comparées : **polling** (requêtes périodiques), **long polling** (requête
tenue ouverte jusqu'à un événement), **SSE** (flux HTTP serveur → client), **WebSocket**
(canal bidirectionnel persistant).

Critères du cours : sens des échanges, fréquence, latence, tolérance à la perte, coût
(connexions, requêtes, complexité côté serveur et côté infrastructure).

---

## Étape 1 — Caractérisation des besoins

| Besoin | Sens des échanges | Fréquence | Latence tolérée | Perte tolérée | Données |
|---|---|---|---|---|---|
| **1. Messages et accusés** | Bidirectionnel : le client émet un message, le serveur répond par un accusé (à l'émetteur) et diffuse à tous les membres du salon | Modérée et irrégulière : de 0 à quelques messages par minute et par utilisateur, par rafales | Faible : < 500 ms pour paraître instantané | **Aucune** : un message perdu ou dupliqué est une faute visible ; l'accusé doit dire « accepté » ou « refusé » | Texte (JSON), 1 à 2 000 caractères |
| **2a. Présence** | Serveur → clients surtout ; le client ne fait que se connecter, rejoindre ou partir | Faible : un événement à chaque arrivée ou départ | Moyenne : 1 à 2 s acceptables | Faible : une liste fausse reste affichée tant qu'on ne la corrige pas, mais **l'état complet suivant corrige tout** | Texte (JSON), liste de noms |
| **2b. Saisie en cours** | Client → serveur → autres clients du salon | **Élevée** : potentiellement à chaque frappe, à limiter à un signal toutes les 2 s environ | Moyenne : 1 à 2 s | **Totale** : un signal perdu est remplacé par le suivant ou expire tout seul | Texte (JSON), quelques octets |
| **3. Note partagée** | Bidirectionnel, **plusieurs émetteurs concurrents** sur le même objet | Modérée : rafales pendant l'édition, à temporiser (une modification toutes les ~500 ms à 1 s) | Moyenne : < 1 s | **Aucune perte silencieuse** : une modification arrivant dans le désordre doit être détectée (numéro de version), pas appliquée en écrasant | Texte (JSON) : texte de la note + numéro de version |
| **5. Reprise après coupure** | Client → serveur (« voici le dernier numéro reçu par salon »), puis serveur → client (messages manqués) | Rare : une fois par reconnexion | Faible à la reconnexion (1 à 2 s), mais pas critique | **Aucune**, dans la limite de l'historique conservé ; au-delà, rechargement complet et information de l'utilisateur | Texte (JSON) : identifiants numériques croissants + messages |

### Réponses aux pistes d'orientation

- **Présence et saisie** n'ont ni la même fréquence ni la même tolérance à la perte. La
  présence change rarement et doit être exacte : on peut renvoyer la liste complète à chaque
  changement. La saisie est très fréquente et peut se perdre sans gravité : le client doit
  limiter ses émissions, et l'indicateur doit disparaître seul au bout d'un délai.
- **Note partagée** : tous les membres du salon émettent, parfois en même temps. Si la
  modification de B arrive chez A après une autre plus récente, A ne doit pas l'appliquer
  à l'aveugle. Chaque état porte donc un **numéro de version**, et une modification fondée
  sur une version périmée est refusée par le serveur, seul arbitre.
- **Reprise** : le serveur doit conserver un **historique borné par salon**, avec des
  **identifiants croissants** qu'il attribue lui-même. Le client retient le plus grand
  identifiant reçu par salon. Le serveur doit aussi pouvoir dire « je n'ai plus ces
  messages » : il garde l'identifiant du plus ancien message conservé, ou un identifiant
  d'instance pour repérer qu'il a redémarré.

---

## Étape 2 — Choix d'une technologie par besoin

| Besoin | Technologie retenue | Justification (2 phrases max) | Principale limite |
|---|---|---|---|
| **1. Messages et accusés** | **WebSocket** | Le besoin est bidirectionnel, et l'accusé doit répondre à un envoi précis : sur un même canal, on relie la réponse à la demande par un identifiant, sans le coût d'une requête HTTP par message. La latence est minimale, car la connexion est déjà ouverte. | Il n'y a pas d'accusé ni de reprise native : il faut les concevoir dans le protocole applicatif. Une connexion tenue ouverte complique aussi la répartition de charge (séance 9). |
| **2a. Présence** | **WebSocket** (même connexion) | La présence se déduit de l'état de la connexion elle-même : ouverture, fermeture, ou absence de réponse au heartbeat. Le serveur détecte donc un départ brutal sans que le client ait à prévenir. | Un départ brutal n'est détecté qu'au délai du heartbeat près (quelques secondes). |
| **2b. Saisie en cours** | **WebSocket** (même connexion) | Le signal est fréquent et part du client : en polling ou en SSE+POST, chaque signal coûterait une requête HTTP complète, en-têtes compris. Sur WebSocket, une trame coûte quelques octets, et la perte n'a pas d'importance. | Il faut limiter les émissions côté client et faire expirer l'indicateur côté serveur, faute de quoi le trafic augmente avec chaque frappe. |
| **3. Note partagée** | **WebSocket** (même connexion) | Plusieurs émetteurs agissent sur un même état et doivent recevoir vite les modifications des autres pour limiter les conflits. La réponse « refusée, voici la version courante » passe par l'accusé de la demande. | Le contrôle par version détecte les conflits sans les fusionner : l'utilisateur doit arbitrer. Il n'y a pas d'édition simultanée fine (CRDT hors périmètre). |
| **5. Reprise après coupure** | **WebSocket**, avec un message de reprise applicatif | À la reconnexion, le client envoie le dernier identifiant reçu par salon sur la même connexion que le reste, et le serveur renvoie les messages manqués avant le direct. On garde une seule technologie et un seul format. | Contrairement à SSE (`Last-Event-ID` natif), la reconnexion et la reprise sont entièrement à écrire, et l'historique est borné. |

### Vérifications

- **Le client peut-il émettre ?** Oui : WebSocket est bidirectionnel, donc pas besoin d'un
  second canal. Avec SSE, il faudrait un `POST` HTTP pour chaque émission, ce que fera la
  v0 de la séance 2.
- **Une seule technologie pour tous les besoins** : c'est justifié besoin par besoin. Les
  besoins 1, 2b et 3 partent tous du client, ce qui exclut SSE seul. La fréquence de 2b
  rend le polling coûteux. La présence (2a) découle directement de l'état d'une connexion
  persistante. Une seule technologie veut dire une seule connexion par onglet, une seule
  authentification et un seul code de reconnexion.
- **Critères mesurables** : les choix reposent sur le sens (bidirectionnel ou non), la
  fréquence (saisie) et la tolérance à la perte (messages et note), pas sur une préférence.
  La séance 2 mesurera le coût réel (nombre de requêtes, latence) de la solution SSE+POST,
  pour comparer.

### Alternative envisagée

**SSE + POST** répondrait correctement aux besoins 1, 2a et 5 : la reprise via
`Last-Event-ID` est native, et un flux HTTP passe sans difficulté par les proxys. Mais il
coûterait une requête HTTP par frappe signalée (2b) et par modification de note (3), et
deux canaux au lieu d'un. Il reste un bon choix si le volume d'émissions client est faible.

---

## Étape 3 — Questions posées par ce choix aux besoins suivants

| Besoin futur | Question soulevée par le choix de WebSocket |
|---|---|
| **4. Authentification** | Le navigateur ne permet pas d'ajouter un en-tête `Authorization` au handshake WebSocket. Où transmettre le jeton (premier message, sous-protocole, cookie, URL) sans le faire apparaître dans les journaux ? Et comment vérifier l'**origine**, puisque WebSocket n'est pas soumis à la politique CORS ? |
| **6. Plusieurs instances** | Une connexion est attachée à une seule instance. Comment un message reçu par l'instance A atteint-il les clients connectés à l'instance B ? Le répartiteur doit-il garder un client sur la même instance (affinité) ? Que devient un client dont l'instance s'arrête ? |
| **7. Tests et charge** | Comment tester automatiquement que deux clients reçoivent bien un message ? Il faut des clients WebSocket scriptés (Node.js) et des attentes asynchrones avec délai maximal. Combien de connexions simultanées une instance supporte-t-elle (mémoire, descripteurs de fichiers) ? |

---

## Étape 4 — Confrontation avec un autre groupe

> À compléter après la mise en commun.

- Besoins sur lesquels nos choix diffèrent :
- Argument de l'autre groupe qui nous a fait (ou non) changer d'avis :

---

## Pour aller plus loin — Le besoin le moins bien servi

Le besoin le moins bien servi par WebSocket est la **reprise après coupure (5)** :
SSE la fournit nativement (`Last-Event-ID`, reconnexion automatique du navigateur),
alors qu'avec WebSocket il faut tout écrire (détection de coupure, reconnexion avec
délai croissant, message de reprise, déduplication).

Ce qui nous ferait changer d'avis :

- **Volume d'émissions client très faible** (pas d'indicateur de saisie, pas de note) :
  SSE + POST deviendrait plus simple, avec la reprise incluse.
- **Infrastructure hostile aux connexions persistantes** (proxy d'entreprise qui coupe ou
  bloque l'`Upgrade`) : un repli en long polling serait nécessaire. C'est ce qu'apporte
  Socket.IO, qui sera évalué en séance 5.
- **Très grand nombre d'utilisateurs passifs** (lecteurs qui n'écrivent jamais) : SSE, qui
  passe par HTTP/2 et ses connexions multiplexées, coûterait moins cher côté
  infrastructure pour ces clients.

---

## Séance 2 — Observations sur la v0 (POST + SSE)

La v0 réalise l'alternative « SSE + POST » : l'émission passe par `POST /api/messages`, la
réception par le flux `GET /api/stream`. Elle sert de point de comparaison avant WebSocket.

### Ce qui a été mesuré ou constaté

| Aspect | Observation |
|---|---|
| **Latence** | Imperceptible en local : le message apparaît dans tous les onglets dans le même instant que la réponse `201` du `POST`. La diffusion est synchrone, dans le gestionnaire du `POST`. |
| **Nombre de requêtes** | Une connexion HTTP longue par onglet pour la réception, plus **une requête HTTP complète par message envoyé** (en-têtes compris, plusieurs centaines d'octets pour quelques mots). Pour l'indicateur de saisie ou la note partagée, ce coût par émission se multiplierait. |
| **Trafic au repos** | Un commentaire `: ping` toutes les 15 s, pour qu'un proxy ne coupe pas le flux silencieux. |
| **Coupure (serveur arrêté)** | Le navigateur passe l'`EventSource` en `CONNECTING` et retente seul toutes les 2 s (`retry: 2000`). L'interface affiche « reconnexion en cours ». À la reconnexion, il envoie `Last-Event-ID` et reçoit les messages manqués. **Aucun code de reconnexion n'a été écrit côté client.** |
| **Envoi pendant une coupure** | Le `POST` échoue (`fetch` lève une `TypeError`). L'interface affiche « Serveur injoignable » et le texte est conservé. |
| **Limite de connexions** | En HTTP/1.1, le navigateur limite à 6 les connexions par domaine. Chaque onglet ouvert garde une connexion SSE occupée en permanence, donc au 7ᵉ onglet le flux (ou même le `POST`) reste en attente. HTTP/2, qui multiplexe les flux sur une connexion, lève cette limite. |

### Redémarrage du serveur : analyse (utile en séance 9)

Constaté avec `curl` : après un redémarrage, le serveur repart d'un historique vide et
**d'un compteur à 1**.

1. Le client reconnecté envoie `Last-Event-ID: 5`, par exemple. Le nouveau serveur n'a aucun
   message d'id > 5 et ne rejoue rien. Les messages de l'ancien processus sont perdus, sans
   que le client le sache.
2. Le message suivant reçoit l'id `1`, déjà vu par le client. Un client qui filtrerait les
   messages par « id ≤ dernier id reçu » les ignorerait tous jusqu'à l'id 6. C'est pour cela
   que le client v0 ne filtre pas, et qu'il utilise une clé d'affichage locale.
3. Le navigateur conserve ensuite comme `Last-Event-ID` des identifiants de la nouvelle
   série. La reprise refonctionne, mais le trou n'est jamais signalé.

**Conclusion** : un identifiant n'a de sens que pour un même état du serveur. Il faudra un
**état partagé et durable** pour le compteur et l'historique (Redis, séance 9), ou au
minimum un **identifiant d'époque** (instance ou démarrage), pour que le client détecte
qu'il doit recharger l'historique.

### Réponses aux questions de la séance

- **Relance automatique** : `node --watch` (script `npm run dev`) redémarre le processus à
  chaque modification. Chaque relance **efface les messages en mémoire et remet le compteur
  à 1**, avec les effets décrits ci-dessus.
- **Deux origines (5173 / 3000)** : soit on autorise l'origine du client côté serveur
  (en-têtes CORS), soit on fait passer les requêtes par un **proxy** pour qu'elles semblent
  venir de la même origine. On a retenu le proxy, configuré côté Vite dans
  `server.proxy` de `client/vite.config.js`.
- **Qui attribue `id` et `at`** : le serveur. Il est seul à pouvoir garantir des id uniques
  et croissants, nécessaires à la reprise, et une horloge commune.
- **Statut du `POST`** : `201 Created` avec le message créé dans le corps (et un en-tête
  `Location`). `400` si `author` ou `text` manque, est vide ou si le JSON est invalide.
- **En-têtes SSE** : `Content-Type: text/event-stream` est indispensable. Avec un autre type,
  `EventSource` déclenche `error` et passe en `CLOSED` sans jamais retenter. On ajoute aussi
  `Cache-Control: no-cache` et `Connection: keep-alive`.
- **Liste des clients** : un `Set` de réponses HTTP. Un client y est ajouté à l'ouverture
  du flux et retiré sur l'événement `close` de la réponse (onglet fermé, `Ctrl+C` sur `curl`).
- **Format d'un événement** : lignes `id:`, `event:`, `data:` (JSON sur une ligne). **Une
  ligne vide termine l'événement.**
- **Écouteur côté client** : `addEventListener('message', …)` avec le nom de l'événement.
  `onmessage` ne reçoit que les événements sans nom ou nommés `message`, et ne verrait aucun
  autre type.
- **L'expéditeur reçoit-il son message ?** Oui, par le flux SSE, comme les autres. L'ajouter
  aussi localement à l'envoi le ferait apparaître deux fois.
- **Indicateur de connexion** : il repose sur les événements `open` et `error` de
  l'`EventSource`, et sur `readyState` pour distinguer « reconnexion » de « fermé ».
- **Reprise** : l'en-tête `Last-Event-ID` est envoyé par le navigateur **uniquement lors
  d'une reconnexion automatique** de la même instance d'`EventSource`, jamais à la première
  ouverture ni après un rechargement de la page. Le serveur **rejoue puis ajoute** le client
  à la liste de diffusion, de façon synchrone. Dans l'ordre inverse, avec un rejeu
  asynchrone, un nouveau message pourrait arriver avant les anciens, ou en double.
- **Historique à l'ouverture** : le client ouvre `/api/stream?since=0`. Le serveur rejoue
  l'historique **dans le même flux** que le direct, ce qui évite le trou ou le doublon qu'on
  aurait avec un `GET /api/messages` suivi de l'ouverture du flux. `Last-Event-ID`, quand il
  est présent, est prioritaire sur `since`.

---

## Séance 4 — Ce que WebSocket a apporté et fait perdre (v1)

### Apports, par rapport aux mesures de la v0

| Aspect | v0 (SSE + POST) | v1 (WebSocket) |
|---|---|---|
| Connexions par onglet | 1 flux SSE + 1 requête HTTP par envoi | **1 seule connexion**, dans les deux sens |
| Coût d'un envoi | requête HTTP complète (en-têtes, plusieurs centaines d'octets) | une trame : environ 60 octets d'enveloppe + le texte |
| Identité | `author` répété dans chaque `POST` | déclarée **une fois** par connexion (`hello`), conservée par le serveur |
| Erreurs | statut HTTP + corps libre | `error` avec un **code** que le programme exploite, et `ref` pour relier l'erreur à l'envoi |
| Connexions mortes | invisibles côté serveur jusqu'à l'échec d'une écriture | **détectées** par le heartbeat ping/pong (30 à 60 s) |
| Limite de 6 connexions par domaine | atteinte au 7ᵉ onglet en HTTP/1.1 | ne s'applique pas aux WebSocket |
| Prêt pour la saisie en cours, la note… | chaque signal = une requête HTTP | une trame de plus sur la même connexion |

### Pertes

- **Reconnexion automatique** : `EventSource` retentait seul. Avec WebSocket, une connexion
  fermée le reste. La v1 demande à l'utilisateur de cliquer sur « Se reconnecter ».
- **Reprise des messages manqués** : `Last-Event-ID` était natif. Il faut maintenant un
  message `resume` et un historique côté serveur (séance 8).
- **Simplicité** : il a fallu écrire l'enveloppe, la validation, l'aiguillage par type,
  l'identification, les codes d'erreur et de fermeture, le heartbeat. Tout cela était
  inutile ou fourni par HTTP en v0 (voir `docs/notes-v1.md`).
- **Outillage** : `curl` ne suffit plus pour tester, il faut `wscat` ou un script.
- **Proxys et répartiteurs** : la connexion passe par un `Upgrade` HTTP que chaque proxy
  doit relayer (option `ws: true` de Vite, configuration future du répartiteur).
