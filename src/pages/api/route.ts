import type { APIRoute } from "astro";
import issOmmPayload from "../../../public/data/iss-omm.json";
import { buildIssTransferRoute } from "@/lib/orbital/issTransfer";
import { DEFAULT_ROUTE_REQUEST } from "@/lib/orbital/routePlanner";
import type { IssOmmRecord } from "@/lib/orbital/issEphemeris";

export const prerender = true;

export const GET: APIRoute = () => {
  const request = {
    ...DEFAULT_ROUTE_REQUEST,
    departureTimeIso: new Date().toISOString()
  };
  const route = buildIssTransferRoute(issOmmPayload[0] as IssOmmRecord, request);

  return Response.json(route);
};
