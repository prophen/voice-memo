import { themeScript } from "~/lib/theme";
import "~/styles/globals.css";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { TRPCReactProvider } from "~/trpc/react";

// Self-hosted Google Fonts (SIL Open Font License 1.1; see ./fonts/OFL-*.txt).
const nunito = localFont({
  src: "./fonts/nunito-latin.woff2",
  weight: "700 800",
  variable: "--font-nunito",
  display: "swap",
});
const inter = localFont({
  src: "./fonts/inter-latin.woff2",
  weight: "400 700",
  variable: "--font-inter",
  display: "swap",
});

const description =
  "Record a thought, then get a transcript, summary, tags, a pull-quote, and drafts. Private to your account.";

// Absolute URLs for og:image and friends. APP_URL overrides for other hosts.
const siteUrl = new URL(
  process.env.APP_URL ?? "https://voicememo.harakumo.app",
);

export const metadata: Metadata = {
  metadataBase: siteUrl,
  applicationName: "Thoughtjar",
  title: {
    default: "Thoughtjar",
    template: "%s · Thoughtjar",
  },
  description,
  // Private app: stay out of search results. Link-preview bots still read
  // the Open Graph and Twitter tags below.
  robots: { index: false, follow: false },
  icons: { icon: [{ url: "/icon.png", type: "image/png", sizes: "512x512" }, { url: "/favicon.ico", sizes: "any" }] },
  appleWebApp: { title: "Thoughtjar", statusBarStyle: "black-translucent" },
  formatDetection: { telephone: false },
  openGraph: {
    type: "website",
    siteName: "Thoughtjar",
    title: "Thoughtjar",
    description,
    url: "/",
    locale: "en_US",
  },
  twitter: {
    card: "summary_large_image",
    title: "Thoughtjar",
    description,
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FFF8EC" },
    { media: "(prefers-color-scheme: dark)", color: "#1E1850" },
  ],
  colorScheme: "light dark",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning className={`${nunito.variable} ${inter.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <TRPCReactProvider>{children}</TRPCReactProvider>
      </body>
    </html>
  );
}
