import type { Transporter } from "nodemailer";
import { classifySmtpFailure, type SendFailureKind } from "./sendFailure";

export interface SmtpConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string;
    password: string;
    fromName: string;
    fromEmail: string;
}

export interface SendMailOptions {
    to: string;
    subject: string;
    html: string;
    replyTo?: string;
    headers?: Record<string, string>;
    attachments?: { filename: string; mimeType: string; content: string }[];
}

export interface SendMailResult {
    success: boolean;
    messageId?: string;
    error?: string;
    // Set on failure: whether another sender may take over (see sendFailure.ts).
    failure?: SendFailureKind;
}

// nodemailer loads on first send rather than at boot, to keep the api container's boot memory down.
export async function createSmtpTransport(config: SmtpConfig): Promise<Transporter> {
    const { default: nodemailer } = await import("nodemailer");
    return nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: {
            user: config.user,
            pass: config.password,
        },
        // Without these, a stuck SMTP server hangs the send indefinitely (roadmap
        // B-07): bound TCP connect, the SMTP greeting, and socket inactivity.
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
    });
}

export const smtpClient = {
    sendMail: async (options: SendMailOptions, config: SmtpConfig): Promise<SendMailResult> => {
        return sendViaSMTP(config, options);
    }
};

export async function sendViaSMTP(
    config: SmtpConfig,
    options: SendMailOptions
): Promise<SendMailResult> {
    const transporter = await createSmtpTransport(config);
    try {
        const info = await transporter.sendMail({
            from: `"${config.fromName}" <${config.fromEmail}>`,
            to: options.to,
            subject: options.subject,
            html: options.html,
            replyTo: options.replyTo,
            headers: options.headers,
            ...(options.attachments?.length
                ? {
                      attachments: options.attachments.map((a) => ({
                          filename: a.filename,
                          content: a.content,
                          encoding: "base64" as const,
                          contentType: a.mimeType,
                      })),
                  }
                : {}),
        });
        return { success: true, messageId: info.messageId };
    } catch (err: any) {
        return { success: false, error: err?.message ?? String(err), failure: classifySmtpFailure(err) };
    }
}

export async function verifySmtpConfig(config: SmtpConfig): Promise<{ ok: boolean; error?: string }> {
    const transporter = await createSmtpTransport(config);
    try {
        await transporter.verify();
        return { ok: true };
    } catch (err: any) {
        return { ok: false, error: err?.message ?? String(err) };
    }
}
