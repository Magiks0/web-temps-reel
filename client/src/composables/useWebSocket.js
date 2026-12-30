import { getCurrentScope, onScopeDispose, readonly, ref } from 'vue'

/**
 * Connexion WebSocket réutilisable : connexion, envoi, état, libération.
 *
 * - `status` : 'idle' | 'connecting' | 'open' | 'closing' | 'closed', mis à jour à chaque
 *   événement de la connexion (connect → connecting, open → open, close() → closing,
 *   close → closed). L'interface n'autorise l'envoi que si `status === 'open'`.
 * - `lastClose` : { code, reason, wasClean } de la dernière fermeture (1006 = coupure sans
 *   poignée de fermeture).
 *
 * L'objet WebSocket est conservé dans une variable ordinaire, PAS dans un ref : Vue
 * l'envelopperait dans un Proxy, ce qui est inutile (rien à afficher) et casse les
 * comparaisons d'identité (`event.target === socket`).
 *
 * Pas de reconnexion automatique en v1 : `connect()` est appelé par l'interface.
 *
 * @param {string | (() => string)} url
 * @param {{ onOpen?: () => void, onMessage?: (msg: any) => void }} handlers
 */
export function useWebSocket(url, { onOpen, onMessage } = {}) {
  const status = ref('idle')
  const lastClose = ref(null)
  let socket = null

  function connect() {
    // Fermeture puis réouverture rapides : on détache l'ancien socket. Ses événements
    // tardifs (close de l'ancienne connexion) ne doivent pas écraser l'état de la nouvelle.
    if (socket) release(socket, 1000, 'Reconnexion')

    const ws = new WebSocket(typeof url === 'function' ? url() : url)
    socket = ws
    status.value = 'connecting'
    lastClose.value = null

    ws.addEventListener('open', () => {
      if (ws !== socket) return
      status.value = 'open'
      onOpen?.()
    })

    ws.addEventListener('message', (event) => {
      if (ws !== socket) return
      let msg
      try {
        msg = JSON.parse(event.data)
      } catch {
        console.warn('[ws] message non JSON ignoré')
        return
      }
      onMessage?.(msg)
    })

    ws.addEventListener('close', (event) => {
      if (ws !== socket) return
      socket = null
      status.value = 'closed'
      lastClose.value = { code: event.code, reason: event.reason, wasClean: event.wasClean }
    })
    // 'error' est toujours suivi de 'close' : l'état est mis à jour là.
  }

  /** Envoie un objet sérialisé en JSON. Renvoie false si la connexion n'est pas ouverte. */
  function send(message) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false
    socket.send(JSON.stringify(message))
    return true
  }

  function close(code = 1000, reason = '') {
    if (!socket) return
    status.value = 'closing'
    socket.close(code, reason)
  }

  function release(ws, code, reason) {
    if (ws.readyState === WebSocket.CONNECTING || ws.readyState === WebSocket.OPEN) {
      ws.close(code, reason)
    }
  }

  // Libération à la destruction du composant (ou de la portée) qui utilise le composable :
  // sans elle, la connexion survivrait au composant et le serveur la garderait ouverte.
  if (getCurrentScope()) {
    onScopeDispose(() => {
      if (socket) release(socket, 1000, 'Composant détruit')
      socket = null
    })
  }

  return {
    status: readonly(status),
    lastClose: readonly(lastClose),
    connect,
    send,
    close,
  }
}
