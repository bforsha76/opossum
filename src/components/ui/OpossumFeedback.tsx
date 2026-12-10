"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import type { ReactNode } from "react";

import {
  ActionButton,
  useModuleAccent,
} from "@/components/ui/OpossumUI";


// ============================================================
// FEEDBACK TYPES
// ============================================================

type FeedbackTone =
  | "success"
  | "error"
  | "warning"
  | "info";

type NotificationInput = {
  title: string;
  message?: string;
  tone?: FeedbackTone;
  duration?: number;
};

type Notification = NotificationInput & {
  id: string;
  tone: FeedbackTone;
  duration: number;
};

const feedbackStyles: Record<FeedbackTone, string> = {
  success:
    "border-emerald-500/40 bg-emerald-950/90 text-emerald-200",
  error:
    "border-red-500/40 bg-red-950/90 text-red-200",
  warning:
    "border-amber-500/40 bg-amber-950/90 text-amber-200",
  info:
    "border-sky-500/40 bg-[#102B45] text-sky-200",
};

const feedbackColors: Record<FeedbackTone, string> = {
  success: "#34D399",
  error: "#F87171",
  warning: "#FBBF24",
  info: "#60A5FA",
};

const feedbackSymbols: Record<FeedbackTone, string> = {
  success: "\u2713",
  error: "\u00D7",
  warning: "!",
  info: "i",
};


// ============================================================
// INLINE ALERT
// ============================================================

