// Same-origin proxy to the Express API over Railway's private network.
// The browser only ever talks to this app, so auth cookies are first-party
// and the API service needs no public domain and no CORS.
// Bodies are streamed both ways: uploads go straight through, and chat
// answers (SSE) reach the browser token by token.

const API_URL = process.env.API_INTERNAL_URL ?? "http://localhost:4000";

const HOP_BY_HOP = ["connection", "keep-alive", "transfer-encoding", "upgrade", "host", "content-length"];

async function proxy(req: Request) {
  const url = new URL(req.url);
  const headers = new Headers(req.headers);
  for (const h of HOP_BY_HOP) headers.delete(h);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.replace(":", ""));

  const upstream = await fetch(`${API_URL}${url.pathname}${url.search}`, {
    method: req.method,
    headers,
    body: req.method === "GET" || req.method === "HEAD" ? undefined : req.body,
    redirect: "manual",
    // Required by Node's fetch to stream a request body.
    duplex: "half",
  } as RequestInit);

  const resHeaders = new Headers(upstream.headers);
  for (const h of HOP_BY_HOP) resHeaders.delete(h);
  resHeaders.delete("content-encoding");
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers: resHeaders });
}

export { proxy as GET, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE };
