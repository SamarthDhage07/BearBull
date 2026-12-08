import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { softDelistCompany, updateCompany } from "@/db/repos/analytics-admin";
import { handleApiError, parseIntParam } from "@/lib/api-helpers";
import { requireAdmin } from "@/lib/auth/session";

const updateCompanySchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  sector_id: z.number().int().min(1).optional(),
  description: z.string().nullable().optional(),
  is_listed: z.boolean().optional(),
});

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    await requireAdmin(req);
    const { companyId } = await context.params;
    const cid = parseIntParam(companyId, "companyId");
    const payload = updateCompanySchema.parse(await req.json());
    return NextResponse.json(
      await updateCompany({
        companyId: cid,
        name: payload.name,
        sectorId: payload.sector_id,
        description: payload.description,
        isListed: payload.is_listed,
      })
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ companyId: string }> }
) {
  try {
    await requireAdmin(req);
    const { companyId } = await context.params;
    const cid = parseIntParam(companyId, "companyId");
    return NextResponse.json(await softDelistCompany(cid));
  } catch (err) {
    return handleApiError(err);
  }
}
