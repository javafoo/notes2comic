// Use pdfreader - a pure Node.js PDF library (no worker required)
import { PdfReader } from "pdfreader";

// Minimum text threshold to consider PDF as having extractable text
const MIN_TEXT_THRESHOLD = 50;

export async function extractTextFromPDF(buffer: Buffer): Promise<string> {
  console.log("[PDF] Starting PDF extraction...");
  console.log(`[PDF] Buffer size: ${buffer.length} bytes`);

  if (!buffer || buffer.length === 0) {
    throw new Error("[PDF] Empty buffer provided");
  }

  // Method 1: Try pdfreader first (lightweight, no worker)
  let pdfReaderText = "";
  try {
    console.log("[PDF] Trying pdfreader...");
    pdfReaderText = await extractTextWithPdfReader(buffer);
    console.log(`[PDF] pdfreader extracted ${pdfReaderText.length} characters`);
  } catch (error) {
    console.error("[PDF] pdfreader threw exception:", error);
  }

  if (pdfReaderText.length >= MIN_TEXT_THRESHOLD) {
    console.log(`[PDF] Using pdfreader result (${pdfReaderText.length} chars)`);
    return pdfReaderText;
  }

  // Method 2: Try pdfjs-dist (better text extraction)
  let pdfjsText = "";
  try {
    console.log("[PDF] Trying pdfjs-dist...");
    pdfjsText = await extractTextWithPdfJs(buffer);
    console.log(`[PDF] pdfjs-dist extracted ${pdfjsText.length} characters`);
  } catch (error) {
    console.error("[PDF] pdfjs-dist threw exception:", error);
  }

  if (pdfjsText.length >= MIN_TEXT_THRESHOLD) {
    console.log(`[PDF] Using pdfjs-dist result (${pdfjsText.length} chars)`);
    return pdfjsText;
  }

  // Method 3: Fall back to Gemini Vision OCR for corrupted/image-based PDFs
  console.log("[PDF] Text extraction methods yielded insufficient results, trying Gemini OCR");
  try {
    const ocrText = await extractTextWithGeminiOCR(buffer);
    console.log(`[PDF] Gemini OCR extracted ${ocrText.length} characters`);
    if (ocrText.length >= MIN_TEXT_THRESHOLD) {
      return ocrText;
    }
    // If OCR returns very little text, still return it (better than nothing)
    console.warn(`[PDF] OCR returned only ${ocrText.length} characters, but using it anyway`);
    return ocrText;
  } catch (error) {
    console.error("[PDF] Gemini OCR failed:", error);
    throw new Error("Failed to extract text from PDF using all available methods");
  }
}

async function extractTextWithPdfReader(buffer: Buffer): Promise<string> {
  try {
    const pdfReader = new PdfReader();

    return new Promise<string>((resolve) => {
      const pages: Record<number, string[]> = {};

      pdfReader.parseBuffer(buffer, (err, item) => {
        if (err) {
          console.error("PDF parsing error details:", JSON.stringify(err, null, 2));
          // Return empty string instead of rejecting - allows fallback methods
          resolve("");
          return;
        }

        if (!item) {
          const allText = Object.keys(pages)
            .sort((a, b) => parseInt(a) - parseInt(b))
            .map((pageNum) => pages[parseInt(pageNum)]?.join(" ") ?? "")
            .join("\n\n");
          resolve(allText.trim());
          return;
        }

        if (item.page) {
          pages[item.page] = [];
        } else if (item.text) {
          const currentPage = Math.max(...Object.keys(pages).map(Number));
          if (pages[currentPage]) {
            pages[currentPage].push(item.text);
          }
        }
      });
    });
  } catch (error) {
    console.error("pdfreader extraction error:", error);
    return ""; // Return empty to trigger fallback instead of throwing
  }
}

