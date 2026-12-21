import type { Express, NextFunction, Request, Response } from "express";
import express from "express";
import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import axios from "axios";
import nodemailer from "nodemailer";

interface StoredFormConfig {
  formKey: string;
  projectId: string;
  clientName: string;
  serviceType: string;
  enabled: boolean;
  recipientEmail: string;
  emailSubject?: string;
  allowText: boolean;
  allowImages: boolean;
  allowPdfs: boolean;
  redirectUrl: string;
  updatedAt: string;
}

export interface StoredSubmissionFile {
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

export interface StoredSubmission {
  id: string;
  formKey: string;
  projectId: string;
  createdAt: string;
  read: boolean;
  origin: string;
  fields: Record<string, string>;
  files: StoredSubmissionFile[];
  emailForwarding?: EmailForwardingStatus;
}

const DATA_ROOT = path.resolve(process.cwd(), "data", "forms");
const REGISTRY_FILE = path.join(DATA_ROOT, "registry.json");
const SUBMISSIONS_DIR = path.join(DATA_ROOT, "submissions");
const UPLOADS_DIR = path.join(DATA_ROOT, "uploads");

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB per file
const MAX_FILES_PER_SUBMISSION = 10;
const MAX_FIELDS_PER_SUBMISSION = 40;
const MAX_FIELD_NAME_LEN = 80;
const MAX_FIELD_VALUE_LEN = 10000;

const FORM_KEY_REGEX = /^frm_[a-zA-Z0-9_-]{12,64}$/;
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{6,64}$/;

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_MAX_REQUESTS = 40;
const submissionRateMap = new Map<string, number[]>();

interface CachedVerifiedUser {
  uid: string;
  email: string;
  expiresAt: number;
}
const verifiedTokenCache = new Map<string, CachedVerifiedUser>();

function getFirebaseApiKey(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), "firebase-applet-config.json");
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf-8"));
      if (typeof parsed?.apiKey === "string" && parsed.apiKey.trim()) {
        return parsed.apiKey.trim();
      }
    }
  } catch {
    // ignore read error
  }
  return process.env.VITE_FIREBASE_API_KEY || "";
}

const FIREBASE_WEB_API_KEY = getFirebaseApiKey();

