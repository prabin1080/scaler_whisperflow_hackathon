import type { Metadata, Viewport } from "next";
import { Noto_Sans } from "next/font/google";
import "./globals.css";

// Noto Sans covers Latin and Devanagari glyph widths well for Hinglish transcripts.
const sans = Noto_Sans({ variable: "--font-rewind", subsets: ["latin"], display: "swap" });

export const metadata: Metadata = {
  title: "Rewind — debrief your real interview",
  description: "Talk through or record (with the interviewer's consent) a real interview, see where it likely slipped, and practise those exact questions.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#3730a3",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en-IN" className={`${sans.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