// Use pdfjs-dist for better text extraction (handles some cases pdfreader doesn't)
async function extractTextWithPdfJs(buffer: Buffer): Promise<string> {
  try {
    // Polyfill DOMMatrix for Node.js serverless environments
    if (typeof (globalThis as any).DOMMatrix === "undefined") {
      // @ts-ignore - Adding DOMMatrix polyfill to globalThis for pdfjs-dist
      (globalThis as any).DOMMatrix = class DOMMatrix {
        a = 1; b = 0; c = 0; d = 1; e = 0; f = 0;
        constructor() {}
      };
    }

    const pdfjsLib = await import("pdfjs-dist");

    // Disable worker for better error handling in serverless environments
    pdfjsLib.GlobalWorkerOptions.workerSrc = "";

    const loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      useWorkerFetch: false,
      isEvalSupported: false,
      useSystemFonts: true,
    });

    const pdfDoc = await loadingTask.promise;
    const numPages = pdfDoc.numPages;

    let fullText = "";

    for (let i = 1; i <= numPages; i++) {
      const page = await pdfDoc.getPage(i);
      const textContent = await page.getTextContent();

      // Extract text items
      const pageText = textContent.items
        .map((item: any) => item.str || "")
        .join(" ");

      if (pageText.trim()) {
        fullText += pageText + "\n\n";
      }
    }

    return fullText.trim();
  } catch (error: any) {
    // Check for specific PDF corruption errors
    const errorMsg = error?.message || String(error);
    if (errorMsg.includes("Invalid XRef") || errorMsg.includes("Invalid PDF")) {
      console.warn("[PDF] Corrupted PDF detected in pdfjs-dist, will use OCR fallback");
      return ""; // Return empty to trigger OCR fallback
    }
    console.error("pdfjs-dist extraction error:", error);
    return ""; // Return empty to trigger OCR fallback instead of throwing
  }
}

// OCR fallback for image-based PDFs using Gemini Vision
// This creates a data URL from the PDF and sends it to Gemini for OCR
async function extractTextWithGeminiOCR(buffer: Buffer): Promise<string> {
  const { getModel, GEMINI_VISION_MODEL } = await import("./gemini");

  try {
    console.log("[PDF OCR] Starting Gemini Vision OCR, buffer size:", buffer.length);

    // Gemini has a size limit for inline data (around 20MB for base64)
    // If PDF is too large, we need a different approach
    const MAX_PDF_SIZE = 15 * 1024 * 1024; // 15MB raw PDF limit
    if (buffer.length > MAX_PDF_SIZE) {
      console.error(`[PDF OCR] PDF too large for Gemini OCR: ${buffer.length} bytes`);
      throw new Error(`PDF too large for OCR (${Math.round(buffer.length / 1024 / 1024)}MB). Max size is 15MB.`);
    }

    // Use Gemini Vision to extract text from the PDF directly (base64)
    const model = getModel(GEMINI_VISION_MODEL);
    const prompt = `This is a PDF document that may contain images with text. Extract ALL text content from this document.

For image-based/scanned PDFs:
- Read any visible text in the images
- Include handwritten notes if present
- Include labels, headers, footers, and any other text
- Preserve the structure and organization as much as possible

For text-based PDFs:
- Extract all the text content
- Preserve the document structure

Return the complete text content.`;

    console.log("[PDF OCR] Converting PDF to base64...");
    // Convert PDF to base64
    const base64Pdf = buffer.toString("base64");
    console.log("[PDF OCR] Base64 length:", base64Pdf.length);

    const pdfPart = {
      inlineData: {
        data: base64Pdf,
        mimeType: "application/pdf",
      },
    };

    console.log("[PDF OCR] Sending to Gemini Vision...");
    const result = await model.generateContent([prompt, pdfPart]);
    console.log("[PDF OCR] Got response from Gemini");

    const response = await result.response;
    const extractedText = response.text() || "";

    console.log(`[PDF OCR] Extracted ${extractedText.length} characters with Gemini Vision`);

    return extractedText;
  } catch (error: any) {
    console.error("[PDF OCR] Gemini Vision OCR failed:", error?.message || error);
    // Include more details about the error
    if (error?.message) {
      console.error("[PDF OCR] Error details:", error.message);
    }
    if (error?.cause) {
      console.error("[PDF OCR] Error cause:", error.cause);
    }
    throw error;
  }
}