function ensureStorageDirs(): void {
  for (const dir of [DATA_ROOT, SUBMISSIONS_DIR, UPLOADS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function resolveSafeSubpath(baseDir: string, ...segments: string[]): string {
  const resolvedBase = path.resolve(baseDir);
  const target = path.resolve(resolvedBase, ...segments);
  if (target !== resolvedBase && !target.startsWith(resolvedBase + path.sep)) {
    throw new Error("Invalid file path traversal attempt");
  }
  return target;
}

function isWebsiteGoogleService(serviceType?: string): boolean {
  const normalized = String(serviceType || "").trim().toLowerCase();
  return (
    normalized === "website & perfil google" ||
    normalized === "website e perfil google"
  );
}

function isSafeHttpUrl(raw?: string): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function readRegistry(): Record<string, StoredFormConfig> {
  ensureStorageDirs();
  try {
    if (!fs.existsSync(REGISTRY_FILE)) {
      fs.writeFileSync(REGISTRY_FILE, JSON.stringify({}, null, 2), "utf-8");
      return {};
    }
    const raw = fs.readFileSync(REGISTRY_FILE, "utf-8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeRegistry(registry: Record<string, StoredFormConfig>): void {
  ensureStorageDirs();
  fs.writeFileSync(REGISTRY_FILE, JSON.stringify(registry, null, 2), "utf-8");
}

function readSubmissions(formKey: string): StoredSubmission[] {
  if (!FORM_KEY_REGEX.test(formKey)) return [];
  ensureStorageDirs();
  const filePath = resolveSafeSubpath(SUBMISSIONS_DIR, `${formKey}.json`);
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeSubmissions(formKey: string, items: StoredSubmission[]): void {
  if (!FORM_KEY_REGEX.test(formKey)) {
    throw new Error("Invalid formKey");
  }
  ensureStorageDirs();
  const filePath = resolveSafeSubpath(SUBMISSIONS_DIR, `${formKey}.json`);
  fs.writeFileSync(filePath, JSON.stringify(items, null, 2), "utf-8");
}

function sanitizeControlChars(value: string): string {
  // Remove null bytes and dangerous ASCII control chars while keeping tabs & newlines
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
}

function sanitizeOriginalFilename(rawName: string): string {
  const base = path.basename(String(rawName || "ficheiro")).trim();
  const cleaned = base
    .replace(/[^\w.\- ()]/g, "_")
    .replace(/\.{2,}/g, ".")
    .slice(0, 120);
  return cleaned || "ficheiro";
}

function detectAllowedFileMagic(
  buf: Buffer
): { kind: "image" | "pdf"; ext: string; mimeType: string } | null {
  if (!buf || buf.length < 4) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { kind: "image", ext: ".jpg", mimeType: "image/jpeg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { kind: "image", ext: ".png", mimeType: "image/png" };
  }

  // GIF: GIF87a / GIF89a
  if (buf.length >= 6) {
    const head6 = buf.subarray(0, 6).toString("ascii");
    if (head6 === "GIF87a" || head6 === "GIF89a") {
      return { kind: "image", ext: ".gif", mimeType: "image/gif" };
    }
  }

  // WEBP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return { kind: "image", ext: ".webp", mimeType: "image/webp" };
  }

  // PDF: %PDF- within first 1024 bytes
  const headerSlice = buf.subarray(0, Math.min(1024, buf.length));
  if (headerSlice.includes(Buffer.from("%PDF-"))) {
    return { kind: "pdf", ext: ".pdf", mimeType: "application/pdf" };
  }

  return null;
}

function escapeHtml(str: string): string {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  const prev = submissionRateMap.get(key) || [];
  const recent = prev.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    submissionRateMap.set(key, recent);
    return false;
  }
  recent.push(now);
  submissionRateMap.set(key, recent);
  if (submissionRateMap.size > 1000) {
    for (const [k, list] of submissionRateMap.entries()) {
      const valid = list.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
      if (valid.length === 0) submissionRateMap.delete(k);
    }
  }
  return true;
}

async function verifyFirebaseIdToken(
  token: string
): Promise<{ uid: string; email: string } | null> {
  if (!token || !FIREBASE_WEB_API_KEY) return null;

  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const cached = verifiedTokenCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return { uid: cached.uid, email: cached.email };
  }

  try {
    const resp = await axios.post(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(FIREBASE_WEB_API_KEY)}`,
      { idToken: token },
      { timeout: 6000 }
    );
    const user = resp.data?.users?.[0];
    if (!user || user.disabled || !user.localId || !user.email) {
      return null;
    }

    if (verifiedTokenCache.size > 400) {
      verifiedTokenCache.clear();
    }
    verifiedTokenCache.set(tokenHash, {
      uid: String(user.localId),
      email: String(user.email).toLowerCase(),
      expiresAt: Date.now() + 60 * 1000,
    });

    return { uid: String(user.localId), email: String(user.email).toLowerCase() };
  } catch {
    return null;
  }
}

async function requireFirebaseUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1]?.trim() || "";

  if (!token) {
    res.status(401).json({ error: "Autenticação necessária." });
    return;
  }

  const verified = await verifyFirebaseIdToken(token);
  if (!verified) {
    res.status(401).json({ error: "Sessão expirada ou inválida." });
    return;
  }

  (req as Request & { authUser?: { uid: string; email: string } }).authUser = verified;
  next();
}

const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: MAX_FILES_PER_SUBMISSION,
    fields: MAX_FIELDS_PER_SUBMISSION + 10,
    fieldSize: 32 * 1024,
  },
}).any();

function applyPublicFormCors(res: Response): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Accept, X-Requested-With, Origin, Cache-Control"
  );
  res.setHeader("Access-Control-Max-Age", "86400");
}

function wantsJsonResponse(req: Request): boolean {
  const accept = String(req.headers.accept || "").toLowerCase();
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  const xrw = String(req.headers["x-requested-with"] || "").toLowerCase();
  const secFetchMode = String(req.headers["sec-fetch-mode"] || "").toLowerCase();
  if (
    accept.includes("application/json") ||
    contentType.includes("application/json") ||
    xrw === "xmlhttprequest" ||
    secFetchMode === "cors"
  ) {
    return true;
  }
  // Classic HTML <form> navigation explicitly requests text/html without CORS fetch mode
  if (accept.includes("text/html") && secFetchMode !== "cors") {
    return false;
  }
  // Default to JSON for fetch()/API callers that send Accept: */* or omit Accept
  return true;
}

const SINGLE_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function parseValidRecipientEmails(raw?: string): string[] {
  if (!raw) return [];
  const cleaned = String(raw).replace(/[\r\n]/g, "");
  const parts = cleaned
    .split(/[,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter((s) => SINGLE_EMAIL_REGEX.test(s));
  return Array.from(new Set(parts)).slice(0, 5);
}

function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || "").trim();
  const user = (process.env.SMTP_USER || "").trim();
  const pass = (process.env.SMTP_PASS || "").trim();
  if (!host || !user || !pass) return null;

  const portNum = parseInt(process.env.SMTP_PORT || "465", 10);
  const port = Number.isFinite(portNum) && portNum > 0 ? portNum : 465;
  const secureEnv = (process.env.SMTP_SECURE || "").trim().toLowerCase();
  const secure =
    secureEnv === "true" ? true : secureEnv === "false" ? false : port === 465;
  const from = (process.env.SMTP_FROM || user).replace(/[\r\n]/g, "").trim();

  return { host, port, secure, user, pass, from };
}

function extractVisitorReplyTo(fields: Record<string, string>): string | undefined {
  for (const [key, value] of Object.entries(fields)) {
    const k = key.toLowerCase();
    const trimmed = String(value || "").replace(/[\r\n]/g, "").trim();
    if (
      (k.includes("email") || k.includes("mail")) &&
      SINGLE_EMAIL_REGEX.test(trimmed)
    ) {
      return trimmed;
    }
  }
  for (const value of Object.values(fields)) {
    const trimmed = String(value || "").replace(/[\r\n]/g, "").trim();
    if (SINGLE_EMAIL_REGEX.test(trimmed)) {
      return trimmed;
    }
  }
  return undefined;
}

async function forwardSubmissionByEmail(
  formConfig: StoredFormConfig,
  submission: StoredSubmission,
  inMemoryFiles?: Array<{ meta: StoredSubmissionFile; buffer: Buffer }>
): Promise<EmailForwardingStatus> {
  const recipients = parseValidRecipientEmails(formConfig.recipientEmail);
  if (recipients.length === 0) {
    return { status: "no_recipient" };
  }

  const recipientList = recipients.join(", ");
  const smtp = getSmtpConfig();
  if (!smtp) {
    return { status: "not_configured", recipientEmail: recipientList };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: smtp.host,
      port: smtp.port,
      secure: smtp.secure,
      auth: {
        user: smtp.user,
        pass: smtp.pass,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });

    const rawSubject =
      formConfig.emailSubject?.trim() ||
      `Novo formulário recebido — ${formConfig.clientName}`;
    const safeSubject = rawSubject.replace(/[\r\n]/g, " ").slice(0, 180);
    const replyTo = extractVisitorReplyTo(submission.fields);

    const fieldEntries = Object.entries(submission.fields || {});
    const textLines: string[] = [
      `Nova submissão recebida através do website (${formConfig.clientName})`,
      `Data: ${new Date(submission.createdAt).toLocaleString("pt-PT")}`,
      ...(submission.origin ? [`Origem: ${submission.origin}`] : []),
      "",
      "--- Dados Preenchidos ---",
      ...fieldEntries.map(([k, v]) => `${k}: ${v}`),
    ];

    if ((submission.files || []).length > 0) {
      textLines.push(
        "",
        "--- Anexos ---",
        ...submission.files.map(
          (f) => `- ${f.originalName} (${f.kind === "pdf" ? "PDF" : "Imagem"})`
        )
      );
    }

    const htmlRows = fieldEntries
      .map(
        ([k, v]) =>
          `<tr>
            <td style="padding:10px 12px;border-bottom:1px solid #e4e4e7;font-weight:600;color:#27272a;vertical-align:top;width:180px;">${escapeHtml(k)}</td>
            <td style="padding:10px 12px;border-bottom:1px solid #e4e4e7;color:#18181b;white-space:pre-wrap;">${escapeHtml(v)}</td>
          </tr>`
      )
      .join("");

    const htmlBody = `<!DOCTYPE html>
<html lang="pt">
<body style="margin:0;padding:24px;background:#f4f4f5;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18181b;">
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:14px;overflow:hidden;">
    <div style="background:#111115;color:#ffffff;padding:20px 24px;">
      <p style="margin:0 0 4px;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:#a1a1aa;">Submissão de Website</p>
      <h1 style="margin:0;font-size:18px;font-weight:700;">${escapeHtml(formConfig.clientName)}</h1>
    </div>
    <div style="padding:20px 24px;">
      <p style="margin:0 0 16px;font-size:13px;color:#52525b;">
        Recebido em ${escapeHtml(new Date(submission.createdAt).toLocaleString("pt-PT"))}${
      submission.origin ? ` · Origem: ${escapeHtml(submission.origin)}` : ""
    }
      </p>
      ${
        fieldEntries.length > 0
          ? `<table style="width:100%;border-collapse:collapse;border:1px solid #e4e4e7;border-radius:8px;overflow:hidden;font-size:13px;">${htmlRows}</table>`
          : `<p style="font-size:13px;color:#71717a;">Sem campos de texto (apenas ficheiros em anexo).</p>`
      }
      ${
        (submission.files || []).length > 0
          ? `<p style="margin:16px 0 0;font-size:12px;color:#52525b;"><strong>${submission.files.length}</strong> ${
              submission.files.length === 1 ? "ficheiro em anexo" : "ficheiros em anexo"
            } neste email.</p>`
          : ""
      }
    </div>
  </div>
</body>
</html>`;

    const attachments: Array<{
      filename: string;
      content: Buffer;
      contentType: string;
    }> = [];

    if (inMemoryFiles && inMemoryFiles.length > 0) {
      for (const vf of inMemoryFiles) {
        attachments.push({
          filename: vf.meta.originalName,
          content: vf.buffer,
          contentType: vf.meta.mimeType,
        });
      }
    } else if ((submission.files || []).length > 0) {
      const formUploadDir = resolveSafeSubpath(UPLOADS_DIR, formConfig.formKey);
      for (const f of submission.files) {
        try {
          const filePath = resolveSafeSubpath(
            formUploadDir,
            path.basename(f.storedName)
          );
          if (fs.existsSync(filePath)) {
            attachments.push({
              filename: f.originalName,
              content: fs.readFileSync(filePath),
              contentType: f.mimeType,
            });
          }
        } catch {
          // skip unreadable attachment
        }
      }
    }

    await transporter.sendMail({
      from: smtp.from,
      to: recipients.join(", "),
      ...(replyTo ? { replyTo } : {}),
      subject: safeSubject,
      text: textLines.join("\n"),
      html: htmlBody,
      attachments,
    });

    return {
      status: "sent",
      recipientEmail: recipientList,
      sentAt: new Date().toISOString(),
    };
  } catch (err: any) {
    console.warn(
      `[FORMS EMAIL] Failed to forward submission ${submission.id}:`,
      err?.message || err
    );
    return {
      status: "failed",
      recipientEmail: recipientList,
      error: String(err?.message || "Erro ao enviar email.").slice(0, 200),
    };
  }
}

export function registerFormsRoutes(app: Express): void {
  ensureStorageDirs();

  // CORS preflight for external website submissions
  app.options("/api/f/:formKey", (_req, res) => {
    applyPublicFormCors(res);
    res.status(204).end();
  });

  // Public health/status check for external website endpoint
  app.get("/api/f/:formKey", (req, res) => {
    applyPublicFormCors(res);
    const formKey = String(req.params.formKey || "").trim();
    if (!FORM_KEY_REGEX.test(formKey)) {
      return res.status(404).json({ ok: false, error: "Formulário inválido." });
    }
    const registry = readRegistry();
    const formConfig = registry[formKey];
    if (!formConfig || !formConfig.enabled || !isWebsiteGoogleService(formConfig.serviceType)) {
      return res.status(404).json({
        ok: false,
        error: "Este formulário não está ativo ou ainda não foi sincronizado neste servidor.",
      });
    }
    return res.json({
      ok: true,
      active: true,
      method: "POST",
      message: "Endpoint público ativo. Envie submissões via POST.",
    });
  });

  // Public Formspree-style submission endpoint (accepts multipart/form-data, urlencoded, and json)
  app.post(
    "/api/f/:formKey",
    express.urlencoded({ extended: true, limit: "1mb" }),
    (req, res, next) => {
      applyPublicFormCors(res);
      const contentType = String(req.headers["content-type"] || "").toLowerCase();
      if (contentType.includes("multipart/form-data")) {
        uploadMiddleware(req, res, (err: any) => {
          if (err) {
            const msg =
              err?.code === "LIMIT_FILE_SIZE"
                ? "Um dos ficheiros ultrapassa o limite máximo de 10 MB."
                : err?.code === "LIMIT_FILE_COUNT"
                ? `Máximo de ${MAX_FILES_PER_SUBMISSION} ficheiros por submissão.`
                : "Erro ao processar ficheiros do formulário.";
            return res.status(400).json({ ok: false, error: msg });
          }
          next();
        });
      } else {
        next();
      }
    },
    async (req, res) => {
      applyPublicFormCors(res);
      const formKey = String(req.params.formKey || "").trim();

      if (!FORM_KEY_REGEX.test(formKey)) {
        return res.status(404).json({ ok: false, error: "Formulário inválido." });
      }

      const clientIp =
        String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
        req.socket.remoteAddress ||
        "unknown";
      if (!checkRateLimit(`${formKey}:${clientIp}`)) {
        return res.status(429).json({
          ok: false,
          error: "Demasiadas submissões em pouco tempo. Tente novamente mais tarde.",
        });
      }

      const registry = readRegistry();
      const formConfig = registry[formKey];

      if (!formConfig || !formConfig.enabled || !isWebsiteGoogleService(formConfig.serviceType)) {
        return res.status(404).json({
          ok: false,
          error: "Este formulário não está ativo ou não existe.",
        });
      }

      const rawBody =
        req.body && typeof req.body === "object" && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {};

      // Standard Formspree honeypot check (_gotcha)
      if (typeof rawBody._gotcha === "string" && rawBody._gotcha.trim().length > 0) {
        if (wantsJsonResponse(req)) {
          return res.json({ ok: true, id: "ignored", message: "Recebido." });
        }
        return res.status(200).send("OK");
      }

      // Parse & sanitize text fields
      const fields: Record<string, string> = {};
      let fieldCount = 0;
      for (const [rawKey, rawVal] of Object.entries(rawBody)) {
        if (rawKey.startsWith("_")) continue; // skip control fields like _gotcha, _subject, _next
        if (fieldCount >= MAX_FIELDS_PER_SUBMISSION) break;

        const cleanKey = sanitizeControlChars(String(rawKey || "")).trim().slice(0, MAX_FIELD_NAME_LEN);
        if (!cleanKey) continue;

        let formattedVal = "";
        if (Array.isArray(rawVal)) {
          formattedVal = rawVal.map((v) => String(v ?? "")).join(", ");
        } else if (rawVal !== null && typeof rawVal === "object") {
          formattedVal = JSON.stringify(rawVal);
        } else {
          formattedVal = String(rawVal ?? "");
        }

        const cleanVal = sanitizeControlChars(formattedVal).trim().slice(0, MAX_FIELD_VALUE_LEN);
        if (cleanVal.length > 0) {
          fields[cleanKey] = cleanVal;
          fieldCount++;
        }
      }

      if (!formConfig.allowText && Object.keys(fields).length > 0) {
        return res.status(400).json({
          ok: false,
          error: "Este formulário está configurado para não aceitar campos de texto.",
        });
      }

      // Validate uploaded files via magic bytes
      const incomingFiles = Array.isArray((req as Request & { files?: Express.Multer.File[] }).files)
        ? ((req as Request & { files?: Express.Multer.File[] }).files as Express.Multer.File[])
        : [];

      const validatedFiles: Array<{
        meta: StoredSubmissionFile;
        buffer: Buffer;
      }> = [];

      for (const file of incomingFiles) {
        if (!file || !file.buffer || file.buffer.length === 0) continue;

        const detected = detectAllowedFileMagic(file.buffer);
        if (!detected) {
          return res.status(400).json({
            ok: false,
            error: `Tipo de ficheiro não permitido (${sanitizeOriginalFilename(file.originalname)}). Apenas são aceites imagens (JPG, PNG, WEBP, GIF) e PDFs.`,
          });
        }

        if (detected.kind === "image" && !formConfig.allowImages) {
          return res.status(400).json({
            ok: false,
            error: "Este formulário não tem o envio de imagens ativado.",
          });
        }

        if (detected.kind === "pdf" && !formConfig.allowPdfs) {
          return res.status(400).json({
            ok: false,
            error: "Este formulário não tem o envio de PDFs ativado.",
          });
        }

        const fileId = `fil_${crypto.randomBytes(8).toString("hex")}`;
        const storedName = `${fileId}${detected.ext}`;

        validatedFiles.push({
          meta: {
            id: fileId,
            fieldName: sanitizeControlChars(String(file.fieldname || "ficheiro")).slice(0, 60) || "ficheiro",
            originalName: sanitizeOriginalFilename(file.originalname),
            storedName,
            kind: detected.kind,
            mimeType: detected.mimeType,
            size: file.buffer.length,
          },
          buffer: file.buffer,
        });
      }

      if (Object.keys(fields).length === 0 && validatedFiles.length === 0) {
        return res.status(400).json({
          ok: false,
          error: "A submissão está vazia. Envie pelo menos um campo de texto ou ficheiro válido.",
        });
      }

      // Persist files safely inside confined form upload directory
      const formUploadDir = resolveSafeSubpath(UPLOADS_DIR, formKey);
      if (validatedFiles.length > 0 && !fs.existsSync(formUploadDir)) {
        fs.mkdirSync(formUploadDir, { recursive: true });
      }

      for (const vf of validatedFiles) {
        const destPath = resolveSafeSubpath(formUploadDir, vf.meta.storedName);
        fs.writeFileSync(destPath, vf.buffer);
      }

      const submission: StoredSubmission = {
        id: `sub_${crypto.randomBytes(8).toString("hex")}`,
        formKey,
        projectId: formConfig.projectId,
        createdAt: new Date().toISOString(),
        read: false,
        origin: String(req.headers.origin || req.headers.referer || "").slice(0, 200),
        fields,
        files: validatedFiles.map((vf) => vf.meta),
      };

      submission.emailForwarding = await forwardSubmissionByEmail(
        formConfig,
        submission,
        validatedFiles
      );

      const existing = readSubmissions(formKey);
      existing.unshift(submission);
      writeSubmissions(formKey, existing.slice(0, 500));

      if (wantsJsonResponse(req)) {
        return res.status(200).json({
          ok: true,
          id: submission.id,
          emailForwarded: submission.emailForwarding?.status === "sent",
          emailStatus: submission.emailForwarding?.status || "unknown",
          message: "Submissão recebida com sucesso.",
        });
      }

      const safeRedirect = isSafeHttpUrl(formConfig.redirectUrl);
      if (safeRedirect) {
        return res.redirect(303, safeRedirect);
      }

      res.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'"
      );
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      return res.status(200).send(`<!DOCTYPE html>
<html lang="pt">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Formulário enviado</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#0b0b0e; color:#f4f4f5; display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px; }
    .card { max-width:420px; width:100%; background:#141418; border:1px solid rgba(255,255,255,0.1); border-radius:20px; padding:32px; text-align:center; }
    .badge { width:44px; height:44px; margin:0 auto 16px; border-radius:12px; background:rgba(16,185,129,0.15); border:1px solid rgba(16,185,129,0.35); color:#34d399; display:flex; align-items:center; justify-content:center; font-size:20px; font-weight:700; }
    h1 { margin:0 0 8px; font-size:20px; font-weight:700; }
    p { margin:0; font-size:14px; color:#a1a1aa; line-height:1.5; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">&#10003;</div>
    <h1>Submissão enviada</h1>
    <p>Obrigado! Os dados enviados para <strong>${escapeHtml(formConfig.clientName)}</strong> foram recebidos com sucesso.</p>
  </div>
</body>
</html>`);
    }
  );

  // Authenticated CRM routes
  app.get("/api/forms/email-status", requireFirebaseUser, (_req, res) => {
    const smtp = getSmtpConfig();
    return res.json({
      ok: true,
      configured: Boolean(smtp),
      from: smtp?.from || undefined,
    });
  });

  app.post("/api/forms/sync", requireFirebaseUser, (req, res) => {
    const incoming = Array.isArray(req.body?.forms) ? req.body.forms : [];
    const registry = readRegistry();

    for (const item of incoming) {
      const formKey = String(item?.formKey || "").trim();
      const projectId = String(item?.projectId || "").trim();
      const serviceType = String(item?.serviceType || "").trim();

      if (!FORM_KEY_REGEX.test(formKey) || !projectId) continue;

      if (!isWebsiteGoogleService(serviceType)) {
        if (registry[formKey]) {
          registry[formKey].enabled = false;
          registry[formKey].updatedAt = new Date().toISOString();
        }
        continue;
      }

      const validRecipients = parseValidRecipientEmails(
        typeof item?.recipientEmail === "string" ? item.recipientEmail : ""
      );

      registry[formKey] = {
        formKey,
        projectId,
        clientName: String(item?.clientName || "Cliente").trim().slice(0, 120),
        serviceType,
        enabled: Boolean(item?.enabled),
        recipientEmail: validRecipients.join(", "),
        emailSubject:
          typeof item?.emailSubject === "string"
            ? item.emailSubject.replace(/[\r\n]/g, " ").trim().slice(0, 180)
            : "",
        allowText: item?.allowText !== false,
        allowImages: item?.allowImages !== false,
        allowPdfs: item?.allowPdfs !== false,
        redirectUrl: isSafeHttpUrl(item?.redirectUrl),
        updatedAt: new Date().toISOString(),
      };
    }

    writeRegistry(registry);
    return res.json({ ok: true, count: Object.keys(registry).length });
  });

  app.post(
    "/api/forms/:formKey/submissions/:submissionId/resend",
    requireFirebaseUser,
    async (req, res) => {
      const formKey = String(req.params.formKey || "").trim();
      const submissionId = String(req.params.submissionId || "").trim();
      if (!FORM_KEY_REGEX.test(formKey) || !SAFE_ID_REGEX.test(submissionId)) {
        return res.status(400).json({ error: "Identificador inválido." });
      }

      const registry = readRegistry();
      const formConfig = registry[formKey];
      if (!formConfig || !isWebsiteGoogleService(formConfig.serviceType)) {
        return res.status(404).json({ error: "Formulário não encontrado." });
      }

      const items = readSubmissions(formKey);
      const idx = items.findIndex((s) => s.id === submissionId);
      if (idx === -1) {
        return res.status(404).json({ error: "Submissão não encontrada." });
      }

      const status = await forwardSubmissionByEmail(formConfig, items[idx]);
      items[idx] = { ...items[idx], emailForwarding: status };
      writeSubmissions(formKey, items);

      return res.json({ ok: true, emailForwarding: status });
    }
  );

  app.get("/api/forms/summary", requireFirebaseUser, (_req, res) => {
    const registry = readRegistry();
    const counts: Record<
      string,
      { total: number; unread: number; lastSubmittedAt?: string }
    > = {};

    for (const formKey of Object.keys(registry)) {
      if (!FORM_KEY_REGEX.test(formKey)) continue;
      const items = readSubmissions(formKey);
      counts[formKey] = {
        total: items.length,
        unread: items.filter((s) => !s.read).length,
        lastSubmittedAt: items[0]?.createdAt,
      };
    }

    return res.json({ ok: true, counts });
  });

  app.get("/api/forms/:formKey/submissions", requireFirebaseUser, (req, res) => {
    const formKey = String(req.params.formKey || "").trim();
    if (!FORM_KEY_REGEX.test(formKey)) {
      return res.status(400).json({ error: "Identificador de formulário inválido." });
    }
    const submissions = readSubmissions(formKey);
    return res.json({ ok: true, submissions });
  });

  app.patch(
    "/api/forms/:formKey/submissions/:submissionId/read",
    requireFirebaseUser,
    (req, res) => {
      const formKey = String(req.params.formKey || "").trim();
      const submissionId = String(req.params.submissionId || "").trim();
      if (!FORM_KEY_REGEX.test(formKey) || !SAFE_ID_REGEX.test(submissionId)) {
        return res.status(400).json({ error: "Identificador inválido." });
      }

      const items = readSubmissions(formKey);
      let updated = false;
      const next = items.map((s) => {
        if (s.id === submissionId) {
          updated = true;
          return { ...s, read: true };
        }
        return s;
      });

      if (updated) {
        writeSubmissions(formKey, next);
      }

      return res.json({ ok: true });
    }
  );

  app.delete(
    "/api/forms/:formKey/submissions/:submissionId",
    requireFirebaseUser,
    (req, res) => {
      const formKey = String(req.params.formKey || "").trim();
      const submissionId = String(req.params.submissionId || "").trim();
      if (!FORM_KEY_REGEX.test(formKey) || !SAFE_ID_REGEX.test(submissionId)) {
        return res.status(400).json({ error: "Identificador inválido." });
      }

      const items = readSubmissions(formKey);
      const target = items.find((s) => s.id === submissionId);
      if (!target) {
        return res.status(404).json({ error: "Submissão não encontrada." });
      }

      const formUploadDir = resolveSafeSubpath(UPLOADS_DIR, formKey);
      for (const f of target.files || []) {
        try {
          const safeStored = path.basename(f.storedName);
          const filePath = resolveSafeSubpath(formUploadDir, safeStored);
          if (fs.existsSync(filePath)) {
            fs.unlinkSync(filePath);
          }
        } catch {
          // ignore cleanup failure
        }
      }

      const remaining = items.filter((s) => s.id !== submissionId);
      writeSubmissions(formKey, remaining);
      return res.json({ ok: true });
    }
  );

  app.get(
    "/api/forms/:formKey/files/:fileId",
    requireFirebaseUser,
    (req, res) => {
      const formKey = String(req.params.formKey || "").trim();
      const fileId = String(req.params.fileId || "").trim();
      if (!FORM_KEY_REGEX.test(formKey) || !SAFE_ID_REGEX.test(fileId)) {
        return res.status(400).json({ error: "Ficheiro inválido." });
      }

      const items = readSubmissions(formKey);
      let fileMeta: StoredSubmissionFile | undefined;
      for (const s of items) {
        const match = (s.files || []).find((f) => f.id === fileId);
        if (match) {
          fileMeta = match;
          break;
        }
      }

      if (!fileMeta) {
        return res.status(404).json({ error: "Ficheiro não encontrado." });
      }

      const formUploadDir = resolveSafeSubpath(UPLOADS_DIR, formKey);
      const filePath = resolveSafeSubpath(
        formUploadDir,
        path.basename(fileMeta.storedName)
      );

      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ error: "Ficheiro não encontrado no servidor." });
      }

      const isDownload = req.query.download === "1";
      const safeName = sanitizeOriginalFilename(fileMeta.originalName);
      res.setHeader("Content-Type", fileMeta.mimeType || "application/octet-stream");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader(
        "Content-Disposition",
        `${isDownload ? "attachment" : "inline"}; filename="${safeName}"`
      );
      return res.sendFile(filePath);
    }
  );
}
