import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "BCL ANALYTICS", description: "Football performance and match analysis for BCL." };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
