import "server-only";
import { Resend } from "resend";

export function getResendClient(): Resend {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not configured.");
  }

  return new Resend(apiKey);
}

export const EMAIL_FROM =
  process.env.EMAIL_FROM ?? "noreply@fibonatree.com";
