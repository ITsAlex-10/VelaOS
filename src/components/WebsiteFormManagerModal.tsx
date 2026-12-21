import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Inbox,
  Link2,
  Loader2,
  Mail,
  RefreshCw,
  Send,
  Trash2,
  Type,
  X,
} from "lucide-react";
import { Button, Input, Modal } from "./UI";
import { cn } from "../lib/utils";
import { WebsiteFormConfig } from "../types";
import {
  deleteFormSubmission,
  fetchFormEmailStatus,
  fetchFormSubmissions,
  fetchProtectedFormFileBlobUrl,
  formatFileSize,
  FormSubmission,
  FormSubmissionFile,
  getFormEndpointUrl,
  markFormSubmissionRead,
  normalizeWebsiteFormConfig,
  resendFormSubmissionEmail,
  ServerEmailStatus,
} from "../lib/websiteForms";

interface WebsiteFormManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  projectName: string;
  defaultRecipientEmail?: string;
  initialConfig?: WebsiteFormConfig;
  initialTab?: "config" | "submissions";
  onSaveConfig: (nextConfig: WebsiteFormConfig) => Promise<void> | void;
  onSubmissionsChanged?: () => void;
}

const ProtectedImageThumbnail: React.FC<{
  formKey: string;
  file: FormSubmissionFile;
  onPreview: (url: string, file: FormSubmissionFile) => void;
  onDownload: (file: FormSubmissionFile) => void;
}> = ({ formKey, file, onPreview, onDownload }) => {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setLoading(true);
    setFailed(false);

    fetchProtectedFormFileBlobUrl(formKey, file.id, false)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setThumbUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [formKey, file.id]);

  return (
    <div className="group/img rounded-xl border border-white/[0.08] bg-white/[0.02] overflow-hidden flex flex-col">
      <button
        type="button"
        onClick={() => thumbUrl && onPreview(thumbUrl, file)}
        disabled={!thumbUrl}
        className="relative h-28 w-full bg-black/40 flex items-center justify-center overflow-hidden cursor-pointer disabled:cursor-default"
        title={thumbUrl ? `Pré-visualizar ${file.originalName}` : file.originalName}
      >
        {loading ? (
          <Loader2 size={16} className="text-zinc-500 animate-spin" />
        ) : failed || !thumbUrl ? (
          <ImageIcon size={20} className="text-zinc-600" />
        ) : (
          <img
            src={thumbUrl}
            alt={file.originalName}
            className="w-full h-full object-cover group-hover/img:scale-105 transition-transform duration-200"
          />
        )}
      </button>
      <div className="px-2.5 py-2 flex items-center justify-between gap-2 border-t border-white/[0.06]">
        <div className="min-w-0">
          <p className="text-[11px] font-medium text-zinc-200 truncate">
            {file.originalName}
          </p>
          <p className="text-[10px] text-zinc-500 tabular-nums">
            {formatFileSize(file.size)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onDownload(file)}
          title="Descarregar imagem"
          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0"
        >
          <Download size={13} />
        </button>
      </div>
    </div>
  );
};

