"use client";

import { ChangeEvent, useState } from "react";
import type { StructuredPOExtraction } from "@/lib/po-structured-parser";
import { formatINR } from "@/lib/po-validation";

export interface PODocumentItem {
  id: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  extractionStatus: "PENDING" | "COMPLETED" | "PARTIAL" | "UNREADABLE" | "FAILED";
  extractionMethod: "TEXT_LAYER" | "MANUAL" | "OCR";
  extractedText: string | null;
  pageTexts: Array<{ page: number; text: string; method: string }> | null;
  structuredData: StructuredPOExtraction | null;
  extractionError: string | null;
  createdAt: string;
  uploadedBy: { id: string; name: string; email: string } | null;
}

const EXTRACTION_BADGES: Record<PODocumentItem["extractionStatus"], string> = {
  PENDING: "bg-slate-100 text-slate-700 border-slate-200",
  COMPLETED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  PARTIAL: "bg-amber-50 text-amber-800 border-amber-200",
  UNREADABLE: "bg-rose-50 text-rose-800 border-rose-200",
  FAILED: "bg-rose-100 text-rose-900 border-rose-300",
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PODocumentsPanel({
  purchaseOrderId,
  documents,
  canEdit,
  onDocumentsChanged,
  onApplyExtracted,
}: {
  purchaseOrderId: string;
  documents: PODocumentItem[];
  canEdit: boolean;
  onDocumentsChanged: () => Promise<void>;
  onApplyExtracted: (data: StructuredPOExtraction) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [previewDocId, setPreviewDocId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = useState<string | null>(null);
  const [expandedTextId, setExpandedTextId] = useState<string | null>(null);

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";

    setError(null);
    setNotice(null);

    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setError("Only PDF files (.pdf) are allowed.");
      return;
    }

    setUploading(true);
    setUploadProgress(20);

    try {
      const formData = new FormData();
      formData.append("purchaseOrderId", purchaseOrderId);
      formData.append("file", file);

      setUploadProgress(50);
      const res = await fetch("/api/pos/upload", {
        method: "POST",
        body: formData,
      });

      setUploadProgress(90);
      const json = (await res.json()) as {
        document?: PODocumentItem;
        error?: string;
      };

      if (!res.ok || !json.document) {
        setError(json.error || "Failed to upload PDF.");
        return;
      }

      setUploadProgress(100);
      setNotice(
        `Uploaded "${json.document.originalFilename}" (${json.document.extractionStatus} via ${json.document.extractionMethod}).`
      );
      await onDocumentsChanged();
    } catch {
      setError("Network error while uploading PDF.");
    } finally {
      setUploading(false);
      setTimeout(() => setUploadProgress(0), 600);
    }
  }

  async function handlePreview(docId: string) {
    setError(null);
    setLoadingPreviewId(docId);
    try {
      const res = await fetch(
        `/api/pos/${purchaseOrderId}/pdf?documentId=${encodeURIComponent(docId)}`,
        { cache: "no-store" }
      );
      const json = (await res.json()) as { signedUrl?: string; error?: string };
      if (!res.ok || !json.signedUrl) {
        setError(json.error || "Unable to open PDF preview.");
        return;
      }
      setPreviewDocId(docId);
      setPreviewUrl(json.signedUrl);
    } catch {
      setError("Network error while fetching signed PDF link.");
    } finally {
      setLoadingPreviewId(null);
    }
  }

  async function handleRetry(docId: string) {
    setError(null);
    setNotice(null);
    setRetryingId(docId);
    try {
      const res = await fetch(
        `/api/pos/${purchaseOrderId}/documents/${docId}/retry`,
        { method: "POST" }
      );
      const json = (await res.json()) as {
        document?: PODocumentItem;
        error?: string;
      };
      if (!res.ok || !json.document) {
        setError(json.error || "Extraction retry failed.");
        return;
      }
      setNotice(
        `Re-extraction finished: ${json.document.extractionStatus} (${json.document.extractionMethod}).`
      );
      await onDocumentsChanged();
    } catch {
      setError("Network error while retrying extraction.");
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            PO PDF Documents &amp; Extraction
          </h2>
          <p className="text-xs text-slate-500">
            Stored privately in Supabase Storage. Preview links expire
            automatically after 5 minutes.
          </p>
        </div>

        {canEdit && (
          <label className="inline-flex cursor-pointer items-center rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800">
            <span>{uploading ? "Uploading..." : "Upload PO PDF"}</span>
            <input
              type="file"
              accept=".pdf,application/pdf"
              disabled={uploading}
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
          </label>
        )}
      </div>

      {uploading && (
        <div className="space-y-1">
          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full bg-slate-900 transition-all duration-300"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
          <p className="text-xs text-slate-500">
            Uploading PDF to private storage and running text/OCR extraction...
          </p>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          {notice}
        </div>
      )}

      {documents.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
          No PDF documents attached yet.
          {canEdit
            ? " Upload a digital or scanned PO PDF to extract fields automatically."
            : ""}
        </p>
      ) : (
        <div className="space-y-4">
          {documents.map((doc) => {
            const sd = doc.structuredData;
            return (
              <div
                key={doc.id}
                className="space-y-3 rounded-lg border border-slate-200 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-slate-900">
                        {doc.originalFilename}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${EXTRACTION_BADGES[doc.extractionStatus]}`}
                      >
                        {doc.extractionStatus}
                      </span>
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-700">
                        {doc.extractionMethod}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {formatBytes(doc.fileSize)} • Uploaded by{" "}
                      {doc.uploadedBy?.name ?? "User"} on{" "}
                      {new Date(doc.createdAt).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      IST
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={loadingPreviewId === doc.id}
                      onClick={() => void handlePreview(doc.id)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {loadingPreviewId === doc.id ? "Loading..." : "Preview PDF"}
                    </button>
                    {canEdit && (
                      <button
                        type="button"
                        disabled={retryingId === doc.id}
                        onClick={() => void handleRetry(doc.id)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        {retryingId === doc.id
                          ? "Extracting..."
                          : "Retry Extraction"}
                      </button>
                    )}
                    {canEdit && sd && (
                      <button
                        type="button"
                        onClick={() => onApplyExtracted(sd)}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        Apply to Form
                      </button>
                    )}
                  </div>
                </div>

                {doc.extractionError && (
                  <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    {doc.extractionError}
                  </p>
                )}

                {sd && (
                  <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Structured Extraction Results (Review &amp; Edit Before Saving)
                    </p>
                    <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      {[
                        { label: "PO Number", field: sd.poNumber },
                        { label: "PO Date", field: sd.poDate },
                        { label: "Vendor", field: sd.vendorName },
                        { label: "GSTIN", field: sd.gstin },
                        {
                          label: "Subtotal",
                          field: {
                            ...sd.subtotal,
                            value:
                              sd.subtotal.value !== null
                                ? formatINR(sd.subtotal.value)
                                : null,
                          },
                        },
                        {
                          label: "Tax",
                          field: {
                            ...sd.taxAmount,
                            value:
                              sd.taxAmount.value !== null
                                ? formatINR(sd.taxAmount.value)
                                : null,
                          },
                        },
                        {
                          label: "Grand Total",
                          field: {
                            ...sd.grandTotal,
                            value:
                              sd.grandTotal.value !== null
                                ? formatINR(sd.grandTotal.value)
                                : null,
                          },
                        },
                        {
                          label: "Line Items Found",
                          field: {
                            value: `${sd.lineItems.length} (${formatINR(sd.calculatedLineTotal)})`,
                            confidence: sd.lineItems.length > 0 ? 0.9 : 0,
                            sourcePage: sd.lineItems[0]?.sourcePage ?? null,
                            extractionMethod: doc.extractionMethod,
                          },
                        },
                      ].map((row) => (
                        <div key={row.label} className="rounded bg-white p-2">
                          <dt className="text-[10px] font-semibold uppercase text-slate-400">
                            {row.label}
                          </dt>
                          <dd className="mt-0.5 font-mono text-xs font-medium text-slate-900">
                            {row.field.value ?? "—"}
                          </dd>
                          {row.field.value && (
                            <p className="mt-0.5 text-[10px] text-slate-400">
                              Conf: {Math.round(row.field.confidence * 100)}%
                              {row.field.sourcePage
                                ? ` • p.${row.field.sourcePage}`
                                : ""}
                            </p>
                          )}
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

                {doc.extractedText && (
                  <div>
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedTextId(
                          expandedTextId === doc.id ? null : doc.id
                        )
                      }
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                    >
                      {expandedTextId === doc.id
                        ? "Hide extracted text"
                        : "Show extracted text"}
                    </button>
                    {expandedTextId === doc.id && (
                      <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-slate-900 p-3 font-mono text-[11px] text-slate-100">
                        {doc.extractedText}
                      </pre>
                    )}
                  </div>
                )}

                {previewDocId === doc.id && previewUrl && (
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-700">
                        Secure PDF Preview (Signed URL)
                      </span>
                      <div className="flex items-center gap-3">
                        <a
                          href={previewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-blue-700 hover:underline"
                        >
                          Open in new tab &rarr;
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewDocId(null);
                            setPreviewUrl(null);
                          }}
                          className="text-slate-500 hover:text-slate-800"
                        >
                          Close
                        </button>
                      </div>
                    </div>
                    <iframe
                      src={previewUrl}
                      title={doc.originalFilename}
                      className="h-[460px] w-full rounded-lg border border-slate-200"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
