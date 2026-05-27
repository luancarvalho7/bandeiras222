import { setCompanyCheckedIn } from "@/lib/event-service-supabase";

export async function POST(request: Request) {
  try {
    const payload = await request.json();
    const companyId = typeof payload.companyId === "string" ? payload.companyId : "";
    const checked = typeof payload.checked === "boolean" ? payload.checked : false;

    if (!companyId) {
      return new Response("companyId is required", { status: 400 });
    }

    const companies = await setCompanyCheckedIn(companyId, checked);
    return Response.json(companies);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Unexpected error";
    return new Response(message, { status: 500 });
  }
}