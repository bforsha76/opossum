import "server-only";
import { EMAIL_FROM, getResendClient } from "./resend";

type VerificationEmailOptions = {
  email: string;
  verificationToken: string;
};

export async function sendVerificationEmail({
  email,
  verificationToken,
}: VerificationEmailOptions): Promise<void> {
  const appUrl = process.env.APP_URL;

  if (!appUrl) {
    throw new Error("APP_URL is not configured.");
  }

  const verificationUrl = new URL("/verify-email", appUrl);
  verificationUrl.searchParams.set("token", verificationToken);

  const { data, error } = await getResendClient().emails.send({
    from: `Opossum CORE <${EMAIL_FROM}>`,
    to: email,
    subject: "Verify your Opossum CORE account",
    text: [
      "Welcome to Opossum CORE!",
      "",
      "Please verify your email address by visiting:",
      verificationUrl.toString(),
      "",
      "This verification link expires in 24 hours.",
      "",
      "If you did not create this account, you can ignore this email.",
    ].join("\n"),
  });

  if (error) {
    throw new Error(`Verification email delivery failed: ${error.name}`);
  }

  if (!data?.id) {
    throw new Error("Resend did not confirm email submission.");
  }
}