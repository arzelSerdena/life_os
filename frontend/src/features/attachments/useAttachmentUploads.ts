import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { confirmAttachment, presignAttachment } from "../../client/sdk.gen";
import { errorMessage } from "../../errors";
import { contentType, uploadName, uploadProblem } from "./attachments";

/** One file on its way up: its share sent so far (0–1), or why it failed. */
export type Upload = { key: string; name: string; progress: number; error: string | null };

/** Sends the bytes to the signed URL, reporting progress (fetch can't report it). */
function sendFile(
  upload: { url: string; method: string; headers: Record<string, string> },
  file: Blob,
  onProgress: (share: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open(upload.method, upload.url);
    for (const [name, value] of Object.entries(upload.headers)) {
      request.setRequestHeader(name, value);
    }
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    request.onload = () =>
      request.status >= 200 && request.status < 300
        ? resolve()
        : reject(new Error("The upload was refused. Try again."));
    request.onerror = () => reject(new Error("The upload didn't go through. Try again."));
    request.send(file);
  });
}

let nextKey = 0;

/**
 * Uploads files to a task: each is checked for size, then presigned, sent straight to
 * storage with progress, and confirmed. Finished uploads leave the list; failed ones stay
 * with their reason until dismissed.
 */
export function useAttachmentUploads(taskId: string) {
  const queryClient = useQueryClient();
  const [uploads, setUploads] = useState<Upload[]>([]);
  const patch = (key: string, changes: Partial<Upload>) =>
    setUploads((old) => old.map((item) => (item.key === key ? { ...item, ...changes } : item)));

  const uploadOne = async (file: File, pasted: boolean) => {
    const key = `upload-${nextKey++}`;
    const name = uploadName(file, pasted, new Date());
    const problem = uploadProblem({ name, size: file.size });
    setUploads((old) => [...old, { key, name, progress: 0, error: problem }]);
    if (problem) return;
    try {
      const { data } = await presignAttachment({
        body: { task_id: taskId, filename: name, content_type: contentType(file), size: file.size },
        throwOnError: true,
      });
      await sendFile(data.upload, file, (progress) => patch(key, { progress }));
      await confirmAttachment({
        path: { attachment_id: data.attachment.id },
        throwOnError: true,
      });
      setUploads((old) => old.filter((item) => item.key !== key));
    } catch (failure) {
      patch(key, { error: failure instanceof Error ? failure.message : errorMessage(failure) });
    }
  };

  const upload = async (files: Iterable<File>, { pasted = false } = {}) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    await Promise.all(list.map((file) => uploadOne(file, pasted)));
    // The task's file list and every card's paperclip.
    await queryClient.invalidateQueries();
  };

  const dismiss = (key: string) => setUploads((old) => old.filter((item) => item.key !== key));

  return { uploads, upload, dismiss };
}
