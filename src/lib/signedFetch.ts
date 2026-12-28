// Browser side of the ticket gate: when the server answers "ticket_warning", show the warning,
// take the typed name and send the same request again with it.

import { TICKET_WARNING_CODE, describeDuplicate, describeLargeCompany, signatureMatches, type DuplicateTicket } from "@/lib/ticketWarning";

type Warning = { duplicates: DuplicateTicket[]; largeCompany: string | null; signer: string };

export async function fetchWithSignature(url: string, init: RequestInit): Promise<Response> {
  const response = await fetch(url, init);
  if (response.status !== 409 || typeof response.clone !== "function") return response;
  const data = await response.clone().json().catch(() => null);
  if (data?.code !== TICKET_WARNING_CODE || !data.signer) return response;
  const signature = await askSignature(data as Warning);
  if (!signature) return response;
  const body = typeof init.body === "string" ? JSON.parse(init.body) : {};
  return fetch(url, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, warning_signature: signature }),
  });
}

/** Resolves with the typed name, or null when the person cancels. */
function askSignature({ duplicates, largeCompany, signer }: Warning): Promise<string | null> {
  return new Promise((resolve) => {
    const make = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "", css = "") => {
      const node = document.createElement(tag);
      node.textContent = text;
      node.style.cssText = css;
      return node;
    };
    const dialog = make("dialog", "", "max-width:520px;width:92vw;padding:20px;border-radius:10px;border:2px solid var(--warn,#b45309);background:var(--surface,#fff);color:var(--ink,#111)");
    dialog.setAttribute("aria-label", "Check before adding this ticket");
    const list = make("ul", "", "padding-left:18px");
    if (largeCompany) list.append(make("li", describeLargeCompany(largeCompany), "margin-bottom:6px"));
    for (const d of duplicates) {
      const item = make("li", "Possible duplicate: ", "margin-bottom:6px");
      const link = make("a", describeDuplicate(d), "text-decoration:underline");
      link.href = `/application-queue?applicationId=${encodeURIComponent(d.applicationId)}`;
      link.target = "_blank";
      link.rel = "noreferrer";
      item.append(link);
      list.append(item);
    }
    const input = make("input", "", "width:100%;margin:6px 0 14px");
    input.placeholder = signer;
    input.autocomplete = "off";
    const label = make("label", `Type your name (${signer}) as your signature to add it anyway. Your name and the time are saved.`);
    label.append(input);
    const cancel = make("button", "Don't add it", "margin-right:8px");
    cancel.type = "button";
    const confirm = make("button", "Sign and add anyway");
    confirm.type = "button";
    confirm.className = "btn-primary";
    confirm.disabled = true;
    let done = false;
    const finish = (value: string | null) => {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      resolve(value);
    };
    input.oninput = () => { confirm.disabled = !signatureMatches(input.value, signer); };
    input.onkeydown = (event) => { if (event.key === "Enter" && !confirm.disabled) finish(input.value); };
    confirm.onclick = () => finish(input.value);
    cancel.onclick = () => finish(null);
    dialog.oncancel = () => finish(null);
    dialog.append(make("h3", "Check before adding this ticket", "margin:0 0 8px"), list, label, cancel, confirm);
    document.body.append(dialog);
    dialog.showModal();
  });
}
