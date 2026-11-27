/**
 * Splits a long Menfess message into balanced Instagram Feed carousel slides.
 * Accounts for BOTH character length and line breaks so slides never overflow into "...".
 */
export function splitMessageIntoSlides(
  rawMessage: string,
  maxCharsPerSlide = 260,
  maxSlides = 10,
  maxVisualLines = 9
): string[] {
  const cleaned = (rawMessage || '').trim();
  if (!cleaned) return [''];

  const charsPerLine = 32;
  const estimateLines = (text: string): number => {
    if (!text.trim()) return 0;
    return text.split('\n').reduce((sum, line) => {
      if (!line.trim()) return sum + 0.6;
      return sum + Math.max(1, Math.ceil(line.trim().length / charsPerLine));
    }, 0);
  };

  if (cleaned.length <= maxCharsPerSlide && estimateLines(cleaned) <= maxVisualLines) {
    return [cleaned];
  }

  const rawLines = cleaned.split('\n').map((l) => l.trim());
  const slides: string[] = [];
  let current = '';

  const fits = (candidate: string) =>
    candidate.length <= maxCharsPerSlide && estimateLines(candidate) <= maxVisualLines;

  const pushCurrent = () => {
    if (current.trim()) {
      slides.push(current.trim());
      current = '';
    }
  };

  for (const rawLine of rawLines) {
    if (!rawLine) {
      if (current && !current.endsWith('\n\n') && fits(current + '\n')) {
        current += '\n';
      }
      continue;
    }

    const sep = current ? (current.endsWith('\n') ? '\n' : '\n') : '';
    const candidateWhole = current + sep + rawLine;
    if (fits(candidateWhole)) {
      current = candidateWhole;
      continue;
    }

    // If this line alone fits on a fresh slide, start a new slide for it
    if (current.trim() && fits(rawLine)) {
      pushCurrent();
      current = rawLine;
      continue;
    }

    // Otherwise wrap word by word
    const words = rawLine.split(/\s+/);
    if (current && !current.endsWith('\n')) {
      if (fits(current + '\n' + words[0])) {
        current += '\n';
      } else {
        pushCurrent();
      }
    }

    for (const word of words) {
      const joiner = current && !current.endsWith('\n') ? ' ' : '';
      const nextCandidate = current + joiner + word;
      if (!fits(nextCandidate) && current.trim()) {
        pushCurrent();
        current = word;
      } else {
        current = nextCandidate;
      }
    }
  }

  pushCurrent();

  if (slides.length > maxSlides) {
    const kept = slides.slice(0, maxSlides);
    kept[maxSlides - 1] = kept[maxSlides - 1].slice(0, maxCharsPerSlide - 3).trimEnd() + '...';
    return kept;
  }

  return slides.length > 0 ? slides : [cleaned];
}
