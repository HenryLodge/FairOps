import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { verifyAuth } from "@/lib/auth";
import GeminiKeySettings from "@/components/settings/GeminiKeySettings";
import ResetSetupButton from "@/components/settings/ResetSetupButton";
import VendorInfoEditor from "@/components/settings/VendorInfoEditor";

export default async function SettingsPage() {
  const { roles } = await verifyAuth();
  const isOrganizer = roles.includes("organizer");
  const isVendor = roles.includes("vendor");

  const back = isOrganizer
    ? { href: "/dashboard", label: "Back to dashboard" }
    : isVendor
      ? { href: "/vendor", label: "Back to vendor portal" }
      : { href: "/", label: "Back to home" };

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 [color-scheme:dark] sm:px-6">
      <header>
        <Link
          href={back.href}
          className="inline-flex items-center gap-2 rounded-md py-1 text-sm text-zinc-300 hover:text-white"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden />
          {back.label}
        </Link>
        <h1 className="mt-4 text-3xl font-semibold text-(--color-text)">Settings</h1>
      </header>

      {isOrganizer && <GeminiKeySettings />}

      <section className="rounded-lg border border-zinc-700 bg-(--color-surface) p-5">
        <h2 className="mb-3 text-base font-semibold text-zinc-100">Account</h2>
        <div className="flex flex-col gap-3">
          <VendorInfoEditor />
          <div className="flex flex-wrap gap-3">
            <ResetSetupButton />
            <a href="/auth/logout" className="button logout text-zinc-300!">
              Log out
            </a>
          </div>
        </div>
        <p className="mt-3 text-sm text-zinc-400">
          Resetting your role lets you choose organizer or vendor again.
        </p>
      </section>
    </main>
  );
}
