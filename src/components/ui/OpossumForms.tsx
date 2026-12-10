"use client";

import type {
  ReactNode,
  InputHTMLAttributes,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
  CSSProperties,
} from "react";

import {
  useId,
  useEffect,
  useRef,
} from "react";

import {
  ActionButton,
  useModuleAccent,
} from "@/components/ui/OpossumUI";


// ============================================================
// SHARED FIELD STYLING
// ============================================================

const fieldClass =
  "w-full rounded-lg border border-[#355979] bg-[#08182B] px-3.5 py-2.5 text-sm text-[#E8F2FF] placeholder:text-[#7896B0] transition focus:outline-2 focus:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-40 [color-scheme:dark]";


// ============================================================
// FORM FIELD
// ============================================================

export function FormField({
  label,
  htmlFor,
  required = false,
  description,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  required?: boolean;
  description?: string;
  error?: string;
  children: ReactNode;
}) {

  return (
    <div className="min-w-0 space-y-2">

      <label
        htmlFor={htmlFor}
        className="block text-sm font-semibold text-[#D1E4F5]"
      >
        {label}

        {required && (
          <span
            aria-hidden="true"
            className="ml-1 text-red-300"
          >
            *
          </span>
        )}
      </label>

      {children}

      {description && (
        <p
          id={`${htmlFor}-description`}
          className="text-xs leading-5 text-[#91ACC5]"
        >
          {description}
        </p>
      )}

      {error && (
        <p
          id={`${htmlFor}-error`}
          role="alert"
          className="text-xs leading-5 text-red-300"
        >
          {error}
        </p>
      )}

    </div>
  );
}


// ============================================================
// TEXT INPUT
// ============================================================

export function TextInput({
  className = "",
  style,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {

  const accent = useModuleAccent();

  return (
    <input
      {...props}
      className={`${fieldClass} ${className}`}
      style={{
        ...style,
        outlineColor: props["aria-invalid"]
          ? "#F87171"
          : accent,
      }}
    />
  );
}


// ============================================================
// SELECT INPUT
// ============================================================

export function SelectInput({
  children,
  className = "",
  style,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {

  const accent = useModuleAccent();

  return (
    <select
      {...props}
      className={`${fieldClass} ${className}`}
      style={{
        ...style,
        outlineColor: props["aria-invalid"]
          ? "#F87171"
          : accent,
      }}
    >
      {children}
    </select>
  );
}


// ============================================================
// TEXT AREA
// ============================================================

export function TextArea({
  className = "",
  rows = 4,
  style,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {

  const accent = useModuleAccent();

  return (
    <textarea
      {...props}
      rows={rows}
      className={`${fieldClass} resize-y ${className}`}
      style={{
        ...style,
        outlineColor: props["aria-invalid"]
          ? "#F87171"
          : accent,
      }}
    />
  );
}


// ============================================================
// FORM ACTIONS
// ============================================================

export function FormActions({
  children,
}: {
  children: ReactNode;
}) {

  return (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#294B6C] pt-5">
      {children}
    </div>
  );
}


// ============================================================
// MODAL
// ============================================================

type ModalSize =
  | "small"
  | "medium"
  | "large"
  | "wide";

const modalSizes: Record<ModalSize, string> = {
  small: "max-w-md",
  medium: "max-w-xl",
  large: "max-w-3xl",
  wide: "max-w-5xl",
};

export function Modal({
  open,
  title,
  description,
  children,
  footer,
  size = "medium",
  busy = false,
  onClose,
}: {
  open: boolean;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  size?: ModalSize;
  busy?: boolean;
  onClose: () => void;
}) {

  const accent = useModuleAccent();
  const titleId = useId();
  const descriptionId = useId();

  const dialogRef =
    useRef<HTMLDialogElement>(null);

  useEffect(() => {

    const dialog = dialogRef.current;

    if (!dialog) return;

    if (open && !dialog.open) {

      dialog.showModal();

    } else if (!open && dialog.open) {

      dialog.close();

    }

  }, [open]);

  const accentStyle = {
    "--dialog-accent": accent,
  } as CSSProperties;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={
        description ? descriptionId : undefined
      }
      aria-busy={busy}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      style={accentStyle}
      className={`fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border border-[#416D91] bg-[#10263E] p-0 text-[#E8F2FF] shadow-2xl backdrop:bg-black/70 backdrop:backdrop-blur-sm ${modalSizes[size]}`}
    >

      <header className="border-b border-[#294B6C] px-6 py-5">

        <div
          className="mb-4 h-1 w-16 rounded-full"
          style={{ backgroundColor: accent }}
        />

        <div className="flex items-start justify-between gap-4">

          <div>

            <h2
              id={titleId}
              className="text-xl font-semibold text-white"
            >
              {title}
            </h2>

            {description && (
              <p
                id={descriptionId}
                className="mt-2 text-sm leading-6 text-[#A7C4DC]"
              >
                {description}
              </p>
            )}

          </div>

          <ActionButton
            variant="ghost"
            aria-label="Close dialog"
            disabled={busy}
            onClick={onClose}
          >
            Close
          </ActionButton>

        </div>

      </header>

      <div className="p-6">
        {children}
      </div>

      {footer && (
        <footer className="flex flex-wrap justify-end gap-3 border-t border-[#294B6C] px-6 py-5">
          {footer}
        </footer>
      )}

    </dialog>
  );
}


// ============================================================
// CONFIRMATION DIALOG
// ============================================================

export function ConfirmationDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "primary",
  busy = false,
  children,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "primary" | "danger" | "archive" | "restore";
  busy?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}) {

  return (
    <Modal
      open={open}
      title={title}
      description={description}
      size="small"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <ActionButton
            autoFocus
            disabled={busy}
            onClick={onClose}
          >
            {cancelLabel}
          </ActionButton>

          <ActionButton
            variant={variant}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? "Processing..." : confirmLabel}
          </ActionButton>
        </>
      }
    >

      {children}

    </Modal>
  );
}