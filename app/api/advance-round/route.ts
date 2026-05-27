import { getCompanies, advanceRound } from "@/lib/event-service-supabase";

export async function POST() {
  try {
    const [dashboard, companies] = await Promise.all([advanceRound(), getCompanies()]);
    const companyLookup = Object.fromEntries(companies.items.map((company) => [company.companyId, company.companyName]));

    return Response.json({
      ...dashboard,
      companyLookup,
    });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "Unexpected error";
    return new Response(message, { status: 500 });
  }
}