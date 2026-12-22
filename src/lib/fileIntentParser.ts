export interface FileIntent {
  type: string;
  filename: string;
  data?: any[];
  content?: string;
}

/**
 * Triggers a direct browser file download using a Blob and temporary anchor element.
 */
export function triggerFileDownload(content: string, filename: string, mimeType: string = "text/plain") {
  if (!content) return;
  const blob = new Blob([content], { type: mimeType });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  window.URL.revokeObjectURL(url);
  document.body.removeChild(a);
}

/**
 * Extracts and completely strips any [FILE_INTENT: {...}] block from raw text.
 * Prevents text-to-speech engine or live captions from speaking or displaying raw JSON code.
 */
export function parseAndStripFileIntent(rawText: string): { cleanText: string; fileIntent: FileIntent | null } {
  if (!rawText) return { cleanText: "", fileIntent: null };

  const intentRegex = /\[FILE_INTENT:\s*({[\s\S]*?})\]/i;
  const match = rawText.match(intentRegex);

  let fileIntent: FileIntent | null = null;
  let cleanText = rawText;

  if (match && match[1]) {
    try {
      fileIntent = JSON.parse(match[1]);
      if (fileIntent && fileIntent.content && typeof fileIntent.content === "string") {
        fileIntent.content = fileIntent.content
          .replace(/^```[a-z]*\n?/i, "")
          .replace(/\n?```$/i, "")
          .replace(/^(Original Note|Delilah's Response|My Response|Updated Note|Response|Note):\s*\n?/gi, "")
          .trim();
      }
    } catch (e) {
      console.warn("[File Intent Parser] JSON syntax error inside FILE_INTENT block:", e);
    }
    cleanText = cleanText.replace(intentRegex, "").trim();
  }

  // Also strip any partial trailing [FILE_INTENT: ... tag being actively streamed
  cleanText = cleanText.replace(/\[FILE_INTENT:[\s\S]*$/i, "").trim();

  return { cleanText, fileIntent };
}

