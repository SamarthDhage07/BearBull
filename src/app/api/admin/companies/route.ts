import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createCompany } from "@/db/repos/analytics-admin";
import { handleApiError } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

const createCompanySchema = z.object({
  name: z.string().trim().min(2).max(160),
  sector_id: z.number().int().min(1),
  description: z.string().nullable().optional(),
  listed_on: z.string().optional(),
});

export async function POST(req: NextRequest) {
  try {
    await requireAdmin(req);
    const payload = createCompanySchema.parse(await req.json());
    const company = await createCompany({
      name: payload.name,
      sectorId: payload.sector_id,
      description: payload.description ?? null,
      listedOn: payload.listed_on,
    });
    return NextResponse.json(company, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}
