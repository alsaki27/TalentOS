export async function send(path: string, method: string, body?: object | FormData) {
  const form = typeof FormData !== "undefined" && body instanceof FormData;
  try {
    const res = await fetch(path, {
      method,
      headers: body && !form ? { "Content-Type": "application/json" } : undefined,
      body: form ? (body as FormData) : body ? JSON.stringify(body) : undefined,
      cache: "no-store",
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, data, error: res.ok ? "" : String(data.error || "Something went wrong.") };
  } catch {
    return { ok: false, data: {} as any, error: "TalentOS could not be reached. Try again." };
  }
}
