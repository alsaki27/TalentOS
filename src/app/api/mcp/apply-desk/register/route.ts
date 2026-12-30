import { deskOAuth } from "@/server/services/applyDeskOAuth";

export const dynamic = "force-dynamic";
export const POST = (request: Request) => deskOAuth(request, "register");
