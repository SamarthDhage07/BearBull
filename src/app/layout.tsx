import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk, Syne } from "next/font/google";
import "./globals.css";
import { BearBullProvider } from "@/components/BearBullProvider";
import { TerminalShell } from "@/components/TerminalShell";

const syne = Syne({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-display",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-body",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "BEARBULL — Quantitative Trading Simulation & Electronic Exchange",
  description:
    "Low-latency electronic exchange simulator, multi-agent market microstructure lab, and Railway MySQL portfolio terminal.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${syne.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}
    >
      <body className="antialiased selection:bg-[#25f284] selection:text-black">
        <BearBullProvider>
          <TerminalShell>{children}</TerminalShell>
        </BearBullProvider>
      </body>
    </html>
  );
}
