import { auth } from "./firebase";
import { WebsiteFormConfig } from "../types";
import { isWebsiteGoogleService } from "../components/WebsiteLinksSection";

export interface FormSubmissionFile {
  id: string;
  fieldName: string;
  originalName: string;
  storedName: string;
  kind: "image" | "pdf";
  mimeType: string;
  size: number;
}

export interface EmailForwardingStatus {
  status: "sent" | "failed" | "not_configured" | "no_recipient";
  recipientEmail?: string;
  sentAt?: string;
  error?: string;
}

export interface FormSubmission {
  id: string;
  formKey: string;
  projectId: string;
  createdAt: string;
  read: boolean;
  origin: string;
  fields: Record<string, string>;
  files: FormSubmissionFile[];
  emailForwarding?: EmailForwardingStatus;
}

export interface FormCountSummary {
  total: number;
  unread: number;
  lastSubmittedAt?: string;
}

export interface ServerEmailStatus {
  configured: boolean;
  from?: string;
}

export function generateFormKey(): string {
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `frm_${hex}`;
  }
  return `frm_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
}

export function createDefaultWebsiteFormConfig(
  overrides?: Partial<WebsiteFormConfig>
): WebsiteFormConfig {
  return {
    enabled: Boolean(overrides?.enabled),
    formKey: overrides?.formKey || generateFormKey(),
    formName: overrides?.formName || "Formulário do Website",
    recipientEmail: (overrides?.recipientEmail || "").trim(),
    emailSubject: (overrides?.emailSubject || "").trim(),
    allowText: overrides?.allowText !== false,
    allowImages: overrides?.allowImages !== false,
    allowPdfs: overrides?.allowPdfs !== false,
    redirectUrl: overrides?.redirectUrl || "",
    updatedAt: new Date().toISOString(),
  };
}

export function normalizeWebsiteFormConfig(
  raw?: Partial<WebsiteFormConfig> | null,
  fallbackRecipientEmail?: string
): WebsiteFormConfig {
  const allowText = raw?.allowText !== false;
  const allowImages = raw?.allowImages !== false;
  const allowPdfs = raw?.allowPdfs !== false;

  const recipientEmail =
    typeof raw?.recipientEmail === "string" && raw.recipientEmail.trim()
      ? raw.recipientEmail.trim()
      : (fallbackRecipientEmail || "").trim();

  return {
    enabled: Boolean(raw?.enabled),
    formKey:
      typeof raw?.formKey === "string" && /^frm_[a-zA-Z0-9_-]{12,64}$/.test(raw.formKey)
        ? raw.formKey
        : generateFormKey(),
    formName:
      typeof raw?.formName === "string" && raw.formName.trim()
        ? raw.formName.trim()
        : "Formulário do Website",
    recipientEmail,
    emailSubject:
      typeof raw?.emailSubject === "string" ? raw.emailSubject.trim() : "",
    allowText,
    allowImages,
    allowPdfs,
    redirectUrl: typeof raw?.redirectUrl === "string" ? raw.redirectUrl.trim() : "",
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

export function getFormEndpointUrl(formKey: string): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/f/${formKey}`;
  }
  return `/api/f/${formKey}`;
}

async function getFirebaseIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error("Utilizador não autenticado no Firebase.");
  }
  return user.getIdToken();
}

export async function fetchFormEmailStatus(): Promise<ServerEmailStatus> {
  if (!auth.currentUser) return { configured: false };
  const token = await getFirebaseIdToken();
  const res = await fetch("/api/forms/email-status", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return { configured: false };
  const data = await res.json().catch(() => ({}));
  return {
    configured: Boolean(data?.configured),
    from: typeof data?.from === "string" ? data.from : undefined,
  };
}

export async function syncProjectFormsToServer(
  projects: Array<{
    id: string;
    name?: string;
    email?: string;
    serviceType?: string;
    websiteFormConfig?: WebsiteFormConfig;
  }>
): Promise<void> {
  if (!auth.currentUser) return;
  const formPayloads = projects
    .filter((p) => isWebsiteGoogleService(p.serviceType) && p.websiteFormConfig?.formKey)
    .map((p) => ({
      formKey: p.websiteFormConfig!.formKey,
      projectId: p.id,
      clientName: p.name || "Cliente",
      serviceType: p.serviceType || "",
      enabled: Boolean(p.websiteFormConfig!.enabled),
      recipientEmail: (
        p.websiteFormConfig!.recipientEmail ||
        p.email ||
        ""
      ).trim(),
      emailSubject: (p.websiteFormConfig!.emailSubject || "").trim(),
      allowText: p.websiteFormConfig!.allowText !== false,
      allowImages: p.websiteFormConfig!.allowImages !== false,
      allowPdfs: p.websiteFormConfig!.allowPdfs !== false,
      redirectUrl: p.websiteFormConfig!.redirectUrl || "",
    }));

  if (formPayloads.length === 0) return;

  const token = await getFirebaseIdToken();
  const res = await fetch("/api/forms/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ forms: formPayloads }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Erro ao sincronizar formulários.");
  }
}

export async function fetchFormCountsSummary(): Promise<
  Record<string, FormCountSummary>
> {
  if (!auth.currentUser) return {};
  const token = await getFirebaseIdToken();
  const res = await fetch("/api/forms/summary", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return {};
  const data = await res.json().catch(() => ({}));
  return data?.counts || {};
}

export async function fetchFormSubmissions(
  formKey: string
): Promise<FormSubmission[]> {
  const token = await getFirebaseIdToken();
  const res = await fetch(
    `/api/forms/${encodeURIComponent(formKey)}/submissions`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Não foi possível carregar submissões.");
  }
  const data = await res.json();
  return Array.isArray(data?.submissions) ? data.submissions : [];
}

export async function markFormSubmissionRead(
  formKey: string,
  submissionId: string
): Promise<void> {
  const token = await getFirebaseIdToken();
  await fetch(
    `/api/forms/${encodeURIComponent(formKey)}/submissions/${encodeURIComponent(submissionId)}/read`,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
}

export async function resendFormSubmissionEmail(
  formKey: string,
  submissionId: string
): Promise<EmailForwardingStatus> {
  const token = await getFirebaseIdToken();
  const res = await fetch(
    `/api/forms/${encodeURIComponent(formKey)}/submissions/${encodeURIComponent(submissionId)}/resend`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "Não foi possível reenviar o email.");
  }
  return data.emailForwarding;
}

export async function deleteFormSubmission(
  formKey: string,
  submissionId: string
): Promise<void> {
  const token = await getFirebaseIdToken();
  const res = await fetch(
    `/api/forms/${encodeURIComponent(formKey)}/submissions/${encodeURIComponent(submissionId)}`,
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Não foi possível eliminar a submissão.");
  }
}

export async function fetchProtectedFormFileBlobUrl(
  formKey: string,
  fileId: string,
  download = false
): Promise<string> {
  const token = await getFirebaseIdToken();
  const url = `/api/forms/${encodeURIComponent(formKey)}/files/${encodeURIComponent(fileId)}${download ? "?download=1" : ""}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    throw new Error("Não foi possível carregar o ficheiro.");
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
