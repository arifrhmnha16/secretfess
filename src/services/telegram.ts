import type { Submission } from '../types';

/**
 * Service for Telegram Bot Integration.
 * 
 * SECURITY BEST PRACTICE:
 * In accordance with strict security standards, the Telegram Bot Token (TELEGRAM_BOT_TOKEN) 
 * is NEVER exposed in the frontend client application.
 * All outbound bot notifications and inline keyboard callbacks are sent either through:
 * 1. A secure backend proxy / Firebase Cloud Function (e.g., `POST /api/notify-telegram`)
 * 2. In local development / demo mode, logged into the simulation console.
 */

export interface TelegramInlineButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface TelegramNotificationPayload {
  chat_id?: string;
  parse_mode: 'HTML' | 'MarkdownV2';
  text: string;
  reply_markup: {
    inline_keyboard: Array<Array<TelegramInlineButton>>;
  };
}

function escapeTelegramHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const telegramService = {
  /**
   * Generates the Telegram message text formatted in HTML (safely escaped so '<3' or '>' never breaks Telegram API)
   */
  formatTelegramMessage(submission: Submission): string {
    const isSong = submission.type === 'songfess';
    const isNoToFrom =
      !isSong && (Boolean(submission.hideToFrom) || !submission.recipient?.trim() || submission.recipient.trim() === '-');
    const typeLabel = isSong ? '<b>[NEW SONGFESS] 🎵</b>' : '<b>[NEW MENFESS] 💌</b>';
    const dateStr = new Date(submission.createdAt).toLocaleString('id-ID', {
      timeZone: 'Asia/Jakarta',
      dateStyle: 'medium',
      timeStyle: 'short'
    });

    const safeCode = escapeTelegramHtml(submission.trackingCode);
    const safeRecipient = escapeTelegramHtml(submission.recipient);
    const safeSender = submission.isAnonymous
      ? '<i>Anonim</i>'
      : escapeTelegramHtml(submission.senderAlias || 'Anonim');
    const safeMessage = escapeTelegramHtml(submission.message);

    let messageBody = `${typeLabel}\n\n`;
    messageBody += `<b>Kode Tiket:</b> <code>#${safeCode}</code>\n`;
    messageBody += `<b>Waktu:</b> ${dateStr} WIB\n`;
    if (!isNoToFrom) {
      messageBody += `<b>Untuk:</b> ${safeRecipient}\n`;
      messageBody += `<b>Dari:</b> ${safeSender}\n`;
    }
    messageBody += `\n`;

    if (isSong && submission.songData) {
      messageBody += `<b>Lagu:</b> ${escapeTelegramHtml(submission.songData.title)}\n`;
      messageBody += `<b>Artis:</b> ${escapeTelegramHtml(submission.songData.artist)}\n`;
      if (submission.songData.formattedTimeRange) {
        messageBody += `<b>Potongan Musik:</b> ${escapeTelegramHtml(submission.songData.formattedTimeRange)} (${submission.songData.duration || 15}s)\n`;
      } else if (submission.songData.startTime !== undefined) {
        const start = submission.songData.startTime;
        const end = submission.songData.endTime || (start + (submission.songData.duration || 15));
        messageBody += `<b>Potongan Musik:</b> ${start}s – ${end}s\n`;
      }
      if (submission.songData.youtubeUrl) {
        const safeUrl = escapeTelegramHtml(submission.songData.youtubeUrl);
        messageBody += `<b>Link YouTube:</b> <a href="${safeUrl}">${safeUrl}</a>\n`;
      }
      messageBody += `\n`;
    }

    messageBody += `<b>Pesan Pengirim:</b>\n`;
    messageBody += `<blockquote>${safeMessage}</blockquote>\n`;
    if (!isSong && submission.cardImageUrls && submission.cardImageUrls.length > 1) {
      messageBody += `<b>Format IG:</b> 📑 ${submission.cardImageUrls.length} Slide (Auto Carousel)\n`;
    }
    messageBody += `\n<i>Pilih aksi moderasi melalui tombol di bawah:</i>`;

    return messageBody;
  },

  /**
   * Generates interactive inline keyboard buttons for Telegram moderator group:
   * - Menfess: Auto-post IG Feed (Post ke IG / Tolak)
   * - Songfess: 1-click Story workflow (photo sent directly + Sudah Tayang di Story / Tolak)
   */
  getInlineKeyboard(trackingCode: string, type: 'menfess' | 'songfess' = 'menfess') {
    const cleanCode = trackingCode.trim().toUpperCase().replace(/^#/, '');

    if (type === 'songfess') {
      return {
        inline_keyboard: [
          [
            { text: '✅ Sudah Tayang di Story', callback_data: `mod:posted:${cleanCode}` },
            { text: '❌ Tolak', callback_data: `mod:reject:${cleanCode}` }
          ]
        ]
      };
    }

    return {
      inline_keyboard: [
        [
          { text: '🚀 Post ke IG', callback_data: `mod:post_ig:${cleanCode}` },
          { text: '❌ Tolak', callback_data: `mod:reject:${cleanCode}` }
        ]
      ]
    };
  },

  /**
   * Dispatches the notification to backend webhook or logs simulation
   */
  async notifyTelegramGroup(submission: Submission): Promise<{ success: boolean; simulated: boolean; payload: TelegramNotificationPayload }> {
    const payload: TelegramNotificationPayload = {
      parse_mode: 'HTML',
      text: this.formatTelegramMessage(submission),
      reply_markup: this.getInlineKeyboard(submission.trackingCode, submission.type)
    };

    // 1. Wajib lewat Serverless Proxy /api/notify-telegram (Token Bot 100% aman di server, tidak pernah bocor ke frontend)
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const proxyRes = await fetch('/api/notify-telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            submission,
            telegramPayload: payload
          })
        });

        if (proxyRes.ok) {
          const data = await proxyRes.json();
          if (data.ok) {
            console.log('[Telegram Bot Proxy] Notifikasi terkirim via serverless API:', data.messageId ?? data.result?.message_id);
            return { success: true, simulated: false, payload };
          }
        } else {
          const errText = await proxyRes.text().catch(() => '');
          console.warn(`[Telegram Bot Proxy] Attempt ${attempt} failed (${proxyRes.status}):`, errText.slice(0, 200));
          // Retry once on transient gateway/timeout errors
          if (attempt < maxAttempts && [408, 502, 503, 504].includes(proxyRes.status)) {
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          if (!import.meta.env.DEV) {
            return { success: false, simulated: false, payload };
          }
        }
      } catch (err) {
        console.warn(`[Telegram Bot Proxy] Attempt ${attempt} network error:`, err);
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        if (!import.meta.env.DEV) {
          return { success: false, simulated: false, payload };
        }
      }
    }

    // Development / Client-Side Simulated Dispatcher (tanpa mengirim ke Telegram asli)
    console.group(`[Telegram Bot Dispatcher Simulator]`);
    console.log(`HTML Payload:\n`, payload.text);
    console.log(`Inline Buttons:`, payload.reply_markup.inline_keyboard);
    console.groupEnd();

    return {
      success: true,
      simulated: true,
      payload
    };
  }
};
