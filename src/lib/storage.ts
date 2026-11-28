import crypto from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { logError } from "@/lib/logger";

const DEFAULT_MAX_PDF_BYTES = 5 * 1024 * 1024; // 5 MB
const PDF_MAGIC_HEADER = "%PDF-";
const ALLOWED_MIME_TYPES = new Set(["application/pdf", "application/x-pdf"]);
const SAFE_PO_ID_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;

export function getMaxPdfUploadBytes(): number {
  const raw = process.env.MAX_PDF_UPLOAD_BYTES;
  if (!raw) return DEFAULT_MAX_PDF_BYTES;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1024 || parsed > 50 * 1024 * 1024) {
    return DEFAULT_MAX_PDF_BYTES;
  }
  return Math.floor(parsed);
}

export function getStorageBucketName(): string {
  return process.env.SUPABASE_STORAGE_BUCKET || "uploads";
}

function getSupabaseAdminClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    throw new Error("Supabase Storage credentials are not configured on the server.");
  }
  return createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export function sanitizeFilename(rawName: string): string {
  // Reject path separators and traversal segments
  const base = rawName.split(/[\\/]/).pop() ?? "";
  const cleaned = base
    .replace(/\0/g, "")
    .replace(/\.\.+/g, ".")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^_+/, "")
    .slice(0, 120);
  return cleaned || "document.pdf";
}

export interface PdfValidationResult {
  valid: boolean;
  error?: string;
  httpStatus?: 400 | 413;
  sanitizedFilename?: string;
}

/**
 * Validates extension, MIME type, file size, path safety, and %PDF- magic-byte signature.
 */
export function validatePdfUpload(params: {
  filename: string;
  mimeType: string;
  buffer: Buffer;
  maxBytes?: number;
}): PdfValidationResult {
  const maxBytes = params.maxBytes ?? getMaxPdfUploadBytes();

  if (!params.filename || params.filename.includes("..") || /[\\/\0]/.test(params.filename)) {
    return {
      valid: false,
      error: "Invalid filename.",
      httpStatus: 400,
    };
  }

  const lowerName = params.filename.trim().toLowerCase();
  if (!lowerName.endsWith(".pdf")) {
    return {
      valid: false,
      error: "Only PDF files (.pdf) are allowed.",
      httpStatus: 400,
    };
  }

  if (params.mimeType && !ALLOWED_MIME_TYPES.has(params.mimeType.toLowerCase())) {
    return {
      valid: false,
      error: "Invalid file MIME type. Expected application/pdf.",
      httpStatus: 400,
    };
  }

  if (params.buffer.length === 0) {
    return {
      valid: false,
      error: "Uploaded PDF file is empty.",
      httpStatus: 400,
    };
  }

  if (params.buffer.length > maxBytes) {
    const maxMb = (maxBytes / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File exceeds the maximum allowed size of ${maxMb} MB.`,
      httpStatus: 413,
    };
  }

  const header = params.buffer.subarray(0, 5).toString("ascii");
  if (header !== PDF_MAGIC_HEADER) {
    return {
      valid: false,
      error: "Invalid PDF file signature. The uploaded file is not a genuine PDF.",
      httpStatus: 400,
    };
  }

  return {
    valid: true,
    sanitizedFilename: sanitizeFilename(params.filename),
  };
}

/**
 * Builds a collision-resistant, path-traversal-safe storage path organized by purchase order ID.
 */
export function buildStoragePath(
  purchaseOrderId: string,
  sanitizedFilename: string
): string {
  if (!SAFE_PO_ID_REGEX.test(purchaseOrderId)) {
    throw new Error("Invalid purchase order ID for storage path.");
  }
  const safeName = sanitizeFilename(sanitizedFilename);
  const uuid = crypto.randomUUID();
  return `pos/${purchaseOrderId}/${uuid}-${safeName}`;
}

export async function uploadPdfToStorage(
  storagePath: string,
  buffer: Buffer
): Promise<void> {
  const client = getSupabaseAdminClient();
  const bucket = getStorageBucketName();

  const { error } = await client.storage.from(bucket).upload(storagePath, buffer, {
    contentType: "application/pdf",
    upsert: false,
  });

  if (error) {
    logError("storage.upload", "Failed to upload PDF to Supabase Storage", error, {
      bucket,
      storagePath,
    });
    throw new Error("Unable to store PDF document in cloud storage.");
  }
}

export async function createSignedPdfUrl(
  storagePath: string,
  expiresInSeconds = 300
): Promise<string> {
  const client = getSupabaseAdminClient();
  const bucket = getStorageBucketName();

  const { data, error } = await client.storage
    .from(bucket)
    .createSignedUrl(storagePath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    logError("storage.signedUrl", "Failed to generate signed URL", error, {
      bucket,
      storagePath,
    });
    throw new Error("Unable to generate secure document link.");
  }

  return data.signedUrl;
}

export async function downloadPdfFromStorage(
  storagePath: string
): Promise<Buffer> {
  const client = getSupabaseAdminClient();
  const bucket = getStorageBucketName();

  const { data, error } = await client.storage.from(bucket).download(storagePath);
  if (error || !data) {
    logError("storage.download", "Failed to download PDF from storage", error, {
      bucket,
      storagePath,
    });
    throw new Error("Unable to retrieve stored PDF document.");
  }

  const arrayBuffer = await data.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Best-effort cleanup for orphaned storage objects when DB metadata persistence fails.
 */
export async function deletePdfFromStorage(storagePath: string): Promise<boolean> {
  try {
    const client = getSupabaseAdminClient();
    const bucket = getStorageBucketName();
    const { error } = await client.storage.from(bucket).remove([storagePath]);
    if (error) {
      logError("storage.delete", "Failed to clean up storage object", error, {
        bucket,
        storagePath,
      });
      return false;
    }
    return true;
  } catch (err) {
    logError("storage.delete", "Exception cleaning up storage object", err, {
      storagePath,
    });
    return false;
  }
}
