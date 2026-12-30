import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    // Le client (5173) et le serveur (3000) sont deux origines distinctes : le serveur de
    // développement Vite relaie les requêtes vers Express, le navigateur ne voit qu'une origine.
    proxy: {
      '/api': 'http://localhost:3000',
      // `ws: true` : relaie aussi la requête d'Upgrade WebSocket. Sans cette option, le
      // handshake échoue et le navigateur signale une fermeture 1006 dès l'ouverture.
      '/ws': { target: 'ws://localhost:3000', ws: true },
    },
  },
})
