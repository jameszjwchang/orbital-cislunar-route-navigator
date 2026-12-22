import type { APIRoute } from "astro";
import { serverIssRecord, usingFallback } from "@/lib/issSource";

export const GET: APIRoute = async () => {
  const record = await serverIssRecord();
  return Response.json({ record, fallback: usingFallback() });
};
