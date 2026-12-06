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
      // MENFESS: SWISS TECH-EDITORIAL OS FRAME 3:4 (1080 x 1440)
      // Architectural hairline grid + corner crosshairs + monochrome OS chrome + accent rail
      // Zero gimmicky coding buzzwords, pure visual tech aesthetic
      // ==========================================
      const techThemes: Record<
        string,
        { bg: string; cardBg: string; ink: string; muted: string; accent: string }
      > = {
        matcha: { bg: '#F1F4EF', cardBg: '#FAFAF7', ink: '#1B2B21', muted: '#5A6E61', accent: '#2F5D40' },
        caramel: { bg: '#F6F1E6', cardBg: '#FDFBF7', ink: '#231A14', muted: '#7A6352', accent: '#9A6324' },
        lavender: { bg: '#F3F1F7', cardBg: '#FAF8FC', ink: '#1F1926', muted: '#695C78', accent: '#5B3E82' },
        maroon_cream: { bg: '#F6F2EB', cardBg: '#FFFFFF', ink: '#1C1513', muted: '#7A6A63', accent: '#800020' },
        pink_cream: { bg: '#F6F2EB', cardBg: '#FFFFFF', ink: '#1C1513', muted: '#7A6A63', accent: '#800020' }
      };
      const t = techThemes[submission.theme || 'maroon_cream'] || techThemes.maroon_cream;

      const slideText = slideMeta ? slideMeta.text : submission.message;
      const slideIdx = slideMeta ? slideMeta.index : 0;
      const slideTotal = slideMeta ? slideMeta.total : 1;
      const isFirstSlide = slideIdx === 0;
      const isLastSlide = slideIdx === slideTotal - 1;
      const isNoToFrom =
        Boolean(submission.hideToFrom) ||
        !submission.recipient?.trim() ||
        submission.recipient.trim() === '-';

      // 1. Warm Technical Graph-Grid Background
      ctx.fillStyle = t.bg;
      ctx.fillRect(0, 0, width, height);
      ctx.strokeStyle = 'rgba(28, 21, 19, 0.055)';
      ctx.lineWidth = 2;
      for (let gx = 0; gx < width; gx += 56) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
        ctx.stroke();
      }
      for (let gy = 0; gy < height; gy += 56) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(width, gy);
        ctx.stroke();
      }

      // 4 Technical Corner Registration Crosshairs (+)
      ctx.fillStyle = 'rgba(28, 21, 19, 0.35)';
      ctx.font = '500 28px monospace';
      ctx.textAlign = 'center';
      const cm = 36;
      ctx.fillText('+', cm, cm + 10);
      ctx.fillText('+', width - cm, cm + 10);
      ctx.fillText('+', cm, height - cm + 8);
      ctx.fillText('+', width - cm, height - cm + 8);

      // 2. Refined OS Window Frame + Subtle Soft Architectural Offset Shadow
      const winX = 72;
      const winY = 82;
      const winW = width - winX * 2;
      const winH = height - winY * 2;
      const winR = 26;
      const titleBarH = 92;
      const footerBarH = 84;

      ctx.fillStyle = 'rgba(45, 22, 14, 0.14)';
      ctx.beginPath();
      ctx.roundRect(winX + 12, winY + 12, winW, winH, winR);
      ctx.fill();

      // Clip window interior
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(winX, winY, winW, winH, winR);
      ctx.clip();

      // Main Card Interior
      ctx.fillStyle = t.cardBg;
      ctx.fillRect(winX, winY, winW, winH);

      // 3. Minimal Monochrome Top Bar
      ctx.fillStyle = t.bg;
      ctx.fillRect(winX, winY, winW, titleBarH);
      ctx.strokeStyle = 'rgba(45, 22, 14, 0.15)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(winX, winY + titleBarH);
      ctx.lineTo(winX + winW, winY + titleBarH);
      ctx.stroke();

      const headerMidY = winY + titleBarH / 2;

      // Official Logo on Left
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
          const targetH = 38;
          const targetW = Math.round((logoImg.naturalWidth / logoImg.naturalHeight) * targetH);
          ctx.drawImage(logoImg, winX + 40, Math.round(headerMidY - targetH / 2), targetW, targetH);
          drewFullLogo = true;
        }
      } catch {
        // fallback text below
      }
      if (!drewFullLogo) {
        ctx.fillStyle = t.ink;
        ctx.font = '800 24px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('SE.CRETFESS', winX + 40, headerMidY + 8);
      }

      // Minimal Monochrome Window Glyphs (— □ ×) on Right
      const glyphBaseX = winX + winW - 44;
      ctx.strokeStyle = 'rgba(45, 22, 14, 0.45)';
      ctx.fillStyle = 'rgba(45, 22, 14, 0.45)';
      ctx.lineWidth = 3;
      // ×
      const xCx = glyphBaseX;
      ctx.beginPath();
      ctx.moveTo(xCx - 9, headerMidY - 9);
      ctx.lineTo(xCx + 9, headerMidY + 9);
      ctx.moveTo(xCx + 9, headerMidY - 9);
      ctx.lineTo(xCx - 9, headerMidY + 9);
      ctx.stroke();
      // □
      const sqX = glyphBaseX - 48;
      ctx.beginPath();
      ctx.roundRect(sqX - 9, headerMidY - 9, 18, 18, 3);
      ctx.stroke();
      // —
      const dashX = glyphBaseX - 92;
      ctx.beginPath();
      ctx.moveTo(dashX - 10, headerMidY);
      ctx.lineTo(dashX + 10, headerMidY);
      ctx.stroke();

      // Slide Counter (multi-slide only)
      if (slideTotal > 1) {
        ctx.fillStyle = t.accent;
        ctx.font = '700 24px monospace';
        ctx.textAlign = 'right';
        ctx.fillText(
          `${String(slideIdx + 1).padStart(2, '0')} / ${String(slideTotal).padStart(2, '0')}`,
          dashX - 38,
          headerMidY + 8
        );
      }

      // 4. Clean, Airy & Playful Centered Message Body + Subtle Corner Sparkles
      const bodyTop = winY + titleBarH;
      const bodyBottom = winY + winH - footerBarH;
      const centerX = winX + winW / 2;
      const maxWidth = winW - 180;

      // Subtle Cute Sparkle (Top-Right inside white body)
      ctx.save();
      ctx.globalAlpha = 0.65;
      ctx.fillStyle = t.accent;
      const spX = winX + winW - 76;
      const spY = bodyTop + 62;
      ctx.beginPath();
      ctx.moveTo(spX, spY - 22);
      ctx.quadraticCurveTo(spX, spY, spX + 22, spY);
      ctx.quadraticCurveTo(spX, spY, spX, spY + 22);
      ctx.quadraticCurveTo(spX, spY, spX - 22, spY);
      ctx.quadraticCurveTo(spX, spY, spX, spY - 22);
      ctx.closePath();
      ctx.fill();
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(spX + 26, spY + 22, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Subtle Outlined Mini Sparkle (Bottom-Left inside white body)
      ctx.save();
      ctx.globalAlpha = 0.38;
      ctx.strokeStyle = t.accent;
      ctx.lineWidth = 3.5;
      const sp2X = winX + 74;
      const sp2Y = bodyBottom - 62;
      ctx.beginPath();
      ctx.moveTo(sp2X, sp2Y - 16);
      ctx.quadraticCurveTo(sp2X, sp2Y, sp2X + 16, sp2Y);
      ctx.quadraticCurveTo(sp2X, sp2Y, sp2X, sp2Y + 16);
      ctx.quadraticCurveTo(sp2X, sp2Y, sp2X - 16, sp2Y);
      ctx.quadraticCurveTo(sp2X, sp2Y, sp2X, sp2Y - 16);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();

      const fontSize = isNoToFrom
        ? (slideText.length > 180 ? 38 : slideText.length > 90 ? 45 : 53)
        : (slideText.length > 180 ? 36 : slideText.length > 90 ? 42 : 49);
      const lineHeight = Math.round(fontSize * 1.62);
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;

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

      const topOrnamentH = isNoToFrom ? 78 : 88;
      const msgBlockH = wrappedLines.length * lineHeight;
      const totalBlockH = topOrnamentH + msgBlockH;
      const usableTop = bodyTop + 72;
      const usableBottom = bodyBottom - 72;
      const blockStartY = Math.max(usableTop, Math.round((usableTop + usableBottom - totalBlockH) / 2));

      ctx.textAlign = 'center';
      if (!isNoToFrom) {
        const pillText = isFirstSlide
          ? `Untuk: ${submission.recipient.slice(0, 28)}`
          : `Lanjutan untuk ${submission.recipient.slice(0, 24)}`;
        ctx.font = '700 26px "Plus Jakarta Sans", sans-serif';
        const pillTextW = ctx.measureText(pillText).width;
        const pillW = Math.min(maxWidth, pillTextW + 52);
        const pillH = 50;
        const pillX = Math.round(centerX - pillW / 2);
        const pillY = blockStartY;
        ctx.fillStyle = t.bg;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, 25);
        ctx.fill();
        ctx.strokeStyle = 'rgba(45, 22, 14, 0.14)';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = t.accent;
        ctx.fillText(pillText, centerX, pillY + 34);
      } else {
        ctx.save();
        ctx.fillStyle = t.accent;
        ctx.globalAlpha = 0.78;
        ctx.font = '700 88px Georgia, serif';
        ctx.fillText('“', centerX, blockStartY + 66);
        ctx.restore();
      }

      // Centered Message Lines
      ctx.fillStyle = t.ink;
      ctx.font = `600 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
      let textY = blockStartY + topOrnamentH + fontSize;
      for (const ln of wrappedLines) {
        if (textY > usableBottom) {
          ctx.fillText('...', centerX, textY);
          break;
        }
        if (ln) ctx.fillText(ln, centerX, textY);
        textY += lineHeight;
      }

      // 5. Clean Hairline Footer Bar
      ctx.fillStyle = t.bg;
      ctx.fillRect(winX, bodyBottom, winW, footerBarH);
      ctx.strokeStyle = 'rgba(45, 22, 14, 0.13)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(winX, bodyBottom);
      ctx.lineTo(winX + winW, bodyBottom);
      ctx.stroke();

      const footerMidY = bodyBottom + footerBarH / 2 + 8;
      ctx.textAlign = 'left';
      if (!isLastSlide) {
        ctx.fillStyle = t.accent;
        ctx.font = '700 26px monospace';
        ctx.fillText('Geser →', winX + 40, footerMidY);
      } else if (isNoToFrom) {
        ctx.fillStyle = t.muted;
        ctx.font = '500 24px monospace';
        ctx.fillText('secretfess.my.id', winX + 40, footerMidY);
      } else {
        const sender = submission.isAnonymous ? 'Anonim' : (submission.senderAlias || 'Anonim');
        ctx.fillStyle = t.muted;
        ctx.font = '500 25px "Plus Jakarta Sans", sans-serif';
        const prefix = 'Dari: ';
        ctx.fillText(prefix, winX + 40, footerMidY);
        const prefixW = ctx.measureText(prefix).width;
        ctx.fillStyle = t.ink;
        ctx.font = '700 25px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(sender.slice(0, 26), winX + 40 + prefixW, footerMidY);
      }

      // Right Handle + Tiny Accent Dot
      const handleText = '@se.cretfess';
      ctx.font = '600 25px monospace';
      const handleW = ctx.measureText(handleText).width;
      ctx.fillStyle = t.ink;
      ctx.textAlign = 'right';
      ctx.fillText(handleText, winX + winW - 40, footerMidY);

      ctx.fillStyle = t.accent;
      ctx.beginPath();
      ctx.arc(winX + winW - 40 - handleW - 18, bodyBottom + footerBarH / 2, 6, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();

      // Crisp Outer Window Hairline Border
      ctx.strokeStyle = '#2D160E';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.roundRect(winX, winY, winW, winH, winR);
      ctx.stroke();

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

      // Outer Frame Box (holds the 1:1 box; adapts height when optional short note is present)
      const songNote = (submission.songData?.note || '').trim().slice(0, 120);
      const centerX = cardX + cardW / 2;
      const outerW = 750;
      const outerH = songNote ? 580 : 750;
      const outerX = centerX - outerW / 2;
      const outerY = songNote ? cardY + 250 : cardY + 280;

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
      const boxY = outerY + 46;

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

      // Optional Short Note Dashed Pill below the outer song box (Opsi 2)
      if (songNote) {
        const noteY = outerY + outerH + 46;
        const noteH = 165;
        ctx.save();
        ctx.fillStyle = '#FAF8F5';
        ctx.beginPath();
        ctx.roundRect(outerX, noteY, outerW, noteH, 28);
        ctx.fill();
        ctx.strokeStyle = 'rgba(45, 22, 14, 0.32)';
        ctx.lineWidth = 3;
        ctx.setLineDash([10, 8]);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.fillStyle = '#2D160E';
        ctx.font = 'italic 600 28px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        const quoteText = `“${songNote}”`;
        const maxNoteW = outerW - 88;
        const words = quoteText.split(/\s+/);
        const noteLines: string[] = [];
        let cur = '';
        for (const w of words) {
          const test = cur ? `${cur} ${w}` : w;
          if (ctx.measureText(test).width > maxNoteW && cur) {
            noteLines.push(cur);
            cur = w;
          } else {
            cur = test;
          }
        }
        if (cur) noteLines.push(cur);
        const clipped = noteLines.slice(0, 3);
        const lh = 40;
        const startTextY = noteY + Math.round((noteH - clipped.length * lh) / 2) + 28;
        clipped.forEach((ln, idx) => {
          ctx.fillText(ln, centerX, startTextY + idx * lh);
        });
        ctx.restore();
      }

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
