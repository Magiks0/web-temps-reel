import express from 'express';

/**
 * Application HTTP. Depuis la v1, la discussion passe entièrement par WebSocket (/ws) :
 * il ne reste qu'une route de santé, utile pour vérifier que le processus répond
 * (et, plus tard, pour les sondes de Docker et du répartiteur de charge).
 */
export function createApp({ getConnections = () => 0 } = {}) {
  const app = express();

  app.get('/health', (req, res) => {
    res.json({ status: 'ok', connections: getConnections() });
  });

  return app;
}
