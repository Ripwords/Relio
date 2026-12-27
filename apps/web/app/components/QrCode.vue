<script setup lang="ts">
const { text } = defineProps<{ text: string }>()
const cells = computed(() => qrCells(text))
const size = computed(() => cells.value.length)
</script>

<template>
  <!-- Dark on white in every theme: a camera cannot read light squares on a dark page. -->
  <svg :viewBox="`0 0 ${size} ${size}`" class="size-60 max-w-full shrink-0 rounded-xl" role="img" aria-label="Code to scan with your phone" shape-rendering="crispEdges">
    <rect :width="size" :height="size" fill="#fff" />
    <path :d="qrPath(cells)" fill="#000" />
  </svg>
</template>