export function InlineAlert({
  title,
  children,
  tone = "info",
}: {
  title?: string;
  children: ReactNode;
  tone?: FeedbackTone;
}) {

  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-xl border p-4 ${feedbackStyles[tone]}`}
    >

      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-sm font-bold"
        style={{
          color: feedbackColors[tone],
          borderColor: feedbackColors[tone],
        }}
      >
        {feedbackSymbols[tone]}
      </span>

      <div className="min-w-0">

        {title && (
          <p className="font-semibold">
            {title}
          </p>
        )}

        <div className="mt-1 text-sm leading-6">
          {children}
        </div>

      </div>

    </div>
  );
}


// ============================================================
// NOTIFICATION TOAST
// ============================================================

export function NotificationToast({
  notification,
  onDismiss,
}: {
  notification: Notification;
  onDismiss: (id: string) => void;
}) {

  useEffect(() => {

    if (notification.duration <= 0) return;

    const timer = window.setTimeout(
      () => onDismiss(notification.id),
      notification.duration
    );

    return () => window.clearTimeout(timer);

  }, [
    notification.id,
    notification.duration,
    onDismiss,
  ]);

  return (
    <div
      role={
        notification.tone === "error"
          ? "alert"
          : "status"
      }
      className={`pointer-events-auto flex w-full items-start gap-3 rounded-xl border p-4 shadow-xl ${feedbackStyles[notification.tone]}`}
    >

      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border text-lg font-bold"
        style={{
          color: feedbackColors[notification.tone],
          borderColor: feedbackColors[notification.tone],
        }}
      >
        {feedbackSymbols[notification.tone]}
      </span>

      <div className="min-w-0 flex-1">

        <p className="text-sm font-semibold">
          {notification.title}
        </p>

        {notification.message && (
          <p className="mt-1 break-words text-xs leading-5 opacity-90">
            {notification.message}
          </p>
        )}

      </div>

      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(notification.id)}
        className="rounded-md px-2 py-1 text-lg opacity-70 transition hover:opacity-100 focus-visible:outline-2"
      >
        {"\u00D7"}
      </button>

    </div>
  );
}


// ============================================================
// NOTIFICATION CONTEXT
// ============================================================

type NotificationContextValue = {
  notify: (input: NotificationInput) => string;
  dismiss: (id: string) => void;
  clear: () => void;
};

const NotificationContext =
  createContext<NotificationContextValue | null>(
    null
  );


// ============================================================
// NOTIFICATION PROVIDER
// ============================================================

export function NotificationProvider({
  children,
}: {
  children: ReactNode;
}) {

  const [notifications, setNotifications] =
    useState<Notification[]>([]);

  const sequence = useRef(0);

  const dismiss = useCallback((id: string) => {

    setNotifications((current) =>
      current.filter((item) => item.id !== id)
    );

  }, []);

  const clear = useCallback(() => {

    setNotifications([]);

  }, []);

  const notify = useCallback(
    (input: NotificationInput): string => {

      sequence.current += 1;

      const id =
        `notification-${Date.now()}-${sequence.current}`;

      const tone = input.tone ?? "info";

      const duration =
        input.duration ??
        (tone === "error" ? 0 : 5000);

      const notification: Notification = {
        ...input,
        id,
        tone,
        duration,
      };

      setNotifications((current) =>
        [...current, notification].slice(-5)
      );

      return id;

    },
    []
  );

  return (
    <NotificationContext.Provider
      value={{ notify, dismiss, clear }}
    >

      {children}

      <div
        aria-label="Notifications"
        className="pointer-events-none fixed bottom-5 right-5 z-[100] flex w-[calc(100%-2.5rem)] max-w-sm flex-col gap-3"
      >

        {notifications.map((notification) => (
          <NotificationToast
            key={notification.id}
            notification={notification}
            onDismiss={dismiss}
          />
        ))}

      </div>

    </NotificationContext.Provider>
  );
}


// ============================================================
// NOTIFICATION HOOK
// ============================================================

export function useNotifications() {

  const context = useContext(
    NotificationContext
  );

  if (!context) {

    throw new Error(
      "useNotifications requires NotificationProvider."
    );

  }

  return context;

}


// ============================================================
// LOADING SPINNER
// ============================================================

export function LoadingSpinner({
  size = 24,
  label = "Loading",
}: {
  size?: number;
  label?: string;
}) {

  const accent = useModuleAccent();

  return (
    <span
      role="status"
      aria-label={label}
      className="inline-block shrink-0 animate-spin rounded-full border-2 motion-reduce:animate-none"
      style={{
        width: size,
        height: size,
        borderColor: `${accent}30`,
        borderTopColor: accent,
      }}
    />
  );
}


// ============================================================
// LOADING STATE
// ============================================================

export function LoadingState({
  title = "Loading workspace",
  description = "Retrieving information...",
}: {
  title?: string;
  description?: string;
}) {

  return (
    <div
      aria-busy="true"
      className="flex flex-col items-center justify-center px-6 py-14 text-center"
    >

      <LoadingSpinner size={36} />

      <p className="mt-5 font-semibold text-[#E8F2FF]">
        {title}
      </p>

      <p
        role="status"
        className="mt-2 text-sm text-[#91ACC5]"
      >
        {description}
      </p>

    </div>
  );
}


// ============================================================
// SKELETON CARD
// ============================================================

export function SkeletonCard() {

  return (
    <div
      aria-hidden="true"
      className="animate-pulse rounded-xl border border-[#284663] bg-[#10263E] p-5 motion-reduce:animate-none"
    >

      <div className="h-3 w-28 rounded bg-[#284663]" />

      <div className="mt-5 h-8 w-24 rounded bg-[#284663]" />

      <div className="mt-5 h-3 w-full rounded bg-[#203B56]" />

      <div className="mt-2 h-3 w-2/3 rounded bg-[#203B56]" />

    </div>
  );
}


// ============================================================
// ERROR STATE
// ============================================================

export function ErrorState({
  title = "Unable to load information",
  description = "Please try again.",
  retryLabel = "Try again",
  retrying = false,
  onRetry,
}: {
  title?: string;
  description?: string;
  retryLabel?: string;
  retrying?: boolean;
  onRetry?: () => void;
}) {

  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">

      <div
        aria-hidden="true"
        className="flex h-12 w-12 items-center justify-center rounded-xl border border-red-500/40 bg-red-950/30 text-2xl font-semibold text-red-300"
      >
        !
      </div>

      <div role="alert">

        <h3 className="mt-5 font-semibold text-[#E8F2FF]">
          {title}
        </h3>

        <p className="mt-2 max-w-lg text-sm leading-6 text-[#A7C4DC]">
          {description}
        </p>

      </div>

      {onRetry && (

        <ActionButton
          className="mt-5"
          variant="primary"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying ? "Retrying..." : retryLabel}
        </ActionButton>

      )}

    </div>
  );
}