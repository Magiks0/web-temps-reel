// Gestion des clients connectés au flux Server-Sent Events.

const HEARTBEAT_MS = 15_000;

/** Formate un événement SSE. Une ligne vide termine l'événement. */
export function formatEvent({ id, event, data }) {
  let out = '';
  if (id !== undefined) out += `id: ${id}\n`;
  if (event) out += `event: ${event}\n`;
  // JSON.stringify ne produit jamais de saut de ligne brut : les données tiennent sur une ligne.
  out += `data: ${JSON.stringify(data)}\n\n`;
  return out;
}

export function createBroadcaster() {
  /** @type {Set<import('node:http').ServerResponse>} */
  const clients = new Set();

  // Commentaire SSE périodique (ligne commençant par « : ») : ignoré par EventSource,
  // il empêche un proxy de couper un flux resté silencieux.
  const heartbeat = setInterval(() => {
    for (const res of clients) safeWrite(res, ': ping\n\n');
  }, HEARTBEAT_MS);
  heartbeat.unref();

  function safeWrite(res, chunk) {
    if (res.writableEnded || res.destroyed) {
      clients.delete(res);
      return;
    }
    res.write(chunk);
  }

  return {
    /** Ajoute un client à la liste de diffusion ; il en est retiré à la fermeture. */
    add(res) {
      clients.add(res);
      res.on('close', () => {
        clients.delete(res);
        console.log(`[sse] client déconnecté (${clients.size} connecté(s))`);
      });
      console.log(`[sse] client connecté (${clients.size} connecté(s))`);
    },

    /** Envoie un événement à un seul client. */
    send(res, evt) {
      safeWrite(res, formatEvent(evt));
    },

    /** Envoie un événement à tous les clients connectés. */
    broadcast(evt) {
      const chunk = formatEvent(evt);
      for (const res of clients) safeWrite(res, chunk);
    },

    get size() {
      return clients.size;
    },

    /** Ferme tous les flux (arrêt du serveur). */
    closeAll() {
      clearInterval(heartbeat);
      for (const res of clients) res.end();
      clients.clear();
    },
  };
}
