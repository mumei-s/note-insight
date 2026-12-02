const route = "/insight-notifications/install/note-insight-notification-v3.user.js";
const wrapper = "https://mumei-s.github.io/note-insight/note-insight-notification-v3.user.js";

export function notificationInstallResponse(request: Request): Response | undefined {
  const path = new URL(request.url).pathname;
  if (path !== route && path !== "/functions/v1" + route) return;

  const headers = new Headers({
    "Cache-Control": "no-store",
    "Vary": "Accept, Sec-Fetch-Mode, Sec-Fetch-Dest",
    "Referrer-Policy": "no-referrer",
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method !== "GET" && request.method !== "HEAD") {
    headers.set("Allow", "GET, HEAD");
    return new Response(null, { status: 405, headers });
  }

  const dest = request.headers.get("Sec-Fetch-Dest");
  const mode = request.headers.get("Sec-Fetch-Mode");
  const accept = request.headers.get("Accept") || "";
  // An ordinary navigation must keep the installer document in its current tab.
  // Only a separate fetch by the script manager needs the public wrapper.
  const navigation = mode === "navigate" || /^(document|frame|iframe|object|embed)$/.test(dest || "")
    || /text\/html|application\/xhtml\+xml/i.test(accept);
  const fetchRequest = dest === "empty" || mode === "cors" || /javascript/.test(accept);
  if (navigation || !fetchRequest) return new Response(null, { status: 204, headers });

  headers.set("Location", wrapper);
  return new Response(null, { status: 307, headers });
}