export const WebsiteFormManagerModal: React.FC<WebsiteFormManagerModalProps> = ({
  isOpen,
  onClose,
  projectName,
  defaultRecipientEmail,
  initialConfig,
  initialTab = "config",
  onSaveConfig,
  onSubmissionsChanged,
}) => {
  const [activeTab, setActiveTab] = useState<"config" | "submissions">(initialTab);
  const [draft, setDraft] = useState<WebsiteFormConfig>(() =>
    normalizeWebsiteFormConfig(initialConfig, defaultRecipientEmail)
  );
  const [copiedEndpoint, setCopiedEndpoint] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [emailStatus, setEmailStatus] = useState<ServerEmailStatus | null>(null);

  // Submissions inbox state
  const [submissions, setSubmissions] = useState<FormSubmission[]>([]);
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);
  const [deletingSubmissionId, setDeletingSubmissionId] = useState<string | null>(null);
  const [resendingSubmissionId, setResendingSubmissionId] = useState<string | null>(null);
  const [previewImage, setPreviewImage] = useState<{
    url: string;
    name: string;
  } | null>(null);
  const [openingFileId, setOpeningFileId] = useState<string | null>(null);

  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraft(normalizeWebsiteFormConfig(initialConfig, defaultRecipientEmail));
      setActiveTab(initialTab);
      setSaveMessage(null);
      setPreviewImage(null);
      fetchFormEmailStatus()
        .then(setEmailStatus)
        .catch(() => setEmailStatus({ configured: false }));
    }
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [isOpen, initialConfig, defaultRecipientEmail, initialTab]);

  const loadSubmissions = async (formKey: string) => {
    setLoadingSubmissions(true);
    setSubmissionsError(null);
    try {
      const list = await fetchFormSubmissions(formKey);
      setSubmissions(list);
    } catch (err: any) {
      setSubmissionsError(err?.message || "Erro ao carregar submissões.");
    } finally {
      setLoadingSubmissions(false);
    }
  };

  useEffect(() => {
    if (isOpen && draft.formKey) {
      loadSubmissions(draft.formKey);
    }
  }, [isOpen, draft.formKey]);

  const endpointUrl = useMemo(
    () => getFormEndpointUrl(draft.formKey),
    [draft.formKey]
  );

  const unreadCount = useMemo(
    () => submissions.filter((s) => !s.read).length,
    [submissions]
  );

  const handleCopyEndpoint = async () => {
    try {
      await navigator.clipboard.writeText(endpointUrl);
      setCopiedEndpoint(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedEndpoint(false), 1800);
    } catch {
      // ignore clipboard error
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSaveMessage(null);
    try {
      const normalized = normalizeWebsiteFormConfig(
        {
          ...draft,
          updatedAt: new Date().toISOString(),
        },
        defaultRecipientEmail
      );
      await onSaveConfig(normalized);
      setDraft(normalized);
      setSaveMessage("Ligação e email destinatário guardados com sucesso.");
    } catch (err: any) {
      setSaveMessage(err?.message || "Erro ao guardar configuração.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleMarkRead = async (submissionId: string) => {
    try {
      await markFormSubmissionRead(draft.formKey, submissionId);
      setSubmissions((prev) =>
        prev.map((s) => (s.id === submissionId ? { ...s, read: true } : s))
      );
      onSubmissionsChanged?.();
    } catch {
      // ignore
    }
  };

  const handleResendEmail = async (submissionId: string) => {
    setResendingSubmissionId(submissionId);
    setSubmissionsError(null);
    try {
      const forwarding = await resendFormSubmissionEmail(
        draft.formKey,
        submissionId
      );
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === submissionId ? { ...s, emailForwarding: forwarding } : s
        )
      );
      if (forwarding.status === "not_configured") {
        setSubmissionsError(
          "O servidor SMTP ainda não está configurado nas variáveis de ambiente (SMTP_HOST, SMTP_USER, SMTP_PASS) do servidor onde o CRM está publicado."
        );
      } else if (forwarding.status === "no_recipient") {
        setSubmissionsError(
          "Defina primeiro o email do cliente destinatário no separador Endpoint & Email."
        );
      } else if (forwarding.status === "failed") {
        setSubmissionsError(
          `Falha no envio SMTP: ${forwarding.error || "verifique as credenciais e a porta SMTP."}`
        );
      }
    } catch (err: any) {
      setSubmissionsError(err?.message || "Erro ao reenviar email.");
    } finally {
      setResendingSubmissionId(null);
    }
  };

  const handleDeleteSubmission = async (submissionId: string) => {
    setDeletingSubmissionId(submissionId);
    try {
      await deleteFormSubmission(draft.formKey, submissionId);
      setSubmissions((prev) => prev.filter((s) => s.id !== submissionId));
      onSubmissionsChanged?.();
    } catch (err: any) {
      setSubmissionsError(err?.message || "Erro ao eliminar submissão.");
    } finally {
      setDeletingSubmissionId(null);
    }
  };

  const handleDownloadFile = async (file: FormSubmissionFile) => {
    setOpeningFileId(file.id);
    try {
      const blobUrl = await fetchProtectedFormFileBlobUrl(
        draft.formKey,
        file.id,
        true
      );
      const a = document.createElement("a");
      a.href = blobUrl;
      a.download = file.originalName || "ficheiro";
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch {
      setSubmissionsError("Não foi possível descarregar o ficheiro.");
    } finally {
      setOpeningFileId(null);
    }
  };

  const handleOpenPdfInTab = async (file: FormSubmissionFile) => {
    setOpeningFileId(file.id);
    try {
      const blobUrl = await fetchProtectedFormFileBlobUrl(
        draft.formKey,
        file.id,
        false
      );
      window.open(blobUrl, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    } catch {
      setSubmissionsError("Não foi possível abrir o PDF.");
    } finally {
      setOpeningFileId(null);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Formulário Web · Reencaminhamento"
      subtitle={`${projectName} · Website & Perfil Google`}
      size="2xl"
    >
      <div className="space-y-5">
        {/* Top Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-1 bg-white/[0.03] p-1 rounded-xl border border-white/[0.07]">
            <button
              type="button"
              onClick={() => setActiveTab("config")}
              className={cn(
                "inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0",
                activeTab === "config"
                  ? "bg-vela-red text-white shadow-sm"
                  : "text-zinc-400 hover:text-white hover:bg-white/[0.05]"
              )}
            >
              <Link2 size={14} />
              <span>Endpoint &amp; Email</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("submissions")}
              className={cn(
                "inline-flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap shrink-0 tabular-nums",
                activeTab === "submissions"
                  ? "bg-vela-red text-white shadow-sm"
                  : "text-zinc-400 hover:text-white hover:bg-white/[0.05]"
              )}
            >
              <Inbox size={14} />
              <span>Submissões ({submissions.length})</span>
              {unreadCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                  {unreadCount} novas
                </span>
              )}
            </button>
          </div>

          <span
            className={cn(
              "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap",
              draft.enabled
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-400"
                : "bg-zinc-500/10 border-zinc-500/25 text-zinc-400"
            )}
          >
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full",
                draft.enabled ? "bg-emerald-400" : "bg-zinc-500"
              )}
            />
            {draft.enabled ? "Endpoint Ativo" : "Endpoint Desativado"}
          </span>
        </div>

        {activeTab === "config" ? (
          <form onSubmit={handleSave} className="space-y-6">
            {/* Endpoint URL Box */}
            <div className="p-4 rounded-2xl bg-white/[0.025] border border-white/[0.08] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-[0.18em] text-zinc-400">
                  Endpoint de Ligação para o Website (POST)
                </span>
                <span className="text-[11px] text-zinc-500 font-mono">
                  {draft.formKey}
                </span>
              </div>
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="flex-1 bg-black/40 border border-white/[0.08] rounded-xl px-3.5 py-2.5 text-xs font-mono text-zinc-200 overflow-x-auto whitespace-nowrap">
                  {endpointUrl}
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleCopyEndpoint}
                  className="shrink-0"
                >
                  {copiedEndpoint ? (
                    <>
                      <Check size={14} className="text-emerald-400" />
                      <span>Copiado</span>
                    </>
                  ) : (
                    <>
                      <Copy size={14} />
                      <span>Copiar Endpoint</span>
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-zinc-500">
                Ligue o formulário do site do cliente a este URL (<span className="font-mono text-zinc-400">method=&quot;POST&quot;</span> com suporte para <span className="font-mono text-zinc-400">multipart/form-data</span> e JSON). Tudo o que for preenchido será guardado aqui e reencaminhado para o email do cliente.
              </p>
              {typeof window !== "undefined" &&
                window.location.hostname.startsWith("ais-dev-") && (
                  <div className="mt-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-[11px] text-amber-200 leading-relaxed">
                    <AlertCircle size={14} className="text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      Está a visualizar a app no endereço privado de desenvolvimento (<span className="font-mono">ais-dev-*</span>), que bloqueia pedidos de sites externos. Publique esta aplicação e abra o CRM pelo URL público final para copiar o Endpoint público.
                    </span>
                  </div>
                )}
            </div>

            {/* Client Recipient Email & Forwarding Config */}
            <div className="space-y-4 p-4 rounded-2xl bg-white/[0.02] border border-white/[0.08]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-[10px] font-black uppercase tracking-[0.18em] text-zinc-400">
                  Reencaminhamento para o Email do Cliente
                </h4>
                {emailStatus && (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 text-[11px] font-medium",
                      emailStatus.configured
                        ? "text-emerald-400"
                        : "text-amber-400"
                    )}
                  >
                    {emailStatus.configured ? (
                      <>
                        <Check size={12} />
                        <span>
                          Envio automático ativo
                          {emailStatus.from ? ` (${emailStatus.from})` : ""}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertCircle size={12} />
                        <span>Servidor SMTP por configurar nas variáveis de ambiente</span>
                      </>
                    )}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Email do Cliente (Destinatário)"
                  type="text"
                  placeholder="cliente@empresa.pt"
                  value={draft.recipientEmail || ""}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      recipientEmail: e.target.value,
                    }))
                  }
                  icon={<Mail size={14} />}
                  required
                />

                <Input
                  label="Assunto do Email (Opcional)"
                  type="text"
                  placeholder={`Novo formulário recebido — ${projectName}`}
                  value={draft.emailSubject || ""}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      emailSubject: e.target.value,
                    }))
                  }
                />
              </div>

              <p className="text-[11px] text-zinc-500">
                Pode indicar vários emails separados por vírgula. Os campos preenchidos, imagens e PDFs são enviados em anexo, com resposta direta (Reply-To) para o email do visitante quando preenchido.
              </p>
            </div>

            {/* Accepted Content Types */}
            <div className="space-y-3">
              <h4 className="text-[10px] font-black uppercase tracking-[0.18em] text-zinc-400">
                Dados Aceites do Website
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {[
                  {
                    key: "allowText" as const,
                    label: "Campos de Texto",
                    desc: "Nome, email, mensagem, etc.",
                    icon: Type,
                  },
                  {
                    key: "allowImages" as const,
                    label: "Imagens",
                    desc: "JPG, PNG, WEBP, GIF (máx. 10 MB)",
                    icon: ImageIcon,
                  },
                  {
                    key: "allowPdfs" as const,
                    label: "Documentos PDF",
                    desc: "Ficheiros .pdf (máx. 10 MB)",
                    icon: FileText,
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  const active = draft[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({
                          ...prev,
                          [item.key]: !prev[item.key],
                        }))
                      }
                      aria-pressed={active}
                      className={cn(
                        "flex items-start gap-3 p-3.5 rounded-xl border text-left transition-all cursor-pointer",
                        active
                          ? "bg-vela-red/10 border-vela-red/35 text-white"
                          : "bg-white/[0.02] border-white/[0.07] text-zinc-400 hover:text-white hover:border-white/20"
                      )}
                    >
                      <div
                        className={cn(
                          "w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 mt-0.5",
                          active
                            ? "bg-vela-red/20 border-vela-red/40 text-vela-red"
                            : "bg-white/[0.03] border-white/[0.08] text-zinc-500"
                        )}
                      >
                        <Icon size={15} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold truncate">{item.label}</p>
                        <p className="text-[11px] text-zinc-500 mt-0.5">
                          {item.desc}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional Redirect URL */}
            <Input
              label="URL de Redirecionamento após envio HTML (Opcional)"
              type="url"
              placeholder="https://site-do-cliente.pt/obrigado"
              value={draft.redirectUrl || ""}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, redirectUrl: e.target.value }))
              }
            />

            {saveMessage && (
              <p className="text-xs text-emerald-400 font-medium">
                {saveMessage}
              </p>
            )}

            <div className="pt-4 border-t border-white/[0.06] flex items-center justify-end gap-3">
              <Button type="button" variant="secondary" onClick={onClose}>
                Fechar
              </Button>
              <Button type="submit" disabled={isSaving}>
                {isSaving ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    <span>A guardar...</span>
                  </>
                ) : (
                  <span>Guardar Configuração</span>
                )}
              </Button>
            </div>
          </form>
        ) : (
          /* Submissions Inbox Tab */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-zinc-400">
                Submissões recebidas do website e estado do reencaminhamento para o email do cliente.
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() => loadSubmissions(draft.formKey)}
                disabled={loadingSubmissions}
                className="py-1.5 px-3"
              >
                <RefreshCw
                  size={13}
                  className={cn(loadingSubmissions && "animate-spin")}
                />
                <span>Atualizar</span>
              </Button>
            </div>

            {submissionsError && (
              <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-300">
                {submissionsError}
              </div>
            )}

            {loadingSubmissions && submissions.length === 0 ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-500">
                <Loader2 size={22} className="animate-spin text-vela-red" />
                <span className="text-xs">A carregar submissões...</span>
              </div>
            ) : submissions.length === 0 ? (
              <div className="py-14 px-6 flex flex-col items-center justify-center text-center border border-dashed border-white/[0.08] rounded-2xl bg-white/[0.01]">
                <Inbox size={30} strokeWidth={1.3} className="text-zinc-600 mb-2.5" />
                <p className="text-xs font-semibold text-zinc-300">
                  Ainda não existem submissões recebidas
                </p>
                <p className="text-[11px] text-zinc-500 max-w-md mt-1">
                  Ligue o formulário do site do cliente ao endpoint configurado no separador anterior.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {submissions.map((sub) => {
                  const imageFiles = (sub.files || []).filter(
                    (f) => f.kind === "image"
                  );
                  const pdfFiles = (sub.files || []).filter(
                    (f) => f.kind === "pdf"
                  );
                  const fieldEntries = Object.entries(sub.fields || {});
                  const fw = sub.emailForwarding;

                  return (
                    <div
                      key={sub.id}
                      className={cn(
                        "p-4 rounded-2xl border space-y-3.5 transition-colors",
                        sub.read
                          ? "bg-white/[0.02] border-white/[0.07]"
                          : "bg-vela-red/[0.04] border-vela-red/25"
                      )}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                        <div className="flex items-center gap-2.5 flex-wrap">
                          {!sub.read && (
                            <span className="px-2 py-0.5 rounded bg-vela-red/20 border border-vela-red/30 text-[10px] font-bold uppercase tracking-wider text-vela-red">
                              Nova
                            </span>
                          )}
                          <span className="text-xs font-semibold text-white tabular-nums">
                            {new Date(sub.createdAt).toLocaleString("pt-PT")}
                          </span>
                          {sub.origin && (
                            <span className="text-[11px] text-zinc-500 truncate max-w-[200px]">
                              · {sub.origin}
                            </span>
                          )}
                          {fw && (
                            <span
                              title={fw.error || fw.recipientEmail || ""}
                              className={cn(
                                "inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-semibold border",
                                fw.status === "sent"
                                  ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                                  : fw.status === "failed"
                                  ? "bg-red-500/10 border-red-500/25 text-red-300"
                                  : "bg-amber-500/10 border-amber-500/25 text-amber-300"
                              )}
                            >
                              <Mail size={10} />
                              {fw.status === "sent"
                                ? `Enviado para ${fw.recipientEmail}`
                                : fw.status === "failed"
                                ? "Falha no reencaminhamento"
                                : fw.status === "no_recipient"
                                ? "Sem email destinatário"
                                : "SMTP por configurar"}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleResendEmail(sub.id)}
                            disabled={resendingSubmissionId === sub.id}
                            title="Reenviar esta submissão para o email do cliente"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-zinc-200 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          >
                            {resendingSubmissionId === sub.id ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Send size={11} className="text-sky-400" />
                            )}
                            <span>Reenviar Email</span>
                          </button>
                          {!sub.read && (
                            <button
                              type="button"
                              onClick={() => handleMarkRead(sub.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-zinc-300 cursor-pointer whitespace-nowrap"
                            >
                              <Check size={12} className="text-emerald-400" />
                              <span>Marcar lida</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleDeleteSubmission(sub.id)}
                            disabled={deletingSubmissionId === sub.id}
                            title="Eliminar submissão"
                            className="p-1.5 rounded-lg text-zinc-400 hover:text-red-400 hover:bg-red-500/10 border border-transparent hover:border-red-500/20 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {deletingSubmissionId === sub.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Trash2 size={13} />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* Text Fields */}
                      {fieldEntries.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {fieldEntries.map(([key, value]) => (
                            <div
                              key={key}
                              className="p-3 rounded-xl bg-black/30 border border-white/[0.06] space-y-1"
                            >
                              <p className="text-[10px] font-black uppercase tracking-wider text-zinc-500">
                                {key}
                              </p>
                              <p className="text-xs text-zinc-100 whitespace-pre-wrap break-words">
                                {value}
                              </p>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Attached Images */}
                      {imageFiles.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[10px] font-black uppercase tracking-wider text-zinc-400">
                            Imagens ({imageFiles.length})
                          </p>
                          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                            {imageFiles.map((file) => (
                              <ProtectedImageThumbnail
                                key={file.id}
                                formKey={draft.formKey}
                                file={file}
                                onPreview={(url, f) =>
                                  setPreviewImage({ url, name: f.originalName })
                                }
                                onDownload={handleDownloadFile}
                              />
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Attached PDFs */}
                      {pdfFiles.length > 0 && (
                        <div className="space-y-2">
                          <p className="text-[10px] font-black uppercase tracking-wider text-zinc-400">
                            PDFs ({pdfFiles.length})
                          </p>
                          <div className="space-y-2">
                            {pdfFiles.map((file) => (
                              <div
                                key={file.id}
                                className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-black/30 border border-white/[0.07]"
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div className="w-8 h-8 rounded-lg bg-red-500/10 border border-red-500/25 flex items-center justify-center text-red-400 shrink-0">
                                    <FileText size={15} />
                                  </div>
                                  <div className="min-w-0">
                                    <p className="text-xs font-semibold text-white truncate">
                                      {file.originalName}
                                    </p>
                                    <p className="text-[10px] text-zinc-500 tabular-nums">
                                      {formatFileSize(file.size)} · Campo: {file.fieldName}
                                    </p>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleOpenPdfInTab(file)}
                                    disabled={openingFileId === file.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-zinc-200 cursor-pointer"
                                  >
                                    <ExternalLink size={12} />
                                    <span>Abrir PDF</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleDownloadFile(file)}
                                    disabled={openingFileId === file.id}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] font-semibold text-zinc-200 cursor-pointer"
                                  >
                                    <Download size={12} />
                                    <span>Descarregar</span>
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Lightbox Image Preview */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl max-h-[85vh] bg-[#141418] border border-white/15 rounded-2xl overflow-hidden shadow-2xl flex flex-col"
          >
            <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-white/10">
              <span className="text-xs font-semibold text-white truncate">
                {previewImage.name}
              </span>
              <button
                type="button"
                onClick={() => setPreviewImage(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10"
              >
                <X size={16} />
              </button>
            </div>
            <div className="p-3 bg-black/50 flex items-center justify-center overflow-auto">
              <img
                src={previewImage.url}
                alt={previewImage.name}
                className="max-h-[72vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};
