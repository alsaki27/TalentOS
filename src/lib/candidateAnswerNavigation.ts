import { isApplicationFactUuid } from "./candidateApplicationFacts";

const storageKey = "talentos.pendingCandidateAnswer";
const expiryMs = 15 * 60 * 1000;

function candidateTarget(path: string) {
  if (!path.startsWith("/candidates/")) return null;
  const url = new URL(path,"https://talentos.invalid");
  const candidateId = /^\/candidates\/([^/]+)\/?$/.exec(url.pathname)?.[1];
  const ticketId = url.searchParams.get("aiApplyTicket");
  return isApplicationFactUuid(candidateId) && (ticketId === null || isApplicationFactUuid(ticketId)) ? {candidateId,ticketId} : null;
}

// The middleware and OAuth callback can preserve the ticket query, but the browser never sends its fragment.
export function rememberAnswerAtLogin(storage: Storage, next: string, hash: string, now = Date.now()) {
  try {
    const ticket = candidateTarget(next);
    const question = new URLSearchParams(hash.slice(1)).get("question");
    if (ticket && (hash === "#application-readiness" || (ticket.ticketId && question?.trim() && question.length <= 400))) {
      storage.setItem(storageKey,JSON.stringify({...ticket,question,expires:now+expiryMs}));
    }
  } catch { /* The ticket also works as a question picker when browser storage is unavailable. */ }
}

export function takeAnswerAfterLogin(storage: Storage, path: string, now = Date.now()): string {
  try {
    const saved = JSON.parse(storage.getItem(storageKey) ?? "null");
    if (!saved) return "";
    storage.removeItem(storageKey);
    const ticket = candidateTarget(path);
    if (ticket && ticket.candidateId === saved.candidateId && ticket.ticketId === saved.ticketId &&
        Number.isFinite(saved.expires) && now < saved.expires && saved.expires <= now + expiryMs) {
      if (saved.question === null) return "#application-readiness";
      if (ticket.ticketId && typeof saved.question === "string" && saved.question.trim() && saved.question.length <= 400) {
        return "#" + new URLSearchParams({question:saved.question});
      }
    }
  } catch { /* Discard expired or malformed navigation hints. */ }
  return "";
}

export function selectPendingTicketQuestion(pending: string[], requested: string | null) {
  return requested ? (pending.includes(requested) ? requested : "") : pending.length === 1 ? pending[0] : "";
}
