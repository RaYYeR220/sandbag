import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Doto, Inter, Inter_Tight, Roboto_Mono } from "next/font/google";
import { Providers } from "./providers";
import { SiteNav } from "@/components/SiteNav";
import { SiteFooter } from "@/components/SiteFooter";
import { IS_TESTNET, NET_LABEL } from "@/lib/config";
import "./globals.css";

const interTight = Inter_Tight({ subsets: ["latin"], variable: "--font-inter-tight", display: "swap" });
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const robotoMono = Roboto_Mono({ subsets: ["latin"], variable: "--font-roboto-mono", display: "swap" });
const doto = Doto({ subsets: ["latin"], axes: ["ROND"], variable: "--font-doto", display: "swap" });

export const metadata: Metadata = {
  title: "Sandbag · earnings markets for tokenized stocks",
  description: `Bet $1 on the number a company will print. Prediction markets on company earnings for tokenized stocks on Base, settled from the SEC 8-K. ${IS_TESTNET ? `${NET_LABEL}.` : "Live on Base, in USDC."}`,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${interTight.variable} ${inter.variable} ${robotoMono.variable} ${doto.variable}`}>
      <body className="min-h-dvh">
        <Providers>
          <SiteNav />
          {children}
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
