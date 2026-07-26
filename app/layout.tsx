import type { Metadata } from "next";
import { headers } from "next/headers";
import "./globals.css";

export async function generateMetadata(): Promise<Metadata> {
  const requestHeaders = await headers();
  const host = requestHeaders.get("host") ?? "localhost:3000";
  const protocol = host.startsWith("localhost") || host.startsWith("127.0.0.1")
    ? "http"
    : "https";
  const origin = `${protocol}://${host}`;

  return {
    metadataBase: new URL(origin),
    title: "Connection Pool Lab — Telemetry.sh",
    description:
      "An interactive simulator for database connection pools, acquire wait, leaked leases, long transactions, and bounded admission.",
    keywords: [
      "connection pool",
      "database",
      "observability",
      "latency",
      "SRE",
      "telemetry",
    ],
    icons: {
      icon: "/favicon.png",
      shortcut: "/favicon.png",
    },
    openGraph: {
      title: "The database is fast. The pool isn’t.",
      description:
        "Leak connections, grow the waiter queue, and trace the missing latency between request and query.",
      type: "website",
      images: [
        {
          url: `${origin}/og.png`,
          width: 1200,
          height: 630,
          alt: "Connection Pool Lab technical schematic",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: "Connection Pool Lab",
      description: "Trace the wait, not just the work.",
      images: [`${origin}/og.png`],
    },
  };
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
