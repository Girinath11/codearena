import "./globals.css";
import type { Metadata } from "next";
import { AuthProvider } from "../lib/auth";
import Nav from "../components/Nav";
import WakeNotice from "../components/WakeNotice";
import { ThemeProvider, themeBootScript } from "../lib/theme";

export const metadata: Metadata = {
  title: "CodeArena: AI coding interview practice",
  description: "Live collaborative coding interviews with an AI interviewer, measured complexity and real scorecards.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <ThemeProvider>
          <AuthProvider>
            <Nav />
            <WakeNotice />
            {children}
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
