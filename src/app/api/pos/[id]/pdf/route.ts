import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/rbac";
import { canViewPO } from "@/lib/po-auth";
import { createSignedPdfUrl } from "@/lib/storage";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const documentId = request.nextUrl.searchParams.get("documentId");

  try {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: { id: true, creatorId: true, status: true },
    });

    if (!po || !canViewPO(auth.user, po)) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    const doc = documentId
      ? await prisma.pODocument.findFirst({
          where: { id: documentId, purchaseOrderId: po.id },
          select: {
            id: true,
            originalFilename: true,
            storagePath: true,
            mimeType: true,
            fileSize: true,
          },
        })
      : await prisma.pODocument.findFirst({
          where: { purchaseOrderId: po.id },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            originalFilename: true,
            storagePath: true,
            mimeType: true,
            fileSize: true,
          },
        });

    if (!doc) {
      return NextResponse.json(
        { error: "PDF document not found for this Purchase Order." },
        { status: 404 }
      );
    }

    const signedUrl = await createSignedPdfUrl(
      doc.storagePath,
      SIGNED_URL_TTL_SECONDS
    );

    return NextResponse.json(
      {
        signedUrl,
        expiresIn: SIGNED_URL_TTL_SECONDS,
        document: {
          id: doc.id,
          originalFilename: doc.originalFilename,
          mimeType: doc.mimeType,
          fileSize: doc.fileSize,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.pdf", "Failed to generate signed PDF URL", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to generate secure PDF preview link." },
      { status: 500 }
    );
  }
}
