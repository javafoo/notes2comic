import { GoogleGenerativeAI } from "@google/generative-ai";

// Validate API key
if (!process.env.GEMINI_API_KEY) {
  throw new Error(
    "GEMINI_API_KEY environment variable is required. Please set it in your .env file.\n" +
    "Get your API key from: https://makersuite.google.com/app/apikey"
  );
}

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

// Model constants
// gemini-2.0-flash-exp was retired Dec 2025, replaced with gemini-2.5-flash
export const GEMINI_PRO_MODEL = "gemini-2.5-pro";
export const GEMINI_FLASH_MODEL = "gemini-2.5-flash";
export const GEMINI_IMAGE_MODEL = "gemini-3-pro-image-preview";
// gemini-2.5-flash supports native PDF processing and vision OCR
export const GEMINI_VISION_MODEL = "gemini-2.5-flash";

// Helper function to get generative model
export function getModel(modelName: string) {
  return genAI.getGenerativeModel({ model: modelName });
}
