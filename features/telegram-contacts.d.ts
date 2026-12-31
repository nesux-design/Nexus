export interface TelegramChatIntentOptions {
  telegramConnected?: boolean;
  connectorSelected?: boolean;
  hasAttachment?: boolean;
}

export interface TelegramChatIntent {
  action: string;
  recipientQuery?: string;
  explicitTelegram?: boolean;
  [key: string]: unknown;
}

export function parseTelegramChatIntent(
  message: string,
  options?: TelegramChatIntentOptions
): TelegramChatIntent | null;
