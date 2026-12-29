import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Image as ImageIcon, Lock, Paperclip, ShieldAlert, X } from 'lucide-react';
import {
  addPickedFiles,
  formatAttachmentSize,
  MESSAGE_ATTACHMENT_ACCEPT,
  MESSAGE_ATTACHMENTS_PER_MESSAGE,
  messageAttachmentErrorKey,
  openMessageAttachmentLink,
  startAttachmentDownload,
  type MessageAttachment,
  type MessageAttachmentPickProblem,
} from '../../lib/message-attachments';

// QA-622 / B-D02: attach files to a message, and show the files of a sent message.

const isImage = (nameOrMime: string) => /^image\/|\.(jpe?g|png|hei[cf])$/i.test(nameOrMime);

function useSizeLabel() {
  const { t, i18n } = useTranslation();
  return (bytes: number) => {
    const { value, unit } = formatAttachmentSize(bytes, i18n.language);
    return t(`messageAttachments.size.${unit}`, { value });
  };
}

interface AttachFileButtonProps {
  files: File[];
  disabled?: boolean;
  onChange: (files: File[], problem: MessageAttachmentPickProblem | null) => void;
  className?: string;
}

/** The paperclip button and its hidden file field. */
export function AttachFileButton({ files, disabled, onChange, className }: AttachFileButtonProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const full = files.length >= MESSAGE_ATTACHMENTS_PER_MESSAGE;

  return (
    <>
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled || full}
        aria-label={t('messageAttachments.attach')}
        title={full ? t('messageAttachments.problems.tooMany') : t('messageAttachments.attach')}
        className={
          className ??
          'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-50'
        }
      >
        <Paperclip className="h-4 w-4" aria-hidden />
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={MESSAGE_ATTACHMENT_ACCEPT}
        className="hidden"
        data-testid="message-attachment-input"
        onChange={(event) => {
          const picked = Array.from(event.target.files ?? []);
          event.target.value = '';
          if (picked.length === 0) return;
          const result = addPickedFiles(files, picked);
          onChange(result.files, result.problem);
        }}
      />
    </>
  );
}

interface AttachedFilesProps {
  files: File[];
  problem: MessageAttachmentPickProblem | null;
  progress: { done: number; total: number } | null;
  onRemove: (index: number) => void;
}

/** The files chosen for the next message, with the upload progress and any limit message. */
export function AttachedFiles({ files, problem, progress, onRemove }: AttachedFilesProps) {
  const { t } = useTranslation();
  const sizeLabel = useSizeLabel();
  if (files.length === 0 && !problem) return null;

  return (
    <div className="mb-2 space-y-1.5" data-testid="message-attached-files">
      {files.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={t('messageAttachments.chosenLabel')}>
          {files.map((file, index) => (
            <li
              key={`${file.name}-${index}`}
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 py-1 pe-1 ps-2 text-xs text-slate-700"
            >
              {isImage(file.name) ? <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <FileText className="h-3.5 w-3.5 shrink-0" aria-hidden />}
              <span className="truncate font-medium">{file.name}</span>
              <span className="shrink-0 text-slate-500">{sizeLabel(file.size)}</span>
              <button
                type="button"
                onClick={() => onRemove(index)}
                disabled={Boolean(progress)}
                aria-label={t('messageAttachments.remove', { name: file.name })}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-500 hover:bg-slate-200 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {progress ? (
        <p className="text-xs font-medium text-slate-600" role="status">
          {t('messageAttachments.uploading', { current: Math.min(progress.done + 1, progress.total), total: progress.total })}
        </p>
      ) : null}
      {problem ? (
        <p className="text-xs font-medium text-red-600" role="alert">
          {t(`messageAttachments.problems.${problem}`)}
        </p>
      ) : null}
    </div>
  );
}

function AttachmentRow({ attachment, isOwn }: { attachment: MessageAttachment; isOwn: boolean }) {
  const { t } = useTranslation();
  const sizeLabel = useSizeLabel();
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = async () => {
    setOpening(true);
    setError(null);
    try {
      startAttachmentDownload(await openMessageAttachmentLink(attachment.id));
    } catch (err) {
      setError(t(`messageAttachments.errors.${messageAttachmentErrorKey(err)}`));
    } finally {
      setOpening(false);
    }
  };

  const muted = isOwn ? 'text-white/80' : 'text-slate-500';
  return (
    <li
      className={`rounded-xl px-2.5 py-2 text-xs ${
        isOwn ? 'bg-white/15 text-white' : 'border border-slate-200 bg-slate-50 text-slate-800'
      }`}
    >
      <div className="flex items-center gap-2">
        {isImage(attachment.mime_type) ? <ImageIcon className="h-4 w-4 shrink-0" aria-hidden /> : <FileText className="h-4 w-4 shrink-0" aria-hidden />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{attachment.file_name}</p>
          <p className={muted}>{sizeLabel(attachment.size_bytes)}</p>
        </div>
        {attachment.scan_status === 'clean' ? (
          <button
            type="button"
            onClick={() => void open()}
            disabled={opening}
            aria-label={t('messageAttachments.openFile', { name: attachment.file_name })}
            className={`shrink-0 rounded-lg px-2.5 py-1 font-semibold transition disabled:opacity-60 ${
              isOwn ? 'bg-white text-[#0E7490] hover:bg-white/90' : 'bg-white text-[#1A5CB8] ring-1 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            {opening ? t('messageAttachments.opening') : t('messageAttachments.open')}
          </button>
        ) : attachment.scan_status === 'pending' ? (
          <span className={`inline-flex shrink-0 items-center gap-1 ${muted}`}>
            <Lock className="h-3.5 w-3.5" aria-hidden />
            {t('messageAttachments.waitingForScan')}
          </span>
        ) : (
          <span className={`inline-flex shrink-0 items-center gap-1 font-semibold ${isOwn ? 'text-white' : 'text-red-600'}`}>
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden />
            {t('messageAttachments.blocked')}
          </span>
        )}
      </div>
      {error ? (
        <p className={`mt-1 font-medium ${isOwn ? 'text-white' : 'text-red-600'}`} role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

/** The files of a sent message. */
export function MessageAttachmentList({ attachments, isOwn }: { attachments?: MessageAttachment[]; isOwn: boolean }) {
  const { t } = useTranslation();
  if (!attachments?.length) return null;
  return (
    <ul className="mt-2 space-y-1.5" aria-label={t('messageAttachments.listLabel')}>
      {attachments.map((attachment) => (
        <AttachmentRow key={attachment.id} attachment={attachment} isOwn={isOwn} />
      ))}
    </ul>
  );
}
