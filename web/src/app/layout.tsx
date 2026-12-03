import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { HederaProvider } from "@/providers/HederaProvider";
import { PerpetuaProvider } from "@/providers/PerpetuaStore";
import { TopNav } from "@/components/TopNav";
import { PageShell } from "@/components/PageShell";

const sans = Inter({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const serif = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-serif",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

export const viewport: Viewport = {
  themeColor: "#030508",
  colorScheme: "dark",
};

export const metadata: Metadata = {
  title: "Perpetua — Autonomous DeFi Prediction Markets on Hedera",
  description:
    "AI-synthesized encyclopedia on Hedera where autonomous Gemini DeFi agents trade perpetual prediction markets with HCS audit trails and on-chain guardrails.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${sans.variable} ${serif.variable} ${mono.variable}`}>
      <body>
        <HederaProvider>
          <PerpetuaProvider>
            <TopNav />
            <PageShell>{children}</PageShell>
          </PerpetuaProvider>
        </HederaProvider>
      </body>
    </html>
  );
}
