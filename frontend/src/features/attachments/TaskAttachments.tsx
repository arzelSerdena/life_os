import { Modal } from "@heroui/react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileText, Paperclip, Plus, Trash2, Upload as UploadIcon, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { listTaskAttachmentsOptions } from "../../client/@tanstack/react-query.gen";
import { deleteAttachment } from "../../client/sdk.gen";
import type { AttachmentRead } from "../../client/types.gen";
import { IconButton } from "../../components/IconButton";
import { QueryError } from "../../components/QueryError";
import { isPendingDelete, usePendingDeletes } from "../../stores/pendingDeleteStore";
import { useDeleteWithUndo } from "../deleting/UndoToast";
import { draggingFiles, formatBytes } from "./attachments";
import { type Upload, useAttachmentUploads } from "./useAttachmentUploads";

const ROW_BUTTON =
  "grid size-6 shrink-0 place-items-center rounded-(--radius-6) text-(--text-tertiary) outline-none hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)";

/**
 * A task's files in the detail panel: image thumbnails (click for a larger view), then one
 * compact row per other file. Files come in by Add file, by dropping them anywhere on the
 * panel, or by pasting (Ctrl V) while the panel has focus. Each upload shows its progress;
 * one over 10 MB is refused at once with the reason.
 */
export function TaskAttachments({
  taskId,
  readOnly = false,
}: {
  taskId: string;
  readOnly?: boolean;
}) {
  const query = useQuery(listTaskAttachmentsOptions({ path: { task_id: taskId } }));
  const { uploads, upload, dismiss } = useAttachmentUploads(taskId);
  const deleteWithUndo = useDeleteWithUndo();
  const pending = usePendingDeletes((state) => state.pending);
  const [preview, setPreview] = useState<AttachmentRead | null>(null);
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const section = useRef<HTMLElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const uploadRef = useRef(upload);
  uploadRef.current = upload;

  const files = (query.data ?? []).filter(
    (file) => !isPendingDelete(pending, "attachment", file.id),
  );
  const images = files.filter((file) => file.is_image);
  const others = files.filter((file) => !file.is_image);

  // The whole panel takes dropped files.
  useEffect(() => {
    const aside = section.current?.closest("aside") ?? null;
    setPanel(aside);
    if (!aside || readOnly) return;
    let depth = 0;
    const enter = (event: DragEvent) => {
      if (!event.dataTransfer || !draggingFiles(event.dataTransfer.types)) return;
      event.preventDefault();
      depth += 1;
      setIsDragging(true);
    };
    const over = (event: DragEvent) => {
      if (!event.dataTransfer || !draggingFiles(event.dataTransfer.types)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setIsDragging(false);
    };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer || !draggingFiles(event.dataTransfer.types)) return;
      event.preventDefault();
      depth = 0;
      setIsDragging(false);
      void uploadRef.current(event.dataTransfer.files);
    };
    aside.addEventListener("dragenter", enter);
    aside.addEventListener("dragover", over);
    aside.addEventListener("dragleave", leave);
    aside.addEventListener("drop", drop);
    return () => {
      aside.removeEventListener("dragenter", enter);
      aside.removeEventListener("dragover", over);
      aside.removeEventListener("dragleave", leave);
      aside.removeEventListener("drop", drop);
    };
  }, [readOnly]);

  // Ctrl V with files on the clipboard (a screenshot, a copied file) while the panel, or
  // nothing in particular, has focus. Pasted text is left alone.
  useEffect(() => {
    if (readOnly) return;
    const paste = (event: ClipboardEvent) => {
      const pasted = Array.from(event.clipboardData?.files ?? []);
      if (pasted.length === 0) return;
      const focus = document.activeElement;
      const aside = section.current?.closest("aside");
      if (focus && focus !== document.body && !aside?.contains(focus)) return;
      event.preventDefault();
      void uploadRef.current(pasted, { pasted: true });
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [readOnly]);

  const remove = (file: AttachmentRead) => {
    if (preview?.id === file.id) setPreview(null);
    deleteWithUndo({ kind: "attachment", id: file.id, label: file.filename }, () =>
      deleteAttachment({
        path: { attachment_id: file.id },
        throwOnError: true,
        keepalive: true,
      }),
    );
  };

  const count = files.length;
  return (
    <section ref={section} aria-label="Files" className="mt-3">
      <div className="mb-0.5 flex h-6 items-center gap-1.5">
        <h3 className="type-label text-(--text-tertiary)">Files</h3>
        {count > 0 && (
          <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-(--counter-bg) px-1.5 type-tag font-medium text-(--text-secondary)">
            {count}
          </span>
        )}
        <span className="flex-1" />
        {!readOnly && (
          <button
            type="button"
            onClick={() => picker.current?.click()}
            className="inline-flex h-6 items-center gap-1 rounded-(--radius-6) px-1.5 type-meta text-(--text-secondary) outline-none hover:bg-(--bg-hover) hover:text-(--text-primary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
          >
            <Plus aria-hidden className="size-3.5" strokeWidth={2} />
            Add file
          </button>
        )}
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Choose files to attach"
          onChange={(event) => {
            const chosen = Array.from(event.target.files ?? []);
            event.target.value = "";
            void upload(chosen);
          }}
        />
      </div>

      {query.error && <QueryError error={query.error} />}

      {images.length > 0 && (
        <ul aria-label="Images" className="mb-1.5 flex flex-wrap gap-1.5">
          {images.map((file) => (
            <li key={file.id} className="group relative">
              <button
                type="button"
                aria-label={`Open ${file.filename}`}
                onClick={() => setPreview(file)}
                className="block size-16 overflow-hidden rounded-(--radius-6) border border-(--border-default) bg-(--bg-hover) outline-none focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
              >
                {file.url && (
                  <img src={file.url} alt="" loading="lazy" className="size-full object-cover" />
                )}
              </button>
              {!readOnly && (
                <button
                  type="button"
                  aria-label={`Delete ${file.filename}`}
                  onClick={() => remove(file)}
                  className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border border-(--border-default) bg-(--bg-surface) text-(--text-tertiary) opacity-0 shadow-sm outline-none group-hover:opacity-100 hover:text-(--text-primary) focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
                >
                  <X aria-hidden className="size-3" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {others.length > 0 && (
        <ul aria-label="Other files">
          {others.map((file) => (
            <li key={file.id} className="group flex h-7 items-center gap-2">
              <FileText aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" />
              <a
                href={file.url ?? undefined}
                download={file.filename}
                className="min-w-0 truncate type-body text-(--text-primary) outline-none hover:underline focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
              >
                {file.filename}
              </a>
              <span className="shrink-0 type-meta text-(--text-tertiary) tabular-nums">
                {formatBytes(file.size_bytes)}
              </span>
              <span className="flex-1" />
              {!readOnly && (
                <button
                  type="button"
                  aria-label={`Delete ${file.filename}`}
                  onClick={() => remove(file)}
                  className={`${ROW_BUTTON} opacity-0 group-hover:opacity-100 focus-visible:opacity-100`}
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {uploads.length > 0 && (
        <ul aria-label="Uploads">
          {uploads.map((item) => (
            <UploadRow key={item.key} upload={item} onDismiss={() => dismiss(item.key)} />
          ))}
        </ul>
      )}

      {count === 0 && uploads.length === 0 && !readOnly && (
        <button
          type="button"
          onClick={() => picker.current?.click()}
          className="flex h-8 w-full items-center gap-2 rounded-(--radius-6) border border-dashed border-(--border-default) px-2.5 type-meta text-(--text-tertiary) outline-none hover:border-(--border-strong) hover:text-(--text-secondary) focus-visible:ring-2 focus-visible:ring-(--focus-ring)"
        >
          <Paperclip aria-hidden className="size-3.5" />
          Drop files here, paste, or browse · up to 10 MB
        </button>
      )}

      {panel &&
        isDragging &&
        createPortal(
          <div className="pointer-events-none absolute inset-2 z-40 grid place-items-center rounded-(--radius-12) border-2 border-dashed border-(--accent-solid) bg-(--bg-surface)/85">
            <span className="flex items-center gap-2 type-body font-semibold text-(--accent-text)">
              <UploadIcon aria-hidden className="size-4" />
              Drop to attach
            </span>
          </div>,
          panel,
        )}

      {preview && (
        <Lightbox
          file={preview}
          onClose={() => setPreview(null)}
          onDelete={readOnly ? undefined : () => remove(preview)}
        />
      )}
    </section>
  );
}

function UploadRow({ upload, onDismiss }: { upload: Upload; onDismiss: () => void }) {
  return (
    <li className="flex min-h-7 items-center gap-2 py-0.5">
      <Paperclip aria-hidden className="size-3.5 shrink-0 text-(--text-tertiary)" />
      {upload.error ? (
        <>
          <span role="alert" className="min-w-0 flex-1 type-meta text-(--text-danger)">
            {upload.error}
          </span>
          <button
            type="button"
            aria-label={`Dismiss ${upload.name}`}
            onClick={onDismiss}
            className={ROW_BUTTON}
          >
            <X aria-hidden className="size-3.5" />
          </button>
        </>
      ) : (
        <>
          <span className="min-w-0 truncate type-body text-(--text-secondary)">{upload.name}</span>
          <span className="flex-1" />
          <progress
            aria-label={`Uploading ${upload.name}`}
            value={Math.round(upload.progress * 100)}
            max={100}
            className="h-1 w-20 shrink-0 overflow-hidden rounded-full accent-(--accent-solid) [&::-webkit-progress-bar]:bg-(--bg-hover) [&::-webkit-progress-value]:bg-(--accent-solid)"
          />
        </>
      )}
    </li>
  );
}

/** A larger view of one image, with Download and Delete. */
function Lightbox({
  file,
  onClose,
  onDelete,
}: {
  file: AttachmentRead;
  onClose: () => void;
  onDelete?: () => void;
}) {
  return (
    <Modal.Backdrop
      isOpen
      onOpenChange={(open) => !open && onClose()}
      className="z-50 bg-[rgb(17_24_39/0.6)]"
    >
      <Modal.Container>
        <Modal.Dialog
          aria-label={file.filename}
          className="w-auto max-w-[min(960px,calc(100vw-32px))] gap-0 rounded-(--radius-12) p-0 shadow-(--effect-overlay)"
        >
          <Modal.Header className="flex h-[52px] flex-row items-center gap-2 border-b border-(--border-default) py-0 pr-3 pl-5">
            <Modal.Heading className="min-w-0 flex-1 truncate type-panel-title text-(--text-primary)">
              {file.filename}
            </Modal.Heading>
            <span className="shrink-0 type-meta text-(--text-tertiary)">
              {formatBytes(file.size_bytes)}
            </span>
            {file.url && (
              <a
                href={file.url}
                download={file.filename}
                aria-label="Download"
                title="Download"
                className={ROW_BUTTON}
              >
                <Download aria-hidden className="size-4" />
              </a>
            )}
            {onDelete && (
              <IconButton label="Delete file" size="md" onPress={onDelete}>
                <Trash2 />
              </IconButton>
            )}
            <IconButton label="Close" size="md" onPress={onClose}>
              <X />
            </IconButton>
          </Modal.Header>
          <Modal.Body className="m-0 grid place-items-center bg-(--bg-hover) p-3">
            {file.url && (
              <img
                src={file.url}
                alt={file.filename}
                className="max-h-[calc(100vh-140px)] max-w-full rounded-(--radius-6) object-contain"
              />
            )}
          </Modal.Body>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
