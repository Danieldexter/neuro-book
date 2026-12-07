<script setup lang="ts">
import {ref} from "vue";
import {Button, IconButton} from "@notnotype/nb-ui/components";
import type {ComposerView} from "../../types";
import {useAgentText} from "../host";

const props = defineProps<{context: NonNullable<ComposerView["context"]>}>();
const emit = defineEmits<{(event: "remove", id: string): void}>();
const {t, text} = useAgentText();
const expanded = ref(false);
</script>

<template>
    <div class="acv-composer-context" data-composer-context>
        <Button size="sm" variant="subtle" :aria-label="text(props.context.label)" :aria-expanded="expanded" @click="expanded = !expanded">
            <span class="i-lucide-message-square-text" aria-hidden="true" />
            <span role="status">{{ text(props.context.label) }}</span>
            <span :class="expanded ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'" aria-hidden="true" />
        </Button>
        <div v-if="expanded" class="acv-composer-context__items">
            <article v-for="item in props.context.items" :key="item.id" class="acv-composer-context__item">
                <div class="acv-composer-context__head">
                    <span>{{ text(item.label) }}</span>
                    <IconButton size="sm" icon-class="i-lucide-x" :aria-label="t('composer.removeContext', {name: text(item.label)})" :title="t('composer.removeContext', {name: text(item.label)})" @click="emit('remove', item.id)" />
                </div>
                <pre>{{ item.text }}</pre>
            </article>
        </div>
    </div>
</template>

<style scoped>
.acv-composer-context { min-width: 0; padding: 4px 8px; }
.acv-composer-context__items { max-height: 200px; overflow-y: auto; }
.acv-composer-context__item { padding-block: 8px; border-top: 1px solid var(--divider); }
.acv-composer-context__head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--text-xs); }
.acv-composer-context__head > span { min-width: 0; overflow-wrap: anywhere; }
.acv-composer-context__head > :last-child { flex-shrink: 0; }
.acv-composer-context__item pre { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; font-size: var(--text-xs); line-height: 1.6; color: var(--text-secondary); }
</style>
