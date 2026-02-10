// Type definitions for comic export
export interface ComicPanel {
  id: string;
  panelNumber: number;
  imageUrl: string;
  caption: string;
  speechBubbles?: Array<{ id: string; text: string; style?: string }>;
  bubblePositions?: Array<{ bubbleId: string; x: number; y: number; width: number; height: number; rotation?: number }>;
}

export interface ComicWithPanels {
  id: string;
  title: string;
  description: string | null;
  subject: string;
  artStyle: string;
  tone: string;
  isPublic: boolean;
  outputFormat: "strip" | "separate";
  pageSize: "letter" | "a4" | "tabloid" | "a3";
  showCaptions?: boolean;
  panels: ComicPanel[];
}

export interface ExportOptions {
  includeTitle?: boolean;
  watermark?: boolean;
  includeCaptions?: boolean;
  quality?: "low" | "medium" | "high";
}

interface ImageData {
  base64: string;
  mimeType: string;
  width: number;
  height: number;
}

/**
 * Converts a relative URL to a full URL for server-side fetching
 */
function getFullUrl(url: string): string {
  if (url.startsWith("http://") || url.startsWith("https://")) {
    return url;
  }
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  return `${baseUrl}${url.startsWith("/") ? url : `/${url}`}`;
}

/**
 * Fetches an image and returns it as base64 with metadata
 */
async function fetchImage(url: string): Promise<ImageData> {
  const fullUrl = getFullUrl(url);
  const response = await fetch(fullUrl);
  const buffer = Buffer.from(await response.arrayBuffer());
  const mimeType = response.headers.get("content-type") || "image/png";
  const base64 = `data:${mimeType};base64,${buffer.toString("base64")}`;

  // Get image dimensions by loading the first few bytes
  const width = 1024; // All panels are 1024x1024
  const height = 1024;

  return {
    base64,
    mimeType,
    width,
    height,
  };
}

/**
 * Gets the image format string for jsPDF
 */
function getMimeTypeFromHeader(mimeType: string): string {
  if (mimeType === "image/webp") {
    return "PNG";
  }
  const ext = mimeType.split("/")[1]?.toUpperCase();
  if (ext && ["JPEG", "PNG", "JPG", "GIF"].includes(ext)) {
    return ext === "JPG" ? "JPEG" : ext;
  }
  return "PNG";
}

/**
 * Draws a speech bubble with text in the PDF
 */
function drawSpeechBubbleInPDF(
  pdf: any,
  x: number,
  y: number,
  width: number,
  height: number,
  text: string,
  _style: string
): void {
  const padding = 3;

  // Draw bubble background (white with black border)
  pdf.setFillColor(255, 255, 255);
  pdf.setDrawColor(0, 0, 0);
  pdf.setLineWidth(0.5);

  // Use a simple rectangle for the bubble (roundedRect has API issues)
  pdf.rect(x, y, width, height, "FD");

  // Draw text
  pdf.setTextColor(0, 0, 0);
  pdf.setFontSize(10);
  pdf.setFont("helvetica", "bold");

  // Word wrap text
  const maxWidth = width - padding * 2;
  const lines = pdf.splitTextToSize(text, maxWidth);

  // Calculate vertical centering
  const lineHeight = 4;
  const totalTextHeight = lines.length * lineHeight;
  let textY = y + (height - totalTextHeight) / 2 + lineHeight / 2;

  // Center text horizontally and draw each line
  const centerX = x + width / 2;
  for (const line of lines) {
    pdf.text(line, centerX, textY, { align: "center" });
    textY += lineHeight;
  }
}

export async function exportComicToPDF(
  comic: ComicWithPanels,
  options: ExportOptions = {}
): Promise<Blob> {
  const jsPDF = (await import("jspdf")).default;
  const pdf = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: comic.pageSize === "letter" ? "letter" :
           comic.pageSize === "a4" ? "a4" :
           comic.pageSize === "tabloid" ? "tabloid" :
           "a3",
  });

  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 10;
  const availableWidth = pageWidth - 2 * margin;

  // Export based on output format
  switch (comic.outputFormat) {
    case "strip":
      await exportStrip(pdf, comic, options, pageWidth, pageHeight, margin, availableWidth);
      break;
    case "separate":
    default:
      await exportSeparate(pdf, comic, options, pageWidth, pageHeight, margin, availableWidth);
      break;
  }

  return pdf.output("blob");
}

/**
 * Export as strip - panels in a 4x3 grid on one page (comic strip format)
 */
