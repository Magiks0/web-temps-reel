import express from 'express';
import { createStore } from './store.js';
import { createBroadcaster } from './sse.js';

/** Analyse un identifiant de reprise ; renvoie null s'il est absent ou invalide. */
function parseId(value) {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function createApp({ store = createStore(), broadcaster = createBroadcaster() } = {}) {
  const app = express();
  app.use(express.json({ limit: '16kb' }));

  // --- Envoi d'un message ------------------------------------------------------------
  app.post('/api/messages', (req, res) => {
    const { author, text } = req.body ?? {};

    // Contrôle minimal (la validation par schéma arrive en séance 8).
    const missing = [];
    if (!isNonEmptyString(author)) missing.push('author');
    if (!isNonEmptyString(text)) missing.push('text');
    if (missing.length > 0) {
      return res
        .status(400)
        .json({ error: `Champ(s) manquant(s) ou vide(s) : ${missing.join(', ')}` });
    }

    const message = store.add({ author: author.trim(), text: text.trim() });
    broadcaster.broadcast({ id: message.id, event: 'message', data: message });

    // 201 Created : une ressource (le message) a été créée ; on la renvoie telle que
    // le serveur l'a enregistrée (avec id et at).
    res.status(201).location(`/api/messages/${message.id}`).json(message);
  });

  // --- Flux de réception (SSE) ---------------------------------------------------------
  app.get('/api/stream', (req, res) => {
    res.set({
      // Sans ce type, EventSource refuse le flux et déclenche une erreur.
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Désactive la mise en tampon de certains proxys (nginx).
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders();

    // Délai de reconnexion conseillé au navigateur.
    res.write('retry: 2000\n\n');

    // Point de reprise :
    // - en-tête Last-Event-ID : envoyé par le navigateur lors d'une RECONNEXION automatique ;
    // - paramètre ?since=<id> : utilisé par le client à la première ouverture pour charger
    //   l'historique (le navigateur n'envoie pas Last-Event-ID à la première connexion).
    // L'en-tête est prioritaire : à une reconnexion il est plus récent que l'URL d'origine.
    const resumeFrom = parseId(req.get('Last-Event-ID')) ?? parseId(req.query.since);

    // Rejouer PUIS ajouter à la liste de diffusion, dans le même tour de boucle
    // (code synchrone) : aucun message ne peut s'intercaler, donc ni trou ni doublon.
    // Si l'on ajoutait d'abord le client puis rejouait de façon asynchrone, un message
    // diffusé entre-temps arriverait avant les anciens, voire en double.
    if (resumeFrom !== null) {
      for (const message of store.since(resumeFrom)) {
        broadcaster.send(res, { id: message.id, event: 'message', data: message });
      }
    }
    broadcaster.add(res);
  });

  // Erreur de parsing JSON ou corps trop gros : réponse 400/413 propre, sans pile.
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'Corps JSON invalide' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Corps trop volumineux' });
    }
    console.error(err);
    res.status(500).json({ error: 'Erreur interne' });
  });

  return { app, store, broadcaster };
}
