import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

import "@/mvp/mvp.css";
import "@/mvp/season-0/season.css";

import { registrationPageAccess } from "@/mvp/season-0/registration-handler";
import Unavailable from "@/mvp/unavailable";
import { RegistrationForm } from "@/mvp/season-0/registration-form";
import { SeasonHero } from "@/mvp/season-0/sections";

export const metadata: Metadata = {
  title: "Season 0 Registration | Verticals",
  description: "Register for the Verticals Season 0 devnet trading competition.",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function SeasonRegistrationPage() {
  const access = registrationPageAccess(await headers());
  if (access === "not_found") notFound();
  // Render the existing geo notice on this dynamic route so it inherits no-store.
  if (access === "unavailable")
    return (
      <div className="vx-app">
        <Unavailable />
      </div>
    );

  return (
    <div className="vx-app">
      <div className="vx-shell season-screen">
        <header className="season-header">
          <div className="vx-bar">
            <img
              className="only-light"
              src="/logo-light.svg"
              alt="Verticals"
              width={96}
              height={20}
            />
            <img
              className="only-dark"
              src="/logo-dark.svg"
              alt="Verticals"
              width={96}
              height={20}
            />
          </div>
        </header>
        <main className="vx-page">
          <SeasonHero />
          <RegistrationForm />
        </main>
      </div>
    </div>
  );
}
