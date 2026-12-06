import type { Submission } from '../types';
import { splitMessageIntoSlides } from '../utils/slides';

/**
 * Service for Cloudinary Asset Storage & Card Rendering.
 */

export const cloudinaryService = {
  getCloudName(): string {
    return import.meta.env.VITE_CLOUDINARY_CLOUD_NAME || '';
  },

  getUploadPreset(): string {
    return import.meta.env.VITE_CLOUDINARY_UPLOAD_PRESET || '';
  },

  isConfigured(): boolean {
    const cloudName = this.getCloudName();
    return Boolean(cloudName && cloudName !== 'your_cloud_name');
  },

  /**
   * Uploads an image blob or dataURL to Cloudinary using unsigned upload preset
   */
  async uploadCardImage(blobOrDataUrl: Blob | string, trackingCode: string, slideSuffix = ''): Promise<string | null> {
    const cloudName = this.getCloudName();
    const preset = this.getUploadPreset();

    if (!cloudName || !preset) {
      console.info('Cloudinary credentials not set in .env. Card saved locally.');
      return null;
    }

    try {
      const formData = new FormData();
      formData.append('file', blobOrDataUrl);
      formData.append('upload_preset', preset);
      formData.append('public_id', `himasefess_${trackingCode}${slideSuffix}`);
      formData.append('folder', 'himasefess_cards');

      const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
        method: 'POST',
        body: formData
      });

      if (!res.ok) {
        throw new Error(`Cloudinary upload failed with status ${res.status}`);
      }

      const data = await res.json();
      return data.secure_url || data.url;
    } catch (err) {
      console.error('Error uploading to Cloudinary:', err);
      return null;
    }
  },

  /**
   * Uploads any custom photo or video (JPG/PNG/WebP/MP4/MOV) via Cloudinary /auto/upload
   * Strictly validates MIME type, extension, and file size to block malicious uploads (SVG/HTML/JS/exe).
   */
  async uploadMedia(file: File): Promise<{ url: string; mediaType: 'IMAGE' | 'VIDEO'; thumbUrl?: string } | null> {
    const cloudName = this.getCloudName();
    const preset = this.getUploadPreset();

    if (!cloudName || !preset) {
      throw new Error('Cloudinary belum dikonfigurasi.');
    }

    const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
    const ALLOWED_VIDEO_TYPES = new Set(['video/mp4', 'video/quicktime']);
    const ALLOWED_EXT = /\.(jpe?g|png|webp|mp4|mov)$/i;

    const mime = (file.type || '').toLowerCase();
    const isAllowedImage = ALLOWED_IMAGE_TYPES.has(mime);
    const isAllowedVideo = ALLOWED_VIDEO_TYPES.has(mime);

    if ((!isAllowedImage && !isAllowedVideo) || !ALLOWED_EXT.test(file.name || '')) {
      throw new Error('Format file ditolak demi keamanan. Hanya boleh JPG, PNG, WebP, MP4, atau MOV.');
    }

    const maxBytes = isAllowedVideo ? 95 * 1024 * 1024 : 15 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error(isAllowedVideo ? 'Ukuran video maksimal 95MB.' : 'Ukuran foto maksimal 15MB.');
    }

    // Magic-byte file signature check (blocks renamed HTML/SVG/JS/EXE spoofing MIME type)
    const headerBuf = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const isJpeg = headerBuf.length >= 3 && headerBuf[0] === 0xff && headerBuf[1] === 0xd8 && headerBuf[2] === 0xff;
    const isPng =
      headerBuf.length >= 8 &&
      headerBuf[0] === 0x89 &&
      headerBuf[1] === 0x50 &&
      headerBuf[2] === 0x4e &&
      headerBuf[3] === 0x47;
    const isWebp =
      headerBuf.length >= 12 &&
      headerBuf[0] === 0x52 &&
      headerBuf[1] === 0x49 &&
      headerBuf[2] === 0x46 &&
      headerBuf[3] === 0x46 &&
      headerBuf[8] === 0x57 &&
      headerBuf[9] === 0x45 &&
      headerBuf[10] === 0x42 &&
      headerBuf[11] === 0x50;
    const isMp4OrMov =
      headerBuf.length >= 8 &&
      headerBuf[4] === 0x66 &&
      headerBuf[5] === 0x74 &&
      headerBuf[6] === 0x79 &&
      headerBuf[7] === 0x70;

    if ((isAllowedImage && !isJpeg && !isPng && !isWebp) || (isAllowedVideo && !isMp4OrMov)) {
      throw new Error('Isi file tidak cocok dengan format gambar/video asli (ditolak demi keamanan).');
    }

    const isVideo = isAllowedVideo;
    const formData = new FormData();
    formData.append('file', file);

    // Prefer authenticated server-signed Cloudinary upload via /api/sign-upload (HttpOnly session cookie)
    let uploadCloudName = cloudName;
    let usedSigned = false;
    try {
      const signRes = await fetch('/api/sign-upload', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (signRes.ok) {
        const signData = await signRes.json();
        if (signData?.ok && signData.signedAvailable && signData.signature && signData.apiKey) {
          uploadCloudName = signData.cloudName || cloudName;
          formData.append('api_key', String(signData.apiKey));
          formData.append('timestamp', String(signData.timestamp));
          formData.append('signature', String(signData.signature));
          formData.append('folder', String(signData.folder || 'secretfess_custom'));
          usedSigned = true;
        }
      }
    } catch {
      // Fallback to unsigned preset when running without serverless API
    }

    if (!usedSigned) {
      formData.append('upload_preset', preset);
      formData.append('folder', 'secretfess_custom');
    }

    const res = await fetch(`https://api.cloudinary.com/v1_1/${uploadCloudName}/auto/upload`, {
      method: 'POST',
      body: formData,
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(errData?.error?.message || `Upload gagal (HTTP ${res.status})`);
    }

    const data = await res.json();
    const url: string = data.secure_url || data.url;
    const detectedVideo = isVideo || data.resource_type === 'video';
    const thumbUrl = detectedVideo && url.includes('/video/upload/')
      ? url.replace('/video/upload/', '/video/upload/so_0,f_jpg,w_480,c_fill/').replace(/\.(mp4|mov|webm|mkv)(\?.*)?$/i, '.jpg')
      : url;

    return {
      url,
      mediaType: detectedVideo ? 'VIDEO' : 'IMAGE',
      thumbUrl,
    };
  },

  /**
   * Generates all 3:4 carousel slide PNG data URLs for a Menfess submission.
   */
  async exportMenfessSlides(submission: Submission): Promise<string[]> {
    const slideTexts = splitMessageIntoSlides(submission.message);
    const results: string[] = [];
    for (let i = 0; i < slideTexts.length; i++) {
      const dataUrl = await this.exportStoryCanvas(submission, {
        text: slideTexts[i],
        index: i,
        total: slideTexts.length
      });
      if (dataUrl) results.push(dataUrl);
    }
    return results;
  },

  /**
   * Generates a downloadable high-resolution Instagram Card:
   * - Menfess: 3:4 ratio (1080x1440) following latest IG Feed grid
   * - Songfess: 9:16 ratio (1080x1920) with top safe space for story info
   */
  async exportStoryCanvas(
    submission: Submission,
    slideMeta?: { text: string; index: number; total: number }
  ): Promise<string> {
    const isMenfess = submission.type === 'menfess';
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = isMenfess ? 1440 : 1920;
    const ctx = canvas.getContext('2d');

    if (!ctx) return '';

    const width = canvas.width;
    const height = canvas.height;

    // Background Cream
    ctx.fillStyle = '#FAF7F2';
    ctx.fillRect(0, 0, width, height);

    // Subtle Grid pattern
    ctx.strokeStyle = 'rgba(45, 22, 14, 0.04)';
    ctx.lineWidth = 2;
    for (let x = 0; x < width; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const themeColors: Record<string, { cardBg: string; accentBg: string; accentText: string }> = {
      matcha: { cardBg: '#FAFAF7', accentBg: '#D8F3DC', accentText: '#2D5A34' },
      caramel: { cardBg: '#FDFBF7', accentBg: '#FEEAA1', accentText: '#664E19' },
      lavender: { cardBg: '#FAF8FC', accentBg: '#EADCF8', accentText: '#503170' },
      maroon_cream: { cardBg: '#FFFFFF', accentBg: '#800020', accentText: '#FFFFFF' },
      pink_cream: { cardBg: '#FFFFFF', accentBg: '#800020', accentText: '#FFFFFF' }
    };
    const curTheme = themeColors[submission.theme || 'maroon_cream'] || themeColors.maroon_cream;

    const c = ctx;

    // Helper functions for drawing doodles
    function drawWashiTape(x: number, y: number, w: number, h: number, deg = 1) {
      c.save();
      c.translate(x, y);
      c.rotate((deg * Math.PI) / 180);
      c.fillStyle = 'rgba(255, 235, 180, 0.85)';
      c.fillRect(-w / 2, -h / 2, w, h);
      c.strokeStyle = 'rgba(45, 22, 14, 0.25)';
      c.lineWidth = 2.5;
      c.setLineDash([5, 4]);
      c.beginPath();
      c.moveTo(-w / 2, -h / 2); c.lineTo(-w / 2, h / 2);
      c.moveTo(w / 2, -h / 2); c.lineTo(w / 2, h / 2);
      c.stroke();
      c.restore();
    }

    function drawSparkles(x: number, y: number) {
      c.save();
      c.translate(x, y);
      c.fillStyle = '#800020';
      c.strokeStyle = '#2D160E';
      c.lineWidth = 3;
      // 4-pointed star
      c.beginPath();
      c.moveTo(0, -26);
      c.quadraticCurveTo(0, 0, 26, 0);
      c.quadraticCurveTo(0, 0, 0, 26);
      c.quadraticCurveTo(0, 0, -26, 0);
      c.quadraticCurveTo(0, 0, 0, -26);
      c.closePath();
      c.fill();
      c.stroke();
      // Accent sparkle
      c.fillStyle = '#FAF8F5';
      c.beginPath();
      c.moveTo(24, 12);
      c.quadraticCurveTo(24, 18, 30, 18);
      c.quadraticCurveTo(24, 18, 24, 24);
      c.quadraticCurveTo(24, 18, 18, 18);
      c.quadraticCurveTo(24, 18, 24, 12);
      c.closePath();
      c.fill();
      c.stroke();
      c.restore();
    }

    function drawPencil(x: number, y: number) {
      c.save();
      c.translate(x, y);
      c.rotate((35 * Math.PI) / 180);
      c.fillStyle = '#800020';
      c.strokeStyle = '#2D160E';
      c.lineWidth = 3;
      c.beginPath();
      c.roundRect(-10, -35, 20, 50, 3);
      c.fill();
      c.stroke();
      // Tip
      c.fillStyle = '#FAF8F5';
      c.beginPath();
      c.moveTo(-10, 15);
      c.lineTo(0, 32);
      c.lineTo(10, 15);
      c.closePath();
      c.fill();
      c.stroke();
      // Graphite
      c.fillStyle = '#2D160E';
      c.beginPath();
      c.moveTo(-4, 25);
      c.lineTo(0, 32);
      c.lineTo(4, 25);
      c.closePath();
      c.fill();
      c.restore();
    }

    if (isMenfess) {
      // ==========================================
      // MENFESS: ULTRA-MINIMALIST 3:4 (1080 x 1440)
      // Calm warm paper, generous whitespace, zero clutter
      // ==========================================
      const editorialThemes: Record<string, { bg: string; ink: string; muted: string; accent: string }> = {
        matcha: { bg: '#F1F4EF', ink: '#1B2B21', muted: '#5A6E61', accent: '#2F5D40' },
        caramel: { bg: '#F6F1E6', ink: '#231A14', muted: '#7A6352', accent: '#9A6324' },
        lavender: { bg: '#F3F1F7', ink: '#1F1926', muted: '#695C78', accent: '#5B3E82' },
        maroon_cream: { bg: '#F6F2EB', ink: '#1C1513', muted: '#7A6A63', accent: '#7A0D25' },
        pink_cream: { bg: '#F6F2EB', ink: '#1C1513', muted: '#7A6A63', accent: '#7A0D25' }
      };
      const t = editorialThemes[submission.theme || 'maroon_cream'] || editorialThemes.maroon_cream;

      const padX = 108;
      const slideText = slideMeta ? slideMeta.text : submission.message;
      const slideIdx = slideMeta ? slideMeta.index : 0;
      const slideTotal = slideMeta ? slideMeta.total : 1;
      const isFirstSlide = slideIdx === 0;
      const isLastSlide = slideIdx === slideTotal - 1;
      const isNoToFrom =
        Boolean(submission.hideToFrom) ||
        !submission.recipient?.trim() ||
        submission.recipient.trim() === '-';

      // Full-bleed warm paper canvas
      ctx.fillStyle = t.bg;
      ctx.fillRect(0, 0, width, height);

      // Minimal Top Header: Official logo only (+ quiet slide counter if multi-slide)
      let drewFullLogo = false;
      try {
        const logoImg = await new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = '/logo/logo-full-dark.png';
        });
        if (logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
          const targetH = 58;
          const targetW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * targetH);
          ctx.drawImage(logoImg, padX, 92, targetW, targetH);
          drewFullLogo = true;
        }
      } catch {
        // fallback text below
      }

      if (!drewFullLogo) {
        ctx.fillStyle = t.ink;
        ctx.font = '800 28px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('SE.CRETFESS', padX, 132);
      }

      if (slideTotal > 1) {
        ctx.fillStyle = t.muted;
        ctx.font = '600 24px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${slideIdx + 1} / ${slideTotal}`, width - padX, 130);
      }

      // Hero Message Body (generous adaptive typography when To/From is omitted)
      const fontSize = isNoToFrom
        ? (slideText.length > 180 ? 40 : slideText.length > 90 ? 48 : 56)
        : (slideText.length > 180 ? 38 : slideText.length > 90 ? 44 : 52);
      const lineHeight = Math.round(fontSize * 1.62);
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      const maxWidth = width - padX * 2;
      const maxTextY = height - 210;

      const wrappedLines: string[] = [];
      for (const para of slideText.split('\n')) {
        if (!para.trim()) {
          wrappedLines.push('');
          continue;
        }
        const words = para.split(/\s+/);
        let line = '';
        for (const w of words) {
          const test = line ? `${line} ${w}` : w;
          if (ctx.measureText(test).width > maxWidth && line) {
            wrappedLines.push(line);
            line = w;
          } else {
            line = test;
          }
        }
        if (line) wrappedLines.push(line);
      }

      const topOrnamentGap = isNoToFrom ? (isFirstSlide ? 42 : 60) : 68;
      const totalBlockH = topOrnamentGap + wrappedLines.length * lineHeight;
      const contentTop = 240;
      const contentBottom = height - 180;
      const blockStartY = Math.max(contentTop, Math.round((contentTop + contentBottom - totalBlockH) / 2));

      ctx.textAlign = 'left';
      if (isNoToFrom) {
        if (!isFirstSlide) {
          // Subtle continuation label on carousel slides 2+
          ctx.fillStyle = t.muted;
          ctx.font = '600 24px "Plus Jakarta Sans", sans-serif';
          ctx.fillText('Lanjutan', padX, blockStartY + 24);
        } else {
          // Minimal editorial accent bar above the message
          ctx.fillStyle = t.accent;
          ctx.beginPath();
          ctx.roundRect(padX, blockStartY + 4, 52, 6, 3);
          ctx.fill();
        }
      } else {
        // Quiet Recipient Label
        ctx.fillStyle = t.accent;
        ctx.font = '700 30px "Plus Jakarta Sans", sans-serif';
        const toLabel = !isFirstSlide
          ? `Lanjutan untuk ${submission.recipient.slice(0, 30)}`
          : `Untuk: ${submission.recipient.slice(0, 34)}`;
        ctx.fillText(toLabel, padX, blockStartY + 30);
      }

      // Message Lines
      ctx.fillStyle = t.ink;
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      let textY = blockStartY + topOrnamentGap + fontSize;

      for (const ln of wrappedLines) {
        if (textY > maxTextY) {
          ctx.fillText('...', padX, textY);
          break;
        }
        if (ln) ctx.fillText(ln, padX, textY);
        textY += lineHeight;
      }

      // Quiet Minimal Footer
      const footerY = height - 96;
      ctx.textAlign = 'left';
      if (!isLastSlide) {
        ctx.fillStyle = t.accent;
        ctx.font = '600 28px "Plus Jakarta Sans", sans-serif';
        ctx.fillText('Geser →', padX, footerY);
      } else if (isNoToFrom) {
        ctx.fillStyle = t.muted;
        ctx.font = '500 24px monospace';
        ctx.fillText('secretfess.my.id', padX, footerY);
      } else {
        const sender = submission.isAnonymous ? 'Anonim' : (submission.senderAlias || 'Anonim');
        ctx.fillStyle = t.muted;
        ctx.font = '500 26px "Plus Jakarta Sans", sans-serif';
        const prefix = 'Dari: ';
        ctx.fillText(prefix, padX, footerY);
        const prefixW = ctx.measureText(prefix).width;
        ctx.fillStyle = t.ink;
        ctx.font = '600 26px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(sender.slice(0, 30), padX + prefixW, footerY);
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = t.muted;
      ctx.font = '500 24px monospace';
      ctx.fillText('@se.cretfess', width - padX, footerY);

    } else {
      // ==========================================
      // SONGFESS: 9:16 RATIO (1080 x 1920)
      // Generous top safe space for Story header
      // ==========================================
      const cardX = 90;
      const cardY = 320;
      const cardW = 900;
      const cardH = 1420;
      const r = 44;

      // Drop shadow
      ctx.fillStyle = '#2D160E';
      ctx.beginPath();
      ctx.roundRect(cardX + 16, cardY + 16, cardW, cardH, r);
      ctx.fill();

      // Card Body
      ctx.fillStyle = curTheme.cardBg;
      ctx.beginPath();
      ctx.roundRect(cardX, cardY, cardW, cardH, r);
      ctx.fill();
      ctx.strokeStyle = '#2D160E';
      ctx.lineWidth = 6;
      ctx.stroke();

      // Washi Tape at card top
      drawWashiTape(cardX + cardW / 2, cardY, 220, 50, 1);

      // Sparkles top right
      drawSparkles(cardX + cardW - 75, cardY + 65);

      // Pencil doodle bottom left
      drawPencil(cardX + 35, cardY + cardH - 15);

      // Top branding — draw official full HD logo (guaranteed loaded before drawImage)
      let drewSongLogo = false;
      try {
        const logoImg = await new Promise<HTMLImageElement | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = '/logo/logo-full-dark.png';
        });
        if (logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
          const targetH = 60;
          const targetW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * targetH);
          ctx.drawImage(logoImg, cardX + 54, cardY + 42, targetW, targetH);
          drewSongLogo = true;
        }
      } catch {
        // fallback text below
      }

      if (!drewSongLogo) {
        ctx.fillStyle = '#2D160E';
        ctx.font = '800 30px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('SE.CRETFESS', cardX + 60, cardY + 80);
      }

      // Ticket pill top right
      ctx.fillStyle = '#FAF8F5';
      ctx.beginPath();
      ctx.roundRect(cardX + cardW - 250, cardY + 50, 190, 42, 21);
      ctx.fill();
      ctx.strokeStyle = '#2D160E';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.fillStyle = '#2D160E';
      ctx.font = 'bold 20px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`#${submission.trackingCode}`, cardX + cardW - 155, cardY + 78);

      // Recipient Pill
      ctx.fillStyle = curTheme.accentBg;
      ctx.beginPath();
      ctx.roundRect(cardX + 60, cardY + 125, 520, 64, 32);
      ctx.fill();
      ctx.strokeStyle = '#2D160E';
      ctx.lineWidth = 3.5;
      ctx.stroke();

      ctx.fillStyle = curTheme.accentText;
      ctx.font = 'bold 26px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(`Didedikasikan untuk: ${submission.recipient.slice(0, 20)}`, cardX + 85, cardY + 166);

      // Outer Frame Box (holds the 1:1 box, tall and spacious)
      const centerX = cardX + cardW / 2;
      const outerW = 750;
      const outerH = 750;
      const outerX = centerX - outerW / 2;
      const outerY = cardY + 280;

      // Outer Box Shadow & Body
      ctx.fillStyle = '#2D160E';
      ctx.beginPath();
      ctx.roundRect(outerX + 10, outerY + 10, outerW, outerH, 36);
      ctx.fill();

      ctx.fillStyle = '#FAF8F5';
      ctx.beginPath();
      ctx.roundRect(outerX, outerY, outerW, outerH, 36);
      ctx.fill();
      ctx.strokeStyle = '#2D160E';
      ctx.lineWidth = 4.5;
      ctx.stroke();

      // Compact 1:1 Square Box inside (shifted up)
      const boxSize = 360;
      const boxX = centerX - boxSize / 2;
      const boxY = outerY + 50;

      ctx.fillStyle = '#2D160E';
      ctx.beginPath();
      ctx.roundRect(boxX + 7, boxY + 7, boxSize, boxSize, 26);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxSize, boxSize, 26);
      ctx.fill();
      ctx.strokeStyle = '#2D160E';
      ctx.lineWidth = 3.5;
      ctx.stroke();

      // Song Title
      ctx.fillStyle = '#2D160E';
      ctx.font = 'bold 28px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      const songTitle = submission.songData?.title || 'Judul Lagu Pilihan';
      ctx.fillText(songTitle.length > 22 ? songTitle.slice(0, 22) + '...' : songTitle, centerX, boxY + 130);

      // Artist
      ctx.fillStyle = '#6B5248';
      ctx.font = 'bold 22px "Plus Jakarta Sans", sans-serif';
      const songArtist = submission.songData?.artist || 'Nama Artis / Band';
      ctx.fillText(songArtist.length > 26 ? songArtist.slice(0, 26) + '...' : songArtist, centerX, boxY + 180);

      // Timestamp Pill inside 1:1 box
      const timeLabel = submission.songData?.formattedTimeRange || submission.songData?.favoriteTimestamp || 'Bebas (Bagian Reff)';
      const timeBoxW = 310;
      ctx.fillStyle = '#FAF8F5';
      ctx.beginPath();
      ctx.roundRect(centerX - timeBoxW / 2, boxY + 240, timeBoxW, 48, 24);
      ctx.fill();
      ctx.strokeStyle = 'rgba(45, 22, 14, 0.3)';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#800020';
      ctx.font = 'bold 18px monospace';
      const displayTime = timeLabel.length > 24 ? timeLabel.slice(0, 23) + '…' : timeLabel;
      ctx.fillText(displayTime, centerX, boxY + 271);

      // Sender Info
      ctx.fillStyle = '#6B5248';
      ctx.font = 'bold 22px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('DARI:', cardX + 60, cardY + cardH - 100);

      ctx.fillStyle = '#2D160E';
      ctx.font = 'italic 700 32px "Plus Jakarta Sans", sans-serif';
      const sender = submission.isAnonymous ? 'Anonim' : (submission.senderAlias || 'Anonim');
      ctx.fillText(sender, cardX + 60, cardY + cardH - 60);

      // Watermark right
      ctx.fillStyle = '#2D160E';
      ctx.font = 'bold 24px monospace';
      ctx.textAlign = 'right';
      ctx.fillText('@se.cretfess', cardX + cardW - 60, cardY + cardH - 65);
    }

    return canvas.toDataURL('image/png');
  }
};
