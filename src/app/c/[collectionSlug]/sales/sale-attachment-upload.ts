// A sale's own files (#2198), as the screens reach them: where the bytes are read, and the upload
// that adds them. Shared by the sale screen's *Attachments* card and the phone's *Sales to do*.

import { postAttachment } from "../shared/post-attachment";
import type { OnProgress } from "../shared/upload-progress";

/** Where a sale's file is read; `thumb` is a picture's thumbnail. */
export function saleAttachmentUrl(collectionId: string, attachmentId: string, thumb = false): string {
  return `/api/collections/${collectionId}/sale-attachments/${attachmentId}${thumb ? "?variant=thumb" : ""}`;
}

/** What sends one file of a batch chosen now to a sale, for `useUploads`. */
export function saleAttachmentUpload(collectionId: string, saleId: string) {
  const url = `/api/collections/${collectionId}/sales/${saleId}/attachments`;
  const now = Date.now();
  return (file: File, onProgress: OnProgress, index: number) =>
    postAttachment(url, file, { chosenAt: now + index, onProgress, failed: `"${file.name}" could not be added.` });
}
