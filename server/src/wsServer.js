import { WebSocket, WebSocketServer } from 'ws';
import {
  CLOSE,
  ERROR,
  LIMITS,
  envelope,
  errorMessage,
  parseEnvelope,
  validatePayload,
} from './protocol.js';
import { createStore } from './store.js';

/**
 * Attache un serveur WebSocket (protocole v1) à un serveur HTTP existant.
 *
 * État par connexion (créé à l'ouverture, supprimé à la fermeture) :
 *   - name       : nom déclaré par `hello`, null tant que la connexion n'est pas identifiée ;
 *   - helloTimer : minuteur de fermeture si `hello` n'arrive pas à temps ;
 *   - isAlive    : heartbeat. Mis à false à chaque ping envoyé, remis à true à la réception
 *                  du pong. Encore false au ping suivant → connexion morte, coupée.
 * Oublier de le supprimer à la fermeture = fuite mémoire et diffusion vers des sockets fermés.
 */
export function attachWebSocket(
  httpServer,
  {
    path = '/ws',
    helloTimeoutMs = 10_000,
    heartbeatMs = 30_000,
    store = createStore(),
    log = console.log,
  } = {},
) {
  const wss = new WebSocketServer({
    server: httpServer,
    path,
    // Trame plus grande : `ws` ferme lui-même la connexion avec le code 1009.
    maxPayload: LIMITS.maxFrameBytes,
  });

  /** @type {Map<WebSocket, { id: number, name: string | null, helloTimer: NodeJS.Timeout | null, isAlive: boolean }>} */
  const connections = new Map();
  let nextConnectionId = 1;

  function send(ws, message) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  /** Diffuse à toutes les connexions IDENTIFIÉES (émetteur compris). */
  function broadcast(message) {
    const data = JSON.stringify(message);
    for (const [ws, state] of connections) {
      if (state.name !== null && ws.readyState === WebSocket.OPEN) ws.send(data);
    }
  }

  function identifiedCount() {
    let n = 0;
    for (const state of connections.values()) if (state.name !== null) n++;
    return n;
  }

  // Séquence d'un message entrant : binaire ? → enveloppe → état → charge utile → action.
  function handleMessage(ws, state, data, isBinary) {
    if (isBinary) {
      ws.close(CLOSE.UNSUPPORTED_DATA, 'Trames binaires non prises en charge');
      return;
    }

    const parsed = parseEnvelope(data.toString('utf8'));
    if (!parsed.ok) {
      const { code, message, ref } = parsed.error;
      send(ws, errorMessage(code, message, ref));
      if (parsed.close) ws.close(parsed.close, code);
      return;
    }

    const { type, ref, payload } = parsed;

    if (type === 'hello' && state.name !== null) {
      return send(ws, errorMessage(ERROR.ALREADY_IDENTIFIED, 'Connexion déjà identifiée.', ref));
    }
    if (type !== 'hello' && state.name === null) {
      return send(
        ws,
        errorMessage(ERROR.NOT_IDENTIFIED, 'Envoyez hello avant tout autre message.', ref),
      );
    }

    const result = validatePayload(type, payload);
    if (!result.ok) {
      return send(ws, errorMessage(result.error.code, result.error.message, ref));
    }

    // On n'utilise QUE la valeur validée et normalisée, jamais la charge utile d'origine.
    switch (type) {
      case 'hello': {
        state.name = result.value.name;
        clearTimeout(state.helloTimer);
        state.helloTimer = null;
        send(
          ws,
          envelope('welcome', {
            name: state.name,
            limits: { maxTextLength: LIMITS.maxTextLength, maxFrameBytes: LIMITS.maxFrameBytes },
          }),
        );
        log(`[ws] #${state.id} identifiée (${identifiedCount()} identifiée(s))`);
        break;
      }
      case 'message.send': {
        const message = store.add({ author: state.name, text: result.value.text });
        broadcast(envelope('message.created', message));
        break;
      }
    }
  }

  wss.on('connection', (ws) => {
    const state = { id: nextConnectionId++, name: null, helloTimer: null, isAlive: true };
    connections.set(ws, state);
    log(`[ws] #${state.id} ouverte (${connections.size} connexion(s))`);

    state.helloTimer = setTimeout(() => {
      ws.close(CLOSE.HELLO_TIMEOUT, 'hello attendu');
    }, helloTimeoutMs);

    // Pong de protocole : réponse automatique du navigateur (ou de `ws`) à notre ping.
    ws.on('pong', () => {
      state.isAlive = true;
    });

    ws.on('message', (data, isBinary) => {
      // Aucune exception ne doit remonter jusqu'à la boucle d'événements : elle arrêterait
      // le processus, donc la discussion pour TOUS les clients.
      try {
        handleMessage(ws, state, data, isBinary);
      } catch (err) {
        console.error(`[ws] #${state.id} erreur interne`, err);
        ws.close(CLOSE.INTERNAL_ERROR, 'Erreur interne');
      }
    });

    // Erreur de protocole (trame trop grande, trame mal formée…) : `ws` ferme ensuite la
    // connexion avec le code adapté (1009, 1002…). Sans écouteur, l'erreur serait levée.
    ws.on('error', (err) => {
      log(`[ws] #${state.id} erreur : ${err.message}`);
    });

    ws.on('close', (code) => {
      clearTimeout(state.helloTimer);
      connections.delete(ws);
      log(`[ws] #${state.id} fermée, code ${code} (${connections.size} connexion(s))`);
    });
  });

  // --- Heartbeat --------------------------------------------------------------------
  // Une connexion dont le pair a disparu sans fermeture (câble débranché, veille, processus
  // tué) peut rester ouverte indéfiniment côté serveur : TCP ne le signale pas. On envoie
  // un ping de protocole à chaque tour ; sans pong avant le tour suivant, on coupe.
  const heartbeat = setInterval(() => {
    for (const [ws, state] of connections) {
      if (!state.isAlive) {
        log(`[ws] #${state.id} sans réponse au ping, coupée`);
        ws.terminate(); // pas de poignée de fermeture : le pair ne répond plus
        continue;
      }
      state.isAlive = false;
      ws.ping();
    }
  }, heartbeatMs);

  // Sans cet arrêt, le minuteur garderait le processus en vie après la fermeture du serveur
  // et continuerait à parcourir des connexions déjà fermées.
  wss.on('close', () => clearInterval(heartbeat));

  return {
    wss,
    get size() {
      return connections.size;
    },
    /** Ferme toutes les connexions (code 1001) puis le serveur WebSocket. */
    close() {
      for (const ws of connections.keys()) ws.close(CLOSE.GOING_AWAY, 'Arrêt du serveur');
      return new Promise((resolve) => wss.close(() => resolve()));
    },
  };
}
