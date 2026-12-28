import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Inter } from "next/font/google";
import type { ReactNode } from "react";

/** The page's own type. Apple devices use San Francisco instead (site.css). */
const text = Inter({ subsets: ["latin"], axes: ["opsz"], variable: "--font-inter" });
/** The app's headings, for the parts of the page that show the app. */
const app = Bricolage_Grotesque({ subsets: ["latin"], weight: ["600", "800"], variable: "--font-bricolage" });

const title = "Moonstash: every link you save, sorted for you";
const description =
  "Share a post, a video or a page from any app. Moonstash reads it, sums it up and files it, so you can find it when you need it. Free for Android.";

export const metadata: Metadata = {
  metadataBase: new URL("https://web-two-lake-29.vercel.app"),
  title,
  description,
  openGraph: { title, description, type: "website", url: "/", siteName: "Moonstash" },
  twitter: { card: "summary_large_image", title, description },
};

export const viewport: Viewport = { themeColor: "#1c1470", colorScheme: "light dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${text.variable} ${app.variable}`}>
      <body>{children}</body>
    </html>
  );
}
