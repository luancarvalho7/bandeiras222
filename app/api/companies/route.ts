import { getCompanies } from "@/lib/event-service-supabase";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get("query") ?? undefined;
    const companies = await getCompanies(query);

    return Response.json(companies);
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Unexpected error";
    return new Response(message, { status: 500 });
  }
}