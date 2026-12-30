import { deskOAuth } from "@/server/services/applyDeskOAuth";

export const dynamic = "force-dynamic";
export const GET = (request: Request) => deskOAuth(request, "authorize");
export const POST = (request: Request) => deskOAuth(request, "authorize");
