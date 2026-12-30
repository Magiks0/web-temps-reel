<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

// --- État ---------------------------------------------------------------------------
const messages = ref([])
const author = ref('')
const text = ref('')
const sending = ref(false)
const sendError = ref('')
/** 'connecting' | 'open' | 'reconnecting' | 'closed' */
const connection = ref('connecting')
const listEl = ref(null)

// Clé locale d'affichage : l'id serveur ne suffit pas, car il repart à 1 si le serveur
// redémarre (deux messages affichés pourraient alors avoir le même id).
let localKey = 0
let source = null

const connectionLabel = computed(
  () =>
    ({
      connecting: 'Connexion en cours…',
      open: 'Connecté',
      reconnecting: 'Connexion perdue, reconnexion en cours…',
      closed: 'Déconnecté',
    })[connection.value],
)

const canSend = computed(
  () => author.value.trim() !== '' && text.value.trim() !== '' && !sending.value,
)

// --- Réception (SSE) ----------------------------------------------------------------
function onMessage(event) {
  // Pas de filtre sur l'id : le serveur garantit l'ordre et l'absence de doublon (il
  // rejoue seulement les id > Last-Event-ID). Filtrer `id <= dernier id` ferait ignorer
  // tous les messages après un redémarrage du serveur, puisque les id repartent à 1.
  const message = JSON.parse(event.data)
  messages.value.push({ ...message, key: ++localKey })
  scrollToBottom()
}

function openStream() {
  // ?since=0 : à la PREMIÈRE ouverture, demande l'historique conservé par le serveur.
  // Aux reconnexions automatiques, le navigateur ajoute l'en-tête Last-Event-ID (dernier
  // id reçu), que le serveur utilise en priorité : seuls les messages manqués sont rejoués.
  source = new EventSource('/api/stream?since=0')

  // Le serveur émet des événements nommés (`event: message`). On utilise addEventListener
  // avec le nom de l'événement : `onmessage` ne reçoit que les événements sans nom (ou
  // nommés exactement « message ») et ne verrait aucun autre type ajouté plus tard.
  source.addEventListener('message', onMessage)

  source.addEventListener('open', () => {
    connection.value = 'open'
  })

  source.addEventListener('error', () => {
    // CONNECTING : le navigateur va retenter seul (serveur arrêté, réseau coupé).
    // CLOSED : abandon définitif (par exemple une réponse qui n'est pas text/event-stream).
    connection.value = source.readyState === EventSource.CLOSED ? 'closed' : 'reconnecting'
  })
}

onMounted(openStream)

// Sans cette fermeture, la connexion resterait ouverte après la destruction du composant :
// le serveur continuerait à écrire dans un flux que plus personne n'affiche, et chaque
// nouveau montage ouvrirait une connexion de plus (limite de 6 par domaine en HTTP/1.1).
onBeforeUnmount(() => {
  source?.close()
  source = null
})

// --- Envoi (POST) -------------------------------------------------------------------
async function send() {
  if (!canSend.value) return
  sending.value = true
  sendError.value = ''
  try {
    const res = await fetch('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ author: author.value, text: text.value }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.error ?? `Erreur ${res.status}`)
    }
    // On n'ajoute PAS le message localement : il revient par le flux SSE, comme chez
    // tous les autres clients. L'ajouter ici le ferait apparaître deux fois.
    text.value = ''
  } catch (err) {
    // Le texte saisi est conservé pour pouvoir le renvoyer.
    sendError.value =
      err instanceof TypeError ? 'Serveur injoignable, message non envoyé.' : err.message
  } finally {
    sending.value = false
  }
}

// --- Affichage ----------------------------------------------------------------------
function formatTime(iso) {
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
}

async function scrollToBottom() {
  await nextTick()
  if (listEl.value) listEl.value.scrollTop = listEl.value.scrollHeight
}
</script>

<template>
  <section class="chat" aria-label="Discussion">
    <p class="status" :class="connection" role="status">
      <span class="dot" aria-hidden="true"></span>
      {{ connectionLabel }}
    </p>

    <ol ref="listEl" class="messages" aria-label="Messages">
      <li v-if="messages.length === 0" class="empty">Aucun message pour l'instant.</li>
      <li v-for="m in messages" :key="m.key">
        <time :datetime="m.at">{{ formatTime(m.at) }}</time>
        <strong>{{ m.author }}</strong> : {{ m.text }}
      </li>
    </ol>

    <form class="composer" @submit.prevent="send">
      <label>
        Auteur
        <input v-model="author" name="author" autocomplete="nickname" maxlength="50" />
      </label>
      <label class="grow">
        Message
        <input v-model="text" name="text" autocomplete="off" />
      </label>
      <button type="submit" :disabled="!canSend">
        {{ sending ? 'Envoi…' : 'Envoyer' }}
      </button>
    </form>

    <p v-if="sendError" class="error" role="alert">{{ sendError }}</p>
  </section>
</template>

<style scoped>
.chat {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.status {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-weight: 600;
}

.dot {
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 50%;
  background: #9a6700;
}

.status.open .dot {
  background: #1a7f37;
}

.status.closed .dot {
  background: #cf222e;
}

.messages {
  list-style: none;
  margin: 0;
  padding: 0.5rem;
  height: 50vh;
  overflow-y: auto;
  background: #fff;
  border: 1px solid #d0d7de;
  border-radius: 6px;
}

.messages li {
  padding: 0.2rem 0;
  overflow-wrap: anywhere;
}

.messages time {
  color: #656d76;
  font-variant-numeric: tabular-nums;
  margin-right: 0.5rem;
}

.empty {
  color: #656d76;
  font-style: italic;
}

.composer {
  display: flex;
  gap: 0.5rem;
  align-items: flex-end;
  flex-wrap: wrap;
}

.composer label {
  display: flex;
  flex-direction: column;
  font-size: 0.9rem;
}

.composer .grow {
  flex: 1;
  min-width: 12rem;
}

.composer input {
  padding: 0.4rem;
  font: inherit;
}

button {
  padding: 0.45rem 1rem;
  font: inherit;
  cursor: pointer;
}

button:disabled {
  cursor: not-allowed;
}

.error {
  margin: 0;
  color: #cf222e;
}
</style>
