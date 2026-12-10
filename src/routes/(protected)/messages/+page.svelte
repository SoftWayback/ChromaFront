<script>
    import { onMount } from "svelte";
    import NavSidebar from "$lib/components/NavSidebar.svelte";
    import { paragraphs } from "$lib/articles";
    import {
        MESSAGES_PAGE_SIZE,
        deleteContactMessage,
        formatMessageDate,
        inbox,
        listContactMessages,
        replyHref,
        setContactMessageRead
    } from "$lib/messages.svelte.js";

    /** @typedef {import("$lib/messages.svelte.js").ContactMessage} ContactMessage */
    /** @typedef {ContactMessage["id"]} MessageId */

    /** @type {ContactMessage[]} */
    let items = $state([]);
    /** Messages matching the current filter, server-side. */
    let total = $state(0);
    let unreadOnly = $state(false);
    /**
     * Server offset for "Charger plus". Not `items.length`: deletions, and read
     * toggles while "Non lus uniquement" is on, shift the server's list.
     */
    let offset = $state(0);

    let loading = $state(true);
    let loadingMore = $state(false);
    let loadError = $state("");
    let moreError = $state("");
    let actionError = $state("");
    /** @type {MessageId | null} */
    let confirmDelete = $state(null);
    /** @type {MessageId | null} message with a request in flight */
    let busy = $state(null);

    /** Bumped on each fresh load so a late response for an old filter is ignored. */
    let requestId = 0;

    const unread = $derived(inbox.unread ?? 0);
    const hasMore = $derived(offset < total);

    async function load() {
        const id = ++requestId;
        loading = true;
        loadError = "";
        moreError = "";
        actionError = "";
        confirmDelete = null;
        try {
            const page = await listContactMessages({ unreadOnly, offset: 0 });
            if (id !== requestId) return;
            items = page.items;
            total = page.total;
            offset = page.items.length;
        } catch (e) {
            if (id !== requestId) return;
            loadError = e instanceof Error ? e.message : "Impossible de charger les messages.";
        } finally {
            if (id === requestId) loading = false;
        }
    }

    async function loadMore() {
        const id = requestId;
        loadingMore = true;
        moreError = "";
        try {
            const page = await listContactMessages({ unreadOnly, offset });
            if (id !== requestId) return;
            const known = new Set(items.map((m) => m.id));
            items = [...items, ...page.items.filter((m) => !known.has(m.id))];
            total = page.total;
            offset += page.items.length;
            // The server ran out earlier than expected (messages deleted elsewhere).
            if (!page.items.length) offset = total;
        } catch (e) {
            if (id !== requestId) return;
            moreError = e instanceof Error ? e.message : "Impossible de charger la suite.";
        } finally {
            loadingMore = false;
        }
    }

    onMount(load);

    function toggleUnreadOnly() {
        unreadOnly = !unreadOnly;
        load();
    }

    /** @param {MessageId} id */
    function dropFromServerList(id) {
        items = items.filter((m) => m.id !== id);
        total = Math.max(0, total - 1);
        offset = Math.max(0, offset - 1);
    }

    /** @param {ContactMessage} message */
    async function toggleRead(message) {
        const read = !message.readAt;
        busy = message.id;
        actionError = "";
        try {
            const updated = await setContactMessageRead(message.id, read);
            items = items.map((m) => (m.id === message.id ? updated : m));
            if (inbox.unread !== null) inbox.unread = Math.max(0, inbox.unread + (read ? -1 : 1));
            // In "unread only" the message leaves (or re-enters) the server's list, but stays
            // on screen until the next reload so it doesn't vanish under the cursor.
            if (unreadOnly) {
                total = Math.max(0, total + (read ? -1 : 1));
                offset = Math.max(0, offset + (read ? -1 : 1));
            }
        } catch (e) {
            if (e instanceof Error && "status" in e && e.status === 404) {
                if (!message.readAt && inbox.unread !== null) inbox.unread = Math.max(0, inbox.unread - 1);
                dropFromServerList(message.id);
                actionError = "Ce message n'existe plus (supprimé entre-temps).";
            } else {
                actionError = e instanceof Error ? e.message : "La mise à jour a échoué.";
            }
        } finally {
            busy = null;
        }
    }

    /** @param {ContactMessage} message */
    async function remove(message) {
        confirmDelete = null;
        busy = message.id;
        actionError = "";
        try {
            await deleteContactMessage(message.id);
            // Read messages toggled while "unread only" is on already left the server's list.
            const stillCounted = !unreadOnly || !message.readAt;
            items = items.filter((m) => m.id !== message.id);
            if (stillCounted) {
                total = Math.max(0, total - 1);
                offset = Math.max(0, offset - 1);
            }
            if (!message.readAt && inbox.unread !== null) inbox.unread = Math.max(0, inbox.unread - 1);
        } catch (e) {
            actionError = e instanceof Error ? e.message : "La suppression a échoué.";
        } finally {
            busy = null;
        }
    }

    /** @param {number} n @param {string} one @param {string} many */
    const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
