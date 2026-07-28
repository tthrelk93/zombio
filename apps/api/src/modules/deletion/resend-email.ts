import { Resend } from 'resend';

import type { DeletionEmailSender } from './service';

export interface ResendDeletionEmailSenderOptions {
  readonly from: string;
  readonly replyTo?: string;
}

export class ResendDeletionEmailSender implements DeletionEmailSender {
  private readonly client: Resend;

  constructor(
    apiKey: string,
    private readonly options: ResendDeletionEmailSenderOptions,
  ) {
    if (apiKey.trim().length === 0) throw new RangeError('A Resend API key is required');
    if (options.from.trim().length === 0)
      throw new RangeError('A deletion email sender is required');
    this.client = new Resend(apiKey);
  }

  async sendVerification(input: {
    readonly expiresAt: Date;
    readonly to: string;
    readonly verificationUrl: string;
  }): Promise<void> {
    const result = await this.client.emails.send({
      from: this.options.from,
      html: `<p>Confirm your ZombIO account deletion request.</p><p><a href="${escapeHtml(input.verificationUrl)}">Confirm account deletion</a></p><p>This single-use link expires at ${escapeHtml(input.expiresAt.toISOString())}.</p>`,
      ...(this.options.replyTo === undefined ? {} : { replyTo: this.options.replyTo }),
      subject: 'Confirm your ZombIO account deletion',
      text: `Confirm your ZombIO account deletion request: ${input.verificationUrl}\n\nThis single-use link expires at ${input.expiresAt.toISOString()}.`,
      to: [input.to],
    });
    if (result.error !== null) throw new Error('Resend rejected the deletion verification email');
  }
}

export function createResendDeletionEmailSender(
  apiKey: string,
  options: ResendDeletionEmailSenderOptions,
): ResendDeletionEmailSender {
  return new ResendDeletionEmailSender(apiKey, options);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
