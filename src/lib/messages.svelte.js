import { ApiError, authedFetch, readJson } from "$lib/articles";

export { ApiError };

/**
 * A message sent through TimeFront's contact form, as returned by the
 * JWT-protected `/contact-messages` routes. `readAt` null = unread.
 * @typedef {{
 *   id: string | number, name: string | null, email: string | null, subject: string | null,
 *   message: string, createdAt: string, readAt: string | null
 * }} ContactMessage
 */

/**
 * @typedef {{ items: ContactMessage[], total: number, unread: number }} ContactMessagePage
 */

/** Page size of the inbox (backend default 50, max 200). */
export const MESSAGES_PAGE_SIZE = 50;

/**
 * Shared unread counter, read by NavSidebar's badge and kept up to date by the
 * Messages page. null = unknown (not loaded yet, or the request failed).
 * @type {{ unread: number | null }}
 */
export const inbox = $state({ unread: null });

/**
 * Newest first.
 * @param {{ unreadOnly?: boolean, limit?: number, offset?: number }} [opts]
 * @returns {Promise<ContactMessagePage>}
 */
export async function listContactMessages({ unreadOnly = false, limit = MESSAGES_PAGE_SIZE, offset = 0 } = {}) {
    const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (unreadOnly) qs.set("unread", "1");
    /** @type {ContactMessagePage} */
    const page = await readJson(
        await authedFetch(`/contact-messages?${qs}`, { cache: "no-store" }),
        "Impossible de charger les messages"
    );
    inbox.unread = page.unread;
    return page;
}

/**
 * @param {string | number} id
 * @param {boolean} read
 * @returns {Promise<ContactMessage>} throws ApiError 404 when the message no longer exists
 */
export async function setContactMessageRead(id, read) {
    const res = await authedFetch(`/contact-messages/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ read })
    });
    return readJson(res, "La mise à jour du message a échoué");
}

/**
 * A 404 (already deleted) counts as success.
 * @param {string | number} id
 */
export async function deleteContactMessage(id) {
    const res = await authedFetch(`/contact-messages/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!res.ok && res.status !== 404) await readJson(res, "La suppression du message a échoué");
}

/**
 * Refreshes `inbox.unread` with a 1-item request. Silent on failure (the badge
 * just disappears), so the nav never breaks if the route is unavailable.
 */
export async function refreshUnreadCount() {
    try {
        await listContactMessages({ unreadOnly: true, limit: 1 });
    } catch {
        inbox.unread = null;
    }
}

/**
 * Reply link: `mailto:` with "Re: <subject>" prefilled when there is a subject.
 * @param {ContactMessage} m
 */
export function replyHref(m) {
    if (!m.email) return null;
    const subject = m.subject?.trim();
    const base = `mailto:${encodeURIComponent(m.email).replace(/%40/g, "@")}`;
    return subject ? `${base}?subject=${encodeURIComponent(`Re: ${subject}`)}` : base;
}

const LONG_DATE_FMT = new Intl.DateTimeFormat("fr-FR", { dateStyle: "full", timeStyle: "short" });

/** "mercredi 10 décembre 2026 à 14:32". @param {string | null | undefined} iso */
export function formatMessageDate(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "—" : LONG_DATE_FMT.format(d);
}
