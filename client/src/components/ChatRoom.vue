<script setup>
import { computed, nextTick, ref } from 'vue'
import { useWebSocket } from '../composables/useWebSocket.js'

const PROTOCOL_VERSION = 1

// Explication de chaque code de fermeture (docs/protocole-messages.md §8).
const CLOSE_REASONS = {
  1000: 'fermeture normale',
  1001: 'le serveur s’est arrêté',
  1003: 'données non prises en charge',
  1006: 'connexion perdue',
  1009: 'message trop volumineux',
  1011: 'erreur interne du serveur',
  4001: 'version de l’application obsolète, rechargez la page',
  4002: 'identification trop tardive',
}

// Message affiché pour chaque code d'erreur : le programme décide d'après `code`,
// jamais d'après le texte du serveur.
const ERROR_LABELS = {
  INVALID_PAYLOAD: null, // on affiche alors le message du serveur (motif précis)
  NOT_IDENTIFIED: 'Vous n’êtes pas encore identifié.',
  ALREADY_IDENTIFIED: 'Déjà identifié sur cette connexion.',
  UNKNOWN_TYPE: 'Requête non reconnue par le serveur.',
  INVALID_JSON: 'Requête mal formée.',
  INVALID_ENVELOPE: 'Requête mal formée.',
  UNSUPPORTED_VERSION: 'Version de l’application obsolète.',
}

// --- État ---------------------------------------------------------------------------
const name = ref('')
const me = ref(null) // nom confirmé par welcome
const messages = ref([])
const text = ref('')
const error = ref('')
const limits = ref({ maxTextLength: 2000 })
const listEl = ref(null)

let localKey = 0
let refCounter = 0
let lastSent = null // { ref, text } : pour rendre le texte à l'utilisateur en cas de refus

const wsUrl = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`

const { status, lastClose, connect, send, close } = useWebSocket(wsUrl, {
  // L'identification est liée à la CONNEXION : chaque nouvelle connexion renvoie hello.
  onOpen: () => send(envelope('hello', { name: name.value })),
  onMessage: handleMessage,
})

function envelope(type, payload, correlation) {
  const msg = { v: PROTOCOL_VERSION, type, payload }
  if (correlation) msg.ref = correlation
  return msg
}

function handleMessage(msg) {
  switch (msg?.type) {
    case 'welcome':
      me.value = msg.payload.name
      limits.value = msg.payload.limits ?? limits.value
      error.value = ''
      break
    case 'message.created':
      messages.value.push({ ...msg.payload, key: ++localKey })
      scrollToBottom()
      break
    case 'error': {
      const { code, message, ref: correlation } = msg.payload
      error.value = ERROR_LABELS[code] ?? message
      // Refus d'un envoi : on rend le texte à l'utilisateur, s'il n'a rien retapé.
      if (correlation && lastSent?.ref === correlation && text.value === '') {
        text.value = lastSent.text
      }
      break
    }
    default:
      // Type inconnu : ignoré (règle de compatibilité du protocole).
      console.debug('[ws] type ignoré :', msg?.type)
  }
}

// --- Actions ------------------------------------------------------------------------
function join() {
  if (name.value.trim() === '') return
  me.value = null
  error.value = ''
  connect()
}

function leave() {
  close(1000, 'Déconnexion')
  me.value = null
}

function submit() {
  const value = text.value.trim()
  if (!canSend.value || value === '') return
  const correlation = `c-${++refCounter}`
  if (send(envelope('message.send', { text: value }, correlation))) {
    lastSent = { ref: correlation, text: text.value }
    text.value = ''
    error.value = ''
  } else {
    error.value = 'Non connecté : message non envoyé.'
  }
}

// --- Affichage ----------------------------------------------------------------------
const connected = computed(() => status.value === 'open' && me.value !== null)
const canSend = computed(() => connected.value && text.value.trim() !== '')

const statusLabel = computed(() => {
  switch (status.value) {
    case 'idle':
      return 'Non connecté'
    case 'connecting':
      return 'Connexion en cours…'
    case 'open':
      return me.value ? `Connecté en tant que ${me.value}` : 'Identification…'
    case 'closing':
      return 'Déconnexion…'
    case 'closed': {
      const code = lastClose.value?.code
      return `Déconnecté (code ${code} : ${CLOSE_REASONS[code] ?? 'raison inconnue'})`
    }
  }
  return ''
})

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
    <div class="bar">
      <p class="status" :class="status" role="status">
        <span class="dot" aria-hidden="true"></span>
        {{ statusLabel }}
      </p>

      <form v-if="status === 'idle' || status === 'closed'" class="join" @submit.prevent="join">
        <label>
          Nom
          <input v-model="name" name="name" autocomplete="nickname" maxlength="32" required />
        </label>
        <button type="submit" :disabled="name.trim() === ''">
          {{ status === 'closed' ? 'Se reconnecter' : 'Se connecter' }}
        </button>
      </form>
      <button v-else-if="status === 'open'" type="button" @click="leave">Se déconnecter</button>
    </div>

    <ol ref="listEl" class="messages" aria-label="Messages">
      <li v-if="messages.length === 0" class="empty">Aucun message pour l'instant.</li>
      <li v-for="m in messages" :key="m.key" :class="{ mine: m.author === me }">
        <time :datetime="m.at">{{ formatTime(m.at) }}</time>
        <strong>{{ m.author }}</strong> : {{ m.text }}
      </li>
    </ol>

    <form class="composer" @submit.prevent="submit">
      <label class="grow">
        Message
        <input
          v-model="text"
          name="text"
          autocomplete="off"
          :maxlength="limits.maxTextLength"
          :disabled="!connected"
        />
      </label>
      <button type="submit" :disabled="!canSend">Envoyer</button>
    </form>

    <p v-if="error" class="error" role="alert">{{ error }}</p>
  </section>
</template>

<style scoped>
.chat {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.bar {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 1rem;
  flex-wrap: wrap;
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

.status.closed .dot,
.status.idle .dot {
  background: #cf222e;
}

.join {
  display: flex;
  gap: 0.5rem;
  align-items: flex-end;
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

.messages li.mine strong {
  color: #0969da;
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
}

label {
  display: flex;
  flex-direction: column;
  font-size: 0.9rem;
}

.grow {
  flex: 1;
}

input {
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
