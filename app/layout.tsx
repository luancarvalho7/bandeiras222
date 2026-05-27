import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Bandeiras Matchmaker",
  description: "Dashboard estatico de mesas para o evento Bandeiras Matchmaker.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
