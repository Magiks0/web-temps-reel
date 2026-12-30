import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [vue()],
  server: {
    port: 5173,
    // Le client (5173) et le serveur (3000) sont deux origines distinctes. Plutôt que
    // d'activer CORS côté serveur, le serveur de développement Vite relaie /api vers
    // Express : pour le navigateur, tout vient de la même origine.
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
})
