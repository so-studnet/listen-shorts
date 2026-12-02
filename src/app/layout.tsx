import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { AuthGate } from "@/components/auth-gate";
import { FxLayer } from "@/components/fx/fx-layer";
import { ServiceWorkerRegister } from "@/components/sw-register";
import { TabBar } from "@/components/tab-bar";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "ListenShorts",
  description: "短い英語動画とクイズで聞き取りを鍛える",
  robots: { index: false, follow: false },
  applicationName: "ListenShorts",
  appleWebApp: {
    capable: true,
    title: "ListenShorts",
    statusBarStyle: "default",
  },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0a0a" },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ja"
      className={`${geistSans.variable} ${geistMono.variable} h-dvh antialiased`}
    >
      <body className="flex h-dvh flex-col overflow-hidden">
        <AuthGate>
          <div className="flex min-h-0 flex-1 flex-col">{children}</div>
          <TabBar />
        </AuthGate>
        <ServiceWorkerRegister />
        <FxLayer />
      </body>
    </html>
  );
}
