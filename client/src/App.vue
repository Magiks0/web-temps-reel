<script setup>
import { ref } from 'vue'
import ChatRoom from './components/ChatRoom.vue'

// Permet de détruire le composant pour vérifier que sa connexion est libérée
// (le serveur journalise « fermée, code 1000 »).
const showChat = ref(true)
</script>

<template>
  <main class="app">
    <header class="header">
      <h1>Salon temps réel</h1>
      <button type="button" @click="showChat = !showChat">
        {{ showChat ? 'Masquer la discussion' : 'Afficher la discussion' }}
      </button>
    </header>
    <ChatRoom v-if="showChat" />
  </main>
</template>

<style scoped>
.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
</style>