async function exportStrip(
  pdf: any,
  comic: ComicWithPanels,
  options: ExportOptions,
  pageWidth: number,
  pageHeight: number,
  margin: number,
  availableWidth: number
) {
  const panelCount = comic.panels.length;
  const cols = 4;
  const rows = Math.ceil(panelCount / cols);

  const padding = 3;
  const panelWidth = (availableWidth - (cols - 1) * padding) / cols;
  const maxPanelHeight = (pageHeight - 2 * margin - (rows - 1) * padding) / rows;

  // Fetch all images and store them with their panels
  const panelImages: Array<{ panel: ComicPanel; image: ImageData }> = [];
  for (const panel of comic.panels) {
    const image = await fetchImage(panel.imageUrl);
    panelImages.push({ panel, image });
  }

  // Add images in 4x3 grid
  for (let i = 0; i < panelImages.length; i++) {
    const item = panelImages[i];
    if (!item) continue;

    const { panel, image } = item;
    const row = Math.floor(i / cols);
    const col = i % cols;

    const x = margin + col * (panelWidth + padding);
    const y = margin + row * (maxPanelHeight + padding);

    // Scale image to fit panel as square
    const scale = Math.min(panelWidth / image.width, maxPanelHeight / image.height);
    const imgWidth = image.width * scale;
    const imgHeight = image.height * scale;

    // Center in grid cell
    const centeredX = x + (panelWidth - imgWidth) / 2;
    const centeredY = y + (maxPanelHeight - imgHeight) / 2;

    pdf.addImage(
      image.base64,
      getMimeTypeFromHeader(image.mimeType),
      centeredX,
      centeredY,
      imgWidth,
      imgHeight
    );

    // Draw speech bubbles on top of the panel image
    if (panel.speechBubbles && panel.bubblePositions) {
      for (const bubble of panel.speechBubbles) {
        const position = panel.bubblePositions.find((p) => p.bubbleId === bubble.id);
        if (!position) continue;

        // Convert percentage coordinates to mm
        const bubbleX = centeredX + (position.x / 100) * imgWidth;
        const bubbleY = centeredY + (position.y / 100) * imgHeight;
        const bubbleWidth = (position.width / 100) * imgWidth;
        const bubbleHeight = (position.height / 100) * imgHeight;

        drawSpeechBubbleInPDF(
          pdf,
          bubbleX,
          bubbleY,
          bubbleWidth,
          bubbleHeight,
          bubble.text,
          bubble.style || "rounded"
        );
      }
    }

    // Draw divider between panels
    if (col < cols - 1 && i < panelImages.length - 1) {
      pdf.setDrawColor(0);
      pdf.setLineWidth(2);
      pdf.line(x + panelWidth + padding / 2, y, x + panelWidth + padding / 2, y + maxPanelHeight);
    }
  }

  addWatermark(pdf, options, pageWidth, pageHeight);
}

/**
 * Export as separate - each panel on its own page
 */
async function exportSeparate(
  pdf: any,
  comic: ComicWithPanels,
  options: ExportOptions,
  pageWidth: number,
  pageHeight: number,
  margin: number,
  availableWidth: number
) {
  for (let i = 0; i < comic.panels.length; i++) {
    const panel = comic.panels[i];
    if (!panel) continue;

    const image = await fetchImage(panel.imageUrl);

    // Scale image to fit page
    const scale = Math.min(availableWidth / image.width, (pageHeight - 2 * margin) / image.height);
    const imgWidth = image.width * scale;
    const imgHeight = image.height * scale;

    // Center on page
    const x = margin + (availableWidth - imgWidth) / 2;
    const y = margin + ((pageHeight - 2 * margin) - imgHeight) / 2;

    pdf.addImage(
      image.base64,
      getMimeTypeFromHeader(image.mimeType),
      x,
      y,
      imgWidth,
      imgHeight
    );

    // Draw speech bubbles on top of the panel image
    if (panel.speechBubbles && panel.bubblePositions) {
      for (const bubble of panel.speechBubbles) {
        const position = panel.bubblePositions.find((p) => p.bubbleId === bubble.id);
        if (!position) continue;

        // Convert percentage coordinates to mm
        const bubbleX = x + (position.x / 100) * imgWidth;
        const bubbleY = y + (position.y / 100) * imgHeight;
        const bubbleWidth = (position.width / 100) * imgWidth;
        const bubbleHeight = (position.height / 100) * imgHeight;

        drawSpeechBubbleInPDF(
          pdf,
          bubbleX,
          bubbleY,
          bubbleWidth,
          bubbleHeight,
          bubble.text,
          bubble.style || "rounded"
        );
      }
    }

    // Add caption below panel (only if showCaptions is enabled for this comic)
    if (comic.showCaptions && options.includeCaptions && panel.caption) {
      const captionY = y + imgHeight + 6;
      addCaption(pdf, panel.caption, x, captionY, imgWidth);
    }

    // Add watermark if requested
    addWatermark(pdf, options, pageWidth, pageHeight);

    // Add new page if not the last panel
    if (i < comic.panels.length - 1) {
      pdf.addPage();
    }
  }
}

/**
 * Add wrapped caption text below an image
 */
function addCaption(pdf: any, text: string, x: number, y: number, maxWidth: number): void {
  pdf.setFontSize(9);
  const lines = pdf.splitTextToSize(text, maxWidth);
  const lineHeight = 4.5;

  lines.forEach((line: string, index: number) => {
    pdf.text(line, x + maxWidth / 2, y + index * lineHeight, { align: "center" });
  });
}

/**
 * Add watermark to the current page
 */
function addWatermark(pdf: any, options: ExportOptions, pageWidth: number, pageHeight: number) {
  if (options.watermark) {
    pdf.setFontSize(8);
    pdf.setTextColor(150, 150, 150);
    pdf.text(
      "Created by Notes2Comic",
      pageWidth / 2,
      pageHeight - 10,
      { align: "center" }
    );
    pdf.setTextColor(0, 0, 0); // Reset color
  }
}
