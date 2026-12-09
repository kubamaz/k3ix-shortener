import QRCode from "qrcode";

/**
 * Generates an SVG QR code string for a target URL.
 */
export async function generateQrSvg(url: string): Promise<string> {
  return QRCode.toString(url, {
    type: "svg",
    margin: 2,
    width: 240,
    color: {
      dark: "#141218",
      light: "#FFFFFF",
    },
  });
}

/**
 * Generates a PNG buffer QR code for a target URL.
 */
export async function generateQrPng(url: string): Promise<Buffer> {
  return QRCode.toBuffer(url, {
    type: "png",
    margin: 2,
    width: 400,
    color: {
      dark: "#141218",
      light: "#FFFFFF",
    },
  });
}