</script>

<div class="page">
    <NavSidebar />

    <main class="content">
        <header class="head">
            <div>
                <h1>Messages</h1>
                {#if !loading && !loadError}
                    <p class="counts">
                        {#if unreadOnly}
                            {plural(total, "message non lu", "messages non lus")}
                        {:else}
                            {plural(total, "message", "messages")} · {plural(unread, "non lu", "non lus")}
                        {/if}
                    </p>
                {/if}
                <p class="hint">Messages envoyés depuis le formulaire de contact du site public.</p>
            </div>
            <div class="head-actions">
                <button
                    type="button"
                    class="chip"
                    class:active={unreadOnly}
                    aria-pressed={unreadOnly}
                    onclick={toggleUnreadOnly}
                >
                    Non lus uniquement{#if inbox.unread !== null}&nbsp;<span class="chip-count">{unread}</span>{/if}
                </button>
                <button type="button" class="btn outline" onclick={load} disabled={loading}>Actualiser</button>
            </div>
        </header>

        {#if loading}
            <p class="state"><span class="spinner" aria-hidden="true"></span> Chargement…</p>
        {:else if loadError}
            <div class="banner error" role="alert">
                <span>{loadError}</span>
                <button type="button" class="btn outline" onclick={load}>Réessayer</button>
            </div>
        {:else if !items.length}
            <div class="empty">
                {#if unreadOnly}
                    <p>Aucun message non lu.</p>
                    <button type="button" class="btn outline" onclick={toggleUnreadOnly}>Voir tous les messages</button>
                {:else}
                    <p>Aucun message pour l'instant.</p>
                    <p class="empty-hint">Les messages du formulaire de contact du site public arriveront ici.</p>
                {/if}
            </div>
        {:else}
            {#if actionError}<p class="banner error" role="alert">{actionError}</p>{/if}

            <ul class="messages">
                {#each items as message (message.id)}
                    {@const reply = replyHref(message)}
                    {@const isUnread = !message.readAt}
                    <li class="message" class:unread={isUnread} class:busy={busy === message.id}>
                        <header class="message-head">
                            <div class="who">
                                {#if isUnread}<span class="badge">Non lu</span>{/if}
                                <span class="name">{message.name?.trim() || "Anonyme"}</span>
                                {#if reply}
                                    <a class="email" href={reply} title="Répondre par e-mail">{message.email}</a>
                                {:else}
                                    <span class="email missing">pas d'adresse e-mail</span>
                                {/if}
                            </div>
                            <time class="date" datetime={message.createdAt}>{formatMessageDate(message.createdAt)}</time>
                        </header>

                        <h2 class="subject" class:missing={!message.subject?.trim()}>
                            {message.subject?.trim() || "(Sans objet)"}
                        </h2>

                        <div class="text">
                            {#each paragraphs(message.message) as p}<p>{p}</p>{/each}
                        </div>

                        <div class="actions">
                            {#if confirmDelete === message.id}
                                <span class="confirm">
                                    Supprimer définitivement ?
                                    <button type="button" class="link danger" onclick={() => remove(message)}>Oui</button>
                                    <button type="button" class="link" onclick={() => (confirmDelete = null)}>Non</button>
                                </span>
                            {:else}
                                <button
                                    type="button"
                                    class="link"
                                    disabled={busy === message.id}
                                    onclick={() => toggleRead(message)}
                                >
                                    {isUnread ? "Marquer comme lu" : "Marquer comme non lu"}
                                </button>
                                {#if reply}<a class="link" href={reply}>Répondre</a>{/if}
                                {#if message.readAt}
                                    <span class="read-at">Lu le {formatMessageDate(message.readAt)}</span>
                                {/if}
                                <button
                                    type="button"
                                    class="link danger push"
                                    disabled={busy === message.id}
                                    onclick={() => (confirmDelete = message.id)}
                                >
                                    {busy === message.id ? "Patiente…" : "Supprimer"}
                                </button>
                            {/if}
                        </div>
                    </li>
                {/each}
            </ul>

            <footer class="more">
                <p class="shown">{items.length} affiché{items.length > 1 ? "s" : ""} sur {total}</p>
                {#if moreError}
                    <p class="banner error" role="alert">{moreError}</p>
                {/if}
                {#if hasMore}
                    <button type="button" class="btn outline" onclick={loadMore} disabled={loadingMore}>
                        {#if loadingMore}<span class="spinner" aria-hidden="true"></span> Chargement…{:else}Charger plus ({Math.min(
                                MESSAGES_PAGE_SIZE,
                                total - offset
                            )}){/if}
                    </button>
                {/if}
            </footer>
        {/if}
    </main>
</div>

<style>
    .page {
        display: flex;
        min-height: 100vh;
        background: var(--color-bg);
    }

    .content {
        flex: 1;
        min-width: 0;
        padding: 36px 82px 64px 76px;
        color: var(--color-text);
        font-family: "Agdasima", sans-serif;
    }

    .head {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-end;
        justify-content: space-between;
        gap: 16px;
        max-width: 1100px;
        margin-bottom: 24px;
    }

    h1 {
        font-size: 64px;
        font-weight: 400;
    }

    .counts {
        color: var(--color-mint);
        font-size: 22px;
    }

    .hint {
        font-size: 18px;
        opacity: 0.7;
    }

    .head-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
    }

    .chip {
        display: inline-flex;
        align-items: center;
        height: 40px;
        padding: 0 14px;
        border: 1px solid var(--color-line);
        border-radius: 10px;
        background: none;
        color: var(--color-text);
        font-family: inherit;
        font-size: 20px;
        cursor: pointer;
    }

    .chip.active {
        border-color: var(--color-mint);
        background: rgba(95, 239, 193, 0.12);
        color: var(--color-mint);
    }

    .chip-count {
        opacity: 0.7;
    }

    .messages {
        display: flex;
        flex-direction: column;
        gap: 16px;
        max-width: 1100px;
    }

    .message {
        position: relative;
        min-width: 0;
        padding: 14px 20px 12px;
        border: 1px solid var(--color-line);
        border-radius: 5px;
        background: var(--color-surface);
        transition: border-color 0.12s;
    }

    .message:hover,
    .message:focus-within {
        border-color: var(--color-mint);
    }

    .message.unread {
        border-color: var(--color-mint);
        background: linear-gradient(90deg, rgba(95, 239, 193, 0.1), var(--color-surface) 60%);
    }

    .message.unread::before {
        content: "";
        position: absolute;
        top: 10px;
        bottom: 10px;
        left: -1px;
        width: 4px;
        border-radius: 0 3px 3px 0;
        background: var(--color-mint);
    }

    .message.busy {
        opacity: 0.6;
    }

    .message-head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        gap: 4px 16px;
    }

    .who {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: 4px 12px;
        min-width: 0;
    }

    .badge {
        align-self: center;
        padding: 0 8px;
        border: 1px solid var(--color-mint);
        border-radius: 5px;
        color: var(--color-mint);
        font-size: 15px;
        line-height: 22px;
        text-transform: uppercase;
        letter-spacing: 0.05em;
    }

    .name {
        font-size: 24px;
    }

    .email {
        min-width: 0;
        color: var(--color-mint);
        font-size: 19px;
        overflow-wrap: anywhere;
    }

    .email.missing {
        color: var(--color-text);
        font-style: italic;
        opacity: 0.6;
    }

    .date {
        font-size: 17px;
        opacity: 0.75;
    }

    .subject {
        margin: 6px 0 8px;
        font-size: 28px;
        font-weight: 400;
        line-height: 1.15;
        overflow-wrap: anywhere;
    }

    .unread .subject {
        font-weight: 700;
    }

    .subject.missing {
        font-style: italic;
        opacity: 0.6;
    }

    .text {
        display: flex;
        flex-direction: column;
        gap: 10px;
        font-family: system-ui, sans-serif;
        font-size: 16px;
        line-height: 1.5;
        overflow-wrap: anywhere;
        white-space: pre-line;
    }

    .actions {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px 18px;
        margin-top: 12px;
        padding-top: 10px;
        border-top: 1px solid rgba(255, 255, 255, 0.1);
    }

    .read-at {
        font-size: 16px;
        opacity: 0.6;
    }

    .push {
        margin-left: auto;
    }

    .confirm {
        display: inline-flex;
        flex-wrap: wrap;
        gap: 10px;
        font-size: 19px;
    }

    .more {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 10px;
        max-width: 1100px;
        margin-top: 20px;
    }

    .shown {
        font-size: 18px;
        opacity: 0.7;
    }

    .btn {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        height: 40px;
        padding: 0 22px;
        border-radius: 10px;
        color: var(--color-text);
        font-family: inherit;
        font-size: 22px;
        text-decoration: none;
        cursor: pointer;
    }

    .btn.outline {
        border: 1px solid var(--color-mint);
        background: none;
    }

    .btn:hover:not(:disabled) {
        filter: brightness(1.15);
    }

    .btn:disabled {
        opacity: 0.6;
        cursor: progress;
    }

    .link {
        padding: 0;
        border: none;
        background: none;
        color: var(--color-mint);
        font-family: inherit;
        font-size: 20px;
        text-decoration: none;
        cursor: pointer;
    }

    .link:hover:not(:disabled) {
        text-decoration: underline;
    }

    .link.danger {
        color: var(--color-red);
    }

    .link:disabled {
        opacity: 0.6;
        cursor: progress;
    }

    .banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 12px;
        max-width: 1100px;
        margin-bottom: 16px;
        padding: 12px 18px;
        border-radius: 5px;
        font-size: 22px;
    }

    .banner.error {
        border: 1px solid var(--color-red);
        color: var(--color-red);
    }

    .empty {
        display: flex;
        flex-direction: column;
        align-items: flex-start;
        gap: 12px;
        max-width: 1100px;
        padding: 32px;
        border: 1px dashed var(--color-mint);
        border-radius: 10px;
        font-size: 26px;
    }

    .empty-hint {
        color: var(--color-mint);
        font-size: 20px;
    }

    .state {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 16px 0;
        color: var(--color-mint);
        font-size: 22px;
    }

    .spinner {
        display: inline-block;
        width: 16px;
        height: 16px;
        border: 2px solid currentColor;
        border-right-color: transparent;
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
    }

    @keyframes spin {
        to {
            transform: rotate(360deg);
        }
    }

    @media (prefers-reduced-motion: reduce) {
        .spinner {
            animation-duration: 2.4s;
        }

        .message {
            transition: none;
        }
    }

    @media (max-width: 900px) {
        .content {
            padding: 24px;
        }
    }

    @media (max-width: 575px) {
        .content {
            padding: 16px 12px 40px;
        }

        h1 {
            font-size: 48px;
        }

        .message {
            padding: 12px 14px 10px;
        }

        .empty {
            padding: 20px;
        }
    }
</style>
