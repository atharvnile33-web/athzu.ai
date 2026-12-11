import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';

export interface AnalyzedDocument {
  name: string;
  mimeType: string;
  sizeBytes: number;
  wordCount: number;
  summary: string;
  extractedText: string;
}

function summarizeTextStats(name: string, text: string): { wordCount: number; summary: string } {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = trimmed ? trimmed.split(/\r?\n/).length : 0;
  const preview = trimmed.slice(0, 220).replace(/\s+/g, ' ');
  return {
    wordCount: words,
    summary: `${name} — ${words.toLocaleString()} words across ${lines.toLocaleString()} lines. Preview: ${preview}${trimmed.length > 220 ? '…' : ''}`,
  };
}

function formatCsvSummary(name: string, csvText: string): { extractedText: string; wordCount: number; summary: string } {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const headers = lines[0] ? lines[0].split(',').map((h) => h.trim()) : [];
  const rowCount = Math.max(0, lines.length - 1);
  const boundedText = lines.slice(0, 250).join('\n');
  const words = boundedText.split(/\s+/).length;
  return {
    extractedText: `CSV Headers (${headers.length}): ${headers.join(', ')}\nTotal rows: ${rowCount}\n\n${boundedText}`,
    wordCount: words,
    summary: `CSV dataset with ${rowCount.toLocaleString()} rows and ${headers.length} columns (${headers.slice(0, 5).join(', ')}${headers.length > 5 ? ', …' : ''}).`,
  };
}

export async function analyzeUploadedFile(params: {
  name: string;
  mimeType: string;
  base64Data: string;
  rawText?: string;
}): Promise<AnalyzedDocument> {
  const { name, mimeType, base64Data, rawText } = params;
  const lower = name.toLowerCase();

  if (typeof rawText === 'string') {
    const sizeBytes = Buffer.byteLength(rawText, 'utf-8');
    if (lower.endsWith('.csv') || mimeType.includes('csv')) {
      const csv = formatCsvSummary(name, rawText);
      return {
        name,
        mimeType: mimeType || 'text/csv',
        sizeBytes,
        ...csv,
      };
    }
    const bounded = rawText.slice(0, 60000);
    const stats = summarizeTextStats(name, bounded);
    return {
      name,
      mimeType: mimeType || 'text/plain',
      sizeBytes,
      extractedText: bounded,
      ...stats,
    };
  }

  const buffer = Buffer.from(base64Data, 'base64');
  const sizeBytes = buffer.byteLength;

  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const { text, totalPages } = await extractText(pdf, { mergePages: true });
    const cleanText = (text || '').trim().slice(0, 60000);
    const words = cleanText ? cleanText.split(/\s+/).length : 0;
    return {
      name,
      mimeType: 'application/pdf',
      sizeBytes,
      wordCount: words,
      extractedText: cleanText || '[PDF contained no extractable embedded text; attach directly to a vision-capable model if scanned.]',
      summary: `PDF document · ${totalPages} page${totalPages === 1 ? '' : 's'} · ${words.toLocaleString()} extracted words.`,
    };
  }

  if (
    lower.endsWith('.docx') ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    const result = await mammoth.extractRawText({ buffer });
    const cleanText = (result.value || '').trim().slice(0, 60000);
    const stats = summarizeTextStats(name, cleanText);
    return {
      name,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      sizeBytes,
      extractedText: cleanText,
      ...stats,
    };
  }

  // Fallback for plain text / code passed as base64
  const decoded = buffer.toString('utf-8').slice(0, 60000);
  const stats = summarizeTextStats(name, decoded);
  return {
    name,
    mimeType: mimeType || 'text/plain',
    sizeBytes,
    extractedText: decoded,
    ...stats,
  };
}
