import { app } from "@/server/api/app";
import { fromThisSite } from "@/lib/request-origin";

export const dynamic = "force-dynamic";

const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const handle = (request: Request) => {
  if (WRITES.has(request.method) && !fromThisSite(request)) {
    return new Response(JSON.stringify({ error: "Cross-site request refused." }), { status: 403, headers: { "content-type": "application/json" } });
  }
  return app.handle(request);
};
export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
